import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { Button } from '~/components/ui/Button';
import { Dialog } from '~/components/ui/Dialog';
import { Notice } from '~/components/ui/Feedback';
import { PersonAvatar } from '~/components/shared/PersonAvatar';
import { describeError } from '~/lib/api-error';
import { firstName } from '~/lib/character';
import { qk } from '~/lib/query-keys';
import { useUi } from '~/stores/StoresProvider';
import type { SayHelloTarget } from '~/stores/ui';
import { requestConnection } from './discovery';
import styles from './SayHelloDialog.module.css';

/**
 * "Say hello to Rohit": a prefilled note sent with a connection request. They get a
 * notification and can accept it on Requests; either of you can also start a conversation in
 * Messages right away.
 */
export function SayHelloDialog() {
  const target = useUi((s) => s.sayHello);
  return target ? <SayHello key={target.userId} target={target} /> : null;
}

function SayHello({ target }: { target: SayHelloTarget }) {
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const close = useUi((s) => s.closeSayHello);
  const [note, setNote] = useState(target.note);
  const [state, setState] = useState<'editing' | 'sending' | 'sent'>('editing');
  const [error, setError] = useState<string | null>(null);
  const first = firstName(target.name);

  async function send() {
    setState('sending');
    setError(null);
    try {
      await requestConnection(api, target.userId, note);
      setState('sent');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.discoverAll }),
        qc.invalidateQueries({ queryKey: qk.connectionsAll }),
      ]);
    } catch (e) {
      setError(describeError(e));
      setState('editing');
    }
  }

  function message() {
    close();
    void navigate(`/app/messages?with=${encodeURIComponent(target.userId)}`);
  }

  return (
    <Dialog
      open
      onClose={close}
      title={`Say hello to ${first}`}
      icon={<PersonAvatar id={target.userId} size={30} />}
      footer={
        state === 'sent' ? (
          <>
            <Button variant="secondary" onClick={close}>
              Done
            </Button>
            <Button onClick={message}>Message {first}</Button>
          </>
        ) : (
          <>
            <span className={styles.footnote}>{first} sees your page and this note.</span>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={() => void send()} disabled={!note.trim() || state === 'sending'}>
              {state === 'sending' ? 'Sending…' : 'Send request'}
            </Button>
          </>
        )
      }
    >
      <label htmlFor="hello-note" className="visually-hidden">
        Your note to {first}
      </label>
      <textarea
        id="hello-note"
        data-autofocus
        className={styles.note}
        value={note}
        maxLength={300}
        onChange={(e) => {
          setNote(e.target.value);
        }}
        readOnly={state !== 'editing'}
      />
      {state === 'sent' && (
        <Notice tone="info" title="Request sent" className={styles.notice}>
          {first} will see your note under Requests. You can also message them now.
        </Notice>
      )}
      {error && (
        <Notice tone="error" title="Your request wasn’t sent" className={styles.notice}>
          {error}
        </Notice>
      )}
    </Dialog>
  );
}
