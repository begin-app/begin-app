import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { PersonAvatar } from '~/components/shared/PersonAvatar';
import { Button } from '~/components/ui/Button';
import { describeError } from '~/lib/api-error';
import { shortDate } from '~/lib/dates';
import { qk } from '~/lib/query-keys';
import { useUi } from '~/stores/StoresProvider';
import type { Connection } from '~/types/api';
import {
  acceptConnection,
  declineConnection,
  fetchConnections,
  removeConnection,
} from '../people/discovery';
import styles from './Requests.module.css';

export const incomingConnectionsQuery = (api: ReturnType<typeof useApi>) => ({
  queryKey: qk.connections('pending', 'incoming'),
  queryFn: () => fetchConnections(api, 'pending', 'incoming'),
});

export const outgoingConnectionsQuery = (api: ReturnType<typeof useApi>) => ({
  queryKey: qk.connections('pending', 'outgoing'),
  queryFn: () => fetchConnections(api, 'pending', 'outgoing'),
});

function useRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: qk.connectionsAll }),
      qc.invalidateQueries({ queryKey: qk.discoverAll }),
      qc.invalidateQueries({ queryKey: qk.notifications }),
    ]);
}

/** People asking to connect: accept (then message) or decline (they are not told). */
export function IncomingConnections({ items }: { items: Connection[] }) {
  const api = useApi();
  const toast = useUi((s) => s.toast);
  const openPerson = useUi((s) => s.openPerson);
  const navigate = useNavigate();
  const refresh = useRefresh();
  const accept = useMutation({
    mutationFn: (c: Connection) => acceptConnection(api, c.id),
    onSuccess: async (c) => {
      toast(`You and ${c.person.name} are connected.`);
      await refresh();
    },
    onError: (error) => toast(describeError(error), 'error'),
  });
  const decline = useMutation({
    mutationFn: (c: Connection) => declineConnection(api, c.id),
    onSuccess: async () => {
      toast('Request declined. They aren’t told.', 'info');
      await refresh();
    },
    onError: (error) => toast(describeError(error), 'error'),
  });

  return (
    <section aria-labelledby="connect-in" className={styles.group}>
      <h2 id="connect-in" className={styles.groupTitle}>
        Want to connect
      </h2>
      <ul className={styles.list} aria-label="Connection requests">
        {items.map((c) => (
          <li key={c.id} className={styles.row}>
            <div className={styles.rowHead}>
              <button
                type="button"
                className={styles.personLink}
                onClick={() => {
                  openPerson(c.person.userId);
                }}
              >
                <PersonAvatar id={c.person.userId} size={36} />
                <span>
                  <span className={styles.rowTitle}>{c.person.name}</span>
                  <span className={styles.muted}>
                    {c.person.headline ?? 'On Begin'} · {shortDate(c.createdAt)}
                  </span>
                </span>
              </button>
              <div className={styles.rowActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    decline.mutate(c);
                  }}
                  disabled={decline.isPending || accept.isPending}
                >
                  Decline
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    accept.mutate(c);
                  }}
                  loading={accept.isPending && accept.variables.id === c.id}
                  loadingLabel="Accepting"
                >
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void navigate(`/app/messages?with=${encodeURIComponent(c.person.userId)}`)
                  }
                >
                  Message
                </Button>
              </div>
            </div>
            {c.note && <p className={styles.note}>“{c.note}”</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Requests the viewer sent that are still waiting. */
export function OutgoingConnections({ items }: { items: Connection[] }) {
  const api = useApi();
  const toast = useUi((s) => s.toast);
  const refresh = useRefresh();
  const withdraw = useMutation({
    mutationFn: (c: Connection) => removeConnection(api, c.id),
    onSuccess: async () => {
      toast('Request withdrawn.', 'info');
      await refresh();
    },
    onError: (error) => toast(describeError(error), 'error'),
  });
  return (
    <section aria-labelledby="connect-out" className={styles.group}>
      <h2 id="connect-out" className={styles.groupTitle}>
        Waiting to connect
      </h2>
      <ul className={styles.list} aria-label="Sent connection requests">
        {items.map((c) => (
          <li key={c.id} className={styles.row}>
            <div className={styles.rowHead}>
              <div className={styles.personLink}>
                <PersonAvatar id={c.person.userId} size={36} />
                <span>
                  <span className={styles.rowTitle}>{c.person.name}</span>
                  <span className={styles.muted}>Sent {shortDate(c.createdAt)}</span>
                </span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  withdraw.mutate(c);
                }}
                loading={withdraw.isPending && withdraw.variables.id === c.id}
                loadingLabel="Withdrawing"
              >
                Withdraw
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
