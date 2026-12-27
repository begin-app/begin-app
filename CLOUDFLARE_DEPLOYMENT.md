# Deploying Begin to Cloudflare Workers

Begin runs as two Cloudflare Workers behind one domain, **https://getbegin.me**, with the
existing Turso database (Mumbai, `aws-ap-south-1`).

```
                      https://getbegin.me  (Cloudflare zone)
                                 │
          ┌──────── route: getbegin.me/api/* ────────┐   route: getbegin.me/*
          ▼                                          │          ▼
 begin-server-production (apps/server)               │   begin-web-production (apps/web)
 Hono 5 · Better Auth · Drizzle                      │   React Router 8 SSR · static assets
 REALTIME_HUB Durable Object (WebSockets)  ◀── service binding "API" ── SSR loaders/actions
 AUTH_ / DISCOVERY_RATE_LIMITER                      │
          │                                          │
          ▼                                          │
 Turso (libSQL over HTTPS, Mumbai)  ◀────────────────┘ (the web Worker never talks to Turso)
```

- The browser only ever talks to `https://getbegin.me`. REST calls, Better Auth
  (`/api/auth/*`) and the realtime WebSocket (`wss://getbegin.me/api/v1/realtime`) go
  straight to the API Worker through the more specific route, so session cookies are
  first-party and rate limits see the visitor's IP.
- Server-side rendering reaches the API over the `API` **service binding**, which is an
  internal call, not a trip over the public internet. Each call carries the visitor's
  `cf-connecting-ip`, so the API's rate limits apply per visitor.
- The web Worker holds **no secrets**. Every credential lives in the API Worker.

## Workers and environments

| Environment | API Worker                | Web Worker             | Address                                                  | Config                                          |
| ----------- | ------------------------- | ---------------------- | -------------------------------------------------------- | ----------------------------------------------- |
| Local       | `begin-server` (dev only) | `begin-web` (dev only) | http://localhost:5173 (web), http://localhost:8787 (API) | top level of each `wrangler.jsonc`, root `.env` |
| Preview     | `begin-server-preview`    | `begin-web-preview`    | `https://begin-web-preview.<subdomain>.workers.dev`      | `env.preview`                                   |
| Production  | `begin-server-production` | `begin-web-production` | https://getbegin.me                                      | `env.production`                                |

Configuration files: [`apps/server/wrangler.jsonc`](apps/server/wrangler.jsonc) and
[`apps/web/wrangler.jsonc`](apps/web/wrangler.jsonc). Never deploy the top level of either
file (`wrangler deploy` with no `--env`). Its values point at localhost.

**Placement.** Both production Workers set `"placement": { "mode": "targeted", "region":
"aws:ap-south-1" }`, so they run in Mumbai beside the Turso database instead of wherever a
visitor's request lands (traffic from India is often routed to Europe). Each request makes
several database round trips over a new connection: from Europe each one took ~130 ms, and
`/api/v1/health` alone spent ~0.5 s on the server. If the database ever moves, change the region
in both files with it. Static assets are still served from the edge nearest the visitor.

## 1. Cloudflare account

1. Create or choose a Cloudflare account and note its **Account ID** (dashboard sidebar).
2. Log in from this machine: `cd apps/server && npx wrangler login`. For CI, create an API
   token from the "Edit Cloudflare Workers" template, scoped to this account and the
   `getbegin.me` zone.
3. **Plan.** The SQLite-backed Durable Object (`new_sqlite_classes`) is available on the Free
   plan. Current bundle sizes, gzipped, from `wrangler deploy --dry-run`: API ≈ 580 KiB, web
   ≈ 500 KiB. Check them against your plan's Worker size and CPU limits.

## 2. Domain and DNS

1. In the dashboard, choose **Add a domain**, enter `getbegin.me`, and change the nameservers
   at your registrar to the two Cloudflare gives you. Wait until the zone is **Active**.
2. The Workers answer through **routes**, which only run on proxied DNS records. Neither Worker
   needs an origin server, so create placeholder records with the proxy on (orange cloud):

   | Type | Name  | Content | Proxy   |
   | ---- | ----- | ------- | ------- |
   | AAAA | `@`   | `100::` | Proxied |
   | AAAA | `www` | `100::` | Proxied |

3. **Redirect `www` to the apex.** Cookies and OAuth callbacks use one host. Go to **Rules →
   Redirect Rules → Create**: when hostname equals `www.getbegin.me`, use a dynamic redirect to
   `concat("https://getbegin.me", http.request.uri.path)`, status 301, with query string
   preserved.
4. **SSL/TLS → Edge Certificates:** turn on **Always Use HTTPS**.

The routes themselves (`getbegin.me/api/*` → API, `getbegin.me/*` → web) are written in the
`wrangler.jsonc` files and attached by `wrangler deploy`. Don't add them by hand in the
dashboard.

## 3. Turso database

Production uses the existing database (`begin`, Mumbai). No new database is created.

**Current state** (checked read-only on 2026-12-27 with `pnpm db:check` and the Drizzle
journal):

| Migration        | Tables it adds                                                                                        | State in `begin` |
| ---------------- | ----------------------------------------------------------------------------------------------------- | ---------------- |
| `0000_init`      | 22                                                                                                    | applied          |
| `0001_messaging` | `conversation`, `conversation_member`, `message`                                                      | applied          |
| `0002_discovery` | `campus`, `connection`, `discovery_preference`, `place`, `user_block`, `user_location`, `user_report` | applied          |

All 32 tables exist, so the first deployment needs no migration.

**Safe procedure for future migrations:**

```bash
# 0. Optional but recommended: keep a copy to fall back on (Turso CLI).
turso db create begin-premigrate --from-db begin

# 1. Point the root .env at the production database (TURSO_DATABASE_URL, TURSO_AUTH_TOKEN).
# 2. See what is missing (read-only, apart from a rolled-back test write once all tables exist):
pnpm db:check
# 3. Apply only the migrations not yet recorded in __drizzle_migrations:
pnpm db:migrate
# 4. Confirm: "✓ All 32 tables exist" and "✓ Writes, foreign keys and transactions work"
pnpm db:check
```

Never run `drizzle-kit push` or `drop` against production. Once production data matters,
develop against a local `turso dev --db-file local.db` server (`TURSO_DATABASE_URL=http://127.0.0.1:8080`)
rather than `begin`.

Create a token for the Worker: `turso db tokens create begin` (it goes into the
`TURSO_AUTH_TOKEN` secret below). The Worker uses `@libsql/client/web` (HTTPS), which runs in
Workers. The Node client is only used by tests.

## 4. Secrets

Set each value once per environment. Run these from `apps/server`; Wrangler prompts for the
value, so it never appears in your shell history or in the repository. If the Worker doesn't
exist yet, Wrangler offers to create it.

```bash
cd apps/server
npx wrangler secret put TURSO_DATABASE_URL   --env production   # libsql://begin-<org>.aws-ap-south-1.turso.io
npx wrangler secret put TURSO_AUTH_TOKEN     --env production
npx wrangler secret put BETTER_AUTH_SECRET   --env production   # openssl rand -base64 32 (new value, not the dev one)
npx wrangler secret put GOOGLE_CLIENT_ID     --env production
npx wrangler secret put GOOGLE_CLIENT_SECRET --env production
npx wrangler secret put GITHUB_CLIENT_ID     --env production   # optional: GitHub sign-in
npx wrangler secret put GITHUB_CLIENT_SECRET --env production
```

To copy the values from the root `.env` instead, without displaying them, send only these seven
names and skip empty ones. Never pass the whole `.env` to `secret bulk`: it also holds the
localhost `BETTER_AUTH_URL` and `CORS_ORIGINS`, which must not reach production.

```bash
grep -E '^(TURSO_DATABASE_URL|TURSO_AUTH_TOKEN|BETTER_AUTH_SECRET|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|GITHUB_CLIENT_ID|GITHUB_CLIENT_SECRET)=' ../../.env \
  | grep -vE "^[A-Z_]+=(\"\"|'')?$" \
  | npx wrangler secret bulk --env production
npx wrangler secret list --env production   # names only
```

| Worker                    | Plain values (in `wrangler.jsonc`)                                                             | Secrets                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `begin-server-production` | `BETTER_AUTH_URL=https://getbegin.me`, `CORS_ORIGINS=https://getbegin.me`                      | `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `BETTER_AUTH_SECRET`, `GOOGLE_*`, `GITHUB_*`    |
| `begin-web-production`    | `API_URL=https://getbegin.me`, `REALTIME_URL=wss://getbegin.me/api/v1/realtime`, `API` binding | none                                                                                      |
| `begin-server-preview`    | none                                                                                           | the production list, plus `BETTER_AUTH_URL` and `CORS_ORIGINS` (= the web preview origin) |
| `begin-web-preview`       | `API` binding                                                                                  | `API_URL` (= its own workers.dev origin)                                                  |

Rules: never commit `.env` or `.dev.vars`, never paste secrets into `wrangler.jsonc`, and use
different secrets in each environment. If a secret was ever shared in chat or a ticket, rotate
it: create a new Turso token, a new Google client secret and a new `BETTER_AUTH_SECRET`.
Rotating `BETTER_AUTH_SECRET` signs everyone out.

## 5. Better Auth and OAuth providers

Better Auth runs inside the API Worker. In production, `BETTER_AUTH_URL=https://getbegin.me`
switches on `Secure` cookies (`HttpOnly`, `SameSite=Lax`), and `CORS_ORIGINS` is the only
trusted origin for sign-in, CORS and the WebSocket `Origin` check.

**Google** ([Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials), OAuth client "Web application"):

- Authorized JavaScript origins: `https://getbegin.me`
- Authorized redirect URIs: `https://getbegin.me/api/auth/callback/google`

**GitHub** (Settings → Developer settings → OAuth Apps → New OAuth App):

- Homepage URL: `https://getbegin.me`
- Authorization callback URL: `https://getbegin.me/api/auth/callback/github`

A provider is enabled only when both its client ID and secret are set on the API Worker.
Otherwise its button says the option is not set up.

## 6. Local development and testing

```bash
pnpm install
cp .env.example .env      # fill in a database (local `turso dev` recommended) and a secret
pnpm db:migrate && pnpm db:check
pnpm dev                  # API: wrangler dev on :8787 · web: Vite + workerd on :5173
```

Both halves run in workerd, the Workers runtime. The web app's SSR runs inside
`@cloudflare/vite-plugin`, not Node.

| Command                                                                  | What it runs                                                       |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `pnpm dev`                                                               | API and web together                                               |
| `pnpm dev:api` / `pnpm dev:web`                                          | one side only                                                      |
| `pnpm dev:api:local`                                                     | the API on Node with a seeded throwaway database (no Turso needed) |
| `pnpm --filter @begin/web build` then `pnpm --filter @begin/web preview` | the built web Worker in workerd                                    |
| `pnpm check`                                                             | format, lint, typecheck, unit and integration tests, both builds   |
| `pnpm test:e2e`                                                          | Playwright against the built web Worker in workerd                 |
| `pnpm build:prod`                                                        | production builds of both Workers (no upload)                      |

## 7. Preview deployment (workers.dev)

Preview Workers run on `*.workers.dev`, which has no routes. So the web Worker itself hands
`/api/*`, including WebSockets, to `begin-server-preview` over its `API` binding, and the site
still uses a single origin.

```bash
# Once: secrets for both preview Workers (see the table in section 4).
cd apps/server && npx wrangler secret put BETTER_AUTH_URL --env preview   # https://begin-web-preview.<subdomain>.workers.dev
#              ... CORS_ORIGINS (same value), TURSO_*, BETTER_AUTH_SECRET, OAuth (optional)
cd ../web && npx wrangler secret put API_URL --name begin-web-preview       # same web preview origin

# Deploy (API first: the web Worker binds to it).
pnpm deploy:preview
```

Use a separate Turso database or branch for preview data
(`turso db create begin-preview --from-db begin`).

## 8. Production deployment

**First deployment only: create the API Worker off the live domain.** In
`apps/server/wrangler.jsonc`, `env.production` temporarily has `"workers_dev": true` and no
`routes`. Keep that edit uncommitted, because CI deploys whatever is on `main`.

```bash
pnpm deploy:api                                    # creates begin-server-production on workers.dev
#   /api/* answers 500 until the secrets exist; nothing on getbegin.me is affected
#   set the secrets (section 4); each change goes live without another deploy
curl https://begin-server-production.<subdomain>.workers.dev/api/v1/health   # "database":"ok"
git restore apps/server/wrangler.jsonc             # brings back the route, workers.dev off
```

Sign-in can't be tested in a browser at the workers.dev address, because `BETTER_AUTH_URL` and
`CORS_ORIGINS` are already `https://getbegin.me`. Then continue with the normal order:

1. DNS zone active and the records from section 2 in place.
2. Database migrated (section 3).
3. API secrets set (section 4).
4. **API Worker** (`getbegin.me/api/*`, Durable Object, rate limiters):
   ```bash
   pnpm deploy:api        # = cd apps/server && wrangler deploy --env production
   ```
5. **Web Worker** (`getbegin.me/*`, which binds to the API Worker, so deploy it second):
   ```bash
   pnpm deploy:web        # = CLOUDFLARE_ENV=production react-router build && wrangler deploy
   ```
6. Verify:
   ```bash
   curl https://getbegin.me/api/v1/health      # {"success":true,"data":{"status":"ok","database":"ok",…}}
   ```
   Then in a browser: sign up, sign in with Google, open People and Messages, and chat between
   two browsers to check that messages, typing and presence work live.

Either Worker can be redeployed on its own afterwards. The web Worker's production settings are
baked into its build (`CLOUDFLARE_ENV=production`), so always deploy it with `pnpm deploy:web`,
never with a plain `wrangler deploy` of a local build.

**CI.** `.github/workflows/ci.yml` runs the same steps (migrate → API → web) on pushes to `main`
after every check passes, once the repository variable `DEPLOY_ENABLED=true` and the secrets
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`
(production database) are set in the `production` environment.

**Durable Objects.** Both deployed environments inherit the one migration (`v1-realtime-hub`,
which creates `RealtimeHubObject`). Never rename or delete the class, and never edit or remove an
existing migration entry. Add a new tagged entry for any future change. The hub keeps no stored
state. Deploys close open sockets (1001/1006), and clients reconnect and refetch automatically.

## 9. Rollback

```bash
# List versions and roll a Worker back (each Worker independently):
npx wrangler deployments list --name begin-web-production
npx wrangler rollback --name begin-web-production            # previous version, or pass a version id
npx wrangler deployments list --name begin-server-production
npx wrangler rollback --name begin-server-production
```

- Roll the web Worker back first if the problem is in pages. Roll the API back if it's in
  `/api`. The two are independent unless an API contract changed.
- **Database:** migrations only add tables, so older Worker versions keep working with a newer
  schema. Don't drop tables to "roll back". If data needs restoring, use the copy from section 3
  or Turso's point-in-time restore.
- Rolling back doesn't change secrets. If you rotated one, set it again.

## 10. Troubleshooting

| Symptom                                                                                                                                      | Likely cause and fix                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every `/api` call returns 500; `npx wrangler tail --env production` (in `apps/server`) shows `[config] Invalid environment configuration: …` | A secret is missing or invalid on `begin-server-production`. The message names it. Check with `npx wrangler secret list --env production`.                                |
| `/api/...` returns the site's HTML "not found" page                                                                                          | The API route isn't attached. Deploy with `pnpm deploy:api` and check **Workers → begin-server-production → Domains & Routes** for `getbegin.me/api/*`.                   |
| Web deploy warns or fails about the `API` binding / `begin-server-production`                                                                | The API Worker doesn't exist yet. Deploy it first.                                                                                                                        |
| "This sign-in option is not set up on this server yet"                                                                                       | `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (or GitHub's) aren't set on the **API** Worker for this environment.                                                            |
| Google `redirect_uri_mismatch`                                                                                                               | Register exactly `https://getbegin.me/api/auth/callback/google`.                                                                                                          |
| Sign-in fails with "Invalid origin" (403)                                                                                                    | The page was opened on a host that isn't in `CORS_ORIGINS`, usually `www`. Add the redirect rule from section 2.                                                          |
| Signed in, but Messages never connect (WebSocket 401)                                                                                        | The cookie isn't sent: `REALTIME_URL` must be `wss://getbegin.me/api/v1/realtime` (the same host as the page).                                                            |
| WebSocket closes with 4408                                                                                                                   | No heartbeat for 62.5 s (a frozen tab or a proxy timeout). Clients reconnect on their own.                                                                                |
| `no such table: conversation` / `campus` …                                                                                                   | Migrations 0001/0002 haven't been applied. See section 3.                                                                                                                 |
| Every API call is slow, even `/api/v1/health`                                                                                                | The Workers run far from the database. Check `placement` in both `env.production` blocks (see Workers and environments) and that the region matches the Turso database's. |
| Everyone gets 429 at once                                                                                                                    | Rate limits are keyed on `cf-connecting-ip`. Make sure `/api/*` is routed to the API Worker rather than relayed elsewhere.                                                |
| `renderToPipeableStream is not a function`                                                                                                   | The Node server entry was used. `apps/web/src/app/entry.server.tsx` (Web Streams) must stay.                                                                              |
| Local: "Found `wrangler.jsonc` but no `cloudflare.config.ts`"                                                                                | `@cloudflare/vite-plugin` 2.x was installed. This repository pins the 1.x line, which reads `wrangler.jsonc`.                                                             |
| Local: web pages say the API is unreachable (502)                                                                                            | Start the API (`pnpm dev` or `pnpm dev:api:local`), or set `API_URL` in `apps/web/.dev.vars`.                                                                             |
