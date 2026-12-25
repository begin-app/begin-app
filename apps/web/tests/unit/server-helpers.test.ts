import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeNext } from '~/app/middleware.server';
import { getWebConfig, REALTIME_PATH, resetWebConfig } from '~/lib/server/env.server';
import { proxyToApi } from '~/lib/server/proxy.server';
import { lookupSession } from '~/lib/server/session.server';

const API = 'http://api.test';

describe('proxyToApi', () => {
  it('only forwards /api/auth and /api/v1', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await proxyToApi(new Request('http://web.test/api/admin/secret'), API, fetchImpl);
    expect(res.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
    const lookalike = await proxyToApi(new Request('http://web.test/api/v1x'), API, fetchImpl);
    expect(lookalike.status).toBe(404);
  });

  it('forwards method, safe headers, body and query; passes cookies back', async () => {
    const upstream = new Response('{"ok":true}', {
      status: 201,
      headers: { 'content-type': 'application/json', 'content-length': '11', 'x-request-id': 'r1' },
    });
    upstream.headers.append('set-cookie', 'a=1; Path=/');
    upstream.headers.append('set-cookie', 'b=2; Path=/');
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(upstream);
    const req = new Request('http://web.test/api/v1/tasks?page=2', {
      method: 'POST',
      headers: {
        cookie: 'better-auth.session=x',
        'content-type': 'application/json',
        'x-forwarded-for': '1.2.3.4',
        authorization: 'Bearer leak',
      },
      body: '{"title":"Hi"}',
    });
    const res = await proxyToApi(req, API, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toEqual(new URL('http://api.test/api/v1/tasks?page=2'));
    expect(init?.method).toBe('POST');
    const sent = new Headers(init?.headers);
    expect(sent.get('cookie')).toBe('better-auth.session=x');
    expect(sent.get('x-forwarded-for')).toBeNull();
    expect(sent.get('authorization')).toBeNull();
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('{"title":"Hi"}');
    expect(res.status).toBe(201);
    expect(res.headers.get('x-request-id')).toBe('r1');
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('sends no body for GET and answers 502 when the API is down', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('ECONNREFUSED'));
    const res = await proxyToApi(
      new Request('http://web.test/api/auth/get-session'),
      API,
      fetchImpl,
    );
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBeUndefined();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR' },
    });
  });
});

describe('lookupSession', () => {
  const session = { user: { id: 'u1', name: 'Meera' }, session: { id: 's1' } };

  it('skips the API call without a Better Auth cookie', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(
      await lookupSession(
        new Request('http://web.test/', { headers: { cookie: 'x=1' } }),
        API,
        fetchImpl,
      ),
    ).toEqual({ session: null, setCookies: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns the session and refreshed cookies', async () => {
    const res = Response.json(session);
    res.headers.append('set-cookie', 'better-auth.session=new');
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(res);
    const out = await lookupSession(
      new Request('http://web.test/', { headers: { cookie: 'better-auth.session=old' } }),
      API,
      fetchImpl,
    );
    expect(out).toEqual({ session, setCookies: ['better-auth.session=new'] });
    expect(fetchImpl.mock.calls[0]?.[0]).toEqual(new URL('http://api.test/api/auth/get-session'));
  });

  it('treats errors, null and malformed bodies as signed out', async () => {
    const req = () =>
      new Request('http://web.test/', { headers: { cookie: 'better-auth.session=x' } });
    for (const res of [
      new Response('no', { status: 500 }),
      Response.json(null),
      Response.json({ user: {} }),
      new Response('<html>'),
    ]) {
      const out = await lookupSession(req(), API, vi.fn<typeof fetch>().mockResolvedValue(res));
      expect(out.session).toBeNull();
    }
  });
});

describe('safeNext', () => {
  it('only allows same-site paths', () => {
    expect(safeNext('/app/people?x=1')).toBe('/app/people?x=1');
    expect(safeNext('//evil.test')).toBe('/app');
    expect(safeNext('/\\evil.test')).toBe('/app');
    expect(safeNext('https://evil.test')).toBe('/app');
    expect(safeNext(null, '/x')).toBe('/x');
  });
});

describe('getWebConfig', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetWebConfig();
  });

  it('defaults to the local API and keeps only the origin', () => {
    vi.stubEnv('API_URL', '');
    vi.stubEnv('REALTIME_URL', '');
    expect(getWebConfig()).toEqual({
      apiUrl: 'http://localhost:8787',
      realtimeUrl: 'ws://localhost:8787/api/v1/realtime',
    });
    resetWebConfig();
    vi.stubEnv('API_URL', 'https://api.begin.test/path');
    expect(getWebConfig()).toEqual({
      apiUrl: 'https://api.begin.test',
      realtimeUrl: 'wss://api.begin.test/api/v1/realtime',
    });
  });

  it('uses the same realtime path as the shared protocol', async () => {
    const shared = await import('@begin/validators');
    expect(REALTIME_PATH).toBe(shared.REALTIME_PATH);
  });

  it('takes an explicit realtime URL and validates it', () => {
    vi.stubEnv('API_URL', 'http://localhost:8787');
    vi.stubEnv('REALTIME_URL', 'wss://begin.test/api/v1/realtime');
    expect(getWebConfig().realtimeUrl).toBe('wss://begin.test/api/v1/realtime');
    resetWebConfig();
    vi.stubEnv('REALTIME_URL', 'https://begin.test/api/v1/realtime');
    expect(() => getWebConfig()).toThrow(/ws or wss/);
    resetWebConfig();
    vi.stubEnv('REALTIME_URL', 'nope');
    expect(() => getWebConfig()).toThrow(/absolute URL/);
  });

  it('rejects invalid URLs', () => {
    vi.stubEnv('API_URL', 'not a url');
    expect(() => getWebConfig()).toThrow(/absolute URL/);
    vi.stubEnv('API_URL', 'ftp://api.test');
    expect(() => getWebConfig()).toThrow(/http or https/);
  });
});
