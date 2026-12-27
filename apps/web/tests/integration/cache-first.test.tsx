/** @vitest-environment jsdom */
import { render } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cached } from '~/app/cache-first';
import { browserQueryClient, loginRedirect, QueryProvider } from '~/app/providers/QueryProvider';
import { clientLoader as messagesLoader } from '~/app/routes/app.messages';
import { clientLoader as searchLoader } from '~/app/routes/app.search';
import { clientLoader as todayLoader } from '~/app/routes/app.today';
import { clientLoader as venturesLoader } from '~/app/routes/app.ventures';
import { ApiError } from '~/lib/api-error';
import { qk } from '~/lib/query-keys';

const FROM_SERVER = { dehydrated: { mutations: [], queries: [] }, from: 'server' };

/** Calls a route's clientLoader the way React Router does, with a spy for the server loader. */
async function navigate(loader: (args: never) => Promise<unknown>, url: string) {
  const serverLoader = vi.fn(() => Promise.resolve(FROM_SERVER));
  const result = await loader({
    request: new Request(`https://getbegin.me${url}`),
    params: {},
    serverLoader,
  } as never);
  return { result, serverLoader };
}

function qc() {
  const client = browserQueryClient();
  if (!client) throw new Error('QueryProvider did not register the browser client');
  return client;
}

beforeAll(() => {
  render(
    <QueryProvider>
      <p>app</p>
    </QueryProvider>,
  );
});

beforeEach(() => {
  qc().clear();
});

describe('cache-first navigation', () => {
  it('registers the browser QueryClient once the app mounts', () => {
    expect(browserQueryClient()).not.toBeNull();
    expect(cached(qk.ventures)).toBe(false);
    qc().setQueryData(qk.ventures, []);
    expect(cached(qk.ventures)).toBe(true);
    expect(cached(qk.ventures, qk.people())).toBe(false);
  });

  it('asks the server when the page has not been loaded yet', async () => {
    const { result, serverLoader } = await navigate(messagesLoader, '/app/messages');
    expect(serverLoader).toHaveBeenCalledOnce();
    expect(result).toBe(FROM_SERVER);
  });

  it('opens straight from the cache once the data is in memory', async () => {
    qc().setQueryData(qk.ventures, []);
    const { result, serverLoader } = await navigate(messagesLoader, '/app/messages');
    expect(serverLoader).not.toHaveBeenCalled();
    expect(result).toEqual({ dehydrated: undefined });
  });

  it('needs every query the Today feed renders from, and still greets the person', async () => {
    qc().setQueryData(qk.ventures, []);
    qc().setQueryData(qk.people(), { items: [], meta: {} });
    expect((await navigate(todayLoader, '/app')).serverLoader).toHaveBeenCalledOnce();

    qc().setQueryData(qk.ventureFeed, { pages: [], pageParams: [] });
    const { result, serverLoader } = await navigate(todayLoader, '/app');
    expect(serverLoader).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      greeting: expect.stringMatching(/^Good /) as unknown,
      day: expect.any(String) as unknown,
      dehydrated: undefined,
    });
  });

  it('checks the list of the tab or search the URL asks for', async () => {
    qc().setQueryData(qk.ventures, []);
    expect((await navigate(venturesLoader, '/app/ventures')).serverLoader).not.toHaveBeenCalled();
    expect(
      (await navigate(venturesLoader, '/app/ventures?tab=explore')).serverLoader,
    ).toHaveBeenCalledOnce();

    expect((await navigate(searchLoader, '/app/search')).result).toEqual({
      q: '',
      dehydrated: undefined,
    });
    expect((await navigate(searchLoader, '/app/search?q=design')).serverLoader).toHaveBeenCalled();
  });
});

describe('an ended session', () => {
  const unauthorized = new ApiError('UNAUTHORIZED', 'Sign in', 401);

  it('sends the person to log in and back to the same page', () => {
    expect(loginRedirect(unauthorized, { pathname: '/app/people', search: '?q=a b' })).toBe(
      `/login?next=${encodeURIComponent('/app/people?q=a b')}`,
    );
  });

  it('leaves other errors and pages outside the app alone', () => {
    expect(
      loginRedirect(new ApiError('FORBIDDEN', 'No', 403), { pathname: '/app', search: '' }),
    ).toBeNull();
    expect(loginRedirect(unauthorized, { pathname: '/login', search: '' })).toBeNull();
    expect(loginRedirect(new Error('boom'), { pathname: '/app', search: '' })).toBeNull();
  });
});
