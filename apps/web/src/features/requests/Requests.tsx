import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { Gate } from '~/components/illustrations/Buildings';
import { EmptyScene } from '~/components/shared/EmptyScene';
import { PageHeader } from '~/components/shared/PageHeader';
import { Button } from '~/components/ui/Button';
import { Chip } from '~/components/ui/Chip';
import { LoadingRows, Notice, QueryError } from '~/components/ui/Feedback';
import { TextField } from '~/components/ui/Field';
import { Segmented } from '~/components/ui/Segmented';
import { describeError } from '~/lib/api-error';
import { shortDate } from '~/lib/dates';
import { queries } from '~/lib/queries';
import { qk } from '~/lib/query-keys';
import { useUi } from '~/stores/StoresProvider';
import type { Notification } from '~/types/api';
import {
  acceptRequest,
  inviteCodeError,
  fetchSentRequests,
  markRead,
  receivedRequests,
  revokeRequest,
  type SentRequest,
} from './api';
import {
  IncomingConnections,
  incomingConnectionsQuery,
  OutgoingConnections,
  outgoingConnectionsQuery,
} from './ConnectionRequests';
import styles from './Requests.module.css';

type Tab = 'received' | 'sent';

export function Requests() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'sent' ? 'sent' : 'received';

  return (
    <div className={styles.page}>
      <PageHeader title="Requests" subtitle="A conversation starts once a request is accepted." />
      <Segmented
        label="Requests"
        hideLabel
        value={tab}
        onChange={(t) => {
          setParams(t === 'sent' ? { tab: 'sent' } : {}, {
            replace: true,
            preventScrollReset: true,
          });
        }}
        options={[
          { value: 'received', label: 'Received' },
          { value: 'sent', label: 'Sent' },
        ]}
        className={styles.tabs}
      />
      {tab === 'received' ? <Received /> : <Sent />}
    </div>
  );
}

function Received() {
  const api = useApi();
  const notifications = useQuery(queries.notifications(api));
  const connections = useQuery(incomingConnectionsQuery(api));
  // Accepted requests stay on screen (with a link to the venture) until the user leaves.
  const [joined, setJoined] = useState<Record<string, string>>({});
  if (notifications.isPending || connections.isPending)
    return <LoadingRows rows={2} label="Loading requests" />;
  if (notifications.isError)
    return <QueryError error={notifications.error} onRetry={() => void notifications.refetch()} />;
  if (connections.isError)
    return <QueryError error={connections.error} onRetry={() => void connections.refetch()} />;
  const waiting = receivedRequests(notifications.data).filter((n) => !n.readAt || joined[n.id]);
  const people = connections.data.items;
  if (waiting.length === 0 && people.length === 0) {
    return (
      <EmptyScene
        title="Nothing waiting at your gate"
        body="When someone asks to work with you, they arrive here."
        building={<Gate />}
        look={{ hair: 'bun', prop: 'sketchpad' }}
      />
    );
  }
  return (
    <>
      {people.length > 0 && <IncomingConnections items={people} />}
      {waiting.length > 0 && (
        <ul className={styles.list} aria-label="Received requests">
          {waiting.map((n) => (
            <ReceivedRow
              key={n.id}
              notification={n}
              joinedVentureId={joined[n.id] ?? null}
              onJoined={(ventureId) => {
                setJoined((j) => ({ ...j, [n.id]: ventureId }));
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function ReceivedRow({
  notification,
  joinedVentureId,
  onJoined,
}: {
  notification: Notification;
  joinedVentureId: string | null;
  onJoined: (ventureId: string) => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useUi((s) => s.toast);
  const [code, setCode] = useState('');

  const accept = useMutation({
    mutationFn: async () => {
      const result = await acceptRequest(api, code);
      await markRead(api, notification.id);
      return result;
    },
    onSuccess: async (result) => {
      onJoined(result.workspaceId);
      toast('You joined the venture.');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.ventures }),
        qc.invalidateQueries({ queryKey: qk.notifications }),
      ]);
    },
  });

  const decline = useMutation({
    mutationFn: () => markRead(api, notification.id),
    onSuccess: async () => {
      toast('Request set aside.', 'info');
      await qc.invalidateQueries({ queryKey: qk.notifications });
    },
    onError: (error) => toast(describeError(error), 'error'),
  });

  function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (code.trim()) accept.mutate();
  }

  return (
    <li className={styles.row}>
      <div className={styles.rowHead}>
        <div>
          <p className={styles.rowTitle}>You were invited to join a venture</p>
          <p className={styles.muted}>
            {shortDate(notification.createdAt)} · The person who invited you also has a code to
            share with you.
          </p>
        </div>
        <Chip tone="coral">Invite</Chip>
      </div>
      {joinedVentureId ? (
        <Notice tone="info">
          You are on the team now.{' '}
          <Link to={`/app/ventures?v=${joinedVentureId}`}>Open the venture</Link>
        </Notice>
      ) : (
        <form className={styles.acceptForm} onSubmit={submit}>
          <TextField
            label="Invite code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
            }}
            placeholder="Paste the code they sent you"
            autoComplete="off"
            error={accept.isError ? inviteCodeError(accept.error) : undefined}
          />
          <Button
            type="submit"
            disabled={!code.trim()}
            loading={accept.isPending}
            loadingLabel="Joining"
          >
            Accept
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              decline.mutate();
            }}
            loading={decline.isPending}
            loadingLabel="Declining"
          >
            Decline
          </Button>
        </form>
      )}
    </li>
  );
}

function Sent() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useUi((s) => s.toast);
  const ventures = useQuery(queries.ventures(api));
  const outgoing = useQuery(outgoingConnectionsQuery(api));
  const sent = useQuery({
    queryKey: qk.sentInvitations,
    queryFn: () => fetchSentRequests(api, ventures.data ?? []),
    enabled: ventures.isSuccess,
  });
  const revoke = useMutation({
    mutationFn: (inv: SentRequest) => revokeRequest(api, inv),
    onSuccess: async () => {
      toast('Invite withdrawn.', 'info');
      await qc.invalidateQueries({ queryKey: qk.sentInvitations });
    },
    onError: (error) => toast(describeError(error), 'error'),
  });

  if (ventures.isError)
    return <QueryError error={ventures.error} onRetry={() => void ventures.refetch()} />;
  if (sent.isError) return <QueryError error={sent.error} onRetry={() => void sent.refetch()} />;
  if (outgoing.isError)
    return <QueryError error={outgoing.error} onRetry={() => void outgoing.refetch()} />;
  if (!sent.data || !outgoing.data) return <LoadingRows rows={2} label="Loading sent requests" />;
  const pending = sent.data.filter((i) => i.status === 'pending');
  const people = outgoing.data.items;
  if (pending.length === 0 && people.length === 0) {
    return (
      <EmptyScene
        title="No requests out"
        body="Say hello to someone on People, or invite someone to a venture team from its page. Pending requests show up here."
        action={
          <Link className={styles.link} to="/app/ventures">
            Go to your ventures
          </Link>
        }
        building={<Gate />}
        look={{ hair: 'curly', prop: 'notebook' }}
      />
    );
  }
  return (
    <>
      {people.length > 0 && <OutgoingConnections items={people} />}
      {pending.length > 0 && (
        <ul className={styles.list} aria-label="Sent requests">
          {pending.map((inv) => (
            <li key={inv.id} className={styles.row}>
              <div className={styles.rowHead}>
                <div>
                  <p className={styles.rowTitle}>
                    {inv.email} · {inv.ventureName}
                  </p>
                  <p className={styles.muted}>
                    Sent {shortDate(inv.createdAt)} · as {inv.role} · expires{' '}
                    {shortDate(inv.expiresAt)}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    revoke.mutate(inv);
                  }}
                  loading={revoke.isPending && revoke.variables.id === inv.id}
                  loadingLabel="Withdrawing"
                >
                  Withdraw
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
