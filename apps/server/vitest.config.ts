import { defineConfig } from 'vitest/config';

/**
 * Three projects:
 * - unit: pure logic, no database.
 * - integration: repositories/services against an isolated libSQL database per test file.
 * - api: full HTTP requests through the Hono app (Better Auth included) against the same
 *   isolated database setup.
 */
export default defineConfig({
  test: {
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: { name: 'integration', include: ['tests/integration/**/*.test.ts'] },
      },
      { extends: true, test: { name: 'api', include: ['tests/api/**/*.test.ts'] } },
    ],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Workers-only glue (Durable Object, WebSocketPair) cannot load in Node; it is a thin
      // adapter over src/realtime/hub.ts, which is covered.
      exclude: ['src/index.ts', 'src/**/*.types.ts', 'src/realtime/worker/**'],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
    },
  },
});
