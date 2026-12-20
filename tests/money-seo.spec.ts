// Build step 8: FAQ + JSON-LD, passes, money hooks (off by default) and the legal pages.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { stubMapTiles } from './stub-tiles.ts';
import { locations } from './helpers.ts';

test.beforeEach(({ page }) => stubMapTiles(page));
const passes = JSON.parse(readFileSync('data/passes.json', 'utf8'));

async function jsonLd(page: import('@playwright/test').Page) {
  const raw = await page.locator('script[type="application/ld+json"]').textContent();
  return JSON.parse(raw!) as { '@graph': any[] };
}

for (const loc of locations) {
  test(`FAQ and JSON-LD agree: ${loc.slug}`, async ({ page }) => {
    await page.goto(`/${loc.slug}/`);
    const graph = (await jsonLd(page))['@graph'];
    expect(graph.map((g) => g['@type'])).toEqual(expect.arrayContaining(['WebPage', 'Place', 'FAQPage']));
    const place = graph.find((g) => g['@type'] === 'Place');
    expect(typeof place.geo.latitude).toBe('number');
    const faq = graph.find((g) => g['@type'] === 'FAQPage');
    const shown = await page.locator('[data-faq] summary').allTextContents();
    expect(shown.length).toBeGreaterThanOrEqual(2);
    expect(faq.mainEntity.map((q: any) => q.name)).toEqual(shown.map((s) => s.trim()));
  });
}

test('pass box on a resort area: official links only, with disclaimer', async ({ page }) => {
  await page.goto('/little-cottonwood-canyon/');
  const box = page.locator('[data-pass-box]');
  await expect(box).toContainText('Check the official site before buying');
  await expect(box.locator('[data-pass-resort="alta"]')).toContainText('Mountain Collective');
  await expect(box.locator('[data-pass-resort="snowbird"]')).toContainText('Ikon');
  for (const a of await box.locator('[data-pass-link]').all()) {
    expect(await a.getAttribute('rel')).not.toContain('sponsored');
  }
});

test('no pass box on a freeway page', async ({ page }) => {
  const freeway = locations.find((l) => l.type === 'freeway')!;
  await page.goto(`/${freeway.slug}/`);
  await expect(page.locator('[data-pass-box]')).toHaveCount(0);
});

test('passes page: table and helper', async ({ page }) => {
  await page.goto('/passes/');
  await expect(page.locator('h1')).toContainText('Ski passes');
  await expect(page.locator('[data-pass-table] thead th')).toHaveCount(passes.passes.length + 1);
  await page.getByLabel('Alta').check();
  await page.getByLabel('Snowbasin').check();
  const out = page.locator('#helper-out');
  await expect(out.locator('[data-helper-result="mountain-collective"]')).toContainText('covers 2 of 2');
  // Kids' pass hidden unless the kid box is ticked.
  await expect(out.locator('[data-helper-result="ski-utah-passport"]')).toHaveCount(0);
  await page.getByLabel('A kid in 4th, 5th or 6th grade').check();
  await expect(out.locator('[data-helper-result="ski-utah-passport"]')).toBeVisible();
});

test('money hooks are off by default', async ({ page }) => {
  await page.goto('/little-cottonwood-canyon/');
  await expect(page.locator('[data-ad-slot]')).toHaveCount(0);
  await expect(page.locator('[data-affiliate-box]')).toHaveCount(0);
  // The storm-alert signup placeholder is off the page until the alerts actually exist (SEO audit 2026-12-20).
  await expect(page.locator('[data-newsletter]')).toHaveCount(0);
});

for (const path of ['/privacy/', '/disclosure/', '/sources/', '/passes/']) {
  test(`footer links to ${path}`, async ({ page }) => {
    // Follow the href rather than clicking: clicks far down a long page hang the local phone emulator.
    await page.goto('/traction-checker/');
    const href = await page.locator(`footer a[href="${path}"]`).getAttribute('href');
    expect((await page.goto(href!))?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveCount(1);
  });
}

test('home page footer has the legal links', async ({ page }) => {
  await page.goto('/');
  for (const p of ['/privacy/', '/disclosure/', '/sources/', '/passes/']) await expect(page.locator(`footer a[href="${p}"]`)).toHaveCount(1);
});

test('sitemap lists the new pages', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text();
  for (const p of ['/passes/', '/privacy/', '/disclosure/', '/sources/']) expect(xml).toContain(`${p}</loc>`);
});

test('avalanche card: rating or honest "no rating", always linking to the center', async ({ page }) => {
  await page.goto('/little-cottonwood-canyon/');
  const card = page.locator('[data-avalanche]');
  await expect(card).toContainText('Salt Lake');
  await expect(card.locator('[data-danger-level]')).toHaveCount(1);
  await expect(card.locator('[data-avy-link]')).toHaveAttribute('href', /^https:\/\/utahavalanchecenter\.org\//);
  await expect(card).toContainText('backcountry');
  await expect(card.locator('.updated')).toContainText('Updated');
});

test('no avalanche card on freeway pages', async ({ page }) => {
  await page.goto('/i-15-salt-lake-county/');
  await expect(page.locator('[data-avalanche]')).toHaveCount(0);
});

test('resort cards link to the official trail map (a link, never a copied image)', async ({ page }) => {
  await page.goto('/little-cottonwood-canyon/');
  const link = page.locator('[data-pass-resort="snowbird"] [data-trail-map]');
  await expect(link).toHaveText(/View official trail map/);
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.snowbird\.com\//);
  // Resorts without a confirmed trail map page get no button rather than a guess.
  await page.goto('/big-cottonwood-canyon/');
  await expect(page.locator('[data-pass-resort="brighton"] [data-trail-map]')).toHaveCount(0);
});

test('ad spaces use name=, never slot= (Astro would silently drop them)', async () => {
  const { execSync } = await import('node:child_process');
  const hits = execSync("grep -rn '<AdSlot slot=' site/src || true", { encoding: 'utf8' }).trim();
  expect(hits).toBe('');
});

test('ads.txt exists and says no sellers until an AdSense ID is set', async ({ request }) => {
  const res = await request.get('/ads.txt');
  expect(res.status()).toBe(200);
  expect(await res.text()).toMatch(/does not sell ads yet|google\.com, pub-\d+, DIRECT, f08c47fec0942fa0/);
});
