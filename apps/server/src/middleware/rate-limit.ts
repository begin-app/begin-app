import { defineMiddleware } from 'hono/handler';
import type { AppEnv } from '../lib/context';
import { rateLimited } from '../lib/errors';

/**
 * Applies the Workers Rate Limiting binding (`AUTH_RATE_LIMITER`) per client IP and path.
 * Only state-changing requests are limited. When the binding is not configured (for example
 * in unit tests) the middleware is a no-op; production must configure it in wrangler.jsonc.
 */
export const rateLimit = defineMiddleware<AppEnv>(async (c, next) => {
  const limiter = c.env.AUTH_RATE_LIMITER;
  if (limiter && c.req.method === 'POST') {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    const { success } = await limiter.limit({ key: `${ip}:${c.req.path}` });
    if (!success) throw rateLimited();
  }
  await next();
});

/**
 * Per-user limit (`DISCOVERY_RATE_LIMITER`) for discovery searches, place/campus lookups and
 * social actions, so nobody can sweep the directory or probe distances by brute force.
 * Keyed by the signed-in user and the route group; a no-op without the binding.
 */
export const userRateLimit = defineMiddleware<AppEnv>(async (c, next) => {
  const limiter = c.env.DISCOVERY_RATE_LIMITER;
  const userId = c.var.user?.id;
  if (limiter && userId) {
    const group = c.req.path.replace(/^\/api\/v1\//, '').split('/')[0] ?? '';
    const { success } = await limiter.limit({ key: `${userId}:${group}` });
    if (!success) throw rateLimited();
  }
  await next();
});
