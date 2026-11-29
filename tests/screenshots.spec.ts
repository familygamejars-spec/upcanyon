// Screenshots for review, saved to tests/screenshots/<page>-<desktop|phone>.png
import { test } from '@playwright/test';

const shots = [
  { name: 'home', path: '/' },
  { name: 'little-cottonwood-canyon', path: '/little-cottonwood-canyon/' },
  { name: 'big-cottonwood-canyon', path: '/big-cottonwood-canyon/' },
];

for (const s of shots) {
  test(`screenshot: ${s.name}`, async ({ page }, testInfo) => {
    await page.goto(s.path);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `tests/screenshots/${s.name}-${testInfo.project.name}.png`, fullPage: true });
  });
}
