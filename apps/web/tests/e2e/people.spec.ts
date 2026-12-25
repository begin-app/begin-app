import { expect, test } from '@playwright/test';
import { logIn } from './support/helpers';

test.describe('dashboard and people', () => {
  test('Today shows the campus and links into people @mobile', async ({ page }) => {
    await logIn(page, 'aarav@sample.test');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Aarav');
    await expect(page.getByRole('heading', { name: 'Meet someone' })).toBeVisible();
  });

  test("Today's five ranks real students and opens a profile", async ({ page }) => {
    await logIn(page, 'aarav@sample.test');
    await page.goto('/app/people');
    const dev = page.getByRole('button', { name: "Open Dev Patel's page" });
    await expect(dev).toBeVisible();
    await expect(page.getByText(/Dev can help with (brand design|figma|motion)\b/)).toBeVisible();
    await dev.click();
    const panel = page.getByRole('dialog', { name: "Dev Patel's page" });
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Motion and brand.')).toBeVisible();
    await expect(panel.getByText('figma')).toBeVisible();
  });

  test('changing the sentence re-ranks people', async ({ page }) => {
    await logIn(page, 'meera@sample.test');
    await page.goto('/app/people');
    await page.getByLabel('Who you need').selectOption({ label: 'someone who codes' });
    await expect(page.getByText(/Aarav can help with (react|node)\b/)).toBeVisible();
  });

  test('the campus map groups people by skills, not location', async ({ page }) => {
    await logIn(page, 'meera@sample.test');
    await page.goto('/app/people');
    await page.getByRole('radio', { name: 'Campus map' }).click();
    await expect(page.getByText(/not where they are right now/)).toBeVisible();
    await page.getByRole('radio', { name: /Lab/ }).click();
    await expect(page.getByText('Aarav Menon').last()).toBeVisible();
  });
});
