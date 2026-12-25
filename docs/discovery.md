# Hyperlocal people discovery

Discovery helps students find people near them: on the same campus, in the same
locality or city, or within a few kilometres. Results are ranked by proximity, shared
interests, complementary skills, ventures and availability. Location is optional. Begin works
without it, and nobody ever sees anyone else's exact position.

This document covers the architecture, schema, search and ranking algorithms, API, privacy
model, local development and scaling. Code lives in:

| Area                   | Where                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Schemas and constants  | `packages/validators/src/discovery.ts`, `countries.ts`, `headline.ts`                                                  |
| Tables                 | `packages/db/src/schema/discovery.ts`, migration `0002_discovery.sql`                                                  |
| Geometry               | `apps/server/src/modules/discovery/geo.ts`                                                                             |
| Ranking                | `apps/server/src/modules/discovery/ranking.ts`                                                                         |
| Search and location    | `apps/server/src/modules/discovery/discovery.{repository,service,routes,controller}.ts`                                |
| Places and campuses    | `apps/server/src/modules/places/`                                                                                      |
| Blocks and reports     | `apps/server/src/modules/safety/`                                                                                      |
| Connection requests    | `apps/server/src/modules/connections/`                                                                                 |
| People page and dialog | `apps/web/src/features/people/{People,LocationDialog,PlacePicker,SafetyActions}.tsx`, `discovery.ts`, `geolocation.ts` |
| Settings               | `apps/web/src/features/settings/DiscoverySettings.tsx`                                                                 |
| Requests               | `apps/web/src/features/requests/ConnectionRequests.tsx`                                                                |

## Architecture

Discovery adds no new framework, database or messaging system. It is four Hono modules in the
existing Worker, using the same Turso/Drizzle database, Better Auth session, Zod validation,
response envelope and error codes as every other module:

```
Browser ──(one GPS reading, with permission)──┐
        ──(or: country → state → city → …)────┤
                                              ▼
                PATCH /users/me/location   (rounded, rate limited, geohashed)
                                              │
GET /discover?scope=…  ──► discovery.service ─┤ viewer's own saved location (never client coords)
                             │                ▼
                             │   SQL: scope filter + geohash ranges + lat/lng box,
                             │        minus self, blocked, opted-out, stale  (≤ 500 rows)
                             ▼
                exact Haversine → radius filter → bucket distance → rank → cursor page
                             │
                             ▼
        { userId, name, areaLabel, approxDistanceKm, score, reasons, connection }
```

The People page already existed. It now gets its feed from `GET /discover`, so the server
ranks and the client never sends a score. It keeps its cards, "Today's five", the campus map and
the design system. "Say hello" now sends a connection request. Accepted connections open the
existing Messages page (same conversations, same WebSocket hub). Requests shows connection
requests next to venture invites.

## Schema

All tables are in `packages/db/src/schema/discovery.ts`. Profile data (name, headline, skills,
interests) is **not** duplicated. Discovery reads it from the existing `user`, `profile`,
`skill` and `interest` tables.

| Table                  | Purpose                                      | Key constraints and indexes                                                                                                                         |
| ---------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `place`                | Regions, cities, localities (user-added)     | `parent_id` → `place` CASCADE; unique `(kind, scope_key, normalized_name)` so "Bengaluru" and "bengaluru " are one row                              |
| `campus`               | Colleges and universities, within a city     | `city_id` → `place` CASCADE; unique `(city_id, normalized_name)`; index `(latitude, longitude)`                                                     |
| `user_location`        | One row per person who set a location        | unique `user_id` CASCADE; region/city/locality/campus → SET NULL; indexes `(latitude, longitude)`, `geohash`, `city_id`, `locality_id`, `campus_id` |
| `discovery_preference` | Discoverable, location visibility, radius    | unique `user_id` CASCADE; missing row = defaults (discoverable, `area`, 10 km)                                                                      |
| `user_block`           | Who blocked whom                             | unique `(blocker_id, blocked_id)`; index `blocked_id`; both CASCADE                                                                                 |
| `user_report`          | Reports for moderation                       | unique `(reporter_id, reported_id)`; reporter SET NULL so reports survive account deletion                                                          |
| `connection`           | Connection requests and accepted connections | unique `pair_key` (one row per pair, either direction); indexes `(addressee_id, status, created_at)`, `(requester_id, status, created_at)`          |

`user_location` stores latitude and longitude only when the person shared a GPS reading.
They are rounded to 4 decimals (about 11 m) before storage, alongside a precision-7 geohash
and `coordinates_updated_at`. `change_count` and `change_window_started_at` hold the anti-probing
counter (see Privacy). Removing a location clears the place and coordinate columns but keeps
the counter, so remove-and-re-add cannot reset it.

## Search algorithm

Every search is centred on the **viewer's own saved location**. Clients cannot pass
coordinates to `/discover`, so there is nothing to probe with.

1. **Scope.** `scope=auto` (no `scope` parameter) picks the closest thing the viewer has set
   up: `nearby` if they share fresh coordinates, then `campus`, `locality`, `city`, else
   `everywhere`. An explicit scope that the viewer has not set up returns `409 CONFLICT` with
   `details[0].path` = `location`, `visibility`, `campus`, `locality` or `city`. The People page
   turns that into a "set this up" prompt.
2. **Candidates in SQL** (`discovery.repository.ts → candidates`), never a full table scan:
   - campus / locality / city: an indexed equality on `campus_id`, `locality_id` or `city_id`.
   - nearby:
     - A bounding box around the viewer for the radius (`geo.ts → boundingBox`). It is split
       in two across the antimeridian and clamped at the poles.
     - The box is covered by at most 16 geohash cells of precision ≤ 6
       (`coveringGeohashes`). Each cell becomes an indexed range,
       `geohash >= 'tdr1w' AND geohash < 'tdr1w~'`.
     - It is also bounded by `latitude BETWEEN … AND longitude BETWEEN …` on the
       `(latitude, longitude)` index.
   - Always:
     - Excluded: the viewer, anyone blocked in either direction, anyone with
       `discoverable = false`, and anyone without a public profile.
     - For nearby, also excluded: anyone whose visibility isn't `distance` and anyone whose
       coordinates are stale.
   - Optional filters run in SQL too: `skills` and `interests` (all must match), `intent=teammates`
     (open to join or looking for a co-founder), and `ventures=true` (building a venture).
   - At most 500 rows (`CANDIDATE_LIMIT`).
3. **Exact distance.**
   - Haversine (`geo.ts → haversineKm`, Earth radius 6371.0088 km) is computed for the
     candidates only. For nearby, rows outside the radius are dropped (the box's corners).
   - The distance is then **bucketed** (`approximateDistanceKm`):
     - 0 means under 1 km.
     - Whole km below 10 km.
     - Steps of 5 km below 50 km.
     - Steps of 10 km beyond that.
   - Ranking and distance sorting use the bucket, never the exact value. Otherwise someone
     could recover a finer distance from the result order.
4. **Rank** (below), then **paginate** with an opaque cursor over a stable order key:
   - Relevance sort: score, then user id.
   - Distance sort: `-bucket·10⁷ + score·10⁶`, then user id.
   - `limit` is 1–50, default 20. `meta` returns `{ nextCursor, scope, radiusKm }`.

## Ranking

`ranking.ts` keeps each signal as its own function. The weights are a single exported
object that `validateWeights` checks (non-negative, summing to 1):

| Signal       | Weight | Score (0–1)                                                                                                                                     |
| ------------ | -----: | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Proximity    |   0.35 | Same campus 1, same locality 0.8, same city 0.5. With distances shared: `1 − d / radius`. The higher one wins.                                  |
| Interests    |   0.25 | Cosine similarity of the two interest sets                                                                                                      |
| Skills       |   0.20 | Match against the skills the viewer asked for (`needSkills`, word-start). Without that: how many new skills the candidate brings, `min(1, n/3)` |
| Ventures     |   0.15 | A viewer recruiting for open calls ↔ a candidate open to join. A viewer seeking ↔ a candidate building a venture.                               |
| Availability |   0.05 | Intent (open to join, looking for a co-founder) × how well weekly hours fit                                                                     |

Missing information is handled explicitly:

- If the **viewer** has no data for a signal (no interests, say), that signal returns `null`
  and is left out. The remaining weights are re-normalised.
- If the **candidate** has no data, they get `UNKNOWN_SCORE` (0.2): below a real match, but not
  zero, so incomplete profiles are not buried.
- There is no online or last-seen signal, so people who are online are not favoured.
- Each person appears at most once.

The response carries `reasons` such as `skill:figma`, `interest:film`, `same_campus` and
`open_to_join`. The client turns them into one sentence ("Dev can help with figma, same
campus."). Scores are computed only on the server; the client never sends one.

## API

All routes are under `/api/v1`. They need a session (401 otherwise), validate input with Zod
(400 with field details), return the standard `{ data, meta? }` envelope, and are rate limited
per user (`DISCOVERY_RATE_LIMITER`: 60 requests per 60 s for each route group).

| Method | Path                        | Purpose                                                                                                                  |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/users/me/location`        | Own location: places, coordinates (owner only), `stale`, `changesRemainingToday`                                         |
| PATCH  | `/users/me/location`        | Set coordinates and/or country, region, city, locality, campus (parents derived, consistency checked)                    |
| DELETE | `/users/me/location`        | Remove the location (places and coordinates)                                                                             |
| GET    | `/users/me/discovery`       | Discovery preferences                                                                                                    |
| PATCH  | `/users/me/discovery`       | `discoverable`, `locationVisibility` (`distance`/`area`/`hidden`), `radiusKm`                                            |
| GET    | `/discover`                 | Feed: `scope`, `radiusKm`, `skills`, `interests`, `needSkills`, `hours`, `intent`, `ventures`, `sort`, `cursor`, `limit` |
| GET    | `/discover/nearby`          | Same as `scope=nearby`                                                                                                   |
| GET    | `/discover/campus`          | Same as `scope=campus`                                                                                                   |
| GET    | `/discover/recommendations` | Same as `scope=auto`                                                                                                     |
| GET    | `/places`                   | Search regions, cities, localities (`kind`, `countryCode` or `parentId`, `q`)                                            |
| POST   | `/places`                   | Add a place. Idempotent: 200 with the existing row, 201 when new                                                         |
| GET    | `/campuses`                 | Search campuses (`cityId`, `countryCode`, `q`, `near=true`)                                                              |
| POST   | `/campuses`                 | Add a campus in a city (idempotent like places)                                                                          |
| GET    | `/connections`              | `status=pending                                                                                                          | accepted`, `direction=incoming | outgoing`, cursor-paginated |
| POST   | `/connections`              | Request a connection with an optional note (notifies the other person)                                                   |
| POST   | `/connections/{id}/accept`  | Accept (addressee only)                                                                                                  |
| POST   | `/connections/{id}/decline` | Decline (addressee only; still reads as pending to the requester)                                                        |
| DELETE | `/connections/{id}`         | Withdraw a request, or remove a connection                                                                               |
| GET    | `/blocks`                   | People the caller blocked                                                                                                |
| POST   | `/blocks`                   | Block someone (also removes any connection between them)                                                                 |
| DELETE | `/blocks/{userId}`          | Unblock                                                                                                                  |
| POST   | `/reports`                  | Report someone (`reason`, optional `details`)                                                                            |

Public profiles stay at `GET /people/{userId}` and `GET /profiles/{username}`. Both now return
404 between people who blocked each other, so a block also hides that the account exists.

## Privacy model

- **Consent.**
  - The browser asks for GPS only when the person presses "Use my location". It is read once
    (coarse accuracy, 15 s timeout, a cached reading up to 5 minutes old is fine), with no
    `watchPosition`, no background tracking and no periodic refresh.
  - Denied, unavailable, timeout and unsupported each get their own message and can be
    retried. The manual list is always offered.
- **Exact coordinates never leave the server**, except to their owner (`GET /users/me/location`).
  Others get `areaLabel` (campus, locality or city name) and a bucketed `approxDistanceKm`,
  and only if that person chose `distance` visibility.
- **Visibility.**
  - `distance`: findable by Nearby, and others see a rough distance.
  - `area` (default): findable by campus, locality or city only.
  - `hidden`: left out of Nearby and the campus, locality and city lists. The person still
    appears in "Everywhere", with no area label.
  - **Reciprocity:** to use Nearby you must share your own distance.
- **Opting out.** With `discoverable = false` a person appears in no discovery result at all
  (tested). Removing the location deletes places and coordinates.
- **Blocking** works in both directions across discovery, `/people`, profiles, connection
  requests and direct messages ("You can't message this person").
- **Anti-probing and enumeration.**
  - Searches use the viewer's saved location only.
  - Coordinates can change at most 10 times in 24 hours. The counter survives deletes.
  - Distances are bucketed, and both ranking and sorting use the bucket.
  - Per-user rate limits apply.
  - Results are capped and paginated.
  - Together these stop someone from walking a fake position around to triangulate a person.
- **Stale locations.** Coordinates older than 30 days are not used for Nearby, for the viewer
  or for candidates. Both the dialog and Settings ask the person to refresh them.
- **Reports** are stored for moderation. Reporting doesn't block automatically; the UI offers
  blocking alongside.

## Local development

```bash
pnpm --filter @begin/web api:local -- --seed   # local API on :8787, isolated libSQL file
pnpm dev:web                                    # web on :5173
```

The seed (`apps/web/tests/e2e/support/seed.ts`) adds six sample students through the
public API. It also adds the places Karnataka → Bengaluru → Koramangala and the campus
"Galotias University", puts every student there, and gives five of them coordinates a few km
apart with `distance` visibility. Log in as `aarav@sample.test` / `sample-password-123`, then
open People → Nearby, Campus or Locality. The seed only ever runs against the local file
database; production code contains no sample users or hard-coded places.

To try GPS in Chrome: DevTools → More tools → Sensors → Location. Places are user-added, so a
fresh database starts empty: type a name and choose "Add “…”".

## Tests

| Suite                                                   | What it covers                                                                                                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/tests/unit/discovery-geo.test.ts`          | Haversine, bounding box (antimeridian, poles), geohash encode and cover, rounding, distance buckets                                                                      |
| `apps/server/tests/unit/discovery-ranking.test.ts`      | Each signal, missing data, weights, normalisation, de-duplication                                                                                                        |
| `apps/server/tests/api/discovery.test.ts`               | Auth, own location, manual places, rate limit, radius, campus/locality/city, ranking, pagination, opted-out, blocked, privacy, stale, missing coordinates, empty results |
| `apps/server/tests/api/connections-places.test.ts`      | Places and campuses, connections lifecycle, blocks in profiles and messages                                                                                              |
| `apps/web/tests/unit/discovery-model.test.ts`           | Query building, labels, reasons, 409 handling, geolocation permission states                                                                                             |
| `apps/web/tests/integration/discovery-screens.test.tsx` | People, location dialog (manual and GPS), connections, Settings, against the real API                                                                                    |
| `apps/web/tests/e2e/discovery.spec.ts`                  | Two browsers: GPS permission, Nearby, request, accept, message                                                                                                           |

All of them use isolated, freshly migrated libSQL databases.

## Scaling

- **Today.**
  - Each search is a few indexed lookups: one equality, or ≤ 16 geohash ranges plus a
    lat/lng box. It then does at most 500 Haversine computations and in-memory ranking.
    That's milliseconds on Turso.
  - The candidate cap bounds the work even in a dense area. Past the cap, the SQL order is
    still deterministic (indexed), and narrowing the radius or adding filters surfaces the
    rest.
- **Denser cities.**
  - Lower the default radius, or pick the covering geohash precision from the population
    density.
  - Pre-rank candidates in SQL with a cheap proximity proxy before the cap.
- **Much larger scale.**
  - Move nearby search to a spatial index: SQLite R*Tree on Turso, or an H3 cell column with
    k-ring queries.
  - Shard `user_location` by a geohash prefix.
  - Cache per-cell candidate lists in KV for a few minutes (they contain no exact
    coordinates).
- **Rate limits** are Workers Rate Limiting bindings, so they're per location. A durable
  global counter would need a Durable Object.

## Not done yet

- Campus coordinates are curated, never set through the API, so `GET /campuses?near=true`
  stays empty until coordinates are added by hand.
- User-added places and campuses are not moderated yet (no merge or rename tools).
- Reports are stored, but there is no moderation queue UI.
- The device-only "Allow intro requests" toggle in Settings and on My page predates
  connection requests and does nothing on the server.
- Today and the person panel still use the older client-side `rankPeople` for display text.
  Discovery results themselves are ranked only on the server.
