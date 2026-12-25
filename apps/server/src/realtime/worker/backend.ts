/**
 * Cloudflare Workers realtime backend. Worker isolates share no memory, so every WebSocket
 * is held by one Durable Object (`RealtimeHubObject`), and the stateless Worker reaches it
 * through the `REALTIME_HUB` binding for both upgrades and broadcasts.
 *
 * The identity is passed to the Durable Object in internal headers. They are trustworthy
 * because a Durable Object can only be reached through its binding, never from the internet,
 * and because the request sent to it is rebuilt here from an allow-list of headers.
 */
import type { ServerEvent } from '@begin/validators';
import type { Env } from '../../config/env';
import type { ConnectionIdentity, RealtimeBackend } from '../types';

export const HUB_NAME = 'global';
export const IDENTITY_HEADERS = {
  userId: 'x-begin-user-id',
  sessionId: 'x-begin-session-id',
  sessionExpiresAt: 'x-begin-session-expires-at',
} as const;

const HANDSHAKE_HEADERS = [
  'upgrade',
  'connection',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-extensions',
  'sec-websocket-protocol',
] as const;

export function durableObjectRealtime(env: Env): RealtimeBackend {
  const namespace = env.REALTIME_HUB;
  if (!namespace) throw new Error('The REALTIME_HUB Durable Object binding is missing');
  const hub = () => namespace.get(namespace.idFromName(HUB_NAME));

  return {
    async accept(request: Request, identity: ConnectionIdentity) {
      const headers = new Headers();
      for (const name of HANDSHAKE_HEADERS) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      headers.set(IDENTITY_HEADERS.userId, identity.userId);
      headers.set(IDENTITY_HEADERS.sessionId, identity.sessionId);
      headers.set(IDENTITY_HEADERS.sessionExpiresAt, String(identity.sessionExpiresAt));
      const upstream = await hub().fetch(
        new Request('https://realtime-hub/connect', { method: 'GET', headers }),
      );
      if (upstream.status !== 101 || !upstream.webSocket) return upstream;
      // A fresh response so middleware may still add headers (fetched ones are immutable).
      return new Response(null, { status: 101, webSocket: upstream.webSocket });
    },

    async publish(userIds: readonly string[], event: ServerEvent) {
      const res = await hub().fetch(
        new Request('https://realtime-hub/publish', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userIds, event }),
        }),
      );
      if (!res.ok) throw new Error(`Realtime hub rejected a publish with status ${res.status}`);
    },
  };
}
