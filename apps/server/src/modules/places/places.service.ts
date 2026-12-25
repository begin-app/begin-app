import type { Database } from '@begin/db';
import {
  LOCATION_STALE_DAYS,
  type CampusView,
  type Coordinates,
  type CreateCampusInput,
  type CreatePlaceInput,
  type PlaceView,
  type SearchCampusesQuery,
  type SearchPlacesQuery,
} from '@begin/validators';
import { conflict, notFound, validationError } from '../../lib/errors';
import { approximateDistanceKm, boundingBox, haversineKm } from '../discovery/geo';
import * as repo from './places.repository';

/** Radius of "campuses near me". */
export const NEAR_CAMPUS_RADIUS_KM = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Display form: Unicode-normalised with single spaces. */
export function displayName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/** Comparison form: the display form lower-cased, so "Koramangala " = "koramangala". */
export function normalizeName(name: string): string {
  return displayName(name).toLowerCase();
}

function toPlaceView(row: {
  id: string;
  kind: PlaceView['kind'];
  name: string;
  countryCode: string;
  parentId: string | null;
  parentName?: string | null;
}): PlaceView {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    countryCode: row.countryCode,
    parentId: row.parentId,
    parentName: row.parentName ?? null,
  };
}

export async function searchPlaces(db: Database, query: SearchPlacesQuery): Promise<PlaceView[]> {
  if (query.kind === 'region' && !query.countryCode && !query.parentId) {
    throw validationError('countryCode is required to list regions', [
      { path: 'countryCode', message: 'Required for regions' },
    ]);
  }
  if (query.kind !== 'region' && !query.parentId) {
    throw validationError('parentId is required to list cities and localities', [
      { path: 'parentId', message: 'Required for cities and localities' },
    ]);
  }
  const q = query.q ? normalizeName(query.q) : undefined;
  const rows = await repo.searchPlaces(db, { ...query, q });
  return rows.map(toPlaceView);
}

const PARENT_KIND = { city: 'region', locality: 'city' } as const;

/** Adds a region, city or locality. Adding one that exists returns the existing one. */
export async function createPlace(
  db: Database,
  userId: string,
  input: CreatePlaceInput,
): Promise<{ place: PlaceView; created: boolean }> {
  let countryCode: string;
  let parentId: string | null = null;
  let parentName: string | null = null;
  if (input.kind === 'region') {
    countryCode = input.countryCode;
  } else {
    const parentRow = await repo.findPlace(db, input.parentId);
    if (!parentRow) throw notFound('Parent place');
    if (parentRow.kind !== PARENT_KIND[input.kind]) {
      throw validationError(`A ${input.kind} must belong to a ${PARENT_KIND[input.kind]}`, [
        { path: 'parentId', message: `Must be a ${PARENT_KIND[input.kind]}` },
      ]);
    }
    countryCode = parentRow.countryCode;
    parentId = parentRow.id;
    parentName = parentRow.name;
  }
  const { row, created } = await repo.insertPlace(db, {
    kind: input.kind,
    countryCode,
    parentId,
    name: displayName(input.name),
    normalizedName: normalizeName(input.name),
    createdById: userId,
  });
  return { place: toPlaceView({ ...row, parentName }), created };
}

function campusView(
  row: {
    id: string;
    name: string;
    countryCode: string;
    cityId: string;
    cityName: string;
    latitude: number | null;
    longitude: number | null;
  },
  from: Coordinates | null,
): CampusView & { exactKm: number | null } {
  const exactKm =
    from && row.latitude !== null && row.longitude !== null
      ? haversineKm(from, { latitude: row.latitude, longitude: row.longitude })
      : null;
  return {
    id: row.id,
    name: row.name,
    countryCode: row.countryCode,
    cityId: row.cityId,
    cityName: row.cityName,
    approxDistanceKm: exactKm === null ? null : approximateDistanceKm(exactKm),
    exactKm,
  };
}

async function freshCoordinates(
  db: Database,
  userId: string,
  now: number,
): Promise<Coordinates | null> {
  const own = await repo.ownCoordinates(db, userId);
  if (!own || own.latitude === null || own.longitude === null || !own.coordinatesUpdatedAt) {
    return null;
  }
  if (now - own.coordinatesUpdatedAt.getTime() > LOCATION_STALE_DAYS * DAY_MS) return null;
  return { latitude: own.latitude, longitude: own.longitude };
}

/**
 * Campus search by name, city or country. With `near=true` it lists campuses within
 * 100 km of the caller's own saved coordinates, nearest first.
 */
export async function searchCampuses(
  db: Database,
  userId: string,
  query: SearchCampusesQuery,
  now = Date.now(),
): Promise<CampusView[]> {
  const from = await freshCoordinates(db, userId, now);
  const near = query.near === 'true';
  if (near && !from) {
    throw conflict('Share your location first to see campuses near you');
  }
  const rows = await repo.searchCampuses(db, {
    q: query.q ? normalizeName(query.q) : undefined,
    cityId: query.cityId,
    countryCode: query.countryCode,
    box: near && from ? boundingBox(from, NEAR_CAMPUS_RADIUS_KM) : undefined,
    // Near searches filter by exact distance afterwards, so read a few more.
    limit: near ? query.limit * 4 : query.limit,
  });
  let views = rows.map((r) => campusView(r, from));
  if (near) {
    views = views
      .filter((v) => v.exactKm !== null && v.exactKm <= NEAR_CAMPUS_RADIUS_KM)
      .sort((a, b) => (a.exactKm ?? 0) - (b.exactKm ?? 0))
      .slice(0, query.limit);
  }
  return views.map(({ exactKm: _exact, ...view }) => view);
}

export async function createCampus(
  db: Database,
  userId: string,
  input: CreateCampusInput,
): Promise<{ campus: CampusView; created: boolean }> {
  const city = await repo.findPlace(db, input.cityId);
  if (!city) throw notFound('City');
  if (city.kind !== 'city') {
    throw validationError('A campus must belong to a city', [
      { path: 'cityId', message: 'Must be a city' },
    ]);
  }
  const { id, created } = await repo.insertCampus(db, {
    name: displayName(input.name),
    normalizedName: normalizeName(input.name),
    countryCode: city.countryCode,
    cityId: city.id,
    createdById: userId,
  });
  const row = await repo.findCampusView(db, id);
  if (!row) throw notFound('Campus');
  const { exactKm: _exact, ...view } = campusView(row, null);
  return { campus: view, created };
}
