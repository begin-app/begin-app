import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { messagingService } from '../../src/modules/messaging';
import { createTestHarness, type TestHarness, type TestUser } from '../helpers/app';
import { createPerson, MISSING_ID, openDirect } from '../helpers/fixtures';

let h: TestHarness;
let alice: TestUser;
let bob: TestUser;
let carol: TestUser;
let dave: TestUser;

beforeAll(async () => {
  h = await createTestHarness();
  alice = await createPerson(h, 'Alice');
  bob = await createPerson(h, 'Bob');
  carol = await createPerson(h, 'Carol');
  dave = await createPerson(h, 'Dave');
});
afterAll(() => {
  h.cleanup();
});

let seq = 0;
const send = (from: TestUser, conversationId: string, content: string) =>
  messagingService.sendMessage(h.db, from.id, {
    conversationId,
    content,
    clientMessageId: `client-${++seq}-${crypto.randomUUID().slice(0, 8)}`,
  });

describe('direct conversations', () => {
  it('creates once, then returns the same conversation to either person', async () => {
    const first = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: alice.cookie,
      body: { userId: bob.id },
    });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ type: 'direct', name: null, unreadCount: 0 });
    expect(first.body.data.members.map((m: { userId: string }) => m.userId).sort()).toEqual(
      [alice.id, bob.id].sort(),
    );

    const again = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: bob.cookie,
      body: { userId: alice.id },
    });
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
  });

  it('creates exactly one conversation under concurrent requests', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        h.json('/api/v1/conversations/direct', {
          method: 'POST',
          cookie: i % 2 ? carol.cookie : dave.cookie,
          body: { userId: i % 2 ? dave.id : carol.id },
        }),
      ),
    );
    const ids = new Set(results.map((r) => r.body.data.id as string));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('rejects messaging yourself, unknown people and missing sessions', async () => {
    const self = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: alice.cookie,
      body: { userId: alice.id },
    });
    expect(self.status).toBe(400);

    const unknown = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: alice.cookie,
      body: { userId: 'no-such-user' },
    });
    expect(unknown.status).toBe(404);

    const noProfile = await h.signUp();
    const notOnboarded = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: alice.cookie,
      body: { userId: noProfile.id },
    });
    expect(notOnboarded.status).toBe(404);

    const anonymous = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      body: { userId: bob.id },
    });
    expect(anonymous.status).toBe(401);
  });
});

describe('history, unread counts and read receipts', () => {
  it('pages history newest first with a cursor and no gaps or repeats', async () => {
    const id = await openDirect(h, alice, bob);
    const sent: string[] = [];
    for (let i = 0; i < 7; i++)
      sent.push((await send(i % 2 ? bob : alice, id, `m${i}`)).message.id);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = cursor ? `?limit=3&cursor=${cursor}` : '?limit=3';
      const res = await h.json(`/api/v1/conversations/${id}/messages${query}`, {
        cookie: bob.cookie,
      });
      expect(res.status).toBe(200);
      seen.push(...res.body.data.map((m: { id: string }) => m.id));
      cursor = res.body.meta.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen.slice(0, 7)).toEqual([...sent].reverse());
  });

  it('rejects a tampered cursor with 400', async () => {
    const id = await openDirect(h, alice, bob);
    const res = await h.json(`/api/v1/conversations/${id}/messages?cursor=bm90LWEtY3Vyc29y`, {
      cookie: alice.cookie,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('counts unread messages from others and clears them on read', async () => {
    const id = await openDirect(h, carol, alice);
    await send(carol, id, 'hello alice');
    await send(carol, id, 'are you there?');
    await send(alice, id, 'my own message is never unread for me');

    const list = await h.json('/api/v1/conversations', { cookie: alice.cookie });
    expect(list.status).toBe(200);
    const row = list.body.data.find((c: { id: string }) => c.id === id);
    // Alice's own reply moved her read mark past Carol's messages.
    expect(row.unreadCount).toBe(0);
    expect(row.lastMessage.content).toBe('my own message is never unread for me');

    const forCarol = await h.json(`/api/v1/conversations/${id}`, { cookie: carol.cookie });
    expect(forCarol.body.data.unreadCount).toBe(1);

    const read = await h.json(`/api/v1/conversations/${id}/read`, {
      method: 'POST',
      cookie: carol.cookie,
      body: {},
    });
    expect(read.status).toBe(200);
    expect(read.body.data.lastReadAt).toEqual(expect.any(String));

    const after = await h.json(`/api/v1/conversations/${id}`, { cookie: carol.cookie });
    expect(after.body.data.unreadCount).toBe(0);

    // Reading again is a no-op that keeps the same mark (no repeated writes).
    const again = await h.json(`/api/v1/conversations/${id}/read`, {
      method: 'POST',
      cookie: carol.cookie,
      body: {},
    });
    expect(again.body.data.lastReadAt).toBe(read.body.data.lastReadAt);
  });

  it('never moves a read mark backwards', async () => {
    const id = await openDirect(h, dave, bob);
    const first = await send(dave, id, 'one');
    await send(dave, id, 'two');
    await h.json(`/api/v1/conversations/${id}/read`, {
      method: 'POST',
      cookie: bob.cookie,
      body: {},
    });
    const back = await h.json(`/api/v1/conversations/${id}/read`, {
      method: 'POST',
      cookie: bob.cookie,
      body: { messageId: first.message.id },
    });
    expect(back.status).toBe(200);
    const view = await h.json(`/api/v1/conversations/${id}`, { cookie: bob.cookie });
    expect(view.body.data.unreadCount).toBe(0);
  });

  it('lists conversations by latest activity with cursor pagination', async () => {
    const page1 = await h.json('/api/v1/conversations?limit=1', { cookie: alice.cookie });
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(1);
    expect(page1.body.meta.nextCursor).toEqual(expect.any(String));
    const page2 = await h.json(
      `/api/v1/conversations?limit=50&cursor=${page1.body.meta.nextCursor}`,
      {
        cookie: alice.cookie,
      },
    );
    const ids = [page1.body.data[0].id, ...page2.body.data.map((c: { id: string }) => c.id)];
    expect(new Set(ids).size).toBe(ids.length);
    const times = [page1.body.data[0], ...page2.body.data].map(
      (c: { lastMessageAt: string | null; createdAt: string }) => c.lastMessageAt ?? c.createdAt,
    );
    expect([...times].sort().reverse()).toEqual(times);
  });
});

describe('access control', () => {
  it('hides other people’s conversations and messages behind 404', async () => {
    const id = await openDirect(h, alice, bob);
    for (const path of [
      `/api/v1/conversations/${id}`,
      `/api/v1/conversations/${id}/messages`,
      `/api/v1/messages/search?q=m&conversationId=${id}`,
    ]) {
      const res = await h.json(path, { cookie: carol.cookie });
      expect(res.status, path).toBe(404);
    }
    const read = await h.json(`/api/v1/conversations/${id}/read`, {
      method: 'POST',
      cookie: carol.cookie,
      body: {},
    });
    expect(read.status).toBe(404);
    const missing = await h.json(`/api/v1/conversations/${MISSING_ID}`, { cookie: alice.cookie });
    expect(missing.status).toBe(404);
  });

  it('never lists another person’s conversations', async () => {
    const id = await openDirect(h, alice, bob);
    const list = await h.json('/api/v1/conversations?limit=100', { cookie: carol.cookie });
    expect(list.body.data.map((c: { id: string }) => c.id)).not.toContain(id);
  });

  it('searches only conversations the caller belongs to, skipping deleted messages', async () => {
    const ab = await openDirect(h, alice, bob);
    const cd = await openDirect(h, carol, dave);
    const needle = `needle${crypto.randomUUID().slice(0, 6)}`;
    await send(alice, ab, `alice ${needle}`);
    await send(carol, cd, `carol ${needle}`);
    const gone = await send(alice, ab, `deleted ${needle}`);
    await messagingService.deleteMessage(h.db, alice.id, { messageId: gone.message.id });

    const res = await h.json(`/api/v1/messages/search?q=${needle}`, { cookie: bob.cookie });
    expect(res.status).toBe(200);
    expect(res.body.data.map((m: { content: string }) => m.content)).toEqual([`alice ${needle}`]);

    const wildcard = await h.json('/api/v1/messages/search?q=%25', { cookie: bob.cookie });
    expect(wildcard.body.data).toEqual([]);
  });
});

describe('groups and members', () => {
  it('creates a group with the caller as owner', async () => {
    const res = await h.json('/api/v1/conversations/groups', {
      method: 'POST',
      cookie: alice.cookie,
      body: { name: 'Launch crew', memberIds: [bob.id, carol.id] },
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ type: 'group', name: 'Launch crew' });
    const roles = Object.fromEntries(
      res.body.data.members.map((m: { userId: string; role: string }) => [m.userId, m.role]),
    );
    expect(roles).toEqual({ [alice.id]: 'owner', [bob.id]: 'member', [carol.id]: 'member' });
  });

  it('validates group input', async () => {
    const empty = await h.json('/api/v1/conversations/groups', {
      method: 'POST',
      cookie: alice.cookie,
      body: { name: '  ', memberIds: [bob.id] },
    });
    expect(empty.status).toBe(400);
    const onlyMe = await h.json('/api/v1/conversations/groups', {
      method: 'POST',
      cookie: alice.cookie,
      body: { name: 'Solo', memberIds: [alice.id] },
    });
    expect(onlyMe.status).toBe(400);
    const unknown = await h.json('/api/v1/conversations/groups', {
      method: 'POST',
      cookie: alice.cookie,
      body: { name: 'Ghosts', memberIds: ['ghost-user'] },
    });
    expect(unknown.status).toBe(400);
  });

  it('lets only the owner add or remove people, and anyone leave', async () => {
    const created = await h.json('/api/v1/conversations/groups', {
      method: 'POST',
      cookie: alice.cookie,
      body: { name: 'Build night', memberIds: [bob.id] },
    });
    const id = created.body.data.id as string;

    const byMember = await h.json(`/api/v1/conversations/${id}/members`, {
      method: 'POST',
      cookie: bob.cookie,
      body: { userIds: [carol.id] },
    });
    expect(byMember.status).toBe(403);

    const added = await h.json(`/api/v1/conversations/${id}/members`, {
      method: 'POST',
      cookie: alice.cookie,
      body: { userIds: [carol.id, dave.id] },
    });
    expect(added.status).toBe(200);
    expect(added.body.data.members).toHaveLength(4);

    const kick = await h.json(`/api/v1/conversations/${id}/members/${carol.id}`, {
      method: 'DELETE',
      cookie: bob.cookie,
    });
    expect(kick.status).toBe(403);

    const removed = await h.json(`/api/v1/conversations/${id}/members/${carol.id}`, {
      method: 'DELETE',
      cookie: alice.cookie,
    });
    expect(removed.status).toBe(200);
    expect((await h.json(`/api/v1/conversations/${id}`, { cookie: carol.cookie })).status).toBe(
      404,
    );

    // The owner leaves: ownership passes to the longest-standing member.
    const left = await h.json(`/api/v1/conversations/${id}/members/${alice.id}`, {
      method: 'DELETE',
      cookie: alice.cookie,
    });
    expect(left.body.data).toEqual({ removed: true, conversationDeleted: false });
    const view = await h.json(`/api/v1/conversations/${id}`, { cookie: bob.cookie });
    const bobRole = view.body.data.members.find(
      (m: { userId: string }) => m.userId === bob.id,
    ).role;
    expect(bobRole).toBe('owner');
  });

  it('refuses member management on direct conversations', async () => {
    const id = await openDirect(h, alice, bob);
    const res = await h.json(`/api/v1/conversations/${id}/members`, {
      method: 'POST',
      cookie: alice.cookie,
      body: { userIds: [carol.id] },
    });
    expect(res.status).toBe(400);
  });
});

describe('message changes', () => {
  it('is idempotent per clientMessageId', async () => {
    const id = await openDirect(h, alice, bob);
    const input = { conversationId: id, content: 'once', clientMessageId: 'retry-me-123' };
    const first = await messagingService.sendMessage(h.db, alice.id, input);
    const retry = await messagingService.sendMessage(h.db, alice.id, input);
    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.message.id).toBe(first.message.id);
    const concurrent = await Promise.all(
      Array.from({ length: 4 }, () =>
        messagingService.sendMessage(h.db, alice.id, { ...input, clientMessageId: 'racing-123' }),
      ),
    );
    expect(new Set(concurrent.map((r) => r.message.id)).size).toBe(1);
    expect(concurrent.filter((r) => r.created)).toHaveLength(1);
  });

  it('lets only the sender edit or delete, and hides deleted content', async () => {
    const id = await openDirect(h, alice, bob);
    const { message } = await send(alice, id, 'first draft');
    await expect(
      messagingService.editMessage(h.db, bob.id, { messageId: message.id, content: 'hijack' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      messagingService.editMessage(h.db, carol.id, { messageId: message.id, content: 'x' }),
    ).rejects.toMatchObject({ status: 404 });

    const edited = await messagingService.editMessage(h.db, alice.id, {
      messageId: message.id,
      content: 'final draft',
    });
    expect(edited.message).toMatchObject({ content: 'final draft', editedAt: expect.any(String) });

    const deleted = await messagingService.deleteMessage(h.db, alice.id, { messageId: message.id });
    expect(deleted.message).toMatchObject({ content: null, deletedAt: expect.any(String) });
    const again = await messagingService.deleteMessage(h.db, alice.id, { messageId: message.id });
    expect(again.changed).toBe(false);
    await expect(
      messagingService.editMessage(h.db, alice.id, { messageId: message.id, content: 'back' }),
    ).rejects.toMatchObject({ status: 409 });

    const history = await h.json(`/api/v1/conversations/${id}/messages`, { cookie: bob.cookie });
    const shown = history.body.data.find((m: { id: string }) => m.id === message.id);
    expect(shown).toMatchObject({ content: null, deletedAt: expect.any(String) });
  });

  it('refuses sending into a conversation the sender does not belong to', async () => {
    const id = await openDirect(h, alice, bob);
    await expect(
      messagingService.sendMessage(h.db, carol.id, {
        conversationId: id,
        content: 'intruder',
        clientMessageId: 'intruder-001',
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('openapi', () => {
  it('documents the messaging endpoints', async () => {
    const { body } = await h.json('/api/v1/openapi.json');
    for (const path of [
      '/api/v1/conversations',
      '/api/v1/conversations/direct',
      '/api/v1/conversations/groups',
      '/api/v1/conversations/{conversationId}',
      '/api/v1/conversations/{conversationId}/messages',
      '/api/v1/conversations/{conversationId}/read',
      '/api/v1/conversations/{conversationId}/members',
      '/api/v1/conversations/{conversationId}/members/{userId}',
      '/api/v1/messages/search',
    ]) {
      expect(body.paths, path).toHaveProperty([path]);
    }
  });
});
