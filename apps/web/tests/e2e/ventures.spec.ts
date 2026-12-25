import { expect, test } from '@playwright/test';
import { signUpWithPage } from './support/helpers';

test.describe('ventures, open calls and requests', () => {
  test('two students go from a new venture to a conversation', async ({ browser }) => {
    const ownerCtx = await browser.newContext();
    const owner = await ownerCtx.newPage();
    await signUpWithPage(owner, 'Kabir Shah');
    const helperCtx = await browser.newContext();
    const helper = await helperCtx.newPage();
    const helperEmail = await signUpWithPage(helper, 'Tara Bose', { skills: ['figma'] });

    // Create the venture through the form.
    await owner.goto('/app/ventures/new');
    await owner.getByRole('textbox', { name: 'Name' }).fill('Washr');
    await owner
      .getByRole('textbox', { name: /One line about it/ })
      .fill('Laundry slots for hostels');
    await owner.getByRole('radio', { name: 'Building MVP' }).click();
    await owner.getByRole('button', { name: 'Create the page' }).click();
    await expect(owner).toHaveURL(/\/app\/ventures\?v=/);
    await expect(owner.getByRole('heading', { name: 'Washr' }).first()).toBeVisible();

    // Post an ask.
    await owner.getByRole('button', { name: 'Post an ask' }).first().click();
    const dialog = owner.getByRole('dialog');
    await dialog.getByLabel(/What do you need/).fill('Design the booking screen');
    await dialog.getByRole('button', { name: 'Post the ask' }).click();
    await expect(owner).toHaveURL(/\/app\/open-calls/);
    await expect(owner.getByRole('heading', { name: 'Design the booking screen' })).toBeVisible();

    await owner.goto('/app/ventures');

    // Invite the helper; the code is shown once.
    await owner.getByLabel('Invite someone to the team').fill(helperEmail);
    await owner.getByRole('button', { name: 'Invite', exact: true }).click();
    const code = (await owner.locator('code').first().textContent())?.trim() ?? '';
    expect(code.length).toBeGreaterThan(30);

    // The owner sees it under Sent.
    await owner.goto('/app/requests?tab=sent');
    await expect(owner.getByText(helperEmail, { exact: false })).toBeVisible();

    // The helper accepts with the code.
    await helper.goto('/app/requests');
    await expect(helper.getByText('You were invited to join a venture')).toBeVisible();
    await helper.getByLabel('Invite code').fill(code);
    await helper.getByRole('button', { name: 'Accept' }).click();
    await expect(helper.getByText(/You are on the team now/)).toBeVisible();

    // Not on the page yet: the helper sees why, the owner adds them.
    await helper.goto('/app/open-calls');
    await expect(helper.getByText(/not on its page yet/)).toBeVisible();
    await owner.goto('/app/ventures');
    await owner.getByRole('button', { name: /Add to the page/ }).click();
    await expect(owner.getByRole('button', { name: /Add to the page/ })).toHaveCount(0);

    // The helper takes the ask and starts the conversation.
    await helper.goto('/app/open-calls');
    await helper.getByRole('button', { name: 'I can help' }).click();
    await expect(helper.getByRole('button', { name: 'You are helping' })).toBeVisible();
    await helper.getByRole('link', { name: 'Talk about it' }).click();
    await helper
      .getByRole('textbox', { name: 'Write a message' })
      .fill('I can start this weekend.');
    await helper.getByRole('button', { name: 'Send' }).click();
    await expect(helper.getByText('I can start this weekend.')).toBeVisible();

    await owner.goto('/app/messages');
    await owner.getByRole('radio', { name: 'Open call threads' }).click();
    await owner.getByText('Design the booking screen').first().click();
    await expect(
      owner
        .getByRole('region', { name: 'Design the booking screen' })
        .getByText('I can start this weekend.'),
    ).toBeVisible();

    await ownerCtx.close();
    await helperCtx.close();
  });

  test('empty screens explain what to do next', async ({ page }) => {
    await signUpWithPage(page, 'Empty Screens');
    await page.goto('/app/requests');
    await expect(page.getByText('Nothing waiting at your gate')).toBeVisible();
    await page.goto('/app/open-calls');
    await expect(page.getByText('No open calls yet')).toBeVisible();
    await page.goto('/app/messages');
    await expect(page.getByText('No conversations yet')).toBeVisible();
    await page.getByRole('radio', { name: 'Open call threads' }).click();
    await expect(page.getByText('Your seat is saved')).toBeVisible();
  });

  test('my page saves profile details @mobile', async ({ page }) => {
    await signUpWithPage(page, 'Neel Das');
    await page.goto('/app/me');
    await page.getByLabel('College', { exact: true }).fill('Galotias University');
    await page.getByRole('button', { name: 'Save my page' }).click();
    await expect(page.getByText('Everything is saved.')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('College', { exact: true })).toHaveValue('Galotias University');
  });
});
