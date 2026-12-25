import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { DISCOVERY_RADIUS_OPTIONS, type DiscoveryScope } from '@begin/validators';
import { ChevronDown, LocateFixed, MapPin } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '~/app/providers/ApiProvider';
import { Canteen, Hostel, Lab, Library } from '~/components/illustrations/Buildings';
import { PersonAvatar } from '~/components/shared/PersonAvatar';
import { Button } from '~/components/ui/Button';
import { EmptyState, LoadingRows, Notice, QueryError } from '~/components/ui/Feedback';
import { Segmented } from '~/components/ui/Segmented';
import { TagInput } from '~/components/ui/TagInput';
import { describeError } from '~/lib/api-error';
import { cx } from '~/lib/cx';
import { parseBio } from '~/lib/profile-format';
import { queries } from '~/lib/queries';
import { BUILDINGS, HOUR_OPTIONS, NEEDS, type BuildingKey, type NeedKey } from '~/stores/people';
import { useLocal, usePeopleState, useUi } from '~/stores/StoresProvider';
import { qk } from '~/lib/query-keys';
import type { DiscoveredPerson } from '~/types/api';
import { isOpen } from '../ventures/api';
import { helloNote, type Match, type Person } from './api';
import { BUILDING_INFO, groupByBuilding } from './campus';
import {
  acceptConnection,
  discoverInfiniteQuery,
  discoverQuery,
  discoveryQueries,
  distanceLabel,
  fetchConnections,
  locationSummary,
  reasonsLine,
  setupNeeded,
  toMatch,
  updateDiscoveryPreferences,
  type SetupNeeded,
} from './discovery';
import { LocationDialog, type LocationTab } from './LocationDialog';
import { PersonCard } from './PersonCard';
import styles from './People.module.css';

const DRAWINGS: Record<BuildingKey, typeof Hostel> = {
  hostel: Hostel,
  library: Library,
  canteen: Canteen,
  lab: Lab,
};

function PillSelect<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const current = options.find((o) => o.value === value)?.label ?? String(value);
  return (
    <span className={styles.pill}>
      <span aria-hidden="true">{current}</span>
      <ChevronDown size={18} aria-hidden="true" />
      <select
        aria-label={label}
        value={String(value)}
        onChange={(e) => {
          const next = options.find((o) => String(o.value) === e.target.value);
          if (next) onChange(next.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}

const SCOPE_OPTIONS: { value: DiscoveryScope | 'auto'; label: string }[] = [
  { value: 'auto', label: 'Best match' },
  { value: 'nearby', label: 'Nearby' },
  { value: 'campus', label: 'Campus' },
  { value: 'locality', label: 'Locality' },
  { value: 'city', label: 'City' },
  { value: 'everywhere', label: 'Everywhere' },
];

const SCOPE_TEXT: Record<DiscoveryScope, string> = {
  nearby: 'people near you',
  campus: 'people on your campus',
  locality: 'people in your locality',
  city: 'people in your city',
  everywhere: 'people everywhere on Begin',
};

/** "About 3 km away · Galotias University" from what the person chose to share. */
function placeLine(p: DiscoveredPerson): string | null {
  const parts = [distanceLabel(p.approxDistanceKm), p.areaLabel].filter((x): x is string =>
    Boolean(x),
  );
  return parts.length ? parts.join(' · ') : null;
}

export function People() {
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ventures = useQuery(queries.ventures(api));
  const location = useQuery(discoveryQueries.myLocation(api));
  const preferences = useQuery(discoveryQueries.preferences(api));
  const incoming = useQuery({
    queryKey: qk.connections('pending', 'incoming'),
    queryFn: () => fetchConnections(api, 'pending', 'incoming'),
  });
  const state = usePeopleState((s) => s);
  const { need, forVenture, hours, view, building } = state;
  const openPerson = useUi((s) => s.openPerson);
  const openSayHello = useUi((s) => s.openSayHello);
  const toast = useUi((s) => s.toast);
  const saved = useLocal((s) => s.saved);
  const toggleSaved = useLocal((s) => s.toggleSaved);
  const [dialog, setDialog] = useState<LocationTab | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const ventureOptions = [
    { value: 'idea', label: 'my idea' },
    ...(ventures.data ?? []).map((v) => ({ value: v.id, label: v.name })),
  ];
  const venture = (ventures.data ?? []).find((v) => v.id === forVenture) ?? null;
  // The need in the sentence, plus the skills the chosen venture's open calls ask for.
  const needSkills = [
    ...(NEEDS.find((n) => n.key === need)?.words ?? []),
    ...(venture?.asks.filter(isOpen).flatMap((a) => a.details.skills) ?? []),
  ];
  const query = discoverQuery({
    scope: state.scope,
    radiusKm: state.radiusKm,
    skills: state.skills,
    interests: state.interests,
    needSkills,
    hours,
    teammates: state.teammates,
    ventures: state.ventures,
    sort: state.sort,
  });
  const discovery = useInfiniteQuery(discoverInfiniteQuery(api, query));
  const pages = discovery.data?.pages ?? [];
  const found = pages.flatMap((pg) => pg.items);
  const meta = pages[0];
  const matches = found.map(toMatch);
  const byId = new Map(found.map((p) => [p.userId, p]));
  const five = matches.slice(0, 5);
  // The list has no bio, so the five cards read each person's page for their one-liner.
  const fiveProfiles = useQueries({
    queries: five.map((m) => queries.person(api, m.person.userId)),
  });
  const rest = matches.slice(5);
  const openNow = rest.filter((m) => m.person.head.availability === 'Open to join');
  const more = rest.filter((m) => m.person.head.availability !== 'Open to join');
  const setup = setupNeeded(discovery.error);
  const where = locationSummary(location.data);
  const hasLocation = Boolean(where);
  const radius = state.radiusKm ?? preferences.data?.radiusKm ?? 10;
  const showsRadius = state.scope === 'nearby' || meta?.scope === 'nearby';

  function hello(p: Person) {
    openSayHello({
      userId: p.userId,
      name: p.name,
      note: helloNote(p.name, need, hours, venture?.name ?? null),
    });
  }

  function save(p: Person) {
    const on = toggleSaved(`person:${p.userId}`);
    toast(on ? `${p.name} saved on this device.` : `${p.name} removed from saved.`, 'info');
  }

  async function accept(p: Person) {
    const request = incoming.data?.items.find((c) => c.person.userId === p.userId);
    if (!request) return;
    try {
      await acceptConnection(api, request.id);
      toast(`You and ${p.name} are connected.`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.connectionsAll }),
        qc.invalidateQueries({ queryKey: qk.discoverAll }),
      ]);
    } catch (error) {
      toast(describeError(error), 'error');
    }
  }

  /** The card's main button follows the connection: Say hello → Requested → Message. */
  function primaryFor(p: Person) {
    const state = byId.get(p.userId)?.connection ?? 'none';
    if (state === 'connected') {
      return {
        label: 'Message',
        onClick: () => void navigate(`/app/messages?with=${encodeURIComponent(p.userId)}`),
      };
    }
    if (state === 'outgoing')
      return { label: 'Requested', onClick: () => undefined, disabled: true };
    if (state === 'incoming') return { label: 'Accept', onClick: () => void accept(p) };
    return undefined;
  }

  async function shareDistance() {
    try {
      await updateDiscoveryPreferences(api, { locationVisibility: 'distance' });
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.discoveryPreferences }),
        qc.invalidateQueries({ queryKey: qk.discoverAll }),
      ]);
    } catch (error) {
      toast(describeError(error), 'error');
    }
  }

  function chipRow(title: string, list: Match[]) {
    if (list.length === 0) return null;
    return (
      <section className={styles.rowSection} aria-labelledby={`row-${title}`}>
        <h2 id={`row-${title}`} className={styles.rowTitle}>
          {title}
        </h2>
        <ul className={styles.chipRow}>
          {list.map(({ person }) => {
            const where = byId.get(person.userId);
            return (
              <li key={person.userId}>
                <button
                  type="button"
                  className={styles.personChip}
                  onClick={() => {
                    openPerson(person.userId);
                  }}
                >
                  <PersonAvatar id={person.userId} size={32} />
                  <span>
                    <strong>{person.name}</strong>
                    <span className={styles.chipMeta}>
                      {(where && distanceLabel(where.approxDistanceKm)) ??
                        (person.skills.slice(0, 2).join(', ') || 'On Begin')}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  const groups = groupByBuilding(matches.map((m) => m.person));
  const here = groups[building];

  return (
    <div className={styles.page}>
      <section className={styles.table} aria-labelledby="table-title">
        <div className={styles.tableMain}>
          <h1 id="table-title" className={styles.tableTitle}>
            Today&apos;s table
          </h1>
          <p className={styles.sentence}>
            I need{' '}
            <PillSelect<NeedKey>
              label="Who you need"
              value={need}
              onChange={state.setNeed}
              options={NEEDS.map((n) => ({ value: n.key, label: n.label }))}
            />{' '}
            for{' '}
            <PillSelect<string>
              label="What it is for"
              value={forVenture}
              onChange={state.setForVenture}
              options={ventureOptions}
            />
            , about{' '}
            <PillSelect<number>
              label="Hours a week"
              value={hours}
              onChange={state.setHours}
              options={HOUR_OPTIONS.map((h) => ({ value: h, label: `${h} h a week` }))}
            />
            .
          </p>
        </div>
        <div className={styles.tableSide}>
          <Segmented
            label="People view"
            hideLabel
            size="sm"
            value={view}
            onChange={state.setView}
            options={[
              { value: 'five', label: 'Five for today' },
              { value: 'map', label: 'Campus map' },
            ]}
          />
          <p className={styles.showing}>
            Showing <strong>{meta ? SCOPE_TEXT[meta.scope] : 'people around you'}</strong>
            {meta?.scope === 'nearby' && <> within {meta.radiusKm} km</>}
          </p>
        </div>
      </section>

      <section className={styles.where} aria-label="Where to look">
        <div className={styles.whereTop}>
          <p className={styles.whereText}>
            <MapPin size={18} aria-hidden="true" />
            {location.isPending ? (
              'Checking your area…'
            ) : where ? (
              <>
                You&apos;re set to <strong>{where}</strong>
                {location.data?.stale && (
                  <span className={styles.stale}> · location is out of date</span>
                )}
              </>
            ) : (
              'Add your area to see who is around you.'
            )}
          </p>
          <div className={styles.whereActions}>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setDialog('gps');
              }}
            >
              <LocateFixed size={16} aria-hidden="true" /> Use my location
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setDialog('manual');
              }}
            >
              {hasLocation ? 'Change area' : 'Choose on a list'}
            </Button>
          </div>
        </div>
        <div className={styles.controls}>
          <Segmented
            label="Where to look"
            hideLabel
            size="sm"
            value={state.scope}
            onChange={(scope) => {
              state.setDiscovery({ scope });
            }}
            options={SCOPE_OPTIONS}
            className={styles.scopes}
          />
          {showsRadius && (
            <PillSelect<number>
              label="Distance"
              value={radius}
              onChange={(radiusKm) => {
                state.setDiscovery({ radiusKm });
              }}
              options={DISCOVERY_RADIUS_OPTIONS.map((r) => ({ value: r, label: `${r} km` }))}
            />
          )}
          <PillSelect<'relevance' | 'distance'>
            label="Sort"
            value={state.sort}
            onChange={(sort) => {
              state.setDiscovery({ sort });
            }}
            options={[
              { value: 'relevance', label: 'Best match' },
              { value: 'distance', label: 'Nearest first' },
            ]}
          />
          <button
            type="button"
            className={styles.toggleChip}
            aria-pressed={state.teammates}
            onClick={() => {
              state.setDiscovery({ teammates: !state.teammates });
            }}
          >
            Looking for teammates
          </button>
          <button
            type="button"
            className={styles.toggleChip}
            aria-pressed={state.ventures}
            onClick={() => {
              state.setDiscovery({ ventures: !state.ventures });
            }}
          >
            Building ventures
          </button>
          <button
            type="button"
            className={styles.toggleChip}
            aria-expanded={showFilters}
            onClick={() => {
              setShowFilters((v) => !v);
            }}
          >
            Skills &amp; interests
            {state.skills.length + state.interests.length > 0 &&
              ` (${state.skills.length + state.interests.length})`}
          </button>
        </div>
        {showFilters && (
          <div className={styles.filters}>
            <TagInput
              label="Must have these skills"
              value={state.skills}
              onChange={(skills) => {
                state.setDiscovery({ skills });
              }}
              placeholder="figma, react…"
              max={5}
            />
            <TagInput
              label="Must share these interests"
              value={state.interests}
              onChange={(interests) => {
                state.setDiscovery({ interests });
              }}
              placeholder="film, startups…"
              max={5}
            />
          </div>
        )}
      </section>

      {discovery.isPending ? (
        <LoadingRows rows={3} height={120} label="Finding people" />
      ) : setup ? (
        <SetupPrompt
          need={setup.need}
          message={setup.message}
          onLocate={() => {
            setDialog('gps');
          }}
          onChoose={() => {
            setDialog('manual');
          }}
          onShareDistance={() => void shareDistance()}
          onEverywhere={() => {
            state.setDiscovery({ scope: 'everywhere' });
          }}
        />
      ) : discovery.isError ? (
        <QueryError error={discovery.error} onRetry={() => void discovery.refetch()} />
      ) : matches.length === 0 ? (
        <EmptyState
          title="Nobody matches yet"
          body={
            state.skills.length || state.interests.length || state.teammates || state.ventures
              ? 'Try removing a filter or looking a little further away.'
              : 'When more people around you make their page, they will show up at this table.'
          }
        />
      ) : view === 'five' ? (
        <>
          <section aria-labelledby="five-title">
            <div className={styles.sectionHead}>
              <h2 id="five-title" className={styles.sectionTitle}>
                Today&apos;s five
              </h2>
              <p className={cx(styles.muted, styles.headNote)}>
                Ranked for this need by distance, shared interests, skills and availability.
              </p>
            </div>
            <div className={styles.five}>
              {five.map((m, i) => {
                const found = byId.get(m.person.userId);
                return (
                  <PersonCard
                    key={m.person.userId}
                    match={m}
                    oneLiner={parseBio(fiveProfiles[i]?.data?.bio).about.split('\n')[0] || null}
                    saved={Boolean(saved[`person:${m.person.userId}`])}
                    place={found ? placeLine(found) : null}
                    {...(found ? { why: reasonsLine(found) } : {})}
                    {...(primaryFor(m.person) ? { primary: primaryFor(m.person) } : {})}
                    onOpen={() => {
                      openPerson(m.person.userId);
                    }}
                    onHello={() => {
                      hello(m.person);
                    }}
                    onSave={() => {
                      save(m.person);
                    }}
                  />
                );
              })}
            </div>
          </section>
          {chipRow('Open to join right now', openNow)}
          {chipRow('More people around you', more)}
          {discovery.hasNextPage && (
            <div className={styles.more}>
              <Button
                variant="secondary"
                onClick={() => void discovery.fetchNextPage()}
                disabled={discovery.isFetchingNextPage}
              >
                {discovery.isFetchingNextPage ? 'Loading…' : 'Show more people'}
              </Button>
            </div>
          )}
        </>
      ) : (
        <section className={styles.map} aria-labelledby="map-title">
          <h2 id="map-title" className="visually-hidden">
            Campus map
          </h2>
          <div className={styles.mapCard}>
            <div className={styles.buildings} role="radiogroup" aria-label="Buildings">
              <span className={styles.pathH} aria-hidden="true" />
              <span className={styles.pathV} aria-hidden="true" />
              {BUILDINGS.map((key) => {
                const Drawing = DRAWINGS[key];
                const list = groups[key];
                const selected = key === building;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={cx(
                      styles.building,
                      styles[key],
                      selected && styles.buildingSelected,
                    )}
                    onClick={() => {
                      state.setBuilding(key);
                    }}
                  >
                    <span className={styles.pins} aria-hidden="true">
                      {list.slice(0, 3).map((p) => (
                        <span key={p.userId} className={styles.pin}>
                          <PersonAvatar id={p.userId} size={40} ring={selected ? 'coral' : 'ink'} />
                        </span>
                      ))}
                    </span>
                    <span className={styles.tile}>
                      <Drawing className={styles.drawing} />
                      <span className={styles.count}>{list.length}</span>
                    </span>
                    <span className={styles.buildingName}>{BUILDING_INFO[key].label}</span>
                  </button>
                );
              })}
            </div>
            <p className={styles.caption}>
              People are pinned by what they do: makers at the lab, researchers and writers in the
              library, designers and filmmakers at the canteen. It shows their skills, not where
              they are right now.
            </p>
          </div>
          <aside className={styles.side} aria-live="polite">
            <h3 className={styles.sideTitle}>{BUILDING_INFO[building].label}</h3>
            <p className={styles.muted}>
              {here.length === 1 ? '1 person here' : `${here.length} people here`} ·{' '}
              {BUILDING_INFO[building].who}
            </p>
            {here.length === 0 ? (
              <Notice tone="info">
                Nobody with these skills yet. Tap another building to see who is there.
              </Notice>
            ) : (
              <ul className={styles.sideList}>
                {here.map((p) => (
                  <li key={p.userId} className={styles.sideRow}>
                    <button
                      type="button"
                      className={styles.sidePerson}
                      onClick={() => {
                        openPerson(p.userId);
                      }}
                    >
                      <PersonAvatar id={p.userId} size={36} />
                      <span>
                        <strong>{p.name}</strong>
                        <span className={styles.chipMeta}>
                          {p.skills.slice(0, 3).join(', ') || 'On Begin'}
                        </span>
                      </span>
                    </button>
                    <Button
                      size="sm"
                      onClick={() => {
                        hello(p);
                      }}
                    >
                      Say hello
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className={styles.muted}>Tap another building to see who is there.</p>
          </aside>
        </section>
      )}
      {dialog && (
        <LocationDialog
          key={dialog}
          open
          initialTab={dialog}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

const SETUP_TITLE: Record<SetupNeeded, string> = {
  location: 'Share where you are to see people nearby',
  visibility: 'Share your distance to see how far people are',
  campus: 'Choose your campus',
  locality: 'Choose your locality',
  city: 'Choose your city',
};

/** Shown instead of results when the chosen scope needs something set up first. */
function SetupPrompt({
  need,
  message,
  onLocate,
  onChoose,
  onShareDistance,
  onEverywhere,
}: {
  need: SetupNeeded;
  message: string;
  onLocate: () => void;
  onChoose: () => void;
  onShareDistance: () => void;
  onEverywhere: () => void;
}) {
  return (
    <section className={styles.setup} aria-labelledby="setup-title">
      <h2 id="setup-title" className={styles.sectionTitle}>
        {SETUP_TITLE[need]}
      </h2>
      <p className={styles.muted}>{message}.</p>
      <p className={styles.muted}>
        Others only ever see a rough distance like “about 3 km” or your campus name, never your
        exact location.
      </p>
      <div className={styles.whereActions}>
        {need === 'visibility' ? (
          <Button onClick={onShareDistance}>Share my approximate distance</Button>
        ) : need === 'location' ? (
          <Button onClick={onLocate}>
            <LocateFixed size={16} aria-hidden="true" /> Use my location
          </Button>
        ) : null}
        <Button variant="secondary" onClick={onChoose}>
          Choose on a list
        </Button>
        <Button variant="ghost" onClick={onEverywhere}>
          Look everywhere instead
        </Button>
      </div>
    </section>
  );
}
