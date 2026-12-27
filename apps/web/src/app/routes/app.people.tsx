import { HydrationBoundary } from '@tanstack/react-query';
import { People } from '~/features/people/People';
import { queries } from '~/lib/queries';
import { qk } from '~/lib/query-keys';
import { cached } from '../cache-first';
import { servicesContext } from '../context';
import { ignore, prefetch } from '../prefetch.server';
import type { Route } from './+types/app.people';

export async function loader({ context }: Route.LoaderArgs) {
  const { api } = context.get(servicesContext);
  const dehydrated = await prefetch((qc) =>
    Promise.all([
      qc.query(queries.people(api)).catch(ignore),
      qc.query(queries.ventures(api)).catch(ignore),
    ]),
  );
  return { dehydrated };
}

/** In-app navigation: open from the cache when people and ventures are already loaded. */
export async function clientLoader({ serverLoader }: Route.ClientLoaderArgs) {
  if (cached(qk.people(), qk.ventures)) return { dehydrated: undefined };
  return serverLoader();
}

export function meta(): Route.MetaDescriptors {
  return [{ title: 'People — Begin' }];
}

export default function PeopleRoute({ loaderData }: Route.ComponentProps) {
  return (
    <HydrationBoundary state={loaderData.dehydrated}>
      <People />
    </HydrationBoundary>
  );
}
