/**
 * Direct and group messaging.
 *
 * - Read and delivery state is kept per member as high-water marks (`lastReadAt`,
 *   `lastDeliveredAt`) instead of one row per message and recipient, so marking a
 *   conversation read is a single conditional UPDATE however many messages it covers.
 * - A direct conversation stores `directKey` (both user ids, sorted, joined by ":"). Its
 *   unique index guarantees one direct conversation per pair, even under concurrent creates.
 * - `(senderId, clientMessageId)` is unique, so a retried send never creates a duplicate.
 * - Deleting a message is a soft delete: `deletedAt` is set and `content` is cleared.
 */
import { index, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { CONVERSATION_ROLES, CONVERSATION_TYPES, MESSAGE_TYPES } from '@begin/validators/enums';
import { createdAt, id, timestamp, updatedAt } from './_shared';
import { user } from './auth';

export const conversation = sqliteTable(
  'conversation',
  {
    id: id(),
    type: text('type', { enum: CONVERSATION_TYPES }).notNull(),
    /** Groups only; direct conversations are named after the other member. */
    name: text('name'),
    directKey: text('direct_key'),
    createdById: text('created_by_id').references(() => user.id, { onDelete: 'set null' }),
    lastMessageAt: timestamp('last_message_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('conversation_direct_key_uq').on(t.directKey),
    index('conversation_last_message_idx').on(t.lastMessageAt),
  ],
);

export const conversationMember = sqliteTable(
  'conversation_member',
  {
    id: id(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversation.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: CONVERSATION_ROLES }).notNull().default('member'),
    joinedAt: timestamp('joined_at')
      .notNull()
      .$defaultFn(() => new Date()),
    lastReadAt: timestamp('last_read_at'),
    lastDeliveredAt: timestamp('last_delivered_at'),
    mutedAt: timestamp('muted_at'),
  },
  (t) => [
    uniqueIndex('conversation_member_conversation_user_uq').on(t.conversationId, t.userId),
    index('conversation_member_user_idx').on(t.userId),
  ],
);

export const message = sqliteTable(
  'message',
  {
    id: id(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversation.id, { onDelete: 'cascade' }),
    /** Null only when the sender's account was deleted; the message stays in history. */
    senderId: text('sender_id').references(() => user.id, { onDelete: 'set null' }),
    content: text('content').notNull(),
    messageType: text('message_type', { enum: MESSAGE_TYPES }).notNull().default('text'),
    clientMessageId: text('client_message_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    editedAt: timestamp('edited_at'),
    deletedAt: timestamp('deleted_at'),
  },
  (t) => [
    index('message_conversation_created_idx').on(t.conversationId, t.createdAt, t.id),
    // SQLite treats NULLs as distinct, so rows without a client id never collide.
    uniqueIndex('message_sender_client_id_uq').on(t.senderId, t.clientMessageId),
  ],
);
