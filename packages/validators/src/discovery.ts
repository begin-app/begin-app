import { z } from 'zod';
import { idSchema, requireAtLeastOneField } from './common';
import { COUNTRY_CODES } from './countries';
import { CONNECTION_STATUSES, LOCATION_VISIBILITIES, PLACE_KINDS, REPORT_REASONS } from './enums';
import { AVAILABILITY } from './headline';
import { cursorLimitSchema, cursorSchema, userIdSchema } from './messaging';

// ---------------------------------------------------------------------------------------
// Limits. The server enforces them; clients use them to build their controls.
// ---------------------------------------------------------------------------------------

export const DISCOVERY_RADIUS_KM = { min: 1, max: 100, default: 10 } as const;
/** The radius choices the People page offers. Any whole number in range is accepted. */
export const DISCOVERY_RADIUS_OPTIONS = [1, 2, 5, 10, 25, 50, 100] as const;
/** Coordinates older than this are not used for nearby discovery until refreshed. */
export const LOCATION_STALE_DAYS = 30;
/** How many times a person may change their coordinates in 24 hours (anti-probing). */
export const LOCATION_CHANGES_PER_DAY = 10;
/** Stored coordinates are rounded to this many decimals (about 11 m). */
export const COORDINATE_DECIMALS = 4;
export const PLACE_NAME_MAX_LENGTH = 80;
export const CAMPUS_NAME_MAX_LENGTH = 120;
export const CONNECTION_NOTE_MAX_LENGTH = 300;
export const REPORT_DETAILS_MAX_LENGTH = 1000;

export const DISCOVERY_SCOPES = ['nearby', 'campus', 'locality', 'city', 'everywhere'] as const;
export type DiscoveryScope = (typeof DISCOVERY_SCOPES)[number];

export const DISCOVERY_SORTS = ['relevance', 'distance'] as const;
export type DiscoverySort = (typeof DISCOVERY_SORTS)[number];

export const CONNECTION_STATES = ['none', 'outgoing', 'incoming', 'connected'] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

// ---------------------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------------------

export const countryCodeSchema = z.enum(COUNTRY_CODES, { error: 'Unknown country code' });
export const latitudeSchema = z.number().min(-90).max(90);
export const longitudeSchema = z.number().min(-180).max(180);
export const coordinatesSchema = z.object({
  latitude: latitudeSchema,
  longitude: longitudeSchema,
});
export type Coordinates = z.infer<typeof coordinatesSchema>;

export const radiusKmSchema = z.coerce
  .number()
  .int()
  .min(DISCOVERY_RADIUS_KM.min)
  .max(DISCOVERY_RADIUS_KM.max);

const placeNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(PLACE_NAME_MAX_LENGTH)
  .regex(/^[\p{L}\p{M}\p{N} .,'&()-]+$/u, 'Use letters, numbers and simple punctuation');

/** Comma-separated list (matched case-insensitively), as in `GET /people`. */
const csvSchema = z
  .string()
  .trim()
  .max(500)
  .regex(/^[^,]+(,[^,]+)*$/, 'Use a comma-separated list');

// ---------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------

/**
 * PATCH semantics: a missing field keeps its value and `null` clears it. Coordinates are
 * sent only after the person pressed "Use my location" and the browser granted permission.
 * Parent places are derived on the server from the most specific place given.
 */
export const updateLocationSchema = requireAtLeastOneField(
  z.object({
    coordinates: coordinatesSchema.nullable().optional(),
    countryCode: countryCodeSchema.nullable().optional(),
    regionId: idSchema.nullable().optional(),
    cityId: idSchema.nullable().optional(),
    localityId: idSchema.nullable().optional(),
    campusId: idSchema.nullable().optional(),
  }),
);
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;

export const updateDiscoveryPreferencesSchema = requireAtLeastOneField(
  z.object({
    discoverable: z.boolean().optional(),
    locationVisibility: z.enum(LOCATION_VISIBILITIES).optional(),
    radiusKm: radiusKmSchema.optional(),
  }),
);
export type UpdateDiscoveryPreferencesInput = z.infer<typeof updateDiscoveryPreferencesSchema>;

export const discoverQuerySchema = z.object({
  scope: z.enum(DISCOVERY_SCOPES).optional(),
  radiusKm: radiusKmSchema.optional(),
  /** Hard filters: every listed skill / interest must be on the profile. */
  skills: csvSchema.optional(),
  interests: csvSchema.optional(),
  /** Soft: the skills the viewer needs (an open call's skills, "someone who designs"). */
  needSkills: csvSchema.optional(),
  /** Weekly hours the viewer is asking for; ranks people with similar hours higher. */
  hours: z.coerce.number().int().min(1).max(40).optional(),
  /** `teammates`: only people who are open to join or looking for a co-founder. */
  intent: z.enum(['teammates']).optional(),
  /** `true`: only people who are on at least one venture team. */
  ventures: z.enum(['true', 'false']).optional(),
  sort: z.enum(DISCOVERY_SORTS).default('relevance'),
  cursor: cursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type DiscoverQuery = z.infer<typeof discoverQuerySchema>;

export const searchPlacesQuerySchema = z.object({
  kind: z.enum(PLACE_KINDS),
  countryCode: countryCodeSchema.optional(),
  parentId: idSchema.optional(),
  q: z.string().trim().max(PLACE_NAME_MAX_LENGTH).optional(),
  limit: cursorLimitSchema,
});
export type SearchPlacesQuery = z.infer<typeof searchPlacesQuerySchema>;

export const createPlaceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('region'), name: placeNameSchema, countryCode: countryCodeSchema }),
  z.object({ kind: z.literal('city'), name: placeNameSchema, parentId: idSchema }),
  z.object({ kind: z.literal('locality'), name: placeNameSchema, parentId: idSchema }),
]);
export type CreatePlaceInput = z.infer<typeof createPlaceSchema>;

export const searchCampusesQuerySchema = z.object({
  q: z.string().trim().max(CAMPUS_NAME_MAX_LENGTH).optional(),
  cityId: idSchema.optional(),
  countryCode: countryCodeSchema.optional(),
  /** `true`: nearest campuses to the caller's saved coordinates first. */
  near: z.enum(['true', 'false']).optional(),
  limit: cursorLimitSchema,
});
export type SearchCampusesQuery = z.infer<typeof searchCampusesQuerySchema>;

export const createCampusSchema = z.object({
  name: z
    .string()
    .trim()
    .min(3)
    .max(CAMPUS_NAME_MAX_LENGTH)
    .regex(/^[\p{L}\p{M}\p{N} .,'&()-]+$/u, 'Use letters, numbers and simple punctuation'),
  cityId: idSchema,
});
export type CreateCampusInput = z.infer<typeof createCampusSchema>;

export const blockUserSchema = z.object({ userId: userIdSchema });
export type BlockUserInput = z.infer<typeof blockUserSchema>;

export const reportUserSchema = z.object({
  userId: userIdSchema,
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(REPORT_DETAILS_MAX_LENGTH).optional(),
});
export type ReportUserInput = z.infer<typeof reportUserSchema>;

export const createConnectionSchema = z.object({
  userId: userIdSchema,
  note: z.string().trim().max(CONNECTION_NOTE_MAX_LENGTH).optional(),
});
export type CreateConnectionInput = z.infer<typeof createConnectionSchema>;

export const listConnectionsQuerySchema = z.object({
  status: z.enum(['pending', 'accepted']).default('accepted'),
  direction: z.enum(['incoming', 'outgoing', 'all']).default('all'),
  cursor: cursorSchema.optional(),
  limit: cursorLimitSchema,
});
export type ListConnectionsQuery = z.infer<typeof listConnectionsQuerySchema>;

// ---------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------

const namedRefSchema = z.object({ id: z.string(), name: z.string() });

export const placeViewSchema = z.object({
  id: z.string(),
  kind: z.enum(PLACE_KINDS),
  name: z.string(),
  countryCode: z.string(),
  parentId: z.string().nullable(),
  parentName: z.string().nullable(),
});
export type PlaceView = z.infer<typeof placeViewSchema>;

export const campusViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  countryCode: z.string(),
  cityId: z.string(),
  cityName: z.string(),
  /** Rounded like people's distances; null without saved coordinates on both sides. */
  approxDistanceKm: z.number().nullable(),
});
export type CampusView = z.infer<typeof campusViewSchema>;

/** The caller's own location. Exact coordinates are only ever returned to their owner. */
export const myLocationViewSchema = z.object({
  countryCode: z.string().nullable(),
  region: namedRefSchema.nullable(),
  city: namedRefSchema.nullable(),
  locality: namedRefSchema.nullable(),
  campus: namedRefSchema.nullable(),
  coordinates: coordinatesSchema.nullable(),
  coordinatesUpdatedAt: z.string().nullable(),
  /** Coordinates are older than LOCATION_STALE_DAYS and are not used until refreshed. */
  stale: z.boolean(),
  changesRemainingToday: z.number().int(),
  updatedAt: z.string().nullable(),
});
export type MyLocationView = z.infer<typeof myLocationViewSchema>;

export const discoveryPreferencesViewSchema = z.object({
  discoverable: z.boolean(),
  locationVisibility: z.enum(LOCATION_VISIBILITIES),
  radiusKm: z.number().int(),
});
export type DiscoveryPreferencesView = z.infer<typeof discoveryPreferencesViewSchema>;

export const discoveredPersonViewSchema = z.object({
  userId: z.string(),
  username: z.string(),
  name: z.string(),
  image: z.string().nullable(),
  headline: z.string().nullable(),
  skills: z.array(z.string()),
  interests: z.array(z.string()),
  /** "Galotias University" or "Koramangala, Bengaluru": only what they chose to share. */
  areaLabel: z.string().nullable(),
  /** Bucketed whole kilometres (0 means under 1 km); null unless they share distance. */
  approxDistanceKm: z.number().int().nullable(),
  intent: z.enum(AVAILABILITY).nullable(),
  hoursPerWeek: z.number().int().nullable(),
  buildingVenture: z.boolean(),
  /** Server-computed relevance between 0 and 1. */
  score: z.number(),
  /** Why they were suggested, e.g. `same_campus`, `skill:figma`, `interest:film`. */
  reasons: z.array(z.string()),
  connection: z.enum(CONNECTION_STATES),
});
export type DiscoveredPersonView = z.infer<typeof discoveredPersonViewSchema>;

export const connectionPersonSchema = z.object({
  userId: z.string(),
  name: z.string(),
  image: z.string().nullable(),
  username: z.string().nullable(),
  headline: z.string().nullable(),
});

export const connectionViewSchema = z.object({
  id: z.string(),
  /** A declined request reads as `pending` to the person who sent it. */
  status: z.enum(CONNECTION_STATUSES),
  direction: z.enum(['incoming', 'outgoing']),
  note: z.string().nullable(),
  createdAt: z.string(),
  respondedAt: z.string().nullable(),
  person: connectionPersonSchema,
});
export type ConnectionView = z.infer<typeof connectionViewSchema>;

export const blockViewSchema = z.object({
  userId: z.string(),
  name: z.string(),
  image: z.string().nullable(),
  createdAt: z.string(),
});
export type BlockView = z.infer<typeof blockViewSchema>;
