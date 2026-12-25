/**
 * Ephemeral realtime state for one signed-in tab: connection status, presence, typing and
 * messages that are still on their way to the server. Server data (conversations and
 * messages) is NOT kept here: it lives in the TanStack Query cache, loaded over REST and
 * updated from socket events. Nothing here is persisted.
 */
import { createStore } from 'zustand/vanilla';
import type { ConnectionStatus } from './client';

export interface PendingMessage {
  clientMessageId: string;
  conversationId: string;
  content: string;
  createdAt: string;
  status: 'sending' | 'failed';
  error?: string;
}

export interface RealtimeState {
  status: ConnectionStatus;
  /** userId → true while they have at least one open connection. */
  online: Record<string, true>;
  lastSeen: Record<string, string | null>;
  /** conversationId → userId → expiry (epoch ms). */
  typing: Record<string, Record<string, number>>;
  /** conversationId → messages sent from this tab and not yet confirmed. */
  pending: Record<string, PendingMessage[]>;

  setStatus: (status: ConnectionStatus) => void;
  setPresence: (userId: string, online: boolean, lastSeenAt?: string | null) => void;
  setTyping: (conversationId: string, userId: string, expiresAt: number | null) => void;
  /** Drops typing entries whose expiry passed (the server's typing:stopped may be lost). */
  pruneTyping: (now: number) => void;
  addPending: (message: PendingMessage) => void;
  resolvePending: (clientMessageId: string) => void;
  failPending: (clientMessageId: string, error: string) => void;
  retryPending: (clientMessageId: string) => PendingMessage | null;
  discardPending: (clientMessageId: string) => void;
}

function updatePending(
  pending: RealtimeState['pending'],
  clientMessageId: string,
  change: (m: PendingMessage) => PendingMessage | null,
): RealtimeState['pending'] {
  const next: RealtimeState['pending'] = {};
  for (const [conversationId, list] of Object.entries(pending)) {
    const updated = list.flatMap((m) => {
      if (m.clientMessageId !== clientMessageId) return [m];
      const changed = change(m);
      return changed ? [changed] : [];
    });
    if (updated.length > 0) next[conversationId] = updated;
  }
  return next;
}

export function createRealtimeStore() {
  return createStore<RealtimeState>()((set, get) => ({
    status: 'idle',
    online: {},
    lastSeen: {},
    typing: {},
    pending: {},

    setStatus: (status) => {
      set({ status });
    },

    setPresence: (userId, isOnline, lastSeenAt) => {
      set((s) => {
        const online = isOnline
          ? { ...s.online, [userId]: true as const }
          : Object.fromEntries(Object.entries(s.online).filter(([id]) => id !== userId));
        return {
          online,
          lastSeen: lastSeenAt === undefined ? s.lastSeen : { ...s.lastSeen, [userId]: lastSeenAt },
        };
      });
    },

    setTyping: (conversationId, userId, expiresAt) => {
      set((s) => {
        const current = s.typing[conversationId] ?? {};
        const room =
          expiresAt === null
            ? Object.fromEntries(Object.entries(current).filter(([id]) => id !== userId))
            : { ...current, [userId]: expiresAt };
        return { typing: { ...s.typing, [conversationId]: room } };
      });
    },

    pruneTyping: (now) => {
      const typing = get().typing;
      let changed = false;
      const next: RealtimeState['typing'] = {};
      for (const [conversationId, room] of Object.entries(typing)) {
        const kept = Object.fromEntries(Object.entries(room).filter(([, at]) => at > now));
        if (Object.keys(kept).length !== Object.keys(room).length) changed = true;
        next[conversationId] = kept;
      }
      if (changed) set({ typing: next });
    },

    addPending: (message) => {
      set((s) => ({
        pending: {
          ...s.pending,
          [message.conversationId]: [...(s.pending[message.conversationId] ?? []), message],
        },
      }));
    },

    resolvePending: (clientMessageId) => {
      set((s) => ({ pending: updatePending(s.pending, clientMessageId, () => null) }));
    },

    failPending: (clientMessageId, error) => {
      set((s) => ({
        pending: updatePending(s.pending, clientMessageId, (m) => ({
          ...m,
          status: 'failed',
          error,
        })),
      }));
    },

    retryPending: (clientMessageId) => {
      let found: PendingMessage | null = null;
      set((s) => ({
        pending: updatePending(s.pending, clientMessageId, (m) => {
          found = { ...m, status: 'sending', error: undefined };
          return found;
        }),
      }));
      return found;
    },

    discardPending: (clientMessageId) => {
      set((s) => ({ pending: updatePending(s.pending, clientMessageId, () => null) }));
    },
  }));
}

export type RealtimeStore = ReturnType<typeof createRealtimeStore>;
