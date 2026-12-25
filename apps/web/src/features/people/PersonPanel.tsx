import { useQuery } from '@tanstack/react-query';
import { ExternalLink, MessageSquare } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { Bullet, Chip, ChipList } from '~/components/ui/Chip';
import { Sheet } from '~/components/ui/Dialog';
import { Button } from '~/components/ui/Button';
import { LoadingRows, QueryError } from '~/components/ui/Feedback';
import { PersonCharacter } from '~/components/shared/PersonAvatar';
import { firstName } from '~/lib/character';
import { academicLine, parseHeadline } from '~/lib/profile-format';
import { useSessionUser } from '~/hooks/useSessionUser';
import { queries } from '~/lib/queries';
import { useLocal, usePeopleState, useUi } from '~/stores/StoresProvider';
import { helloNote, inTheirWords, rankPeople, whyYouTwo } from './api';
import { SafetyActions } from './SafetyActions';
import styles from './PersonPanel.module.css';

const LINK_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  github: 'GitHub',
  x: 'Twitter',
  website: 'Portfolio',
  dribbble: 'Dribbble',
  behance: 'Behance',
  youtube: 'YouTube',
};

/** Right-hand profile panel opened from any person card. */
export function PersonPanel() {
  const api = useApi();
  const userId = useUi((s) => s.personPanelId);
  const close = useUi((s) => s.closePerson);
  const openSayHello = useUi((s) => s.openSayHello);
  const toast = useUi((s) => s.toast);
  const need = usePeopleState((s) => s.need);
  const hours = usePeopleState((s) => s.hours);
  const saved = useLocal((s) => (userId ? Boolean(s.saved[`person:${userId}`]) : false));
  const toggleSaved = useLocal((s) => s.toggleSaved);
  const person = useQuery({ ...queries.person(api, userId ?? ''), enabled: Boolean(userId) });
  const navigate = useNavigate();
  const me = useSessionUser();

  if (!userId) return null;
  const p = person.data;
  const head = parseHeadline(p?.headline);
  const words = inTheirWords(p);
  const madeLink = p?.socialLinks.find((l) => l.platform === 'other');
  const otherLinks = p?.socialLinks.filter((l) => l.platform !== 'other') ?? [];
  const match = p
    ? rankPeople(
        [
          {
            ...p,
            skills: p.skills.map((s) => s.name),
            interests: p.interests.map((s) => s.name),
          },
        ],
        { need, hours, selfId: undefined, college: null },
      )[0]
    : undefined;
  const why = match ? whyYouTwo(match) : '';
  const name = p?.name ?? 'Profile';

  return (
    <Sheet
      open
      onClose={close}
      label={`${name}'s page`}
      header={
        <div className={styles.header}>
          <PersonCharacter
            id={userId}
            skills={p?.skills.map((s) => s.name)}
            className={styles.character}
          />
          <div>
            <h2 className={styles.name}>{name}</h2>
            <p className={styles.academic}>{academicLine(head, p?.location) || 'On Begin'}</p>
          </div>
        </div>
      }
      footer={
        p && (
          <>
            <Button
              variant="secondary"
              size="lg"
              aria-pressed={saved}
              onClick={() => {
                const on = toggleSaved(`person:${userId}`);
                toast(
                  on ? `Saved ${firstName(name)} on this device` : 'Removed from saved',
                  'info',
                );
              }}
            >
              {saved ? 'Saved' : 'Save'}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              icon={<MessageSquare size={16} />}
              onClick={() => {
                close();
                void navigate(`/app/messages?with=${encodeURIComponent(userId)}`);
              }}
            >
              Message
            </Button>
            <Button
              size="lg"
              block
              onClick={() => {
                openSayHello({ userId, name, note: helloNote(name, need, hours, null) });
              }}
            >
              Say hello to {firstName(name)}
            </Button>
          </>
        )
      }
    >
      {person.isPending && <LoadingRows rows={4} height={48} label="Loading profile" />}
      {person.isError && <QueryError error={person.error} onRetry={() => void person.refetch()} />}
      {p && (
        <div className={styles.body}>
          <Bullet lead="Why you two:">{why}</Bullet>
          <section className={styles.section}>
            <h3 className={styles.label}>In their words</h3>
            <p className={styles.strong}>
              {words.about || `${firstName(name)} hasn't written a bio yet.`}
            </p>
          </section>
          <section className={styles.section}>
            <h3 className={styles.label}>Looking for</h3>
            <p className={styles.strong}>
              {words.lookingFor.length ? words.lookingFor.join(', ') : 'Not shared yet'}
            </p>
          </section>
          <section className={`${styles.section} ${styles.split}`}>
            <div>
              <h3 className={styles.label}>Can help with</h3>
              {p.skills.length ? (
                <ChipList label="Skills">
                  {p.skills.map((s) => (
                    <Chip key={s.id}>{s.name}</Chip>
                  ))}
                </ChipList>
              ) : (
                <p className={styles.muted}>No skills listed yet</p>
              )}
            </div>
            <div>
              <h3 className={styles.label}>Time each week</h3>
              <p className={styles.strong}>
                {head.hours ? `About ${head.hours} hours` : 'Not shared'}
              </p>
            </div>
          </section>
          {p.interests.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.label}>Interests</h3>
              <ChipList label="Interests">
                {p.interests.map((s) => (
                  <Chip key={s.id} tone="outline">
                    {s.name}
                  </Chip>
                ))}
              </ChipList>
            </section>
          )}
          {madeLink && (
            <section className={styles.section}>
              <h3 className={styles.label}>Something they made</h3>
              <a
                className={styles.made}
                href={madeLink.url}
                target="_blank"
                rel="noreferrer noopener"
              >
                <span className={styles.madeThumb} aria-hidden="true" />
                <span>
                  <strong>{firstName(name)}&apos;s work</strong>
                  <span className={styles.muted}>{new URL(madeLink.url).hostname}</span>
                </span>
                <ExternalLink aria-hidden="true" className={styles.ext} />
              </a>
            </section>
          )}
          {otherLinks.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.label}>Links</h3>
              <ul className={styles.links}>
                {otherLinks.map((l) => (
                  <li key={l.id}>
                    <a href={l.url} target="_blank" rel="noreferrer noopener">
                      {LINK_LABELS[l.platform] ?? 'Link'}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {userId !== me.id && <SafetyActions userId={userId} name={name} onBlocked={close} />}
        </div>
      )}
    </Sheet>
  );
}
