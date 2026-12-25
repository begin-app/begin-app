/**
 * Applies realtime events to the TanStack Query cache, so screens rendering REST data
 * update live without refetching. Each function is a pure transformation of cached data;
 * `applyServerEvent` wires them to a QueryClient.
 */
import type { ConversationView, MessageView, ServerEvent } from '@begin/validators';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { qk } from '~/lib/query-keys';
import type { Page } from '../conversations';

export type MessagePages = InfiniteData<Page<MessageView>, string | undefined>;
export type ConversationPages = InfiniteData<Page<ConversationView>, string | undefined>;

/** Inserts or replaces a message in newest-first pages. */
export function upsertMessage(data: MessagePages | undefined, message: MessageView) {
  if (!data) return data;
  const exists = data.pages.some((page) => page.items.some((m) => m.id === message.id));
  if (exists) {
    return {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.map((m) =>
          // Never let an older copy (e.g. a late duplicate ack) overwrite a newer edit.
          m.id === message.id && m.updatedAt <= message.updatedAt ? message : m,
        ),
      })),
    };
  }
  const [first, ...rest] = data.pages;
  if (!first) return { ...data, pages: [{ items: [message], nextCursor: null }] };
  const items = [message, ...first.items].sort((a, b) =>
    a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt),
  );
  return { ...data, pages: [{ ...first, items }, ...rest] };
}

function mapConversations(
  data: ConversationPages | undefined,
  fn: (c: ConversationView) => ConversationView | null,
): ConversationPages | undefined {
  if (!data) return data;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.flatMap((c) => {
        const next = fn(c);
        return next ? [next] : [];
      }),
    })),
  };
}

export function hasConversation(data: ConversationPages | undefined, id: string): boolean {
  return Boolean(data?.pages.some((p) => p.items.some((c) => c.id === id)));
}

/** A new message: becomes the preview, bumps unread for others' messages, moves to top. */
export function applyNewMessage(
  data: ConversationPages | undefined,
  message: MessageView,
  meId: string,
  countAsUnread: boolean,
): ConversationPages | undefined {
  if (!data) return data;
  const c = data.pages.flatMap((p) => p.items).find((x) => x.id === message.conversationId);
  if (!c) return data;
  const isNewer = !c.lastMessage || c.lastMessage.createdAt <= message.createdAt;
  const alreadyCounted = c.lastMessage?.id === message.id;
  const mine = message.senderId === meId;
  const moved: ConversationView = {
    ...c,
    lastMessage: isNewer ? message : c.lastMessage,
    lastMessageAt: isNewer ? message.createdAt : c.lastMessageAt,
    // Sending moves my own read mark on the server too.
    lastReadAt: mine ? message.createdAt : c.lastReadAt,
    unreadCount: mine ? 0 : countAsUnread && !alreadyCounted ? c.unreadCount + 1 : c.unreadCount,
  };
  const pages = data.pages.map((page) => ({
    ...page,
    items: page.items.filter((x) => x.id !== c.id),
  }));
  const [first, ...rest] = pages;
  if (!first) return data;
  return { ...data, pages: [{ ...first, items: [moved, ...first.items] }, ...rest] };
}

export function applyChangedMessage(data: ConversationPages | undefined, message: MessageView) {
  return mapConversations(data, (c) =>
    c.lastMessage?.id === message.id ? { ...c, lastMessage: message } : c,
  );
}

export function applyRead(
  data: ConversationPages | undefined,
  event: { conversationId: string; userId: string; lastReadAt: string },
  meId: string,
) {
  return mapConversations(data, (c) => {
    if (c.id !== event.conversationId) return c;
    const members = c.members.map((m) =>
      m.userId === event.userId
        ? {
            ...m,
            lastReadAt: event.lastReadAt,
            lastDeliveredAt:
              !m.lastDeliveredAt || m.lastDeliveredAt < event.lastReadAt
                ? event.lastReadAt
                : m.lastDeliveredAt,
          }
        : m,
    );
    if (event.userId !== meId) return { ...c, members };
    return { ...c, members, lastReadAt: event.lastReadAt, unreadCount: 0 };
  });
}

export function applyDelivered(
  data: ConversationPages | undefined,
  event: { conversationId: string; userId: string; deliveredAt: string },
) {
  return mapConversations(data, (c) =>
    c.id !== event.conversationId
      ? c
      : {
          ...c,
          members: c.members.map((m) =>
            m.userId === event.userId &&
            (!m.lastDeliveredAt || m.lastDeliveredAt < event.deliveredAt)
              ? { ...m, lastDeliveredAt: event.deliveredAt }
              : m,
          ),
        },
  );
}

export function removeConversation(data: ConversationPages | undefined, id: string) {
  return mapConversations(data, (c) => (c.id === id ? null : c));
}

export interface ApplyContext {
  meId: string;
  /** The conversation on screen and visible: its incoming messages are not counted unread. */
  activeConversationId: string | null;
}

/** Applies one server event to the cache. Returns true if it was a cache-relevant event. */
export function applyServerEvent(qc: QueryClient, event: ServerEvent, ctx: ApplyContext): boolean {
  switch (event.type) {
    case 'message:created': {
      const { message } = event.data;
      qc.setQueryData<MessagePages>(qk.messages(message.conversationId), (d) =>
        upsertMessage(d, message),
      );
      const list = qc.getQueryData<ConversationPages>(qk.conversations);
      if (list && !hasConversation(list, message.conversationId)) {
        void qc.invalidateQueries({ queryKey: qk.conversations });
      } else {
        qc.setQueryData<ConversationPages>(qk.conversations, (d) =>
          applyNewMessage(
            d,
            message,
            ctx.meId,
            ctx.activeConversationId !== message.conversationId,
          ),
        );
      }
      return true;
    }
    case 'message:updated':
    case 'message:deleted': {
      const { message } = event.data;
      qc.setQueryData<MessagePages>(qk.messages(message.conversationId), (d) =>
        upsertMessage(d, message),
      );
      qc.setQueryData<ConversationPages>(qk.conversations, (d) => applyChangedMessage(d, message));
      return true;
    }
    case 'message:read':
      qc.setQueryData<ConversationPages>(qk.conversations, (d) =>
        applyRead(d, event.data, ctx.meId),
      );
      return true;
    case 'message:delivered':
      qc.setQueryData<ConversationPages>(qk.conversations, (d) => applyDelivered(d, event.data));
      return true;
    case 'conversation:updated':
      if (event.data.reason === 'removed') {
        qc.setQueryData<ConversationPages>(qk.conversations, (d) =>
          removeConversation(d, event.data.conversationId),
        );
        qc.removeQueries({ queryKey: qk.messages(event.data.conversationId) });
      } else {
        void qc.invalidateQueries({ queryKey: qk.conversations });
      }
      return true;
    default:
      return false;
  }
}
