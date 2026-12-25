import type { RouteHandler } from '@hono/zod-openapi';
import { currentUser, type AppEnv } from '../../lib/context';
import { ok } from '../../lib/openapi';
import type {
  createCampusRoute,
  createPlaceRoute,
  searchCampusesRoute,
  searchPlacesRoute,
} from './places.routes';
import * as service from './places.service';

export const searchPlaces: RouteHandler<typeof searchPlacesRoute, AppEnv> = async (c) => {
  return c.json(ok(await service.searchPlaces(c.var.db, c.req.valid('query'))), 200);
};

export const createPlace: RouteHandler<typeof createPlaceRoute, AppEnv> = async (c) => {
  const { place, created } = await service.createPlace(
    c.var.db,
    currentUser(c).id,
    c.req.valid('json'),
  );
  return created ? c.json(ok(place), 201) : c.json(ok(place), 200);
};

export const searchCampuses: RouteHandler<typeof searchCampusesRoute, AppEnv> = async (c) => {
  const list = await service.searchCampuses(c.var.db, currentUser(c).id, c.req.valid('query'));
  return c.json(ok(list), 200);
};

export const createCampus: RouteHandler<typeof createCampusRoute, AppEnv> = async (c) => {
  const { campus, created } = await service.createCampus(
    c.var.db,
    currentUser(c).id,
    c.req.valid('json'),
  );
  return created ? c.json(ok(campus), 201) : c.json(ok(campus), 200);
};
