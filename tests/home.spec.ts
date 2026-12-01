import { expect, test } from '@playwright/test';
import { locations } from './helpers.ts';
import { stubMapTiles } from './stub-tiles.ts';

test.beforeEach(({ page }) => stubMapTiles(page));

test('home page lists every location once, in tabs', async ({ page }) => {
  test.setTimeout(120_000); // 29 locations and growing
  await page.goto('/');
  await expect(page).toHaveTitle(/UpCanyon/);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('#live-map')).toBeVisible();
  for (const loc of locations) {
    // One row per location (no duplicate cards + plain-text list).
    await expect(page.locator(`[data-slug="${loc.slug}"]`)).toHaveCount(1);
    const card = page.locator(`.status-card[data-slug="${loc.slug}"]`);
    const group = await card.evaluate((el) => el.closest('[data-group]')!.getAttribute('data-group'));
    const tab = page.locator(`[data-tab="${group}"]`);
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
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

test('a row unfolds to the road-by-road detail', async ({ page }) => {
  await page.goto('/');
  const row = page.locator('.status-card[data-slug="little-cottonwood-canyon"]');
  await page.locator('[data-tab="canyons"]').click();
  await row.locator('summary').click({ position: { x: 5, y: 5 } });
  await expect(row.locator('details')).toHaveAttribute('open', '');
  await expect(row).toContainText('SR-210');
});

test('search: resort, highway (with or without dash) and tool pages', async ({ page }) => {
  await page.goto('/');
  const toggle = page.locator('[data-search-toggle]');
  if (await toggle.isVisible()) await toggle.click();
  const box = page.getByRole('combobox', { name: 'Search canyons, resorts and roads' });
  await box.fill('alta');
  const results = page.locator('#site-search-results');
  await expect(results.getByRole('link').first()).toContainText('Alta');
  await expect(results.getByRole('link').first()).toHaveAttribute('href', '/little-cottonwood-canyon/');
  await box.fill('i80');
  await expect(results.getByRole('link', { name: /I-80/ }).first()).toBeVisible();
  await box.fill('ikon');
  await expect(results.getByRole('link', { name: /Ski passes/ })).toHaveAttribute('href', '/passes/');
  await box.fill('big cotton');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/big-cottonwood-canyon\/$/);
});

test('search (in the header on every page): no match says so', async ({ page }) => {
  await page.goto('/passes/');
  const toggle = page.locator('[data-search-toggle]');
  if (await toggle.isVisible()) await toggle.click();
  await page.getByRole('combobox', { name: 'Search canyons, resorts and roads' }).fill('zzzz');
  await expect(page.locator('#site-search-results')).toContainText('No match');
});
