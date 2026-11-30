// Home page screenshot for review: tests/screenshots/home-<desktop|phone>.png
// The 3D map needs WebGL, which headless Chromium gets from SwiftShader (playwright.config.ts).
// SwiftShader can't capture pages taller than 8,192 px, so the other pages are in
// screenshots-pages.spec.ts with a normal launch.
import { test } from '@playwright/test';
import { stubMapTiles } from './stub-tiles.ts';

// Locally the screenshot shows the real map for review. In CI nobody looks at it, so keep
// those runs off NOAA/Esri/OSM servers.
if (process.env.CI) test.beforeEach(({ page }) => stubMapTiles(page));

test('screenshot: home', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  // Wait for the 3D map and its terrain/imagery tiles so the screenshot shows the real map.
  await page.locator('#live-map[data-ready="true"]').waitFor({ timeout: 60_000 });
  await page
    .waitForFunction(() => (window as any).__upcanyonMap?.viewer.scene.globe.tilesLoaded, null, { timeout: 60_000 })
    .catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `tests/screenshots/home-${testInfo.project.name}.png`, fullPage: true, scale: 'css' });
});
