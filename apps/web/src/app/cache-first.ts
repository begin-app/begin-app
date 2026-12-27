import type { QueryKey } from '@tanstack/react-query';
import { browserQueryClient } from './providers/QueryProvider';

/**
 * Whether the browser already holds every query a page renders from.
 *
 * A route's `clientLoader` uses this on in-app navigation: when it is true the page opens
 * straight from the cache, and its queries refresh in the background once stale (30 s),
 * instead of the click waiting on a server round trip (session check, then the loader's API
 * calls) for data that is already in memory. When it is false the route calls its server
 * loader as before, so a first visit still arrives with its data rendered.
 */
export function cached(...keys: QueryKey[]): boolean {
  const qc = browserQueryClient();
  return qc !== null && keys.every((key) => qc.getQueryData(key) !== undefined);
}
