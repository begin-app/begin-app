import { z } from 'zod';

/** Minimal shape of a Workers Rate Limiting binding. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/**
 * Minimal shape of the Durable Object namespace that hosts the realtime hub
 * (`REALTIME_HUB` in wrangler.jsonc). Declared structurally so code that also runs on Node
 * (tests, the local API server) does not depend on Workers types.
 */
export interface RealtimeHubNamespace {
  idFromName(name: string): object;
  get(id: object): { fetch(request: Request): Promise<Response> };
}

/** Worker bindings: `vars` from wrangler.jsonc plus secrets. */
export interface Env {
  TURSO_DATABASE_URL?: string;
  TURSO_AUTH_TOKEN?: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  CORS_ORIGINS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  AUTH_RATE_LIMITER?: RateLimiter;
  /** Per-user limit for discovery searches and social actions (wrangler.jsonc). */
  DISCOVERY_RATE_LIMITER?: RateLimiter;
  REALTIME_HUB?: RealtimeHubNamespace;
}

const optionalSecret = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const envSchema = z.object({
  TURSO_DATABASE_URL: z
    .string()
    .trim()
    .regex(/^(libsql|https?|wss?):\/\//, 'Must be a libsql://, https:// or ws(s):// URL'),
  TURSO_AUTH_TOKEN: optionalSecret,
  BETTER_AUTH_SECRET: z.string().min(32, 'Must be at least 32 characters'),
  BETTER_AUTH_URL: z.url(),
  CORS_ORIGINS: z.string().default(''),
  GOOGLE_CLIENT_ID: optionalSecret,
  GOOGLE_CLIENT_SECRET: optionalSecret,
  GITHUB_CLIENT_ID: optionalSecret,
  GITHUB_CLIENT_SECRET: optionalSecret,
});

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
}

export interface AppConfig {
  database: { url: string; authToken: string | undefined };
  auth: {
    secret: string;
    baseURL: string;
    google: OAuthConfig | undefined;
    github: OAuthConfig | undefined;
  };
  corsOrigins: string[];
}

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration: ${issues.join('; ')}`);
    this.name = 'EnvValidationError';
  }
}

function oauth(id: string | undefined, secret: string | undefined): OAuthConfig | undefined {
  return id && secret ? { clientId: id, clientSecret: secret } : undefined;
}

export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

/** Validates bindings and converts them into typed configuration. Throws on invalid config. */
export function loadConfig(env: Env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    );
  }
  const e = result.data;
  return {
    database: { url: e.TURSO_DATABASE_URL, authToken: e.TURSO_AUTH_TOKEN },
    auth: {
      secret: e.BETTER_AUTH_SECRET,
      baseURL: e.BETTER_AUTH_URL.replace(/\/$/, ''),
      google: oauth(e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET),
      github: oauth(e.GITHUB_CLIENT_ID, e.GITHUB_CLIENT_SECRET),
    },
    corsOrigins: parseCorsOrigins(e.CORS_ORIGINS),
  };
}
