import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Send } from 'lucide-react';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { Chair } from '~/components/illustrations/Buildings';
import { EmptyScene } from '~/components/shared/EmptyScene';
import md from '~/components/shared/MasterDetail.module.css';
import { PersonAvatar } from '~/components/shared/PersonAvatar';
import { Button, ButtonLink } from '~/components/ui/Button';
import { LoadingRows, QueryError } from '~/components/ui/Feedback';
import { useSessionUser } from '~/hooks/useSessionUser';
import { describeError } from '~/lib/api-error';
import { cx } from '~/lib/cx';
import { shortDate } from '~/lib/dates';
import { queries } from '~/lib/queries';
import { qk } from '~/lib/query-keys';
import { markRead } from '../requests/api';
import { canContribute, openAsks, type Ask } from '../ventures/api';
import { fetchComments, fetchThreads, sendComment } from './api';
import styles from './Messages.module.css';

/** Conversations on open calls (task comments), shown under Messages → Open call threads. */
export function OpenCallThreads() {
  const api = useApi();
  const me = useSessionUser();
  const [params, setParams] = useSearchParams();
  const ventures = useQuery(queries.ventures(api));
  const notifications = useQuery(queries.notifications(api));
  const asks = openAsks(ventures.data ?? []);
  const threads = useQuery({
    queryKey: [...qk.threads, asks.map((a) => a.id).join(',')],
    queryFn: () => fetchThreads(api, asks, notifications.data ?? []),
    enabled: ventures.isSuccess && notifications.isSuccess,
  });

  const selectedId = params.get('thread');
  const selected = asks.find((a) => a.id === selectedId) ?? null;

  function select(id: string | null) {
    setParams(id ? { thread: id } : {}, { replace: true, preventScrollReset: true });
  }

  const error = ventures.error ?? notifications.error ?? threads.error;
  const list = threads.data ?? [];

  let content;
  if (error) {
    content = (
      <QueryError
        error={error}
        onRetry={() =>
          void Promise.all([ventures.refetch(), notifications.refetch(), threads.refetch()])
        }
      />
    );
  } else if (!threads.data) {
    content = <LoadingRows rows={3} label="Loading conversations" />;
  } else if (list.length === 0 && !selected) {
    content = (
      <EmptyScene
        title="Your seat is saved"
        body="Once someone accepts your request, the conversation opens here."
        action={<ButtonLink to="/app/people">Find people</ButtonLink>}
        building={<Chair />}
        look={{ hair: 'fringe', prop: 'notebook' }}
      />
    );
  } else {
    const shown = selected ?? list[0]?.ask ?? null;
    content = (
      <div className={md.grid}>
        <ul className={md.list} aria-label="Conversations">
          {selected && !list.some((t) => t.ask.id === selected.id) && (
            <li>
              <button type="button" className={cx(md.item, md.itemSelected)} aria-current="true">
                <PersonAvatar id={selected.createdById ?? selected.id} size={40} />
                <span className={md.itemText}>
                  <span className={md.itemTitle}>{selected.title}</span>
                  <span className={md.itemMeta}>{selected.ventureName} · new conversation</span>
                </span>
              </button>
            </li>
          )}
          {list.map((t) => (
            <li key={t.ask.id}>
              <button
                type="button"
                className={cx(md.item, shown?.id === t.ask.id && md.itemSelected)}
                aria-current={shown?.id === t.ask.id ? 'true' : undefined}
                onClick={() => {
                  select(t.ask.id);
                }}
              >
                <PersonAvatar id={t.last?.authorId ?? t.ask.createdById ?? t.ask.id} size={40} />
                <span className={md.itemText}>
                  <span className={md.itemTitle}>
                    {t.ask.title}
                    {t.unread > 0 && <span className={styles.unread}>{t.unread} new</span>}
                  </span>
                  <span className={md.itemMeta}>{t.ask.ventureName}</span>
                  <span className={cx(md.itemMeta, styles.preview)}>
                    {t.last
                      ? `${t.last.authorName ?? 'Someone'}: ${t.last.body}`
                      : 'No messages yet'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {shown && (
          <Conversation
            key={shown.id}
            ask={shown}
            canWrite={(() => {
              const v = ventures.data?.find((x) => x.id === shown.ventureId);
              return v ? canContribute(v, me.id) : false;
            })()}
            onBack={() => {
              select(null);
            }}
          />
        )}
      </div>
    );
  }

  return <div className={selected ? md.hasSelection : md.noSelection}>{content}</div>;
}

function Conversation({
  ask,
  canWrite,
  onBack,
}: {
  ask: Ask;
  canWrite: boolean;
  onBack: () => void;
}) {
  const api = useApi();
  const me = useSessionUser();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const comments = useQuery({
    queryKey: qk.comments(ask.id),
    queryFn: () => fetchComments(api, ask.id),
    refetchInterval: 15_000,
  });
  const notifications = useQuery(queries.notifications(api));

  // Opening a conversation reads its "new comment" notifications.
  const unreadIds = (notifications.data ?? [])
    .filter((n) => n.type === 'task_commented' && !n.readAt && n.data?.taskId === ask.id)
    .map((n) => n.id)
    .join(',');
  useEffect(() => {
    if (!unreadIds) return;
    void Promise.all(unreadIds.split(',').map((id) => markRead(api, id)))
      .then(() => qc.invalidateQueries({ queryKey: qk.notifications }))
      .catch(() => undefined);
  }, [api, qc, unreadIds]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [comments.data?.length]);

  const send = useMutation({
    mutationFn: () => sendComment(api, ask.id, body),
    onSuccess: async () => {
      setBody('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.comments(ask.id) }),
        qc.invalidateQueries({ queryKey: qk.threads }),
      ]);
    },
  });

  function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (body.trim()) send.mutate();
  }

  return (
    <section className={cx(md.detail, styles.conversation)} aria-labelledby="thread-title">
      <Button
        variant="ghost"
        size="sm"
        className={md.back}
        icon={<ArrowLeft size={16} />}
        onClick={onBack}
      >
        All conversations
      </Button>
      <header className={styles.head}>
        <h2 id="thread-title" className={md.detailTitle}>
          {ask.title}
        </h2>
        <p className={md.detailSub}>
          <Link to={`/app/open-calls?ask=${ask.id}`}>{ask.ventureName}</Link>
        </p>
      </header>
      <div className={styles.messages} aria-live="polite">
        {comments.isPending ? (
          <LoadingRows rows={2} height={48} label="Loading messages" />
        ) : comments.isError ? (
          <QueryError error={comments.error} onRetry={() => void comments.refetch()} />
        ) : comments.data.length === 0 ? (
          <p className={styles.empty}>No messages yet. Say what you are thinking about this ask.</p>
        ) : (
          <ol className={styles.bubbles}>
            {comments.data.map((c) => {
              const mine = c.authorId === me.id;
              return (
                <li key={c.id} className={cx(styles.bubbleRow, mine && styles.mine)}>
                  {!mine && <PersonAvatar id={c.authorId ?? c.id} size={32} />}
                  <div className={styles.bubble}>
                    <span className={styles.author}>
                      {mine ? 'You' : (c.authorName ?? 'Someone')} · {shortDate(c.createdAt)}
                    </span>
                    <p>{c.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div ref={endRef} />
      </div>
      {!canWrite ? (
        <p className={styles.readOnly}>
          You can read this conversation. Ask the venture owner to add you to its page to reply.
        </p>
      ) : (
        <form className={styles.compose} onSubmit={submit}>
          <label htmlFor="compose" className="visually-hidden">
            Write a message
          </label>
          <textarea
            id="compose"
            className={styles.input}
            rows={2}
            value={body}
            maxLength={5000}
            placeholder="Write a message"
            onChange={(e) => {
              setBody(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (body.trim()) send.mutate();
              }
            }}
          />
          <Button
            type="submit"
            icon={<Send size={16} />}
            disabled={!body.trim()}
            loading={send.isPending}
            loadingLabel="Sending"
          >
            Send
          </Button>
        </form>
      )}
      {send.isError && (
        <p role="alert" className={styles.error}>
          {describeError(send.error)}
        </p>
      )}
    </section>
  );
}
