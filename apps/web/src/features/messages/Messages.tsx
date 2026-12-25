import { useSearchParams } from 'react-router';
import md from '~/components/shared/MasterDetail.module.css';
import { PageHeader } from '~/components/shared/PageHeader';
import { Segmented } from '~/components/ui/Segmented';
import { DirectMessages } from './DirectMessages';
import styles from './Messages.module.css';
import { OpenCallThreads } from './OpenCallThreads';

type Tab = 'direct' | 'threads';

const TABS = [
  { value: 'direct', label: 'Direct messages' },
  { value: 'threads', label: 'Open call threads' },
] as const;

/** Messages: live direct and group conversations, and the comment threads on open calls. */
export function Messages() {
  const [params, setParams] = useSearchParams();
  // `?thread=` links (from notifications) predate the tabs and still open the threads tab.
  const tab: Tab = params.get('tab') === 'threads' || params.has('thread') ? 'threads' : 'direct';

  return (
    <div className={md.page}>
      <PageHeader
        title="Messages"
        subtitle={
          tab === 'direct'
            ? 'Talk one-to-one or in groups, live.'
            : 'Talk with your teams about each open call.'
        }
      />
      <Segmented
        label="Show"
        hideLabel
        className={styles.tabs}
        options={TABS}
        value={tab}
        onChange={(next) => {
          setParams(next === 'threads' ? { tab: 'threads' } : {}, {
            replace: true,
            preventScrollReset: true,
          });
        }}
      />
      {tab === 'direct' ? <DirectMessages /> : <OpenCallThreads />}
    </div>
  );
}
