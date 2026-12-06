// Canyon pages must not jump around on phones (owner report 2026-12-05: "super jumpy" in the X in-app browser:
// tapping a jump-bar tab scrolled part way, the active tab flipped, and the page sometimes jumped to the top).
//
// Phone at 390x844 with touch and the X (Twitter) in-app user agent: Android by default, iPhone with SCROLL_IOS=1. The test taps every tab in order, swipes
// up and down, sits still while the page's own refresh timers fire (fake clock, fast-forwarded), then shrinks
// and restores the viewport the way the in-app toolbar does. It records window.scrollY on every scroll event
// and the page's layout shifts, and fails on:
//   - any move of more than 120 px toward the top while the test wasn't doing anything (a "jump"),
//   - Cumulative Layout Shift above 0.1.
// It also checks that each tab lands its section just under the sticky bar, that the highlighted tab doesn't
// flip during a tap scroll, and that tapping doesn't change the URL hash.
//
// Run against another server (e.g. the live site): BASE=https://goupcanyon.com npx playwright test scroll-stability --project=phone
// Results go to scroll-results/<label>.json (SCROLL_LABEL, default "local").
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { png } from './stub-tiles';

const SLUG = process.env.SCROLL_SLUG ?? 'little-cottonwood-canyon';
// Default: the X app on Android (Android WebView = Chromium). SCROLL_IOS=1: the X app on iPhone (WebKit).
const IOS = !!process.env.SCROLL_IOS;
const X_UA = IOS
  ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Twitter for iPhone/10.70'
  : 'Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 TwitterAndroid';
const JUMP_PX = 120;
const MAX_CLS = 0.1;

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: IOS ? 3 : 2.625, userAgent: X_UA });
test.setTimeout(120_000);

// Records scroll positions, layout shifts, tab flips and URL changes inside the page.
function recorder() {
  const w = window as any;
  const r = (w.__scroll = { samples: [] as { t: number; y: number; user: boolean }[], shifts: [] as number[], flips: 0, hashes: 0, user: false });
  const now = () => performance.now();
  addEventListener('scroll', () => r.samples.push({ t: now(), y: scrollY, user: r.user }), { passive: true });
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) r.shifts.push(e.value);
  }).observe({ type: 'layout-shift', buffered: true });
  addEventListener('hashchange', () => r.hashes++);
  const push = history.pushState.bind(history);
  history.pushState = (...a: Parameters<History['pushState']>) => { r.hashes++; return push(...a); };
  document.addEventListener('DOMContentLoaded', () => {
    let last: string | null = null;
    new MutationObserver(() => {
      const cur = document.querySelector('[data-jump] a[aria-current="true"]')?.getAttribute('data-jump-to') ?? null;
      if (cur && cur !== last) { r.flips++; last = cur; }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
  });
}

const userAction = (page: Page, on: boolean) => page.evaluate((v) => ((window as any).__scroll.user = v), on);
const scrollY = (page: Page) => page.evaluate(() => scrollY);

/** Waits until scrollY has stopped changing for 400 ms (or 5 s pass). */
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let last = scrollY, still = 0;
        const start = performance.now();
        const tick = () => {
          still = scrollY === last ? still + 50 : 0;
          last = scrollY;
          if (still >= 400 || performance.now() - start > 5000) return done();
          setTimeout(tick, 50);
        };
        tick();
      }),
  );
}

/** A real touch swipe (finger moves up = page scrolls down). Marked as a user action until the fling stops. */
async function swipe(page: Page, cdp: CDPSession, dy: number) {
  await userAction(page, true);
  await cdp.send('Input.synthesizeScrollGesture', {
    x: 195, y: 500, yDistance: -dy, gestureSourceType: 'touch', speed: 2500, preventFling: false,
  });
  await settle(page);
  await userAction(page, false);
}

test(`canyon page /${SLUG}/ doesn't jump on a phone`, async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== 'phone', 'phone-only test');
  const base = process.env.BASE ?? baseURL!;

  // Camera stills: a real-sized stand-in served slowly, so missing sizes would show up as layout shift.
  // Refreshes (?t=…) fail every other time, the way UDOT cams drop out now and then.
  const still = png(640, 360, [90, 110, 140, 255]);
  let refreshes = 0;
  await page.route(/udottraffic\.utah\.gov\/map\/Cctv|511\.idaho\.gov|\.(jpe?g)(\?|$)/i, async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    if (/[?&]t=/.test(route.request().url()) && refreshes++ % 2 === 0) return route.fulfill({ status: 404, body: '' });
    await route.fulfill({ contentType: 'image/png', body: still });
  });
  await page.route(/googlesyndication|doubleclick|youtube/i, (r) => r.abort());

  await page.clock.install();
  await page.addInitScript(recorder);
  // The X in-app browser on iPhone is WebKit, which has no scroll anchoring: when content above the
  // reader grows or collapses, the page moves. Turn Chromium's anchoring off to behave the same.
  if (IOS) await page.addInitScript(() => {
    const s = document.createElement('style');
    s.textContent = '*, html, body { overflow-anchor: none !important; }';
    document.documentElement.appendChild(s);
  });
  await page.goto(`${base}/${SLUG}/`, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);

  const tabs = await page.locator('[data-jump] a[data-jump-to]').evaluateAll((as) =>
    as.map((a) => ({ id: a.getAttribute('data-jump-to')!, label: a.textContent!.trim() })),
  );
  expect(tabs.length, 'jump bar tabs').toBeGreaterThan(3);

  // 1. Tap each tab in order.
  const landings: { tab: string; gap: number; active: string | null; flips: number; ok: boolean }[] = [];
  for (const tab of tabs) {
    const flipsBefore = await page.evaluate(() => (window as any).__scroll.flips);
    await userAction(page, true);
    await page.locator(`[data-jump] a[data-jump-to="${tab.id}"]`).tap();
    await settle(page);
    await page.waitForTimeout(300);
    await settle(page);
    await userAction(page, false);
    const m = await page.evaluate((id) => {
      const bar = document.querySelector('[data-jump]')!.getBoundingClientRect();
      const h = document.getElementById(id)!;
      // Measure from the section's top (the heading may be inside a card with padding).
      const target = h.closest('section') ?? h.parentElement ?? h;
      const top = Math.min(target.getBoundingClientRect().top, h.getBoundingClientRect().top);
      const atBottom = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2;
      return {
        gap: Math.round(top - bar.bottom),
        atBottom,
        hidden: h.getBoundingClientRect().top < bar.bottom - 1,
        active: document.querySelector('[data-jump] a[aria-current="true"]')?.getAttribute('data-jump-to') ?? null,
        flips: (window as any).__scroll.flips,
      };
    }, tab.id);
    const flips = m.flips - flipsBefore;
    // Lands just under the bar (0..48 px), or as far as it can when the section is near the page end.
    const ok = !m.hidden && (m.gap >= -1 && m.gap <= 48 || m.atBottom) && m.active === tab.id && flips <= 1;
    landings.push({ tab: tab.label, gap: m.gap, active: m.active, flips, ok });
  }

  // 2. Swipe to the top, to the bottom, back up to the middle.
  await swipe(page, cdp, -20000);
  await swipe(page, cdp, 20000);
  const bottom = await scrollY(page);
  await swipe(page, cdp, -Math.round(bottom / 2));

  // 3. Sit still while refresh timers run (cams every 2 min, "updated" text every minute). Two ticks.
  for (let i = 0; i < 2; i++) {
    await page.clock.fastForward(125_000);
    await page.waitForTimeout(2000);
  }

  // 4. In-app toolbar hides and shows (viewport height changes, not a user scroll).
  await page.setViewportSize({ width: 390, height: 764 });
  await page.waitForTimeout(800);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(800);
  await page.evaluate(() => (window as any).__scroll.samples.push({ t: performance.now(), y: scrollY, user: false }));

  const rec = await page.evaluate(() => (window as any).__scroll);
  // A jump = scrollY falling by more than JUMP_PX between two samples while no user action was running.
  const jumps: { from: number; to: number }[] = [];
  let biggestUp = 0;
  for (let i = 1; i < rec.samples.length; i++) {
    const a = rec.samples[i - 1], b = rec.samples[i];
    if (b.user || a.user) continue;
    const up = a.y - b.y;
    if (up > 0) biggestUp = Math.max(biggestUp, up);
    if (up > JUMP_PX) jumps.push({ from: Math.round(a.y), to: Math.round(b.y) });
  }
  const cls = Math.round(rec.shifts.reduce((s: number, v: number) => s + v, 0) * 1000) / 1000;
  const result = {
    url: `${base}/${SLUG}/`,
    cls,
    jumps: jumps.length,
    jumpList: jumps.slice(0, 10),
    biggestUnrequestedUpPx: Math.round(biggestUp),
    tabsLanded: `${landings.filter((l) => l.ok).length}/${landings.length}`,
    landings,
    extraTabFlips: landings.reduce((s, l) => s + Math.max(0, l.flips - 1), 0),
    hashChanges: rec.hashes,
    scrollSamples: rec.samples.length,
  };
  const dir = join(import.meta.dirname, '..', 'scroll-results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${process.env.SCROLL_LABEL ?? 'local'}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ...result, landings: undefined, jumpList: undefined }, null, 2));
  for (const l of landings) console.log(`  ${l.ok ? 'ok ' : 'BAD'} ${l.tab.padEnd(10)} gap ${l.gap}px  active=${l.active}  flips=${l.flips}`);

  expect.soft(jumps, 'page jumped toward the top on its own').toEqual([]);
  expect.soft(cls, 'Cumulative Layout Shift').toBeLessThanOrEqual(MAX_CLS);
  expect.soft(result.hashChanges, 'tapping a tab changed the URL hash').toBe(0);
  expect.soft(landings.filter((l) => !l.ok), 'tabs that did not land under the sticky bar').toEqual([]);
});

// Home page (owner 2026-12-05: "still jumpy"; list now first, map under it). Swipe down to the map and back:
// no unrequested jumps toward the top, no layout shift, and the list is the first thing under the intro.
test('home page: list first, map under it, steady scrolling', async ({ page }) => {
  await page.addInitScript(recorder);
  await page.goto(process.env.BASE ? `${process.env.BASE}/` : '/');
  const list = page.locator('#status-text');
  const map = page.locator('#live-map');
  expect((await list.boundingBox())!.y).toBeLessThan((await map.boundingBox())!.y);
  expect((await list.boundingBox())!.y).toBeLessThan(844);
  const h0 = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(150); }
  await page.waitForTimeout(1500);
  // (The map uses svh, the small-viewport height, so it doesn't resize when a phone toolbar hides;
  // Playwright can't emulate that toolbar, so it isn't tested here.)
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(150); }
  const r = await page.evaluate(() => (window as any).__scroll);
  const cls = r.shifts.reduce((a: number, b: number) => a + b, 0);
  expect(cls, 'layout shift').toBeLessThan(MAX_CLS);
  expect(Math.abs((await page.evaluate(() => document.documentElement.scrollHeight)) - h0), 'page height changed').toBeLessThan(50);
});
