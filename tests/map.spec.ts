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
  await expect(map).toHaveAttribute('data-layers', 'pins resorts radar snow alerts skiruns');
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
  await expect(map).toHaveAttribute('data-layers', 'pins resorts radar snow alerts skiruns');
});

test('no on-screen arrow/zoom buttons; compass rotates the view back to north', async ({ page }, info) => {
  const map = await openMap(page);
  for (const name of ['Rotate left', 'Rotate right', 'Tilt up', 'Tilt down', 'Zoom in', 'Zoom out']) {
    await expect(map.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(map.locator('[data-cam="tilt-toggle"]')).toHaveCount(0);
  // Start view is rotated on desktop (heading 40°); on phone rotate it first with the keyboard.
  if (info.project.name !== 'desktop') {
    await map.locator('canvas').first().focus();
    await page.keyboard.press('Shift+ArrowRight');
  }
  await expect.poll(async () => { const h = Number(await map.getAttribute('data-heading')); return Math.min(h, 360 - h); }, { timeout: 10_000 }).toBeGreaterThan(5);
  await map.getByRole('button', { name: 'Face north' }).click();
  await expect.poll(async () => { const h = Number(await map.getAttribute('data-heading')); return Math.min(h, 360 - h); }, { timeout: 10_000 }).toBeLessThan(2);
});

test('right-drag rotates the map (desktop mouse)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse gesture');
  const map = await openMap(page);
  const box = (await map.locator('canvas').first().boundingBox())!;
  await expect(map).toHaveAttribute('data-heading', /\d/);
  const h0 = Number(await map.getAttribute('data-heading'));
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'right' });
  for (let i = 1; i <= 5; i++) await page.mouse.move(cx + i * 50, cy);
  await page.mouse.up({ button: 'right' });
  await expect.poll(async () => Number(await map.getAttribute('data-heading')), { timeout: 5000 }).not.toBe(h0);
});

test('laptop controls: scroll zooms at the cursor, Shift+drag rotates, arrow keys pan', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse/keyboard');
  test.setTimeout(180_000);
  const map = await openMap(page);
  const cam = () => page.evaluate(() => { const c = (window as any).__upcanyonMap.viewer.camera; const g = c.positionCartographic; return { lon: g.longitude, lat: g.latitude, h: g.height, heading: c.heading }; });
  const box = (await map.locator('canvas').first().boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const a = await cam();
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await cam()).h).toBeLessThan(a.h * 0.8);
  // trackpad pinch arrives as Ctrl + wheel
  const b = await cam();
  await page.keyboard.down('Control'); await page.mouse.wheel(0, 40); await page.keyboard.up('Control');
  await expect.poll(async () => (await cam()).h).toBeGreaterThan(b.h * 1.1);
  // Shift + drag rotates
  const c = await cam();
  await page.keyboard.down('Shift');
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(cx + i * 50, cy);
  await page.mouse.up(); await page.keyboard.up('Shift');
  await expect.poll(async () => Math.abs((await cam()).heading - c.heading)).toBeGreaterThan(0.05);
  // arrow keys pan
  await map.locator('canvas').first().focus();
  const d = await cam();
  // Slow CI runners can drop a keypress while an earlier camera flight is still settling, so re-press.
  await expect.poll(async () => {
    await map.locator('canvas').first().focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
    const e = await cam(); return Math.hypot(e.lon - d.lon, e.lat - d.lat);
  }, { timeout: 30_000 }).toBeGreaterThan(0.0005);
});

test('full screen, and resort pins with Go to', async ({ page }, info) => {
  const map = await openMap(page);
  await map.getByRole('button', { name: 'Full screen' }).click();
  await expect(map).toHaveAttribute('data-expanded', 'true');
  const vp = page.viewportSize()!;
  await expect.poll(async () => (await map.boundingBox())!.height).toBeGreaterThan(vp.height - 2);
  await page.keyboard.press('Escape');
  await expect(map).toHaveAttribute('data-expanded', 'false');

  if (info.project.name === 'desktop') {
    await map.locator('#goto').selectOption('resort:brighton');
    const panel = map.locator('#map-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Brighton');
    await expect(panel).toContainText('Lift hours');
    await expect(panel.getByRole('link', { name: /Official site/ })).toHaveAttribute('href', 'https://www.brightonresort.com/');
  }
});

test('Idaho: Go to Schweitzer flies there and shows its Idaho 511 road status', async ({ page }, info) => {
  const map = await openMap(page);
  if (info.project.name !== 'desktop') await map.getByRole('button', { name: 'Layers' }).click();
  const goto = map.locator(info.project.name === 'desktop' ? '#goto' : '#layer-sheet select[data-goto]');
  await goto.selectOption('resort:schweitzer');
  const panel = map.locator('#map-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('h3')).toHaveText('Schweitzer');
  await expect(panel).toContainText('Road via Sandpoint and Schweitzer');
  await expect(panel.getByRole('link', { name: /Official site/ })).toHaveAttribute('href', 'https://www.schweitzer.com/');
  // The camera ends up over north Idaho.
  await expect.poll(() => page.evaluate(() => (window as any).__upcanyonMap.viewer.camera.positionCartographic.latitude * 180 / Math.PI), { timeout: 15_000 }).toBeGreaterThan(47.5);
});

test('every map layer shows its source and when it was updated', async ({ page }) => {
  const map = await openMap(page);
  await map.getByRole('button', { name: 'Layers' }).click();
  const rows = map.locator('.layer-row');
  // 15 without a TomTom key (the traffic row only exists when one is set at build).
  await expect(rows).toHaveCount(15);
  for (const row of await rows.all()) {
    await expect(row.locator('.attribution')).toContainText('Source:');
    await expect(row).toContainText(/Updated|Live, straight from (NOAA|TomTom)/);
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

test('extra layers: wind, lightning, wildfires and avalanche toggle with source + updated time', async ({ page }) => {
  const map = await openMap(page);
  await map.getByRole('button', { name: 'Layers' }).click();
  const sheet = map.getByRole('dialog', { name: 'Map layers' });
  for (const id of ['wind', 'lightning', 'fires', 'avalanche']) {
    const row = sheet.locator(`[data-layer-row="${id}"]`);
    await expect(row.locator('.attribution')).toHaveAttribute('data-source', /\S/);
    await expect(row).toContainText(/Updated|Live, straight from/);
    await row.locator('input').check();
    await expect(map).toHaveAttribute('data-layers', new RegExp(`\\b${id}\\b`));
  }
  const layers = await page.evaluate(() => {
    const v = (window as any).__upcanyonMap.viewer;
    const out: Record<string, { show: boolean; n: number }> = {};
    for (let i = 0; i < v.dataSources.length; i++) {
      const d = v.dataSources.get(i);
      out[d.name] = { show: d.show, n: d.entities.values.length };
    }
    return out;
  });
  expect(layers.wind.show).toBe(true);
  expect(layers.wind.n).toBeGreaterThan(0);
  expect(layers.fires.show).toBe(true);
  expect(layers.avalanche.show).toBe(true);
  expect(layers.avalanche.n).toBeGreaterThan(0);
  // No TomTom key in tests: no traffic toggle at all.
  await expect(sheet.locator('[data-layer-row="traffic"]')).toHaveCount(0);
});

test('ski runs and lifts: on in Ski & Snow, OSM credit, loaded from /ski-runs.json', async ({ page }) => {
  const runs = page.waitForResponse((r) => r.url().endsWith('/ski-runs.json'));
  const map = await openMap(page);
  expect((await runs).status()).toBe(200);
  await expect(map).toHaveAttribute('data-layers', /\bskiruns\b/);
  await map.getByRole('button', { name: 'Layers' }).click();
  const row = map.getByRole('dialog', { name: 'Map layers' }).locator('[data-layer-row="skiruns"]');
  await expect(row).toContainText('OpenStreetMap contributors');
  await expect.poll(() => page.evaluate(() => {
    const v = (window as any).__upcanyonMap.viewer;
    for (let i = 0; i < v.dataSources.length; i++) if (v.dataSources.get(i).name === 'skiruns') return v.dataSources.get(i).entities.values.length;
    return 0;
  })).toBeGreaterThan(100);
});

// Three layer-toggle designs being compared (?ui=chips default | panel | presets).
test('chips design (default): one tap turns a layer on, legend appears, checkbox stays in sync', async ({ page }) => {
  const map = await openMap(page);
  const chip = map.locator('[data-ui-only="chips"] [data-toggle="avalanche"]');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(map).toHaveAttribute('data-layers', /\bavalanche\b/);
  await expect(map.locator('[data-legend="avalanche"]')).toBeVisible();
  await expect(map.locator('input[data-layer="avalanche"]')).toBeChecked();
  // Presets update the chips too.
  await map.getByRole('button', { name: 'Roads & Traffic' }).click();
  await expect(map.locator('[data-ui-only="chips"] [data-toggle="roads"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
});

test('panel design: grouped one-line toggles', async ({ page }, info) => {
  await page.goto('/?ui=panel');
  const map = await openMap(page);
  const phone = info.project.name === 'phone';
  const list = page.locator(phone ? 'nav.grid[data-ui-only="panel"]' : 'nav.hidden[data-ui-only="panel"]');
  await expect(list).toBeVisible();
  await expect(page.locator(phone ? 'nav.hidden[data-ui-only="panel"]' : 'nav.grid[data-ui-only="panel"]')).toBeHidden();
  await expect(map.locator('[data-ui-only="chips"]')).toBeHidden();
  await list.locator('[data-toggle="cams"]').click();
  await expect(map).toHaveAttribute('data-layers', /\bcams\b/);
  await expect(list.locator('[data-toggle="cams"]')).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/?ui=chips'); // the choice is remembered; put it back for other tests
});

test('presets design: Storm and Backcountry presets', async ({ page }) => {
  await page.goto('/?ui=presets');
  const map = await openMap(page);
  await map.getByRole('button', { name: 'Backcountry' }).click();
  await expect(map).toHaveAttribute('data-preset', 'backcountry');
  await expect(map).toHaveAttribute('data-layers', /\bavalanche\b.*\bskiruns\b/);
  await map.getByRole('button', { name: 'Storm' }).click();
  await expect(map).toHaveAttribute('data-layers', /\bradar\b.*\blightning\b/);
  await expect(map.locator('#layers-btn')).toBeInViewport();
  await page.goto('/?ui=chips');
});
