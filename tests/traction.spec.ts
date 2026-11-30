// Traction checker: every combination of answers on every route, checked against a truth table
// written independently from UDOT's wording (quoted in data/traction-rules.json), in the browser
// and in the logic directly.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { check, type Rules } from '../site/src/lib/traction.ts';

const rules: Rules = JSON.parse(readFileSync(new URL('../data/traction-rules.json', import.meta.url), 'utf8'));
const DRIVES = ['awd', '4wd', '2wd'] as const;
const TIRES = ['3pmsf', 'ms', 'other'] as const;
const DEVICES = ['yes', 'no'] as const;
const TREADS = ['yes', 'no', 'unknown'] as const;

/**
 * UDOT, Class 2 (Wasatch Back page): AWD/4WD need M+S or 3PMSF on all wheels; 2WD need 3PMSF;
 * chains/socks are also acceptable. Class 3 (Cottonwood page): same tires plus 5/32" tread if
 * relying on tires; otherwise traction devices.
 */
function expected(cls: string, drive: string, tires: string, devices: string, tread: string) {
  const rightTires = drive === '2wd' ? tires === '3pmsf' : tires === 'ms' || tires === '3pmsf';
  const needsTread = cls === '3';
  if (rightTires && (!needsTread || tread === 'yes')) return 'meets';
  if (devices === 'yes') return 'meets';
  if (rightTires && needsTread && tread === 'unknown') return 'unsure';
  return 'does-not-meet';
}

const combos = (cls: string) =>
  DRIVES.flatMap((drive) =>
    TIRES.flatMap((tires) =>
      DEVICES.flatMap((devices) => (cls === '3' ? TREADS : (['yes'] as const)).map((tread) => ({ drive, tires, devices, tread })))));

test('the Cottonwoods are Class 3, the other routes Class 2', () => {
  for (const r of rules.routes) expect(r.class, r.id).toBe(['little-cottonwood', 'big-cottonwood'].includes(r.id) ? '3' : '2');
  for (const r of rules.routes) expect(rules.classes[r.class].quote.length, r.id).toBeGreaterThan(40);
});

test('logic: every combination on every route matches the truth table', () => {
  let n = 0;
  for (const r of rules.routes) {
    for (const c of combos(r.class)) {
      const got = check(rules, { ...c, route: r.id });
      expect(got.verdict, `${r.id} ${JSON.stringify(c)}`).toBe(expected(r.class, c.drive, c.tires, c.devices, c.tread));
      expect(got.reason.length).toBeGreaterThan(20);
      if (got.verdict !== 'meets') expect(got.fix.length, `${r.id} ${JSON.stringify(c)}`).toBeGreaterThan(10);
      n++;
    }
  }
  expect(n).toBe(2 * 54 + (rules.routes.length - 2) * 18);
});

test.describe('in the browser', () => {
  test('every combination on every route shows the right result', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'exhaustive run once; the phone run covers layout below');
    test.setTimeout(240_000);
    await page.goto('/traction-checker/');
    const box = page.locator('[data-result]');
    for (const r of rules.routes) {
      await page.locator('select[name="route"]').selectOption(r.id);
      await expect(page.locator('[data-tread-question]')).toBeVisible({ visible: r.class === '3' });
      for (const c of combos(r.class)) {
        await page.locator(`input[name="drive"][value="${c.drive}"]`).check();
        await page.locator(`input[name="tires"][value="${c.tires}"]`).check();
        await page.locator(`input[name="devices"][value="${c.devices}"]`).check();
        if (r.class === '3') await page.locator(`input[name="tread"][value="${c.tread}"]`).check();
        await expect(box, `${r.id} ${JSON.stringify(c)}`).toHaveAttribute('data-verdict', expected(r.class, c.drive, c.tires, c.devices, c.tread));
      }
    }
  });

  test('result waits for all answers; status, disclaimer and sources are shown', async ({ page }) => {
    await page.goto('/traction-checker/');
    await expect(page.locator('h1')).toHaveText('Utah traction law checker');
    const box = page.locator('[data-result]');
    await expect(box).toHaveAttribute('data-verdict', 'incomplete');
    await page.getByLabel('All-wheel drive (AWD)').check();
    await expect(box).toHaveAttribute('data-verdict', 'incomplete');

    const status = page.locator('[data-route-status]:visible');
    await expect(status).toHaveCount(1);
    await expect(status).toHaveAttribute('data-status', /in-effect|closed|not-in-effect|unknown/);
    await expect(status.locator('.updated')).toContainText('UDOT road report updated');

    const note = page.locator('[data-traction-disclaimer]');
    await expect(note).toContainText('Requirements can change during storms.');
    await expect(note.getByRole('link', { name: 'UDOT Traffic' })).toHaveAttribute('href', 'https://udottraffic.utah.gov');
    await expect(page.getByRole('link', { name: 'Cottonwood Canyons', exact: true })).toHaveAttribute('href', rules.sources[0].url);
  });

  test('canyon pages carry the widget with their route preselected', async ({ page }) => {
    for (const [slug, route] of [['little-cottonwood-canyon', 'little-cottonwood'], ['parleys-canyon', 'parleys']]) {
      await page.goto(`/${slug}/`);
      const w = page.locator('#traction .traction-checker');
      await expect(w).toBeVisible();
      await expect(w.locator('select[name="route"]')).toHaveValue(route);
      await expect(w.locator('[data-traction-disclaimer]')).toBeVisible();
    }
  });
});
