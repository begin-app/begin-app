import type { ConversationView, MessageView } from '@begin/validators';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  conversationTitle,
  counterpart,
  newClientMessageId,
  previewText,
  receiptFor,
  unreadConversationCount,
} from '~/features/messages/conversations';
import {
  applyDelivered,
  applyNewMessage,
  applyRead,
  applyServerEvent,
  removeConversation,
  upsertMessage,
  type ConversationPages,
  type MessagePages,
} from '~/features/messages/realtime/cache';
import { createRealtimeStore } from '~/features/messages/realtime/store';
import { qk } from '~/lib/query-keys';

const ME = 'me';
const BOB = 'bob';

function message(id: string, at: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    id,
    conversationId: 'c1',
    senderId: BOB,
    content: `text ${id}`,
    messageType: 'text',
    clientMessageId: null,
    createdAt: at,
    updatedAt: at,
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function conversation(id: string, overrides: Partial<ConversationView> = {}): ConversationView {
  return {
    id,
    type: 'direct',
    name: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastMessageAt: null,
    lastMessage: null,
    unreadCount: 0,
    lastReadAt: null,
    mutedAt: null,
    members: [
      {
        userId: ME,
        name: 'Me Myself',
        image: null,
        role: 'member',
        joinedAt: '',
        lastReadAt: null,
        lastDeliveredAt: null,
      },
      {
        userId: BOB,
        name: 'Bob Builder',
        image: null,
        role: 'member',
        joinedAt: '',
        lastReadAt: null,
        lastDeliveredAt: null,
      },
    ],
    ...overrides,
  };
}

const pages = <T>(...lists: T[][]) => ({
  pages: lists.map((items, i) => ({
    items,
    nextCursor: i < lists.length - 1 ? `p${i + 1}` : null,
  })),
  pageParams: lists.map((_, i) => (i === 0 ? undefined : `p${i}`)),
});

describe('message cache', () => {
  it('inserts new messages in order and never duplicates', () => {
    const data = pages([
      message('m2', '2026-01-02T00:00:00.000Z'),
      message('m1', '2026-01-01T00:00:00.000Z'),
    ]) as MessagePages;
    const added = upsertMessage(data, message('m3', '2026-01-03T00:00:00.000Z'));
    expect(added?.pages[0]?.items.map((m) => m.id)).toEqual(['m3', 'm2', 'm1']);
    const again = upsertMessage(added, message('m3', '2026-01-03T00:00:00.000Z'));
    expect(again?.pages[0]?.items).toHaveLength(3);
    expect(upsertMessage(undefined, message('x', 'y'))).toBeUndefined();
  });

  it('applies edits but ignores stale copies', () => {
    const original = message('m1', '2026-01-01T00:00:00.000Z');
    const edited = { ...original, content: 'edited', updatedAt: '2026-01-01T00:05:00.000Z' };
    const data = pages([original]) as MessagePages;
    const updated = upsertMessage(data, edited);
    expect(updated?.pages[0]?.items[0]?.content).toBe('edited');
    expect(upsertMessage(updated, original)?.pages[0]?.items[0]?.content).toBe('edited');
  });
});

describe('conversation cache', () => {
  it('moves the conversation to the top and counts others’ messages as unread', () => {
    const data = pages([conversation('c0'), conversation('c1')]) as ConversationPages;
    const next = applyNewMessage(data, message('m1', '2026-01-05T00:00:00.000Z'), ME, true);
    const first = next?.pages[0]?.items[0];
    expect(first?.id).toBe('c1');
    expect(first?.unreadCount).toBe(1);
    expect(first?.lastMessage?.id).toBe('m1');
    // The same message again (e.g. reconnect replay) does not count twice.
    const replay = applyNewMessage(next, message('m1', '2026-01-05T00:00:00.000Z'), ME, true);
    expect(replay?.pages[0]?.items[0]?.unreadCount).toBe(1);
  });

  it('treats my own messages and the open conversation as read', () => {
    const data = pages([conversation('c1', { unreadCount: 3 })]) as ConversationPages;
    const mine = applyNewMessage(
      data,
      message('m1', '2026-01-05T00:00:00.000Z', { senderId: ME }),
      ME,
      true,
    );
    expect(mine?.pages[0]?.items[0]).toMatchObject({
      unreadCount: 0,
      lastReadAt: '2026-01-05T00:00:00.000Z',
    });
    const open = applyNewMessage(
      pages([conversation('c1')]),
      message('m2', '2026-01-06T00:00:00.000Z'),
      ME,
      false,
    );
    expect(open?.pages[0]?.items[0]?.unreadCount).toBe(0);
  });

  it('records read and delivery marks per member, never backwards', () => {
    const data = pages([conversation('c1', { unreadCount: 2 })]) as ConversationPages;
    const read = applyRead(
      data,
      { conversationId: 'c1', userId: BOB, lastReadAt: '2026-01-05T00:00:00.000Z' },
      ME,
    );
    const bob = read?.pages[0]?.items[0]?.members.find((m) => m.userId === BOB);
    expect(bob).toMatchObject({
      lastReadAt: '2026-01-05T00:00:00.000Z',
      lastDeliveredAt: '2026-01-05T00:00:00.000Z',
    });
    expect(read?.pages[0]?.items[0]?.unreadCount).toBe(2);
    const mine = applyRead(
      data,
      { conversationId: 'c1', userId: ME, lastReadAt: '2026-01-05T00:00:00.000Z' },
      ME,
    );
    expect(mine?.pages[0]?.items[0]?.unreadCount).toBe(0);
    const delivered = applyDelivered(read, {
      conversationId: 'c1',
      userId: BOB,
      deliveredAt: '2026-01-01T00:00:00.000Z',
    });
    expect(
      delivered?.pages[0]?.items[0]?.members.find((m) => m.userId === BOB)?.lastDeliveredAt,
    ).toBe('2026-01-05T00:00:00.000Z');
  });

  it('removes a conversation the user was removed from', () => {
    const data = pages([conversation('c1'), conversation('c2')]) as ConversationPages;
    expect(removeConversation(data, 'c1')?.pages[0]?.items.map((c) => c.id)).toEqual(['c2']);
  });

  it('wires events to a QueryClient', () => {
    const qc = new QueryClient();
    qc.setQueryData(qk.conversations, pages([conversation('c1')]));
    qc.setQueryData(qk.messages('c1'), pages([]));
    const created = message('m9', '2026-02-01T00:00:00.000Z');
    expect(
      applyServerEvent(
        qc,
        { type: 'message:created', data: { message: created } },
        { meId: ME, activeConversationId: null },
      ),
    ).toBe(true);
    expect(qc.getQueryData<MessagePages>(qk.messages('c1'))?.pages[0]?.items[0]?.id).toBe('m9');
    expect(
      qc.getQueryData<ConversationPages>(qk.conversations)?.pages[0]?.items[0]?.unreadCount,
    ).toBe(1);

    applyServerEvent(
      qc,
      {
        type: 'message:deleted',
        data: {
          message: {
            ...created,
            content: null,
            deletedAt: 'x',
            updatedAt: '2026-02-02T00:00:00.000Z',
          },
        },
      },
      { meId: ME, activeConversationId: null },
    );
    expect(
      qc.getQueryData<MessagePages>(qk.messages('c1'))?.pages[0]?.items[0]?.content,
    ).toBeNull();
    expect(
      qc.getQueryData<ConversationPages>(qk.conversations)?.pages[0]?.items[0]?.lastMessage
        ?.content,
    ).toBeNull();

    applyServerEvent(
      qc,
      { type: 'conversation:updated', data: { conversationId: 'c1', reason: 'removed' } },
      { meId: ME, activeConversationId: null },
    );
    expect(qc.getQueryData<ConversationPages>(qk.conversations)?.pages[0]?.items).toEqual([]);
    expect(
      applyServerEvent(
        qc,
        { type: 'pong', data: { at: 'x' } },
        { meId: ME, activeConversationId: null },
      ),
    ).toBe(false);
  });
});

describe('realtime store', () => {
  it('tracks presence, typing with expiry, and pending messages', () => {
    const store = createRealtimeStore();
    const s = store.getState;
    s().setPresence(BOB, true);
    expect(s().online[BOB]).toBe(true);
    s().setPresence(BOB, false, '2026-01-01T00:00:00.000Z');
    expect(s().online[BOB]).toBeUndefined();
    expect(s().lastSeen[BOB]).toBe('2026-01-01T00:00:00.000Z');

    s().setTyping('c1', BOB, 1000);
    s().pruneTyping(500);
    expect(s().typing.c1?.[BOB]).toBe(1000);
    s().pruneTyping(1000);
    expect(s().typing.c1?.[BOB]).toBeUndefined();

    s().addPending({
      clientMessageId: 'p1',
      conversationId: 'c1',
      content: 'hi',
      createdAt: 'x',
      status: 'sending',
    });
    s().failPending('p1', 'nope');
    expect(s().pending.c1?.[0]).toMatchObject({ status: 'failed', error: 'nope' });
    expect(s().retryPending('p1')).toMatchObject({ status: 'sending' });
    expect(s().retryPending('missing')).toBeNull();
    s().resolvePending('p1');
    expect(s().pending.c1).toBeUndefined();
  });
});

describe('conversation helpers', () => {
  const c = conversation('c1', {
    lastMessage: message('m1', '2026-01-05T00:00:00.000Z', { senderId: ME, content: 'see you' }),
  });

  it('names and previews conversations from the viewer’s side', () => {
    expect(conversationTitle(c, ME)).toBe('Bob Builder');
    expect(counterpart(c, ME)?.userId).toBe(BOB);
    expect(previewText(c, ME)).toBe('You: see you');
    expect(previewText(conversation('c2'), ME)).toBe('No messages yet');
    const group = conversation('g', {
      type: 'group',
      name: 'Crew',
      lastMessage: message('m2', 'x', { content: null, deletedAt: 'x' }),
    });
    expect(conversationTitle(group, ME)).toBe('Crew');
    expect(counterpart(group, ME)).toBeNull();
    expect(previewText(group, ME)).toBe('Bob: Message deleted');
  });

  it('derives sent / delivered / read from member marks', () => {
    const mine = message('m1', '2026-01-05T00:00:00.000Z', { senderId: ME });
    expect(receiptFor(mine, c, ME)).toBe('sent');
    const delivered = conversation('c1', {
      members: c.members.map((m) =>
        m.userId === BOB ? { ...m, lastDeliveredAt: '2026-01-05T00:00:00.000Z' } : m,
      ),
    });
    expect(receiptFor(mine, delivered, ME)).toBe('delivered');
    const read = conversation('c1', {
      members: c.members.map((m) =>
        m.userId === BOB ? { ...m, lastReadAt: '2026-01-06T00:00:00.000Z' } : m,
      ),
    });
    expect(receiptFor(mine, read, ME)).toBe('read');
  });

  it('counts conversations with unread messages, ignoring muted ones', () => {
    expect(
      unreadConversationCount([
        {
          items: [
            conversation('a', { unreadCount: 2 }),
            conversation('b'),
            conversation('m', { unreadCount: 5, mutedAt: 'x' }),
          ],
          nextCursor: null,
        },
      ]),
    ).toBe(1);
    expect(unreadConversationCount(undefined)).toBe(0);
  });

  it('makes client message ids the server accepts', () => {
    const id = newClientMessageId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(newClientMessageId()).not.toBe(id);
  });
});
