import { expect, test } from '@playwright/test';
import { locations } from './helpers.ts';
import { stubMapTiles } from './stub-tiles.ts';

test.beforeEach(({ page }) => stubMapTiles(page));

test('home page shows a status card for every location', async ({ page }) => {
  test.setTimeout(120_000); // 29 locations and growing
  await page.goto('/');
  await expect(page).toHaveTitle(/UpCanyon/);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('#live-map')).toBeVisible();
  for (const loc of locations) {
    const card = page.locator(`.status-card[data-slug="${loc.slug}"]`);
    await expect(card).toBeVisible();
    await expect(card.getByRole('link', { name: loc.name })).toHaveAttribute('href', `/${loc.slug}/`);
    await expect(card.locator('.road-level')).toHaveCount(1);
  }
  await expect(page.locator('.attribution[data-source="nws"]')).toBeVisible();
  await expect(page.locator('.attribution[data-source="udot"]')).toBeVisible();
});

test('no console errors on the home page', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('#live-map')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});
