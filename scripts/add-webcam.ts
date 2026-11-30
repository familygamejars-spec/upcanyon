// Add a camera to data/webcams.json (resort cams, trail cams, or your own cameras).
//
//   node scripts/add-webcam.ts --location little-cottonwood-canyon --name "Alta Collins base" \
//     --shows "base area, lift line" --kind page --url https://www.alta.com/weather \
//     --source-name "Alta Ski Area" --source-url https://www.alta.com/ --permission pending \
//     --note "Asked marketing@... on 2026-11-30"
//
// --kind:        page (a web page of cams), image (a still image URL), youtube (video/live URL or ID)
// --permission:  allowed (we may show the image/video), link-only (link card only), pending (asked, no answer)
// Optional: --id (default: made from the name), --lat --lon, --dry-run (print, don't save).
// Images and videos are only shown on the site when permission is "allowed" (hard rule 8).
//
// WEBCAMS_FILE / LOCATIONS_FILE env vars override the file paths (used by the tests).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEBCAMS = process.env.WEBCAMS_FILE ?? `${root}data/webcams.json`;
const LOCATIONS = process.env.LOCATIONS_FILE ?? `${root}data/locations.json`;

const KINDS = ['page', 'image', 'youtube'] as const;
const PERMISSIONS = ['allowed', 'link-only', 'pending'] as const;

function fail(msg: string): never {
  console.error(`add-webcam: ${msg}`);
  process.exit(1);
}

const { values: a } = parseArgs({
  options: {
    id: { type: 'string' },
    location: { type: 'string' },
    name: { type: 'string' },
    shows: { type: 'string' },
    kind: { type: 'string' },
    url: { type: 'string' },
    'source-name': { type: 'string' },
    'source-url': { type: 'string' },
    permission: { type: 'string' },
    note: { type: 'string', default: '' },
    lat: { type: 'string' },
    lon: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
  strict: true,
});

for (const k of ['location', 'name', 'shows', 'kind', 'url', 'source-name', 'source-url', 'permission'] as const) {
  if (!a[k]?.trim()) fail(`--${k} is required`);
}
if (!KINDS.includes(a.kind as (typeof KINDS)[number])) fail(`--kind must be one of ${KINDS.join(', ')}`);
if (!PERMISSIONS.includes(a.permission as (typeof PERMISSIONS)[number])) fail(`--permission must be one of ${PERMISSIONS.join(', ')}`);

const httpsUrl = (s: string, flag: string) => {
  let u: URL;
  try { u = new URL(s); } catch { fail(`${flag} is not a valid URL: ${s}`); }
  if (u.protocol !== 'https:') fail(`${flag} must start with https://`);
};
// A bare 11-character YouTube ID is fine for --kind youtube.
if (!(a.kind === 'youtube' && /^[\w-]{11}$/.test(a.url!))) httpsUrl(a.url!, '--url');
httpsUrl(a['source-url']!, '--source-url');

const locations: { slug: string }[] = JSON.parse(readFileSync(LOCATIONS, 'utf8')).locations;
if (!locations.some((l) => l.slug === a.location)) {
  fail(`unknown --location "${a.location}". Use one of: ${locations.map((l) => l.slug).join(', ')}`);
}

let lat: number | undefined, lon: number | undefined;
if (a.lat != null || a.lon != null) {
  lat = Number(a.lat); lon = Number(a.lon);
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) fail('--lat and --lon must both be valid numbers');
}

const file = JSON.parse(readFileSync(WEBCAMS, 'utf8'));
const id = a.id?.trim() || `${a.location}-${a.name!.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
if (file.webcams.some((w: { id: string }) => w.id === id)) fail(`a webcam with id "${id}" already exists (pass --id to pick another)`);

const cam = {
  id,
  location: a.location,
  name: a.name!.trim(),
  shows: a.shows!.trim(),
  kind: a.kind,
  url: a.url!.trim(),
  sourceName: a['source-name']!.trim(),
  sourceUrl: a['source-url']!.trim(),
  permission: a.permission,
  permissionNote: a.note!.trim(),
  ...(lat != null ? { lat, lon } : {}),
  addedOn: new Date().toISOString().slice(0, 10),
};

if (a['dry-run']) {
  console.log(JSON.stringify(cam, null, 2));
  process.exit(0);
}
file.webcams.push(cam);
writeFileSync(WEBCAMS, `${JSON.stringify(file, null, 2)}\n`);
console.log(`add-webcam: added "${cam.name}" (${id}) to ${WEBCAMS}`);
if (cam.permission !== 'allowed') console.log('It will show as a link card until permission is "allowed".');
