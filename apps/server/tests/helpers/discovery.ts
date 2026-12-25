import { expect } from 'vitest';
import type { TestHarness, TestUser } from './app';
import { createPerson } from './fixtures';

export interface Point {
  latitude: number;
  longitude: number;
}

/** A point `north` km north and `east` km east of `from` (accurate for small distances). */
export function at(from: Point, north: number, east = 0): Point {
  return {
    latitude: from.latitude + north / 111.195,
    longitude: from.longitude + east / (111.195 * Math.cos((from.latitude * Math.PI) / 180)),
  };
}

/** A person with a public profile and, optionally, a headline, skills and interests. */
export async function personWith(
  h: TestHarness,
  options: { name?: string; headline?: string; skills?: string[]; interests?: string[] } = {},
): Promise<TestUser> {
  const person = await createPerson(h, options.name);
  if (options.headline) {
    const res = await h.json('/api/v1/profiles/me', {
      method: 'PATCH',
      cookie: person.cookie,
      body: { headline: options.headline },
    });
    expect(res.status).toBe(200);
  }
  for (const name of options.skills ?? []) {
    const res = await h.json('/api/v1/profiles/me/skills', {
      method: 'POST',
      cookie: person.cookie,
      body: { name },
    });
    expect(res.status).toBe(201);
  }
  for (const name of options.interests ?? []) {
    const res = await h.json('/api/v1/profiles/me/interests', {
      method: 'POST',
      cookie: person.cookie,
      body: { name },
    });
    expect(res.status).toBe(201);
  }
  return person;
}

export function patchLocation(h: TestHarness, user: TestUser, body: Record<string, unknown>) {
  return h.json('/api/v1/users/me/location', { method: 'PATCH', cookie: user.cookie, body });
}

export async function setPreferences(
  h: TestHarness,
  user: TestUser,
  body: Record<string, unknown>,
) {
  const res = await h.json('/api/v1/users/me/discovery', {
    method: 'PATCH',
    cookie: user.cookie,
    body,
  });
  expect(res.status).toBe(200);
  return res.body.data;
}

/** Shares coordinates with distance visibility: the setup "nearby" discovery needs. */
export async function shareCoordinates(h: TestHarness, user: TestUser, point: Point) {
  await setPreferences(h, user, { locationVisibility: 'distance' });
  const res = await patchLocation(h, user, { coordinates: point });
  expect(res.status).toBe(200);
}

async function post(h: TestHarness, user: TestUser, path: string, body: Record<string, unknown>) {
  const res = await h.json(path, { method: 'POST', cookie: user.cookie, body });
  expect([200, 201]).toContain(res.status);
  return res.body.data.id as string;
}

/** Region → city → locality → campus, created through the API like a person would. */
export async function placeTree(
  h: TestHarness,
  user: TestUser,
  names: {
    country?: string;
    region?: string;
    city?: string;
    locality?: string;
    campus?: string;
  } = {},
) {
  const regionId = await post(h, user, '/api/v1/places', {
    kind: 'region',
    countryCode: names.country ?? 'IN',
    name: names.region ?? 'Karnataka',
  });
  const cityId = await post(h, user, '/api/v1/places', {
    kind: 'city',
    parentId: regionId,
    name: names.city ?? 'Bengaluru',
  });
  const localityId = await post(h, user, '/api/v1/places', {
    kind: 'locality',
    parentId: cityId,
    name: names.locality ?? 'Koramangala',
  });
  const campusId = await post(h, user, '/api/v1/campuses', {
    cityId,
    name: names.campus ?? 'Galotias University',
  });
  return { regionId, cityId, localityId, campusId };
}

export interface DiscoveredItem {
  userId: string;
  name: string;
  approxDistanceKm: number | null;
  areaLabel: string | null;
  score: number;
  reasons: string[];
  connection: string;
  intent: string | null;
  skills: string[];
  interests: string[];
}

export async function discover(h: TestHarness, user: TestUser, path: string) {
  const res = await h.json(`/api/v1/discover${path}`, { cookie: user.cookie });
  return {
    status: res.status,
    body: res.body,
    items: (res.body.data ?? []) as DiscoveredItem[],
    ids: ((res.body.data ?? []) as DiscoveredItem[]).map((i) => i.userId),
  };
}
