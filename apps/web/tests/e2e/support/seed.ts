/**
 * Sample students for local demos and E2E runs. They are created through the public API
 * (sign-up, profile, skills), exactly as real users would be, in a throwaway database.
 */
type Fetch = (path: string, init: RequestInit) => Response | Promise<Response>;

export interface SampleStudent {
  name: string;
  email: string;
  headline: string;
  bio: string;
  college: string;
  skills: string[];
  interests: string[];
  /**
   * Sample location: km north of the sample campus when they share an approximate distance,
   * or null for someone who only shares their campus.
   */
  kmFromCampus: number | null;
}

/** Sample places for local demos only; a real database gets places from its people. */
export const SAMPLE_PLACES = {
  countryCode: 'IN',
  region: 'Karnataka',
  city: 'Bengaluru',
  locality: 'Koramangala',
  campus: 'Galotias University',
  center: { latitude: 12.9352, longitude: 77.6245 },
};

export const SAMPLE_PASSWORD = 'sample-password-123';

export const SAMPLE_STUDENTS: SampleStudent[] = [
  {
    name: 'Dev Patel',
    email: 'dev@sample.test',
    headline: 'Design · 2nd year · 3 h a week · Open to join',
    bio: 'Motion and brand.\n\nLooking for: a team with a real problem',
    college: 'Galotias University',
    skills: ['motion', 'brand design', 'figma'],
    interests: ['film'],
    kmFromCampus: 0.6,
  },
  {
    name: 'Meera Iyer',
    email: 'meera@sample.test',
    headline: 'Design · 3rd year · 6 h a week · Open to join',
    bio: 'I like making small tools that people in the hostel actually open.\n\nLooking for: co-founder',
    college: 'Galotias University',
    skills: ['figma', 'ux research'],
    interests: ['hostel life'],
    kmFromCampus: 1.2,
  },
  {
    name: 'Aarav Menon',
    email: 'aarav@sample.test',
    headline: 'Computer Science · 3rd year · 6 h a week · Open to join',
    bio: 'I build small tools for hostel life and want a designer for the next one.\n\nLooking for: designer',
    college: 'Galotias University',
    skills: ['react', 'node'],
    interests: ['tools'],
    kmFromCampus: 2.5,
  },
  {
    name: 'Ishaan Rao',
    email: 'ishaan@sample.test',
    headline: 'Computer Science · 3rd year · 4 h a week · Looking for co-founder',
    bio: 'I test things until they break, then file a very polite report.\n\nLooking for: founders who need a tester',
    college: 'Galotias University',
    skills: ['qa', 'python'],
    interests: ['testing'],
    kmFromCampus: 4,
  },
  {
    name: 'Farhan Ali',
    email: 'farhan@sample.test',
    headline: 'Computer Science · 2nd year · 2 h a week · Just exploring',
    bio: 'Video editing and a bit of TypeScript.',
    college: 'Galotias University',
    skills: ['video editing', 'typescript'],
    interests: ['film'],
    kmFromCampus: null,
  },
  {
    name: 'Sana Qureshi',
    email: 'sana@sample.test',
    headline: 'Management · 2nd year · 5 h a week · Open to join',
    bio: 'Operations and pitching.\n\nLooking for: a venture to run ops for',
    college: 'Galotias University',
    skills: ['operations', 'pitching', 'writing'],
    interests: ['startups'],
    kmFromCampus: 7,
  },
];

async function call(
  fetcher: Fetch,
  origin: string,
  path: string,
  method: string,
  body: unknown,
  cookie?: string,
) {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin };
  if (cookie) headers.cookie = cookie;
  const res = await fetcher(path, { method, headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} failed with ${res.status}: ${await res.text()}`);
  return res;
}

async function json(res: Response): Promise<{ data: { id: string } }> {
  return (await res.json()) as { data: { id: string } };
}

export async function seedSampleCampus(fetcher: Fetch, origin: string): Promise<number> {
  let places: { campusId: string; localityId: string } | null = null;
  for (const s of SAMPLE_STUDENTS) {
    const res = await call(fetcher, origin, '/api/auth/sign-up/email', 'POST', {
      name: s.name,
      email: s.email,
      password: SAMPLE_PASSWORD,
    });
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const username = s.name.toLowerCase().replace(/[^a-z]+/g, '_');
    await call(
      fetcher,
      origin,
      '/api/v1/profiles/me',
      'POST',
      { username, headline: s.headline, bio: s.bio, location: s.college, isPublic: true },
      cookie,
    );
    for (const name of s.skills)
      await call(fetcher, origin, '/api/v1/profiles/me/skills', 'POST', { name }, cookie);
    for (const name of s.interests)
      await call(fetcher, origin, '/api/v1/profiles/me/interests', 'POST', { name }, cookie);

    // Places are added through the API by the first student, as a real person would.
    if (!places) {
      const post = async (path: string, body: unknown) =>
        (await json(await call(fetcher, origin, path, 'POST', body, cookie))).data.id;
      const regionId = await post('/api/v1/places', {
        kind: 'region',
        countryCode: SAMPLE_PLACES.countryCode,
        name: SAMPLE_PLACES.region,
      });
      const cityId = await post('/api/v1/places', {
        kind: 'city',
        parentId: regionId,
        name: SAMPLE_PLACES.city,
      });
      const localityId = await post('/api/v1/places', {
        kind: 'locality',
        parentId: cityId,
        name: SAMPLE_PLACES.locality,
      });
      const campusId = await post('/api/v1/campuses', { cityId, name: SAMPLE_PLACES.campus });
      places = { campusId, localityId };
    }
    await call(fetcher, origin, '/api/v1/users/me/location', 'PATCH', places, cookie);
    if (s.kmFromCampus !== null) {
      await call(
        fetcher,
        origin,
        '/api/v1/users/me/discovery',
        'PATCH',
        { locationVisibility: 'distance' },
        cookie,
      );
      const { latitude, longitude } = SAMPLE_PLACES.center;
      await call(
        fetcher,
        origin,
        '/api/v1/users/me/location',
        'PATCH',
        { coordinates: { latitude: latitude + s.kmFromCampus / 111.195, longitude } },
        cookie,
      );
    }
  }
  return SAMPLE_STUDENTS.length;
}
