import type { Auth, AuthSession } from '@begin/auth';
import type { Database } from '@begin/db';
import type { Context } from 'hono';
import type { AppConfig, Env } from '../config/env';
import type { RealtimeBackend } from '../realtime/types';
import { unauthorized } from './errors';

export type CurrentUser = AuthSession['user'];

export interface AppVariables {
  config: AppConfig;
  db: Database;
  auth: Auth;
  realtime: RealtimeBackend;
  user: CurrentUser | null;
  session: AuthSession['session'] | null;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AppVariables;
}

export type AppContext = Context<AppEnv>;

/** Returns the authenticated user or throws 401. Use in handlers behind `requireAuth`. */
export function currentUser(c: { var: AppVariables }): CurrentUser {
  const user = c.var.user;
  if (!user) throw unauthorized();
  return user;
}
