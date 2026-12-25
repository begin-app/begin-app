import type { ServerEvent } from '@begin/validators';
import type { AppConfig, Env } from '../config/env';

/**
 * Who a connection belongs to. Produced by the server from the verified session during the
 * HTTP upgrade; nothing in it ever comes from a client message.
 */
export interface ConnectionIdentity {
  userId: string;
  /** Better Auth session id (not the token), used to re-check that the session still exists. */
  sessionId: string;
  /** Epoch milliseconds. */
  sessionExpiresAt: number;
}

/** The two operations the hub needs from a runtime's WebSocket object. */
export interface RealtimeSocket {
  send(data: string): void;
  close(code: number, reason: string): void;
}

/**
 * How the HTTP app reaches the realtime hub. On Cloudflare Workers the hub lives in a Durable
 * Object; locally and in tests it lives in the Node process.
 */
export interface RealtimeBackend {
  /** Completes an already-authenticated WebSocket upgrade. */
  accept(request: Request, identity: ConnectionIdentity): Promise<Response>;
  /** Sends `event` to every open connection of each user. Call only after data is persisted. */
  publish(userIds: readonly string[], event: ServerEvent): Promise<void>;
}

export type RealtimeFactory = (env: Env, config: AppConfig) => RealtimeBackend;
