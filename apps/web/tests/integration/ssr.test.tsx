/**
 * Server rendering, in Node (no DOM): loaders' prefetched data is in the first HTML, and two
 * concurrent requests never see each other's data or state.
 */
import { HydrationBoundary } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiProvider } from '~/app/providers/ApiProvider';
import { QueryProvider } from '~/app/providers/QueryProvider';
import { ignore, prefetch } from '~/app/prefetch.server';
import { Landing } from '~/features/landing/Landing';
import { OpenCalls } from '~/features/open-calls/OpenCalls';
import { createAsk, createVenture, fetchVentures } from '~/features/ventures/api';
import type { ApiClient } from '~/lib/api';
import { queries } from '~/lib/queries';
import { StoresProvider } from '~/stores/StoresProvider';
import { startBackend, type Backend } from './support/backend';

let backend: Backend;

beforeAll(async () => {
  backend = await startBackend();
});
afterAll(() => {
  backend.cleanup();
});

function serverRender(
  ui: React.ReactNode,
  user: { id: string; name: string; email: string },
  api: ApiClient,
  url: string,
) {
  const router = createMemoryRouter(
    [
      {
        id: 'routes/app-layout',
        path: '/app',
        element: <Outlet />,
        children: [{ path: '*', element: ui }],
      },
    ],
    { initialEntries: [url], hydrationData: { loaderData: { 'routes/app-layout': { user } } } },
  );
  return renderToString(
    <QueryProvider>
      <ApiProvider origin="http://web.test" client={api}>
        <StoresProvider>
          <RouterProvider router={router} />
        </StoresProvider>
      </ApiProvider>
    </QueryProvider>,
  );
}

async function openCallsHtml(api: ApiClient, user: { id: string; name: string; email: string }) {
  const dehydrated = await prefetch((qc) => qc.query(queries.ventures(api)).catch(ignore));
  return serverRender(
    <HydrationBoundary state={dehydrated}>
      <OpenCalls />
    </HydrationBoundary>,
    user,
    api,
    '/app/open-calls',
  );
}

describe('SSR', () => {
  it('renders prefetched data into the first HTML, per user', async () => {
    const a = await backend.user('Server Alice');
    const b = await backend.user('Server Bob');
    const id = await createVenture(a.api, {
      name: 'Washr',
      oneLine: 'Slots',
      problem: '',
      idea: '',
      topics: [],
      stageIndex: 0,
    });
    const venture = (await fetchVentures(a.api)).find((v) => v.id === id)!;
    await createAsk(a.api, venture, {
      title: 'Alice only ask',
      description: '',
      skills: [],
      hours: 2,
      role: '',
      gets: '',
    });

    const [htmlA, htmlB] = await Promise.all([
      openCallsHtml(a.api, a.user),
      openCallsHtml(b.api, b.user),
    ]);
    expect(htmlA).toContain('Alice only ask');
    expect(htmlA).not.toContain('Loading open calls');
    expect(htmlB).not.toContain('Alice only ask');
    expect(htmlB).toContain('No open calls yet');
  });

  it('renders the error state, not a crash, when the prefetch fails', async () => {
    const html = await openCallsHtml(backend.anonymous(), {
      id: 'x',
      name: 'X',
      email: 'x@x.test',
    });
    // A failed prefetch is left out; the client then fetches and shows loading or error.
    expect(html).toContain('Loading open calls');
  });

  it('renders the landing page without browser globals', () => {
    const html = renderToString(
      <StoresProvider>
        <RouterProvider
          router={createMemoryRouter([{ path: '/', element: <Landing signedIn={false} /> }])}
        />
      </StoresProvider>,
    );
    expect(html).toContain('The people, startups and work on this page are examples.');
    expect(html).toContain('href="/signup');
    // Nothing important waits for an animation: every beat and its words are in the first HTML.
    for (const id of [
      'lost',
      'how-it-works',
      'places',
      'highlights',
      'people',
      'steps',
      'questions',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    for (const text of [
      'Your startup is one person short.',
      'Startups keep',
      'Anyone know a designer?',
      'That is why Begin exists.',
      'Help us draw our booking screen',
      'Friends of friends',
      'Booking screens for a clinic',
      'One plain sentence is enough to start.',
      'If you can build, sell, draw or write, startups can find you too.',
      'People you could meet.',
      'I ran the opening weekend for a neighbourhood book shop.',
      'Agree on a first task and begin together.',
      'I do not code. Will anyone want me?',
      'Show your work',
    ]) {
      expect(html).toContain(text);
    }
    // The characters are drawn on the server, rigged, with no duplicate ids.
    expect(html).toContain('data-part="leg-l"');
    expect(html).not.toMatch(/\sid="Vector/);
  });
});
