import type { RouteHandler } from '@hono/zod-openapi';
import type { DiscoveryScope, DiscoverQuery } from '@begin/validators';
import { currentUser, type AppContext, type AppEnv } from '../../lib/context';
import { deleted, ok } from '../../lib/openapi';
import type {
  deleteMyLocationRoute,
  discoverCampusRoute,
  discoverNearbyRoute,
  discoverRoute,
  getMyLocationRoute,
  getPreferencesRoute,
  recommendationsRoute,
  updateMyLocationRoute,
  updatePreferencesRoute,
} from './discovery.routes';
import * as service from './discovery.service';

export const getMyLocation: RouteHandler<typeof getMyLocationRoute, AppEnv> = async (c) => {
  return c.json(ok(await service.getMyLocation(c.var.db, currentUser(c).id)), 200);
};

export const updateMyLocation: RouteHandler<typeof updateMyLocationRoute, AppEnv> = async (c) => {
  const view = await service.updateMyLocation(c.var.db, currentUser(c).id, c.req.valid('json'));
  return c.json(ok(view), 200);
};

export const deleteMyLocation: RouteHandler<typeof deleteMyLocationRoute, AppEnv> = async (c) => {
  await service.deleteMyLocation(c.var.db, currentUser(c).id);
  return c.json(deleted(), 200);
};

export const getPreferences: RouteHandler<typeof getPreferencesRoute, AppEnv> = async (c) => {
  return c.json(ok(await service.getPreferences(c.var.db, currentUser(c).id)), 200);
};

export const updatePreferences: RouteHandler<typeof updatePreferencesRoute, AppEnv> = async (c) => {
  const view = await service.updatePreferences(c.var.db, currentUser(c).id, c.req.valid('json'));
  return c.json(ok(view), 200);
};

async function respond(c: AppContext, scope: DiscoveryScope | 'auto', query: DiscoverQuery) {
  const result = await service.discover(c.var.db, currentUser(c).id, scope, query);
  return {
    success: true as const,
    data: result.items,
    meta: { nextCursor: result.nextCursor, scope: result.scope, radiusKm: result.radiusKm },
  };
}

export const discover: RouteHandler<typeof discoverRoute, AppEnv> = async (c) => {
  const query = c.req.valid('query');
  return c.json(await respond(c, query.scope ?? 'auto', query), 200);
};

export const discoverNearby: RouteHandler<typeof discoverNearbyRoute, AppEnv> = async (c) => {
  return c.json(await respond(c, 'nearby', c.req.valid('query')), 200);
};

export const discoverCampus: RouteHandler<typeof discoverCampusRoute, AppEnv> = async (c) => {
  return c.json(await respond(c, 'campus', c.req.valid('query')), 200);
};

export const recommendations: RouteHandler<typeof recommendationsRoute, AppEnv> = async (c) => {
  return c.json(await respond(c, 'auto', c.req.valid('query')), 200);
};
