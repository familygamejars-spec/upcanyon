import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const read = (rel: string) => JSON.parse(readFileSync(new URL(`../data/${rel}`, import.meta.url), 'utf8')).data as { start: string | null }[];
const events = [...read('udot/events.json'), ...read('idaho/events.json')];
const current = events.filter((e) => !e.start || Date.parse(e.start) <= Date.now());

test('incidents page lists UDOT events newest first, with source and Updated time', async ({ page }) => {
  await page.goto('/incidents/');
  await expect(page).toHaveTitle(/Closures, Crashes and Construction/);
  await expect(page.locator('h1')).toHaveText(/closures, crashes and construction/i);
  await expect(page.locator('[data-updated]').first()).toBeVisible();
  await expect(page.locator('.attribution[data-source="udot"]')).toBeVisible();
  const items = page.locator('.incident');
  // Built at deploy time, so allow for events that started between the build and this test.
  expect(await items.count()).toBeGreaterThanOrEqual(Math.max(0, current.length - 5));
  const times = await items.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.reported ?? ''));
  expect([...times].sort().reverse()).toEqual(times);
  await expect(page.locator('.incident [data-ago]').first()).not.toHaveText(/^\s*$/);
});

test('incident filters by place and type, and ?where= preselects', async ({ page }) => {
  await page.goto('/incidents/');
  const items = page.locator('.incident');
  test.skip((await items.count()) === 0, 'UDOT is reporting nothing right now');
  const sel = page.locator('select[name="where"]');
  const first = await sel.locator('option:not([value=""]):not([value^="state:"])').first().getAttribute('value');
  await sel.selectOption(first!);
  for (const where of await page.locator('.incident:not([hidden])').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.where!))) {
    expect(where.split(' ')).toContain(first);
  }
  await expect(page).toHaveURL(new RegExp(`where=${first}`));

  await sel.selectOption('');
  for (const box of await page.locator('input[name="kind"]').all()) await box.uncheck();
  await expect(page.locator('.incident:not([hidden])')).toHaveCount(0);
  await expect(page.locator('[data-incident-empty]')).toBeVisible();
  await page.locator('input[name="kind"][value="roadwork"]').check();
  for (const k of await page.locator('.incident:not([hidden])').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind))) {
    expect(k).toBe('roadwork');
  }

  await page.goto(`/incidents/?where=${first}`);
  await expect(sel).toHaveValue(first!);
});

test('incidents: state filter shows only that state', async ({ page }) => {
  await page.goto('/incidents/');
  const sel = page.locator('select[name="where"]');
  for (const st of ['UT', 'ID']) {
    await sel.selectOption(`state:${st}`);
    const states = await page.locator('.incident:not([hidden])').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.state));
    expect(states.every((x) => x === st)).toBe(true);
  }
});
