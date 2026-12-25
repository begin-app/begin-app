# Realtime messaging

Direct and group conversations with live delivery, typing indicators, presence and read
receipts. REST serves initial and historical data. A WebSocket carries live updates.

- **Protocol and shared types:** `packages/validators/src/messaging.ts`
- **Database:** `packages/db/src/schema/messaging.ts`, migration `0001_messaging.sql`
- **REST:** `apps/server/src/modules/messaging/`
- **Realtime server:** `apps/server/src/realtime/`. `hub.ts` is runtime-agnostic. The
  Cloudflare adapter is in `worker/` and the Node adapter is in
  `apps/server/tests/helpers/realtime-node.ts`.
- **Web:** `apps/web/src/features/messages/`. The `realtime/` folder holds the client,
  provider, cache reducer and store; the screens are `DirectMessages.tsx` and `ChatView.tsx`.

## Architecture

```
Browser tab ── one WebSocket ──▶ GET /api/v1/realtime
   │                                │ sessionMiddleware + requireAuth (cookie) → 401
   │                                │ Origin ∈ CORS_ORIGINS                     → 403
   │                                ▼
   │                       RealtimeBackend.accept(identity)
   │                ┌───────────────┴────────────────┐
   │      Workers: Durable Object            Node (local/tests): in-process hub
   │      RealtimeHubObject ─┐                       │
   │                         └──── RealtimeHub ◀─────┘   (same code in both)
   │                                 │ validate → authorize → persist (Turso) → broadcast
   └── REST /api/v1/conversations… ──┘ REST writes publish through RealtimeBackend.publish
```

- **Why a Durable Object.** Cloudflare Worker isolates share no memory, so connections
  held by different isolates could never see each other's messages. A single Durable Object
  (`REALTIME_HUB`, instance name `global`) holds every socket. The stateless Worker
  authenticates the upgrade and then forwards it to the object together with the verified
  identity. REST handlers publish through the same binding.
- **Same logic everywhere.** `RealtimeHub` contains all protocol, security and fan-out
  logic. The Durable Object and the Node adapter only translate their WebSocket APIs to it,
  so the tests exercise the production logic.
- **Turso is the system of record, not a pub/sub bus.** Every message is written before it
  is broadcast. Live state (sockets, rooms, typing, presence) lives only in hub memory.

### Message lifecycle

1. The client creates a `clientMessageId` and shows the message as "Sending…".
2. It sends `message:send` with `ref = clientMessageId`.
3. The hub checks frame size, the rate limits, the session and the schema, then membership.
   The sender is the connection's user, never a payload field.
4. `sendMessage` writes the message, the conversation's activity time and the sender's read
   mark in one batch (one transaction).
5. The hub broadcasts `message:created` to every connection of every member. The sender's
   own connections receive it too, and that event is the acknowledgement.
6. The client replaces the pending bubble with the stored message, matched on
   `clientMessageId`.
7. Recipients who are online get their delivery mark advanced, and members receive
   `message:delivered`.
8. **Retries are safe.** `(sender_id, client_message_id)` is unique. A retry, even a
   concurrent one, returns the stored message to the retrying connection only and is
   never re-broadcast.
9. **Failures** come back as `error` with the same `ref`, and the bubble shows Retry and
   Discard. A send that is still unconfirmed 15 s after the connection is up is also
   marked failed.

**Edits and deletes.** Only the sender may edit or delete. A delete is a soft delete:
`deleted_at` is set, the content is erased in the database, and the API returns
`content: null`. Edits set `edited_at`. Both broadcast to all members.

**Read receipts.** `conversation_member.last_read_at` is a high-water mark. The UPDATE only
writes when the mark moves forward, so repeating a read costs one no-op statement and no
broadcast. Unread count means messages from others, not deleted, newer than
`last_read_at`.

**Typing indicators** are never stored. The server expires them after 6 s
(`TYPING_TTL_MS`) unless the client refreshes them; the web client refreshes every 3 s while
typing and sends `typing:stop` after 2.5 s idle. Typing events go only to connections that
joined the conversation. Sending a message or disconnecting ends typing.

**Presence.** A user is online while at least one connection is open, and goes offline
(`presence:offline` with `lastSeenAt`) only when the last one closes. Presence is shared
only between people who share a conversation (`presence:subscribe` checks this).

## Protocol

Every frame is JSON text of at most 16 KiB. Client frames are
`{ type, ref?, data }`. `ref` (≤ 64 chars) is echoed back in any `error` the frame
causes. Every event has a Zod schema in `@begin/validators`, which both the server and the
web client validate against.

### Client → server

| Type                 | `data`                                         | Notes                                                   |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| `message:send`       | `conversationId`, `clientMessageId`, `content` | Idempotent per `clientMessageId` (8–64 `[A-Za-z0-9_-]`) |
| `message:edit`       | `messageId`, `content`                         | Sender only                                             |
| `message:delete`     | `messageId`                                    | Sender only; soft delete                                |
| `message:read`       | `conversationId`, `messageId?`                 | Default: up to the newest message                       |
| `typing:start`       | `conversationId`                               | Joins the conversation's channel if needed              |
| `typing:stop`        | `conversationId`                               |                                                         |
| `conversation:join`  | `conversationId`                               | Live channel for typing; membership checked             |
| `conversation:leave` | `conversationId`                               |                                                         |
| `presence:subscribe` | `userIds` (1–200)                              | Only people you share a conversation with               |
| `ping`               | none                                           | Heartbeat every 25 s; answered with `pong`              |

Content is trimmed and must be 1–4000 characters. Control characters other than tab and
newline are rejected. Unknown fields are stripped, so a client-supplied `senderId` or
`userId` has no effect.

### Server → client

| Type                   | `data`                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `message:created`      | `message` (`MessageView`)                                                           |
| `message:updated`      | `message`                                                                           |
| `message:deleted`      | `message` (`content: null`, `deletedAt` set)                                        |
| `message:delivered`    | `conversationId`, `userId`, `deliveredAt`                                           |
| `message:read`         | `conversationId`, `userId`, `lastReadAt`                                            |
| `typing:started`       | `conversationId`, `userId`, `expiresAt`                                             |
| `typing:stopped`       | `conversationId`, `userId`                                                          |
| `presence:online`      | `userId`                                                                            |
| `presence:offline`     | `userId`, `lastSeenAt`                                                              |
| `conversation:updated` | `conversationId`, `reason`: `created`, `members_added`, `member_removed`, `removed` |
| `error`                | `code`, `message`, `ref?`                                                           |
| `pong`                 | `at`                                                                                |

**Error codes:** `UNAUTHORIZED`, `SESSION_EXPIRED`, `FORBIDDEN`, `NOT_FOUND` (also used for
conversations you are not in, so ids cannot be probed), `VALIDATION_ERROR`,
`PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `INTERNAL_ERROR`.

**Close codes:**

| Code | Meaning                                                |
| ---- | ------------------------------------------------------ |
| 1001 | Server shutting down                                   |
| 1008 | Too many connections for this user (10)                |
| 1009 | Frame far over the limit                               |
| 4401 | Session expired or revoked                             |
| 4408 | No traffic for 62.5 s (stale)                          |
| 4429 | Repeated invalid or rate-limited frames (more than 20) |

**Rate limits, per connection:** 40 frames burst, refilled at 10 per second. On top of that,
writes (`send`, `edit`, `delete`) are limited to a burst of 20, refilled at 2 per second.

## Authentication flow

1. The browser opens `ws(s)://…/api/v1/realtime`. The session cookie set by Better Auth is
   sent with the handshake. Nothing else carries credentials, and no token appears in the
   URL or in any frame.
2. The Worker runs the same `sessionMiddleware` / `requireAuth` as every REST route, so an
   unauthenticated handshake gets a **401** before any socket exists. It then checks the
   `Origin` header against `CORS_ORIGINS` and refuses with **403** otherwise. This blocks
   cross-site WebSocket hijacking, because browsers attach cookies to WebSocket handshakes
   and CORS does not apply to them.
3. The identity (user id, session id, expiry) goes to the hub through internal headers that
   only the binding can send. On Node it goes through a one-time in-memory ticket.
4. The hub closes the socket with 4401 at session expiry. Every 60 s it also re-reads the
   session row, so a sign-out elsewhere closes live sockets too.
5. When a handshake fails or the socket closes with 4401, the web client calls
   `GET /api/v1/users/me`. If the session is gone, it stops and shows "Your session ended.
   Log in again" instead of retrying forever.
6. Logging out unmounts the app shell, which closes the socket.

## Database

| Table                 | Purpose                   | Constraints and indexes                                                                                                      |
| --------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `conversation`        | Direct or group thread    | `direct_key` unique (sorted pair `a:b`, so one direct conversation per pair even under races); index `last_message_at`       |
| `conversation_member` | Membership and read state | unique `(conversation_id, user_id)`; index `user_id`; `last_read_at`, `last_delivered_at`, `muted_at`; role `owner`/`member` |
| `message`             | Messages                  | index `(conversation_id, created_at, id)`; unique `(sender_id, client_message_id)`; soft delete via `deleted_at`             |

- **Deletes:**
  - Deleting a conversation removes its members and messages.
  - Deleting a user removes their memberships and keeps their messages with `sender_id = NULL`.
- **Ordering:** messages are ordered by `(created_at, id)`. The server keeps `created_at`
  strictly increasing within a conversation.
- **Pagination:** lists use keyset cursors, opaque base64url `[timestamp, id]`.

## REST endpoints

All endpoints need a session. Conversations you are not in return 404.

| Method | Path                                               | Description                                                      |
| ------ | -------------------------------------------------- | ---------------------------------------------------------------- |
| GET    | `/api/v1/conversations?cursor&limit`               | Your conversations, latest activity first, with unread counts    |
| POST   | `/api/v1/conversations/direct`                     | `{ userId }`: open (200) or create (201) the direct conversation |
| POST   | `/api/v1/conversations/groups`                     | `{ name, memberIds }`: create a group; you are its owner         |
| GET    | `/api/v1/conversations/{id}`                       | One conversation with members and read/delivery marks            |
| GET    | `/api/v1/conversations/{id}/messages?cursor&limit` | History, newest first; `meta.nextCursor` pages older             |
| POST   | `/api/v1/conversations/{id}/read`                  | `{ messageId? }`: advance your read mark                         |
| POST   | `/api/v1/conversations/{id}/members`               | `{ userIds }`: add people to a group (owner)                     |
| DELETE | `/api/v1/conversations/{id}/members/{userId}`      | Remove someone (owner) or leave (yourself)                       |
| GET    | `/api/v1/messages/search?q&conversationId&cursor`  | Search your conversations' messages                              |

List responses use `{ success, data, meta: { nextCursor } }`. REST writes publish the
matching realtime events after they commit.

## Frontend

- **One connection per tab.** `RealtimeProvider` sits in `AppShell` and owns the single
  `RealtimeClient`. Pages never open sockets.
- **Reconnects** use exponential backoff from 0.5 s up to 30 s with equal jitter. The client
  waits for the browser's `online` event instead of retrying while offline, and drops the
  socket immediately on `offline`.
- **After a reconnect** it restores joined conversations and presence subscriptions, sends
  queued messages, and refetches the conversation list and open histories.
- **Cache updates.** `realtime/cache.ts` applies server events to the TanStack Query cache
  that REST filled, so nothing is fetched twice.
- **Ephemeral state.** Pending sends, presence and typing live in a per-tab zustand store.
  Nothing is put in `localStorage`. The database is the source of truth.
- **UI:**
  - Conversation list with avatar, online dot, name, preview, time and unread count.
  - Chat with bubbles, times, "edited", "Message deleted", and Sent/Delivered/Read on your
    last message.
  - "Load earlier messages", plus loading, empty and error states.
  - Composer: Enter sends, Shift+Enter adds a new line, IME composition is respected.
  - Connection banner.
- **Starting conversations.**
  - The **Message** button on a person's panel links to `/app/messages?with=<userId>`.
  - Open-call comment threads stay available under the **Open call threads** tab.
  - The nav shows how many conversations are unread.

## Local development

```bash
pnpm install
pnpm dev:api:local        # API + realtime on :8787 with a seeded local database
pnpm dev:web              # app on :5173 (connects to ws://localhost:8787/api/v1/realtime)
```

Log in as two seeded people in two different browsers (or a normal and a private window),
for example `dev@sample.test` and `meera@sample.test` with password
`sample-password-123`. Open someone's page on **People**, press **Message**, and talk.

With `pnpm dev` (`wrangler dev`), realtime runs in a local Durable Object exactly as in
production. It needs a libSQL HTTP database, as described in the README.

### Connecting by hand

```js
// Node 22+, after signing in to get a cookie (curl -c / -b, or copy it from the browser).
import WebSocket from 'ws';
const ws = new WebSocket('ws://localhost:8787/api/v1/realtime', {
  headers: { cookie: 'better-auth.session_token=…', origin: 'http://localhost:5173' },
});
ws.on('open', () => ws.send(JSON.stringify({ type: 'ping', ref: 'hello' })));
ws.on('message', (data) => console.log(JSON.parse(String(data)))); // { type: 'pong', … }
```

## Configuration

| Variable                   | Where            | Purpose                                                                             |
| -------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `REALTIME_HUB`             | `wrangler.jsonc` | Durable Object binding to `RealtimeHubObject` (migration tag `v1-realtime-hub`)     |
| `CORS_ORIGINS`             | Worker var       | Also the allow-list for WebSocket `Origin`                                          |
| `REALTIME_URL`             | web server env   | WebSocket URL the browser uses. Default: `API_URL` with ws/wss + `/api/v1/realtime` |
| `API_URL`                  | web server env   | Unchanged; used to derive the default above                                         |
| `TURSO_*`, `BETTER_AUTH_*` | Worker secrets   | Unchanged; the Durable Object reads the same bindings                               |

No new secrets are needed.

## Deployment notes

- **Durable Objects.** They are available on the Workers Free plan when SQLite-backed, which
  is how the class is declared (`new_sqlite_classes`); this one uses no storage. Deploying
  applies the migration in `wrangler.jsonc`.
- **The cookie must reach the socket.** The session cookie is first-party to the web origin.
  In production, route `/api/*` on the web domain to the Worker, as
  `frontend-integration.md` already recommends, and set
  `REALTIME_URL=wss://<web-domain>/api/v1/realtime`. A Worker on a different site (for
  example `*.workers.dev`) would not receive the cookie, and the handshake would get 401.
- **The SSR proxy can't carry WebSockets.** The web server's `/api/*` proxy relays plain
  HTTP only. In local development the browser connects to the API port directly. Cookies
  are host-scoped, not port-scoped, so the `localhost` cookie is sent.
- **Restarts.** Deploys and Durable Object restarts close sockets with 1001 or 1006. Clients
  reconnect with backoff and refetch, and messages are already in Turso.

## Scaling and limits

**Current shape:** one Durable Object for all connections. That is plenty for a campus-sized
app, with thousands of concurrent sockets per object. The single object is the throughput
ceiling.

**Standard accept vs hibernation.** Sockets use the standard `accept()`, so the object stays
resident while anyone is connected and is billed for that duration. The WebSocket
Hibernation API (`ctx.acceptWebSocket`) would cut that cost. It would require rebuilding hub
state from `getWebSockets()` and socket attachments after wake-up, and moving
typing/presence timers to alarms.

**Scaling out:**

- Shard by user: one Durable Object per user holds that user's sockets.
- Fan out per conversation, or put Cloudflare Queues or Redis pub/sub between shards.
- `RealtimeBackend` (accept/publish) is the seam for that change, and `RealtimeHub.publish`
  is the only fan-out point.
- No Redis or paid infrastructure is needed today.

**Presence `lastSeenAt`** is kept in hub memory and resets when the object restarts.

## Troubleshooting

| Symptom                             | Check                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| Handshake fails with 401            | Is the session cookie sent to that host? (see Deployment notes) Session expired?                |
| Handshake fails with 403            | The page's origin is missing from `CORS_ORIGINS`                                                |
| `/api/v1/realtime` answers 503      | The app was created without a realtime backend (missing `REALTIME_HUB` binding or Node adapter) |
| Banner says "Reconnecting…" forever | API unreachable; check the API URL and `REALTIME_URL`; devtools → Network → WS                  |
| Socket closes with 4408             | No `ping` for 62.5 s (tab frozen or proxy idle timeout shorter than 25 s)                       |
| Socket closes with 4429             | A client is sending invalid frames or flooding; see `realtime.connection_closed` logs           |
| `realtime.publish_failed` in logs   | A REST write committed but live fan-out failed; clients resync on reconnect                     |

Logs are JSON lines with an `event` field (`realtime.*`). They never contain message content,
SQL parameters, cookies or tokens; errors are logged as class and driver code only.

## Tests

| Suite                                                 | What it proves                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| `apps/server/tests/unit/realtime.test.ts`             | Protocol schemas, cursors, token bucket, hub lifecycle without a DB, log safety |
| `apps/server/tests/api/messaging.test.ts`             | REST, access control, idempotency, read marks, groups, search                   |
| `apps/server/tests/api/realtime-ws.test.ts`           | Real sockets: the A/B scenario, security, malformed input, tabs, drops, restart |
| `apps/web/tests/unit/realtime-client.test.ts`         | Backoff, queueing, auth revalidation, offline handling, heartbeats              |
| `apps/web/tests/unit/messages-model.test.ts`          | Cache reducers, store, receipts and previews                                    |
| `apps/web/tests/integration/direct-messages.test.tsx` | The Messages UI with the real API and a driven socket                           |
| `apps/web/tests/e2e/messaging.spec.ts`                | Two browser contexts talking live, offline and reconnect, edit and delete       |
