import type { RouteHandler } from '@hono/zod-openapi';
import { currentUser, type AppEnv } from '../../lib/context';
import { ok, paged } from '../../lib/openapi';
import type { getPersonRoute, searchPeopleRoute } from './people.routes';
import * as service from './people.service';

export const search: RouteHandler<typeof searchPeopleRoute, AppEnv> = async (c) =>
  c.json(paged(await service.searchPeople(c.var.db, currentUser(c).id, c.req.valid('query'))), 200);

export const get: RouteHandler<typeof getPersonRoute, AppEnv> = async (c) => {
  const { userId } = c.req.valid('param');
  return c.json(ok(await service.getPerson(c.var.db, currentUser(c).id, userId)), 200);
};
