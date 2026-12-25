/**
 * Node runtime for realtime messaging, used by the local API server (pnpm dev:api:local),
 * the Playwright stack and the WebSocket tests. Production runs on Cloudflare Workers with
 * the Durable Object adapter (src/realtime/worker) around the same RealtimeHub.
 *
 * Upgrade flow:
 *   1. Node emits `upgrade` for a request carrying `Upgrade: websocket`.
 *   2. The request is replayed through the real Hono app, so the session middleware,
 *      `requireAuth` and the Origin check in routes/realtime.ts decide exactly as they would
 *      on Workers.
 *   3. If the app accepted, its response carries a one-time ticket for the verified
 *      identity (src/realtime/in-process.ts); otherwise the app's HTTP error is written to
 *      the socket and the handshake fails.
 *   4. `ws` completes the handshake and the socket is handed to the hub.
 */
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { serve } from '@hono/node-server';
import type { Database } from '@begin/db';
import { REALTIME_MAX_FRAME_BYTES, REALTIME_PATH } from '@begin/validators';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { createApp } from '../../src/app';
import type { Env } from '../../src/config/env';
import type { HubOptions } from '../../src/realtime/hub';
import {
  createInProcessRealtime,
  UPGRADE_TICKET_HEADER,
  type InProcessRealtime,
} from '../../src/realtime/in-process';

type FetchLike = (request: Request) => Response | Promise<Response>;

function toText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

function toArrayBuffer(data: RawData): ArrayBuffer {
  const buffer = Array.isArray(data)
    ? Buffer.concat(data)
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : data;
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

function requestFrom(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  return new Request(new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`), {
    method: req.method ?? 'GET',
    headers,
  });
}

async function refuse(socket: Duplex, res: Response) {
  const body = await res.text();
  socket.end(
    `HTTP/1.1 ${res.status} ${res.statusText || 'Error'}\r\n` +
      `Content-Type: ${res.headers.get('content-type') ?? 'text/plain'}\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      'Connection: close\r\n\r\n' +
      body,
  );
}

/** Handles WebSocket upgrades on `server` by asking `fetch` (the Hono app) for permission. */
export function attachRealtime(server: Server, fetch: FetchLike, realtime: InProcessRealtime) {
  // Frames up to twice the protocol limit reach the hub, which answers PAYLOAD_TOO_LARGE;
  // anything larger is cut off by ws itself (close 1009) before it is buffered.
  const wss = new WebSocketServer({ noServer: true, maxPayload: REALTIME_MAX_FRAME_BYTES * 2 });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== REALTIME_PATH) {
        await refuse(socket, new Response('Not found', { status: 404 }));
        return;
      }
      const res = await fetch(requestFrom(req));
      const ticket = res.headers.get(UPGRADE_TICKET_HEADER);
      const identity = ticket ? realtime.redeem(ticket) : null;
      if (!identity) {
        await refuse(socket, res.status === 200 ? new Response('Forbidden', { status: 403 }) : res);
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
        const id = realtime.hub.open(
          {
            send: (data) => {
              ws.send(data);
            },
            close: (code, reason) => {
              ws.close(code, reason);
            },
          },
          identity,
        );
        if (!id) return;
        ws.on('message', (data, isBinary) => {
          void realtime.hub.receive(id, isBinary ? toArrayBuffer(data) : toText(data));
        });
        ws.on('close', () => {
          realtime.hub.close(id);
        });
        ws.on('error', () => {
          realtime.hub.close(id);
        });
      });
    })().catch((error: unknown) => {
      console.error('[realtime] upgrade failed', error instanceof Error ? error.message : error);
      socket.destroy();
    });
  };

  server.on('upgrade', onUpgrade);
  return {
    close() {
      server.off('upgrade', onUpgrade);
      realtime.hub.shutdown();
      wss.close();
    },
  };
}

export interface RealtimeServer {
  url: string;
  port: number;
  realtime: InProcessRealtime;
  close(): Promise<void>;
}

/**
 * Serves the real app (REST + realtime) on a local port against `db`. Port 0 picks a free one.
 */
export async function startRealtimeServer(options: {
  db: Database;
  env: Env;
  port?: number;
  hub?: Omit<HubOptions, 'getDb'>;
}): Promise<RealtimeServer> {
  const realtime = createInProcessRealtime({ ...options.hub, getDb: () => options.db });
  const app = createApp({
    createDatabase: () => options.db,
    createRealtime: () => realtime.backend,
  });
  const fetch: FetchLike = (req) => app.fetch(req, options.env);
  const server = await new Promise<Server>((resolve) => {
    const s = serve({ fetch, port: options.port ?? 0 }, () => {
      resolve(s);
    }) as Server;
  });
  const attached = attachRealtime(server, fetch, realtime);
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}`,
    port,
    realtime,
    close: () =>
      new Promise<void>((resolve, reject) => {
        attached.close();
        server.closeAllConnections();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}
