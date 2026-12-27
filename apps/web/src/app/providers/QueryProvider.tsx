import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ApiError } from '~/lib/api-error';

export function createQueryClient(options: { onError?: (error: Error) => void } = {}) {
  return new QueryClient({
    queryCache: new QueryCache({ onError: options.onError }),
    defaultOptions: {
      queries: {
        // Hydrated SSR data stays fresh briefly so the client does not refetch it at once.
        staleTime: 30_000,
        retry: (count, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return count < 2;
        },
        refetchOnWindowFocus: false,
      },
    },
  });
}

let browserClient: QueryClient | null = null;

/**
 * The browser session's QueryClient once the app has mounted, for route `clientLoader`s that
 * open a page from the cache. Null on the server and before the app mounts.
 */
export function browserQueryClient(): QueryClient | null {
  return browserClient;
}

let leaving = false;

/**
 * Where to send someone whose session ended while on `location`, or null to stay. Pages opened
 * from the cache skip the server's session check, so an ended session shows up as a 401 from
 * a query instead: go to log in, as the server would have, and come back afterwards.
 */
export function loginRedirect(
  error: Error,
  location: { pathname: string; search: string },
): string | null {
  if (!(error instanceof ApiError) || !error.isUnauthorized) return null;
  if (!location.pathname.startsWith('/app')) return null;
  return `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

function onSessionEnded(error: Error) {
  if (leaving) return;
  const to = loginRedirect(error, window.location);
  if (!to) return;
  leaving = true;
  window.location.assign(to);
}

/** One QueryClient per React tree: a fresh one per SSR request, one for the browser session. */
export function QueryProvider({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const [queryClient] = useState(() => {
    if (client) return client;
    if (typeof window === 'undefined') return createQueryClient();
    browserClient = createQueryClient({ onError: onSessionEnded });
    return browserClient;
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
