import type { Database } from '@begin/db';
import type {
  ConnectionState,
  ConnectionView,
  CreateConnectionInput,
  ListConnectionsQuery,
} from '@begin/validators';
import { decodeCursor, toCursorPage, type CursorPage } from '../../lib/cursor';
import { conflict, notFound, validationError } from '../../lib/errors';
import { notify } from '../notifications/notifications.service';
import { isBlockedEitherWay, pairKeyFor } from '../safety/safety.service';
import { hasProfile } from '../safety/safety.repository';
import * as repo from './connections.repository';

interface Actor {
  id: string;
  name: string;
}

function toView(
  row: repo.ConnectionRow,
  viewerId: string,
  person: repo.PersonRow | undefined,
  otherId: string,
): ConnectionView {
  const outgoing = row.requesterId === viewerId;
  return {
    id: row.id,
    // The sender is never told that a request was declined.
    status: outgoing && row.status === 'declined' ? 'pending' : row.status,
    direction: outgoing ? 'outgoing' : 'incoming',
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    respondedAt:
      outgoing && row.status === 'declined' ? null : (row.respondedAt?.toISOString() ?? null),
    person: person ?? {
      userId: otherId,
      name: 'Someone',
      image: null,
      username: null,
      headline: null,
    },
  };
}

async function view(db: Database, row: repo.ConnectionRow, viewerId: string) {
  const otherId = row.requesterId === viewerId ? row.addresseeId : row.requesterId;
  const people = await repo.peopleByIds(db, [otherId]);
  return toView(row, viewerId, people.get(otherId), otherId);
}

async function notifyRequest(db: Database, actor: Actor, row: repo.ConnectionRow) {
  await notify(db, {
    userId: row.addresseeId,
    type: 'connection_request',
    title: `${actor.name} wants to connect`,
    body: row.note,
    data: { connectionId: row.id, userId: actor.id },
  });
}

async function notifyAccepted(db: Database, actor: Actor, row: repo.ConnectionRow) {
  await notify(db, {
    userId: row.requesterId,
    type: 'connection_accepted',
    title: `${actor.name} accepted your request to connect`,
    data: { connectionId: row.id, userId: actor.id },
  });
}

/**
 * Sends a connection request. Asking someone who already asked you connects you both;
 * asking again while pending returns the same request. Blocked or unknown people are a 404.
 */
export async function requestConnection(
  db: Database,
  actor: Actor,
  input: CreateConnectionInput,
): Promise<{ connection: ConnectionView; created: boolean }> {
  const otherId = input.userId;
  if (otherId === actor.id) throw validationError('You cannot connect with yourself');
  if (!(await hasProfile(db, otherId)) || (await isBlockedEitherWay(db, actor.id, otherId))) {
    throw notFound('User');
  }
  const pairKey = pairKeyFor(actor.id, otherId);
  const note = input.note?.trim() || null;

  const existing = await repo.findByPair(db, pairKey);
  if (existing) {
    if (existing.status === 'accepted') throw conflict('You are already connected');
    const theyAsked = existing.requesterId === otherId;
    if (theyAsked && existing.status === 'pending') {
      const row = await repo.update(db, existing.id, {
        status: 'accepted',
        respondedAt: new Date(),
      });
      if (!row) throw notFound('Connection');
      await notifyAccepted(db, actor, row);
      return { connection: await view(db, row, actor.id), created: false };
    }
    if (theyAsked && existing.status === 'declined') {
      // The viewer once declined them and now asks: a fresh request in the other direction.
      const row = await repo.update(db, existing.id, {
        requesterId: actor.id,
        addresseeId: otherId,
        status: 'pending',
        note,
        createdAt: new Date(),
        respondedAt: null,
      });
      if (!row) throw notFound('Connection');
      await notifyRequest(db, actor, row);
      return { connection: await view(db, row, actor.id), created: true };
    }
    return { connection: await view(db, existing, actor.id), created: false };
  }

  const row = await repo.insert(db, { requesterId: actor.id, addresseeId: otherId, pairKey, note });
  if (!row) {
    // Lost a race with a simultaneous request between the same two people.
    const raced = await repo.findByPair(db, pairKey);
    if (!raced) throw notFound('Connection');
    return { connection: await view(db, raced, actor.id), created: false };
  }
  await notifyRequest(db, actor, row);
  return { connection: await view(db, row, actor.id), created: true };
}

async function requireIncoming(db: Database, viewerId: string, id: string) {
  const row = await repo.findById(db, id);
  // Requests sent by the viewer, or between other people, do not exist for this action.
  if (!row || row.addresseeId !== viewerId) throw notFound('Connection request');
  return row;
}

export async function acceptConnection(db: Database, actor: Actor, id: string) {
  const row = await requireIncoming(db, actor.id, id);
  if (row.status === 'accepted') return view(db, row, actor.id);
  const updated = await repo.update(db, id, { status: 'accepted', respondedAt: new Date() });
  if (!updated) throw notFound('Connection request');
  await notifyAccepted(db, actor, updated);
  return view(db, updated, actor.id);
}

export async function declineConnection(db: Database, actor: Actor, id: string) {
  const row = await requireIncoming(db, actor.id, id);
  if (row.status === 'accepted') throw conflict('You are connected; remove the connection instead');
  const updated =
    row.status === 'declined'
      ? row
      : await repo.update(db, id, { status: 'declined', respondedAt: new Date() });
  if (!updated) throw notFound('Connection request');
  return view(db, updated, actor.id);
}

/** Withdraws a request you sent, or removes a connection. Either person may do it. */
export async function removeConnection(db: Database, viewerId: string, id: string) {
  const row = await repo.findById(db, id);
  if (!row || (row.requesterId !== viewerId && row.addresseeId !== viewerId)) {
    throw notFound('Connection');
  }
  await repo.remove(db, id);
}

export async function listConnections(
  db: Database,
  viewerId: string,
  query: ListConnectionsQuery,
): Promise<CursorPage<ConnectionView>> {
  const { rows, people } = await repo.list(db, viewerId, {
    status: query.status,
    direction: query.direction,
    cursor: query.cursor ? decodeCursor(query.cursor) : undefined,
    limit: query.limit,
  });
  const page = toCursorPage(rows, query.limit, (r) => ({ at: r.createdAt.getTime(), id: r.id }));
  return {
    nextCursor: page.nextCursor,
    items: page.items.map((r) => {
      const otherId = r.requesterId === viewerId ? r.addresseeId : r.requesterId;
      return toView(r, viewerId, people.get(otherId), otherId);
    }),
  };
}

/** How the viewer relates to each person, for discovery cards. */
export async function connectionStates(
  db: Database,
  viewerId: string,
  ids: readonly string[],
): Promise<Map<string, ConnectionState>> {
  const rows = await repo.between(db, viewerId, ids);
  const states = new Map<string, ConnectionState>();
  for (const r of rows) {
    const outgoing = r.requesterId === viewerId;
    const other = outgoing ? r.addresseeId : r.requesterId;
    if (r.status === 'accepted') states.set(other, 'connected');
    else if (outgoing) states.set(other, 'outgoing');
    else if (r.status === 'pending') states.set(other, 'incoming');
  }
  return states;
}
