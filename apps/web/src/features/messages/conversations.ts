/**
 * Direct and group conversations: REST calls (initial and historical data) and the pure
 * helpers the Messages screens use. Live updates arrive over the realtime socket and are
 * applied to the same query cache (see realtime/cache.ts).
 */
import type { ConversationView, MessageView } from '@begin/validators';
import { infiniteQueryOptions } from '@tanstack/react-query';
import type { ApiClient } from '~/lib/api';
import { unwrap, unwrapCursorPage } from '~/lib/api-error';
import { qk } from '~/lib/query-keys';

export type { ConversationView, MessageView };

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const CONVERSATION_PAGE_SIZE = 30;
export const MESSAGE_PAGE_SIZE = 40;

export async function fetchConversations(
  api: ApiClient,
  cursor?: string,
): Promise<Page<ConversationView>> {
  return unwrapCursorPage(
    api.api.v1.conversations.$get({
      query: { limit: String(CONVERSATION_PAGE_SIZE), ...(cursor ? { cursor } : {}) },
    }),
  );
}

/** The conversation list, shared by the Messages page and the nav badge. */
export const conversationsQuery = (api: ApiClient) =>
  infiniteQueryOptions({
    queryKey: qk.conversations,
    queryFn: ({ pageParam }) => fetchConversations(api, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** Conversations with something unread, for the nav badge. */
export function unreadConversationCount(pages: readonly Page<ConversationView>[] | undefined) {
  return (pages ?? []).reduce(
    (n, page) => n + page.items.filter((c) => c.unreadCount > 0 && !c.mutedAt).length,
    0,
  );
}

export async function fetchConversation(api: ApiClient, id: string): Promise<ConversationView> {
  return unwrap(
    api.api.v1.conversations[':conversationId'].$get({ param: { conversationId: id } }),
  );
}

/** Newest first; pass the previous page's `nextCursor` for older messages. */
export async function fetchMessages(
  api: ApiClient,
  conversationId: string,
  cursor?: string,
): Promise<Page<MessageView>> {
  return unwrapCursorPage(
    api.api.v1.conversations[':conversationId'].messages.$get({
      param: { conversationId },
      query: { limit: String(MESSAGE_PAGE_SIZE), ...(cursor ? { cursor } : {}) },
    }),
  );
}

export async function openDirectConversation(
  api: ApiClient,
  userId: string,
): Promise<ConversationView> {
  return unwrap(api.api.v1.conversations.direct.$post({ json: { userId } }));
}

/** REST fallback for read receipts while the socket is down. */
export async function markConversationRead(api: ApiClient, conversationId: string) {
  return unwrap(
    api.api.v1.conversations[':conversationId'].read.$post({
      param: { conversationId },
      json: {},
    }),
  );
}

/** The people in a conversation other than the viewer. */
export function others(conversation: ConversationView, meId: string) {
  return conversation.members.filter((m) => m.userId !== meId);
}

export function conversationTitle(conversation: ConversationView, meId: string): string {
  if (conversation.type === 'group') return conversation.name ?? 'Group';
  return others(conversation, meId)[0]?.name ?? 'Conversation';
}

/** The person whose avatar and presence represent a direct conversation. */
export function counterpart(conversation: ConversationView, meId: string) {
  return conversation.type === 'direct' ? (others(conversation, meId)[0] ?? null) : null;
}

export function previewText(conversation: ConversationView, meId: string): string {
  const last = conversation.lastMessage;
  if (!last) return 'No messages yet';
  const prefix =
    last.senderId === meId
      ? 'You: '
      : conversation.type === 'group'
        ? `${conversation.members.find((m) => m.userId === last.senderId)?.name.split(' ')[0] ?? 'Someone'}: `
        : '';
  return prefix + (last.content ?? 'Message deleted');
}

/** Read and delivery state of one of my messages, from the other members' marks. */
export function receiptFor(
  message: MessageView,
  conversation: ConversationView,
  meId: string,
): 'read' | 'delivered' | 'sent' {
  const members = others(conversation, meId);
  if (members.length === 0) return 'sent';
  const at = message.createdAt;
  if (members.every((m) => m.lastReadAt !== null && m.lastReadAt >= at)) return 'read';
  if (members.every((m) => m.lastDeliveredAt !== null && m.lastDeliveredAt >= at)) {
    return 'delivered';
  }
  return 'sent';
}

/** Compact time for lists: "14:05" today, else "20 Dec". UTC-free: uses the viewer's zone. */
export function listTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(
    'en-GB',
    sameDay ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' },
  ).format(date);
}

export function bubbleTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );
}

/** A client-side id that makes a send idempotent across retries. */
export function newClientMessageId(): string {
  return `c_${crypto.randomUUID().replace(/-/g, '')}`;
}
