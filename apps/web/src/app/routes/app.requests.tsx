import { HydrationBoundary } from '@tanstack/react-query';
import { Requests } from '~/features/requests/Requests';
import { queries } from '~/lib/queries';
import { qk } from '~/lib/query-keys';
import { cached } from '../cache-first';
import { servicesContext } from '../context';
import { ignore, prefetch } from '../prefetch.server';
import type { Route } from './+types/app.requests';

export async function loader({ context }: Route.LoaderArgs) {
  const { api } = context.get(servicesContext);
  // Notifications are prefetched by the /app layout; ventures feed the Sent tab.
  return { dehydrated: await prefetch((qc) => qc.query(queries.ventures(api)).catch(ignore)) };
}

/** In-app navigation: open from the cache when the ventures are already loaded. */
export async function clientLoader({ serverLoader }: Route.ClientLoaderArgs) {
  if (cached(qk.ventures)) return { dehydrated: undefined };
  return serverLoader();
}

export function meta(): Route.MetaDescriptors {
  return [{ title: 'Requests — Begin' }];
}

export default function RequestsRoute({ loaderData }: Route.ComponentProps) {
  return (
    <HydrationBoundary state={loaderData.dehydrated}>
      <Requests />
    </HydrationBoundary>
  );
}
