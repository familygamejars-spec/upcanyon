import { expect, test } from '@playwright/test';
import { stubMapTiles } from './stub-tiles.ts';
import { locations } from './helpers.ts';

// Camera images come from UDOT/Idaho 511: stub them so test runs don't load hundreds of real images.
test.beforeEach(({ page }) => stubMapTiles(page));

for (const loc of locations) {
  test(`location page renders: ${loc.slug}`, async ({ page }) => {
    const res = await page.goto(`/${loc.slug}/`);
    expect(res?.status()).toBe(200);

    // Search title (site/src/lib/seo.ts): the searched name, worded per page type.
    const searchName = (loc as { seoName?: string }).seoName ?? loc.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    const expected = loc.type === 'canyon' ? `Is ${searchName} Open? Road Conditions, Traction Law & Cams | UpCanyon`
      : loc.type === 'freeway' ? new RegExp(`^${searchName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, (Utah|Idaho) Road Conditions Today: Closures & Cams \\| UpCanyon$`)
      : `${searchName} Road Conditions, Webcams & Snow Forecast | UpCanyon`;
    await expect(page).toHaveTitle(expected);
    // The description must never state a live status: Google caches it for days.
    const desc = await page.locator('meta[name="description"]').getAttribute('content');
    expect(desc).toContain(searchName);
    expect(desc).not.toMatch(/°F|Traction law in effect|\bClosed\b/);
    const h1 = page.locator('h1');
    await expect(h1).toHaveCount(1);
    await expect(h1).toContainText(loc.name);

    await expect(page.locator('.updated').first()).toContainText('Updated');
    await expect(page.locator('.updated time').first()).toHaveAttribute('datetime', /\d{4}-\d{2}-\d{2}T/);

    const attribution = page.locator('.attribution[data-source="nws"]');
    await expect(attribution).toBeVisible();
    await expect(attribution).toContainText('National Weather Service');

    const road = page.locator('#road-status');
    await expect(road).toBeVisible();
    await expect(road.locator('.road-level').first()).toHaveAttribute('data-level', /^(closed|traction|caution|open|unknown)$/);
    if (loc.state === 'ID') {
      // Idaho: road status from Idaho 511 with its own Updated time and credit. Never UDOT data in Idaho.
      await expect(road.locator('.updated')).toContainText('Updated');
      await expect(road.locator('.attribution[data-source="idaho"]')).toContainText('Idaho 511');
      await expect(road.locator('.attribution[data-source="udot"]')).toHaveCount(0);
      for (const name of await road.locator('.road-segment p.font-medium').allTextContents()) {
        expect(loc.idaho!.routes.some((r) => name.startsWith(`${r}:`)), name).toBe(true);
      }
      await expect(page.locator('.udot-cam')).toHaveCount(0);
      // Idaho 511 cams (images allowed per owner, data/camera-permissions.json): loaded straight from Idaho 511.
      for (const src of await page.locator('.idaho-cam img').evaluateAll((els) => els.map((e) => (e as HTMLImageElement).dataset.liveSrc))) {
        expect(src).toMatch(/^https:\/\/511\.idaho\.gov\/map\/Cctv\//);
      }
      await expect(page.getByText(loc.intro)).toBeVisible();
      await expect(page.getByRole('heading', { name: '7-day forecast' })).toBeVisible();
      return;
    }
    // UDOT road status card: overall level, its own "Updated" time and UDOT attribution.
    await expect(road.locator('.updated')).toContainText('Updated');
    await expect(road.locator('.attribution[data-source="udot"]')).toContainText('UDOT Traffic');
    const segments = await road.locator('.road-segment').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.name));
    expect(segments).toEqual(loc.udot?.roads ?? []);

    // Never publish an empty page: the intro and a forecast are always there.
    await expect(page.getByText(loc.intro)).toBeVisible();
    await expect(page.getByRole('heading', { name: '7-day forecast' })).toBeVisible();
  });
}

test('no broken internal links', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'links are the same on every viewport');
  test.setTimeout(300_000); // visits every page
  const pages = ['/', '/incidents/', '/cams/', '/traction-checker/', ...locations.map((l) => `/${l.slug}/`)];
  const links = new Set<string>();
  for (const p of pages) {
    await page.goto(p);
    const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const h of hrefs) {
      const u = new URL(h);
      if (u.origin === new URL(page.url()).origin) links.add(u.pathname);
    }
  }
  const broken: string[] = [];
  for (const path of links) {
    const res = await request.get(path);
    if (res.status() !== 200) broken.push(`${path} -> ${res.status()}`);
  }
  expect(broken, `broken links: ${broken.join(', ')}`).toEqual([]);
});

test('jump bar: links only to sections the page has, and jumps there', async ({ page }) => {
  await page.goto('/little-cottonwood-canyon/');
  const bar = page.locator('[data-jump]');
  await expect(bar.getByRole('link', { name: 'Avalanche' })).toHaveCount(1);
  await expect(bar.getByRole('link', { name: 'Passes' })).toHaveCount(1);
  await bar.getByRole('link', { name: 'FAQ' }).click();
  await expect(page.locator('#faq-h')).toBeInViewport();
  await expect(bar.getByRole('link', { name: 'FAQ' })).toHaveAttribute('aria-current', 'true');
  // No hash change: it made the browser re-jump on phones (see scroll-stability.spec.ts).
  expect(new URL(page.url()).hash).toBe('');
  // A freeway page has no avalanche or passes section, so no links to them.
  await page.goto('/i-15-salt-lake-county/');
  await expect(page.locator('[data-jump]').getByRole('link', { name: 'Avalanche' })).toHaveCount(0);
  await expect(page.locator('[data-jump]').getByRole('link', { name: 'Passes' })).toHaveCount(0);
});

test('7-day forecast: one short row per day with a weather picture, details on tap', async ({ page }) => {
  await page.goto('/little-cottonwood-canyon/');
  const rows = page.locator('[data-forecast-day]');
  expect(await rows.count()).toBeGreaterThanOrEqual(6);
  expect(await rows.count()).toBeLessThanOrEqual(8);
  await expect(rows.first().locator('svg.wx-icon')).toHaveAttribute('aria-label', /\S/);
  await expect(page.locator('#now-h').locator('..').locator('svg.wx-icon')).toHaveCount(1);
  await rows.first().locator('summary').click({ position: { x: 5, y: 5 } });
  await expect(rows.first().locator('details')).toHaveAttribute('open', '');
  await expect(rows.first().locator('details p').first()).toContainText(/\w{10}/);
});
