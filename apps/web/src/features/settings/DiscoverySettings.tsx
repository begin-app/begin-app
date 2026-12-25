import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DISCOVERY_RADIUS_OPTIONS, type LocationVisibility } from '@begin/validators';
import { useState } from 'react';
import { useApi } from '~/app/providers/ApiProvider';
import { PersonAvatar } from '~/components/shared/PersonAvatar';
import { Button } from '~/components/ui/Button';
import { LoadingRows, Notice, QueryError } from '~/components/ui/Feedback';
import { SelectField } from '~/components/ui/Field';
import { Toggle } from '~/components/ui/Toggle';
import { describeError } from '~/lib/api-error';
import { qk } from '~/lib/query-keys';
import { useUi } from '~/stores/StoresProvider';
import {
  discoveryQueries,
  fetchBlocks,
  locationSummary,
  removeMyLocation,
  unblockPerson,
  updateDiscoveryPreferences,
} from '../people/discovery';
import { LocationDialog } from '../people/LocationDialog';
import styles from './Settings.module.css';

const VISIBILITY_OPTIONS: { value: LocationVisibility; label: string }[] = [
  { value: 'distance', label: 'Approximate distance and area' },
  { value: 'area', label: 'Campus or area only' },
  { value: 'hidden', label: 'Nothing about my location' },
];

/** "Discovery & location": who can find you, what they see, and your blocked people. */
export function DiscoverySettings() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useUi((s) => s.toast);
  const prefs = useQuery(discoveryQueries.preferences(api));
  const location = useQuery(discoveryQueries.myLocation(api));
  const blocks = useQuery({ queryKey: qk.blocks, queryFn: () => fetchBlocks(api) });
  const [editing, setEditing] = useState(false);

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: qk.discoveryPreferences }),
      qc.invalidateQueries({ queryKey: qk.myLocation }),
      qc.invalidateQueries({ queryKey: qk.discoverAll }),
    ]);

  const save = useMutation({
    mutationFn: (patch: Parameters<typeof updateDiscoveryPreferences>[1]) =>
      updateDiscoveryPreferences(api, patch),
    onSuccess: () => refresh(),
    onError: (error) => {
      toast(describeError(error), 'error');
    },
  });
  const remove = useMutation({
    mutationFn: () => removeMyLocation(api),
    onSuccess: async () => {
      await refresh();
      toast('Your saved location was removed.');
    },
    onError: (error) => {
      toast(describeError(error), 'error');
    },
  });
  const unblock = useMutation({
    mutationFn: (userId: string) => unblockPerson(api, userId),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: qk.blocks }),
        qc.invalidateQueries({ queryKey: qk.discoverAll }),
      ]),
    onError: (error) => {
      toast(describeError(error), 'error');
    },
  });

  const where = locationSummary(location.data);

  return (
    <section className={styles.card} aria-labelledby="discovery">
      <div className={styles.cardHead}>
        <h2 id="discovery">Discovery &amp; location</h2>
        <span className={styles.muted}>
          {save.isPending ? 'Saving…' : 'Changes save instantly'}
        </span>
      </div>
      {prefs.isPending ? (
        <LoadingRows rows={3} height={48} label="Loading discovery settings" />
      ) : prefs.isError ? (
        <QueryError error={prefs.error} onRetry={() => void prefs.refetch()} />
      ) : (
        <>
          <Toggle
            label="Let people discover me"
            description="When off, you never appear in People suggestions, nearby or campus lists."
            checked={prefs.data.discoverable}
            onChange={(discoverable) => {
              save.mutate({ discoverable });
            }}
            disabled={save.isPending}
          />
          <SelectField
            label="What others see about my location"
            hint="Nobody ever sees your exact location. Distances are rounded to whole kilometres."
            value={prefs.data.locationVisibility}
            onChange={(e) => {
              save.mutate({ locationVisibility: e.target.value as LocationVisibility });
            }}
            options={VISIBILITY_OPTIONS}
            disabled={save.isPending}
          />
          <SelectField
            label="Default distance for “Nearby”"
            value={String(prefs.data.radiusKm)}
            onChange={(e) => {
              save.mutate({ radiusKm: Number(e.target.value) });
            }}
            options={DISCOVERY_RADIUS_OPTIONS.map((r) => ({ value: String(r), label: `${r} km` }))}
            disabled={save.isPending}
          />
        </>
      )}
      <div className={styles.locationRow}>
        <div>
          <p className={styles.muted}>Saved location</p>
          <p className={styles.email}>
            {location.isPending
              ? 'Loading…'
              : where
                ? `${where}${location.data?.coordinates ? ' (from your device)' : ''}`
                : 'Not set'}
          </p>
          {location.data?.stale && (
            <p className={styles.muted}>
              Over 30 days old: it isn’t used for Nearby until you update it.
            </p>
          )}
        </div>
        <div className={styles.rowActions}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setEditing(true);
            }}
          >
            {where ? 'Change' : 'Add'}
          </Button>
          {where && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                remove.mutate();
              }}
              disabled={remove.isPending}
            >
              Remove location
            </Button>
          )}
        </div>
      </div>
      <div>
        <h3 className={styles.subhead}>Blocked people</h3>
        {blocks.isPending ? (
          <LoadingRows rows={1} height={40} label="Loading blocked people" />
        ) : blocks.isError ? (
          <QueryError error={blocks.error} onRetry={() => void blocks.refetch()} />
        ) : blocks.data.length === 0 ? (
          <p className={styles.muted}>You haven’t blocked anyone.</p>
        ) : (
          <ul className={styles.blockList}>
            {blocks.data.map((b) => (
              <li key={b.userId}>
                <PersonAvatar id={b.userId} size={32} />
                <span>{b.name}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    unblock.mutate(b.userId);
                  }}
                  disabled={unblock.isPending}
                >
                  Unblock
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {remove.isError && <Notice tone="error">{describeError(remove.error)}</Notice>}
      {editing && (
        <LocationDialog
          open
          initialTab="manual"
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </section>
  );
}
