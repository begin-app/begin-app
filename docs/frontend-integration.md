# Frontend ↔ API integration

How each Begin screen (`apps/web`) maps onto the existing Begin API (`apps/server`, unchanged), what
is stored where, and which APIs the design needs that the backend does not have yet.

## Request path

```
Production (https://getbegin.me, one origin):
browser ──/api/*──────────────────────────────────▶ Begin API Worker ──▶ Turso
browser ──/*──▶ web Worker (SSR) ── API service binding, caller's cookie only ──┘

Local development (no service binding):
browser ──/api/*──▶ web Worker proxy route (/api/auth, /api/v1 only) ──▶ API (localhost:8787)
```

- The browser only ever talks to the web origin. It never calls Turso and never holds a database
  credential. Server code gets `API_URL`, `REALTIME_URL` and the `API` service binding as Worker
  bindings for each request (`src/lib/server/env.server.ts`); nothing reads `process.env`.
- `app/routes/api-proxy.ts` → `lib/server/proxy.server.ts` forwards only `/api/auth/*` and
  `/api/v1/*`, only a short allow-list of request headers, and passes `Set-Cookie` back, so the
  Better Auth cookie is first-party. `BETTER_AUTH_URL` must therefore be the **web** origin and
  `CORS_ORIGINS` must include it.
- **Production:** Cloudflare routes `getbegin.me/api/*` straight to the API Worker, so the
  proxy route serves only local development. On a workers.dev preview (no routes), the web Worker
  hands `/api/*`, including WebSockets, to the API Worker over the service binding before React
  Router runs (`passToApi`). The API's rate limiter keys on `cf-connecting-ip`, and SSR calls
  forward the visitor's address (`withClientIp`), so limits stay per visitor.
- SSR loaders use `createServerApi` (forwards only that request's cookie). Each request gets its
  own API client, QueryClient and Zustand stores; nothing is shared between requests.
- In-app navigation is cache-first. Each `/app` route's `clientLoader` opens the page straight
  from the browser's QueryClient when it already holds every query the page renders from
  (`cached()` in `app/cache-first.ts`); stale queries then refresh in the background. Only a
  page whose data isn't in memory yet calls its server loader. Those cached opens skip the
  server's session check, so a 401 from any query on an `/app` page sends the person to
  `/login?next=…` (`loginRedirect` in `QueryProvider.tsx`).

## Screens → endpoints

| Screen                 | Reads                                                                                                                      | Writes                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign up / Log in       | `GET /api/auth/get-session`                                                                                                | `POST /api/auth/sign-up/email`, `/sign-in/email`, `/sign-in/social` (Google, GitHub), `POST /logout` → `/api/auth/sign-out`                                                 |
| Onboarding, My page    | `GET /users/me`, `GET /profiles/me`                                                                                        | `PATCH /users/me`, `POST/PATCH /profiles/me`, `POST/DELETE /profiles/me/skills`, `/interests`, `/social-links`                                                              |
| Settings               | as above                                                                                                                   | `PATCH /profiles/me` (`isPublic`, headline without hidden year/branch)                                                                                                      |
| Today                  | `GET /people`, `GET /workspaces` (+ per venture below), `GET /notifications`, `GET /ventures/feed?cursor` (timeline)       | —                                                                                                                                                                           |
| People, Campus map     | `GET /people?q&pageSize=100`, `GET /people/:userId`                                                                        | —                                                                                                                                                                           |
| Ventures (list/detail) | `GET /workspaces`, `/workspaces/:id/projects`, `/workspaces/:id/members`, `/projects/:id/milestones`, `/tasks`, `/members` | `PATCH /milestones/:id` (stage), `POST /projects/:id/members` (Add to the page), `POST /workspaces/:id/invitations`                                                         |
| Explore (Ventures tab) | `GET /ventures?q&page`, `GET /ventures/:projectId`                                                                         | `PATCH /projects/:id` `visibility` (owners and admins, from the team's own page)                                                                                            |
| Start a venture        | —                                                                                                                          | `POST /workspaces`, `POST /workspaces/:id/projects`, 4 × `POST /projects/:id/milestones` (+ `PATCH` earlier stages); on failure `DELETE /workspaces/:id`                    |
| Open calls             | as Ventures                                                                                                                | `POST /projects/:id/tasks` (Post an ask), `POST /tasks/:id/assignees` (I can help), `PATCH /tasks/:id` `status: done` (Close)                                               |
| Requests               | `GET /notifications` (`workspace_invitation`), `GET /workspaces/:id/invitations`                                           | `POST /invitations/accept` (needs the code), `POST /notifications/:id/read` (Decline), `DELETE /workspaces/:id/invitations/:id` (Withdraw)                                  |
| Messages               | `GET /tasks/:id/comments`, `GET /notifications` (`task_commented`)                                                         | `POST /tasks/:id/comments`, `POST /notifications/:id/read`                                                                                                                  |
| Updates                | ventures + `GET /notifications`                                                                                            | `POST /notifications/:id/read`, `POST /notifications/read-all`                                                                                                              |
| Search                 | `GET /people?q`; `GET /ventures?q`; the caller's own ventures and asks are filtered on the client                          | —                                                                                                                                                                           |
| Screen                 | Reads                                                                                                                      | Writes                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign up / Log in       | `GET /api/auth/get-session`                                                                                                | `POST /api/auth/sign-up/email`, `/sign-in/email`, `/sign-in/social` (Google, GitHub), `POST /logout` → `/api/auth/sign-out`                                                 |
| Onboarding, My page    | `GET /users/me`, `GET /profiles/me`                                                                                        | `PATCH /users/me`, `POST/PATCH /profiles/me`, `POST/DELETE /profiles/me/skills`, `/interests`, `/social-links`                                                              |
| Settings               | as above                                                                                                                   | `PATCH /profiles/me` (`isPublic`, headline without hidden year/branch)                                                                                                      |
| Today                  | `GET /people`, `GET /workspaces` (+ per venture below), `GET /notifications`                                               | —                                                                                                                                                                           |
| People, Campus map     | `GET /people?q&pageSize=100`, `GET /people/:userId`                                                                        | —                                                                                                                                                                           |
| Ventures (list/detail) | `GET /workspaces`, `/workspaces/:id/projects`, `/workspaces/:id/members`, `/projects/:id/milestones`, `/tasks`, `/members` | `PATCH /milestones/:id` (stage), `POST /projects/:id/members` (Add to the page), `POST /workspaces/:id/invitations`                                                         |
| Explore (Ventures tab) | `GET /ventures?q&page`, `GET /ventures/:projectId`                                                                         | `PATCH /projects/:id` `visibility` (owners and admins, from the team's own page)                                                                                            |
| Start a venture        | —                                                                                                                          | `POST /workspaces`, `POST /workspaces/:id/projects`, 4 × `POST /projects/:id/milestones` (+ `PATCH` earlier stages); on failure `DELETE /workspaces/:id`                    |
| Open calls             | as Ventures                                                                                                                | `POST /projects/:id/tasks` (Post an ask), `POST /tasks/:id/assignees` (I can help), `DELETE /tasks/:id/assignees/:userId` (undo), `PATCH /tasks/:id` `status: done` (Close) |
| Requests               | `GET /notifications` (`workspace_invitation`), `GET /workspaces/:id/invitations`                                           | `POST /invitations/accept` (needs the code), `POST /notifications/:id/read` (Decline), `DELETE /workspaces/:id/invitations/:id` (Withdraw)                                  |
| Messages               | `GET /tasks/:id/comments`, `GET /notifications` (`task_commented`)                                                         | `POST /tasks/:id/comments`, `POST /notifications/:id/read`                                                                                                                  |
| Updates                | ventures + `GET /notifications`                                                                                            | `POST /notifications/:id/read`, `POST /notifications/read-all`                                                                                                              |
| Search                 | `GET /people?q`; `GET /ventures?q`; the caller's own ventures and asks are filtered on the client                          | —                                                                                                                                                                           |

All `/…` paths above are under `/api/v1` unless they start with `/api/auth`.

## How design concepts map onto the API

- **Venture** = a workspace (team, roles, invitations) plus its first project (the venture's
  "page"). The **four stages** (Idea, Building MVP, Launched, Has users) are that project's
  milestones; the current stage is the first one not completed.
- **Open call / ask** = a task on the venture's project in status `todo`, `in_progress` or
  `in_review`. "I can help" assigns the caller; clicking "You are helping" unassigns them.
- **Explore** (`/app/ventures?tab=explore`) = `GET /ventures`: projects with `visibility: public`.
  New ventures are `workspace` (team only); "Show on Explore" switches between the two.
- **Today timeline** (`/app`) = your teams' asks and updates merged with `GET /ventures/feed`,
  the public posts of other teams, newest first. More pages load as the end scrolls into view
  (with a "Show more" button as the fallback). While older pages are still to come, your own
  items older than the last loaded post wait, so the order stays right as the feed grows.
- **Contributing needs project membership.** The API lets only workspace owners/admins and
  project members take a task or comment on it. Accepting an invitation makes someone a
  workspace member only, so owners and admins get an **Add to the page** button, and members who
  are not on the page see a notice instead of "I can help" or the message box.
- **Requests** are venture invitations. The invitee is notified, but the API stores only the
  token's hash, so the invitee must paste the code the inviter shares (shown to the inviter once).
- **Messages** are the comment threads on asks. The API notifies assignees about comments, not
  the ask's creator.
- **Notifications** use the API's words ("workspace", "task"); `features/updates/notification-text.ts`
  maps them to Begin's words and the screen that handles each one.

## Fields carried in text

Until the API has dedicated columns, some design fields are written as readable trailing
`Key: value` lines (`lib/text-fields.ts`), so any other client still shows sensible text:

| Design field                                  | Stored in                         | Format                                                       |
| --------------------------------------------- | --------------------------------- | ------------------------------------------------------------ |
| Branch, year, weekly hours, availability      | `profile.headline`                | `CSE · 2nd year · 3 h a week · Open to join`                 |
| Looking for                                   | `profile.bio`                     | `Looking for: designer, co-founder`                          |
| College                                       | `profile.location`                | plain text                                                   |
| Something you made                            | social link with platform `other` | URL                                                          |
| One line, problem, idea, topics               | `project.description`             | `## The problem` / `## The idea` / `Topics: …`               |
| Ask skills, hours, kind of role, what you get | `task.description`                | `Skills: …`, `Hours a week: …`, `Role: …`, `What you get: …` |

## Kept on this device only

`stores/local.ts` (localStorage, labelled "saved on this device" in the UI): saved people and
asks, "relate" marks, year/branch while hidden from the headline, Allow intro requests, the
onboarding start choice, and the desktop-alerts preference.

## Missing APIs

The UI says plainly when one of these is reached; nothing pretends to succeed.

1. **Intro notes ("Say hello")** — e.g. `POST /api/v1/intro-requests`. `features/people/intro.ts`
   rejects with `MissingApiError` and the dialog says the note was not sent.
2. **Searching other teams' open calls** — ventures their team put on Explore can be browsed and
   searched, with their open calls on each page, but open calls themselves are not searchable, and
   Open calls and Today show only ventures the caller belongs to.
3. **Direct messages** between any two students (only ask threads exist).
4. **Saves and relate marks** on the server.
5. **Invitation details for the invitee** — the `workspace_invitation` notification carries only
   `{workspaceId, invitationId}`; there is no venture name, inviter, or accept-by-id endpoint, so
   the invitee needs the code.
6. **Profile fields**: branch, year, weekly hours, availability, looking for, privacy flags.
7. **People search by skill text** — `q` matches name, username and headline; skills are an
   exact-match filter.
8. **Ask creators are not notified of comments** (only assignees are).

## Tests that cover this

- `tests/integration/data-layer.test.ts` runs every function above against the real API app
  in-process on an isolated libSQL file database.
- `tests/integration/screens.test.tsx`, `auth-and-forms.test.tsx`, `ssr.test.tsx` and
  `server-side.test.ts` render the screens, forms, SSR output and middleware against the same backend.
- `tests/e2e/*.spec.ts` run the production build in Chromium against a freshly seeded local API.
