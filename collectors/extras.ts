// Extra map layers (build step 7). Keyless public source, every 30 minutes:
//   WFIGS current wildfire perimeters (NIFC)     = 1 call  -> data/extras/fires.json
//   avalanche.org forecast zones (danger ratings) = 1 call  -> data/extras/avalanche.json
// Covers the radar/snow REGION (Utah + Idaho) in one request.
// Earthquakes (USGS) were built and then removed 2026-12-01 at the owner's request: not useful for
// Utah/Idaho skiers. Bring back from git history (commit b340f1c) if the site expands to California.
//
// Not collected here, on purpose:
//   wind       drawn from data we already have (UDOT weather stations + NWS forecast per location),
//              so no GFS GRIB download is needed. See SOURCES.md.
//   lightning  NOAA nowCOAST image loaded by the visitor's browser, like radar (one image).
//   traffic    TomTom flow tiles in the browser, only when TOMTOM_API_KEY is set at build.

import { getJson } from './lib/http.ts';
import { minutesSinceAttempt, saveFailure, saveGood } from './lib/store.ts';
import type { AvalancheZone, Fire } from './lib/types.ts';

/** Utah + Idaho, same box the radar and snowfall images use (site/src/scripts/live-map.ts). */
export const REGION = { west: -117.3, south: 36.8, east: -108.8, north: 49.1 };
const STALE_MIN = 120;
const EVERY_MIN = 25;

const FIRE_SOURCE = 'NIFC WFIGS Interagency Fire Perimeters (data-nifc.opendata.arcgis.com)';
const WFIGS_URL =
  'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query';

export interface CollectorResult { name: string; ok: number; failed: number; skipped?: boolean; errors: string[]; warnings: string[] }

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
const str = (v: unknown) => (v == null ? '' : String(v).trim());

async function fires(): Promise<Fire[]> {
  const q = new URLSearchParams({
    where: '1=1',
    geometry: `${REGION.west},${REGION.south},${REGION.east},${REGION.north}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'poly_IncidentName,attr_IncidentSize,attr_PercentContained,poly_DateCurrent,attr_POOState,attr_IrwinID',
    returnGeometry: 'true',
    outSR: '4326',
    maxAllowableOffset: '0.002', // ~200 m: plenty for a state-wide map, keeps the file small
    geometryPrecision: '4',
    f: 'json',
  });
  const raw = await getJson<any>(`${WFIGS_URL}?${q}`);
  if (raw?.error) throw new Error(`WFIGS: ${str(raw.error.message) || 'error'}`);
  if (!Array.isArray(raw?.features)) throw new Error('WFIGS: no features list in the response');
  return raw.features
    .filter((f: any) => Array.isArray(f.geometry?.rings) && f.geometry.rings.length)
    .map((f: any) => {
      const a = f.attributes ?? {};
      return {
        id: str(a.attr_IrwinID).replace(/[{}]/g, '') || str(a.poly_IncidentName),
        name: str(a.poly_IncidentName) || 'Unnamed fire',
        state: str(a.attr_POOState).replace(/^US-/, ''),
        acres: a.attr_IncidentSize == null ? null : Math.round(Number(a.attr_IncidentSize)),
        containedPct: a.attr_PercentContained == null ? null : Math.round(Number(a.attr_PercentContained)),
        updated: a.poly_DateCurrent ? new Date(Number(a.poly_DateCurrent)).toISOString() : null,
        rings: (f.geometry.rings as number[][][]).map((r) => r.map(([lon, lat]) => [lon, lat] as [number, number])),
      };
    })
    .sort((x: Fire, y: Fire) => (y.acres ?? 0) - (x.acres ?? 0));
}

// avalanche.org's public map feed: every US forecast zone with today's danger rating, ~320 KB.
// One call for the whole country (per-state variants return nothing); we keep only the centers that
// cover our area. Terms aren't published (see SOURCES.md): we show only the rating and the center's own
// one-line travel advice, credit the center and always link to its full forecast.
const AVY_SOURCE = 'avalanche.org forecast zones (Utah, Sawtooth, Payette, Idaho Panhandle, Bridger-Teton avalanche centers)';
const AVY_URL = 'https://api.avalanche.org/v2/public/products/map-layer';
const AVY_CENTERS = new Set(['UAC', 'SNFAC', 'PAC', 'IPAC', 'BTAC']);

/** Drop points closer than ~100 m to the previous one: plenty for a state-wide map, much smaller file. */
function thin(ring: number[][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [lon, lat] of ring) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - lon) < 0.001 && Math.abs(last[1] - lat) < 0.001) continue;
    out.push([round(lon, 4), round(lat, 4)]);
  }
  return out;
}

/** "2026-12-01T07:00:00" in a center's time zone -> a real ISO timestamp with its UTC offset. */
export function localToIso(local: string, timeZone: string): string | null {
  if (!local) return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(local)) return new Date(local).toISOString();
  const asUtc = Date.parse(`${local}Z`);
  if (!Number.isFinite(asUtc)) return null;
  const offset = (t: number) => {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(new Date(t)).find((x) => x.type === 'timeZoneName')?.value ?? 'GMT';
    const m = name.match(/GMT([+-])(\d\d):(\d\d)/);
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  };
  // Guess with the offset at that wall time, then correct once (handles DST changes).
  let t = asUtc - offset(asUtc) * 60000;
  t = asUtc - offset(t) * 60000;
  return new Date(t).toISOString();
}

async function avalanche(): Promise<AvalancheZone[]> {
  const raw = await getJson<any>(AVY_URL);
  if (!Array.isArray(raw?.features)) throw new Error('avalanche.org: no features list in the response');
  const zones = raw.features
    .filter((f: any) => AVY_CENTERS.has(str(f.properties?.center_id)))
    .map((f: any): AvalancheZone => {
      const p = f.properties;
      const g = f.geometry ?? {};
      const polys: number[][][][] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      const level = Number(p.danger_level);
      return {
        id: `${str(p.center_id)}-${str(f.id ?? p.name)}`,
        name: str(p.name),
        center: str(p.center),
        centerId: str(p.center_id),
        centerLink: str(p.center_link).replace(/^http:/, 'https:'),
        state: str(p.state),
        danger: str(p.danger) || 'no rating',
        level: Number.isFinite(level) ? level : -1,
        color: /^#[0-9a-f]{6}$/i.test(str(p.color)) ? str(p.color) : '#888888',
        travelAdvice: str(p.travel_advice),
        link: str(p.link).replace(/^http:/, 'https:'),
        start: localToIso(str(p.start_date), str(p.timezone) || 'America/Denver'),
        end: localToIso(str(p.end_date), str(p.timezone) || 'America/Denver'),
        offSeason: !!p.off_season,
        warning: !!p.warning?.product,
        polygons: polys.map((poly) => poly.map(thin).filter((r) => r.length >= 4)).filter((poly) => poly.length),
      };
    })
    .filter((z: AvalancheZone) => z.name && z.polygons.length);
  // Our centers are always listed (even off season), so none at all means the feed changed shape.
  if (!zones.length) throw new Error('avalanche.org: none of our avalanche centers were in the feed');
  return zones.sort((a: AvalancheZone, b: AvalancheZone) => a.centerId.localeCompare(b.centerId) || a.name.localeCompare(b.name));
}

const jobs: { rel: string; source: string; fetch: () => Promise<unknown[]> }[] = [
  { rel: 'extras/fires.json', source: FIRE_SOURCE, fetch: fires },
  { rel: 'extras/avalanche.json', source: AVY_SOURCE, fetch: avalanche },
];

export async function due(): Promise<boolean> {
  for (const j of jobs) if ((await minutesSinceAttempt(j.rel)) >= EVERY_MIN) return true;
  return false;
}

export async function run(opts: { force?: boolean } = {}): Promise<CollectorResult> {
  const result: CollectorResult = { name: 'extras', ok: 0, failed: 0, errors: [], warnings: [] };
  for (const j of jobs) {
    if (!opts.force && (await minutesSinceAttempt(j.rel)) < EVERY_MIN) continue;
    try {
      const rows = await j.fetch();
      // "No fires right now" is a real answer, so empty lists are saved.
      const changed = await saveGood(j.rel, j.source, rows, STALE_MIN, { allowEmpty: true });
      console.log(`  ${j.rel}: ${rows.length} ${changed ? '(changed)' : '(same)'}`);
      result.ok++;
    } catch (err) {
      await saveFailure(j.rel, j.source, err, STALE_MIN);
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  FAIL ${j.rel}: ${msg}`);
      result.failed++;
      result.errors.push(msg);
    }
  }
  return result;
}
