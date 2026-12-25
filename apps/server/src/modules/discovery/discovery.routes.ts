import { createRoute } from '@hono/zod-openapi';
import {
  createRouter,
  deletedSchema,
  envelope,
  errorResponses,
  jsonBody,
  jsonResponse,
} from '../../lib/openapi';
import * as controller from './discovery.controller';
import {
  discoverEnvelope,
  DiscoverQuery,
  DiscoveryPreferencesSchema,
  MyLocationSchema,
  UpdateDiscoveryPreferencesBodySchema,
  UpdateLocationBodySchema,
} from './discovery.schema';

const tags = ['Discovery'];

export const getMyLocationRoute = createRoute({
  method: 'get',
  path: '/users/me/location',
  tags,
  summary: 'Your saved location (only you ever see your coordinates)',
  responses: {
    200: jsonResponse(envelope(MyLocationSchema), 'Your location'),
    ...errorResponses(),
  },
});

export const updateMyLocationRoute = createRoute({
  method: 'patch',
  path: '/users/me/location',
  tags,
  summary: 'Set your places and/or coordinates (missing = keep, null = clear)',
  description:
    'Coordinates are rounded to about 11 m and may move at most 10 times a day. Parent places ' +
    'are derived from the most specific one; changing a level clears the levels below it.',
  request: jsonBody(UpdateLocationBodySchema),
  responses: {
    200: jsonResponse(envelope(MyLocationSchema), 'Your location'),
    ...errorResponses(404, 429),
  },
});

export const deleteMyLocationRoute = createRoute({
  method: 'delete',
  path: '/users/me/location',
  tags,
  summary: 'Remove every saved place and coordinate',
  responses: {
    200: jsonResponse(envelope(deletedSchema), 'Removed'),
    ...errorResponses(),
  },
});

export const getPreferencesRoute = createRoute({
  method: 'get',
  path: '/users/me/discovery',
  tags,
  summary: 'Your discovery settings',
  responses: {
    200: jsonResponse(envelope(DiscoveryPreferencesSchema), 'Settings'),
    ...errorResponses(),
  },
});

export const updatePreferencesRoute = createRoute({
  method: 'patch',
  path: '/users/me/discovery',
  tags,
  summary: 'Turn discovery on or off, choose location visibility and default radius',
  request: jsonBody(UpdateDiscoveryPreferencesBodySchema),
  responses: {
    200: jsonResponse(envelope(DiscoveryPreferencesSchema), 'Settings'),
    ...errorResponses(),
  },
});

const discoverResponses = {
  200: jsonResponse(discoverEnvelope, 'People, best match first'),
  ...errorResponses(409, 429),
};

export const discoverRoute = createRoute({
  method: 'get',
  path: '/discover',
  tags,
  summary: 'Discover people in a scope: nearby, campus, locality, city or everywhere',
  description:
    'Without `scope` the best available scope is chosen. Search always centres on your saved ' +
    'location; a 409 with details[0].path (location, visibility, campus, locality, city) says ' +
    'what to set up first. Distances are approximate and coordinates are never returned.',
  request: { query: DiscoverQuery },
  responses: discoverResponses,
});

export const discoverNearbyRoute = createRoute({
  method: 'get',
  path: '/discover/nearby',
  tags,
  summary: 'People within the radius of your saved location',
  request: { query: DiscoverQuery.omit({ scope: true }) },
  responses: discoverResponses,
});

export const discoverCampusRoute = createRoute({
  method: 'get',
  path: '/discover/campus',
  tags,
  summary: 'People on your campus',
  request: { query: DiscoverQuery.omit({ scope: true }) },
  responses: discoverResponses,
});

export const recommendationsRoute = createRoute({
  method: 'get',
  path: '/discover/recommendations',
  tags,
  summary: 'Personalised suggestions from the closest scope you have set up',
  request: { query: DiscoverQuery.omit({ scope: true }) },
  responses: discoverResponses,
});

export const discoveryRouter = createRouter()
  .openapi(getMyLocationRoute, controller.getMyLocation)
  .openapi(updateMyLocationRoute, controller.updateMyLocation)
  .openapi(deleteMyLocationRoute, controller.deleteMyLocation)
  .openapi(getPreferencesRoute, controller.getPreferences)
  .openapi(updatePreferencesRoute, controller.updatePreferences)
  .openapi(discoverNearbyRoute, controller.discoverNearby)
  .openapi(discoverCampusRoute, controller.discoverCampus)
  .openapi(recommendationsRoute, controller.recommendations)
  .openapi(discoverRoute, controller.discover);
