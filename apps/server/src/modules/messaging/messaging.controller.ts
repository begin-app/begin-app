import type { RouteHandler } from '@hono/zod-openapi';
import type { ServerEvent } from '@begin/validators';
import { currentUser, type AppContext, type AppEnv } from '../../lib/context';
import { describeForLog } from '../../lib/errors';
import { cursorPaged, ok } from '../../lib/openapi';
import type {
  addMembersRoute,
  createDirectRoute,
  createGroupRoute,
  getConversationRoute,
  listConversationsRoute,
  listMessagesRoute,
  markReadRoute,
  removeMemberRoute,
  searchMessagesRoute,
} from './messaging.routes';
import * as service from './messaging.service';

/**
 * Pushes a change to connected clients after it was committed. A failed push does not undo
 * the write (clients resynchronise over REST when they reconnect), but it is always logged.
 */
async function broadcast(c: AppContext, userIds: readonly string[], event: ServerEvent) {
  if (userIds.length === 0) return;
  try {
    await c.var.realtime.publish(userIds, event);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'realtime.publish_failed',
        type: event.type,
        requestId: c.get('requestId'),
        ...describeForLog(error),
      }),
    );
  }
}

export const listConversations: RouteHandler<typeof listConversationsRoute, AppEnv> = async (c) => {
  const page = await service.listConversations(c.var.db, currentUser(c).id, c.req.valid('query'));
  return c.json(cursorPaged(page), 200);
};

export const createDirect: RouteHandler<typeof createDirectRoute, AppEnv> = async (c) => {
  const { userId } = c.req.valid('json');
  const { conversation, created } = await service.getOrCreateDirect(
    c.var.db,
    currentUser(c).id,
    userId,
  );
  if (created) {
    await broadcast(
      c,
      conversation.members.map((m) => m.userId),
      {
        type: 'conversation:updated',
        data: { conversationId: conversation.id, reason: 'created' },
      },
    );
    return c.json(ok(conversation), 201);
  }
  return c.json(ok(conversation), 200);
};

export const createGroup: RouteHandler<typeof createGroupRoute, AppEnv> = async (c) => {
  const conversation = await service.createGroup(c.var.db, currentUser(c).id, c.req.valid('json'));
  await broadcast(
    c,
    conversation.members.map((m) => m.userId),
    { type: 'conversation:updated', data: { conversationId: conversation.id, reason: 'created' } },
  );
  return c.json(ok(conversation), 201);
};

export const getConversation: RouteHandler<typeof getConversationRoute, AppEnv> = async (c) => {
  const { conversationId } = c.req.valid('param');
  return c.json(
    ok(await service.getConversation(c.var.db, currentUser(c).id, conversationId)),
    200,
  );
};

export const listMessages: RouteHandler<typeof listMessagesRoute, AppEnv> = async (c) => {
  const { conversationId } = c.req.valid('param');
  const page = await service.listMessages(
    c.var.db,
    currentUser(c).id,
    conversationId,
    c.req.valid('query'),
  );
  return c.json(cursorPaged(page), 200);
};

export const markRead: RouteHandler<typeof markReadRoute, AppEnv> = async (c) => {
  const { conversationId } = c.req.valid('param');
  const userId = currentUser(c).id;
  const result = await service.markRead(
    c.var.db,
    userId,
    conversationId,
    c.req.valid('json').messageId,
  );
  if (result.changed && result.lastReadAt) {
    await broadcast(c, result.memberIds, {
      type: 'message:read',
      data: { conversationId, userId, lastReadAt: result.lastReadAt },
    });
  }
  return c.json(ok({ conversationId, lastReadAt: result.lastReadAt }), 200);
};

export const addMembers: RouteHandler<typeof addMembersRoute, AppEnv> = async (c) => {
  const { conversationId } = c.req.valid('param');
  const result = await service.addMembers(
    c.var.db,
    currentUser(c).id,
    conversationId,
    c.req.valid('json').userIds,
  );
  if (result.added.length > 0) {
    await broadcast(c, result.memberIds, {
      type: 'conversation:updated',
      data: { conversationId, reason: 'members_added' },
    });
  }
  return c.json(ok(result.conversation), 200);
};

export const removeMember: RouteHandler<typeof removeMemberRoute, AppEnv> = async (c) => {
  const { conversationId, userId: target } = c.req.valid('param');
  const result = await service.removeMember(c.var.db, currentUser(c).id, conversationId, target);
  await broadcast(c, [target], {
    type: 'conversation:updated',
    data: { conversationId, reason: 'removed' },
  });
  await broadcast(c, result.remaining, {
    type: 'conversation:updated',
    data: { conversationId, reason: 'member_removed' },
  });
  return c.json(ok({ removed: true as const, conversationDeleted: result.deleted }), 200);
};

export const searchMessages: RouteHandler<typeof searchMessagesRoute, AppEnv> = async (c) => {
  const page = await service.searchMessages(c.var.db, currentUser(c).id, c.req.valid('query'));
  return c.json(cursorPaged(page), 200);
};
