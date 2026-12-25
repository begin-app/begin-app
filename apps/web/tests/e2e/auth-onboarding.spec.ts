import { expect, test } from '@playwright/test';
import { logIn, signUpInUi, uniqueEmail } from './support/helpers';

test.describe('sign up, log in and onboarding', () => {
  test('protected pages send visitors to log in and back', async ({ page }) => {
    await page.goto('/app/people');
    await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Fpeople/);
  });

  test('a new student signs up, makes a page and lands on Today', async ({ page }) => {
    await signUpInUi(page, 'Riya Sen');
    // The page is server-rendered: a click that lands before hydration is lost, so retry
    // until the choice registers. (It decides where "Finish" goes.)
    const join = page.getByRole('radio', { name: /I want to join a team/ });
    await expect(async () => {
      await join.click();
      await expect(join).toBeChecked({ timeout: 1000 });
    }).toPass();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Make your page' })).toBeVisible();
    await page.getByLabel('College', { exact: true }).fill('Galotias University');
    await page.getByLabel('Branch', { exact: true }).fill('ECE');
    await page.getByLabel('Year', { exact: true }).fill('2nd');
    await page.getByRole('textbox', { name: 'Skills' }).fill('arduino');
    await page.getByRole('textbox', { name: 'Skills' }).press('Enter');
    await page.getByRole('button', { name: 'Finish my page' }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Riya');
  });

  test('log in with a wrong password shows why, then works', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('meera@sample.test');
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('That email and password do not match.')).toBeVisible();
    await logIn(page, 'meera@sample.test');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Meera');
  });

  test('sign-up works before JavaScript loads (server form action)', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/signup');
    await page.getByLabel('Full name').fill('No Script');
    await page.getByLabel('College email').fill(uniqueEmail('nojs'));
    await page.getByLabel('Password').fill('e2e-password-123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/onboarding/);
    await context.close();
  });

  test('log out ends the session @mobile', async ({ page }) => {
    await logIn(page, 'farhan@sample.test');
    await page.goto('/app/settings');
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/$|\/login/);
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login/);
  });
});
