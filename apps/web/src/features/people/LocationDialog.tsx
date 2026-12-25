import { useQuery, useQueryClient } from '@tanstack/react-query';
import { COUNTRY_CODES } from '@begin/validators';
import { LocateFixed, MapPin } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '~/app/providers/ApiProvider';
import { Button } from '~/components/ui/Button';
import { Dialog } from '~/components/ui/Dialog';
import { Notice } from '~/components/ui/Feedback';
import { SelectField } from '~/components/ui/Field';
import { Segmented } from '~/components/ui/Segmented';
import { Toggle } from '~/components/ui/Toggle';
import { describeError } from '~/lib/api-error';
import { qk } from '~/lib/query-keys';
import { useUi } from '~/stores/StoresProvider';
import {
  createCampus,
  createPlace,
  discoveryQueries,
  searchCampuses,
  searchPlaces,
  updateDiscoveryPreferences,
  updateMyLocation,
  type LocationPatch,
} from './discovery';
import {
  browserGeolocation,
  GEO_MESSAGES,
  GeoFailure,
  readPosition,
  type GeoStatus,
} from './geolocation';
import { PlacePicker, type PlaceOption } from './PlacePicker';
import styles from './LocationDialog.module.css';

export type LocationTab = 'gps' | 'manual';

/** Country names in the reader's language, from ISO codes (no hardcoded list of names). */
export function countryOptions(locale = 'en'): { value: string; label: string }[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  return COUNTRY_CODES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort(
    (a, b) => a.label.localeCompare(b.label, locale),
  );
}

/**
 * Optional location onboarding. Two ways in: one-time browser location (with permission,
 * every failure explained and retryable) or picking country → state → city → locality →
 * campus. Begin works without either; this only unlocks "nearby" and area discovery.
 */
export function LocationDialog({
  open,
  onClose,
  initialTab = 'gps',
}: {
  open: boolean;
  onClose: () => void;
  initialTab?: LocationTab;
}) {
  const [tab, setTab] = useState<LocationTab>(initialTab);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Find people around you"
      icon={<MapPin size={20} aria-hidden="true" />}
      className={styles.dialog}
    >
      <Segmented
        label="How to set your location"
        hideLabel
        size="sm"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'gps', label: 'Use my location' },
          { value: 'manual', label: 'Choose on a list' },
        ]}
      />
      {tab === 'gps' ? (
        <GpsTab
          onDone={onClose}
          onManual={() => {
            setTab('manual');
          }}
        />
      ) : (
        <ManualTab onDone={onClose} />
      )}
    </Dialog>
  );
}

function useAfterSave() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: qk.myLocation }),
      qc.invalidateQueries({ queryKey: qk.discoveryPreferences }),
      qc.invalidateQueries({ queryKey: qk.discoverAll }),
    ]);
}

function GpsTab({ onDone, onManual }: { onDone: () => void; onManual: () => void }) {
  const api = useApi();
  const toast = useUi((s) => s.toast);
  const afterSave = useAfterSave();
  const location = useQuery(discoveryQueries.myLocation(api));
  const [shareDistance, setShareDistance] = useState(true);
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  async function locate() {
    setStatus('asking');
    setSaveError(null);
    let reading;
    try {
      reading = await readPosition(browserGeolocation());
    } catch (error) {
      setStatus(error instanceof GeoFailure ? error.status : 'unavailable');
      return;
    }
    setStatus('granted');
    try {
      await updateMyLocation(api, { coordinates: reading });
      await updateDiscoveryPreferences(api, {
        locationVisibility: shareDistance ? 'distance' : 'area',
      });
      await afterSave();
      toast('Location saved. Showing people around you.');
      onDone();
    } catch (error) {
      setSaveError(describeError(error));
    }
  }

  const failed =
    status === 'denied' ||
    status === 'unavailable' ||
    status === 'timeout' ||
    status === 'unsupported';
  const remaining = location.data?.changesRemainingToday;

  return (
    <div className={styles.tab}>
      <p className={styles.lead}>
        Begin reads your location once, when you press the button, to find people around you. Nobody
        sees where you are: others only see a rough distance such as “about 3 km”, and only if you
        allow it below. You can remove it any time in Settings.
      </p>
      <Toggle
        label="Show my approximate distance to people nearby"
        description="Off: you still appear by campus or area, never by distance."
        checked={shareDistance}
        onChange={setShareDistance}
      />
      {location.data?.stale && (
        <Notice tone="info">
          Your saved location is over 30 days old. Update it to keep seeing people nearby.
        </Notice>
      )}
      {failed && (
        <Notice tone="error" title="Couldn’t get your location">
          {GEO_MESSAGES[status]}
        </Notice>
      )}
      {saveError && (
        <Notice tone="error" title="Your location wasn’t saved">
          {saveError}
        </Notice>
      )}
      {remaining !== undefined && remaining <= 3 && (
        <p className={styles.muted}>
          {remaining === 0
            ? 'You have moved your location too often today. Try again tomorrow, or choose your area from the list.'
            : `You can change your location ${remaining} more ${remaining === 1 ? 'time' : 'times'} today.`}
        </p>
      )}
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onManual}>
          Choose on a list
        </Button>
        <Button onClick={() => void locate()} disabled={status === 'asking' || remaining === 0}>
          <LocateFixed size={16} aria-hidden="true" />
          {status === 'asking' ? 'Finding you…' : failed ? 'Try again' : 'Use my location'}
        </Button>
      </div>
    </div>
  );
}

function ManualTab({ onDone }: { onDone: () => void }) {
  const api = useApi();
  const toast = useUi((s) => s.toast);
  const afterSave = useAfterSave();
  const location = useQuery(discoveryQueries.myLocation(api));
  const saved = location.data;
  const [country, setCountry] = useState<string>(saved?.countryCode ?? '');
  const [region, setRegion] = useState<PlaceOption | null>(saved?.region ?? null);
  const [city, setCity] = useState<PlaceOption | null>(saved?.city ?? null);
  const [locality, setLocality] = useState<PlaceOption | null>(saved?.locality ?? null);
  const [campus, setCampus] = useState<PlaceOption | null>(saved?.campus ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    const patch: LocationPatch = {
      countryCode: country || null,
      regionId: region?.id ?? null,
      cityId: city?.id ?? null,
      localityId: locality?.id ?? null,
      campusId: campus?.id ?? null,
    };
    try {
      await updateMyLocation(api, patch);
      await afterSave();
      toast('Area saved.');
      onDone();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.tab}>
      <p className={styles.lead}>
        No GPS needed. People see your campus or area, never an address.
      </p>
      <SelectField
        label="Country"
        value={country}
        onChange={(e) => {
          setCountry(e.target.value);
          setRegion(null);
          setCity(null);
          setLocality(null);
          setCampus(null);
        }}
        options={[{ value: '', label: 'Choose a country' }, ...countryOptions()]}
      />
      <PlacePicker
        label="State or region"
        queryKey={['places', 'region', country]}
        value={region}
        disabled={!country}
        onChange={(v) => {
          setRegion(v);
          setCity(null);
          setLocality(null);
          setCampus(null);
        }}
        search={(q) => searchPlaces(api, { kind: 'region', countryCode: country, q })}
        create={(name) => createPlace(api, { kind: 'region', name, countryCode: country })}
      />
      <PlacePicker
        label="City"
        queryKey={['places', 'city', region?.id]}
        value={city}
        disabled={!region}
        onChange={(v) => {
          setCity(v);
          setLocality(null);
          setCampus(null);
        }}
        search={(q) => searchPlaces(api, { kind: 'city', parentId: region?.id ?? '', q })}
        create={(name) => createPlace(api, { kind: 'city', name, parentId: region?.id ?? '' })}
      />
      <PlacePicker
        label="Locality (optional)"
        queryKey={['places', 'locality', city?.id]}
        value={locality}
        disabled={!city}
        onChange={setLocality}
        search={(q) => searchPlaces(api, { kind: 'locality', parentId: city?.id ?? '', q })}
        create={(name) => createPlace(api, { kind: 'locality', name, parentId: city?.id ?? '' })}
      />
      <PlacePicker
        label="Campus (optional)"
        queryKey={['campuses', city?.id]}
        value={campus}
        disabled={!city}
        hint="Your college or university, if you study."
        onChange={setCampus}
        search={async (q) =>
          (await searchCampuses(api, { cityId: city?.id ?? '', q })).map((c) => ({
            id: c.id,
            name: c.name,
          }))
        }
        create={async (name) => {
          const created = await createCampus(api, { name, cityId: city?.id ?? '' });
          return { id: created.id, name: created.name };
        }}
      />
      {error && (
        <Notice tone="error" title="Your area wasn’t saved">
          {error}
        </Notice>
      )}
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={() => void save()} disabled={saving || !country}>
          {saving ? 'Saving…' : 'Save area'}
        </Button>
      </div>
    </div>
  );
}
