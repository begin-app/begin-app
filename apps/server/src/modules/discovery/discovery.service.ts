import type { Database } from '@begin/db';
import {
  DISCOVERY_RADIUS_KM,
  LOCATION_CHANGES_PER_DAY,
  LOCATION_STALE_DAYS,
  parseCsv,
  parseHeadline,
  TEAMMATE_AVAILABILITY,
  type Coordinates,
  type DiscoveredPersonView,
  type DiscoveryPreferencesView,
  type DiscoveryScope,
  type DiscoverQuery,
  type MyLocationView,
  type UpdateDiscoveryPreferencesInput,
  type UpdateLocationInput,
} from '@begin/validators';
import { decodeCursor, encodeCursor } from '../../lib/cursor';
import { AppError, notFound, rateLimited, validationError } from '../../lib/errors';
import { connectionStates } from '../connections/connections.service';
import { findCampus, findPlace } from '../places/places.repository';
import {
  approximateDistanceKm,
  boundingBox,
  coveringGeohashes,
  encodeGeohash,
  haversineKm,
  roundCoordinates,
} from './geo';
import * as repo from './discovery.repository';
import {
  DEFAULT_WEIGHTS,
  rankCandidates,
  type RankingCandidate,
  type RankingWeights,
} from './ranking';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Most candidates read from the database for one search (see docs/discovery.md, scaling). */
export const CANDIDATE_LIMIT = 500;

export const DEFAULT_PREFERENCES: DiscoveryPreferencesView = {
  discoverable: true,
  locationVisibility: 'area',
  radiusKm: DISCOVERY_RADIUS_KM.default,
};

function isStale(updatedAt: Date | null, now: number): boolean {
  return updatedAt !== null && now - updatedAt.getTime() > LOCATION_STALE_DAYS * DAY_MS;
}

function changesRemaining(row: repo.LocationRow | undefined, now: number): number {
  if (!row?.changeWindowStartedAt || now - row.changeWindowStartedAt.getTime() >= DAY_MS) {
    return LOCATION_CHANGES_PER_DAY;
  }
  return Math.max(0, LOCATION_CHANGES_PER_DAY - row.changeCount);
}

// ---------------------------------------------------------------------------------------
// Own location
// ---------------------------------------------------------------------------------------

export async function getMyLocation(
  db: Database,
  userId: string,
  now = Date.now(),
): Promise<MyLocationView> {
  const found = await repo.findLocationWithNames(db, userId);
  if (!found) {
    return {
      countryCode: null,
      region: null,
      city: null,
      locality: null,
      campus: null,
      coordinates: null,
      coordinatesUpdatedAt: null,
      stale: false,
      changesRemainingToday: LOCATION_CHANGES_PER_DAY,
      updatedAt: null,
    };
  }
  const l = found.location;
  const ref = (id: string | null, name: string | null) => (id && name ? { id, name } : null);
  const hasCoordinates = l.latitude !== null && l.longitude !== null;
  return {
    countryCode: l.countryCode,
    region: ref(l.regionId, found.regionName),
    city: ref(l.cityId, found.cityName),
    locality: ref(l.localityId, found.localityName),
    campus: ref(l.campusId, found.campusName),
    coordinates:
      hasCoordinates && l.latitude !== null && l.longitude !== null
        ? { latitude: l.latitude, longitude: l.longitude }
        : null,
    coordinatesUpdatedAt: l.coordinatesUpdatedAt?.toISOString() ?? null,
    stale: hasCoordinates && isStale(l.coordinatesUpdatedAt, now),
    changesRemainingToday: changesRemaining(l, now),
    updatedAt: l.updatedAt.toISOString(),
  };
}

type PlaceFields = Pick<
  repo.LocationValues,
  'countryCode' | 'regionId' | 'cityId' | 'localityId' | 'campusId'
>;

const mismatch = (path: string, message: string) => validationError(message, [{ path, message }]);

/**
 * Applies a manual place change. Changing a level clears the levels below it unless they
 * are sent too; parents are derived from the most specific place, and a contradiction
 * sent in one request (a campus in another city than the city sent) is a 400.
 */
async function resolvePlaces(
  db: Database,
  current: PlaceFields,
  input: UpdateLocationInput,
): Promise<PlaceFields> {
  const next: PlaceFields = {
    countryCode: input.countryCode === undefined ? current.countryCode : input.countryCode,
    regionId: input.regionId === undefined ? current.regionId : input.regionId,
    cityId: input.cityId === undefined ? current.cityId : input.cityId,
    localityId: input.localityId === undefined ? current.localityId : input.localityId,
    campusId: input.campusId === undefined ? current.campusId : input.campusId,
  };
  const changed = (key: keyof PlaceFields) =>
    input[key] !== undefined && input[key] !== current[key];
  const order: (keyof PlaceFields)[] = ['countryCode', 'regionId', 'cityId', 'localityId'];
  order.forEach((key, i) => {
    if (!changed(key)) return;
    // A campus belongs to a city, not a locality: only a city-or-higher change clears it.
    const lowers = key === 'localityId' ? [] : [...order.slice(i + 1), 'campusId' as const];
    for (const lower of lowers) {
      if (input[lower] === undefined) next[lower] = null;
    }
  });

  // A contradiction is only an error when the request itself sent both values; a parent
  // kept from before is simply replaced by the one derived from the new, more specific place.
  const sent = (child: keyof PlaceFields, parentKey: keyof PlaceFields) =>
    input[child] != null && input[parentKey] != null;

  if (next.campusId) {
    const row = await findCampus(db, next.campusId);
    if (!row) throw notFound('Campus');
    if (sent('campusId', 'cityId') && next.cityId !== row.cityId) {
      throw mismatch('campusId', 'That campus is in a different city');
    }
    next.cityId = row.cityId;
  }
  if (next.localityId) {
    const row = await findPlace(db, next.localityId);
    if (row?.kind !== 'locality') throw notFound('Locality');
    if (sent('localityId', 'cityId') && next.cityId !== row.parentId) {
      throw mismatch('localityId', 'That locality is in a different city');
    }
    next.cityId = row.parentId;
  }
  if (next.cityId) {
    const row = await findPlace(db, next.cityId);
    if (row?.kind !== 'city') throw notFound('City');
    if (sent('cityId', 'regionId') && next.regionId !== row.parentId) {
      throw mismatch('cityId', 'That city is in a different state or region');
    }
    next.regionId = row.parentId;
  }
  if (next.regionId) {
    const row = await findPlace(db, next.regionId);
    if (row?.kind !== 'region') throw notFound('Region');
    if (sent('regionId', 'countryCode') && next.countryCode !== row.countryCode) {
      throw mismatch('regionId', 'That region is in a different country');
    }
    next.countryCode = row.countryCode;
  }
  return next;
}

/**
 * Updates the caller's own location. Coordinates are rounded before storage, and moving
 * them is limited to LOCATION_CHANGES_PER_DAY a day so nobody can triangulate other people
 * by repeatedly moving themselves and reading distances.
 */
export async function updateMyLocation(
  db: Database,
  userId: string,
  input: UpdateLocationInput,
  now = Date.now(),
): Promise<MyLocationView> {
  const current = await repo.findLocation(db, userId);
  const places = await resolvePlaces(
    db,
    {
      countryCode: current?.countryCode ?? null,
      regionId: current?.regionId ?? null,
      cityId: current?.cityId ?? null,
      localityId: current?.localityId ?? null,
      campusId: current?.campusId ?? null,
    },
    input,
  );

  let coords = {
    latitude: current?.latitude ?? null,
    longitude: current?.longitude ?? null,
    geohash: current?.geohash ?? null,
    coordinatesUpdatedAt: current?.coordinatesUpdatedAt ?? null,
  };
  let changeCount = current?.changeCount ?? 0;
  let changeWindowStartedAt = current?.changeWindowStartedAt ?? null;

  if (input.coordinates === null) {
    coords = { latitude: null, longitude: null, geohash: null, coordinatesUpdatedAt: null };
  } else if (input.coordinates) {
    const rounded = roundCoordinates(input.coordinates);
    const moved = rounded.latitude !== coords.latitude || rounded.longitude !== coords.longitude;
    if (moved) {
      if (!changeWindowStartedAt || now - changeWindowStartedAt.getTime() >= DAY_MS) {
        changeWindowStartedAt = new Date(now);
        changeCount = 0;
      }
      if (changeCount >= LOCATION_CHANGES_PER_DAY) {
        throw rateLimited(
          `Your location can change ${LOCATION_CHANGES_PER_DAY} times a day. Try again tomorrow.`,
        );
      }
      changeCount += 1;
    }
    coords = {
      ...rounded,
      geohash: encodeGeohash(rounded),
      // Confirming the same place still refreshes it, so it stops being stale.
      coordinatesUpdatedAt: new Date(now),
    };
  }

  await repo.upsertLocation(db, userId, {
    ...places,
    ...coords,
    changeCount,
    changeWindowStartedAt,
  });
  return getMyLocation(db, userId, now);
}

/**
 * Removes every saved place and coordinate. The change counter is kept, so deleting and
 * re-adding a location does not reset the daily limit.
 */
export async function deleteMyLocation(db: Database, userId: string): Promise<void> {
  const current = await repo.findLocation(db, userId);
  if (!current) return;
  await repo.upsertLocation(db, userId, {
    countryCode: null,
    regionId: null,
    cityId: null,
    localityId: null,
    campusId: null,
    latitude: null,
    longitude: null,
    geohash: null,
    coordinatesUpdatedAt: null,
    changeCount: current.changeCount,
    changeWindowStartedAt: current.changeWindowStartedAt,
  });
}

// ---------------------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------------------

export async function getPreferences(
  db: Database,
  userId: string,
): Promise<DiscoveryPreferencesView> {
  const row = await repo.findPreferences(db, userId);
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    discoverable: row.discoverable,
    locationVisibility: row.locationVisibility,
    radiusKm: row.radiusKm,
  };
}

export async function updatePreferences(
  db: Database,
  userId: string,
  input: UpdateDiscoveryPreferencesInput,
): Promise<DiscoveryPreferencesView> {
  const current = await getPreferences(db, userId);
  const next = {
    discoverable: input.discoverable ?? current.discoverable,
    locationVisibility: input.locationVisibility ?? current.locationVisibility,
    radiusKm: input.radiusKm ?? current.radiusKm,
  };
  await repo.upsertPreferences(db, userId, next);
  return next;
}

// ---------------------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------------------

/** 409 with a machine-readable `details[0].path` telling the client what to set up. */
function needsSetup(
  path: 'location' | 'visibility' | 'campus' | 'locality' | 'city',
  message: string,
) {
  return new AppError('CONFLICT', message, 409, [{ path, message }]);
}

interface Viewer {
  id: string;
  location: repo.LocationRow | undefined;
  preferences: DiscoveryPreferencesView;
  /** Fresh coordinates the viewer shares with others (reciprocity), else null. */
  sharedCoordinates: Coordinates | null;
}

function chooseScope(viewer: Viewer, requested: DiscoveryScope | 'auto'): DiscoveryScope {
  const loc = viewer.location;
  if (requested !== 'auto') return requested;
  if (viewer.sharedCoordinates) return 'nearby';
  if (loc?.campusId) return 'campus';
  if (loc?.localityId) return 'locality';
  if (loc?.cityId) return 'city';
  return 'everywhere';
}

function candidateScope(
  viewer: Viewer,
  scope: DiscoveryScope,
  radiusKm: number,
  now: number,
): repo.CandidateScope {
  const loc = viewer.location;
  switch (scope) {
    case 'nearby': {
      if (!loc || loc.latitude === null || loc.longitude === null) {
        throw needsSetup('location', 'Share your location to see people nearby');
      }
      if (isStale(loc.coordinatesUpdatedAt, now)) {
        throw needsSetup(
          'location',
          `Your location is more than ${LOCATION_STALE_DAYS} days old. Update it to see people nearby`,
        );
      }
      if (!viewer.sharedCoordinates) {
        throw needsSetup(
          'visibility',
          'Share your approximate distance with others to see how far away people are',
        );
      }
      const center = viewer.sharedCoordinates;
      const box = boundingBox(center, radiusKm);
      return {
        kind: 'nearby',
        center,
        box,
        geohashes: coveringGeohashes(box),
        freshSince: new Date(now - LOCATION_STALE_DAYS * DAY_MS),
      };
    }
    case 'campus':
      if (!loc?.campusId) throw needsSetup('campus', 'Choose your campus to see people there');
      return { kind: 'campus', campusId: loc.campusId };
    case 'locality':
      if (!loc?.localityId) {
        throw needsSetup('locality', 'Choose your locality to see people there');
      }
      return { kind: 'locality', localityId: loc.localityId };
    case 'city':
      if (!loc?.cityId) throw needsSetup('city', 'Choose your city to see people there');
      return { kind: 'city', cityId: loc.cityId };
    case 'everywhere':
      return { kind: 'everywhere' };
  }
}

function areaLabel(row: repo.CandidateRow): string | null {
  if (row.campusName) return row.campusName;
  const parts = [row.localityName, row.cityName].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join(', ') : null;
}

interface Scored extends RankingCandidate {
  skills: string[];
  interests: string[];
  row: repo.CandidateRow;
  exactKm: number | null;
}

/**
 * The ordering key, as one integer so it fits the shared keyset cursor. Distance order
 * uses the rounded distance (then relevance), so neither the order nor the cursor reveals a
 * finer distance than the cards show.
 */
function orderKey(sort: DiscoverQuery['sort'], score: number, approxKm: number | null): number {
  const relevance = Math.round(score * 1_000_000);
  if (sort === 'relevance') return relevance;
  const bucket = approxKm ?? 100_000;
  return -bucket * 10_000_000 + relevance;
}

export interface DiscoverResult {
  items: DiscoveredPersonView[];
  nextCursor: string | null;
  scope: DiscoveryScope;
  radiusKm: number;
}

export async function discover(
  db: Database,
  viewerId: string,
  requestedScope: DiscoveryScope | 'auto',
  query: DiscoverQuery,
  options: { now?: number; weights?: RankingWeights } = {},
): Promise<DiscoverResult> {
  const now = options.now ?? Date.now();
  const [location, preferences, profile] = await Promise.all([
    repo.findLocation(db, viewerId),
    getPreferences(db, viewerId),
    repo.viewerProfile(db, viewerId),
  ]);
  const fresh =
    location?.latitude != null &&
    location.longitude != null &&
    !isStale(location.coordinatesUpdatedAt, now);
  const viewer: Viewer = {
    id: viewerId,
    location,
    preferences,
    sharedCoordinates:
      fresh &&
      preferences.locationVisibility === 'distance' &&
      location.latitude !== null &&
      location.longitude !== null
        ? { latitude: location.latitude, longitude: location.longitude }
        : null,
  };

  const scope = chooseScope(viewer, requestedScope);
  const radiusKm = query.radiusKm ?? preferences.radiusKm;
  const teammates = query.intent === 'teammates';
  const rows = await repo.candidates(
    db,
    viewerId,
    candidateScope(viewer, scope, radiusKm, now),
    {
      skills: parseCsv(query.skills),
      interests: parseCsv(query.interests),
      teammates,
      ventures: query.ventures === 'true',
    },
    CANDIDATE_LIMIT,
  );

  // Exact checks: distance within the radius, headline intent.
  const kept: Scored[] = [];
  for (const row of rows) {
    const head = parseHeadline(row.headline);
    if (teammates && !(head.availability && TEAMMATE_AVAILABILITY.includes(head.availability))) {
      continue;
    }
    const sharesDistance =
      row.visibility === 'distance' &&
      row.latitude !== null &&
      row.longitude !== null &&
      !isStale(row.coordinatesUpdatedAt, now);
    const exactKm =
      viewer.sharedCoordinates && sharesDistance && row.latitude !== null && row.longitude !== null
        ? haversineKm(viewer.sharedCoordinates, {
            latitude: row.latitude,
            longitude: row.longitude,
          })
        : null;
    if (scope === 'nearby' && (exactKm === null || exactKm > radiusKm)) continue;
    const showsArea = row.visibility !== 'hidden';
    kept.push({
      row,
      exactKm,
      userId: row.userId,
      skills: [],
      interests: [],
      intent: head.availability,
      hours: head.hours,
      approxDistanceKm: exactKm === null ? null : approximateDistanceKm(exactKm),
      sameCampus: showsArea && Boolean(location?.campusId) && row.campusId === location?.campusId,
      sameLocality:
        showsArea && Boolean(location?.localityId) && row.localityId === location?.localityId,
      sameCity: showsArea && Boolean(location?.cityId) && row.cityId === location?.cityId,
      buildingVenture: false,
    });
  }

  const ids = kept.map((k) => k.userId);
  const [tags, ventures] = await Promise.all([repo.tagsFor(db, ids), repo.venturePeople(db, ids)]);
  for (const k of kept) {
    k.skills = tags.skills.get(k.userId) ?? [];
    k.interests = tags.interests.get(k.userId) ?? [];
    k.buildingVenture = ventures.has(k.userId);
  }

  const viewerHead = parseHeadline(profile.headline);
  const ranked = rankCandidates(
    {
      skills: profile.skills,
      interests: profile.interests,
      needSkills: parseCsv(query.needSkills),
      hours: query.hours ?? null,
      intent: viewerHead.availability,
      recruiting: profile.recruiting,
      radiusKm,
      hasLocation: Boolean(
        viewer.sharedCoordinates ?? location?.campusId ?? location?.localityId ?? location?.cityId,
      ),
    },
    kept,
    options.weights ?? DEFAULT_WEIGHTS,
  )
    .map((r) => ({ ...r, key: orderKey(query.sort, r.score, r.candidate.approxDistanceKm) }))
    .sort((a, b) => b.key - a.key || (a.candidate.userId < b.candidate.userId ? 1 : -1));

  const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
  const after = cursor
    ? ranked.filter(
        (r) => r.key < cursor.at || (r.key === cursor.at && r.candidate.userId < cursor.id),
      )
    : ranked;
  const page = after.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor =
    after.length > query.limit && last
      ? encodeCursor({ at: last.key, id: last.candidate.userId })
      : null;

  const states = await connectionStates(
    db,
    viewerId,
    page.map((p) => p.candidate.userId),
  );

  return {
    scope,
    radiusKm,
    nextCursor,
    items: page.map(({ candidate: c, score, reasons }) => ({
      userId: c.userId,
      username: c.row.username,
      name: c.row.name,
      image: c.row.image,
      headline: c.row.headline,
      skills: c.skills,
      interests: c.interests,
      areaLabel: c.row.visibility === 'hidden' ? null : areaLabel(c.row),
      approxDistanceKm: c.approxDistanceKm,
      intent: c.intent,
      hoursPerWeek: c.hours,
      buildingVenture: c.buildingVenture,
      score,
      reasons,
      connection: states.get(c.userId) ?? 'none',
    })),
  };
}
