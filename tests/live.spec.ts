import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { stubMapTiles } from './stub-tiles.ts';

const webcams = JSON.parse(readFileSync(new URL('../data/webcams.json', import.meta.url), 'utf8')).webcams as { resort?: string; kind: string; permission: string; url: string }[];
const resorts = JSON.parse(readFileSync(new URL('../data/resorts.json', import.meta.url), 'utf8')).resorts as { id: string; name: string }[];
const walls = resorts.map((r) => ({ ...r, n: webcams.filter((w) => w.resort === r.id && w.kind === 'youtube' && w.permission === 'allowed').length })).filter((r) => r.n > 0);

// Never load real YouTube players in tests.
test.beforeEach(async ({ page }) => {
  await stubMapTiles(page);
  await page.route(/youtube-nocookie\.com|youtube\.com|ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body style="background:#123"></body></html>' }));
});

test('live hub links every resort wall', async ({ page }) => {
  await page.goto('/live/');
  await expect(page.locator('h1')).toContainText('one screen');
  for (const w of walls) await expect(page.locator(`a[href="/live/${w.id}/"]`)).toContainText(w.name);
});

for (const w of walls) {
  test(`live wall: ${w.id}`, async ({ page }) => {
    await page.goto(`/live/${w.id}/`);
    await expect(page).toHaveTitle(new RegExp(w.name));
    await expect(page.locator('.tile')).toHaveCount(w.n);
    // Nothing from YouTube until Start.
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.locator('.credits')).toContainText('on YouTube');
    await page.getByRole('button', { name: /Start Mountain TV/ }).click();
    const view = await page.evaluate(() => document.body.dataset.view);
    await expect(page.locator('iframe')).toHaveCount(view === 'one' ? 1 : w.n);
    for (const src of await page.locator('iframe').evaluateAll((els) => els.map((e) => (e as HTMLIFrameElement).src))) {
      expect(src).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}\?autoplay=1&mute=1/);
    }
  });
}

test('live wall views: wall fits the screen, one-at-a-time plays a single cam, picker switches', async ({ page }) => {
  await page.goto('/live/solitude/');
  await page.getByRole('button', { name: /Start Mountain TV/ }).click();
  await page.mouse.move(10, 10);
  await page.locator('[data-view-btn="wall"]').click();
  const bottom = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.tile')].map((e) => e.getBoundingClientRect().bottom)));
  expect(bottom).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  await page.mouse.move(12, 12);
  await page.locator('[data-view-btn="one"]').click();
  await expect(page.locator('iframe')).toHaveCount(1);
  await page.mouse.move(14, 14);
  await page.locator('[data-pick="2"]').click();
  await expect(page.locator('.tile.is-spot')).toHaveAttribute('data-i', '2');
});

test('lightbox: resort YouTube cam opens a big player with zoom and a quiet source link', async ({ page }) => {
  await page.goto('/big-cottonwood-canyon/');
  const thumb = page.locator('button.cam-thumb').first();
  const yt = await thumb.getAttribute('data-lightbox-yt');
  await thumb.click();
  const dlg = page.locator('dialog.cam-lb[open]');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('iframe')).toHaveAttribute('src', new RegExp(`/embed/${yt}\\?`));
  await expect(dlg.locator('.cam-lb-src')).toHaveAttribute('href', /youtube\.com\/@/);
  await dlg.getByRole('button', { name: 'Zoom in' }).click();
  await expect(dlg.locator('.cam-lb-pct')).toHaveText('150%');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.cam-lb[open]')).toHaveCount(0);
  await expect(page.locator('dialog.cam-lb iframe')).toHaveCount(0); // video stopped
});

test('lightbox: road cam opens in place instead of leaving the site, zooms with the wheel', async ({ page }) => {
  await page.goto('/big-cottonwood-canyon/');
  const url = page.url();
  await page.locator('.udot-cam a').first().click();
  const dlg = page.locator('dialog.cam-lb[open]');
  await expect(dlg.locator('img')).toHaveAttribute('src', /udottraffic\.utah\.gov\/map\/Cctv\//);
  await expect(dlg.locator('.cam-lb-src')).toHaveText(/UDOT Traffic/);
  expect(page.url()).toBe(url);
  const box = (await dlg.locator('.cam-lb-stage').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -200);
  await expect(dlg.locator('.cam-lb-pct')).not.toHaveText('100%');
  await dlg.locator('.cam-lb-stage').dblclick();
  await expect(dlg.locator('.cam-lb-pct')).toHaveText('100%');
});
