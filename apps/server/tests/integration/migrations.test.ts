import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, MIGRATIONS_FOLDER, type TestDatabase } from '../helpers/db';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => {
  t.cleanup();
});

const EXPECTED_TABLES = [
  'account',
  'campus',
  'connection',
  'conversation',
  'conversation_member',
  'discovery_preference',
  'message',
  'milestone',
  'milestone_task',
  'notification',
  'notification_preference',
  'place',
  'project',
  'project_category',
  'project_member',
  'session',
  'social_link',
  'task',
  'task_activity',
  'task_assignee',
  'task_comment',
  'user',
  'user_block',
  'user_interest',
  'user_location',
  'user_profile',
  'user_report',
  'user_skill',
  'verification',
  'workspace',
  'workspace_invitation',
  'workspace_member',
];

describe('migrations', () => {
  it('create every table on a fresh database', async () => {
    const rows = await t.db.all<{ name: string }>(
      sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '__drizzle%' order by name`,
    );
    expect(rows.map((r) => r.name)).toEqual(EXPECTED_TABLES);
  });

  it('record each migration file as applied', async () => {
    const files = readdirSync(MIGRATIONS_FOLDER).filter((f) => f.endsWith('.sql'));
    const applied = await t.db.all<{ n: number }>(
      sql`select count(*) as n from __drizzle_migrations`,
    );
    expect(applied[0]?.n).toBe(files.length);
  });

  it('create the indexes queries depend on', async () => {
    const rows = await t.db.all<{ name: string }>(
      sql`select name from sqlite_master where type = 'index' and name not like 'sqlite_%'`,
    );
    const names = rows.map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'workspace_member_workspace_user_uq',
        'workspace_member_user_idx',
        'project_workspace_idx',
        'task_project_status_idx',
        'task_assignee_user_idx',
        'notification_user_read_idx',
        'workspace_invitation_pending_uq',
        'milestone_task_task_uq',
        'conversation_direct_key_uq',
        'conversation_member_conversation_user_uq',
        'conversation_member_user_idx',
        'message_conversation_created_idx',
        'message_sender_client_id_uq',
        'user_location_lat_lng_idx',
        'user_location_geohash_idx',
        'user_location_campus_idx',
        'user_location_locality_idx',
        'user_location_city_idx',
        'place_kind_scope_name_uq',
        'campus_city_name_uq',
        'user_block_pair_uq',
        'user_block_blocked_idx',
        'user_report_pair_uq',
        'connection_pair_key_unique',
        'connection_addressee_status_idx',
      ]),
    );
  });

  it('declare foreign keys with the intended delete behaviour', async () => {
    const fks = await t.db.all<{ table: string; on_delete: string }>(
      sql`select "table", on_delete from pragma_foreign_key_list('task')`,
    );
    expect(fks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: 'project', on_delete: 'CASCADE' }),
        expect.objectContaining({ table: 'user', on_delete: 'SET NULL' }),
      ]),
    );
  });

  it('are idempotent when re-applied', async () => {
    const { migrate } = await import('drizzle-orm/libsql/migrator');
    await expect(migrate(t.db, { migrationsFolder: MIGRATIONS_FOLDER })).resolves.toBeUndefined();
  });

  it('contain only SQLite-compatible statements', () => {
    for (const file of readdirSync(MIGRATIONS_FOLDER).filter((f) => f.endsWith('.sql'))) {
      const content = readFileSync(join(MIGRATIONS_FOLDER, file), 'utf8');
      expect(content).not.toMatch(/\bSERIAL\b|\bJSONB\b|\bUUID\b|ALTER TABLE .* ALTER COLUMN/i);
    }
  });
});
