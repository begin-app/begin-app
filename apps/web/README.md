# @begin/web

The Begin web app: React 19 server-rendered with React Router 8 (framework mode) on Vite,
running as a Cloudflare Worker (`workers/app.ts`, `wrangler.jsonc`, `@cloudflare/vite-plugin`).
SSR runs in workerd in development, preview and production alike.
Visual source of truth: `assest/Screen Recording 2026-12-23 at 9.20.50 PM.mov`, documented in
[`docs/design-reference.md`](../../docs/design-reference.md). API mapping and missing APIs:
[`docs/frontend-integration.md`](../../docs/frontend-integration.md).

## Run it locally

```bash
pnpm install

# Terminal 1 — the real API on an isolated local libSQL file database (http://localhost:8787).
# --seed adds six sample students (password: sample-password-123), e.g. meera@sample.test.
pnpm dev:api:local

# Terminal 2 — the web app with SSR and HMR (http://localhost:5173)
pnpm dev:web
```

To use a different API (another port, or a deployed Worker), set `API_URL` in
`apps/web/.dev.vars` (see `.dev.vars.example`), and set the API's `BETTER_AUTH_URL` to the web
origin and `CORS_ORIGINS` to include it (see the root `.env.example`). Google and GitHub sign-in
work once the API has the provider credentials; without them the buttons say the option is not
set up.

Configuration arrives per request as Worker bindings (`WebEnv` in `src/lib/server/env.server.ts`,
handed to the app through `webEnvContext`); nothing reads `process.env`. In production, SSR reaches
the API over the `API` service binding.

Built Worker locally: `pnpm --filter @begin/web build && pnpm --filter @begin/web preview`.
Deploy: `pnpm deploy:web` (production) or `pnpm deploy:preview`; see
[`CLOUDFLARE_DEPLOYMENT.md`](../../CLOUDFLARE_DEPLOYMENT.md).

## Layout

```
src/
  app/          root, routes (loaders, actions, meta, error boundaries), middleware, providers
  features/     one folder per screen: component(s), CSS module, data functions (api.ts), models
  components/   ui (Button, Field, Chip, Dialog, …), navigation, illustrations, shared
  lib/          API client + errors, query keys/factories, text formats, dates, server-only helpers
  stores/       Zustand stores (ui, people, local), created per React tree
  styles/       tokens.css (CSS variables) and global styles
tests/
  unit/         pure logic (Node)
  integration/  data layer + RTL screens + SSR against the real API in-process (isolated DB)
  e2e/          Playwright, production build + seeded local API
```

State: TanStack Query holds server data (`lib/queries.ts` is shared by loaders and components,
so SSR-prefetched data hydrates without refetching; in-app navigation opens from that cache when
it can, see `app/cache-first.ts`). Zustand holds UI state only.

## Checks

```bash
pnpm --filter @begin/web lint
pnpm --filter @begin/web typecheck
pnpm --filter @begin/web test            # unit + integration
pnpm --filter @begin/web test:coverage   # fails under 80% on any metric
pnpm --filter @begin/web test:e2e        # first time: pnpm --filter @begin/web exec playwright install chromium
```

Coverage measures logic modules (`src/lib`, `src/features/**/*.ts`, `src/stores`, server
middleware). Screens and routes are exercised by the RTL and Playwright suites, which v8 unit
coverage does not count.
