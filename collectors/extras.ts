// Extra map layers (build step 7). Keyless public source, every 30 minutes:
//   WFIGS current wildfire perimeters (NIFC)     = 1 call  -> data/extras/fires.json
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
import type { Fire } from './lib/types.ts';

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

const jobs: { rel: string; source: string; fetch: () => Promise<unknown[]> }[] = [
  { rel: 'extras/fires.json', source: FIRE_SOURCE, fetch: fires },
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
