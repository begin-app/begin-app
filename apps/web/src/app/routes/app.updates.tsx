import { HydrationBoundary } from '@tanstack/react-query';
import { Updates } from '~/features/updates/Updates';
import { queries } from '~/lib/queries';
import { qk } from '~/lib/query-keys';
import { cached } from '../cache-first';
import { servicesContext } from '../context';
import { ignore, prefetch } from '../prefetch.server';
import type { Route } from './+types/app.updates';

export async function loader({ context }: Route.LoaderArgs) {
  const { api } = context.get(servicesContext);
  return { dehydrated: await prefetch((qc) => qc.query(queries.ventures(api)).catch(ignore)) };
}

/** In-app navigation: open from the cache when the ventures are already loaded. */
export async function clientLoader({ serverLoader }: Route.ClientLoaderArgs) {
  if (cached(qk.ventures)) return { dehydrated: undefined };
  return serverLoader();
}

export function meta(): Route.MetaDescriptors {
  return [{ title: 'Updates — Begin' }];
}

export default function UpdatesRoute({ loaderData }: Route.ComponentProps) {
  return (
    <HydrationBoundary state={loaderData.dehydrated}>
      <Updates />
    </HydrationBoundary>
  );
}
