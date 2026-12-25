/**
 * The Durable Object that holds every realtime WebSocket in production. One named instance
 * (`HUB_NAME`) runs the same `RealtimeHub` the tests exercise; this class only adapts
 * Cloudflare's WebSocket API to it.
 *
 * Sockets are accepted with the standard API (`accept()`), so the object stays in memory
 * while any connection is open and in-memory hub state (rooms, typing, presence) is valid.
 * See docs/realtime-messaging.md for the trade-off against the hibernation API and for
 * sharding beyond one instance.
 */
import { createDb, type Database } from '@begin/db';
import { REALTIME_CLOSE_CODES, serverEventSchema, userIdSchema } from '@begin/validators';
import { DurableObject } from 'cloudflare:workers';
import { z } from 'zod';
import { loadConfig, type Env } from '../../config/env';
import { RealtimeHub } from '../hub';
import { IDENTITY_HEADERS } from './backend';

const publishBodySchema = z.object({
  userIds: z.array(userIdSchema).max(10_000),
  event: serverEventSchema,
});

export class RealtimeHubObject extends DurableObject<Env> {
  private readonly hub: RealtimeHub;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const config = loadConfig(env);
    let db: Database | undefined;
    this.hub = new RealtimeHub({ getDb: () => (db ??= createDb(config.database)) });
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/connect') return this.acceptSocket(request);
    if (url.pathname === '/publish' && request.method === 'POST') {
      const parsed = publishBodySchema.safeParse(await request.json());
      if (!parsed.success) return new Response('Invalid publish body', { status: 400 });
      this.hub.publish(parsed.data.userIds, parsed.data.event);
      return new Response(null, { status: 204 });
    }
    return new Response('Not found', { status: 404 });
  }

  private acceptSocket(request: Request): Response {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const userId = request.headers.get(IDENTITY_HEADERS.userId);
    const sessionId = request.headers.get(IDENTITY_HEADERS.sessionId);
    const sessionExpiresAt = Number(request.headers.get(IDENTITY_HEADERS.sessionExpiresAt));
    if (!userId || !sessionId || !Number.isFinite(sessionExpiresAt)) {
      return new Response('Missing identity', { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const connectionId = this.hub.open(server, { userId, sessionId, sessionExpiresAt });
    if (connectionId) {
      server.addEventListener('message', (event) => {
        const data: unknown = event.data;
        if (typeof data === 'string' || data instanceof ArrayBuffer) {
          void this.hub.receive(connectionId, data);
        }
      });
      server.addEventListener('close', (event) => {
        this.hub.close(connectionId);
        try {
          server.close(event.code === 1005 ? REALTIME_CLOSE_CODES.normal : event.code, 'Closing');
        } catch {
          // Already closed.
        }
      });
      server.addEventListener('error', () => {
        this.hub.close(connectionId);
      });
    }
    return new Response(null, { status: 101, webSocket: client });
  }
}
