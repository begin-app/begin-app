import { createAuth } from '@begin/auth';
import { createDb, type Database } from '@begin/db';
import { defineMiddleware } from 'hono/handler';
import { loadConfig, type AppConfig, type Env } from '../config/env';
import type { AppEnv } from '../lib/context';
import type { RealtimeFactory } from '../realtime/types';
import { unconfiguredRealtime } from '../realtime/unconfigured';

export type DatabaseFactory = (config: AppConfig, env: Env) => Database;

const defaultDatabaseFactory: DatabaseFactory = (config) => createDb(config.database);
const defaultRealtimeFactory: RealtimeFactory = () => unconfiguredRealtime;

/**
 * Builds per-request dependencies from env bindings: validated config, the database client,
 * the Better Auth instance and the realtime backend. Nothing request- or credential-specific is kept in module scope.
 */
export function contextMiddleware(
  createDatabase: DatabaseFactory = defaultDatabaseFactory,
  createRealtime: RealtimeFactory = defaultRealtimeFactory,
) {
  return defineMiddleware<AppEnv>(async (c, next) => {
    const config = loadConfig(c.env);
    const db = createDatabase(config, c.env);
    c.set('config', config);
    c.set('db', db);
    c.set(
      'auth',
      createAuth({
        db,
        secret: config.auth.secret,
        baseURL: config.auth.baseURL,
        trustedOrigins: config.corsOrigins,
        google: config.auth.google,
        github: config.auth.github,
      }),
    );
    c.set('realtime', createRealtime(c.env, config));
    c.set('user', null);
    c.set('session', null);
    await next();
  });
}
