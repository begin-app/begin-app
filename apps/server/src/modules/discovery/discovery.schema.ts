import { z } from '@hono/zod-openapi';
import {
  discoverQuerySchema,
  discoveredPersonViewSchema,
  discoveryPreferencesViewSchema,
  DISCOVERY_SCOPES,
  myLocationViewSchema,
  updateDiscoveryPreferencesSchema,
  updateLocationSchema,
} from '@begin/validators';

export const MyLocationSchema = myLocationViewSchema.openapi('MyLocation');
export const UpdateLocationBodySchema = updateLocationSchema.openapi('UpdateLocationBody');
export const DiscoveryPreferencesSchema =
  discoveryPreferencesViewSchema.openapi('DiscoveryPreferences');
export const UpdateDiscoveryPreferencesBodySchema = updateDiscoveryPreferencesSchema.openapi(
  'UpdateDiscoveryPreferencesBody',
);
export const DiscoveredPersonSchema = discoveredPersonViewSchema.openapi('DiscoveredPerson');
export const DiscoverQuery = discoverQuerySchema;

export const DiscoverMetaSchema = z
  .object({
    nextCursor: z.string().nullable(),
    scope: z.enum(DISCOVERY_SCOPES),
    radiusKm: z.number().int(),
  })
  .openapi('DiscoverMeta');

export const discoverEnvelope = z.object({
  success: z.literal(true),
  data: z.array(DiscoveredPersonSchema),
  meta: DiscoverMetaSchema,
});
