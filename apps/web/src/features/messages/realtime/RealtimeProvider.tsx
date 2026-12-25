/**
 * The one place the app talks to the realtime socket. Mounted once in the signed-in shell
 * (AppShell), so every page shares a single connection per tab; it is closed when the shell
 * unmounts, which includes logging out.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useStore } from 'zustand';
import { useApi } from '~/app/providers/ApiProvider';
import type { ApiClient } from '~/lib/api';
import { ApiError } from '~/lib/api-error';
import { qk } from '~/lib/query-keys';
import { markConversationRead, newClientMessageId } from '../conversations';
import { applyServerEvent, type ConversationPages } from './cache';
import { RealtimeClient, type ConnectionStatus } from './client';
import { createRealtimeStore, type RealtimeState, type RealtimeStore } from './store';

/** A message still unconfirmed this long after sending (while connected) is marked failed. */
const CONFIRM_TIMEOUT_MS = 15_000;

export interface Realtime {
  store: RealtimeStore;
  /** Sends a message optimistically. Returns its clientMessageId. */
  sendMessage: (conversationId: string, content: string) => string;
  retry: (clientMessageId: string) => void;
  editMessage: (messageId: string, content: string) => void;
  deleteMessage: (messageId: string) => void;
  markRead: (conversationId: string) => void;
  setTyping: (conversationId: string, typing: boolean) => void;
  join: (conversationId: string) => void;
  leave: (conversationId: string) => void;
  watchPresence: (userIds: readonly string[]) => void;
  /** The conversation currently on screen (its new messages are read, not unread). */
  setActiveConversation: (conversationId: string | null) => void;
  reconnect: () => void;
}

const RealtimeContext = createContext<Realtime | null>(null);

async function sessionIsValid(api: ApiClient): Promise<boolean> {
  const res = await api.api.v1.users.me.$get();
  if (res.status === 401) return false;
  if (!res.ok) throw new ApiError('UNKNOWN', 'Session check failed', res.status);
  return true;
}

function wireClient(
  client: RealtimeClient,
  store: RealtimeStore,
  qc: QueryClient,
  meId: string,
  activeRef: { current: string | null },
) {
  const offStatus = client.onStatus((status: ConnectionStatus) => {
    store.getState().setStatus(status);
  });
  const offOpen = client.onOpen((reconnected) => {
    if (!reconnected) return;
    // Anything may have happened while we were away: refetch what is on screen.
    void qc.invalidateQueries({ queryKey: qk.conversations });
    void qc.invalidateQueries({ queryKey: ['messages'] });
  });
  const offEvent = client.onEvent((event) => {
    const state = store.getState();
    switch (event.type) {
      case 'message:created': {
        const id = event.data.message.clientMessageId;
        const sender = event.data.message.senderId;
        if (id && sender === meId) state.resolvePending(id);
        if (sender) state.setTyping(event.data.message.conversationId, sender, null);
        break;
      }
      case 'typing:started':
        state.setTyping(
          event.data.conversationId,
          event.data.userId,
          Date.parse(event.data.expiresAt),
        );
        return;
      case 'typing:stopped':
        state.setTyping(event.data.conversationId, event.data.userId, null);
        return;
      case 'presence:online':
        state.setPresence(event.data.userId, true);
        return;
      case 'presence:offline':
        state.setPresence(event.data.userId, false, event.data.lastSeenAt);
        return;
      case 'error': {
        const ref = event.data.ref;
        const pending = ref
          ? Object.values(state.pending)
              .flat()
              .find((m) => m.clientMessageId === ref)
          : undefined;
        if (pending && ref) state.failPending(ref, event.data.message);
        else if (event.data.code !== 'FORBIDDEN') {
          console.warn(`[realtime] ${event.data.code}: ${event.data.message}`);
        }
        return;
      }
      default:
        break;
    }
    applyServerEvent(qc, event, { meId, activeConversationId: activeRef.current });
  });
  return () => {
    offStatus();
    offOpen();
    offEvent();
  };
}

export function RealtimeProvider({
  url,
  meId,
  children,
}: {
  /** WebSocket URL of /api/v1/realtime. Without one the app works, without live updates. */
  url: string | null;
  meId: string;
  children: ReactNode;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [store] = useState(createRealtimeStore);
  const clientRef = useRef<RealtimeClient | null>(null);
  const activeRef = useRef<string | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    if (!url) return;
    const client = new RealtimeClient({ url, checkSession: () => sessionIsValid(api) });
    clientRef.current = client;
    const unwire = wireClient(client, store, qc, meId, activeRef);
    const online = () => {
      client.reconnectNow();
    };
    const offline = () => {
      client.wentOffline();
    };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    const prune = setInterval(() => {
      store.getState().pruneTyping(Date.now());
    }, 1000);
    const pendingTimers = timers.current;
    client.start();
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      clearInterval(prune);
      for (const timer of pendingTimers.values()) clearTimeout(timer);
      pendingTimers.clear();
      unwire();
      client.stop();
      clientRef.current = null;
    };
  }, [url, api, qc, meId, store]);

  const watchConfirmation = useCallback(
    (clientMessageId: string) => {
      const existing = timers.current.get(clientMessageId);
      if (existing) clearTimeout(existing);
      const check = () => {
        timers.current.delete(clientMessageId);
        const state = store.getState();
        const still = Object.values(state.pending)
          .flat()
          .find((m) => m.clientMessageId === clientMessageId && m.status === 'sending');
        if (!still) return;
        // Waiting for a connection is not a failure; keep waiting until we are connected.
        if (state.status !== 'connected') {
          timers.current.set(clientMessageId, setTimeout(check, CONFIRM_TIMEOUT_MS));
          return;
        }
        state.failPending(clientMessageId, 'Not delivered. Check your connection and retry.');
      };
      timers.current.set(clientMessageId, setTimeout(check, CONFIRM_TIMEOUT_MS));
    },
    [store],
  );

  const value = useMemo<Realtime>(() => {
    const send = (...args: Parameters<RealtimeClient['send']>) => {
      const client = clientRef.current;
      return client ? client.send(...args) : 'dropped';
    };
    return {
      store,
      sendMessage(conversationId, content) {
        const clientMessageId = newClientMessageId();
        store.getState().addPending({
          clientMessageId,
          conversationId,
          content,
          createdAt: new Date().toISOString(),
          status: 'sending',
        });
        const outcome = send({
          type: 'message:send',
          ref: clientMessageId,
          data: { conversationId, clientMessageId, content },
        });
        if (outcome === 'dropped') {
          store.getState().failPending(clientMessageId, 'Live messaging is unavailable right now.');
        } else {
          watchConfirmation(clientMessageId);
        }
        return clientMessageId;
      },
      retry(clientMessageId) {
        const message = store.getState().retryPending(clientMessageId);
        if (!message) return;
        // Same clientMessageId: if the first attempt did reach the server, this is a no-op.
        const outcome = send({
          type: 'message:send',
          ref: clientMessageId,
          data: {
            conversationId: message.conversationId,
            clientMessageId,
            content: message.content,
          },
        });
        if (outcome === 'dropped') {
          store.getState().failPending(clientMessageId, 'Live messaging is unavailable right now.');
        } else {
          watchConfirmation(clientMessageId);
        }
      },
      editMessage(messageId, content) {
        send({ type: 'message:edit', data: { messageId, content } });
      },
      deleteMessage(messageId) {
        send({ type: 'message:delete', data: { messageId } });
      },
      markRead(conversationId) {
        // Optimistic: the badge clears now; the server confirms with message:read.
        qc.setQueryData<ConversationPages>(qk.conversations, (d) =>
          d
            ? {
                ...d,
                pages: d.pages.map((p) => ({
                  ...p,
                  items: p.items.map((c) =>
                    c.id === conversationId ? { ...c, unreadCount: 0 } : c,
                  ),
                })),
              }
            : d,
        );
        if (store.getState().status === 'connected') {
          send({ type: 'message:read', data: { conversationId } });
        } else {
          void markConversationRead(api, conversationId).catch((error: unknown) => {
            console.warn('[realtime] could not mark read', error);
          });
        }
      },
      setTyping(conversationId, typing) {
        send({ type: typing ? 'typing:start' : 'typing:stop', data: { conversationId } });
      },
      join(conversationId) {
        clientRef.current?.join(conversationId);
      },
      leave(conversationId) {
        clientRef.current?.leave(conversationId);
      },
      watchPresence(userIds) {
        clientRef.current?.watchPresence(userIds);
      },
      setActiveConversation(conversationId) {
        activeRef.current = conversationId;
      },
      reconnect() {
        clientRef.current?.reconnectNow();
      },
    };
  }, [api, qc, store, watchConfirmation]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): Realtime {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error('RealtimeProvider is missing');
  return value;
}

export function useRealtimeState<T>(selector: (state: RealtimeState) => T): T {
  return useStore(useRealtime().store, selector);
}
