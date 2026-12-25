import { connection, user, userBlock, userProfile, userReport, type Executor } from '@begin/db';
import type { ReportReason } from '@begin/validators';
import { and, desc, eq, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * SQL condition: no block exists between `viewerId` and the user in `otherUserId`, in
 * either direction. Used by every query that lists or shows people.
 */
export function notBlockedWith(viewerId: string, otherUserId: AnyColumn): SQL {
  return sql`not exists (select 1 from ${userBlock} where (${userBlock.blockerId} = ${viewerId} and ${userBlock.blockedId} = ${otherUserId}) or (${userBlock.blockerId} = ${otherUserId} and ${userBlock.blockedId} = ${viewerId}))`;
}

export async function isBlockedEitherWay(db: Executor, a: string, b: string): Promise<boolean> {
  const [row] = await db
    .select({ id: userBlock.id })
    .from(userBlock)
    .where(
      or(
        and(eq(userBlock.blockerId, a), eq(userBlock.blockedId, b)),
        and(eq(userBlock.blockerId, b), eq(userBlock.blockedId, a)),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function userExists(db: Executor, userId: string): Promise<boolean> {
  const [row] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).limit(1);
  return Boolean(row);
}

export function insertBlock(db: Executor, blockerId: string, blockedId: string) {
  return db
    .insert(userBlock)
    .values({ blockerId, blockedId })
    .onConflictDoNothing({ target: [userBlock.blockerId, userBlock.blockedId] })
    .returning({ id: userBlock.id });
}

export function deleteConnectionBetween(db: Executor, pairKey: string) {
  return db.delete(connection).where(eq(connection.pairKey, pairKey));
}

export async function deleteBlock(db: Executor, blockerId: string, blockedId: string) {
  const rows = await db
    .delete(userBlock)
    .where(and(eq(userBlock.blockerId, blockerId), eq(userBlock.blockedId, blockedId)))
    .returning({ id: userBlock.id });
  return rows.length > 0;
}

export function listBlocks(db: Executor, blockerId: string) {
  return db
    .select({
      userId: userBlock.blockedId,
      name: user.name,
      image: user.image,
      createdAt: userBlock.createdAt,
    })
    .from(userBlock)
    .innerJoin(user, eq(user.id, userBlock.blockedId))
    .where(eq(userBlock.blockerId, blockerId))
    .orderBy(desc(userBlock.createdAt), desc(userBlock.id));
}

export async function upsertReport(
  db: Executor,
  input: { reporterId: string; reportedId: string; reason: ReportReason; details: string | null },
): Promise<{ created: boolean }> {
  const now = new Date();
  const [existing] = await db
    .select({ id: userReport.id })
    .from(userReport)
    .where(
      and(eq(userReport.reporterId, input.reporterId), eq(userReport.reportedId, input.reportedId)),
    )
    .limit(1);
  if (existing) {
    await db
      .update(userReport)
      .set({ reason: input.reason, details: input.details, updatedAt: now })
      .where(eq(userReport.id, existing.id));
    return { created: false };
  }
  await db.insert(userReport).values({ ...input, createdAt: now, updatedAt: now });
  return { created: true };
}

export async function hasProfile(db: Executor, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: userProfile.id })
    .from(userProfile)
    .where(eq(userProfile.userId, userId))
    .limit(1);
  return Boolean(row);
}
