// Screenshots for review, saved to tests/screenshots/<page>-<desktop|phone>.png
import { test } from '@playwright/test';
import { stubMapTiles } from './stub-tiles.ts';

// Locally the screenshots show the real map for review. In CI nobody looks at them, so keep
// those runs off NOAA/Esri/OSM servers.
if (process.env.CI) test.beforeEach(({ page }) => stubMapTiles(page));

const shots = [
  { name: 'home', path: '/' },
  { name: 'little-cottonwood-canyon', path: '/little-cottonwood-canyon/' },
  { name: 'big-cottonwood-canyon', path: '/big-cottonwood-canyon/' },
];

for (const s of shots) {
  test(`screenshot: ${s.name}`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.goto(s.path);
    await page.waitForLoadState('networkidle');
    if (s.path === '/') {
      // Wait for the 3D map and its terrain/imagery tiles so the screenshot shows the real map.
      await page.locator('#live-map[data-ready="true"]').waitFor({ timeout: 60_000 });
      await page
        .waitForFunction(() => (window as any).__upcanyonMap?.viewer.scene.globe.tilesLoaded, null, { timeout: 60_000 })
        .catch(() => {});
      await page.waitForTimeout(1500);
    }
    await page.screenshot({ path: `tests/screenshots/${s.name}-${testInfo.project.name}.png`, fullPage: true, scale: 'css' });
  });
}
