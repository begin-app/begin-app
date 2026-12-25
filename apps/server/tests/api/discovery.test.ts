// The app harness must load first: it imports @hono/zod-openapi, which has to extend zod
// before @begin/validators builds its schemas (see tests/api/realtime-ws.test.ts).
import { createTestHarness, type TestHarness, type TestUser } from '../helpers/app';
import { userLocation } from '@begin/db';
import { LOCATION_CHANGES_PER_DAY } from '@begin/validators';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  at,
  discover,
  patchLocation,
  personWith,
  placeTree,
  setPreferences,
  shareCoordinates,
  type DiscoveredItem,
} from '../helpers/discovery';
import {
  addMember,
  createPerson,
  createProject,
  createTask,
  createWorkspace,
} from '../helpers/fixtures';

const BENGALURU = { latitude: 12.9716, longitude: 77.5946 };
const MUMBAI = { latitude: 19.076, longitude: 72.8777 };

function harness() {
  const ctx: { h: TestHarness } = { h: undefined as unknown as TestHarness };
  beforeAll(async () => {
    ctx.h = await createTestHarness();
  });
  afterAll(() => {
    ctx.h.cleanup();
  });
  return ctx;
}

describe('authentication', () => {
  const ctx = harness();

  it('requires a session for every discovery, place, connection and safety endpoint', async () => {
    const paths: [string, string][] = [
      ['GET', '/api/v1/users/me/location'],
      ['PATCH', '/api/v1/users/me/location'],
      ['DELETE', '/api/v1/users/me/location'],
      ['GET', '/api/v1/users/me/discovery'],
      ['PATCH', '/api/v1/users/me/discovery'],
      ['GET', '/api/v1/discover'],
      ['GET', '/api/v1/discover/nearby'],
      ['GET', '/api/v1/discover/campus'],
      ['GET', '/api/v1/discover/recommendations'],
      ['GET', '/api/v1/places?kind=region&countryCode=IN'],
      ['POST', '/api/v1/places'],
      ['GET', '/api/v1/campuses'],
      ['POST', '/api/v1/campuses'],
      ['GET', '/api/v1/connections'],
      ['POST', '/api/v1/connections'],
      ['GET', '/api/v1/blocks'],
      ['POST', '/api/v1/blocks'],
      ['POST', '/api/v1/reports'],
    ];
    for (const [method, path] of paths) {
      const res = await ctx.h.request(path, { method, body: method === 'GET' ? undefined : {} });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('own location', () => {
  const ctx = harness();
  let me: TestUser;
  beforeAll(async () => {
    me = await createPerson(ctx.h, 'Location Owner');
  });

  it('starts empty and stores rounded coordinates only after they are sent', async () => {
    const empty = await ctx.h.json('/api/v1/users/me/location', { cookie: me.cookie });
    expect(empty.status).toBe(200);
    expect(empty.body.data).toMatchObject({
      coordinates: null,
      city: null,
      campus: null,
      stale: false,
      changesRemainingToday: LOCATION_CHANGES_PER_DAY,
    });

    const res = await patchLocation(ctx.h, me, {
      coordinates: { latitude: 12.971598765, longitude: 77.594563123 },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.coordinates).toEqual({ latitude: 12.9716, longitude: 77.5946 });
    expect(res.body.data.changesRemainingToday).toBe(LOCATION_CHANGES_PER_DAY - 1);
    const [row] = await ctx.h.db.select().from(userLocation).where(eq(userLocation.userId, me.id));
    expect(row?.geohash).toHaveLength(7);
  });

  it('validates coordinates and place ids', async () => {
    expect(
      (await patchLocation(ctx.h, me, { coordinates: { latitude: 91, longitude: 0 } })).status,
    ).toBe(400);
    expect(
      (await patchLocation(ctx.h, me, { coordinates: { latitude: 0, longitude: 181 } })).status,
    ).toBe(400);
    expect((await patchLocation(ctx.h, me, { countryCode: 'XX' })).status).toBe(400);
    expect((await patchLocation(ctx.h, me, {})).status).toBe(400);
    const missing = await patchLocation(ctx.h, me, {
      campusId: '00000000-0000-4000-8000-000000000000',
    });
    expect(missing.status).toBe(404);
  });

  it('derives parent places from a manual campus choice and clears lower levels on change', async () => {
    const tree = await placeTree(ctx.h, me);
    const byCampus = await patchLocation(ctx.h, me, { campusId: tree.campusId });
    expect(byCampus.status).toBe(200);
    expect(byCampus.body.data).toMatchObject({
      countryCode: 'IN',
      region: { id: tree.regionId, name: 'Karnataka' },
      city: { id: tree.cityId, name: 'Bengaluru' },
      campus: { id: tree.campusId, name: 'Galotias University' },
    });

    const withLocality = await patchLocation(ctx.h, me, { localityId: tree.localityId });
    expect(withLocality.body.data.locality).toEqual({ id: tree.localityId, name: 'Koramangala' });
    expect(withLocality.body.data.campus?.id).toBe(tree.campusId);

    const other = await placeTree(ctx.h, me, {
      region: 'Maharashtra',
      city: 'Mumbai',
      locality: 'Bandra',
      campus: 'Harbour College',
    });
    const moved = await patchLocation(ctx.h, me, { cityId: other.cityId });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({
      region: { id: other.regionId },
      city: { id: other.cityId },
      locality: null,
      campus: null,
    });

    const contradiction = await patchLocation(ctx.h, me, {
      cityId: other.cityId,
      campusId: tree.campusId,
    });
    expect(contradiction.status).toBe(400);
  });

  it('limits coordinate changes per day; repeating the same place does not count', async () => {
    const person = await createPerson(ctx.h, 'Mover');
    for (let i = 0; i < LOCATION_CHANGES_PER_DAY; i += 1) {
      const res = await patchLocation(ctx.h, person, { coordinates: at(BENGALURU, i) });
      expect(res.status).toBe(200);
    }
    const same = await patchLocation(ctx.h, person, {
      coordinates: at(BENGALURU, LOCATION_CHANGES_PER_DAY - 1),
    });
    expect(same.status).toBe(200);
    const blocked = await patchLocation(ctx.h, person, { coordinates: at(BENGALURU, 50) });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');

    // Deleting the location keeps the counter, so it cannot be used to reset the limit.
    const removed = await ctx.h.json('/api/v1/users/me/location', {
      method: 'DELETE',
      cookie: person.cookie,
    });
    expect(removed.status).toBe(200);
    const again = await patchLocation(ctx.h, person, { coordinates: at(BENGALURU, 60) });
    expect(again.status).toBe(429);

    // A day later the window resets.
    await ctx.h.db
      .update(userLocation)
      .set({ changeWindowStartedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(userLocation.userId, person.id));
    expect((await patchLocation(ctx.h, person, { coordinates: at(BENGALURU, 60) })).status).toBe(
      200,
    );
  });

  it('removes saved places and coordinates on delete', async () => {
    const person = await createPerson(ctx.h, 'Leaver');
    await patchLocation(ctx.h, person, { coordinates: BENGALURU, countryCode: 'IN' });
    await ctx.h.json('/api/v1/users/me/location', { method: 'DELETE', cookie: person.cookie });
    const after = await ctx.h.json('/api/v1/users/me/location', { cookie: person.cookie });
    expect(after.body.data).toMatchObject({ coordinates: null, countryCode: null, city: null });
  });

  it('marks coordinates older than 30 days as stale', async () => {
    const person = await createPerson(ctx.h, 'Old Location');
    await patchLocation(ctx.h, person, { coordinates: BENGALURU });
    await ctx.h.db
      .update(userLocation)
      .set({ coordinatesUpdatedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) })
      .where(eq(userLocation.userId, person.id));
    const res = await ctx.h.json('/api/v1/users/me/location', { cookie: person.cookie });
    expect(res.body.data.stale).toBe(true);
  });
});

describe('preferences', () => {
  const ctx = harness();

  it('default to discoverable, area-only and 10 km, and can be changed', async () => {
    const me = await createPerson(ctx.h, 'Prefs');
    const initial = await ctx.h.json('/api/v1/users/me/discovery', { cookie: me.cookie });
    expect(initial.body.data).toEqual({
      discoverable: true,
      locationVisibility: 'area',
      radiusKm: 10,
    });
    expect(
      await setPreferences(ctx.h, me, { radiusKm: 25, locationVisibility: 'distance' }),
    ).toEqual({
      discoverable: true,
      locationVisibility: 'distance',
      radiusKm: 25,
    });
    const bad = await ctx.h.json('/api/v1/users/me/discovery', {
      method: 'PATCH',
      cookie: me.cookie,
      body: { radiusKm: 1000 },
    });
    expect(bad.status).toBe(400);
  });
});

describe('nearby discovery', () => {
  const ctx = harness();
  let me: TestUser;
  const people: Record<string, TestUser> = {};

  beforeAll(async () => {
    const h = ctx.h;
    me = await personWith(h, { name: 'Viewer', interests: ['film'] });
    await shareCoordinates(h, me, BENGALURU);
    const spots: [string, number][] = [
      ['halfKm', 0.4],
      ['threeKm', 3.2],
      ['eightKm', 7.8],
      ['thirtyKm', 30],
    ];
    for (const [key, km] of spots) {
      const person = await personWith(h, { name: key });
      people[key] = person;
      await shareCoordinates(h, person, at(BENGALURU, km));
    }
    // Shares coordinates but only area visibility: never in radius results.
    people.areaOnly = await personWith(h, { name: 'areaOnly' });
    await patchLocation(h, people.areaOnly, { coordinates: at(BENGALURU, 1) });
    // Opted out of discovery entirely.
    people.optedOut = await personWith(h, { name: 'optedOut' });
    await shareCoordinates(h, people.optedOut, at(BENGALURU, 1));
    await setPreferences(h, people.optedOut, { discoverable: false });
    // Private profile.
    people.private = await personWith(h, { name: 'private' });
    await shareCoordinates(h, people.private, at(BENGALURU, 1));
    await h.json('/api/v1/profiles/me', {
      method: 'PATCH',
      cookie: people.private.cookie,
      body: { isPublic: false },
    });
    // Stale coordinates.
    people.stale = await personWith(h, { name: 'stale' });
    await shareCoordinates(h, people.stale, at(BENGALURU, 1));
    await h.db
      .update(userLocation)
      .set({ coordinatesUpdatedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) })
      .where(eq(userLocation.userId, people.stale.id));
    // Somewhere else entirely.
    people.mumbai = await personWith(h, { name: 'mumbai' });
    await shareCoordinates(h, people.mumbai, MUMBAI);
  });

  it('returns only people inside the radius, never the viewer, with rounded distances', async () => {
    const five = await discover(ctx.h, me, '/nearby?radiusKm=5');
    expect(five.status).toBe(200);
    expect(five.body.meta).toMatchObject({ scope: 'nearby', radiusKm: 5, nextCursor: null });
    expect(new Set(five.ids)).toEqual(new Set([people.halfKm!.id, people.threeKm!.id]));
    const byId = new Map(five.items.map((i) => [i.userId, i]));
    expect(byId.get(people.halfKm!.id)?.approxDistanceKm).toBe(0);
    expect(byId.get(people.threeKm!.id)?.approxDistanceKm).toBe(3);

    const ten = await discover(ctx.h, me, '/nearby?radiusKm=10');
    expect(new Set(ten.ids)).toEqual(
      new Set([people.halfKm!.id, people.threeKm!.id, people.eightKm!.id]),
    );
    const fifty = await discover(ctx.h, me, '/nearby?radiusKm=50');
    expect(fifty.ids).toContain(people.thirtyKm!.id);
    expect(fifty.ids).not.toContain(me.id);
    expect(fifty.ids).not.toContain(people.mumbai!.id);
  });

  it('excludes area-only, opted-out, private and stale people', async () => {
    const all = await discover(ctx.h, me, '/nearby?radiusKm=50');
    for (const key of ['areaOnly', 'optedOut', 'private', 'stale']) {
      expect(all.ids, key).not.toContain(people[key]!.id);
    }
  });

  it('sorts by distance when asked, nearest bucket first', async () => {
    const res = await discover(ctx.h, me, '/nearby?radiusKm=50&sort=distance');
    expect(res.ids).toEqual([
      people.halfKm!.id,
      people.threeKm!.id,
      people.eightKm!.id,
      people.thirtyKm!.id,
    ]);
  });

  it('never returns coordinates or exact distances of other people', async () => {
    const res = await ctx.h.request('/api/v1/discover/nearby?radiusKm=50', { cookie: me.cookie });
    const text = await res.text();
    expect(text).not.toMatch(/latitude|longitude|geohash/);
    expect(text).not.toContain(String(at(BENGALURU, 3.2).latitude).slice(0, 7));
    for (const item of JSON.parse(text).data as DiscoveredItem[]) {
      expect(Number.isInteger(item.approxDistanceKm)).toBe(true);
    }
  });

  it('requires the viewer to share their own distance (reciprocity) and fresh coordinates', async () => {
    const lurker = await personWith(ctx.h, { name: 'Lurker' });
    const noLocation = await discover(ctx.h, lurker, '/nearby');
    expect(noLocation.status).toBe(409);
    expect(noLocation.body.error.details[0].path).toBe('location');

    await patchLocation(ctx.h, lurker, { coordinates: BENGALURU });
    const hidden = await discover(ctx.h, lurker, '/nearby');
    expect(hidden.status).toBe(409);
    expect(hidden.body.error.details[0].path).toBe('visibility');

    const staleViewer = people.stale!;
    const stale = await discover(ctx.h, staleViewer, '/nearby');
    expect(stale.status).toBe(409);
    expect(stale.body.error.details[0].path).toBe('location');
  });

  it('pages through results with a cursor, without duplicates or gaps', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `/nearby?radiusKm=50&limit=1${cursor ? `&cursor=${cursor}` : ''}`;
      const res = await discover(ctx.h, me, query);
      expect(res.status).toBe(200);
      seen.push(...res.ids);
      cursor = res.body.meta.nextCursor as string | null;
      pages += 1;
    } while (cursor && pages < 10);
    const full = await discover(ctx.h, me, '/nearby?radiusKm=50');
    expect(seen).toEqual(full.ids);
    expect(new Set(seen).size).toBe(seen.length);

    const tampered = await discover(ctx.h, me, '/nearby?cursor=not-a-cursor');
    expect(tampered.status).toBe(400);
  });

  it('returns an empty list when nobody is around', async () => {
    const remote = await personWith(ctx.h, { name: 'Remote' });
    await shareCoordinates(ctx.h, remote, { latitude: -45, longitude: 170 });
    const res = await discover(ctx.h, remote, '/nearby?radiusKm=100');
    expect(res.status).toBe(200);
    expect(res.items).toEqual([]);
    expect(res.body.meta.nextCursor).toBeNull();
  });
});

describe('campus, locality and city discovery', () => {
  const ctx = harness();
  let me: TestUser;
  let tree: Awaited<ReturnType<typeof placeTree>>;
  const p: Record<string, TestUser> = {};

  beforeAll(async () => {
    const h = ctx.h;
    me = await personWith(h, { name: 'Campus Viewer' });
    tree = await placeTree(h, me);
    await patchLocation(h, me, { campusId: tree.campusId, localityId: tree.localityId });

    p.classmate = await personWith(h, { name: 'Classmate' });
    await patchLocation(h, p.classmate, { campusId: tree.campusId });
    p.neighbour = await personWith(h, { name: 'Neighbour' });
    await patchLocation(h, p.neighbour, { localityId: tree.localityId });
    p.cityPerson = await personWith(h, { name: 'City Person' });
    await patchLocation(h, p.cityPerson, { cityId: tree.cityId });
    p.hidden = await personWith(h, { name: 'Hidden' });
    await patchLocation(h, p.hidden, { campusId: tree.campusId });
    await setPreferences(h, p.hidden, { locationVisibility: 'hidden' });
  });

  it('finds people on the same campus, with the campus label', async () => {
    const res = await discover(ctx.h, me, '/campus');
    expect(res.status).toBe(200);
    expect(res.body.meta.scope).toBe('campus');
    expect(res.ids).toEqual([p.classmate!.id]);
    expect(res.items[0]).toMatchObject({
      areaLabel: 'Galotias University',
      approxDistanceKm: null,
    });
    expect(res.items[0]?.reasons).toContain('same_campus');
  });

  it('finds people in the same locality and city', async () => {
    const locality = await discover(ctx.h, me, '?scope=locality');
    expect(new Set(locality.ids)).toEqual(new Set([p.neighbour!.id]));
    expect(locality.items[0]?.areaLabel).toBe('Koramangala, Bengaluru');

    const city = await discover(ctx.h, me, '?scope=city');
    expect(new Set(city.ids)).toEqual(
      new Set([p.classmate!.id, p.neighbour!.id, p.cityPerson!.id]),
    );
    // Closer areas rank higher: campus, then locality, then city.
    expect(city.ids).toEqual([p.classmate!.id, p.neighbour!.id, p.cityPerson!.id]);
  });

  it('keeps hidden-location people out of area scopes but shows them without a label everywhere', async () => {
    const city = await discover(ctx.h, me, '?scope=city');
    expect(city.ids).not.toContain(p.hidden!.id);
    const everywhere = await discover(ctx.h, me, '?scope=everywhere');
    const hidden = everywhere.items.find((i) => i.userId === p.hidden!.id);
    expect(hidden).toBeDefined();
    expect(hidden?.areaLabel).toBeNull();
    expect(hidden?.approxDistanceKm).toBeNull();
  });

  it('asks for the missing place instead of guessing', async () => {
    const newcomer = await personWith(ctx.h, { name: 'Newcomer' });
    for (const [path, field] of [
      ['/campus', 'campus'],
      ['?scope=locality', 'locality'],
      ['?scope=city', 'city'],
    ] as const) {
      const res = await discover(ctx.h, newcomer, path);
      expect(res.status).toBe(409);
      expect(res.body.error.details[0].path).toBe(field);
    }
  });

  it('recommendations fall back to the closest scope the viewer set up', async () => {
    const res = await discover(ctx.h, me, '/recommendations');
    expect(res.body.meta.scope).toBe('campus');
    const newcomer = await personWith(ctx.h, { name: 'Nowhere' });
    const everywhere = await discover(ctx.h, newcomer, '/recommendations');
    expect(everywhere.body.meta.scope).toBe('everywhere');
  });
});

describe('filters and ranking', () => {
  const ctx = harness();
  let me: TestUser;
  const p: Record<string, TestUser> = {};

  beforeAll(async () => {
    const h = ctx.h;
    me = await personWith(h, {
      name: 'Founder',
      headline: 'CSE · 3rd year · 6 h a week',
      skills: ['react'],
      interests: ['film', 'hostel life'],
    });
    await shareCoordinates(h, me, BENGALURU);
    // The founder leads a venture with an open call: they are recruiting.
    const ws = await createWorkspace(h, me, 'Booking App');
    const project = await createProject(h, me, ws);
    await createTask(h, me, project, { title: 'Design the booking screen' });

    p.designer = await personWith(h, {
      name: 'Designer',
      headline: 'Design · 2nd year · 6 h a week · Open to join',
      skills: ['ui design', 'figma'],
      interests: ['film'],
    });
    p.explorer = await personWith(h, {
      name: 'Explorer',
      headline: 'Law · 1st year · 1 h a week · Just exploring',
      skills: ['contracts'],
      interests: ['debate'],
    });
    p.builder = await personWith(h, {
      name: 'Builder',
      headline: 'CSE · 4th year · Looking for co-founder',
      skills: ['python'],
      interests: ['hostel life'],
    });
    p.sparse = await personWith(h, { name: 'Sparse' });
    const other = await createWorkspace(h, p.builder, 'Builder Co');
    expect(other).toBeTruthy();
    for (const [key, km] of [
      ['designer', 2],
      ['explorer', 1],
      ['builder', 4],
      ['sparse', 1],
    ] as const) {
      await shareCoordinates(h, p[key]!, at(BENGALURU, km));
    }
  });

  it('applies skill and interest filters with AND semantics', async () => {
    const figma = await discover(ctx.h, me, '/nearby?skills=figma');
    expect(figma.ids).toEqual([p.designer!.id]);
    const both = await discover(ctx.h, me, '/nearby?skills=figma&interests=film');
    expect(both.ids).toEqual([p.designer!.id]);
    const none = await discover(ctx.h, me, '/nearby?skills=figma&interests=debate');
    expect(none.ids).toEqual([]);
  });

  it('filters people looking for teammates and people building ventures', async () => {
    const teammates = await discover(ctx.h, me, '/nearby?intent=teammates');
    expect(new Set(teammates.ids)).toEqual(new Set([p.designer!.id, p.builder!.id]));
    const ventures = await discover(ctx.h, me, '/nearby?ventures=true');
    expect(ventures.ids).toEqual([p.builder!.id]);
  });

  it('ranks the designer first for a design need, and explains why', async () => {
    const res = await discover(ctx.h, me, '/nearby?needSkills=design&hours=6');
    expect(res.ids[0]).toBe(p.designer!.id);
    const top = res.items[0]!;
    expect(top.reasons).toEqual(
      expect.arrayContaining(['nearby', 'skill:ui design', 'interest:film', 'open_to_join']),
    );
    expect(top.intent).toBe('Open to join');
    expect(top.score).toBeGreaterThan(res.items[res.items.length - 1]!.score);
    for (const item of res.items) {
      expect(item.score).toBeGreaterThanOrEqual(0);
      expect(item.score).toBeLessThanOrEqual(1);
    }
  });

  it('ignores any score or user id the client tries to supply', async () => {
    const res = await ctx.h.json(
      `/api/v1/discover/nearby?score=1&userId=${p.explorer!.id}&viewerId=${p.explorer!.id}`,
      { cookie: me.cookie },
    );
    expect(res.status).toBe(200);
    const ids = (res.body.data as DiscoveredItem[]).map((i) => i.userId);
    expect(ids).not.toContain(me.id);
    expect(ids).toContain(p.explorer!.id);
  });

  it('shows the connection state on cards', async () => {
    await ctx.h.json('/api/v1/connections', {
      method: 'POST',
      cookie: me.cookie,
      body: { userId: p.sparse!.id },
    });
    const res = await discover(ctx.h, me, '/nearby');
    expect(res.items.find((i) => i.userId === p.sparse!.id)?.connection).toBe('outgoing');
    expect(res.items.find((i) => i.userId === p.designer!.id)?.connection).toBe('none');
  });

  it('a venture member counts as building a venture', async () => {
    const ws = await createWorkspace(ctx.h, p.designer!, 'Designer Studio');
    await addMember(ctx.h, p.designer!, ws, p.explorer!);
    const res = await discover(ctx.h, me, '/nearby?ventures=true');
    expect(new Set(res.ids)).toEqual(new Set([p.builder!.id, p.designer!.id, p.explorer!.id]));
  });
});

describe('blocking', () => {
  const ctx = harness();

  it('hides both people from each other in discovery, search, profiles and messages', async () => {
    const h = ctx.h;
    const a = await personWith(h, { name: 'Blocker' });
    const b = await personWith(h, { name: 'Blocked' });
    await shareCoordinates(h, a, BENGALURU);
    await shareCoordinates(h, b, at(BENGALURU, 1));
    expect((await discover(h, a, '/nearby')).ids).toContain(b.id);
    const conversation = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: b.cookie,
      body: { userId: a.id },
    });
    expect(conversation.status).toBe(201);

    const block = await h.json('/api/v1/blocks', {
      method: 'POST',
      cookie: a.cookie,
      body: { userId: b.id },
    });
    expect(block.status).toBe(201);
    const again = await h.json('/api/v1/blocks', {
      method: 'POST',
      cookie: a.cookie,
      body: { userId: b.id },
    });
    expect(again.status).toBe(200);

    expect((await discover(h, a, '/nearby')).ids).not.toContain(b.id);
    expect((await discover(h, b, '/nearby')).ids).not.toContain(a.id);
    const search = await h.json('/api/v1/people?q=Block', { cookie: b.cookie });
    expect(search.body.data.map((p: { userId: string }) => p.userId)).not.toContain(a.id);
    expect((await h.json(`/api/v1/people/${a.id}`, { cookie: b.cookie })).status).toBe(404);
    expect((await h.json(`/api/v1/people/${b.id}`, { cookie: a.cookie })).status).toBe(404);
    const dm = await h.json('/api/v1/conversations/direct', {
      method: 'POST',
      cookie: b.cookie,
      body: { userId: a.id },
    });
    expect(dm.status).toBe(403);
    const connect = await h.json('/api/v1/connections', {
      method: 'POST',
      cookie: b.cookie,
      body: { userId: a.id },
    });
    expect(connect.status).toBe(404);

    const list = await h.json('/api/v1/blocks', { cookie: a.cookie });
    expect(list.body.data).toEqual([expect.objectContaining({ userId: b.id, name: 'Blocked' })]);

    const unblock = await h.json(`/api/v1/blocks/${b.id}`, { method: 'DELETE', cookie: a.cookie });
    expect(unblock.status).toBe(200);
    expect((await discover(h, b, '/nearby')).ids).toContain(a.id);
    expect(
      (await h.json(`/api/v1/blocks/${b.id}`, { method: 'DELETE', cookie: a.cookie })).status,
    ).toBe(404);
  });

  it('rejects blocking yourself or unknown people', async () => {
    const a = await createPerson(ctx.h, 'Self');
    expect(
      (
        await ctx.h.json('/api/v1/blocks', {
          method: 'POST',
          cookie: a.cookie,
          body: { userId: a.id },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await ctx.h.json('/api/v1/blocks', {
          method: 'POST',
          cookie: a.cookie,
          body: { userId: 'nobody' },
        })
      ).status,
    ).toBe(404);
  });

  it('records reports once per person and updates them', async () => {
    const a = await createPerson(ctx.h, 'Reporter');
    const b = await createPerson(ctx.h, 'Reported');
    const first = await ctx.h.json('/api/v1/reports', {
      method: 'POST',
      cookie: a.cookie,
      body: { userId: b.id, reason: 'spam' },
    });
    expect(first.status).toBe(201);
    const second = await ctx.h.json('/api/v1/reports', {
      method: 'POST',
      cookie: a.cookie,
      body: { userId: b.id, reason: 'harassment', details: 'Repeated messages' },
    });
    expect(second.status).toBe(200);
    const invalid = await ctx.h.json('/api/v1/reports', {
      method: 'POST',
      cookie: a.cookie,
      body: { userId: b.id, reason: 'boring' },
    });
    expect(invalid.status).toBe(400);
  });
});

describe('rate limiting', () => {
  it('limits discovery searches per user with the DISCOVERY_RATE_LIMITER binding', async () => {
    const counts = new Map<string, number>();
    const h = await createTestHarness({
      TURSO_DATABASE_URL: 'libsql://unused-in-tests.turso.io',
      BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
      BETTER_AUTH_URL: 'http://localhost:8787',
      CORS_ORIGINS: 'http://localhost:5173',
      DISCOVERY_RATE_LIMITER: {
        limit: ({ key }) => {
          const n = (counts.get(key) ?? 0) + 1;
          counts.set(key, n);
          return Promise.resolve({ success: n <= 3 });
        },
      },
    });
    try {
      const me = await createPerson(h, 'Prober');
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        statuses.push((await h.request('/api/v1/discover', { cookie: me.cookie })).status);
      }
      expect(statuses).toEqual([200, 200, 200, 429, 429]);
      expect([...counts.keys()]).toEqual([`${me.id}:discover`]);
      // Other groups have their own budget.
      expect((await h.request('/api/v1/blocks', { cookie: me.cookie })).status).toBe(200);
    } finally {
      h.cleanup();
    }
  });
});
