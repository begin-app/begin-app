# Architecture

Begin's backend is a **modular monolith**: one Hono application deployed as one Cloudflare
Worker, organised into domain modules that share a database and an authorization layer.

## Repository layout

| Path                         | Responsibility                                                        |
| ---------------------------- | --------------------------------------------------------------------- |
| `apps/server`                | The Worker: Hono app, modules, middleware, tests                      |
| `apps/web`                   | Reserved for the React SSR frontend (not started)                     |
| `packages/db`                | Drizzle schema, migrations, Workers-compatible libSQL client          |
| `packages/auth`              | Better Auth factory (server) and auth client (frontend)               |
| `packages/validators`        | Zod request schemas and domain enums shared by server, DB and clients |
| `packages/api`               | Typed Hono RPC client (`createApiClient`) inferred from server routes |
| `packages/typescript-config` | Shared `tsconfig` bases (`base.json`, `workers.json`)                 |
| `packages/eslint-config`     | Shared flat ESLint config with type-aware rules                       |

Turborepo runs `build`, `lint`, `typecheck` and the test tasks across packages.

## Request lifecycle

```
request
  → requestId, secureHeaders
  → /api/*     contextMiddleware   validate env bindings (Zod) → create db + Better Auth per request
  → /api/*     CORS                allowed origins from CORS_ORIGINS, credentials on
  → /api/auth/* Better Auth        sign-up / sign-in / sign-out / OAuth / session (rate limited)
  → /api/v1/*  sessionMiddleware   resolve session cookie → c.var.user
  → /api/v1/*  requireAuth         401 unless public path (health, openapi.json)
  → route      Zod validation      params / query / body → 400 VALIDATION_ERROR
  → controller → service (authorization + business rules) → repository (Drizzle)
  → onError    AppError → envelope; constraint violation → 409; anything else → generic 500
```

Nothing request- or credential-specific is stored in module scope: the database client and
the Better Auth instance are built from `c.env` on every request.

## Module structure

Each domain module under `apps/server/src/modules/<name>/` follows the same split:

| File              | Responsibility                                                              |
| ----------------- | --------------------------------------------------------------------------- |
| `*.routes.ts`     | OpenAPI route definitions (`createRoute`) and the chained router            |
| `*.controller.ts` | Read validated input from the context, call the service, shape the response |
| `*.service.ts`    | Business rules and authorization; no HTTP types                             |
| `*.repository.ts` | Drizzle queries; accept a `Database` or a transaction (`Executor`)          |
| `*.schema.ts`     | Zod request/response schemas registered with OpenAPI                        |
| `*.types.ts`      | TypeScript contracts for rows and views                                     |
| `index.ts`        | Public surface of the module (router and service)                           |

Modules: `users`, `profiles`, `people`, `workspaces`, `memberships`, `projects`, `tasks`,
`milestones`, `notifications`, and `ai` (interface only, see below).

Services take the database as their first argument instead of using a DI container. Tests
call services directly with an isolated database.

## Authorization

Authentication (who you are) is Better Auth. Authorization (what you can do) is ours and
lives in two files:

- `src/lib/permissions.ts`: **pure** rules (role matrices, role-change and removal rules,
  project view/contribute/manage). Unit tested exhaustively.
- `src/lib/access.ts`: **database-backed** checks (`requireWorkspaceAccess`,
  `requireProjectAccess`, `requireTaskAccess`, `requireMilestoneAccess`). They load the
  caller's role from `workspace_member` / `project_member` on every call; client-supplied
  roles or ownership claims are never trusted.

Rules:

| Capability                                 | Who                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| View workspace, members, create projects   | Any workspace member                                                                      |
| Update workspace, add members, invitations | Owner, admin (admins can only grant `member`)                                             |
| Change roles                               | Owner only; a workspace always keeps one owner                                            |
| Remove member                              | Owner: anyone. Admin: members. Anyone: themselves                                         |
| Delete workspace                           | Owner                                                                                     |
| View project                               | Workspace owner/admin; any member if visibility=`workspace`; project members if `private` |
| Create/edit tasks, milestones, comments    | Project members, workspace owner/admin                                                    |
| Manage project (settings, members, delete) | Project manager, workspace owner/admin                                                    |
| Delete task / comment                      | Its author (while a contributor), or a project manager                                    |

**IDOR protection.** Callers who cannot see a resource get **404**, never 403, so ids cannot
be probed across workspaces. Child resources are always resolved through their parent
(task → project → workspace membership), and lookups for scoped rows (comments, links,
invitations, notifications) always include the owner/parent id in the `WHERE` clause.

**Revocation.** Removing a workspace member deletes their workspace membership, their project
memberships in that workspace and their task assignments in one transaction. Because every
request re-reads roles from the database, role changes and removals apply immediately.

## Security

- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `BETTER_AUTH_URL` is HTTPS.
- Passwords are hashed by Better Auth (scrypt); app tables never hold passwords or tokens.
  Invitation tokens are stored only as SHA-256 hashes and shown once.
- CORS is restricted to `CORS_ORIGINS`; Better Auth also checks request origins against it.
- Sign-in, sign-up, password-reset and invitation-acceptance requests are rate limited per IP
  with the Workers Rate Limiting binding `AUTH_RATE_LIMITER` (10 per 60 s).
- Errors never include stack traces, SQL or constraint names.
- `secureHeaders()` sets standard security headers on every response.

## Cloudflare Workers compatibility

- `@libsql/client/web` (HTTP/WebSocket) is used at runtime; the Node client is a test-only
  dependency. The production bundle contains no native modules.
- Web Crypto is used for tokens and hashing. `process.env` is never read at runtime.
- `nodejs_compat` is enabled because Better Auth relies on `AsyncLocalStorage`.
- `pnpm build` runs `wrangler deploy --dry-run`, which bundles the Worker exactly as a deploy
  would.

## Realtime messaging

WebSockets at `GET /api/v1/realtime` are authenticated like any `/api/v1` route and then
held by one Durable Object (`RealtimeHubObject`), because Worker isolates share no memory.
The protocol, security checks and fan-out live in a runtime-agnostic `RealtimeHub`
(`src/realtime/hub.ts`) that the Durable Object, the local Node server and the tests all
use. Details: [realtime-messaging.md](realtime-messaging.md).

## Hyperlocal discovery

The `discovery`, `places`, `connections` and `safety` modules add location-aware people
discovery to the same Worker and database. Searches are centred on the caller's saved location.
Candidates come from indexed geohash and lat/lng ranges, then exact Haversine on at most 500
rows, then server-side ranking. Distances shown to others are bucketed, and blocks apply
everywhere (discovery, profiles, connections, messages). See [discovery.md](discovery.md).

## AI module

`src/modules/ai` defines the `AiAssistant` interface (`suggestTasks`, `summarizeProject`) and
nothing else. No provider is integrated and no routes exist. A future implementation must
read credentials from env bindings and run the same `requireProjectAccess` checks.
