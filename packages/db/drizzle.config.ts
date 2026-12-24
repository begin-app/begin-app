import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'drizzle-kit';

// Used only by the drizzle-kit CLI (Node), never bundled into the Worker.
// Credentials come from the shell (CI) or the repository's .env; the shell wins when both are set.
// pnpm runs these scripts from packages/db.
const envFile = resolve(process.cwd(), '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = process.env.TURSO_DATABASE_URL?.trim();
// `generate` only reads the schema; every other command talks to a database.
if (!url && !process.argv.includes('generate')) {
  throw new Error('TURSO_DATABASE_URL is not set. Add it to .env or the shell environment.');
}

export default defineConfig({
  dialect: 'turso',
  schema: './src/schema/index.ts',
  out: './src/migrations',
  dbCredentials: {
    url: url ?? '',
    authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  },
  strict: true,
  verbose: true,
});
