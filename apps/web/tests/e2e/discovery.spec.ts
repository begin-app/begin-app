import { expect, test, type Browser, type BrowserContextOptions } from '@playwright/test';
import { signUpWithPage } from './support/helpers';

/**
 * The whole hyperlocal flow in two real browsers against the real API: one person shares a
 * one-time GPS reading (browser permission granted), finds someone about 2 km away, sends a
 * connection request; the other accepts it on Requests and they can message.
 *
 * The coordinates are far from the seeded Bengaluru campus so seeded students never show up
 * here, and nobody's exact location is ever on the page.
 */
const HERE = { latitude: 64.1466, longitude: -21.9426 };
const TWO_KM_NORTH = { latitude: 64.1646, longitude: -21.9426 };

async function person(
  browser: Browser,
  name: string,
  skills: string[],
  options: BrowserContextOptions = {},
) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto('/');
  await signUpWithPage(page, name, { skills });
  return { context, page };
}

test('find someone nearby with GPS, connect, accept and message', async ({ browser }) => {
  const asha = await person(browser, 'Asha Discover', ['product'], {
    permissions: ['geolocation'],
    geolocation: HERE,
  });
  const ravi = await person(browser, 'Ravi Discover', ['rust']);

  // Ravi shares an approximate distance through the API (as Settings would).
  const prefs = await ravi.page.request.patch('/api/v1/users/me/discovery', {
    data: { locationVisibility: 'distance' },
  });
  expect(prefs.ok()).toBeTruthy();
  const loc = await ravi.page.request.patch('/api/v1/users/me/location', {
    data: { coordinates: TWO_KM_NORTH },
  });
  expect(loc.ok()).toBeTruthy();

  // Asha has no location yet: Nearby asks for one instead of failing.
  await asha.page.goto('/app/people');
  await asha.page.getByRole('radio', { name: 'Nearby' }).click();
  await expect(
    asha.page.getByRole('heading', { name: 'Share where you are to see people nearby' }),
  ).toBeVisible();

  // One-time GPS reading, with explicit consent copy in the dialog.
  await asha.page
    .getByRole('region', { name: 'Where to look' })
    .getByRole('button', { name: /Use my location/ })
    .click();
  const dialog = asha.page.getByRole('dialog', { name: 'Find people around you' });
  await expect(dialog.getByText(/Nobody sees where you are/)).toBeVisible();
  await dialog.getByRole('button', { name: /Use my location/ }).click();
  await expect(dialog).toBeHidden();

  await expect(asha.page.getByText(/people near you/)).toBeVisible();
  const card = asha.page.getByRole('button', { name: "Open Ravi Discover's page" });
  await expect(card).toBeVisible();
  await expect(asha.page.getByText(/About 2 km away/)).toBeVisible();
  await expect(asha.page.locator('body')).not.toContainText(String(TWO_KM_NORTH.latitude));

  // Say hello sends a connection request with a note.
  await asha.page.getByRole('button', { name: 'Say hello' }).first().click();
  const hello = asha.page.getByRole('dialog', { name: 'Say hello to Ravi' });
  await hello.getByLabel('Your note to Ravi').fill('Want to build something in Reykjavik?');
  await hello.getByRole('button', { name: 'Send request' }).click();
  await expect(hello.getByText('Request sent')).toBeVisible();
  await hello.getByRole('button', { name: 'Done' }).click();
  await expect(asha.page.getByRole('button', { name: 'Requested' })).toBeDisabled();

  // Ravi accepts on Requests, then messages Asha.
  await ravi.page.goto('/app/requests');
  const requests = ravi.page.getByRole('list', { name: 'Connection requests' });
  await expect(requests.getByText('Asha Discover')).toBeVisible();
  await expect(requests.getByText('“Want to build something in Reykjavik?”')).toBeVisible();
  await requests.getByRole('button', { name: 'Accept' }).click();
  await expect(requests).toBeHidden();

  await ravi.page.goto('/app/people');
  await ravi.page.getByRole('radio', { name: 'Nearby' }).click();
  await ravi.page.getByRole('button', { name: 'Message' }).first().click();
  await expect(ravi.page).toHaveURL(/\/app\/messages\?with=/);
  await expect(ravi.page.getByRole('heading', { name: 'Asha Discover' })).toBeVisible();

  await asha.context.close();
  await ravi.context.close();
});
