import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { ApiProvider } from '~/app/providers/ApiProvider';
import { Toaster } from '~/components/shared/Toaster';
import { RealtimeProvider } from '~/features/messages/realtime/RealtimeProvider';
import type { ApiClient } from '~/lib/api';
import { StoresProvider } from '~/stores/StoresProvider';

export interface ScreenUser {
  id: string;
  name: string;
  email: string;
}

/**
 * Renders a screen the way the app does: inside the API, query, store and realtime providers and under the
 * `/app` layout route (whose loader data is the signed-in user). Other paths render a marker so
 * tests can assert where a link or navigation went.
 */
export function renderScreen(
  screen: ReactNode,
  {
    api,
    user,
    path = '/app/x',
    url = path,
    realtimeUrl = null,
  }: {
    api: ApiClient;
    user: ScreenUser;
    path?: string;
    url?: string;
    /** WebSocket URL for live updates; null renders without a connection. */
    realtimeUrl?: string | null;
  },
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      {
        id: 'routes/app-layout',
        path: '/app',
        loader: () => ({ user }),
        HydrateFallback: () => null,
        element: <Outlet />,
        children: [
          { path: path.replace(/^\/app\/?/, ''), element: screen },
          { path: '*', element: <p data-testid="elsewhere">elsewhere</p> },
        ],
      },
      { path: '*', element: <p data-testid="elsewhere">elsewhere</p> },
    ],
    { initialEntries: [url] },
  );
  const result = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider origin="http://api.test" client={api}>
        <StoresProvider>
          {/* As in AppShell: one realtime provider around every signed-in screen. */}
          <RealtimeProvider url={realtimeUrl} meId={user.id}>
            <RouterProvider router={router} />
          </RealtimeProvider>
          <Toaster />
        </StoresProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { ...result, router, queryClient };
}
