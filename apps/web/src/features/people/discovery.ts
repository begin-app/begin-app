import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type {
  DiscoveryScope,
  DiscoverySort,
  LocationVisibility,
  PlaceKind,
} from '@begin/validators';
import type { ApiClient } from '~/lib/api';
import { ApiError, unwrap, unwrapCursorPage, unwrapWithMeta } from '~/lib/api-error';
import { firstName } from '~/lib/character';
import { parseHeadline } from '~/lib/profile-format';
import { qk } from '~/lib/query-keys';
import type {
  BlockedPerson,
  Campus,
  Connection,
  DiscoveredPerson,
  DiscoveryPreferences,
  MyLocation,
  Place,
} from '~/types/api';
import type { Match } from './api';

// ---------------------------------------------------------------------------------------
// Own location and discovery settings
// ---------------------------------------------------------------------------------------

export function fetchMyLocation(api: ApiClient): Promise<MyLocation> {
  return unwrap(api.api.v1.users.me.location.$get());
}

export interface LocationPatch {
  coordinates?: { latitude: number; longitude: number } | null;
  countryCode?: string | null;
  regionId?: string | null;
  cityId?: string | null;
  localityId?: string | null;
  campusId?: string | null;
}

export function updateMyLocation(api: ApiClient, patch: LocationPatch): Promise<MyLocation> {
  // The server validates the country code against ISO 3166; the RPC type is the enum.
  const json = patch as Parameters<typeof api.api.v1.users.me.location.$patch>[0]['json'];
  return unwrap(api.api.v1.users.me.location.$patch({ json }));
}

export async function removeMyLocation(api: ApiClient): Promise<void> {
  await unwrap(api.api.v1.users.me.location.$delete());
}

export function fetchDiscoveryPreferences(api: ApiClient): Promise<DiscoveryPreferences> {
  return unwrap(api.api.v1.users.me.discovery.$get());
}

export function updateDiscoveryPreferences(
  api: ApiClient,
  patch: { discoverable?: boolean; locationVisibility?: LocationVisibility; radiusKm?: number },
): Promise<DiscoveryPreferences> {
  return unwrap(api.api.v1.users.me.discovery.$patch({ json: patch }));
}

export const discoveryQueries = {
  myLocation: (api: ApiClient) =>
    queryOptions({ queryKey: qk.myLocation, queryFn: () => fetchMyLocation(api) }),
  preferences: (api: ApiClient) =>
    queryOptions({
      queryKey: qk.discoveryPreferences,
      queryFn: () => fetchDiscoveryPreferences(api),
    }),
};

// ---------------------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------------------

export interface DiscoverParams {
  /** `auto` lets the server pick the closest scope the person has set up. */
  scope: DiscoveryScope | 'auto';
  radiusKm: number | null;
  skills: string[];
  interests: string[];
  needSkills: string[];
  hours: number | null;
  teammates: boolean;
  ventures: boolean;
  sort: DiscoverySort;
}

/** The query string sent to `GET /discover`; empty values are left out. */
export function discoverQuery(params: DiscoverParams, limit = 20): Record<string, string> {
  const query: Record<string, string> = { limit: String(limit), sort: params.sort };
  if (params.scope !== 'auto') query.scope = params.scope;
  if (params.radiusKm !== null) query.radiusKm = String(params.radiusKm);
  const csv = (list: string[]) =>
    [...new Set(list.map((s) => s.trim().toLowerCase()).filter(Boolean))].join(',');
  if (params.skills.length) query.skills = csv(params.skills);
  if (params.interests.length) query.interests = csv(params.interests);
  if (params.needSkills.length) query.needSkills = csv(params.needSkills);
  if (params.hours !== null) query.hours = String(params.hours);
  if (params.teammates) query.intent = 'teammates';
  if (params.ventures) query.ventures = 'true';
  return query;
}

export interface DiscoverPage {
  items: DiscoveredPerson[];
  nextCursor: string | null;
  scope: DiscoveryScope;
  radiusKm: number;
}

export async function fetchDiscoverPage(
  api: ApiClient,
  query: Record<string, string>,
  cursor: string | null,
): Promise<DiscoverPage> {
  const { data, meta } = await unwrapWithMeta(
    api.api.v1.discover.$get({ query: cursor ? { ...query, cursor } : query }),
  );
  return { items: data, ...meta };
}

export function discoverInfiniteQuery(api: ApiClient, query: Record<string, string>) {
  return infiniteQueryOptions({
    queryKey: qk.discover(query),
    queryFn: ({ pageParam }) => fetchDiscoverPage(api, query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // A 409 means "set something up first": retrying cannot fix it.
    retry: (count, error) => !(error instanceof ApiError && error.isConflict) && count < 2,
  });
}

/** What a 409 from discovery asks the person to set up. */
export type SetupNeeded = 'location' | 'visibility' | 'campus' | 'locality' | 'city';

export function setupNeeded(error: unknown): { need: SetupNeeded; message: string } | null {
  if (!(error instanceof ApiError) || !error.isConflict) return null;
  const path = error.details[0]?.path;
  const needs: SetupNeeded[] = ['location', 'visibility', 'campus', 'locality', 'city'];
  const need = needs.find((n) => n === path);
  return need ? { need, message: error.message } : null;
}

/** "Under 1 km away", "About 3 km away": the only distance anyone sees. */
export function distanceLabel(km: number | null): string | null {
  if (km === null) return null;
  return km === 0 ? 'Under 1 km away' : `About ${km} km away`;
}

/** One line built from the server's reasons, e.g. "Dev can help with figma and motion, same campus." */
export function reasonsLine(person: Pick<DiscoveredPerson, 'name' | 'reasons'>): string {
  const name = firstName(person.name);
  const skills: string[] = [];
  const interests: string[] = [];
  const other: string[] = [];
  for (const reason of person.reasons) {
    const [kind, value] = reason.split(':', 2);
    if (kind === 'skill' && value) skills.push(value);
    else if (kind === 'interest' && value) interests.push(value);
    else if (kind === 'same_campus') other.push('same campus');
    else if (kind === 'same_locality') other.push('same neighbourhood');
    else if (kind === 'same_city') other.push('same city');
    else if (kind === 'open_to_join') other.push(`${name} is open to join`);
    else if (kind === 'looking_for_cofounder') other.push(`${name} wants a co-founder`);
    else if (kind === 'building_venture') other.push(`${name} is building a venture`);
  }
  const parts = [
    ...(skills.length ? [`${name} can help with ${skills.join(' and ')}`] : []),
    ...(interests.length ? [`you're both into ${interests.join(' and ')}`] : []),
    ...other,
  ];
  if (parts.length === 0) return `${name} is on Begin near you.`;
  const text = parts.slice(0, 2).join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** The existing People cards and rows take a `Match`; discovery results map onto it. */
export function toMatch(person: DiscoveredPerson): Match {
  const skillReason = person.reasons.find((r) => r.startsWith('skill:'));
  return {
    person: {
      userId: person.userId,
      username: person.username,
      name: person.name,
      image: person.image,
      headline: person.headline,
      location: person.areaLabel,
      skills: person.skills,
      interests: person.interests,
      head: parseHeadline(person.headline),
    },
    score: person.score,
    reason: skillReason ? (skillReason.split(':', 2)[1] ?? null) : null,
  };
}

/** A short summary of where the person is set, for the People location bar. */
export function locationSummary(location: MyLocation | undefined): string | null {
  if (!location) return null;
  const area = location.campus?.name ?? location.locality?.name ?? location.city?.name ?? null;
  const city = location.city && area !== location.city.name ? location.city.name : null;
  const parts = [area, city].filter((p): p is string => Boolean(p));
  if (parts.length) return parts.join(', ');
  return location.coordinates ? 'Your current area' : null;
}

// ---------------------------------------------------------------------------------------
// Places and campuses
// ---------------------------------------------------------------------------------------

export function searchPlaces(
  api: ApiClient,
  params: { kind: PlaceKind; countryCode?: string; parentId?: string; q?: string },
): Promise<Place[]> {
  const query: Record<string, string> = { kind: params.kind, limit: '20' };
  if (params.countryCode) query.countryCode = params.countryCode;
  if (params.parentId) query.parentId = params.parentId;
  if (params.q?.trim()) query.q = params.q.trim();
  return unwrap(
    api.api.v1.places.$get({
      query: query as Parameters<typeof api.api.v1.places.$get>[0]['query'],
    }),
  );
}

export function createPlace(
  api: ApiClient,
  body:
    | { kind: 'region'; name: string; countryCode: string }
    | { kind: 'city' | 'locality'; name: string; parentId: string },
): Promise<Place> {
  const json = body as Parameters<typeof api.api.v1.places.$post>[0]['json'];
  return unwrap(api.api.v1.places.$post({ json }));
}

export function searchCampuses(
  api: ApiClient,
  params: { q?: string; cityId?: string; countryCode?: string; near?: boolean },
): Promise<Campus[]> {
  const query: Record<string, string> = { limit: '20' };
  if (params.q?.trim()) query.q = params.q.trim();
  if (params.cityId) query.cityId = params.cityId;
  if (params.countryCode) query.countryCode = params.countryCode;
  if (params.near) query.near = 'true';
  return unwrap(api.api.v1.campuses.$get({ query }));
}

export function createCampus(api: ApiClient, body: { name: string; cityId: string }) {
  return unwrap(api.api.v1.campuses.$post({ json: body }));
}

// ---------------------------------------------------------------------------------------
// Connections and safety
// ---------------------------------------------------------------------------------------

export function requestConnection(api: ApiClient, userId: string, note?: string) {
  const json = note?.trim() ? { userId, note: note.trim() } : { userId };
  return unwrap(api.api.v1.connections.$post({ json }));
}

export function fetchConnections(
  api: ApiClient,
  status: 'pending' | 'accepted',
  direction: 'incoming' | 'outgoing' | 'all',
): Promise<{ items: Connection[]; nextCursor: string | null }> {
  return unwrapCursorPage(
    api.api.v1.connections.$get({ query: { status, direction, limit: '50' } }),
  );
}

export function acceptConnection(api: ApiClient, connectionId: string) {
  return unwrap(api.api.v1.connections[':connectionId'].accept.$post({ param: { connectionId } }));
}

export function declineConnection(api: ApiClient, connectionId: string) {
  return unwrap(api.api.v1.connections[':connectionId'].decline.$post({ param: { connectionId } }));
}

export async function removeConnection(api: ApiClient, connectionId: string) {
  await unwrap(api.api.v1.connections[':connectionId'].$delete({ param: { connectionId } }));
}

export function fetchBlocks(api: ApiClient): Promise<BlockedPerson[]> {
  return unwrap(api.api.v1.blocks.$get());
}

export async function blockPerson(api: ApiClient, userId: string) {
  await unwrap(api.api.v1.blocks.$post({ json: { userId } }));
}

export async function unblockPerson(api: ApiClient, userId: string) {
  await unwrap(api.api.v1.blocks[':userId'].$delete({ param: { userId } }));
}

export const REPORT_REASON_LABELS = {
  spam: 'Spam',
  harassment: 'Harassment or bullying',
  fake_profile: 'Fake profile',
  inappropriate: 'Inappropriate content',
  safety: 'I feel unsafe',
  other: 'Something else',
} as const;

export async function reportPerson(
  api: ApiClient,
  userId: string,
  reason: keyof typeof REPORT_REASON_LABELS,
  details?: string,
) {
  const json = details?.trim() ? { userId, reason, details: details.trim() } : { userId, reason };
  await unwrap(api.api.v1.reports.$post({ json }));
}
