import type { RouteHandler } from '@hono/zod-openapi';
import { currentUser, type AppEnv } from '../../lib/context';
import { deleted, ok } from '../../lib/openapi';
import type { blockRoute, listBlocksRoute, reportRoute, unblockRoute } from './safety.routes';
import * as service from './safety.service';

export const listBlocks: RouteHandler<typeof listBlocksRoute, AppEnv> = async (c) => {
  return c.json(ok(await service.listBlocks(c.var.db, currentUser(c).id)), 200);
};

export const block: RouteHandler<typeof blockRoute, AppEnv> = async (c) => {
  const { userId } = c.req.valid('json');
  const { created } = await service.blockUser(c.var.db, currentUser(c).id, userId);
  const body = ok({ userId, blocked: true as const });
  return created ? c.json(body, 201) : c.json(body, 200);
};

export const unblock: RouteHandler<typeof unblockRoute, AppEnv> = async (c) => {
  await service.unblockUser(c.var.db, currentUser(c).id, c.req.valid('param').userId);
  return c.json(deleted(), 200);
};

export const report: RouteHandler<typeof reportRoute, AppEnv> = async (c) => {
  const input = c.req.valid('json');
  const { created } = await service.reportUser(c.var.db, currentUser(c).id, input);
  const body = ok({ userId: input.userId, reported: true as const });
  return created ? c.json(body, 201) : c.json(body, 200);
};
