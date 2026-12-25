import {
  type AnySQLiteColumn,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import {
  CONNECTION_STATUSES,
  LOCATION_VISIBILITIES,
  PLACE_KINDS,
  REPORT_REASONS,
} from '@begin/validators/enums';
import { createdAt, id, timestamp, updatedAt } from './_shared';
import { user } from './auth';

/**
 * Regions, cities and localities below a country. People add the ones that are missing, so
 * names are deduplicated on `normalized_name` within their parent (`scope_key` is the parent
 * id, or the country code for regions, because SQLite treats NULLs in a unique index as
 * distinct). The optional centre point is never a person's location.
 */
export const place = sqliteTable(
  'place',
  {
    id: id(),
    kind: text('kind', { enum: PLACE_KINDS }).notNull(),
    countryCode: text('country_code').notNull(),
    parentId: text('parent_id').references((): AnySQLiteColumn => place.id, {
      onDelete: 'cascade',
    }),
    scopeKey: text('scope_key').notNull(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    latitude: real('latitude'),
    longitude: real('longitude'),
    createdById: text('created_by_id').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('place_kind_scope_name_uq').on(t.kind, t.scopeKey, t.normalizedName),
    index('place_parent_idx').on(t.parentId),
    index('place_kind_country_idx').on(t.kind, t.countryCode),
  ],
);

export const campus = sqliteTable(
  'campus',
  {
    id: id(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    countryCode: text('country_code').notNull(),
    cityId: text('city_id')
      .notNull()
      .references(() => place.id, { onDelete: 'cascade' }),
    latitude: real('latitude'),
    longitude: real('longitude'),
    createdById: text('created_by_id').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('campus_city_name_uq').on(t.cityId, t.normalizedName),
    index('campus_country_idx').on(t.countryCode),
    index('campus_lat_lng_idx').on(t.latitude, t.longitude),
  ],
);

/**
 * One row per person. Coordinates exist only after they pressed "Use my location" and
 * are rounded to about 11 m; `geohash` is their spatial cell, used to narrow nearby
 * searches. `change_count` / `change_window_started_at` limit how often coordinates can
 * move (protection against probing other people's distance by moving yourself).
 */
export const userLocation = sqliteTable(
  'user_location',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: 'cascade' }),
    countryCode: text('country_code'),
    regionId: text('region_id').references(() => place.id, { onDelete: 'set null' }),
    cityId: text('city_id').references(() => place.id, { onDelete: 'set null' }),
    localityId: text('locality_id').references(() => place.id, { onDelete: 'set null' }),
    campusId: text('campus_id').references(() => campus.id, { onDelete: 'set null' }),
    latitude: real('latitude'),
    longitude: real('longitude'),
    geohash: text('geohash'),
    coordinatesUpdatedAt: timestamp('coordinates_updated_at'),
    changeCount: integer('change_count').notNull().default(0),
    changeWindowStartedAt: timestamp('change_window_started_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('user_location_lat_lng_idx').on(t.latitude, t.longitude),
    index('user_location_geohash_idx').on(t.geohash),
    index('user_location_city_idx').on(t.cityId),
    index('user_location_locality_idx').on(t.localityId),
    index('user_location_campus_idx').on(t.campusId),
  ],
);

/** Missing row = defaults: discoverable, area-only location, 10 km. */
export const discoveryPreference = sqliteTable('discovery_preference', {
  id: id(),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: 'cascade' }),
  discoverable: integer('discoverable', { mode: 'boolean' }).notNull().default(true),
  locationVisibility: text('location_visibility', { enum: LOCATION_VISIBILITIES })
    .notNull()
    .default('area'),
  radiusKm: integer('radius_km').notNull().default(10),
  updatedAt: updatedAt(),
});

/** A block hides both people from each other in discovery, search, profiles and DMs. */
export const userBlock = sqliteTable(
  'user_block',
  {
    id: id(),
    blockerId: text('blocker_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    blockedId: text('blocked_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('user_block_pair_uq').on(t.blockerId, t.blockedId),
    index('user_block_blocked_idx').on(t.blockedId),
  ],
);

/** One report per reporter and person; reporting again updates it. Reviewed out of band. */
export const userReport = sqliteTable(
  'user_report',
  {
    id: id(),
    reporterId: text('reporter_id').references(() => user.id, { onDelete: 'set null' }),
    reportedId: text('reported_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    reason: text('reason', { enum: REPORT_REASONS }).notNull(),
    details: text('details'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('user_report_pair_uq').on(t.reporterId, t.reportedId),
    index('user_report_reported_idx').on(t.reportedId),
  ],
);

/**
 * Person-to-person connection requests. `pair_key` is the two ids sorted and joined, so
 * there is one row per pair whoever asked first.
 */
export const connection = sqliteTable(
  'connection',
  {
    id: id(),
    requesterId: text('requester_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    addresseeId: text('addressee_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    pairKey: text('pair_key').notNull().unique(),
    status: text('status', { enum: CONNECTION_STATUSES }).notNull().default('pending'),
    note: text('note'),
    createdAt: createdAt(),
    respondedAt: timestamp('responded_at'),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('connection_addressee_status_idx').on(t.addresseeId, t.status, t.createdAt),
    index('connection_requester_status_idx').on(t.requesterId, t.status, t.createdAt),
  ],
);
