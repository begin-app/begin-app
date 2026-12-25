/** @vitest-environment jsdom */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  blockPerson,
  createCampus,
  createPlace,
  fetchDiscoverPage,
  requestConnection,
  updateDiscoveryPreferences,
  updateMyLocation,
} from '~/features/people/discovery';
import { People } from '~/features/people/People';
import { EMPTY_DRAFT, saveProfile } from '~/features/profile/api';
import { Requests } from '~/features/requests/Requests';
import { DiscoverySettings } from '~/features/settings/DiscoverySettings';
import type { ApiClient } from '~/lib/api';
import { startBackend, type Backend } from './support/backend';
import { renderScreen, type ScreenUser } from './support/render';

/**
 * Hyperlocal discovery through the real screens and the real API (isolated test database):
 * location setup without GPS, GPS permission states, connection requests and privacy settings.
 */

let backend: Backend;
type Member = { user: ScreenUser; api: ApiClient };
let newcomer: Member;
let tara: Member;
let kabir: Member;
let campusId: string;

async function member(name: string, skills: string[]): Promise<Member> {
  const { user, api } = await backend.user(name);
  const screenUser = { id: user.id, name: user.name, email: user.email };
  await saveProfile(
    api,
    { ...EMPTY_DRAFT, name, skills, interests: ['film'] },
    { user: screenUser, profile: null },
  );
  return { user: screenUser, api };
}

beforeAll(async () => {
  backend = await startBackend();
  tara = await member('Tara Nair', ['figma']);
  kabir = await member('Kabir Shah', ['react']);
  newcomer = await member('Nikhil Joshi', ['node']);

  // Places are user-added; Tara adds them the way the location dialog does.
  const region = await createPlace(tara.api, {
    kind: 'region',
    countryCode: 'IN',
    name: 'Karnataka',
  });
  const city = await createPlace(tara.api, {
    kind: 'city',
    parentId: region.id,
    name: 'Bengaluru',
  });
  campusId = (await createCampus(tara.api, { cityId: city.id, name: 'Galotias University' })).id;
  await updateMyLocation(tara.api, { campusId });
  await updateMyLocation(kabir.api, { campusId });
});

afterAll(() => {
  backend.cleanup();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'geolocation');
});

function fakeGeolocation(result: { code: number } | { latitude: number; longitude: number }) {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (
        ok: (p: { coords: { latitude: number; longitude: number } }) => void,
        fail: (e: { code: number }) => void,
      ) => {
        if ('code' in result) fail(result);
        else ok({ coords: result });
      },
    },
  });
}

describe('People without a location', () => {
  it('still works, and asks for a campus only when the campus scope is chosen', async () => {
    const user = userEvent.setup();
    renderScreen(<People />, { ...newcomer, path: '/app/people' });
    expect(await screen.findByText('Add your area to see who is around you.')).toBeInTheDocument();
    // "Best match" without a location falls back to everyone who is discoverable.
    expect(await screen.findByText(/people everywhere on Begin/)).toBeInTheDocument();
    expect(await screen.findAllByText('Tara Nair')).not.toHaveLength(0);

    await user.click(screen.getByRole('radio', { name: 'Campus' }));
    expect(await screen.findByRole('heading', { name: 'Choose your campus' })).toBeInTheDocument();
    expect(screen.getByText(/never your exact location/)).toBeInTheDocument();
  });

  it('explains a denied GPS permission and lets the person retry', async () => {
    const user = userEvent.setup();
    fakeGeolocation({ code: 1 });
    renderScreen(<People />, { ...newcomer, path: '/app/people' });
    const where = await screen.findByRole('region', { name: 'Where to look' });
    await user.click(within(where).getByRole('button', { name: /Use my location/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Find people around you' });
    await user.click(within(dialog).getByRole('button', { name: /Use my location/ }));
    expect(await within(dialog).findByText('Couldn’t get your location')).toBeInTheDocument();
    expect(within(dialog).getByText(/Location permission is turned off/)).toBeInTheDocument();

    // Unavailable and timeout read differently and stay retryable.
    fakeGeolocation({ code: 3 });
    await user.click(within(dialog).getByRole('button', { name: /Try again/ }));
    expect(await within(dialog).findByText(/took too long/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Try again/ })).toBeEnabled();
  });
});

describe('Manual location', () => {
  it('picks country, state, city and campus from what others added, then shows the campus', async () => {
    const user = userEvent.setup();
    renderScreen(<People />, { ...newcomer, path: '/app/people' });
    const where = await screen.findByRole('region', { name: 'Where to look' });
    await user.click(within(where).getByRole('button', { name: 'Choose on a list' }));
    const dialog = await screen.findByRole('dialog', { name: 'Find people around you' });

    await user.selectOptions(within(dialog).getByLabelText('Country'), 'IN');
    await user.type(within(dialog).getByLabelText('State or region'), 'Karn');
    await user.click(await within(dialog).findByRole('button', { name: 'Karnataka' }));
    await user.type(within(dialog).getByLabelText('City'), 'Beng');
    await user.click(await within(dialog).findByRole('button', { name: 'Bengaluru' }));
    await user.type(within(dialog).getByLabelText('Campus (optional)'), 'Galo');
    await user.click(await within(dialog).findByRole('button', { name: 'Galotias University' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save area' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await within(where).findByText('Galotias University, Bengaluru')).toBeInTheDocument();
    expect(await screen.findByText(/people on your campus/)).toBeInTheDocument();
    expect(await screen.findAllByText('Kabir Shah')).not.toHaveLength(0);
    // Exact coordinates never reach the page; there are none for a manual area anyway.
    expect(document.body.textContent).not.toMatch(/\d+\.\d{3,}/);
  });

  it('saves a GPS reading only after the person asks, and shows a rough distance', async () => {
    const user = userEvent.setup();
    await updateMyLocation(tara.api, { coordinates: { latitude: 12.9352, longitude: 77.6245 } });
    await updateDiscoveryPreferences(tara.api, { locationVisibility: 'distance' });
    // About 3 km north of Tara.
    fakeGeolocation({ latitude: 12.9622, longitude: 77.6245 });

    renderScreen(<People />, { ...newcomer, path: '/app/people' });
    const where = await screen.findByRole('region', { name: 'Where to look' });
    await user.click(within(where).getByRole('button', { name: /Use my location/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Find people around you' });
    await user.click(within(dialog).getByRole('button', { name: /Use my location/ }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/Location saved/)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Nearby' }));
    expect(await screen.findByText(/people near you/)).toBeInTheDocument();
    expect(await screen.findByText(/About 3 km away/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/12\.9|77\.6/);
  });
});

describe('Connections', () => {
  it('shows a request on the other side, accepts it on Requests, then offers Message', async () => {
    const user = userEvent.setup();
    await requestConnection(kabir.api, tara.user.id, 'Want to pair on the hackathon?');

    const people = renderScreen(<People />, { ...tara, path: '/app/people' });
    // Tara now shares GPS, so "Best match" means Nearby; Kabir only shares his campus.
    await user.click(await screen.findByRole('radio', { name: 'Campus' }));
    expect(await screen.findByText(/people on your campus/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
    people.unmount();

    renderScreen(<Requests />, { ...tara, path: '/app/requests' });
    const list = await screen.findByRole('list', { name: 'Connection requests' });
    expect(within(list).getByText('Kabir Shah')).toBeInTheDocument();
    expect(within(list).getByText('“Want to pair on the hackathon?”')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(screen.queryByRole('list', { name: 'Connection requests' })).not.toBeInTheDocument();
    });
  });
});

describe('Discovery settings', () => {
  it('turns discovery off, which hides the person from everyone else', async () => {
    const user = userEvent.setup();
    const before = await fetchDiscoverPage(tara.api, { scope: 'campus', limit: '20' }, null);
    expect(before.items.map((p) => p.name)).toContain('Kabir Shah');

    renderScreen(<DiscoverySettings />, { ...kabir, path: '/app/settings' });
    const toggle = await screen.findByRole('switch', { name: /Let people discover me/ });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => {
      expect(toggle).not.toBeChecked();
    });

    const after = await fetchDiscoverPage(tara.api, { scope: 'campus', limit: '20' }, null);
    expect(after.items.map((p) => p.name)).not.toContain('Kabir Shah');
  });

  it('lists blocked people and unblocks them', async () => {
    const user = userEvent.setup();
    await blockPerson(tara.api, newcomer.user.id);
    renderScreen(<DiscoverySettings />, { ...tara, path: '/app/settings' });
    expect(await screen.findByText('Nikhil Joshi')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unblock' }));
    expect(await screen.findByText('You haven’t blocked anyone.')).toBeInTheDocument();
  });

  it('removes a saved location', async () => {
    const user = userEvent.setup();
    renderScreen(<DiscoverySettings />, { ...tara, path: '/app/settings' });
    expect(await screen.findByText(/Galotias University/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove location' }));
    expect(await screen.findByText('Not set')).toBeInTheDocument();
  });
});
