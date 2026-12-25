import { expect, test, type Browser, type Page } from '@playwright/test';
import { signUpWithPage } from './support/helpers';

/**
 * Two people in two separate browser contexts (separate cookies, separate sockets) talk in
 * real time through the real API and its WebSocket hub. No page is reloaded after the
 * initial navigation: every change arrives live.
 */

async function person(browser: Browser, name: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await signUpWithPage(page, name);
  const me = await page.request.get('/api/v1/users/me');
  expect(me.ok()).toBeTruthy();
  const { data } = (await me.json()) as { data: { id: string } };
  return { context, page, id: data.id, name };
}

const thread = (page: Page) => page.getByRole('list', { name: /Messages with/ });

test('two people chat live: send, receive, reply, typing, receipts and reconnect', async ({
  browser,
}) => {
  const alice = await person(browser, 'Alice Live');
  const bob = await person(browser, 'Bob Live');

  // Bob waits on his (empty) Messages page.
  await bob.page.goto('/app/messages');
  await expect(bob.page.getByText('No conversations yet')).toBeVisible();

  // Alice opens a conversation with Bob from a profile link.
  await alice.page.goto(`/app/messages?with=${bob.id}`);
  await expect(alice.page.getByRole('heading', { name: 'Bob Live' })).toBeVisible();
  await expect(alice.page.getByText('Online')).toBeVisible();

  // Alice sends; it appears on her side immediately.
  const aliceBox = alice.page.getByRole('textbox', { name: 'Write a message' });
  await aliceBox.fill('Hi Bob, want to build something?');
  await aliceBox.press('Enter');
  await expect(thread(alice.page).getByText('Hi Bob, want to build something?')).toBeVisible();

  // Bob's list picks the new conversation up live, with an unread count.
  const bobItem = bob.page.getByRole('button', { name: /Alice Live.*1 unread/ });
  await expect(bobItem).toBeVisible();
  await bobItem.click();
  await expect(thread(bob.page).getByText('Hi Bob, want to build something?')).toBeVisible();

  // Opening it marks it read; Alice sees the receipt.
  await expect(alice.page.getByText(/· Read/)).toBeVisible();

  // Bob types: Alice sees the indicator. Then he replies: Alice receives it.
  const bobBox = bob.page.getByRole('textbox', { name: 'Write a message' });
  await bobBox.pressSequentially('Sure');
  await expect(alice.page.getByText('Bob is typing…')).toBeVisible();
  await bobBox.pressSequentially(', count me in!');
  await bobBox.press('Enter');
  await expect(thread(alice.page).getByText('Sure, count me in!')).toBeVisible();
  await expect(alice.page.getByText('Bob is typing…')).toBeHidden();

  // Bob loses his network. Alice keeps writing.
  await bob.context.setOffline(true);
  await expect(bob.page.getByRole('status')).toContainText(/offline|Reconnecting/i);
  await expect(alice.page.getByText('Offline', { exact: true })).toBeVisible({ timeout: 15_000 });
  await aliceBox.fill('Sent while you were away');
  await aliceBox.press('Enter');
  await expect(thread(alice.page).getByText('Sent while you were away')).toBeVisible();

  // Bob comes back: the socket reconnects and the missed message syncs, without a reload.
  await bob.context.setOffline(false);
  await expect(thread(bob.page).getByText('Sent while you were away')).toBeVisible({
    timeout: 15_000,
  });
  await expect(alice.page.getByText('Online', { exact: true })).toBeVisible();

  // History survives a full reload too (it is in the database, not the browser).
  await bob.page.reload();
  await expect(thread(bob.page).getByText('Hi Bob, want to build something?')).toBeVisible();
  await expect(thread(bob.page).getByText('Sure, count me in!')).toBeVisible();

  await alice.context.close();
  await bob.context.close();
});

test('a sender edits and deletes a message, and the other side updates live', async ({
  browser,
}) => {
  const alice = await person(browser, 'Alice Edit');
  const bob = await person(browser, 'Bob Edit');
  await alice.page.goto(`/app/messages?with=${bob.id}`);
  const box = alice.page.getByRole('textbox', { name: 'Write a message' });
  await expect(box).toBeEnabled();
  await box.fill('Meet at 5?');
  await box.press('Enter');
  await expect(thread(alice.page).getByText('Meet at 5?')).toBeVisible();

  await bob.page.goto('/app/messages');
  await bob.page.getByRole('button', { name: /Alice Edit/ }).click();
  await expect(thread(bob.page).getByText('Meet at 5?')).toBeVisible();

  await thread(alice.page).getByRole('button', { name: 'Edit' }).click();
  const edit = alice.page.getByRole('textbox', { name: 'Edit message' });
  await edit.fill('Meet at 6?');
  await edit.press('Enter');
  await expect(thread(bob.page).getByText('Meet at 6?')).toBeVisible();
  await expect(thread(bob.page).getByText(/edited/)).toBeVisible();

  await thread(alice.page).getByRole('button', { name: 'Delete' }).click();
  await thread(alice.page).getByRole('button', { name: 'Confirm delete' }).click();
  await expect(thread(bob.page).getByText('Message deleted')).toBeVisible();
  await expect(thread(bob.page).getByText('Meet at 6?')).toBeHidden();

  await alice.context.close();
  await bob.context.close();
});
