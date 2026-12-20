// Takes a picture of the live 3D map for social posts.
//   node scripts/social-snap.ts [outDir]
// Writes <outDir>/map.png and <outDir>/map.json ({ takenAt, url, ok, bytes }).
// The social workflow uploads outDir to the "upcanyon-social" Pages project, so the
// picture is at https://upcanyon-social.pages.dev/map.png and its time at /map.json.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2] ?? 'social-out';
// SNAP_URL: where to take the picture. CI uses a local build (Cloudflare's bot check blocks
// GitHub runners from goupcanyon.com); locally it defaults to the live site.
const site = (process.env.SNAP_URL || 'https://goupcanyon.com').replace(/\/$/, '');
const settleMs = Number(process.env.SNAP_SETTLE_MS || 3_000);

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  // Same software WebGL the map tests use, so CI runners without a GPU can draw the globe.
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
let ok = false;
// 16:9 suits X, Facebook and Bluesky link previews.
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
try {
  await page.goto(site + '/', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const map = page.locator('#live-map');
  await map.waitFor({ state: 'attached', timeout: 60_000 });
  await map.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.waitForFunction(() => {
    const r = document.querySelector('#live-map')?.getAttribute('data-ready');
    return r === 'true' || r === 'error';
  }, null, { timeout: 90_000 });
  if ((await map.getAttribute('data-ready')) !== 'true') throw new Error('map reported data-ready=error');
  // Full screen fills the 16:9 window. Then hide the buttons (presets, layer chips, Go to)
  // so the picture shows only the map, pins, legend and radar time, and add a small label.
  await map.locator('button[data-cam="expand"]').click();
  await page.waitForFunction(() => document.querySelector('#live-map')?.getAttribute('data-expanded') === 'true');
  const stamp = new Date().toLocaleString('en-US', {
    timeZone: 'America/Denver', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  await page.evaluate((stamp) => {
    const css = document.createElement('style');
    css.textContent = '#live-map button, #live-map select, #live-map [role="dialog"] { visibility: hidden !important; }'
      // The pill-shaped bars that hold those buttons would stay as empty white shapes.
      + ' #live-map *:has(> button, > select):not(:has(canvas)) { visibility: hidden !important; }';
    document.head.append(css);
    const tag = document.createElement('div');
    tag.textContent = `goupcanyon.com · ${stamp} MT`;
    tag.style.cssText = 'position:fixed;right:16px;top:16px;z-index:2147483647;padding:8px 14px;border-radius:999px;'
      + 'background:rgba(15,23,42,.85);color:#fff;font:600 20px system-ui,sans-serif;';
    document.body.append(tag);
  }, stamp);
  // data-ready fires once the viewer exists; terrain, imagery and radar keep streaming in after.
  // Wait until the map reports every tile loaded and it stays that way for 5 s (software
  // WebGL on CI is slow). If it never settles, fail: a blurry picture is worse than yesterday's.
  const deadline = Date.now() + Number(process.env.SNAP_TILES_MS || 240_000);
  let steadySince = 0;
  while (true) {
    const done = (await map.getAttribute('data-tiles')) === 'true';
    steadySince = done ? steadySince || Date.now() : 0;
    if (steadySince && Date.now() - steadySince >= 5_000) break;
    if (Date.now() > deadline) throw new Error('map tiles never finished loading');
    await page.waitForTimeout(1_000);
  }
  await page.waitForTimeout(settleMs);
  // Software WebGL on CI runners is slow to hand over a frame; give it time.
  await page.screenshot({ path: join(outDir, 'map.png'), timeout: 120_000 });
  ok = true;
} catch (err) {
  // Show what the page was instead (e.g. a bot check), and keep a picture of it for the run's artifact.
  console.error('Page title:', await page.title().catch(() => '?'));
  console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 500));
  await page.screenshot({ path: join(outDir, 'failed.png') }).catch(() => {});
  throw err;
} finally {
  await browser.close();
}

const bytes = ok ? statSync(join(outDir, 'map.png')).size : 0;
// A blank or black canvas compresses to almost nothing; a real map is hundreds of KB.
if (bytes < 60_000) {
  console.error(`map.png is only ${bytes} bytes, the map probably did not draw. Not publishing.`);
  process.exit(1);
}
writeFileSync(join(outDir, 'map.json'), JSON.stringify({ takenAt: new Date().toISOString(), url: site + '/', ok, bytes }, null, 2) + '\n');
// Tell caches (and Buffer) to always fetch the latest picture.
writeFileSync(join(outDir, '_headers'), '/*\n  Cache-Control: no-cache\n  Access-Control-Allow-Origin: *\n');
console.log(`Saved ${join(outDir, 'map.png')} (${bytes} bytes) from ${site}/`);
