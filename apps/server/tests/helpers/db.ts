import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { schema, type Database } from '@begin/db';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_FOLDER = resolve(here, '../../../../packages/db/src/migrations');

export interface TestDatabase {
  db: Database;
  client: Client;
  cleanup: () => void;
}

/**
 * Creates an isolated libSQL database in a fresh temp directory and applies the real
 * Drizzle migrations. Each test file gets its own database; nothing touches shared data.
 * (A file is used instead of :memory: because libSQL transactions open a new connection.)
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const dir = mkdtempSync(join(tmpdir(), 'begin-test-'));
  const client = createClient({ url: `file:${join(dir, 'test.db')}` });
  // Concurrent requests (the local API under parallel browser tests) would otherwise fail
  // with SQLITE_BUSY: WAL lets reads run beside a write, and writers wait instead of failing.
  await client.execute('PRAGMA journal_mode = WAL');
  await client.execute('PRAGMA busy_timeout = 5000');
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return {
    db,
    client,
    cleanup: () => {
      client.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
