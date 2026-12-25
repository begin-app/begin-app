import type { conversation, conversationMember, message } from '@begin/db';
import type { ConversationRole } from '@begin/validators';

export type ConversationRow = typeof conversation.$inferSelect;
export type ConversationMemberRow = typeof conversationMember.$inferSelect;
export type MessageRow = typeof message.$inferSelect;

/** The caller's membership, joined with the conversation it belongs to. */
export interface Membership {
  conversation: ConversationRow;
  member: ConversationMemberRow;
}

export interface MemberWithUser {
  conversationId: string;
  userId: string;
  name: string;
  image: string | null;
  role: ConversationRole;
  joinedAt: Date;
  lastReadAt: Date | null;
  lastDeliveredAt: Date | null;
}

/** A conversation the caller belongs to, with the caller's own membership state. */
export interface ConversationListRow {
  conversation: ConversationRow;
  lastReadAt: Date | null;
  mutedAt: Date | null;
}
