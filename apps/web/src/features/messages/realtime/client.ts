/**
 * The browser side of the realtime protocol: one WebSocket per tab, owned by
 * RealtimeProvider. Framework-free so it can be tested without React.
 *
 * - Reconnects with exponential backoff and jitter, and waits for the browser to come back
 *   online instead of retrying while offline.
 * - When a connection fails before opening, or the server closes it for an expired
 *   session, it asks `checkSession` (a REST call) whether the user is still signed in, and
 *   stops with status `unauthorized` if not, instead of retrying forever.
 * - Remembers joined conversations and presence subscriptions and restores them on reconnect.
 * - Queues outgoing messages while disconnected (typing indicators are dropped instead) and
 *   sends them once connected. Message sends are idempotent on the server, so a message
 *   that was sent just before a drop and is sent again is stored once.
 * - Validates every inbound event against the shared schema; anything else is ignored.
 */
import {
  clientEventSchema,
  HEARTBEAT_INTERVAL_MS,
  REALTIME_CLOSE_CODES,
  serverEventSchema,
  type ClientEvent,
  type ServerEvent,
} from '@begin/validators';

export type ConnectionStatus =
  'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'unauthorized' | 'closed';

/** The subset of the browser WebSocket the client uses (so tests can supply their own). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
}

export interface RealtimeClientOptions {
  url: string;
  /** Resolves true while the session is valid. Rejections are treated as "unknown, retry". */
  checkSession: () => Promise<boolean>;
  createSocket?: (url: string) => SocketLike;
  isOnline?: () => boolean;
  random?: () => number;
  timers?: Timers;
  baseDelayMs?: number;
  maxDelayMs?: number;
  heartbeatMs?: number;
  maxQueue?: number;
}

const OPEN = 1;

/**
 * Exponential backoff with "equal jitter": half the window is fixed, half random, so
 * clients that dropped together do not reconnect together.
 */
export function backoffDelay(attempt: number, random: () => number, baseMs: number, maxMs: number) {
  const window = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(window / 2 + random() * (window / 2));
}

const browserTimers: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => {
    globalThis.clearTimeout(id as ReturnType<typeof globalThis.setTimeout>);
  },
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (id) => {
    globalThis.clearInterval(id as ReturnType<typeof globalThis.setInterval>);
  },
};

export class RealtimeClient {
  status: ConnectionStatus = 'idle';
  private socket: SocketLike | null = null;
  private opened = false;
  private everConnected = false;
  private attempt = 0;
  private retryTimer: unknown = null;
  private heartbeat: unknown = null;
  private stopped = false;
  private readonly queue: ClientEvent[] = [];
  private readonly rooms = new Set<string>();
  private readonly presence = new Set<string>();
  private readonly eventListeners = new Set<(event: ServerEvent) => void>();
  private readonly statusListeners = new Set<(status: ConnectionStatus) => void>();
  private readonly openListeners = new Set<(reconnected: boolean) => void>();

  private readonly createSocket: (url: string) => SocketLike;
  private readonly isOnline: () => boolean;
  private readonly random: () => number;
  private readonly timers: Timers;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly heartbeatMs: number;
  private readonly maxQueue: number;

  constructor(private readonly options: RealtimeClientOptions) {
    this.createSocket = options.createSocket ?? ((url) => new WebSocket(url) as SocketLike);
    this.isOnline = options.isOnline ?? (() => navigator.onLine);
    this.random = options.random ?? Math.random;
    this.timers = options.timers ?? browserTimers;
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_INTERVAL_MS;
    this.maxQueue = options.maxQueue ?? 100;
  }

  // ---------------------------------------------------------------------------------------
  // Subscriptions

  onEvent(listener: (event: ServerEvent) => void) {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  onStatus(listener: (status: ConnectionStatus) => void) {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /** Called on every successful open; `reconnected` is true after the first. */
  onOpen(listener: (reconnected: boolean) => void) {
    this.openListeners.add(listener);
    return () => {
      this.openListeners.delete(listener);
    };
  }

  // ---------------------------------------------------------------------------------------
  // Lifecycle

  start() {
    if (this.stopped || this.socket) return;
    this.connect();
  }

  /** Permanently closes the client (logout, unmount). */
  stop() {
    this.stopped = true;
    this.clearRetry();
    this.stopHeartbeat();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.close(REALTIME_CLOSE_CODES.normal, 'Client closed');
    }
    this.queue.length = 0;
    this.setStatus('closed');
  }

  /**
   * The browser reports it went offline: drop the socket now (a dead network would only
   * time it out later) and stop retrying until `reconnectNow` is called when it is back.
   */
  wentOffline() {
    if (this.stopped || this.status === 'unauthorized') return;
    this.clearRetry();
    this.stopHeartbeat();
    const socket = this.socket;
    this.socket = null;
    this.opened = false;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      // Browsers only let clients close with 1000 or 3000–4999.
      socket.close(REALTIME_CLOSE_CODES.normal, 'Browser offline');
    }
    this.setStatus('offline');
  }

  /** The browser is back online (or the user asked to retry): reconnect right away. */
  reconnectNow() {
    if (this.stopped || this.socket) return;
    this.clearRetry();
    this.attempt = 0;
    this.connect();
  }

  // ---------------------------------------------------------------------------------------
  // Outgoing

  /**
   * Sends an event, or queues it while disconnected. Typing indicators are only worth
   * sending live, so they are dropped instead of queued. Returns what happened.
   */
  send(event: ClientEvent): 'sent' | 'queued' | 'dropped' {
    const parsed = clientEventSchema.parse(event);
    if (this.stopped) return 'dropped';
    if (this.socket?.readyState === OPEN && this.opened) {
      this.socket.send(JSON.stringify(parsed));
      return 'sent';
    }
    if (parsed.type === 'typing:start' || parsed.type === 'typing:stop' || parsed.type === 'ping') {
      return 'dropped';
    }
    // Joins and presence are restored from state on open; no need to queue them.
    if (parsed.type === 'conversation:join' || parsed.type === 'conversation:leave')
      return 'queued';
    if (parsed.type === 'presence:subscribe') return 'queued';
    if (this.queue.length >= this.maxQueue) this.queue.shift();
    this.queue.push(parsed);
    return 'queued';
  }

  join(conversationId: string) {
    this.rooms.add(conversationId);
    this.send({ type: 'conversation:join', data: { conversationId } });
  }

  leave(conversationId: string) {
    if (!this.rooms.delete(conversationId)) return;
    this.send({ type: 'conversation:leave', data: { conversationId } });
  }

  watchPresence(userIds: readonly string[]) {
    const fresh = userIds.filter((id) => !this.presence.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) this.presence.add(id);
    this.send({ type: 'presence:subscribe', data: { userIds: fresh.slice(0, 200) } });
  }

  // ---------------------------------------------------------------------------------------
  // Internals

  private setStatus(status: ConnectionStatus) {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }

  private connect() {
    if (this.stopped) return;
    if (!this.isOnline()) {
      this.setStatus('offline');
      return;
    }
    this.setStatus(this.everConnected || this.attempt > 0 ? 'reconnecting' : 'connecting');
    this.opened = false;
    let socket: SocketLike;
    try {
      socket = this.createSocket(this.options.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.handleOpen();
    };
    socket.onmessage = (event) => {
      this.handleMessage(event.data);
    };
    socket.onclose = (event) => {
      this.handleClose(event.code);
    };
    // Errors are always followed by a close event, which drives recovery.
    socket.onerror = () => undefined;
  }

  private handleOpen() {
    const socket = this.socket;
    if (!socket) return;
    this.opened = true;
    this.attempt = 0;
    const reconnected = this.everConnected;
    this.everConnected = true;
    this.startHeartbeat();
    if (this.rooms.size > 0) {
      for (const conversationId of this.rooms) {
        socket.send(JSON.stringify({ type: 'conversation:join', data: { conversationId } }));
      }
    }
    if (this.presence.size > 0) {
      const ids = [...this.presence];
      for (let i = 0; i < ids.length; i += 200) {
        socket.send(
          JSON.stringify({ type: 'presence:subscribe', data: { userIds: ids.slice(i, i + 200) } }),
        );
      }
    }
    for (const event of this.queue.splice(0)) socket.send(JSON.stringify(event));
    this.setStatus('connected');
    for (const listener of this.openListeners) listener(reconnected);
  }

  private handleMessage(data: unknown) {
    if (typeof data !== 'string') return;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = serverEventSchema.safeParse(raw);
    if (!parsed.success) return;
    for (const listener of this.eventListeners) listener(parsed.data);
  }

  private handleClose(code: number) {
    const wasOpen = this.opened;
    this.socket = null;
    this.opened = false;
    this.stopHeartbeat();
    if (this.stopped) return;
    // A handshake that never opened may be a 401; an explicit 4401 certainly is.
    if (code === REALTIME_CLOSE_CODES.sessionExpired || !wasOpen) {
      this.setStatus('reconnecting');
      this.options.checkSession().then(
        (valid) => {
          if (this.stopped) return;
          if (valid) this.scheduleRetry();
          else this.setStatus('unauthorized');
        },
        () => {
          this.scheduleRetry();
        },
      );
      return;
    }
    this.scheduleRetry();
  }

  private scheduleRetry() {
    if (this.stopped) return;
    this.clearRetry();
    if (!this.isOnline()) {
      this.setStatus('offline');
      return;
    }
    this.setStatus('reconnecting');
    const delay = backoffDelay(this.attempt, this.random, this.baseDelayMs, this.maxDelayMs);
    this.attempt += 1;
    this.retryTimer = this.timers.setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private clearRetry() {
    if (this.retryTimer !== null) {
      this.timers.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeat = this.timers.setInterval(() => {
      if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify({ type: 'ping' }));
    }, this.heartbeatMs);
  }

  private stopHeartbeat() {
    if (this.heartbeat !== null) {
      this.timers.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }
}
