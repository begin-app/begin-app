import { OpenAPIHono } from '@hono/zod-openapi';
import { REALTIME_PATH } from '@begin/validators';
import { cors } from 'hono/cors';
import { defineMiddleware } from 'hono/handler';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './lib/context';
import { contextMiddleware, type DatabaseFactory } from './middleware/context';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { userRateLimit } from './middleware/rate-limit';
import { requireAuth, sessionMiddleware } from './middleware/session';
import { authRouter } from './routes/auth';
import { membershipsRouter } from './modules/memberships';
import { milestonesRouter } from './modules/milestones';
import { notificationsRouter } from './modules/notifications';
import { peopleRouter } from './modules/people';
import { profilesRouter } from './modules/profiles';
import { projectsRouter } from './modules/projects';
import { tasksRouter } from './modules/tasks';
import { usersRouter } from './modules/users';
import { connectionsRouter } from './modules/connections';
import { discoveryRouter } from './modules/discovery';
import { messagingRouter } from './modules/messaging';
import { placesRouter } from './modules/places';
import { safetyRouter } from './modules/safety';
import { workspacesRouter } from './modules/workspaces';
import type { RealtimeFactory } from './realtime/types';
import { healthRouter } from './routes/health';
import { realtimeUpgrade } from './routes/realtime';

export const API_PREFIX = '/api/v1';
const PUBLIC_API_PATHS = [`${API_PREFIX}/health`, `${API_PREFIX}/openapi.json`];

export interface CreateAppOptions {
  /** Overrides how the database client is created (used by tests for an isolated database). */
  createDatabase?: DatabaseFactory;
  /**
   * Where WebSocket connections live: the Durable Object backend on Workers (src/index.ts),
   * the in-process hub locally and in tests. Without one, /api/v1/realtime answers 503.
   */
  createRealtime?: RealtimeFactory;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = new OpenAPIHono<AppEnv>();

  app.use('*', requestId());
  app.use('*', secureHeaders());
  app.use('/api/*', contextMiddleware(options.createDatabase, options.createRealtime));
  // CORS origins come from env bindings, so the middleware is built per request.
  app.use(
    '/api/*',
    defineMiddleware<AppEnv>((c, next) =>
      cors({
        origin: c.var.config.corsOrigins,
        credentials: true,
        allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'Authorization'],
        maxAge: 600,
      })(c, next),
    ),
  );

  app.route('/api/auth', authRouter);

  app.use(`${API_PREFIX}/*`, sessionMiddleware);
  app.use(`${API_PREFIX}/*`, requireAuth(PUBLIC_API_PATHS));

  // Per-user limits on discovery searches and social actions (no-op without the binding).
  for (const group of ['discover', 'places', 'campuses', 'connections', 'blocks', 'reports']) {
    // `/group/*` also matches `/group` itself in Hono, so one registration covers both.
    app.use(`${API_PREFIX}/${group}/*`, userRateLimit);
  }

  // WebSocket upgrade: authenticated by the session middleware above like every /api/v1 route.
  app.get(REALTIME_PATH, realtimeUpgrade);

  const routes = app
    .route(API_PREFIX, healthRouter)
    .route(API_PREFIX, usersRouter)
    .route(API_PREFIX, profilesRouter)
    .route(API_PREFIX, peopleRouter)
    .route(API_PREFIX, workspacesRouter)
    .route(API_PREFIX, membershipsRouter)
    .route(API_PREFIX, projectsRouter)
    .route(API_PREFIX, tasksRouter)
    .route(API_PREFIX, milestonesRouter)
    .route(API_PREFIX, notificationsRouter)
    .route(API_PREFIX, messagingRouter)
    .route(API_PREFIX, discoveryRouter)
    .route(API_PREFIX, placesRouter)
    .route(API_PREFIX, connectionsRouter)
    .route(API_PREFIX, safetyRouter);

  app.doc31(`${API_PREFIX}/openapi.json`, {
    openapi: '3.1.0',
    info: {
      title: 'Begin API',
      version: '1.0.0',
      description:
        'REST API for Begin. Authenticate through Better Auth at /api/auth/* ' +
        '(session cookie); every /api/v1 route except health and this document requires a session. ' +
        'Live updates use a WebSocket at GET /api/v1/realtime (see docs/realtime-messaging.md).',
    },
    servers: [{ url: '/' }],
  });

  app.onError(errorHandler);
  app.notFound(notFoundHandler);

  return routes;
}

export type AppType = ReturnType<typeof createApp>;
