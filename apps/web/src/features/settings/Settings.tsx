import { useQuery } from '@tanstack/react-query';
import { Form } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { PageHeader } from '~/components/shared/PageHeader';
import { Button } from '~/components/ui/Button';
import { LoadingRows, Notice, QueryError } from '~/components/ui/Feedback';
import { Toggle } from '~/components/ui/Toggle';
import { desktopAlertsSupported } from '~/hooks/useDesktopAlerts';
import { useSessionUser } from '~/hooks/useSessionUser';
import { describeError } from '~/lib/api-error';
import { queries } from '~/lib/queries';
import { useExtras, useLocal, useUi } from '~/stores/StoresProvider';
import { draftFromProfile, type ProfileDraft } from '../profile/api';
import { useSaveProfile } from '../profile/useSaveProfile';
import { DiscoverySettings } from './DiscoverySettings';
import styles from './Settings.module.css';

export function Settings() {
  const api = useApi();
  const user = useSessionUser();
  const profile = useQuery(queries.myProfile(api));
  const extras = useExtras(user.id);
  const setExtras = useLocal((s) => s.setExtras);
  const toast = useUi((s) => s.toast);
  const save = useSaveProfile(user.id);

  /** Privacy changes that affect the page are saved to the API at once ("Changes save instantly"). */
  function savePrivacy(patch: Partial<Pick<ProfileDraft, 'hideYear' | 'hideBranch' | 'isPublic'>>) {
    if (!profile.data) return;
    const draft = { ...draftFromProfile(user, profile.data, extras), ...patch };
    save.mutate(
      { draft, user, profile: profile.data },
      {
        onSuccess: () => toast('Saved.'),
        onError: (error) => toast(describeError(error), 'error'),
      },
    );
  }

  async function setAlerts(on: boolean) {
    if (!on) {
      setExtras(user.id, { desktopAlerts: false });
      return;
    }
    if (!desktopAlertsSupported()) {
      toast('This browser cannot show desktop alerts.', 'error');
      return;
    }
    const permission =
      window.Notification.permission === 'granted'
        ? 'granted'
        : await window.Notification.requestPermission();
    if (permission === 'granted') {
      setExtras(user.id, { desktopAlerts: true });
      toast('Desktop alerts are on for this browser.');
    } else {
      toast(
        'The browser blocked alerts. Allow notifications for this site in its settings.',
        'error',
      );
    }
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Settings" subtitle="Control what others can see and how you sign in." />
      <div className={styles.grid}>
        <section className={styles.card} aria-labelledby="privacy">
          <div className={styles.cardHead}>
            <h2 id="privacy">Privacy</h2>
            <span className={styles.muted}>
              {save.isPending ? 'Saving…' : 'Changes save instantly'}
            </span>
          </div>
          {profile.isPending ? (
            <LoadingRows rows={3} height={48} label="Loading privacy settings" />
          ) : profile.isError ? (
            <QueryError error={profile.error} onRetry={() => void profile.refetch()} />
          ) : !profile.data ? (
            <Notice tone="info">Make your page first to change what others see.</Notice>
          ) : (
            <>
              <Toggle
                label="Show my page on campus"
                description="When off, you are hidden from People and search."
                checked={profile.data.isPublic}
                onChange={(on) => {
                  savePrivacy({ isPublic: on });
                }}
                disabled={save.isPending}
              />
              <Toggle
                label="Hide my year"
                description="Your year will not show on your page."
                checked={extras.hideYear}
                onChange={(on) => {
                  savePrivacy({ hideYear: on });
                }}
                disabled={save.isPending}
              />
              <Toggle
                label="Hide my branch"
                description="Your branch will not show on your page."
                checked={extras.hideBranch}
                onChange={(on) => {
                  savePrivacy({ hideBranch: on });
                }}
                disabled={save.isPending}
              />
              <Toggle
                label="Allow intro requests"
                description="Other students can send you a request. Kept on this device until Begin has intro requests."
                checked={extras.allowIntros}
                onChange={(on) => {
                  setExtras(user.id, { allowIntros: on });
                }}
              />
            </>
          )}
        </section>
        <DiscoverySettings />
        <section className={styles.card} aria-labelledby="alerts">
          <div className={styles.cardHead}>
            <h2 id="alerts">Alerts</h2>
            <span className={styles.muted}>This browser</span>
          </div>
          <Toggle
            label="Desktop alerts"
            description="Get a pop-up when a request or message arrives while this tab is in the background."
            checked={extras.desktopAlerts}
            onChange={(on) => void setAlerts(on)}
          />
        </section>
        <section className={styles.card} aria-labelledby="account">
          <h2 id="account">Account</h2>
          <div>
            <p className={styles.muted}>Signed in as</p>
            <p className={styles.email}>{user.email}</p>
          </div>
          <Form method="post" action="/logout" reloadDocument>
            <Button type="submit" variant="secondary">
              Log out
            </Button>
          </Form>
        </section>
      </div>
    </div>
  );
}
