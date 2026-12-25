import type { Env } from '../../src/config/env';
import { createApp } from '../../src/app';
import { createInProcessRealtime } from '../../src/realtime/in-process';
import { createTestDatabase, type TestDatabase } from './db';

export const TEST_ORIGIN = 'http://localhost:5173';

export const testEnv: Env = {
  TURSO_DATABASE_URL: 'libsql://unused-in-tests.turso.io',
  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  BETTER_AUTH_URL: 'http://localhost:8787',
  CORS_ORIGINS: TEST_ORIGIN,
};

export interface RequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string | undefined;
  headers?: Record<string, string>;
}

export interface TestUser {
  id: string;
  email: string;
  name: string;
  cookie: string;
}

export type TestHarness = Awaited<ReturnType<typeof createTestHarness>>;

/** Full application wired to an isolated database, plus request/auth helpers. */
export async function createTestHarness(env: Env = testEnv) {
  const database: TestDatabase = await createTestDatabase();
  // Realtime runs in-process so REST changes are published to a real hub (no sockets here;
  // tests/api/realtime-ws.test.ts covers the WebSocket side).
  const realtime = createInProcessRealtime({ getDb: () => database.db });
  const app = createApp({
    createDatabase: () => database.db,
    createRealtime: () => realtime.backend,
  });
  let counter = 0;

  async function request(path: string, options: RequestOptions = {}) {
    const headers: Record<string, string> = { origin: TEST_ORIGIN, ...options.headers };
    if (options.cookie) headers.cookie = options.cookie;
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }
    return app.request(path, { method: options.method ?? 'GET', headers, body }, env);
  }

  async function json(path: string, options: RequestOptions = {}) {
    const res = await request(path, options);
    return { status: res.status, body: await res.json(), res };
  }

  async function signUp(
    overrides: Partial<{ name: string; email: string; password: string }> = {},
  ) {
    counter += 1;
    const email =
      overrides.email ?? `user${counter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const name = overrides.name ?? `User ${counter}`;
    const password = overrides.password ?? 'correct-horse-battery';
    const res = await request('/api/auth/sign-up/email', {
      method: 'POST',
      body: { email, name, password },
    });
    if (res.status !== 200) {
      throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as { user: { id: string } };
    return { id: data.user.id, email, name, cookie: extractCookie(res) } satisfies TestUser;
  }

  return {
    app,
    db: database.db,
    realtime,
    cleanup: () => {
      realtime.hub.shutdown();
      database.cleanup();
    },
    request,
    json,
    signUp,
    env,
  };
}

/** Converts Set-Cookie headers into a Cookie request header. */
export function extractCookie(res: Response): string {
  const cookies = res.headers.getSetCookie();
  if (cookies.length === 0) throw new Error('response did not set a cookie');
  return cookies.map((c) => c.split(';')[0]).join('; ');
}
