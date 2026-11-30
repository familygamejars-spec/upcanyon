import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { locations } from './helpers.ts';
import { youtubeId } from '../site/src/lib/youtube.ts';

const webcams = JSON.parse(readFileSync(new URL('../data/webcams.json', import.meta.url), 'utf8')).webcams;

for (const loc of locations) {
  test(`cams on ${loc.slug}`, async ({ page }) => {
    await page.goto(`/${loc.slug}/`);
    const cams = page.locator('#cams');
    // UDOT road cams: images straight from UDOT, credited.
    const udot = cams.locator('.udot-cam img');
    expect(await udot.count()).toBeGreaterThan(0);
    for (const src of await udot.evaluateAll((els) => els.map((e) => (e as HTMLImageElement).dataset.liveSrc))) {
      expect(src).toMatch(/^https:\/\/www\.udottraffic\.utah\.gov\//);
    }
    await expect(cams.locator('.attribution[data-source="udot"]')).toBeVisible();

    // Resort cams: every entry for this location is shown; link-only ones never show an image.
    const mine = webcams.filter((w: any) => w.location === loc.slug);
    await expect(cams.locator('.resort-cam')).toHaveCount(mine.length);
    await expect(cams.locator('.resort-cam[data-permission="link-only"] img')).toHaveCount(0);
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const w of mine) {
      if (w.kind === 'youtube' && w.permission === 'allowed') {
        // Allowed YouTube stream: click-to-play player for that video, credited to its owner.
        await expect(cams.locator(`button.yt-facade[data-yt="${youtubeId(w.url)}"]`)).toHaveCount(1);
        await expect(cams.getByRole('link', { name: new RegExp(`Source: ${esc(w.sourceName)}`) })).toHaveAttribute('href', w.sourceUrl);
      } else if (w.kind === 'page') {
        await expect(cams.getByRole('link', { name: new RegExp(`${esc(w.sourceName)} cams`) })).toHaveAttribute('href', w.url);
      }
    }
  });
}

test('every webcams.json entry points at a real location and has a valid permission', () => {
  const slugs = new Set(locations.map((l) => l.slug));
  for (const w of webcams) {
    expect(slugs.has(w.location), `${w.id} -> ${w.location}`).toBe(true);
    expect(['allowed', 'link-only', 'pending']).toContain(w.permission);
    expect(['page', 'image', 'youtube']).toContain(w.kind);
    expect(w.url).toMatch(/^https:\/\//);
  }
});

test('YouTube links and IDs are understood', () => {
  expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  expect(youtubeId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
  expect(youtubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  expect(youtubeId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  expect(youtubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  expect(youtubeId('not a video')).toBeNull();
});
