import { afterEach } from 'vitest';
// Integration tests run the real API in this process next to web code. Zod v4 copies schema
// methods at construction, so @hono/zod-openapi must extend zod before any shared schema in
// @begin/validators is built, or the server's `.openapi()` calls fail. In production the two
// apps never share a process; this only fixes the order for tests that load both.
import '../../server/src/lib/openapi';

// Component tests run in jsdom; logic tests run in Node. Only wire DOM helpers when a DOM exists.
if (typeof window !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup, configure } = await import('@testing-library/react');
  // Screens talk to the real in-process API (password hashing, SQL). The default 1 s wait is
  // too tight when the server and web suites share the CPU in `pnpm check`; assertions are
  // unchanged, the tests just wait longer before giving up.
  configure({ asyncUtilTimeout: 5000 });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });
  // jsdom implements neither; the app calls them for scrolling and media queries.
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: () => undefined,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  });
}
