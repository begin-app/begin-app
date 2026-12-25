import { useQueryClient } from '@tanstack/react-query';
import { Flag, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '~/app/providers/ApiProvider';
import { Button } from '~/components/ui/Button';
import { Notice } from '~/components/ui/Feedback';
import { SelectField, TextAreaField } from '~/components/ui/Field';
import { describeError } from '~/lib/api-error';
import { firstName } from '~/lib/character';
import { qk } from '~/lib/query-keys';
import { useUi } from '~/stores/StoresProvider';
import { blockPerson, REPORT_REASON_LABELS, reportPerson } from './discovery';
import styles from './PersonPanel.module.css';

type Reason = keyof typeof REPORT_REASON_LABELS;

/** Block and report, at the end of a person's panel. */
export function SafetyActions({
  userId,
  name,
  onBlocked,
}: {
  userId: string;
  name: string;
  onBlocked: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useUi((s) => s.toast);
  const [mode, setMode] = useState<'idle' | 'confirm-block' | 'report'>('idle');
  const [reason, setReason] = useState<Reason>('spam');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = firstName(name);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const block = () =>
    run(async () => {
      await blockPerson(api, userId);
      await Promise.all(
        [qk.discoverAll, qk.connectionsAll, qk.blocks, qk.conversations, ['people']].map((key) =>
          qc.invalidateQueries({ queryKey: key }),
        ),
      );
      toast(`${first} is blocked. You won’t see each other on Begin.`);
      onBlocked();
    });

  const report = () =>
    run(async () => {
      await reportPerson(api, userId, reason, details);
      toast('Thanks. Your report was sent to the Begin team.');
      setMode('idle');
      setDetails('');
    });

  return (
    <section className={styles.section} aria-label="Safety">
      {mode === 'idle' && (
        <div className={styles.safety}>
          <Button
            variant="ghost"
            size="sm"
            icon={<ShieldOff size={16} />}
            onClick={() => {
              setMode('confirm-block');
            }}
          >
            Block {first}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<Flag size={16} />}
            onClick={() => {
              setMode('report');
            }}
          >
            Report
          </Button>
        </div>
      )}
      {mode === 'confirm-block' && (
        <Notice tone="info" title={`Block ${first}?`}>
          You won’t see each other in People, search or Messages, and any request between you is
          removed. {first} isn’t told. You can unblock in Settings.
          <div className={styles.safety}>
            <Button size="sm" onClick={() => void block()} disabled={busy}>
              {busy ? 'Blocking…' : `Block ${first}`}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setMode('idle');
              }}
            >
              Cancel
            </Button>
          </div>
        </Notice>
      )}
      {mode === 'report' && (
        <div className={styles.report}>
          <SelectField
            label={`What is wrong with ${first}’s page or messages?`}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value as Reason);
            }}
            options={Object.entries(REPORT_REASON_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <TextAreaField
            label="Anything else (optional)"
            value={details}
            maxLength={1000}
            onChange={(e) => {
              setDetails(e.target.value);
            }}
          />
          <div className={styles.safety}>
            <Button size="sm" onClick={() => void report()} disabled={busy}>
              {busy ? 'Sending…' : 'Send report'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setMode('idle');
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && (
        <Notice tone="error" title="That didn’t work">
          {error}
        </Notice>
      )}
    </section>
  );
}
