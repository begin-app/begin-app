import {
  campus,
  discoveryPreference,
  place,
  project,
  task,
  user,
  userInterest,
  userLocation,
  userProfile,
  userSkill,
  workspaceMember,
  type Executor,
} from '@begin/db';
import { TEAMMATE_AVAILABILITY } from '@begin/validators';
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { notBlockedWith } from '../safety/safety.repository';
import type { BoundingBox } from './geo';

export type LocationRow = typeof userLocation.$inferSelect;

const region = alias(place, 'region_place');
const city = alias(place, 'city_place');
const locality = alias(place, 'locality_place');

export async function findLocation(db: Executor, userId: string): Promise<LocationRow | undefined> {
  const [row] = await db
    .select()
    .from(userLocation)
    .where(eq(userLocation.userId, userId))
    .limit(1);
  return row;
}

/** The caller's location with every place name resolved. */
export async function findLocationWithNames(db: Executor, userId: string) {
  const [row] = await db
    .select({
      location: userLocation,
      regionName: region.name,
      cityName: city.name,
      localityName: locality.name,
      campusName: campus.name,
    })
    .from(userLocation)
    .leftJoin(region, eq(region.id, userLocation.regionId))
    .leftJoin(city, eq(city.id, userLocation.cityId))
    .leftJoin(locality, eq(locality.id, userLocation.localityId))
    .leftJoin(campus, eq(campus.id, userLocation.campusId))
    .where(eq(userLocation.userId, userId))
    .limit(1);
  return row;
}

export type LocationValues = Omit<LocationRow, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;

export async function upsertLocation(db: Executor, userId: string, values: LocationValues) {
  const now = new Date();
  await db
    .insert(userLocation)
    .values({ userId, ...values, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: userLocation.userId, set: { ...values, updatedAt: now } });
}

export async function findPreferences(db: Executor, userId: string) {
  const [row] = await db
    .select()
    .from(discoveryPreference)
    .where(eq(discoveryPreference.userId, userId))
    .limit(1);
  return row;
}

export async function upsertPreferences(
  db: Executor,
  userId: string,
  values: { discoverable: boolean; locationVisibility: LocationRowVisibility; radiusKm: number },
) {
  await db
    .insert(discoveryPreference)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: discoveryPreference.userId,
      set: { ...values, updatedAt: new Date() },
    });
}

type LocationRowVisibility = (typeof discoveryPreference.$inferSelect)['locationVisibility'];

/** What the ranking needs to know about the viewer. */
export async function viewerProfile(db: Executor, userId: string) {
  const [profileRows, skills, interests, ventures, openCalls] = await Promise.all([
    db
      .select({ headline: userProfile.headline })
      .from(userProfile)
      .where(eq(userProfile.userId, userId))
      .limit(1),
    db.select({ name: userSkill.name }).from(userSkill).where(eq(userSkill.userId, userId)),
    db
      .select({ name: userInterest.name })
      .from(userInterest)
      .where(eq(userInterest.userId, userId)),
    db
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, userId))
      .limit(1),
    // Open calls are open tasks on ventures the viewer leads (owner or admin).
    db
      .select({ id: task.id })
      .from(task)
      .innerJoin(project, eq(project.id, task.projectId))
      .innerJoin(
        workspaceMember,
        and(
          eq(workspaceMember.workspaceId, project.workspaceId),
          eq(workspaceMember.userId, userId),
          inArray(workspaceMember.role, ['owner', 'admin']),
        ),
      )
      .where(inArray(task.status, ['todo', 'in_progress', 'in_review']))
      .limit(1),
  ]);
  return {
    headline: profileRows[0]?.headline ?? null,
    skills: skills.map((s) => s.name),
    interests: interests.map((i) => i.name),
    buildingVenture: ventures.length > 0,
    recruiting: openCalls.length > 0,
  };
}

export type CandidateScope =
  | {
      kind: 'nearby';
      center: { latitude: number; longitude: number };
      box: BoundingBox;
      geohashes: string[];
      freshSince: Date;
    }
  | { kind: 'campus'; campusId: string }
  | { kind: 'locality'; localityId: string }
  | { kind: 'city'; cityId: string }
  | { kind: 'everywhere' };

export interface CandidateFilters {
  skills: string[];
  interests: string[];
  teammates: boolean;
  ventures: boolean;
}

const visibility = sql<string>`coalesce(${discoveryPreference.locationVisibility}, 'area')`;

function scopeCondition(scope: CandidateScope): SQL | undefined {
  switch (scope.kind) {
    case 'nearby':
      return and(
        sql`${visibility} = 'distance'`,
        isNotNull(userLocation.latitude),
        gte(userLocation.coordinatesUpdatedAt, scope.freshSince),
        sql`${userLocation.latitude} between ${scope.box.minLat} and ${scope.box.maxLat}`,
        or(
          ...scope.box.lngRanges.map(
            ([min, max]) => sql`${userLocation.longitude} between ${min} and ${max}`,
          ),
        ),
        // Geohash cells covering the box: indexed prefix ranges ('~' sorts after base32).
        or(
          ...scope.geohashes.map(
            (cell) =>
              sql`(${userLocation.geohash} >= ${cell} and ${userLocation.geohash} < ${`${cell}~`})`,
          ),
        ),
      );
    case 'campus':
      return and(sql`${visibility} <> 'hidden'`, eq(userLocation.campusId, scope.campusId));
    case 'locality':
      return and(sql`${visibility} <> 'hidden'`, eq(userLocation.localityId, scope.localityId));
    case 'city':
      return and(sql`${visibility} <> 'hidden'`, eq(userLocation.cityId, scope.cityId));
    case 'everywhere':
      return undefined;
  }
}

function tagExists(table: typeof userSkill | typeof userInterest, name: string): SQL {
  return sql`exists (select 1 from ${table} where ${table.userId} = ${userProfile.userId} and ${table.name} = ${name})`;
}

/**
 * Candidate people for discovery: public, discoverable, not the viewer, not blocked either
 * way, inside the scope and matching every hard filter. At most `limit` rows; nearby
 * candidates come nearest-first by a cheap planar estimate, others by recent activity.
 */
export function candidates(
  db: Executor,
  viewerId: string,
  scope: CandidateScope,
  filters: CandidateFilters,
  limit: number,
) {
  const conditions: (SQL | undefined)[] = [
    eq(userProfile.isPublic, true),
    sql`coalesce(${discoveryPreference.discoverable}, 1) = 1`,
    ne(userProfile.userId, viewerId),
    notBlockedWith(viewerId, userProfile.userId),
    scopeCondition(scope),
    ...filters.skills.map((name) => tagExists(userSkill, name)),
    ...filters.interests.map((name) => tagExists(userInterest, name)),
  ];
  if (filters.teammates) {
    // A superset in SQL (the headline is free text); the service re-checks it exactly.
    conditions.push(
      or(...TEAMMATE_AVAILABILITY.map((a) => sql`${userProfile.headline} like ${`%${a}%`}`)),
    );
  }
  if (filters.ventures) {
    conditions.push(
      sql`exists (select 1 from ${workspaceMember} where ${workspaceMember.userId} = ${userProfile.userId})`,
    );
  }

  const order =
    scope.kind === 'nearby'
      ? [
          asc(
            sql`(${userLocation.latitude} - ${scope.center.latitude}) * (${userLocation.latitude} - ${scope.center.latitude}) + ((${userLocation.longitude} - ${scope.center.longitude}) * ${Math.cos((scope.center.latitude * Math.PI) / 180)}) * ((${userLocation.longitude} - ${scope.center.longitude}) * ${Math.cos((scope.center.latitude * Math.PI) / 180)})`,
          ),
          asc(userProfile.userId),
        ]
      : [
          desc(sql`coalesce(${userLocation.updatedAt}, ${userProfile.updatedAt})`),
          asc(userProfile.userId),
        ];

  return db
    .select({
      userId: userProfile.userId,
      username: userProfile.username,
      headline: userProfile.headline,
      name: user.name,
      image: user.image,
      visibility,
      latitude: userLocation.latitude,
      longitude: userLocation.longitude,
      coordinatesUpdatedAt: userLocation.coordinatesUpdatedAt,
      campusId: userLocation.campusId,
      localityId: userLocation.localityId,
      cityId: userLocation.cityId,
      campusName: campus.name,
      localityName: locality.name,
      cityName: city.name,
    })
    .from(userProfile)
    .innerJoin(user, eq(user.id, userProfile.userId))
    .leftJoin(userLocation, eq(userLocation.userId, userProfile.userId))
    .leftJoin(discoveryPreference, eq(discoveryPreference.userId, userProfile.userId))
    .leftJoin(campus, eq(campus.id, userLocation.campusId))
    .leftJoin(locality, eq(locality.id, userLocation.localityId))
    .leftJoin(city, eq(city.id, userLocation.cityId))
    .where(and(...conditions))
    .orderBy(...order)
    .limit(limit);
}

export type CandidateRow = Awaited<ReturnType<typeof candidates>>[number];

export async function tagsFor(db: Executor, ids: readonly string[]) {
  if (ids.length === 0)
    return { skills: new Map<string, string[]>(), interests: new Map<string, string[]>() };
  const [skills, interests] = await Promise.all([
    db
      .select({ userId: userSkill.userId, name: userSkill.name })
      .from(userSkill)
      .where(inArray(userSkill.userId, [...ids]))
      .orderBy(asc(userSkill.name)),
    db
      .select({ userId: userInterest.userId, name: userInterest.name })
      .from(userInterest)
      .where(inArray(userInterest.userId, [...ids]))
      .orderBy(asc(userInterest.name)),
  ]);
  const group = (rows: { userId: string; name: string }[]) => {
    const map = new Map<string, string[]>();
    for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r.name]);
    return map;
  };
  return { skills: group(skills), interests: group(interests) };
}

export async function venturePeople(db: Executor, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(inArray(workspaceMember.userId, [...ids]));
  return new Set(rows.map((r) => r.userId));
}
