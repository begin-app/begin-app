/**
 * Messaging rules, shared by the REST controllers and the realtime hub. Every function takes
 * the authenticated user's id from the server (session or socket identity), never from input.
 *
 * Conversations the caller does not belong to are reported as 404, so ids cannot be probed.
 */
import { conversation, conversationMember, message, type Database } from '@begin/db';
import {
  GROUP_MAX_MEMBERS,
  type ConversationView,
  type CreateGroupConversationInput,
  type ListConversationsQuery,
  type ListMessagesQuery,
  type MessageView,
  type SearchMessagesQuery,
} from '@begin/validators';
import { and, eq } from 'drizzle-orm';
import { decodeCursor, toCursorPage, type CursorPage } from '../../lib/cursor';
import {
  AppError,
  forbidden,
  getConstraintViolation,
  notFound,
  validationError,
} from '../../lib/errors';
import { isBlockedEitherWay } from '../safety/safety.repository';
import * as repo from './messaging.repository';
import type { ConversationListRow, Membership, MessageRow } from './messaging.types';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function toMessageView(row: MessageRow): MessageView {
  const deleted = row.deletedAt !== null;
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    content: deleted ? null : row.content,
    messageType: row.messageType,
    clientMessageId: row.clientMessageId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    editedAt: iso(row.editedAt),
    deletedAt: iso(row.deletedAt),
  };
}

/** The key that makes a direct conversation unique per pair of people. */
export function directKeyFor(a: string, b: string): string {
  return [a, b].sort().join(':');
}

const BLOCKED_MESSAGE = "You can't message this person";

/** The other person in a direct conversation, from its `user:user` key. */
function directPartner(directKey: string | null, userId: string): string | null {
  if (!directKey) return null;
  return directKey.split(':').find((id) => id !== userId) ?? null;
}

export async function requireMembership(
  db: Database,
  userId: string,
  conversationId: string,
): Promise<Membership> {
  const membership = await repo.findMembership(db, conversationId, userId);
  if (!membership) throw notFound('Conversation');
  return membership;
}

async function buildViews(
  db: Database,
  userId: string,
  rows: ConversationListRow[],
): Promise<ConversationView[]> {
  const ids = rows.map((r) => r.conversation.id);
  const [members, last, unread] = await Promise.all([
    repo.listMembers(db, ids),
    repo.lastMessages(db, ids),
    repo.unreadCounts(db, userId, ids),
  ]);
  return rows.map(({ conversation: c, lastReadAt, mutedAt }) => {
    const lastMessage = last.get(c.id);
    return {
      id: c.id,
      type: c.type,
      name: c.name,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      lastMessageAt: iso(c.lastMessageAt),
      members: members
        .filter((m) => m.conversationId === c.id)
        .map((m) => ({
          userId: m.userId,
          name: m.name,
          image: m.image,
          role: m.role,
          joinedAt: m.joinedAt.toISOString(),
          lastReadAt: iso(m.lastReadAt),
          lastDeliveredAt: iso(m.lastDeliveredAt),
        })),
      lastMessage: lastMessage ? toMessageView(lastMessage) : null,
      unreadCount: unread.get(c.id) ?? 0,
      lastReadAt: iso(lastReadAt),
      mutedAt: iso(mutedAt),
    };
  });
}

export async function getConversation(
  db: Database,
  userId: string,
  conversationId: string,
): Promise<ConversationView> {
  const { conversation: c, member } = await requireMembership(db, userId, conversationId);
  const [view] = await buildViews(db, userId, [
    { conversation: c, lastReadAt: member.lastReadAt, mutedAt: member.mutedAt },
  ]);
  if (!view) throw notFound('Conversation');
  return view;
}

export async function listConversations(
  db: Database,
  userId: string,
  query: ListConversationsQuery,
): Promise<CursorPage<ConversationView>> {
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const rows = await repo.listConversationsForUser(db, userId, { cursor, limit: query.limit });
  const page = toCursorPage(rows, query.limit, (r) => ({
    at: (r.conversation.lastMessageAt ?? r.conversation.createdAt).getTime(),
    id: r.conversation.id,
  }));
  return { items: await buildViews(db, userId, page.items), nextCursor: page.nextCursor };
}

/** Returns the direct conversation between the caller and `otherUserId`, creating it once. */
export async function getOrCreateDirect(
  db: Database,
  userId: string,
  otherUserId: string,
): Promise<{ conversation: ConversationView; created: boolean }> {
  if (otherUserId === userId)
    throw validationError('You cannot start a conversation with yourself');
  const [exists] = await repo.existingPeople(db, [otherUserId]);
  if (!exists) throw notFound('User');
  if (await isBlockedEitherWay(db, userId, otherUserId)) throw forbidden(BLOCKED_MESSAGE);

  const directKey = directKeyFor(userId, otherUserId);
  const existing = await repo.findConversationByDirectKey(db, directKey);
  if (existing) {
    return { conversation: await getConversation(db, userId, existing.id), created: false };
  }

  const id = crypto.randomUUID();
  const now = new Date();
  try {
    await db.batch([
      db.insert(conversation).values({
        id,
        type: 'direct',
        directKey,
        createdById: userId,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(conversationMember).values([
        { conversationId: id, userId, role: 'member', joinedAt: now },
        { conversationId: id, userId: otherUserId, role: 'member', joinedAt: now },
      ]),
    ]);
  } catch (error) {
    // Both people opened the conversation at the same moment: the other insert won.
    if (getConstraintViolation(error) !== 'unique') throw error;
    const winner = await repo.findConversationByDirectKey(db, directKey);
    if (!winner) throw error;
    return { conversation: await getConversation(db, userId, winner.id), created: false };
  }
  return { conversation: await getConversation(db, userId, id), created: true };
}

async function requirePeople(db: Database, userIds: readonly string[]) {
  const found = new Set(await repo.existingPeople(db, userIds));
  const missing = userIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw validationError(
      'Some people could not be found',
      missing.map((id) => ({ path: 'userIds', message: `Unknown user ${id}` })),
    );
  }
}

export async function createGroup(
  db: Database,
  userId: string,
  input: CreateGroupConversationInput,
): Promise<ConversationView> {
  const others = input.memberIds.filter((id) => id !== userId);
  if (others.length === 0) throw validationError('Add at least one other person');
  await requirePeople(db, others);

  const id = crypto.randomUUID();
  const now = new Date();
  await db.batch([
    db.insert(conversation).values({
      id,
      type: 'group',
      name: input.name,
      createdById: userId,
      createdAt: now,
      updatedAt: now,
    }),
    db.insert(conversationMember).values([
      { conversationId: id, userId, role: 'owner', joinedAt: now },
      ...others.map((other) => ({
        conversationId: id,
        userId: other,
        role: 'member' as const,
        joinedAt: now,
      })),
    ]),
  ]);
  return getConversation(db, userId, id);
}

export async function listMessages(
  db: Database,
  userId: string,
  conversationId: string,
  query: ListMessagesQuery,
): Promise<CursorPage<MessageView>> {
  await requireMembership(db, userId, conversationId);
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const rows = await repo.listMessages(db, conversationId, { cursor, limit: query.limit });
  const page = toCursorPage(rows, query.limit, (m) => ({ at: m.createdAt.getTime(), id: m.id }));
  return { items: page.items.map(toMessageView), nextCursor: page.nextCursor };
}

export async function searchMessages(
  db: Database,
  userId: string,
  query: SearchMessagesQuery,
): Promise<CursorPage<MessageView>> {
  if (query.conversationId) await requireMembership(db, userId, query.conversationId);
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const rows = await repo.searchMessages(db, userId, {
    q: query.q,
    conversationId: query.conversationId,
    cursor,
    limit: query.limit,
  });
  const page = toCursorPage(rows, query.limit, (m) => ({ at: m.createdAt.getTime(), id: m.id }));
  return { items: page.items.map(toMessageView), nextCursor: page.nextCursor };
}

export interface SendResult {
  message: MessageView;
  /** False when `clientMessageId` was already used: the stored message is returned instead. */
  created: boolean;
  memberIds: string[];
}

/**
 * Persists a message. Idempotent per `(sender, clientMessageId)`: a retry returns the message
 * stored the first time. The message, the conversation's activity time and the sender's own
 * read mark are written in one batch (a single transaction).
 */
export async function sendMessage(
  db: Database,
  userId: string,
  input: { conversationId: string; clientMessageId: string; content: string },
  now: () => number = Date.now,
): Promise<SendResult> {
  const { conversation: c } = await requireMembership(db, userId, input.conversationId);
  const partner = c.type === 'direct' ? directPartner(c.directKey, userId) : null;
  if (partner && (await isBlockedEitherWay(db, userId, partner))) {
    throw forbidden(BLOCKED_MESSAGE);
  }

  const replay = async (): Promise<SendResult | null> => {
    const existing = await repo.findMessageByClientId(db, userId, input.clientMessageId);
    if (!existing) return null;
    if (existing.conversationId !== input.conversationId) {
      throw validationError('clientMessageId was already used for another conversation');
    }
    return {
      message: toMessageView(existing),
      created: false,
      memberIds: await repo.listMemberIds(db, input.conversationId),
    };
  };

  const earlier = await replay();
  if (earlier) return earlier;

  // Keep per-conversation order strict even when two messages land in the same millisecond.
  const at = new Date(Math.max(now(), (c.lastMessageAt?.getTime() ?? 0) + 1));
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db.insert(message).values({
        id,
        conversationId: input.conversationId,
        senderId: userId,
        content: input.content,
        messageType: 'text',
        clientMessageId: input.clientMessageId,
        createdAt: at,
        updatedAt: at,
      }),
      db
        .update(conversation)
        .set({ lastMessageAt: at, updatedAt: at })
        .where(eq(conversation.id, input.conversationId)),
      db
        .update(conversationMember)
        .set({ lastReadAt: at, lastDeliveredAt: at })
        .where(
          and(
            eq(conversationMember.conversationId, input.conversationId),
            eq(conversationMember.userId, userId),
          ),
        ),
    ]);
  } catch (error) {
    // A concurrent retry with the same clientMessageId committed first.
    if (getConstraintViolation(error) === 'unique') {
      const raced = await replay();
      if (raced) return raced;
    }
    throw error;
  }

  const stored = await repo.findMessage(db, id);
  if (!stored) throw new Error('Message insert was not readable after commit');
  return {
    message: toMessageView(stored),
    created: true,
    memberIds: await repo.listMemberIds(db, input.conversationId),
  };
}

async function requireOwnMessage(db: Database, userId: string, messageId: string) {
  const row = await repo.findMessage(db, messageId);
  if (!row) throw notFound('Message');
  // Non-members get 404 for messages too.
  await requireMembership(db, userId, row.conversationId);
  if (row.senderId !== userId) throw forbidden('Only the sender can change this message');
  return row;
}

export interface MessageChange {
  message: MessageView;
  changed: boolean;
  memberIds: string[];
}

export async function editMessage(
  db: Database,
  userId: string,
  input: { messageId: string; content: string },
): Promise<MessageChange> {
  const row = await requireOwnMessage(db, userId, input.messageId);
  if (row.deletedAt) throw new AppError('CONFLICT', 'Deleted messages cannot be edited', 409);
  const memberIds = await repo.listMemberIds(db, row.conversationId);
  if (row.content === input.content) {
    return { message: toMessageView(row), changed: false, memberIds };
  }
  const at = new Date();
  const [updated] = await db
    .update(message)
    .set({ content: input.content, editedAt: at, updatedAt: at })
    .where(eq(message.id, row.id))
    .returning();
  if (!updated) throw notFound('Message');
  return { message: toMessageView(updated), changed: true, memberIds };
}

/** Soft delete: the row stays for ordering and receipts, the text is erased. Idempotent. */
export async function deleteMessage(
  db: Database,
  userId: string,
  input: { messageId: string },
): Promise<MessageChange> {
  const row = await requireOwnMessage(db, userId, input.messageId);
  const memberIds = await repo.listMemberIds(db, row.conversationId);
  if (row.deletedAt) return { message: toMessageView(row), changed: false, memberIds };
  const at = new Date();
  const [updated] = await db
    .update(message)
    .set({ content: '', deletedAt: at, updatedAt: at })
    .where(eq(message.id, row.id))
    .returning();
  if (!updated) throw notFound('Message');
  return { message: toMessageView(updated), changed: true, memberIds };
}

export interface ReadResult {
  conversationId: string;
  lastReadAt: string | null;
  changed: boolean;
  memberIds: string[];
}

/** Moves the caller's read mark to `messageId` (or the newest message). Never moves it back. */
export async function markRead(
  db: Database,
  userId: string,
  conversationId: string,
  messageId?: string,
): Promise<ReadResult> {
  const { conversation: c, member } = await requireMembership(db, userId, conversationId);
  let target: Date | null = c.lastMessageAt;
  if (messageId) {
    const row = await repo.findMessage(db, messageId);
    if (row?.conversationId !== conversationId) throw notFound('Message');
    target = row.createdAt;
  }
  const memberIds = await repo.listMemberIds(db, conversationId);
  if (!target)
    return { conversationId, lastReadAt: iso(member.lastReadAt), changed: false, memberIds };
  const changed = await repo.advanceReadMark(db, conversationId, userId, target);
  const lastReadAt = changed ? target : member.lastReadAt;
  return { conversationId, lastReadAt: iso(lastReadAt), changed, memberIds };
}

export async function markDelivered(
  db: Database,
  userId: string,
  conversationId: string,
  at: Date,
): Promise<boolean> {
  return repo.advanceDeliveryMark(db, conversationId, userId, at);
}

export interface DeliveryUpdate {
  conversationId: string;
  deliveredAt: string;
  memberIds: string[];
}

/** Called when a user comes online: everything already sent to them is now delivered. */
export async function markAllDelivered(db: Database, userId: string): Promise<DeliveryUpdate[]> {
  const changed = await repo.advanceAllDeliveryMarks(db, userId);
  const members = await repo.membersOf(
    db,
    changed.map((c) => c.conversationId),
  );
  return changed.map((c) => ({
    conversationId: c.conversationId,
    deliveredAt: c.deliveredAt.toISOString(),
    memberIds: members.get(c.conversationId) ?? [],
  }));
}

export function sharedConversationUsers(
  db: Database,
  userId: string,
  candidates: readonly string[],
) {
  return repo.sharedConversationUsers(db, userId, candidates);
}

async function requireGroupOwner(db: Database, userId: string, conversationId: string) {
  const membership = await requireMembership(db, userId, conversationId);
  if (membership.conversation.type !== 'group') {
    throw validationError('Members can only be managed in group conversations');
  }
  return membership;
}

export async function addMembers(
  db: Database,
  userId: string,
  conversationId: string,
  userIds: readonly string[],
): Promise<{ conversation: ConversationView; added: string[]; memberIds: string[] }> {
  const { member } = await requireGroupOwner(db, userId, conversationId);
  if (member.role !== 'owner') throw forbidden('Only the group owner can add people');
  const current = new Set(await repo.listMemberIds(db, conversationId));
  const added = userIds.filter((id) => !current.has(id));
  if (current.size + added.length > GROUP_MAX_MEMBERS) {
    throw validationError(`Groups are limited to ${GROUP_MAX_MEMBERS} people`);
  }
  if (added.length > 0) {
    await requirePeople(db, added);
    const now = new Date();
    await db.batch([
      db
        .insert(conversationMember)
        .values(
          added.map((id) => ({
            conversationId,
            userId: id,
            role: 'member' as const,
            joinedAt: now,
          })),
        )
        .onConflictDoNothing(),
      db.update(conversation).set({ updatedAt: now }).where(eq(conversation.id, conversationId)),
    ]);
  }
  return {
    conversation: await getConversation(db, userId, conversationId),
    added,
    memberIds: await repo.listMemberIds(db, conversationId),
  };
}

/**
 * Removes `targetUserId` from a group. Owners may remove anyone; everyone may leave. When the
 * owner leaves, the longest-standing member becomes owner; the last person out deletes the group.
 */
export async function removeMember(
  db: Database,
  userId: string,
  conversationId: string,
  targetUserId: string,
): Promise<{ remaining: string[]; deleted: boolean }> {
  const { member } = await requireGroupOwner(db, userId, conversationId);
  const leaving = targetUserId === userId;
  if (!leaving && member.role !== 'owner')
    throw forbidden('Only the group owner can remove people');
  const target = await repo.findMembership(db, conversationId, targetUserId);
  if (!target) throw notFound('Member');

  await db
    .delete(conversationMember)
    .where(
      and(
        eq(conversationMember.conversationId, conversationId),
        eq(conversationMember.userId, targetUserId),
      ),
    );
  const remainingMembers = await repo.listMembers(db, [conversationId]);
  if (remainingMembers.length === 0) {
    await db.delete(conversation).where(eq(conversation.id, conversationId));
    return { remaining: [], deleted: true };
  }
  const now = new Date();
  const successor = remainingMembers[0];
  if (
    target.member.role === 'owner' &&
    successor &&
    !remainingMembers.some((m) => m.role === 'owner')
  ) {
    await db
      .update(conversationMember)
      .set({ role: 'owner' })
      .where(
        and(
          eq(conversationMember.conversationId, conversationId),
          eq(conversationMember.userId, successor.userId),
        ),
      );
  }
  await db.update(conversation).set({ updatedAt: now }).where(eq(conversation.id, conversationId));
  return { remaining: remainingMembers.map((m) => m.userId), deleted: false };
}
