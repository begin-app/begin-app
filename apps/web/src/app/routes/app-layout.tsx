import { HydrationBoundary } from '@tanstack/react-query';
import { Outlet, redirect } from 'react-router';
import { AppShell } from '~/app/layouts/AppShell';
import { fetchMyProfile } from '~/features/profile/api';
import { queries } from '~/lib/queries';
import { qk } from '~/lib/query-keys';
import { getWebConfig } from '~/lib/server/env.server';
import { servicesContext, sessionContext } from '../context';
import { requireSession } from '../middleware.server';
import { ignore, prefetch } from '../prefetch.server';
import type { Route } from './+types/app-layout';

export const middleware: Route.MiddlewareFunction[] = [requireSession];

export async function loader({ context }: Route.LoaderArgs) {
  const session = context.get(sessionContext);
  const { api } = context.get(servicesContext);
  const profile = await fetchMyProfile(api);
  if (!profile) throw redirect('/onboarding');
  const dehydrated = await prefetch(async (qc) => {
    qc.setQueryData(qk.myProfile, profile);
    await qc.query(queries.notifications(api)).catch(ignore);
  });
  return {
    user: {
      id: session.user.id,
      name: profile.name || session.user.name,
      email: session.user.email,
    },
    realtimeUrl: getWebConfig().realtimeUrl,
    dehydrated,
  };
}

export default function AppLayout({ loaderData }: Route.ComponentProps) {
  return (
    <HydrationBoundary state={loaderData.dehydrated}>
      <AppShell user={loaderData.user} realtimeUrl={loaderData.realtimeUrl}>
        <Outlet />
      </AppShell>
    </HydrationBoundary>
  );
}
