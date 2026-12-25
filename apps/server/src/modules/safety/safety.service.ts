import type { Database } from '@begin/db';
import type { BlockView, ReportUserInput } from '@begin/validators';
import { notFound, validationError } from '../../lib/errors';
import * as repo from './safety.repository';

/** One key per pair of people, whatever the order: used by connections too. */
export function pairKeyFor(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Blocks someone. Idempotent. Any connection or pending request between the two is removed,
 * and from now on neither sees the other in discovery, search, profiles or direct messages.
 */
export async function blockUser(
  db: Database,
  blockerId: string,
  blockedId: string,
): Promise<{ created: boolean }> {
  if (blockerId === blockedId) throw validationError('You cannot block yourself');
  if (!(await repo.userExists(db, blockedId))) throw notFound('User');
  const [inserted] = await db.batch([
    repo.insertBlock(db, blockerId, blockedId),
    repo.deleteConnectionBetween(db, pairKeyFor(blockerId, blockedId)),
  ]);
  return { created: inserted.length > 0 };
}

export async function unblockUser(db: Database, blockerId: string, blockedId: string) {
  if (!(await repo.deleteBlock(db, blockerId, blockedId))) throw notFound('Block');
}

export async function listBlocks(db: Database, blockerId: string): Promise<BlockView[]> {
  const rows = await repo.listBlocks(db, blockerId);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/** Records (or updates) a report about a person for moderators. Reporting does not block. */
export async function reportUser(
  db: Database,
  reporterId: string,
  input: ReportUserInput,
): Promise<{ created: boolean }> {
  if (reporterId === input.userId) throw validationError('You cannot report yourself');
  if (!(await repo.userExists(db, input.userId))) throw notFound('User');
  return repo.upsertReport(db, {
    reporterId,
    reportedId: input.userId,
    reason: input.reason,
    details: input.details?.trim() || null,
  });
}

export const isBlockedEitherWay = repo.isBlockedEitherWay;
export const notBlockedWith = repo.notBlockedWith;
