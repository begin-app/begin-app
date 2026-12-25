/**
 * Realtime messaging over real WebSockets: the actual Hono app on a local port, the
 * in-process hub, `ws` clients carrying real Better Auth session cookies, and an isolated
 * libSQL database. Nothing is mocked between the socket and the database.
 */
// The app must load before @begin/validators: importing @hono/zod-openapi is what adds
// `.openapi()` to the shared zod schemas the route modules decorate.
import { createTestHarness, extractCookie, type TestHarness, type TestUser } from '../helpers/app';
import { REALTIME_CLOSE_CODES, REALTIME_MAX_FRAME_BYTES } from '@begin/validators';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, openDirect } from '../helpers/fixtures';
import { startRealtimeServer, type RealtimeServer } from '../helpers/realtime-node';
import { connect, UpgradeRejected, type TestSocket } from '../helpers/ws-client';

let h: TestHarness;
let server: RealtimeServer;
let alice: TestUser;
let bob: TestUser;
let carol: TestUser;
const open: TestSocket[] = [];

async function start(hub: Parameters<typeof startRealtimeServer>[0]['hub'] = {}) {
  return startRealtimeServer({
    db: h.db,
    env: h.env,
    hub: { typingTtlMs: 250, ...hub },
  });
}

async function client(user: TestUser, base = server) {
  const socket = await connect(base.url, { cookie: user.cookie });
  open.push(socket);
  return socket;
}

/** REST against the running server, so its publishes reach this server's hub. */
async function api(path: string, user: TestUser, body?: unknown) {
  const res = await fetch(server.url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      cookie: user.cookie,
      origin: 'http://localhost:5173',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as { data: { id: string } } };
}

let n = 0;
const cid = () => `cid-${++n}-${crypto.randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  h = await createTestHarness();
  alice = await createPerson(h, 'Alice');
  bob = await createPerson(h, 'Bob');
  carol = await createPerson(h, 'Carol');
  server = await start();
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});
afterAll(async () => {
  await server.close();
  h.cleanup();
});

describe('the two-person conversation, end to end', () => {
  it('connects, sends, receives, replies, survives a disconnect and restores history', async () => {
    const conversationId = await openDirect(h, alice, bob);

    // 1–2. Both connect with their own session cookie.
    const a = await client(alice);
    let b = await client(bob);
    a.send({ type: 'presence:subscribe', data: { userIds: [bob.id] } });
    await a.next('presence:online', (e) => e.data.userId === bob.id);
    for (const s of [a, b]) s.send({ type: 'conversation:join', data: { conversationId } });

    // 3–4. Alice sends; Bob receives it live; Alice's own event acknowledges it.
    const first = cid();
    a.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: first, content: 'Hi Bob!' },
    });
    const atBob = await b.next('message:created');
    expect(atBob.data.message).toMatchObject({
      content: 'Hi Bob!',
      senderId: alice.id,
      conversationId,
      clientMessageId: first,
    });
    const ack = await a.next('message:created', (e) => e.data.message.clientMessageId === first);
    expect(ack.data.message.id).toBe(atBob.data.message.id);
    // Bob was online, so Alice learns it was delivered.
    await a.next('message:delivered', (e) => e.data.userId === bob.id);

    // 5. Bob replies; Alice receives it.
    b.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'Hey Alice' },
    });
    const reply = await a.next('message:created', (e) => e.data.message.senderId === bob.id);
    expect(reply.data.message.content).toBe('Hey Alice');

    // 6. Bob disconnects; Alice sees him go offline.
    await b.close();
    open.splice(open.indexOf(b), 1);
    const offline = await a.next('presence:offline', (e) => e.data.userId === bob.id);
    expect(offline.data.lastSeenAt).toEqual(expect.any(String));

    // 7. Alice writes while Bob is away: stored, not delivered.
    a.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'Ping me later' },
    });
    await a.next('message:created', (e) => e.data.message.content === 'Ping me later');
    await a.none('message:delivered', (e) => e.data.userId === bob.id, 150);

    // 8. Bob reconnects: he is online again and the pending message becomes delivered.
    b = await client(bob);
    await a.next('presence:online', (e) => e.data.userId === bob.id);
    await a.next('message:delivered', (e) => e.data.userId === bob.id);

    // 9. Bob restores the history he missed over REST, in order.
    const history = await h.json(`/api/v1/conversations/${conversationId}/messages`, {
      cookie: bob.cookie,
    });
    expect(history.body.data.map((m: { content: string }) => m.content).reverse()).toEqual([
      'Hi Bob!',
      'Hey Alice',
      'Ping me later',
    ]);
    const unread = await h.json(`/api/v1/conversations/${conversationId}`, { cookie: bob.cookie });
    expect(unread.body.data.unreadCount).toBe(1);

    // 10. Bob reads; Alice gets the receipt, and the unread count clears.
    b.send({ type: 'message:read', data: { conversationId } });
    const receipt = await a.next('message:read', (e) => e.data.userId === bob.id);
    expect(receipt.data.conversationId).toBe(conversationId);
    const cleared = await h.json(`/api/v1/conversations/${conversationId}`, { cookie: bob.cookie });
    expect(cleared.body.data.unreadCount).toBe(0);
  });
});

describe('connection security', () => {
  it('rejects an upgrade without a session (401)', async () => {
    await expect(connect(server.url)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects an upgrade from an untrusted origin (403) or with no origin', async () => {
    await expect(
      connect(server.url, { cookie: alice.cookie, origin: 'https://evil.example' }),
    ).rejects.toBeInstanceOf(UpgradeRejected);
    await expect(connect(server.url, { cookie: alice.cookie, origin: null })).rejects.toMatchObject(
      { status: 403 },
    );
  });

  it('rejects a forged cookie', async () => {
    await expect(
      connect(server.url, { cookie: 'better-auth.session_token=forged.value' }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('ignores a client-supplied sender id (no impersonation)', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const b = await client(bob);
    const a = await client(alice);
    a.send({
      type: 'message:send',
      data: {
        conversationId,
        clientMessageId: cid(),
        content: 'who sent this?',
        senderId: bob.id,
        userId: bob.id,
      },
    });
    const got = await b.next('message:created', (e) => e.data.message.content === 'who sent this?');
    expect(got.data.message.senderId).toBe(alice.id);
  });

  it('blocks joining, typing in or writing to a conversation the user is not in', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const b = await client(bob);
    b.send({ type: 'conversation:join', data: { conversationId } });
    const c = await client(carol);

    c.send({ type: 'conversation:join', ref: 'join-1', data: { conversationId } });
    expect((await c.next('error', (e) => e.data.ref === 'join-1')).data.code).toBe('NOT_FOUND');

    c.send({ type: 'typing:start', ref: 'type-1', data: { conversationId } });
    expect((await c.next('error', (e) => e.data.ref === 'type-1')).data.code).toBe('NOT_FOUND');
    await b.none('typing:started', (e) => e.data.userId === carol.id, 150);

    c.send({
      type: 'message:send',
      ref: 'send-1',
      data: { conversationId, clientMessageId: cid(), content: 'let me in' },
    });
    expect((await c.next('error', (e) => e.data.ref === 'send-1')).data.code).toBe('NOT_FOUND');
    await b.none('message:created', (e) => e.data.message.content === 'let me in', 150);
  });

  it('only shares presence between people who share a conversation', async () => {
    const c = await client(carol);
    c.send({ type: 'presence:subscribe', data: { userIds: [alice.id] } });
    const denied = await c.next('error');
    expect(denied.data.code).toBe('FORBIDDEN');
    await c.none('presence:online', (e) => e.data.userId === alice.id, 100);
  });

  it('closes the socket once the session is revoked (sign-out)', async () => {
    const strict = await start({ sessionRecheckMs: 0 });
    try {
      const session = await h.signUp();
      const s = await connect(strict.url, { cookie: session.cookie });
      s.send({ type: 'ping' });
      await s.next('pong');
      const out = await h.request('/api/auth/sign-out', { method: 'POST', cookie: session.cookie });
      expect(out.status).toBe(200);
      s.send({ type: 'ping' });
      expect((await s.next('error')).data.code).toBe('SESSION_EXPIRED');
      expect((await s.closed()).code).toBe(REALTIME_CLOSE_CODES.sessionExpired);
    } finally {
      await strict.close();
    }
  });
});

describe('malformed and abusive input', () => {
  it('answers malformed frames with errors and keeps the connection usable', async () => {
    const a = await client(alice);
    a.sendRaw('{not json');
    expect((await a.next('error')).data).toMatchObject({ code: 'VALIDATION_ERROR' });

    a.send({ type: 'message:teleport', ref: 'bad-type', data: {} });
    expect((await a.next('error')).data).toMatchObject({
      code: 'VALIDATION_ERROR',
      ref: 'bad-type',
    });

    a.send({
      type: 'message:send',
      ref: 'empty',
      data: { conversationId: crypto.randomUUID(), clientMessageId: cid(), content: '   ' },
    });
    expect((await a.next('error')).data).toMatchObject({ code: 'VALIDATION_ERROR', ref: 'empty' });

    a.sendRaw(Buffer.from([1, 2, 3]));
    expect((await a.next('error')).data.code).toBe('VALIDATION_ERROR');

    a.sendRaw(JSON.stringify({ type: 'ping', pad: 'x'.repeat(REALTIME_MAX_FRAME_BYTES) }));
    expect((await a.next('error')).data.code).toBe('PAYLOAD_TOO_LARGE');

    a.send({ type: 'ping' });
    await a.next('pong');
  });

  it('cuts off frames far beyond the limit at the transport (1009)', async () => {
    const a = await client(alice);
    a.sendRaw('x'.repeat(REALTIME_MAX_FRAME_BYTES * 3));
    expect((await a.closed()).code).toBe(1009);
  });

  it('rate-limits message writes per connection', async () => {
    const limited = await start({ messageRateLimit: { capacity: 2, refillPerSecond: 0.001 } });
    try {
      const conversationId = await openDirect(h, alice, bob);
      const a = await client(alice, limited);
      for (let i = 0; i < 3; i++) {
        a.send({
          type: 'message:send',
          ref: `burst-${i}`,
          data: { conversationId, clientMessageId: cid(), content: `burst ${i}` },
        });
      }
      const error = await a.next('error', (e) => e.data.ref === 'burst-2');
      expect(error.data.code).toBe('RATE_LIMITED');
    } finally {
      await limited.close();
    }
  });

  it('closes connections that keep violating the protocol', async () => {
    const strict = await start({ maxViolations: 3 });
    try {
      const a = await connect(strict.url, { cookie: alice.cookie });
      for (let i = 0; i < 5; i++) a.sendRaw('nope');
      expect((await a.closed()).code).toBe(REALTIME_CLOSE_CODES.abuse);
    } finally {
      await strict.close();
    }
  });
});

describe('delivery semantics', () => {
  it('does not duplicate a retried message', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const a = await client(alice);
    const b = await client(bob);
    const clientMessageId = cid();
    const frame = {
      type: 'message:send',
      data: { conversationId, clientMessageId, content: 'only once' },
    };
    a.send(frame);
    a.send(frame);
    const one = await a.next(
      'message:created',
      (e) => e.data.message.clientMessageId === clientMessageId,
    );
    const two = await a.next(
      'message:created',
      (e) => e.data.message.clientMessageId === clientMessageId,
    );
    expect(two.data.message.id).toBe(one.data.message.id);
    await b.next('message:created', (e) => e.data.message.clientMessageId === clientMessageId);
    await b.none('message:created', (e) => e.data.message.clientMessageId === clientMessageId, 200);

    const history = await h.json(`/api/v1/conversations/${conversationId}/messages?limit=100`, {
      cookie: bob.cookie,
    });
    const copies = history.body.data.filter(
      (m: { clientMessageId: string }) => m.clientMessageId === clientMessageId,
    );
    expect(copies).toHaveLength(1);
  });

  it('broadcasts edits and soft deletes, and refuses edits by others', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const a = await client(alice);
    const b = await client(bob);
    a.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'tpyo' },
    });
    const { data } = await b.next('message:created', (e) => e.data.message.content === 'tpyo');
    const messageId = data.message.id;

    b.send({ type: 'message:edit', ref: 'not-mine', data: { messageId, content: 'mine now' } });
    expect((await b.next('error', (e) => e.data.ref === 'not-mine')).data.code).toBe('FORBIDDEN');

    a.send({ type: 'message:edit', data: { messageId, content: 'typo' } });
    const edited = await b.next('message:updated');
    expect(edited.data.message).toMatchObject({
      id: messageId,
      content: 'typo',
      editedAt: expect.any(String),
    });

    a.send({ type: 'message:delete', data: { messageId } });
    const deleted = await b.next('message:deleted');
    expect(deleted.data.message).toMatchObject({
      id: messageId,
      content: null,
      deletedAt: expect.any(String),
    });
  });

  it('reaches every tab, and keeps presence online until the last tab closes', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const tab1 = await client(alice);
    const tab2 = await client(alice);
    const b = await client(bob);
    b.send({ type: 'presence:subscribe', data: { userIds: [alice.id] } });
    await b.next('presence:online', (e) => e.data.userId === alice.id);

    b.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'to all tabs' },
    });
    await tab1.next('message:created', (e) => e.data.message.content === 'to all tabs');
    await tab2.next('message:created', (e) => e.data.message.content === 'to all tabs');

    // A message sent from one tab also appears in the sender's other tab.
    tab1.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'from tab 1' },
    });
    await tab2.next('message:created', (e) => e.data.message.content === 'from tab 1');

    await tab1.close();
    await b.none('presence:offline', (e) => e.data.userId === alice.id, 150);
    await tab2.close();
    await b.next('presence:offline', (e) => e.data.userId === alice.id);
  });

  it('cleans up after an abrupt network drop and accepts the reconnect', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const a = await client(alice);
    a.send({ type: 'presence:subscribe', data: { userIds: [bob.id] } });
    // The subscription answers with Bob's current state first.
    await a.next('presence:offline', (e) => e.data.userId === bob.id);
    const dropped = await client(bob);
    await a.next('presence:online', (e) => e.data.userId === bob.id);

    dropped.ws.terminate(); // no close handshake, like a lost network
    await a.next('presence:offline', (e) => e.data.userId === bob.id);
    expect(server.realtime.hub.isOnline(bob.id)).toBe(false);

    const back = await client(bob);
    await a.next('presence:online', (e) => e.data.userId === bob.id);
    a.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'welcome back' },
    });
    await back.next('message:created', (e) => e.data.message.content === 'welcome back');
  });

  it('shows typing to joined members and expires it without a stop', async () => {
    const conversationId = await openDirect(h, alice, bob);
    const a = await client(alice);
    const b = await client(bob);
    b.send({ type: 'conversation:join', data: { conversationId } });
    await b.none('error', undefined, 50);
    a.send({ type: 'typing:start', data: { conversationId } });
    const started = await b.next('typing:started');
    expect(started.data).toMatchObject({ conversationId, userId: alice.id });
    await a.none('typing:started', undefined, 50); // never echoed to the typist
    const stopped = await b.next('typing:stopped', undefined, 2000);
    expect(stopped.data).toMatchObject({ conversationId, userId: alice.id });

    // An explicit stop, and sending a message, also end typing.
    a.send({ type: 'typing:start', data: { conversationId } });
    await b.next('typing:started');
    a.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'done typing' },
    });
    await b.next('typing:stopped');
  });

  it('pushes REST changes (new conversations, read receipts) to connected clients', async () => {
    const dave = await createPerson(h, 'Dave');
    const d = await client(dave);
    const c = await client(carol);
    const created = await api('/api/v1/conversations/direct', carol, { userId: dave.id });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect((await d.next('conversation:updated')).data).toEqual({
      conversationId: id,
      reason: 'created',
    });
    expect((await c.next('conversation:updated')).data.conversationId).toBe(id);

    c.send({
      type: 'message:send',
      data: { conversationId: id, clientMessageId: cid(), content: 'yo' },
    });
    await d.next('message:created');
    const read = await api(`/api/v1/conversations/${id}/read`, dave, {});
    expect(read.status).toBe(200);
    await c.next('message:read', (e) => e.data.userId === dave.id);
  });
});

describe('server restart', () => {
  it('keeps messages in the database across a restart', async () => {
    const first = await start();
    const conversationId = await openDirect(h, alice, carol);
    const a = await connect(first.url, { cookie: alice.cookie });
    a.send({
      type: 'message:send',
      data: { conversationId, clientMessageId: cid(), content: 'before restart' },
    });
    await a.next('message:created');
    await first.close();
    expect((await a.closed()).code).toBe(REALTIME_CLOSE_CODES.goingAway);

    const second = await start();
    try {
      const c = await connect(second.url, { cookie: carol.cookie });
      const history = await h.json(`/api/v1/conversations/${conversationId}/messages`, {
        cookie: carol.cookie,
      });
      expect(history.body.data.map((m: { content: string }) => m.content)).toContain(
        'before restart',
      );
      const a2 = await connect(second.url, { cookie: alice.cookie });
      a2.send({
        type: 'message:send',
        data: { conversationId, clientMessageId: cid(), content: 'after restart' },
      });
      await c.next('message:created', (e) => e.data.message.content === 'after restart');
      await Promise.all([c.close(), a2.close()]);
    } finally {
      await second.close();
    }
  });
});

describe('sign-in cookies', () => {
  it('works with the cookie Better Auth issues at sign-in', async () => {
    const res = await h.request('/api/auth/sign-in/email', {
      method: 'POST',
      body: { email: alice.email, password: 'correct-horse-battery' },
    });
    expect(res.status).toBe(200);
    const s = await connect(server.url, { cookie: extractCookie(res) });
    s.send({ type: 'ping' });
    await s.next('pong');
    await s.close();
  });
});
