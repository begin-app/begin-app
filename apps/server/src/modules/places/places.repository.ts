import { campus, place, userLocation, type Executor } from '@begin/db';
import type { PlaceKind } from '@begin/validators';
import { and, asc, between, eq, isNotNull, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { containsText } from '../../lib/sql';
import type { BoundingBox } from '../discovery/geo';

const parent = alias(place, 'parent_place');

export type PlaceRow = typeof place.$inferSelect;
export type CampusRow = typeof campus.$inferSelect;

export async function findPlace(db: Executor, id: string): Promise<PlaceRow | undefined> {
  const [row] = await db.select().from(place).where(eq(place.id, id)).limit(1);
  return row;
}

export async function findCampus(db: Executor, id: string): Promise<CampusRow | undefined> {
  const [row] = await db.select().from(campus).where(eq(campus.id, id)).limit(1);
  return row;
}

export function searchPlaces(
  db: Executor,
  filters: {
    kind: PlaceKind;
    countryCode?: string | undefined;
    parentId?: string | undefined;
    q?: string | undefined;
    limit: number;
  },
) {
  const conditions: (SQL | undefined)[] = [eq(place.kind, filters.kind)];
  if (filters.countryCode) conditions.push(eq(place.countryCode, filters.countryCode));
  if (filters.parentId) conditions.push(eq(place.parentId, filters.parentId));
  if (filters.q) conditions.push(containsText(place.normalizedName, filters.q));
  return db
    .select({
      id: place.id,
      kind: place.kind,
      name: place.name,
      countryCode: place.countryCode,
      parentId: place.parentId,
      parentName: parent.name,
    })
    .from(place)
    .leftJoin(parent, eq(parent.id, place.parentId))
    .where(and(...conditions))
    .orderBy(asc(place.normalizedName), asc(place.id))
    .limit(filters.limit);
}

export async function insertPlace(
  db: Executor,
  values: {
    kind: PlaceKind;
    countryCode: string;
    parentId: string | null;
    name: string;
    normalizedName: string;
    createdById: string;
  },
): Promise<{ row: PlaceRow; created: boolean }> {
  const scopeKey = values.parentId ?? values.countryCode;
  const inserted = await db
    .insert(place)
    .values({ ...values, scopeKey })
    .onConflictDoNothing({ target: [place.kind, place.scopeKey, place.normalizedName] })
    .returning();
  if (inserted[0]) return { row: inserted[0], created: true };
  const [existing] = await db
    .select()
    .from(place)
    .where(
      and(
        eq(place.kind, values.kind),
        eq(place.scopeKey, scopeKey),
        eq(place.normalizedName, values.normalizedName),
      ),
    )
    .limit(1);
  if (!existing) throw new Error('Place insert conflicted but no row was found');
  return { row: existing, created: false };
}

const campusColumns = {
  id: campus.id,
  name: campus.name,
  countryCode: campus.countryCode,
  cityId: campus.cityId,
  cityName: place.name,
  latitude: campus.latitude,
  longitude: campus.longitude,
};

export function searchCampuses(
  db: Executor,
  filters: {
    q?: string | undefined;
    cityId?: string | undefined;
    countryCode?: string | undefined;
    box?: BoundingBox | undefined;
    limit: number;
  },
) {
  const conditions: (SQL | undefined)[] = [];
  if (filters.q) conditions.push(containsText(campus.normalizedName, filters.q));
  if (filters.cityId) conditions.push(eq(campus.cityId, filters.cityId));
  if (filters.countryCode) conditions.push(eq(campus.countryCode, filters.countryCode));
  if (filters.box) {
    conditions.push(
      isNotNull(campus.latitude),
      between(campus.latitude, filters.box.minLat, filters.box.maxLat),
      or(...filters.box.lngRanges.map(([min, max]) => between(campus.longitude, min, max))),
    );
  }
  return db
    .select(campusColumns)
    .from(campus)
    .innerJoin(place, eq(place.id, campus.cityId))
    .where(and(...conditions))
    .orderBy(asc(campus.normalizedName), asc(campus.id))
    .limit(filters.limit);
}

export async function insertCampus(
  db: Executor,
  values: {
    name: string;
    normalizedName: string;
    countryCode: string;
    cityId: string;
    createdById: string;
  },
): Promise<{ id: string; created: boolean }> {
  const inserted = await db
    .insert(campus)
    .values(values)
    .onConflictDoNothing({ target: [campus.cityId, campus.normalizedName] })
    .returning({ id: campus.id });
  if (inserted[0]) return { id: inserted[0].id, created: true };
  const [existing] = await db
    .select({ id: campus.id })
    .from(campus)
    .where(and(eq(campus.cityId, values.cityId), eq(campus.normalizedName, values.normalizedName)))
    .limit(1);
  if (!existing) throw new Error('Campus insert conflicted but no row was found');
  return { id: existing.id, created: false };
}

export async function findCampusView(db: Executor, id: string) {
  const [row] = await db
    .select(campusColumns)
    .from(campus)
    .innerJoin(place, eq(place.id, campus.cityId))
    .where(eq(campus.id, id))
    .limit(1);
  return row;
}

/** The caller's own saved coordinates, for "campuses near me". */
export async function ownCoordinates(db: Executor, userId: string) {
  const [row] = await db
    .select({
      latitude: userLocation.latitude,
      longitude: userLocation.longitude,
      coordinatesUpdatedAt: userLocation.coordinatesUpdatedAt,
    })
    .from(userLocation)
    .where(eq(userLocation.userId, userId))
    .limit(1);
  return row;
}
