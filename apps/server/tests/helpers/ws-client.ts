import { REALTIME_PATH, serverEventSchema, type ServerEvent } from '@begin/validators';
import { WebSocket } from 'ws';
import { TEST_ORIGIN } from './app';

type Match<T extends ServerEvent['type']> = Extract<ServerEvent, { type: T }>;

/**
 * A realtime test client: a real WebSocket to the server, authenticated by session cookie,
 * that validates and records every server event so tests can wait for specific ones.
 */
export interface TestSocket {
  ws: WebSocket;
  events: ServerEvent[];
  send(event: unknown): void;
  sendRaw(data: string | Buffer): void;
  next<T extends ServerEvent['type']>(
    type: T,
    where?: (event: Match<T>) => boolean,
    timeoutMs?: number,
  ): Promise<Match<T>>;
  /** Asserts no matching event arrives within `ms`. */
  none<T extends ServerEvent['type']>(
    type: T,
    where?: (event: Match<T>) => boolean,
    ms?: number,
  ): Promise<void>;
  closed(): Promise<{ code: number; reason: string }>;
  close(): Promise<void>;
}

export interface ConnectOptions {
  cookie?: string;
  origin?: string | null;
}

export class UpgradeRejected extends Error {
  constructor(public readonly status: number) {
    super(`WebSocket upgrade rejected with HTTP ${status}`);
  }
}

export function connect(baseUrl: string, options: ConnectOptions = {}): Promise<TestSocket> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.origin !== null) headers.origin = options.origin ?? TEST_ORIGIN;
  const ws = new WebSocket(baseUrl.replace(/^http/, 'ws') + REALTIME_PATH, { headers });
  const events: ServerEvent[] = [];
  const waiters = new Set<() => void>();
  let closeInfo: { code: number; reason: string } | null = null;

  ws.on('message', (data: Buffer) => {
    const parsed = serverEventSchema.safeParse(JSON.parse(data.toString('utf8')));
    if (!parsed.success) throw new Error(`Server sent an invalid event: ${data.toString('utf8')}`);
    events.push(parsed.data);
    for (const wake of [...waiters]) wake();
  });
  ws.on('close', (code, reason) => {
    closeInfo = { code, reason: reason.toString('utf8') };
    for (const wake of [...waiters]) wake();
  });

  const socket: TestSocket = {
    ws,
    events,
    send: (event) => {
      ws.send(JSON.stringify(event));
    },
    sendRaw: (data) => {
      ws.send(data);
    },
    next: (type, where, timeoutMs = 3000) =>
      new Promise((resolve, reject) => {
        let index = 0;
        const check = () => {
          for (; index < events.length; index++) {
            const event = events[index];
            if (event?.type === type && (!where || where(event as never))) {
              cleanup();
              // Consume it so the next call waits for a later event.
              events.splice(index, 1);
              resolve(event as never);
              return;
            }
          }
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(
            new Error(
              `Timed out waiting for ${type}; received ${events.map((e) => e.type).join(', ') || 'nothing'}`,
            ),
          );
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(timer);
          waiters.delete(check);
        };
        waiters.add(check);
        check();
      }),
    none: async (type, where, ms = 300) => {
      await new Promise((r) => setTimeout(r, ms));
      const found = events.find((e) => e.type === type && (!where || where(e as never)));
      if (found) throw new Error(`Unexpected ${type}: ${JSON.stringify(found)}`);
    },
    closed: () =>
      new Promise((resolve) => {
        const check = () => {
          if (closeInfo) {
            waiters.delete(check);
            resolve(closeInfo);
          }
        };
        waiters.add(check);
        check();
      }),
    close: async () => {
      if (ws.readyState === WebSocket.CLOSED) return;
      ws.close(1000, 'done');
      await socket.closed();
    },
  };

  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      resolve(socket);
    });
    ws.once('unexpected-response', (_req, res) => {
      reject(new UpgradeRejected(res.statusCode ?? 0));
    });
    ws.once('error', reject);
  });
}
