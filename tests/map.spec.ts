// 3D Live Map: loads on desktop and phone, presets switch layers, tapping a pin opens the side
// panel, storm mode, and the plain-text summary under the map.
import { expect, test, type Page } from '@playwright/test';
import { locations } from './helpers.ts';
import { stubMapTiles } from './stub-tiles.ts';

test.describe.configure({ timeout: 90_000 });
test.beforeEach(({ page }) => stubMapTiles(page));

async function openMap(page: Page) {
  await page.goto('/');
  const map = page.locator('#live-map');
  await expect(map).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  return map;
}

test('map loads with a WebGL canvas and the Ski & Snow preset', async ({ page }) => {
  const map = await openMap(page);
  await expect(map.locator('canvas').first()).toBeVisible();
  await expect(map).toHaveAttribute('data-preset', 'ski');
  await expect(map).toHaveAttribute('data-layers', 'pins radar snow alerts');
});

test('presets switch layers, and any layer can still be toggled', async ({ page }) => {
  const map = await openMap(page);
  await map.getByRole('button', { name: 'Roads & Traffic' }).click();
  await expect(map).toHaveAttribute('data-preset', 'roads');
  await expect(map).toHaveAttribute('data-layers', 'pins roads alerts cams plows incidents signs');
  await expect(map.getByRole('button', { name: 'Roads & Traffic' })).toHaveAttribute('aria-pressed', 'true');

  await map.getByRole('button', { name: 'Layers' }).click();
  const sheet = map.getByRole('dialog', { name: 'Map layers' });
  await expect(sheet).toBeVisible();
  await sheet.locator('input[data-layer="radar"]').check();
  await expect(map).toHaveAttribute('data-preset', 'custom');
  await expect(map).toHaveAttribute('data-layers', /radar/);
  await expect(map.locator('#radar-time')).toBeVisible();

  await sheet.getByRole('button', { name: 'Done' }).click();
  await map.getByRole('button', { name: 'Ski & Snow' }).click();
  await expect(map).toHaveAttribute('data-layers', 'pins radar snow alerts');
});

test('every map layer shows its source and when it was updated', async ({ page }) => {
  const map = await openMap(page);
  await map.getByRole('button', { name: 'Layers' }).click();
  const rows = map.locator('.layer-row');
  await expect(rows).toHaveCount(9);
  for (const row of await rows.all()) {
    await expect(row.locator('.attribution')).toContainText('Source:');
    await expect(row).toContainText(/Updated|Live, straight from NOAA/);
  }
});

test('tapping a pin opens the side panel with a Full details link', async ({ page }) => {
  const map = await openMap(page);
  const slug = 'little-cottonwood-canyon';
  const canvas = map.locator('canvas').first();
  await expect
    .poll(async () => {
      const box = (await canvas.boundingBox())!;
      const xy = await page.evaluate((s) => (window as any).__upcanyonMap.screenPositionOfPin(s), slug);
      if (!xy) return 'offscreen';
      await page.mouse.click(box.x + xy.x, box.y + xy.y);
      return (await map.locator('#map-panel').isVisible()) ? 'open' : 'closed';
    }, { timeout: 30_000, intervals: [1000] })
    .toBe('open');
  const panel = map.locator('#map-panel');
  await expect(panel.locator('h3')).toHaveText(locations.find((l) => l.slug === slug)!.name);
  await expect(panel.getByRole('link', { name: /Full details/ })).toHaveAttribute('href', `/${slug}/`);
  await panel.getByRole('button', { name: 'Close details' }).click();
  await expect(panel).toBeHidden();
});

test('storm mode: a winter storm warning opens the map with radar and plows on', async ({ page }) => {
  await page.route('**/map-data.json', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.storm = { event: 'Winter Storm Warning', locations: ['Little Cottonwood'] };
    await route.fulfill({ response: res, json });
  });
  const map = await openMap(page);
  await expect(map).toHaveAttribute('data-storm', 'true');
  await expect(map.locator('#storm-banner')).toContainText('Winter Storm Warning');
  await expect(map).toHaveAttribute('data-layers', /radar/);
  await expect(map).toHaveAttribute('data-layers', /plows/);
});

test('plain-text status summary lists every location under the map', async ({ page }) => {
  await page.goto('/');
  for (const l of locations) {
    await expect(page.locator(`#status-text .status-text-item[data-slug="${l.slug}"]`)).toContainText(l.name);
  }
});
