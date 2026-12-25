/**
 * Realtime backend that runs the hub inside the current process. Used by the local Node API
 * server and by tests, where one process serves every connection. (Production on Cloudflare
 * Workers uses the Durable Object backend in ./worker instead.)
 *
 * The HTTP app authenticates the upgrade request and calls `accept`, which cannot touch the
 * raw socket here: it records the verified identity under a one-time ticket and returns it
 * in a response header. The Node upgrade handler (tests/helpers/realtime-node.ts) reads the
 * ticket from the app's response, redeems it, and completes the WebSocket handshake.
 * Tickets live only in this process's memory and expire after a few seconds, so a value a
 * client might send cannot be redeemed.
 */
import { RealtimeHub, type HubOptions } from './hub';
import type { ConnectionIdentity, RealtimeBackend } from './types';

export const UPGRADE_TICKET_HEADER = 'x-begin-upgrade-ticket';
const TICKET_TTL_MS = 10_000;

export interface InProcessRealtime {
  hub: RealtimeHub;
  backend: RealtimeBackend;
  /** Returns the identity for a ticket issued by `backend.accept`, once. */
  redeem(ticket: string): ConnectionIdentity | null;
}

export function createInProcessRealtime(options: HubOptions): InProcessRealtime {
  const hub = new RealtimeHub(options);
  const now = options.now ?? Date.now;
  const tickets = new Map<string, { identity: ConnectionIdentity; expiresAt: number }>();

  const backend: RealtimeBackend = {
    accept(_request, identity) {
      for (const [key, value] of tickets) if (value.expiresAt <= now()) tickets.delete(key);
      const ticket = crypto.randomUUID();
      tickets.set(ticket, { identity, expiresAt: now() + TICKET_TTL_MS });
      return Promise.resolve(
        new Response(null, { status: 200, headers: { [UPGRADE_TICKET_HEADER]: ticket } }),
      );
    },
    publish(userIds, event) {
      hub.publish(userIds, event);
      return Promise.resolve();
    },
  };

  return {
    hub,
    backend,
    redeem(ticket) {
      const entry = tickets.get(ticket);
      tickets.delete(ticket);
      if (!entry || entry.expiresAt <= now()) return null;
      return entry.identity;
    },
  };
}
