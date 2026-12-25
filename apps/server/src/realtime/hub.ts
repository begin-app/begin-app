/**
 * The realtime hub: owns the open WebSocket connections of one server instance and speaks
 * the protocol defined in `@begin/validators` (messaging.ts).
 *
 * It is runtime-agnostic. A runtime adapter (the Durable Object in production, the `ws`
 * adapter locally and in tests) hands it sockets with an identity that was verified during
 * the HTTP upgrade, forwards each inbound frame to `receive`, and reports closes to `close`.
 *
 * Guarantees:
 * - Every frame is size-checked, rate-limited, JSON-parsed and schema-validated before use.
 * - The acting user is always the connection's identity, never a value from the payload.
 * - Conversation access is checked against the database for every operation that reads
 *   or writes conversation data, and for joining a conversation's live channel.
 * - Events are broadcast only after the database write they describe has committed.
 * - Frames from one connection are handled in order, one at a time.
 * - Sessions are re-checked periodically; an expired or revoked session closes the socket.
 */
import { session, type Database } from '@begin/db';
import {
  clientEventSchema,
  HEARTBEAT_INTERVAL_MS,
  REALTIME_CLOSE_CODES,
  REALTIME_MAX_FRAME_BYTES,
  TYPING_TTL_MS,
  type ClientEvent,
  type RealtimeErrorCode,
  type ServerEvent,
} from '@begin/validators';
import { eq } from 'drizzle-orm';
import { AppError, describeForLog, type ErrorCode } from '../lib/errors';
import * as messaging from '../modules/messaging/messaging.service';
import { TokenBucket } from './token-bucket';
import type { ConnectionIdentity, RealtimeSocket } from './types';

export interface HubLogger {
  (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>): void;
}

export interface HubOptions {
  /** Returns the database client. Called per operation, so adapters may create it lazily. */
  getDb: () => Database;
  now?: () => number;
  log?: HubLogger;
  typingTtlMs?: number;
  /** Connections with no inbound frame for this long are closed. */
  staleAfterMs?: number;
  sweepIntervalMs?: number;
  /** How often a connection's session is re-read from the database. */
  sessionRecheckMs?: number;
  maxConnectionsPerUser?: number;
  /** Every inbound frame. */
  rateLimit?: { capacity: number; refillPerSecond: number };
  /** Additionally applied to message:send / message:edit / message:delete. */
  messageRateLimit?: { capacity: number; refillPerSecond: number };
  /** Rejected frames (invalid or over the limit) tolerated before the socket is closed. */
  maxViolations?: number;
}

interface Connection {
  id: string;
  identity: ConnectionIdentity;
  socket: RealtimeSocket;
  openedAt: number;
  lastSeenAt: number;
  sessionCheckedAt: number;
  joined: Set<string>;
  watching: Set<string>;
  frames: TokenBucket;
  writes: TokenBucket;
  violations: number;
  /** Serialises this connection's frames. */
  queue: Promise<void>;
  closed: boolean;
}

interface TypingState {
  timer: ReturnType<typeof setTimeout>;
  expiresAt: number;
}

const APP_TO_REALTIME_CODE: Record<ErrorCode, RealtimeErrorCode> = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RESOURCE_NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'VALIDATION_ERROR',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_SERVER_ERROR: 'INTERNAL_ERROR',
};

const WRITE_EVENTS = new Set<ClientEvent['type']>([
  'message:send',
  'message:edit',
  'message:delete',
]);

const defaultLog: HubLogger = (level, event, fields) => {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
};

/** Byte length of a string in UTF-8 without allocating an encoder per frame. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** Pulls `ref` out of a frame that failed validation, so the error can still be correlated. */
function refOf(value: unknown): string | undefined {
  if (value && typeof value === 'object' && 'ref' in value) {
    const ref = value.ref;
    if (typeof ref === 'string' && ref.length > 0 && ref.length <= 64) return ref;
  }
  return undefined;
}

export class RealtimeHub {
  private readonly connections = new Map<string, Connection>();
  private readonly byUser = new Map<string, Set<Connection>>();
  /** conversationId → connections that joined its live channel. */
  private readonly rooms = new Map<string, Set<Connection>>();
  /** watched userId → connections subscribed to that user's presence. */
  private readonly watchers = new Map<string, Set<Connection>>();
  /** `${conversationId} ${userId}` → typing expiry. */
  private readonly typing = new Map<string, TypingState>();
  /** userId → when their last connection closed (this instance's memory only). */
  private readonly lastSeen = new Map<string, number>();
  private sweeper: ReturnType<typeof setInterval> | null = null;

  private readonly now: () => number;
  private readonly log: HubLogger;
  private readonly typingTtlMs: number;
  private readonly staleAfterMs: number;
  private readonly sweepIntervalMs: number;
  private readonly sessionRecheckMs: number;
  private readonly maxConnectionsPerUser: number;
  private readonly rateLimit: { capacity: number; refillPerSecond: number };
  private readonly messageRateLimit: { capacity: number; refillPerSecond: number };
  private readonly maxViolations: number;

  constructor(private readonly options: HubOptions) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? defaultLog;
    this.typingTtlMs = options.typingTtlMs ?? TYPING_TTL_MS;
    this.staleAfterMs = options.staleAfterMs ?? HEARTBEAT_INTERVAL_MS * 2.5;
    this.sweepIntervalMs = options.sweepIntervalMs ?? 15_000;
    this.sessionRecheckMs = options.sessionRecheckMs ?? 60_000;
    this.maxConnectionsPerUser = options.maxConnectionsPerUser ?? 10;
    this.rateLimit = options.rateLimit ?? { capacity: 40, refillPerSecond: 10 };
    this.messageRateLimit = options.messageRateLimit ?? { capacity: 20, refillPerSecond: 2 };
    this.maxViolations = options.maxViolations ?? 20;
  }

  // -------------------------------------------------------------------------------------
  // Connection lifecycle
  // -------------------------------------------------------------------------------------

  /**
   * Registers an authenticated socket and returns its connection id. Work that follows
   * (delivery receipts for messages sent while the user was away) is queued ahead of the
   * connection's first frame. Returns null (and closes the socket) when the user already
   * has the maximum number of connections open.
   */
  open(socket: RealtimeSocket, identity: ConnectionIdentity): string | null {
    const now = this.now();
    const existing = this.byUser.get(identity.userId);
    if (existing && existing.size >= this.maxConnectionsPerUser) {
      socket.close(REALTIME_CLOSE_CODES.policyViolation, 'Too many open connections');
      this.log('warn', 'realtime.connection_rejected', { reason: 'max_connections' });
      return null;
    }
    const conn: Connection = {
      id: crypto.randomUUID(),
      identity,
      socket,
      openedAt: now,
      lastSeenAt: now,
      sessionCheckedAt: now,
      joined: new Set(),
      watching: new Set(),
      frames: new TokenBucket(this.rateLimit.capacity, this.rateLimit.refillPerSecond, now),
      writes: new TokenBucket(
        this.messageRateLimit.capacity,
        this.messageRateLimit.refillPerSecond,
        now,
      ),
      violations: 0,
      queue: Promise.resolve(),
      closed: false,
    };
    this.connections.set(conn.id, conn);
    const set = existing ?? new Set<Connection>();
    set.add(conn);
    this.byUser.set(identity.userId, set);
    if (set.size === 1) {
      this.lastSeen.delete(identity.userId);
      this.toWatchers(identity.userId, {
        type: 'presence:online',
        data: { userId: identity.userId },
      });
    }
    this.ensureSweeper();
    conn.queue = this.deliverPending(identity.userId);
    return conn.id;
  }

  /** Called by the adapter when the socket closed, for whatever reason. Idempotent. */
  close(connectionId: string): void {
    const conn = this.connections.get(connectionId);
    if (!conn) return;
    conn.closed = true;
    this.connections.delete(conn.id);
    for (const conversationId of conn.joined) this.rooms.get(conversationId)?.delete(conn);
    for (const userId of conn.watching) {
      const set = this.watchers.get(userId);
      set?.delete(conn);
      if (set?.size === 0) this.watchers.delete(userId);
    }
    const { userId } = conn.identity;
    const set = this.byUser.get(userId);
    set?.delete(conn);
    if (!set || set.size === 0) {
      this.byUser.delete(userId);
      // Presence goes offline only when the user's last connection closes.
      const at = this.now();
      this.lastSeen.set(userId, at);
      this.stopAllTyping(userId);
      this.toWatchers(userId, {
        type: 'presence:offline',
        data: { userId, lastSeenAt: new Date(at).toISOString() },
      });
    }
    if (this.connections.size === 0) this.stopSweeper();
  }

  /** Closes every connection (for shutdown). */
  shutdown(reason = 'Server shutting down'): void {
    for (const conn of [...this.connections.values()]) {
      this.terminate(conn, REALTIME_CLOSE_CODES.goingAway, reason);
    }
    for (const state of this.typing.values()) clearTimeout(state.timer);
    this.typing.clear();
    this.stopSweeper();
  }

  isOnline(userId: string): boolean {
    return (this.byUser.get(userId)?.size ?? 0) > 0;
  }

  stats(): { connections: number; users: number } {
    return { connections: this.connections.size, users: this.byUser.size };
  }

  /** Resolves when every queued frame has been handled. For tests and graceful shutdown. */
  async idle(): Promise<void> {
    await Promise.all([...this.connections.values()].map((c) => c.queue));
  }

  // -------------------------------------------------------------------------------------
  // Inbound frames
  // -------------------------------------------------------------------------------------

  receive(connectionId: string, frame: string | ArrayBuffer | ArrayBufferView): Promise<void> {
    const conn = this.connections.get(connectionId);
    if (!conn) return Promise.resolve();
    conn.lastSeenAt = this.now();
    conn.queue = conn.queue.then(() => this.handleFrame(conn, frame));
    return conn.queue;
  }

  private async handleFrame(conn: Connection, frame: string | ArrayBuffer | ArrayBufferView) {
    if (conn.closed) return;
    if (typeof frame !== 'string') {
      this.reject(conn, 'VALIDATION_ERROR', 'Binary frames are not supported');
      return;
    }
    if (utf8Length(frame) > REALTIME_MAX_FRAME_BYTES) {
      this.reject(
        conn,
        'PAYLOAD_TOO_LARGE',
        `Frames are limited to ${REALTIME_MAX_FRAME_BYTES} bytes`,
      );
      return;
    }
    const now = this.now();
    if (!conn.frames.take(now)) {
      this.reject(conn, 'RATE_LIMITED', 'Too many events, slow down');
      return;
    }
    if (!(await this.sessionStillValid(conn))) return;

    let raw: unknown;
    try {
      raw = JSON.parse(frame);
    } catch {
      this.reject(conn, 'VALIDATION_ERROR', 'Frames must be JSON');
      return;
    }
    const parsed = clientEventSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.length ? ` (${issue.path.join('.')})` : '';
      this.reject(
        conn,
        'VALIDATION_ERROR',
        `${issue?.message ?? 'Invalid event'}${where}`,
        refOf(raw),
      );
      return;
    }
    const event = parsed.data;
    if (WRITE_EVENTS.has(event.type) && !conn.writes.take(now)) {
      this.reject(conn, 'RATE_LIMITED', 'You are sending messages too quickly', event.ref);
      return;
    }

    try {
      await this.dispatch(conn, event);
    } catch (error) {
      if (error instanceof AppError) {
        this.send(conn, {
          type: 'error',
          data: { code: APP_TO_REALTIME_CODE[error.code], message: error.message, ref: event.ref },
        });
        return;
      }
      // Log the failure class only: never message content, SQL parameters, tokens or cookies.
      this.log('error', 'realtime.event_failed', {
        type: event.type,
        ...describeForLog(error),
      });
      this.send(conn, {
        type: 'error',
        data: { code: 'INTERNAL_ERROR', message: 'Something went wrong', ref: event.ref },
      });
    }
  }

  private async dispatch(conn: Connection, event: ClientEvent): Promise<void> {
    // Heartbeats never touch the database.
    if (event.type === 'ping') {
      this.send(conn, { type: 'pong', data: { at: new Date(this.now()).toISOString() } });
      return;
    }
    const db = this.options.getDb();
    const userId = conn.identity.userId;
    switch (event.type) {
      case 'message:send': {
        const result = await messaging.sendMessage(db, userId, event.data, this.now);
        if (!result.created) {
          // A retry: acknowledge to this connection only, never re-broadcast.
          this.send(conn, { type: 'message:created', data: { message: result.message } });
          return;
        }
        this.stopTyping(event.data.conversationId, userId);
        this.publish(result.memberIds, {
          type: 'message:created',
          data: { message: result.message },
        });
        await this.markDeliveredToOnline(
          result.message.conversationId,
          result.message.createdAt,
          userId,
          result.memberIds,
        );
        return;
      }

      case 'message:edit': {
        const result = await messaging.editMessage(db, userId, event.data);
        if (result.changed) {
          this.publish(result.memberIds, {
            type: 'message:updated',
            data: { message: result.message },
          });
        } else {
          this.send(conn, { type: 'message:updated', data: { message: result.message } });
        }
        return;
      }

      case 'message:delete': {
        const result = await messaging.deleteMessage(db, userId, event.data);
        if (result.changed) {
          this.publish(result.memberIds, {
            type: 'message:deleted',
            data: { message: result.message },
          });
        } else {
          this.send(conn, { type: 'message:deleted', data: { message: result.message } });
        }
        return;
      }

      case 'message:read': {
        const result = await messaging.markRead(
          db,
          userId,
          event.data.conversationId,
          event.data.messageId,
        );
        if (result.changed && result.lastReadAt) {
          this.publish(result.memberIds, {
            type: 'message:read',
            data: { conversationId: result.conversationId, userId, lastReadAt: result.lastReadAt },
          });
        }
        return;
      }

      case 'conversation:join':
        await this.join(conn, event.data.conversationId);
        return;

      case 'conversation:leave':
        this.leave(conn, event.data.conversationId);
        return;

      case 'typing:start':
        await this.join(conn, event.data.conversationId);
        this.startTyping(event.data.conversationId, userId);
        return;

      case 'typing:stop':
        if (conn.joined.has(event.data.conversationId)) {
          this.stopTyping(event.data.conversationId, userId);
        }
        return;

      case 'presence:subscribe':
        await this.subscribePresence(conn, event.data.userIds);
        return;
    }
  }

  // -------------------------------------------------------------------------------------
  // Broadcast
  // -------------------------------------------------------------------------------------

  /**
   * Sends `event` to every open connection of each user. Also applies membership changes
   * to live state: a user removed from a conversation leaves its channel immediately.
   */
  publish(userIds: readonly string[], event: ServerEvent): void {
    if (event.type === 'conversation:updated' && event.data.reason === 'removed') {
      for (const userId of userIds) {
        for (const conn of this.byUser.get(userId) ?? []) {
          this.leave(conn, event.data.conversationId);
        }
      }
    }
    const frame = JSON.stringify(event);
    for (const userId of new Set(userIds)) {
      for (const conn of this.byUser.get(userId) ?? []) this.sendFrame(conn, frame);
    }
  }

  private toRoom(conversationId: string, event: ServerEvent, exceptUserId?: string) {
    const frame = JSON.stringify(event);
    for (const conn of this.rooms.get(conversationId) ?? []) {
      if (conn.identity.userId !== exceptUserId) this.sendFrame(conn, frame);
    }
  }

  private toWatchers(userId: string, event: ServerEvent) {
    const frame = JSON.stringify(event);
    for (const conn of this.watchers.get(userId) ?? []) this.sendFrame(conn, frame);
  }

  private send(conn: Connection, event: ServerEvent) {
    this.sendFrame(conn, JSON.stringify(event));
  }

  private sendFrame(conn: Connection, frame: string) {
    if (conn.closed) return;
    try {
      conn.socket.send(frame);
    } catch (error) {
      // The socket died under us; drop it so state stays consistent.
      this.log('warn', 'realtime.send_failed', {
        ...describeForLog(error),
      });
      this.close(conn.id);
    }
  }

  // -------------------------------------------------------------------------------------
  // Rooms, typing, presence, delivery
  // -------------------------------------------------------------------------------------

  private async join(conn: Connection, conversationId: string) {
    if (conn.joined.has(conversationId)) return;
    await messaging.requireMembership(this.options.getDb(), conn.identity.userId, conversationId);
    if (conn.closed) return;
    conn.joined.add(conversationId);
    const room = this.rooms.get(conversationId) ?? new Set<Connection>();
    room.add(conn);
    this.rooms.set(conversationId, room);
    // Show the newcomer who is typing right now.
    for (const [key, state] of this.typing) {
      const [convId, typer] = key.split(' ');
      if (convId === conversationId && typer && typer !== conn.identity.userId) {
        this.send(conn, {
          type: 'typing:started',
          data: {
            conversationId,
            userId: typer,
            expiresAt: new Date(state.expiresAt).toISOString(),
          },
        });
      }
    }
  }

  private leave(conn: Connection, conversationId: string) {
    if (!conn.joined.delete(conversationId)) return;
    const room = this.rooms.get(conversationId);
    room?.delete(conn);
    if (room?.size === 0) this.rooms.delete(conversationId);
    const stillThere = [...(this.byUser.get(conn.identity.userId) ?? [])].some((c) =>
      c.joined.has(conversationId),
    );
    if (!stillThere) this.stopTyping(conversationId, conn.identity.userId);
  }

  private startTyping(conversationId: string, userId: string) {
    const key = `${conversationId} ${userId}`;
    const previous = this.typing.get(key);
    if (previous) clearTimeout(previous.timer);
    const expiresAt = this.now() + this.typingTtlMs;
    const timer = setTimeout(() => {
      this.stopTyping(conversationId, userId);
    }, this.typingTtlMs);
    this.typing.set(key, { timer, expiresAt });
    this.toRoom(
      conversationId,
      {
        type: 'typing:started',
        data: { conversationId, userId, expiresAt: new Date(expiresAt).toISOString() },
      },
      userId,
    );
  }

  private stopTyping(conversationId: string, userId: string) {
    const key = `${conversationId} ${userId}`;
    const state = this.typing.get(key);
    if (!state) return;
    clearTimeout(state.timer);
    this.typing.delete(key);
    this.toRoom(
      conversationId,
      { type: 'typing:stopped', data: { conversationId, userId } },
      userId,
    );
  }

  private stopAllTyping(userId: string) {
    for (const key of [...this.typing.keys()]) {
      const [conversationId, typer] = key.split(' ');
      if (conversationId && typer === userId) this.stopTyping(conversationId, userId);
    }
  }

  private async subscribePresence(conn: Connection, userIds: readonly string[]) {
    const requested = [...new Set(userIds)];
    const others = requested.filter((id) => id !== conn.identity.userId);
    const allowed = new Set(
      await messaging.sharedConversationUsers(this.options.getDb(), conn.identity.userId, others),
    );
    if (conn.closed) return;
    allowed.add(conn.identity.userId);
    for (const userId of requested) {
      if (!allowed.has(userId)) continue;
      conn.watching.add(userId);
      const set = this.watchers.get(userId) ?? new Set<Connection>();
      set.add(conn);
      this.watchers.set(userId, set);
      const lastSeen = this.lastSeen.get(userId);
      this.send(
        conn,
        this.isOnline(userId)
          ? { type: 'presence:online', data: { userId } }
          : {
              type: 'presence:offline',
              data: { userId, lastSeenAt: lastSeen ? new Date(lastSeen).toISOString() : null },
            },
      );
    }
    const denied = requested.filter((id) => !allowed.has(id));
    if (denied.length > 0) {
      this.send(conn, {
        type: 'error',
        data: {
          code: 'FORBIDDEN',
          message: `Presence is only shared between people in a conversation (${denied.length} skipped)`,
        },
      });
    }
  }

  /** After a message is stored and broadcast: recipients with an open connection have it. */
  private async markDeliveredToOnline(
    conversationId: string,
    createdAt: string,
    senderId: string,
    memberIds: readonly string[],
  ) {
    const at = new Date(createdAt);
    const db = this.options.getDb();
    for (const userId of memberIds) {
      if (userId === senderId || !this.isOnline(userId)) continue;
      if (await messaging.markDelivered(db, userId, conversationId, at)) {
        this.publish(memberIds, {
          type: 'message:delivered',
          data: { conversationId, userId, deliveredAt: createdAt },
        });
      }
    }
  }

  /** When a user connects, messages sent while they were away become delivered. */
  private async deliverPending(userId: string): Promise<void> {
    try {
      const updates = await messaging.markAllDelivered(this.options.getDb(), userId);
      for (const update of updates) {
        this.publish(update.memberIds, {
          type: 'message:delivered',
          data: { conversationId: update.conversationId, userId, deliveredAt: update.deliveredAt },
        });
      }
    } catch (error) {
      this.log('error', 'realtime.delivery_update_failed', {
        ...describeForLog(error),
      });
    }
  }

  // -------------------------------------------------------------------------------------
  // Session checks, abuse handling and the stale-connection sweep
  // -------------------------------------------------------------------------------------

  private async sessionStillValid(conn: Connection): Promise<boolean> {
    const now = this.now();
    if (now >= conn.identity.sessionExpiresAt) {
      this.expire(conn);
      return false;
    }
    if (now - conn.sessionCheckedAt < this.sessionRecheckMs) return true;
    conn.sessionCheckedAt = now;
    const [row] = await this.options
      .getDb()
      .select({ userId: session.userId, expiresAt: session.expiresAt })
      .from(session)
      .where(eq(session.id, conn.identity.sessionId))
      .limit(1);
    if (row?.userId !== conn.identity.userId || row.expiresAt.getTime() <= now) {
      this.expire(conn);
      return false;
    }
    // Better Auth extends sessions as they are used; follow the new expiry.
    conn.identity = { ...conn.identity, sessionExpiresAt: row.expiresAt.getTime() };
    return true;
  }

  private expire(conn: Connection) {
    this.send(conn, {
      type: 'error',
      data: { code: 'SESSION_EXPIRED', message: 'Your session has ended. Sign in again.' },
    });
    this.terminate(conn, REALTIME_CLOSE_CODES.sessionExpired, 'Session expired');
  }

  private reject(conn: Connection, code: RealtimeErrorCode, message: string, ref?: string) {
    this.send(conn, { type: 'error', data: { code, message, ...(ref ? { ref } : {}) } });
    conn.violations += 1;
    if (conn.violations > this.maxViolations) {
      this.log('warn', 'realtime.connection_closed', { reason: 'violations' });
      this.terminate(conn, REALTIME_CLOSE_CODES.abuse, 'Too many invalid or excessive events');
    }
  }

  private terminate(conn: Connection, code: number, reason: string) {
    if (conn.closed) return;
    try {
      conn.socket.close(code, reason);
    } catch {
      // Already closed by the peer; state is cleaned up below either way.
    }
    this.close(conn.id);
  }

  /** Closes connections that stopped sending heartbeats or whose session has expired. */
  sweep(): void {
    const now = this.now();
    for (const conn of [...this.connections.values()]) {
      if (now >= conn.identity.sessionExpiresAt) this.expire(conn);
      else if (now - conn.lastSeenAt > this.staleAfterMs) {
        this.terminate(conn, REALTIME_CLOSE_CODES.stale, 'Connection timed out');
      }
    }
  }

  private ensureSweeper() {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      this.sweep();
    }, this.sweepIntervalMs);
  }

  private stopSweeper() {
    if (!this.sweeper) return;
    clearInterval(this.sweeper);
    this.sweeper = null;
  }
}
