// Page screenshots for review: tests/screenshots/<page>-<desktop|phone>.png
// Normal Chromium launch (no SwiftShader): these pages have no 3D map, and long phone pages
// are taller than SwiftShader can capture.
import { test } from '@playwright/test';

test.use({ launchOptions: { args: [] } });

const shots = [
  { name: 'little-cottonwood-canyon', path: '/little-cottonwood-canyon/' },
  { name: 'big-cottonwood-canyon', path: '/big-cottonwood-canyon/' },
  { name: 'traction-checker', path: '/traction-checker/' },
];

for (const s of shots) {
  test(`screenshot: ${s.name}`, async ({ page }, testInfo) => {
    await page.goto(s.path);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `tests/screenshots/${s.name}-${testInfo.project.name}.png`, fullPage: true });
  });
}
