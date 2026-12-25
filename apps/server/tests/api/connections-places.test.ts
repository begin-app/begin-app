// The app harness must load first (see tests/api/discovery.test.ts).
import { createTestHarness, type TestHarness, type TestUser } from '../helpers/app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { patchLocation, placeTree, shareCoordinates, at } from '../helpers/discovery';
import { createPerson } from '../helpers/fixtures';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestHarness();
});
afterAll(() => {
  h.cleanup();
});

const connect = (from: TestUser, to: TestUser, note?: string) =>
  h.json('/api/v1/connections', {
    method: 'POST',
    cookie: from.cookie,
    body: note ? { userId: to.id, note } : { userId: to.id },
  });

const notificationsOf = async (user: TestUser) =>
  (await h.json('/api/v1/notifications', { cookie: user.cookie })).body.data as {
    type: string;
    title: string;
    data: Record<string, string>;
  }[];

describe('connections', () => {
  it('sends a request, notifies the other person, and connects on accept', async () => {
    const a = await createPerson(h, 'Asha');
    const b = await createPerson(h, 'Bilal');
    const sent = await connect(a, b, 'Saw your figma work, want to build something?');
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({
      status: 'pending',
      direction: 'outgoing',
      note: 'Saw your figma work, want to build something?',
      person: { userId: b.id, name: 'Bilal' },
    });
    const repeat = await connect(a, b);
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.id).toBe(sent.body.data.id);

    const inbox = await notificationsOf(b);
    expect(inbox[0]).toMatchObject({
      type: 'connection_request',
      title: 'Asha wants to connect',
      data: { connectionId: sent.body.data.id, userId: a.id },
    });

    const incoming = await h.json('/api/v1/connections?status=pending&direction=incoming', {
      cookie: b.cookie,
    });
    expect(incoming.body.data.map((c: { id: string }) => c.id)).toEqual([sent.body.data.id]);

    // Only the addressee can accept.
    const wrong = await h.json(`/api/v1/connections/${sent.body.data.id}/accept`, {
      method: 'POST',
      cookie: a.cookie,
    });
    expect(wrong.status).toBe(404);
    const accepted = await h.json(`/api/v1/connections/${sent.body.data.id}/accept`, {
      method: 'POST',
      cookie: b.cookie,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', direction: 'incoming' });
    expect((await notificationsOf(a))[0]).toMatchObject({ type: 'connection_accepted' });

    const mine = await h.json('/api/v1/connections', { cookie: a.cookie });
    expect(mine.body.data).toEqual([expect.objectContaining({ status: 'accepted' })]);
    expect((await connect(a, b)).status).toBe(409);
  });

  it('connects both people when each asks the other', async () => {
    const a = await createPerson(h, 'Mutual A');
    const b = await createPerson(h, 'Mutual B');
    await connect(a, b);
    const back = await connect(b, a);
    expect(back.status).toBe(200);
    expect(back.body.data.status).toBe('accepted');
  });

  it('never tells the sender that a request was declined', async () => {
    const a = await createPerson(h, 'Hopeful');
    const b = await createPerson(h, 'Busy');
    const sent = await connect(a, b);
    const declined = await h.json(`/api/v1/connections/${sent.body.data.id}/decline`, {
      method: 'POST',
      cookie: b.cookie,
    });
    expect(declined.status).toBe(200);
    expect(declined.body.data.status).toBe('declined');
    const outgoing = await h.json('/api/v1/connections?status=pending&direction=outgoing', {
      cookie: a.cookie,
    });
    expect(outgoing.body.data[0]).toMatchObject({ status: 'pending', respondedAt: null });
    expect((await connect(a, b)).body.data.status).toBe('pending');
    // The decliner can still change their mind by asking themselves.
    const reverse = await connect(b, a);
    expect(reverse.status).toBe(201);
    expect(reverse.body.data).toMatchObject({ status: 'pending', direction: 'outgoing' });
  });

  it('lets either person withdraw or remove, and pages with a cursor', async () => {
    const a = await createPerson(h, 'Collector');
    const others: TestUser[] = [];
    for (let i = 0; i < 3; i += 1) others.push(await createPerson(h, `Friend ${i}`));
    for (const o of others) await connect(a, o);
    const first = await h.json('/api/v1/connections?status=pending&limit=2', { cookie: a.cookie });
    expect(first.body.data).toHaveLength(2);
    const second = await h.json(
      `/api/v1/connections?status=pending&limit=2&cursor=${first.body.meta.nextCursor}`,
      { cookie: a.cookie },
    );
    expect(second.body.data).toHaveLength(1);
    expect(second.body.meta.nextCursor).toBeNull();

    const id = second.body.data[0].id as string;
    const stranger = await createPerson(h, 'Stranger');
    expect(
      (await h.json(`/api/v1/connections/${id}`, { method: 'DELETE', cookie: stranger.cookie }))
        .status,
    ).toBe(404);
    expect(
      (await h.json(`/api/v1/connections/${id}`, { method: 'DELETE', cookie: a.cookie })).status,
    ).toBe(200);
  });

  it('rejects yourself and people without a profile', async () => {
    const a = await createPerson(h, 'Solo');
    expect((await connect(a, a)).status).toBe(400);
    const noProfile = await h.signUp({ name: 'No Profile' });
    expect((await connect(a, noProfile)).status).toBe(404);
  });

  it('blocking removes an existing connection', async () => {
    const a = await createPerson(h, 'Ex A');
    const b = await createPerson(h, 'Ex B');
    const sent = await connect(a, b);
    await h.json(`/api/v1/connections/${sent.body.data.id}/accept`, {
      method: 'POST',
      cookie: b.cookie,
    });
    await h.json('/api/v1/blocks', { method: 'POST', cookie: b.cookie, body: { userId: a.id } });
    const list = await h.json('/api/v1/connections', { cookie: a.cookie });
    expect(list.body.data).toEqual([]);
  });
});

describe('places and campuses', () => {
  it('needs a parent to list cities and localities, and a country for regions', async () => {
    const me = await createPerson(h, 'Mapper');
    expect((await h.json('/api/v1/places?kind=region', { cookie: me.cookie })).status).toBe(400);
    expect((await h.json('/api/v1/places?kind=city', { cookie: me.cookie })).status).toBe(400);
  });

  it('adds places once, whatever the spacing or case', async () => {
    const me = await createPerson(h, 'Adder');
    const tree = await placeTree(h, me, {
      region: 'Tamil Nadu',
      city: 'Chennai',
      locality: 'Adyar',
      campus: 'Coastal Institute',
    });
    const again = await h.json('/api/v1/places', {
      method: 'POST',
      cookie: me.cookie,
      body: { kind: 'city', parentId: tree.regionId, name: '  chennai ' },
    });
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({
      id: tree.cityId,
      name: 'Chennai',
      parentName: 'Tamil Nadu',
    });

    const cities = await h.json(`/api/v1/places?kind=city&parentId=${tree.regionId}&q=chen`, {
      cookie: me.cookie,
    });
    expect(cities.body.data.map((p: { id: string }) => p.id)).toEqual([tree.cityId]);
    const localities = await h.json(`/api/v1/places?kind=locality&parentId=${tree.cityId}`, {
      cookie: me.cookie,
    });
    expect(localities.body.data).toEqual([
      expect.objectContaining({ id: tree.localityId, name: 'Adyar', parentName: 'Chennai' }),
    ]);
    const regions = await h.json('/api/v1/places?kind=region&countryCode=IN&q=tamil', {
      cookie: me.cookie,
    });
    expect(regions.body.data.map((p: { name: string }) => p.name)).toEqual(['Tamil Nadu']);
  });

  it('checks the place hierarchy and input', async () => {
    const me = await createPerson(h, 'Checker');
    const tree = await placeTree(h, me, {
      region: 'Kerala',
      city: 'Kochi',
      locality: 'Kakkanad',
      campus: 'Backwater College',
    });
    const wrongParent = await h.json('/api/v1/places', {
      method: 'POST',
      cookie: me.cookie,
      body: { kind: 'locality', parentId: tree.regionId, name: 'Somewhere' },
    });
    expect(wrongParent.status).toBe(400);
    const badName = await h.json('/api/v1/places', {
      method: 'POST',
      cookie: me.cookie,
      body: { kind: 'region', countryCode: 'IN', name: '<script>' },
    });
    expect(badName.status).toBe(400);
    const campusInLocality = await h.json('/api/v1/campuses', {
      method: 'POST',
      cookie: me.cookie,
      body: { cityId: tree.localityId, name: 'Wrong Level College' },
    });
    expect(campusInLocality.status).toBe(400);
  });

  it('searches campuses by name and city, and near you only with your own location', async () => {
    const me = await createPerson(h, 'Student');
    const tree = await placeTree(h, me, {
      region: 'Goa',
      city: 'Panaji',
      locality: 'Miramar',
      campus: 'Sea View University',
    });
    const byName = await h.json('/api/v1/campuses?q=sea view', { cookie: me.cookie });
    expect(byName.body.data).toEqual([
      expect.objectContaining({
        id: tree.campusId,
        cityName: 'Panaji',
        countryCode: 'IN',
        approxDistanceKm: null,
      }),
    ]);
    const byCity = await h.json(`/api/v1/campuses?cityId=${tree.cityId}`, { cookie: me.cookie });
    expect(byCity.body.data).toHaveLength(1);

    const near = await h.json('/api/v1/campuses?near=true', { cookie: me.cookie });
    expect(near.status).toBe(409);
    await patchLocation(h, me, { coordinates: { latitude: 15.4909, longitude: 73.8278 } });
    // Campuses only get coordinates from curated data, so a user-added one is not "near".
    const nearNow = await h.json('/api/v1/campuses?near=true', { cookie: me.cookie });
    expect(nearNow.status).toBe(200);
    expect(nearNow.body.data).toEqual([]);
  });
});

describe('connect from discovery', () => {
  it('shows incoming and connected states to the right person', async () => {
    const origin = { latitude: 22.5726, longitude: 88.3639 };
    const a = await createPerson(h, 'Kolkata A');
    const b = await createPerson(h, 'Kolkata B');
    await shareCoordinates(h, a, origin);
    await shareCoordinates(h, b, at(origin, 1));
    await connect(a, b);
    const seenByB = await h.json('/api/v1/discover/nearby', { cookie: b.cookie });
    expect(seenByB.body.data[0]).toMatchObject({ userId: a.id, connection: 'incoming' });
    const id = (
      await h.json('/api/v1/connections?status=pending&direction=incoming', { cookie: b.cookie })
    ).body.data[0].id as string;
    await h.json(`/api/v1/connections/${id}/accept`, { method: 'POST', cookie: b.cookie });
    const seenByA = await h.json('/api/v1/discover/nearby', { cookie: a.cookie });
    expect(seenByA.body.data[0]).toMatchObject({ userId: b.id, connection: 'connected' });
  });
});
