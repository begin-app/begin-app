import { REALTIME_CLOSE_CODES } from '@begin/validators';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  backoffDelay,
  RealtimeClient,
  type ConnectionStatus,
  type SocketLike,
} from '~/features/messages/realtime/client';

const CONVERSATION = '3f6c1c9e-2f1e-4b8a-9d55-0b8f8a0a9b1a';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: unknown[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code?: number, reason?: string) {
    // Same rule as the browser: clients may only use 1000 or 3000–4999.
    if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999)) {
      throw new DOMException('Invalid close code', 'InvalidAccessError');
    }
    this.closedWith = { code, reason };
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(event: unknown) {
    this.onmessage?.({ data: typeof event === 'string' ? event : JSON.stringify(event) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

let sockets: FakeSocket[];
let online: boolean;
let session: () => Promise<boolean>;
let statuses: ConnectionStatus[];

function makeClient(overrides: Partial<ConstructorParameters<typeof RealtimeClient>[0]> = {}) {
  const client = new RealtimeClient({
    url: 'ws://realtime.test/api/v1/realtime',
    checkSession: () => session(),
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    isOnline: () => online,
    random: () => 0.5,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => {
        clearTimeout(id as ReturnType<typeof setTimeout>);
      },
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (id) => {
        clearInterval(id as ReturnType<typeof setInterval>);
      },
    },
    baseDelayMs: 100,
    maxDelayMs: 1000,
    heartbeatMs: 1000,
    ...overrides,
  });
  client.onStatus((s) => statuses.push(s));
  return client;
}

const last = () => sockets.at(-1) as FakeSocket;

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  online = true;
  session = () => Promise.resolve(true);
  statuses = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('backoffDelay', () => {
  it('grows exponentially, is capped, and spreads with jitter', () => {
    expect(backoffDelay(0, () => 0, 500, 30_000)).toBe(250);
    expect(backoffDelay(0, () => 1, 500, 30_000)).toBe(500);
    expect(backoffDelay(3, () => 0.5, 500, 30_000)).toBe(3000);
    expect(backoffDelay(20, () => 1, 500, 30_000)).toBe(30_000);
    expect(backoffDelay(20, () => 0, 500, 30_000)).toBe(15_000);
  });
});

describe('RealtimeClient', () => {
  it('connects, reports status and delivers only valid server events', () => {
    const client = makeClient();
    const events: string[] = [];
    client.onEvent((e) => events.push(e.type));
    client.start();
    expect(client.status).toBe('connecting');
    last().open();
    expect(client.status).toBe('connected');
    last().receive({ type: 'pong', data: { at: 'now' } });
    last().receive({ type: 'nonsense', data: {} });
    last().receive('not json');
    expect(events).toEqual(['pong']);
  });

  it('queues messages while disconnected and drops typing indicators', () => {
    const client = makeClient();
    client.start();
    const send = {
      type: 'message:send',
      data: { conversationId: CONVERSATION, clientMessageId: 'c_12345678', content: 'hi' },
    } as const;
    expect(client.send(send)).toBe('queued');
    expect(client.send({ type: 'typing:start', data: { conversationId: CONVERSATION } })).toBe(
      'dropped',
    );
    last().open();
    expect(last().sent).toEqual([send]);
    expect(client.send({ type: 'typing:start', data: { conversationId: CONVERSATION } })).toBe(
      'sent',
    );
  });

  it('refuses to send events that break the protocol', () => {
    const client = makeClient();
    expect(() =>
      client.send({
        type: 'message:send',
        data: { conversationId: 'nope', clientMessageId: 'c_12345678', content: 'x' },
      }),
    ).toThrow();
  });

  it('reconnects with backoff and restores rooms, presence and queued messages', async () => {
    const client = makeClient();
    const opens: boolean[] = [];
    client.onOpen((reconnected) => opens.push(reconnected));
    client.start();
    last().open();
    client.join(CONVERSATION);
    client.watchPresence(['u1', 'u2']);
    client.watchPresence(['u1']); // already watched: nothing new sent
    expect(last().sent).toHaveLength(2);

    last().drop();
    expect(client.status).toBe('reconnecting');
    client.send({
      type: 'message:send',
      data: { conversationId: CONVERSATION, clientMessageId: 'c_offline1', content: 'later' },
    });
    await vi.advanceTimersByTimeAsync(74);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); // 0.5 jitter of a 100 ms window = 75 ms
    expect(sockets).toHaveLength(2);
    last().open();
    expect(opens).toEqual([false, true]);
    expect(last().sent.map((e) => (e as { type: string }).type)).toEqual([
      'conversation:join',
      'presence:subscribe',
      'message:send',
    ]);
  });

  it('increases the delay after repeated failures', async () => {
    const client = makeClient();
    client.start();
    last().open();
    last().drop(); // was open: retry without a session check
    await vi.advanceTimersByTimeAsync(75);
    last().drop(); // never opened: session check (valid), then retry
    await vi.advanceTimersByTimeAsync(149);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);
  });

  it('stops with "unauthorized" when the session is gone', async () => {
    session = () => Promise.resolve(false);
    const client = makeClient();
    client.start();
    last().drop(); // handshake refused (e.g. 401)
    await vi.advanceTimersByTimeAsync(0);
    expect(client.status).toBe('unauthorized');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(1);
  });

  it('checks the session when the server says it expired', async () => {
    session = () => Promise.resolve(false);
    const client = makeClient();
    client.start();
    last().open();
    last().drop(REALTIME_CLOSE_CODES.sessionExpired);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.status).toBe('unauthorized');
  });

  it('keeps retrying when the session check itself fails', async () => {
    session = () => Promise.reject(new Error('network'));
    const client = makeClient();
    client.start();
    last().drop();
    await vi.advanceTimersByTimeAsync(80);
    expect(sockets).toHaveLength(2);
  });

  it('waits while offline and reconnects immediately when back online', async () => {
    const client = makeClient();
    client.start();
    last().open();
    online = false;
    last().drop();
    expect(client.status).toBe('offline');
    await vi.advanceTimersByTimeAsync(5000);
    expect(sockets).toHaveLength(1);
    online = true;
    client.reconnectNow();
    expect(sockets).toHaveLength(2);
    expect(client.status).toBe('reconnecting');
  });

  it('drops the socket as soon as the browser reports offline', async () => {
    const client = makeClient();
    client.start();
    last().open();
    online = false;
    client.wentOffline();
    expect(last().closedWith?.code).toBe(REALTIME_CLOSE_CODES.normal);
    expect(client.status).toBe('offline');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(1);
    online = true;
    client.reconnectNow();
    last().open();
    expect(client.status).toBe('connected');
  });

  it('sends heartbeats while connected', async () => {
    const client = makeClient();
    client.start();
    last().open();
    await vi.advanceTimersByTimeAsync(2000);
    expect(last().sent).toEqual([{ type: 'ping' }, { type: 'ping' }]);
    client.stop();
  });

  it('closes cleanly on stop and never reconnects', async () => {
    const client = makeClient();
    client.start();
    last().open();
    client.stop();
    expect(last().closedWith?.code).toBe(1000);
    expect(client.status).toBe('closed');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(1);
    expect(
      client.send({
        type: 'message:send',
        data: { conversationId: CONVERSATION, clientMessageId: 'c_12345678', content: 'x' },
      }),
    ).toBe('dropped');
    expect(statuses).toEqual(['connecting', 'connected', 'closed']);
  });
});
