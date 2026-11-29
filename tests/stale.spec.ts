// The "data may be stale" badge. Fixture: freeze the browser clock relative to the
// committed data's updatedAt, so the result doesn't depend on when the tests run.
import { expect, test } from '@playwright/test';
import { weather } from './helpers.ts';

const slug = 'little-cottonwood-canyon';
const w = weather(slug);
const updated = Date.parse(w.updatedAt);

test.skip(w.lastError !== null, 'fixture data has a recorded failure, so the badge is always on');

test('no stale badge while data is fresh', async ({ page }) => {
  await page.clock.setFixedTime(updated + 10 * 60_000);
  await page.goto(`/${slug}/`);
  await expect(page.locator('.updated').first()).toContainText('Updated 10 minutes ago');
  await expect(page.locator('[data-stale-badge]').first()).toBeHidden();
});

test('stale badge appears once data is older than its threshold', async ({ page }) => {
  await page.clock.setFixedTime(updated + (w.staleAfterMinutes + 5) * 60_000);
  await page.goto(`/${slug}/`);
  await expect(page.locator('[data-stale-badge]').first()).toBeVisible();
  await expect(page.locator('[data-stale-badge]').first()).toHaveText(/Data may be stale/);
});
