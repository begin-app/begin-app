import {
  clientEventSchema,
  messageContentSchema,
  MESSAGE_MAX_LENGTH,
  REALTIME_CLOSE_CODES,
  REALTIME_MAX_FRAME_BYTES,
  serverEventSchema,
} from '@begin/validators';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeCursor, encodeCursor, toCursorPage } from '../../src/lib/cursor';
import { AppError, describeForLog } from '../../src/lib/errors';
import { directKeyFor, toMessageView } from '../../src/modules/messaging/messaging.service';
import { RealtimeHub, type HubOptions } from '../../src/realtime/hub';
import { createInProcessRealtime } from '../../src/realtime/in-process';
import { TokenBucket } from '../../src/realtime/token-bucket';
import { unconfiguredRealtime } from '../../src/realtime/unconfigured';

const CONVERSATION = '3f6c1c9e-2f1e-4b8a-9d55-0b8f8a0a9b1a';

describe('protocol validation', () => {
  it('accepts every documented client event', () => {
    const events = [
      {
        type: 'message:send',
        data: { conversationId: CONVERSATION, clientMessageId: 'abc12345', content: 'hi' },
      },
      { type: 'message:edit', data: { messageId: CONVERSATION, content: 'hi' } },
      { type: 'message:delete', data: { messageId: CONVERSATION } },
      { type: 'message:read', data: { conversationId: CONVERSATION } },
      { type: 'typing:start', data: { conversationId: CONVERSATION } },
      { type: 'typing:stop', data: { conversationId: CONVERSATION } },
      { type: 'conversation:join', data: { conversationId: CONVERSATION } },
      { type: 'conversation:leave', data: { conversationId: CONVERSATION } },
      { type: 'presence:subscribe', data: { userIds: ['u1'] } },
      { type: 'ping', ref: 'r1' },
    ];
    for (const event of events)
      expect(clientEventSchema.safeParse(event).success, event.type).toBe(true);
  });

  it('rejects unknown types, bad ids and missing data', () => {
    for (const bad of [
      { type: 'message:explode', data: {} },
      {
        type: 'message:send',
        data: { conversationId: 'not-a-uuid', clientMessageId: 'abc12345', content: 'x' },
      },
      {
        type: 'message:send',
        data: { conversationId: CONVERSATION, clientMessageId: 'short', content: 'x' },
      },
      {
        type: 'message:send',
        data: { conversationId: CONVERSATION, clientMessageId: 'has space!', content: 'x' },
      },
      { type: 'presence:subscribe', data: { userIds: [] } },
      { type: 'typing:start' },
      'just a string',
      null,
    ]) {
      expect(clientEventSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('strips fields a client might use to impersonate someone', () => {
    const parsed = clientEventSchema.parse({
      type: 'message:send',
      data: {
        conversationId: CONVERSATION,
        clientMessageId: 'abc12345',
        content: 'hi',
        senderId: 'victim',
      },
    });
    expect(parsed.type).toBe('message:send');
    expect('data' in parsed && parsed.data).not.toHaveProperty('senderId');
  });

  it('trims content and enforces length and character rules', () => {
    expect(messageContentSchema.parse('  hello\nworld\t ')).toBe('hello\nworld');
    expect(messageContentSchema.safeParse('   ').success).toBe(false);
    expect(messageContentSchema.safeParse('a'.repeat(MESSAGE_MAX_LENGTH)).success).toBe(true);
    expect(messageContentSchema.safeParse('a'.repeat(MESSAGE_MAX_LENGTH + 1)).success).toBe(false);
    expect(messageContentSchema.safeParse('bell\u0007').success).toBe(false);
    expect(messageContentSchema.safeParse('del\u007f').success).toBe(false);
    expect(messageContentSchema.safeParse('emoji 👋 ok').success).toBe(true);
  });

  it('validates server events', () => {
    expect(serverEventSchema.safeParse({ type: 'pong', data: { at: 'now' } }).success).toBe(true);
    expect(
      serverEventSchema.safeParse({ type: 'error', data: { code: 'NOPE', message: 'x' } }).success,
    ).toBe(false);
  });
});

describe('cursors', () => {
  it('round-trips and is URL-safe', () => {
    const cursor = { at: 1_798_000_000_123, id: 'a+b/c=' };
    const encoded = encodeCursor(cursor);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(encoded)).toEqual(cursor);
  });

  it('rejects tampered or foreign cursors as validation errors', () => {
    for (const bad of [
      '',
      'not-base64!',
      encodeCursor({ at: 1, id: '' }),
      btoa('{"at":1}'),
      btoa('[1.5,"x"]'),
    ]) {
      expect(() => decodeCursor(bad)).toThrow(AppError);
    }
  });

  it('builds pages and only offers a next cursor when more rows exist', () => {
    const rows = [1, 2, 3].map((i) => ({ at: 100 - i, id: `m${i}` }));
    const full = toCursorPage(rows, 2, (r) => r);
    expect(full.items).toHaveLength(2);
    expect(decodeCursor(full.nextCursor ?? '')).toEqual({ at: 98, id: 'm2' });
    expect(toCursorPage(rows, 3, (r) => r).nextCursor).toBeNull();
  });
});

describe('messaging helpers', () => {
  it('builds the same direct key whoever starts the conversation', () => {
    expect(directKeyFor('b', 'a')).toBe(directKeyFor('a', 'b'));
    expect(directKeyFor('a', 'b')).toBe('a:b');
  });

  it('hides the content of deleted messages', () => {
    const base = {
      id: 'm',
      conversationId: 'c',
      senderId: 'u',
      content: 'secret',
      messageType: 'text' as const,
      clientMessageId: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      editedAt: null,
      deletedAt: null,
    };
    expect(toMessageView(base).content).toBe('secret');
    expect(toMessageView({ ...base, deletedAt: new Date(1) })).toMatchObject({
      content: null,
      deletedAt: new Date(1).toISOString(),
    });
  });
});

describe('token bucket', () => {
  it('allows a burst, then refills over time', () => {
    const bucket = new TokenBucket(2, 1, 0);
    expect(bucket.take(0)).toBe(true);
    expect(bucket.take(0)).toBe(true);
    expect(bucket.take(0)).toBe(false);
    expect(bucket.take(999)).toBe(false);
    expect(bucket.take(1000)).toBe(true);
    expect(bucket.take(60_000)).toBe(true);
    expect(bucket.take(60_000)).toBe(true);
    expect(bucket.take(60_000)).toBe(false); // never above capacity
  });
});

/** A socket that records what the hub sends and how it closed. */
function fakeSocket() {
  const sent: { type: string; data: Record<string, unknown> }[] = [];
  const socket = {
    sent,
    closed: null as null | { code: number; reason: string },
    send(data: string) {
      if (socket.closed) throw new Error('socket closed');
      sent.push(JSON.parse(data) as { type: string; data: Record<string, unknown> });
    },
    close(code: number, reason: string) {
      socket.closed = { code, reason };
    },
  };
  return socket;
}

describe('hub without a database', () => {
  let clock = 1_000_000;
  const now = () => clock;
  const identity = (userId: string, ttl = 3_600_000) => ({
    userId,
    sessionId: `s-${userId}`,
    sessionExpiresAt: clock + ttl,
  });
  // Every path tested here must reject or answer before touching the database.
  const getDb: HubOptions['getDb'] = () => {
    throw new Error('database must not be used');
  };
  const hubs: RealtimeHub[] = [];
  const makeHub = (options: Partial<HubOptions> = {}) => {
    const hub = new RealtimeHub({
      getDb,
      now,
      log: () => undefined,
      sessionRecheckMs: Number.POSITIVE_INFINITY,
      ...options,
    });
    // Skip the on-connect delivery query for these database-free tests.
    vi.spyOn(
      hub as unknown as { deliverPending: () => Promise<void> },
      'deliverPending',
    ).mockResolvedValue();
    hubs.push(hub);
    return hub;
  };
  afterEach(() => {
    for (const hub of hubs.splice(0)) hub.shutdown();
    vi.restoreAllMocks();
  });

  it('answers ping and rejects bad frames with typed errors', async () => {
    const hub = makeHub();
    const s = fakeSocket();
    const id = hub.open(s, identity('u1')) ?? '';
    await hub.receive(id, JSON.stringify({ type: 'ping' }));
    await hub.receive(id, '{oops');
    await hub.receive(id, JSON.stringify({ type: 'nope', ref: 'r9' }));
    await hub.receive(id, new ArrayBuffer(4));
    await hub.receive(id, 'é'.repeat(REALTIME_MAX_FRAME_BYTES / 2 + 1));
    expect(s.sent.map((e) => [e.type, e.data.code ?? null, e.data.ref ?? null])).toEqual([
      ['pong', null, null],
      ['error', 'VALIDATION_ERROR', null],
      ['error', 'VALIDATION_ERROR', 'r9'],
      ['error', 'VALIDATION_ERROR', null],
      ['error', 'PAYLOAD_TOO_LARGE', null],
    ]);
  });

  it('rate-limits frames and closes after repeated violations', async () => {
    const hub = makeHub({ rateLimit: { capacity: 2, refillPerSecond: 0 }, maxViolations: 2 });
    const s = fakeSocket();
    const id = hub.open(s, identity('u1')) ?? '';
    for (let i = 0; i < 5; i++) await hub.receive(id, JSON.stringify({ type: 'ping' }));
    expect(s.sent.filter((e) => e.type === 'pong')).toHaveLength(2);
    expect(s.sent.filter((e) => e.data.code === 'RATE_LIMITED')).toHaveLength(3);
    expect(s.closed?.code).toBe(REALTIME_CLOSE_CODES.abuse);
    expect(hub.stats().connections).toBe(0);
  });

  it('tracks several connections per user and caps them', () => {
    const hub = makeHub({ maxConnectionsPerUser: 2 });
    const a = hub.open(fakeSocket(), identity('u1'));
    const b = hub.open(fakeSocket(), identity('u1'));
    const third = fakeSocket();
    expect(hub.open(third, identity('u1'))).toBeNull();
    expect(third.closed?.code).toBe(REALTIME_CLOSE_CODES.policyViolation);
    expect(hub.stats()).toEqual({ connections: 2, users: 1 });
    hub.close(a ?? '');
    expect(hub.isOnline('u1')).toBe(true);
    hub.close(b ?? '');
    hub.close(b ?? ''); // idempotent
    expect(hub.isOnline('u1')).toBe(false);
  });

  it('expires sessions on the next frame and in the sweep', async () => {
    const hub = makeHub();
    const s1 = fakeSocket();
    const s2 = fakeSocket();
    const id1 = hub.open(s1, identity('u1', 1000)) ?? '';
    hub.open(s2, identity('u2', 1000));
    clock += 1000;
    await hub.receive(id1, JSON.stringify({ type: 'ping' }));
    expect(s1.sent.at(-1)?.data.code).toBe('SESSION_EXPIRED');
    expect(s1.closed?.code).toBe(REALTIME_CLOSE_CODES.sessionExpired);
    hub.sweep();
    expect(s2.closed?.code).toBe(REALTIME_CLOSE_CODES.sessionExpired);
    expect(hub.stats().connections).toBe(0);
  });

  it('closes connections that stop sending heartbeats', async () => {
    const hub = makeHub({ staleAfterMs: 5000 });
    const quiet = fakeSocket();
    const chatty = fakeSocket();
    hub.open(quiet, identity('u1'));
    const id = hub.open(chatty, identity('u2')) ?? '';
    clock += 4000;
    await hub.receive(id, JSON.stringify({ type: 'ping' }));
    clock += 2000;
    hub.sweep();
    expect(quiet.closed?.code).toBe(REALTIME_CLOSE_CODES.stale);
    expect(chatty.closed).toBeNull();
  });

  it('drops a connection whose socket fails to send', async () => {
    const hub = makeHub();
    const s = fakeSocket();
    const id = hub.open(s, identity('u1')) ?? '';
    s.closed = { code: 1006, reason: 'gone' };
    await hub.receive(id, JSON.stringify({ type: 'ping' }));
    expect(hub.stats().connections).toBe(0);
  });

  it('runs the sweep on a timer while connections are open', () => {
    vi.useFakeTimers();
    try {
      const hub = makeHub({ staleAfterMs: 10, sweepIntervalMs: 100 });
      const s = fakeSocket();
      hub.open(s, identity('u1'));
      clock += 50;
      vi.advanceTimersByTime(100);
      expect(s.closed?.code).toBe(REALTIME_CLOSE_CODES.stale);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('log safety', () => {
  it('describes errors without their message (which may quote SQL parameters)', () => {
    const dbError = new Error('Failed query: insert into message ... params: my secret text', {
      cause: Object.assign(new Error('constraint'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }),
    });
    const described = describeForLog(dbError);
    expect(described).toEqual({ error: 'Error', code: 'SQLITE_CONSTRAINT_UNIQUE' });
    expect(JSON.stringify(described)).not.toContain('secret');
    expect(describeForLog('boom')).toEqual({ error: 'string' });
  });

  it('never logs message content when an event fails unexpectedly', async () => {
    const lines: string[] = [];
    const hub = new RealtimeHub({
      getDb: () => {
        throw new Error('Failed query: ... params: top secret plan');
      },
      log: (_level, event, fields) => lines.push(JSON.stringify({ event, ...fields })),
      sessionRecheckMs: Number.POSITIVE_INFINITY,
    });
    vi.spyOn(
      hub as unknown as { deliverPending: () => Promise<void> },
      'deliverPending',
    ).mockResolvedValue();
    const s = fakeSocket();
    const id =
      hub.open(s, { userId: 'u', sessionId: 's', sessionExpiresAt: Date.now() + 60_000 }) ?? '';
    await hub.receive(
      id,
      JSON.stringify({
        type: 'message:send',
        ref: 'r1',
        data: {
          conversationId: CONVERSATION,
          clientMessageId: 'abc12345',
          content: 'top secret plan',
        },
      }),
    );
    expect(s.sent.at(-1)).toMatchObject({
      type: 'error',
      data: { code: 'INTERNAL_ERROR', ref: 'r1' },
    });
    expect(lines.join('\n')).not.toContain('secret');
    expect(lines.join('\n')).toContain('realtime.event_failed');
    hub.shutdown();
    vi.restoreAllMocks();
  });
});

describe('backends', () => {
  it('issues one-time upgrade tickets that expire', async () => {
    let clock = 0;
    const realtime = createInProcessRealtime({
      getDb: () => {
        throw new Error('unused');
      },
      now: () => clock,
    });
    const identity = { userId: 'u', sessionId: 's', sessionExpiresAt: 10 };
    const res = await realtime.backend.accept(new Request('http://x'), identity);
    const ticket = res.headers.get('x-begin-upgrade-ticket') ?? '';
    expect(realtime.redeem(ticket)).toEqual(identity);
    expect(realtime.redeem(ticket)).toBeNull();
    expect(realtime.redeem('made-up')).toBeNull();

    const late = await realtime.backend.accept(new Request('http://x'), identity);
    clock += 10_001;
    expect(realtime.redeem(late.headers.get('x-begin-upgrade-ticket') ?? '')).toBeNull();
    realtime.hub.shutdown();
  });

  it('fails loudly when realtime is not configured', async () => {
    const res = await unconfiguredRealtime.accept(new Request('http://x'), {
      userId: 'u',
      sessionId: 's',
      sessionExpiresAt: 0,
    });
    expect(res.status).toBe(503);
    await expect(
      unconfiguredRealtime.publish(['u'], { type: 'pong', data: { at: 'x' } }),
    ).rejects.toThrow(/not configured/);
  });
});
