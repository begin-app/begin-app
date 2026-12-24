/**
 * Checks the configured Turso database: `pnpm db:check`.
 *
 * Connects with the same HTTP client the Worker uses, compares the tables with the latest
 * migration snapshot, then proves that foreign keys and transactions work. The only write is a
 * row inserted inside a transaction that is always rolled back. Never prints credentials.
 */
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { createClient } from '@libsql/client/web';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = process.env.TURSO_DATABASE_URL?.trim();
if (!url) fail('TURSO_DATABASE_URL is not set. Add it to .env or the shell environment.');

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function readJson(path) {
  return JSON.parse(readFileSync(new URL(`../src/migrations/meta/${path}`, import.meta.url)));
}

const latest = readJson('_journal.json').entries.at(-1);
const snapshot = readJson(`${String(latest.idx).padStart(4, '0')}_snapshot.json`);
const expected = Object.values(snapshot.tables).map((t) => t.name);

const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined });

let found;
try {
  const { rows } = await client.execute(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%'",
  );
  found = rows.map((r) => String(r.name)).filter((name) => name !== '__drizzle_migrations');
} catch (error) {
  fail(`Could not connect: ${error.message}`);
}
console.log('✓ Connected to Turso');

const unexpected = found.filter((name) => !expected.includes(name));
if (unexpected.length > 0) {
  fail(`This database has tables that are not Begin's: ${unexpected.join(', ')}`);
}
const missing = expected.filter((name) => !found.includes(name));
if (missing.length > 0) {
  fail(`Missing ${missing.length} of ${expected.length} tables. Run: pnpm db:migrate`);
}
console.log(`✓ All ${expected.length} tables exist`);

const id = `db-check-${randomUUID()}`;
const tx = await client.transaction('write');
try {
  await tx.execute({
    sql: 'insert into user (id, name, email, created_at, updated_at) values (?, ?, ?, ?, ?)',
    args: [id, 'Database check', `${id}@example.invalid`, Date.now(), Date.now()],
  });
  const rejected = await tx
    .execute({
      sql: 'insert into user_skill (id, user_id, name, created_at) values (?, ?, ?, ?)',
      args: [id, 'no-such-user', 'check', Date.now()],
    })
    .then(
      () => false,
      (error) => /FOREIGN KEY/i.test(error.message),
    );
  if (!rejected) throw new Error('foreign keys are not enforced');
} catch (error) {
  await tx.rollback();
  fail(`Write check failed: ${error.message}`);
}
await tx.rollback();

const { rows: left } = await client.execute({
  sql: 'select 1 from user where id = ?',
  args: [id],
});
if (left.length > 0) fail('A rolled-back row was kept: transactions are not working');
console.log('✓ Writes, foreign keys and transactions work');
client.close();
