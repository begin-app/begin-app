import { createRoute, z } from '@hono/zod-openapi';
import { createRouter, envelope, errorResponses, jsonBody, jsonResponse } from '../../lib/openapi';
import * as controller from './places.controller';
import {
  CampusSchema,
  CreateCampusBodySchema,
  CreatePlaceBodySchema,
  PlaceSchema,
  SearchCampusesQuery,
  SearchPlacesQuery,
} from './places.schema';

const tags = ['Places'];

export const searchPlacesRoute = createRoute({
  method: 'get',
  path: '/places',
  tags,
  summary: 'Search regions (by country), cities (by region) or localities (by city)',
  request: { query: SearchPlacesQuery },
  responses: {
    200: jsonResponse(envelope(z.array(PlaceSchema)), 'Places'),
    ...errorResponses(),
  },
});

export const createPlaceRoute = createRoute({
  method: 'post',
  path: '/places',
  tags,
  summary: 'Add a missing region, city or locality (returns the existing one if it exists)',
  request: jsonBody(CreatePlaceBodySchema),
  responses: {
    200: jsonResponse(envelope(PlaceSchema), 'Existing place'),
    201: jsonResponse(envelope(PlaceSchema), 'New place'),
    ...errorResponses(404),
  },
});

export const searchCampusesRoute = createRoute({
  method: 'get',
  path: '/campuses',
  tags,
  summary: 'Search campuses by name, city or country, or near your saved location',
  request: { query: SearchCampusesQuery },
  responses: {
    200: jsonResponse(envelope(z.array(CampusSchema)), 'Campuses'),
    ...errorResponses(409),
  },
});

export const createCampusRoute = createRoute({
  method: 'post',
  path: '/campuses',
  tags,
  summary: 'Add a missing campus in a city (returns the existing one if it exists)',
  request: jsonBody(CreateCampusBodySchema),
  responses: {
    200: jsonResponse(envelope(CampusSchema), 'Existing campus'),
    201: jsonResponse(envelope(CampusSchema), 'New campus'),
    ...errorResponses(404),
  },
});

export const placesRouter = createRouter()
  .openapi(searchPlacesRoute, controller.searchPlaces)
  .openapi(createPlaceRoute, controller.createPlace)
  .openapi(searchCampusesRoute, controller.searchCampuses)
  .openapi(createCampusRoute, controller.createCampus);
