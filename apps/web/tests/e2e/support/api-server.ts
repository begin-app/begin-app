/**
 * Runs the real Begin API (apps/server/src/app.ts, unchanged) on Node against an isolated
 * libSQL file database with the real migrations applied, including realtime messaging
 * (WebSockets at /api/v1/realtime, served by the in-process hub). Used by Playwright and for local
 * development when no Turso database is configured. Never points at shared or production data.
 *
 *   pnpm --filter @begin/web api:local            # empty database on :8787
 *   pnpm --filter @begin/web api:local -- --seed  # plus a few sample students for local demos
 */
import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createApp } from '../../../../server/src/app';
import type { Env } from '../../../../server/src/config/env';
import { createInProcessRealtime } from '../../../../server/src/realtime/in-process';
import { createTestDatabase } from '../../../../server/tests/helpers/db';
import { attachRealtime } from '../../../../server/tests/helpers/realtime-node';
import { seedSampleCampus } from './seed';

const port = Number(process.env.API_PORT ?? 8787);
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';

const env: Env = {
  TURSO_DATABASE_URL: 'libsql://local-file-database.invalid',
  BETTER_AUTH_SECRET:
    process.env.BETTER_AUTH_SECRET ?? 'local-development-secret-at-least-32-chars',
  // Auth runs through the web server's same-origin proxy, so the public URL is the web origin.
  BETTER_AUTH_URL: webOrigin,
  CORS_ORIGINS: webOrigin,
};

const database = await createTestDatabase();
const realtime = createInProcessRealtime({ getDb: () => database.db });
const app = createApp({
  createDatabase: () => database.db,
  createRealtime: () => realtime.backend,
});

if (process.argv.includes('--seed')) {
  const count = await seedSampleCampus((path, init) => app.request(path, init, env), webOrigin);
  console.log(`Seeded ${count} sample students (local database only).`);
}

const fetch = (req: Request) => app.fetch(req, env);
const server = serve({ fetch, port }, () => {
  console.log(`Begin API (local file database) on http://localhost:${port}`);
  console.log(`Realtime WebSocket on ws://localhost:${port}/api/v1/realtime`);
}) as Server;
const realtimeServer = attachRealtime(server, fetch, realtime);

function shutdown() {
  realtimeServer.close();
  server.close();
  database.cleanup();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
