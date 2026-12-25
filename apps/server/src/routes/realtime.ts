import type { AppContext } from '../lib/context';
import { forbidden, unauthorized } from '../lib/errors';

/**
 * GET /api/v1/realtime: upgrades to a WebSocket for the signed-in user.
 *
 * Runs after the session middleware, so an unauthenticated request is already a 401 and
 * never reaches a socket. Browsers attach cookies to cross-site WebSocket handshakes and
 * CORS does not apply to them, so the Origin header is checked against CORS_ORIGINS here
 * (cross-site WebSocket hijacking).
 */
export async function realtimeUpgrade(c: AppContext): Promise<Response> {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    return c.json(
      {
        success: false as const,
        error: { code: 'VALIDATION_ERROR' as const, message: 'Expected a WebSocket upgrade' },
      },
      426,
    );
  }
  const origin = c.req.header('origin')?.replace(/\/$/, '');
  if (!origin || !c.var.config.corsOrigins.includes(origin)) {
    throw forbidden('This origin may not open realtime connections');
  }
  const { user, session } = c.var;
  if (!user || !session) throw unauthorized();
  return c.var.realtime.accept(c.req.raw, {
    userId: user.id,
    sessionId: session.id,
    sessionExpiresAt: new Date(session.expiresAt).getTime(),
  });
}
