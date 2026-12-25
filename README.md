# begin-app

Community for early stage teams.

Begin is a community-powered venture execution workspace: founders create workspaces, run
projects, tasks and milestones with their team, and discover collaborators.

This repository contains the backend (a Hono API on Cloudflare Workers), the React SSR web app
(`apps/web`, see its README) and shared packages.

## Stack

TypeScript · Hono 5 + `@hono/zod-openapi` · Cloudflare Workers · Turso (libSQL) · Drizzle ORM
and Drizzle Kit · Better Auth · Zod 4 · pnpm workspaces · Turborepo · Vitest · ESLint · Prettier

## Getting started

Requirements: Node.js ≥ 22.13 and pnpm 11 (`corepack enable` picks up the pinned version).

```bash
pnpm install

# 1. A database. Either a Turso database, or a local libSQL server:
#    turso dev --db-file local.db        # serves http://127.0.0.1:8080
# 2. Local settings and secrets:
cp .env.example .env                     # then fill in the values
# 3. Create the tables, then check the database:
pnpm db:migrate
pnpm db:check
# 4. Run the API on http://localhost:8787
pnpm dev
```

Useful URLs while `pnpm dev` runs:

- `GET http://localhost:8787/api/v1/health`
- `GET http://localhost:8787/api/v1/openapi.json`
- `POST http://localhost:8787/api/auth/sign-up/email`

## Scripts

| Command                        | What it does                                                           |
| ------------------------------ | ---------------------------------------------------------------------- |
| `pnpm dev`                     | `wrangler dev` for the API                                             |
| `pnpm build`                   | Bundles the Worker (`wrangler deploy --dry-run`)                       |
| `pnpm lint` / `lint:fix`       | ESLint (type-aware) in every package                                   |
| `pnpm typecheck`               | `tsc --noEmit` in every package (server source and tests separately)   |
| `pnpm test`                    | All Vitest projects: unit, integration, api                            |
| `pnpm test:unit`               | Pure logic tests, no database                                          |
| `pnpm test:integration`        | Database and HTTP tests against isolated libSQL databases              |
| `pnpm test:coverage`           | All tests with V8 coverage; fails below 80% on any metric              |
| `pnpm format` / `format:check` | Prettier write / verify                                                |
| `pnpm check`                   | format:check → lint → typecheck → test:unit → test:integration → build |
| `pnpm db:generate`             | Generate a migration from schema changes                               |
| `pnpm db:migrate`              | Apply migrations to `TURSO_DATABASE_URL`                               |
| `pnpm db:check`                | Verify the connection, tables, foreign keys and transactions           |

## Configuration

Values are Worker bindings, not `process.env`. Locally they come from
the repository root `.env`; in production set secrets with `wrangler secret put NAME` and plain
values in `wrangler.jsonc` `vars`.

| Name                                        | Required | Notes                                                        |
| ------------------------------------------- | -------- | ------------------------------------------------------------ |
| `TURSO_DATABASE_URL`                        | yes      | `libsql://…`, `https://…` or `http://127.0.0.1:8080` locally |
| `TURSO_AUTH_TOKEN`                          | Turso    | Not needed for a local `turso dev` server                    |
| `BETTER_AUTH_SECRET`                        | yes      | ≥ 32 random characters (`openssl rand -base64 32`)           |
| `BETTER_AUTH_URL`                           | yes      | Public API origin; `https://` turns on `Secure` cookies      |
| `CORS_ORIGINS`                              | yes      | Comma-separated frontend origins                             |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | optional | Google sign-in is enabled only when both are set             |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | optional | GitHub sign-in is enabled only when both are set             |

OAuth callback URLs to register with the providers:
`{BETTER_AUTH_URL}/api/auth/callback/google` and `{BETTER_AUTH_URL}/api/auth/callback/github`.

The Workers Rate Limiting binding `AUTH_RATE_LIMITER` is declared in
`apps/server/wrangler.jsonc`.

## CI/CD

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`: frozen install,
format check, lint, typecheck, tests, coverage thresholds and the Worker build. Any failing
step fails the run. The `deploy` job runs only after all checks pass, only on `main`, and only
when the repository variable `DEPLOY_ENABLED=true` is set together with the secrets
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`.

## Documentation

- [docs/architecture.md](docs/architecture.md): modules, request flow, authorization model,
  security
- [docs/database.md](docs/database.md): tables, relationships, deletion behaviour, migrations
- [docs/api.md](docs/api.md): conventions, error codes, every endpoint, typed client
- [docs/discovery.md](docs/discovery.md): hyperlocal people discovery: location, search,
  ranking, privacy model, API, scaling
- [docs/realtime-messaging.md](docs/realtime-messaging.md): direct and group messaging,
  WebSocket protocol, auth flow, deployment, scaling limits, troubleshooting

## Running Locally

### Prerequisites

- Node.js `>=22.13.0`
- `pnpm` (`11.7.0`)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Start the API server

Run the local seeded API server (for web development):

```bash
pnpm dev:api:local
```

Or run the full `@begin/server` dev server:

```bash
pnpm dev
```

### 3. Start the web app

In a separate terminal:

```bash
pnpm dev:web
```

The web app will be available at `http://localhost:5173`.

### Production Build & Serve (Optional)

```bash
pnpm --filter @begin/web build
pnpm --filter @begin/web start
```
