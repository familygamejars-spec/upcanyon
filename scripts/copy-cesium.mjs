// Copies CesiumJS's prebuilt files into site/public/cesium so the 3D map is served from our own
// site (no third-party CDN at runtime, works offline in tests). Runs before dev and build.
// The copy is gitignored; node_modules/cesium is the source of truth (version pinned in package.json).
import { cp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('cesium/package.json'));
const { version } = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8'));
const src = join(pkgDir, 'Build', 'Cesium');
const dest = join(root, 'site', 'public', 'cesium');
const stamp = join(dest, 'VERSION');

const current = await readFile(stamp, 'utf8').catch(() => '');
if (current.trim() === version) {
  console.log(`cesium ${version} already in site/public/cesium`);
} else {
  await rm(dest, { recursive: true, force: true });
  await cp(src, dest, { recursive: true });
  await writeFile(stamp, version + '\n');
  const { size } = await stat(join(dest, 'Cesium.js'));
  console.log(`copied cesium ${version} to site/public/cesium (Cesium.js ${(size / 1e6).toFixed(1)} MB)`);
}
