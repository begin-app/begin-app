import type { ApiClient } from '~/lib/api';
import type { DataOf } from '~/lib/api-error';

type V1 = ApiClient['api']['v1'];
type Out<F extends (...args: never[]) => Promise<unknown>> = DataOf<Awaited<ReturnType<F>>>;
type Item<T> = T extends readonly (infer U)[] ? U : never;

/** Response types inferred from the server routes through Hono RPC. */
export type CurrentUser = Out<V1['users']['me']['$get']>;
export type Profile = Out<V1['profiles']['me']['$get']>;
export type PersonSummary = Item<Out<V1['people']['$get']>>;
export type Workspace = Out<V1['workspaces'][':workspaceId']['$get']>;
export type WorkspaceMember = Item<Out<V1['workspaces'][':workspaceId']['members']['$get']>>;
export type Invitation = Item<Out<V1['workspaces'][':workspaceId']['invitations']['$get']>>;
export type Project = Out<V1['projects'][':projectId']['$get']>;
export type Task = Out<V1['tasks'][':taskId']['$get']>;
export type TaskComment = Item<Out<V1['tasks'][':taskId']['comments']['$get']>>;
export type Milestone = Item<Out<V1['projects'][':projectId']['milestones']['$get']>>;
export type Notification = Item<Out<V1['notifications']['$get']>>;
export type DiscoveredPerson = Item<Out<V1['discover']['$get']>>;
export type MyLocation = Out<V1['users']['me']['location']['$get']>;
export type DiscoveryPreferences = Out<V1['users']['me']['discovery']['$get']>;
export type Place = Item<Out<V1['places']['$get']>>;
export type Campus = Item<Out<V1['campuses']['$get']>>;
export type Connection = Item<Out<V1['connections']['$get']>>;
export type BlockedPerson = Item<Out<V1['blocks']['$get']>>;
