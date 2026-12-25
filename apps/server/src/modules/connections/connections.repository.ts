import { connection, user, userProfile, type Executor } from '@begin/db';
import type { ConnectionStatus } from '@begin/validators';
import { and, desc, eq, inArray, lt, or, type SQL } from 'drizzle-orm';
import type { Cursor } from '../../lib/cursor';

export type ConnectionRow = typeof connection.$inferSelect;

export async function findById(db: Executor, id: string): Promise<ConnectionRow | undefined> {
  const [row] = await db.select().from(connection).where(eq(connection.id, id)).limit(1);
  return row;
}

export async function findByPair(db: Executor, pairKey: string) {
  const [row] = await db.select().from(connection).where(eq(connection.pairKey, pairKey)).limit(1);
  return row;
}

export async function insert(
  db: Executor,
  values: { requesterId: string; addresseeId: string; pairKey: string; note: string | null },
): Promise<ConnectionRow | undefined> {
  const [row] = await db
    .insert(connection)
    .values({ ...values, status: 'pending' })
    .onConflictDoNothing({ target: connection.pairKey })
    .returning();
  return row;
}

export async function update(
  db: Executor,
  id: string,
  values: Partial<Omit<ConnectionRow, 'id' | 'pairKey'>>,
): Promise<ConnectionRow | undefined> {
  const [row] = await db
    .update(connection)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(connection.id, id))
    .returning();
  return row;
}

export async function remove(db: Executor, id: string) {
  await db.delete(connection).where(eq(connection.id, id));
}

function filterFor(
  viewerId: string,
  status: 'pending' | 'accepted',
  direction: 'incoming' | 'outgoing' | 'all',
): SQL | undefined {
  if (status === 'accepted') {
    const side =
      direction === 'incoming'
        ? eq(connection.addresseeId, viewerId)
        : direction === 'outgoing'
          ? eq(connection.requesterId, viewerId)
          : or(eq(connection.requesterId, viewerId), eq(connection.addresseeId, viewerId));
    return and(side, eq(connection.status, 'accepted'));
  }
  // A declined request still reads as pending to the person who sent it.
  const incoming = and(eq(connection.addresseeId, viewerId), eq(connection.status, 'pending'));
  const outgoing = and(
    eq(connection.requesterId, viewerId),
    inArray(connection.status, ['pending', 'declined'] satisfies ConnectionStatus[]),
  );
  if (direction === 'incoming') return incoming;
  if (direction === 'outgoing') return outgoing;
  return or(incoming, outgoing);
}

export async function list(
  db: Executor,
  viewerId: string,
  options: {
    status: 'pending' | 'accepted';
    direction: 'incoming' | 'outgoing' | 'all';
    cursor: Cursor | undefined;
    limit: number;
  },
) {
  const rows = await db
    .select()
    .from(connection)
    .where(
      and(
        filterFor(viewerId, options.status, options.direction),
        options.cursor
          ? or(
              lt(connection.createdAt, new Date(options.cursor.at)),
              and(
                eq(connection.createdAt, new Date(options.cursor.at)),
                lt(connection.id, options.cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(connection.createdAt), desc(connection.id))
    .limit(options.limit + 1);
  const otherIds = [
    ...new Set(rows.map((r) => (r.requesterId === viewerId ? r.addresseeId : r.requesterId))),
  ];
  const people = await peopleByIds(db, otherIds);
  return { rows, people };
}

export async function peopleByIds(db: Executor, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, PersonRow>();
  const rows = await db
    .select({
      userId: user.id,
      name: user.name,
      image: user.image,
      username: userProfile.username,
      headline: userProfile.headline,
    })
    .from(user)
    .leftJoin(userProfile, eq(userProfile.userId, user.id))
    .where(inArray(user.id, [...ids]));
  return new Map(rows.map((r) => [r.userId, r]));
}

export interface PersonRow {
  userId: string;
  name: string;
  image: string | null;
  username: string | null;
  headline: string | null;
}

/** The connection rows between the viewer and each of `ids`. */
export function between(db: Executor, viewerId: string, ids: readonly string[]) {
  if (ids.length === 0) return Promise.resolve([]);
  return db
    .select({
      requesterId: connection.requesterId,
      addresseeId: connection.addresseeId,
      status: connection.status,
    })
    .from(connection)
    .where(
      or(
        and(eq(connection.requesterId, viewerId), inArray(connection.addresseeId, [...ids])),
        and(eq(connection.addresseeId, viewerId), inArray(connection.requesterId, [...ids])),
      ),
    );
}
