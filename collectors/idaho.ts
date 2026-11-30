// Idaho 511 API collector (511.idaho.gov/developers/doc). Needs IDAHO_511_API_KEY.
//
// Same platform as UDOT's API, same limit: "Ten calls every 60 seconds". lib/http.ts spaces calls
// to this host 7 s apart. Every endpoint returns the whole state in one call:
//   every run (10 min): winter road conditions, events = 2 calls
//   hourly:             cameras                         = +1 call
//
// Output (data/idaho/): roads.json, road-geometry.json, events.json, cameras.json, in the same
// shapes as the UDOT files so the site can treat both states alike.
// Camera images are NOT shown on the site (no published image terms found, 2026-11-30): cameras are
// link cards to Idaho 511. See SOURCES.md.

import { getJson } from './lib/http.ts';
import { flushMeta, minutesSinceAttempt, redact, saveFailure, saveGood } from './lib/store.ts';
import type { RoadStatusLevel, UdotCamera, UdotEvent, UdotRoad } from './lib/types.ts';

const HOST = 'https://511.idaho.gov';
export const SOURCE = 'Idaho 511 (511.idaho.gov)';
const FAST_STALE_MIN = 30;
const SLOW_STALE_MIN = 150;
const SLOW_EVERY_MIN = 55;

export interface CollectorResult { name: string; ok: number; failed: number; skipped?: boolean; errors: string[]; warnings: string[] }

const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null);
const round = (n: number, d = 5) => Math.round(n * 10 ** d) / 10 ** d;
const str = (v: unknown) => (v == null ? '' : String(v).trim());
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);

async function idaho<T = any[]>(version: 'v2' | 'v3', name: string): Promise<T> {
  const key = process.env.IDAHO_511_API_KEY?.trim();
  if (!key) throw new Error('IDAHO_511_API_KEY is not set');
  const data = await getJson<T>(`${HOST}/api/${version}/get/${name}?key=${encodeURIComponent(key)}&format=json`);
  if (!Array.isArray(data)) throw new Error(`Idaho 511 ${name}: expected a list, got ${typeof data}`);
  return data;
}

/**
 * Our reading of an Idaho winter-road segment. "Overall Status" seen 2026-11-30: Dry, Wet,
 * Icy Patches, Slush, No Report. "Special Conditions" is a list (Animals on Roadway, Rock Fall, ...);
 * hazards like those are shown as notes and don't change the level. Chain/closure wording is a best
 * guess until we see it in a storm (listed in SOURCES.md).
 */
export function classifyIdahoRoad(overall: string, special: string[]): RoadStatusLevel {
  const o = overall.toLowerCase();
  const sp = special.join(' | ').toLowerCase();
  if (/clos/.test(o) || /clos/.test(sp)) return 'closed';
  if (/chain|traction|4x4|4wd|awd|snow tire/.test(sp) || /chain|traction/.test(o)) return 'traction';
  if (/snow|ice|icy|slush|slick|frost|packed|drift/.test(o)) return 'caution';
  if (/dry|wet|clear/.test(o)) return 'open';
  return 'unknown';
}

async function roads(result: CollectorResult) {
  const raw = (await idaho('v3', 'winterroads')).filter((r: any) => !/^test$/i.test(str(r.RoadwayName)) && !/^test$/i.test(str(r.LocationDescription)));
  const rows: (UdotRoad & { roadway: string; notes: string[] })[] = raw
    .map((r: any) => {
      const special = list(r['Special Conditions']);
      return {
        id: r.Id,
        name: str(r.LocationDescription),
        roadway: str(r.RoadwayName),
        roadCondition: str(r['Overall Status']) === 'No Report' ? '' : str(r['Overall Status']),
        weatherCondition: list(r['Weather Conditions']).join(', '),
        restriction: special.filter((x) => /chain|traction|clos|4x4|tire/i.test(x)).join(', '),
        notes: special.filter((x) => !/chain|traction|clos|4x4|tire/i.test(x)),
        level: classifyIdahoRoad(str(r['Overall Status']), special),
        lastUpdated: iso(r.LastUpdated),
      };
    })
    .sort((a, b) => a.id - b.id);
  const geometry = Object.fromEntries(
    raw
      .map((r: any) => [r.Id, Array.isArray(r.EncodedPolyline) ? r.EncodedPolyline : r.EncodedPolyline ? [r.EncodedPolyline] : []])
      .sort((a: any, b: any) => a[0] - b[0]),
  );
  await saveGood('idaho/roads.json', SOURCE, rows, FAST_STALE_MIN);
  await saveGood('idaho/road-geometry.json', SOURCE, geometry, SLOW_STALE_MIN * 24);
  result.ok += 2;
}

async function events(result: CollectorResult) {
  const raw = await idaho('v2', 'event');
  const type = (t: string): UdotEvent['type'] =>
    t === 'accidentsAndIncidents' ? 'incident' : t === 'roadwork' ? 'roadwork' : 'other';
  const rows: UdotEvent[] = raw
    .map((e: any) => {
      const lanes = str(e.LanesAffected);
      return {
        id: e.ID,
        roadway: str(e.RoadwayName),
        direction: str(e.DirectionOfTravel),
        type: type(str(e.EventType)),
        subType: str(e.EventSubType),
        category: str(e.EventType),
        // Idaho descriptions repeat the schedule after the summary; keep them whole but tidy.
        description: str(e.Description).replace(/\s+/g, ' '),
        location: '',
        county: '',
        lanesAffected: lanes,
        fullClosure: !!e.IsFullClosure || /all lanes closed|road closed/i.test(lanes) || str(e.EventType) === 'closures',
        severity: str(e.Severity),
        lat: round(e.Latitude),
        lon: round(e.Longitude),
        reported: iso(e.Reported),
        start: iso(e.StartDate),
        plannedEnd: iso(e.PlannedEndDate),
      };
    })
    .sort((a, b) => a.id - b.id);
  await saveGood('idaho/events.json', SOURCE, rows, FAST_STALE_MIN, { allowEmpty: true });
  result.ok++;
}

async function cameras(result: CollectorResult) {
  const raw = await idaho('v2', 'cameras');
  const rows: UdotCamera[] = raw
    // Idaho's feed also lists a few UDOT cams at the state line; those are in the UDOT data already.
    .filter((c: any) => str(c.Source) !== 'UDOT')
    .map((c: any) => ({
      id: c.Id,
      roadway: str(c.Roadway),
      direction: str(c.Direction),
      location: str(c.Location),
      lat: round(c.Latitude),
      lon: round(c.Longitude),
      views: (c.Views ?? []).map((v: any) => ({ id: v.Id, url: str(v.Url), status: str(v.Status) })),
    }))
    .sort((a, b) => a.id - b.id);
  await saveGood('idaho/cameras.json', SOURCE, rows, SLOW_STALE_MIN);
  result.ok++;
}

export async function run(opts: { force?: boolean } = {}): Promise<CollectorResult> {
  const result: CollectorResult = { name: 'idaho', ok: 0, failed: 0, errors: [], warnings: [] };
  if (!process.env.IDAHO_511_API_KEY?.trim()) {
    console.log('  skip  IDAHO_511_API_KEY not set');
    return { ...result, skipped: true };
  }
  const slowDue = opts.force || (await minutesSinceAttempt('idaho/cameras.json')) >= SLOW_EVERY_MIN;
  const jobs: [string, string, number, (r: CollectorResult) => Promise<unknown>][] = [
    ['roads', 'idaho/roads.json', FAST_STALE_MIN, roads],
    ['events', 'idaho/events.json', FAST_STALE_MIN, events],
    ...(slowDue ? ([['cameras', 'idaho/cameras.json', SLOW_STALE_MIN, cameras]] as [string, string, number, (r: CollectorResult) => Promise<unknown>][]) : []),
  ];
  for (const [name, rel, stale, job] of jobs) {
    try {
      await job(result);
      console.log(`  ok    idaho ${name}`);
    } catch (err) {
      const msg = redact(`idaho ${name}: ${err instanceof Error ? err.message : String(err)}`);
      await saveFailure(rel, SOURCE, err, stale);
      result.failed++;
      result.errors.push(msg);
      console.error(`  FAIL  ${msg}`);
    }
  }
  return result;
}

if (import.meta.main) {
  const r = await run({ force: process.argv.includes('--force') });
  await flushMeta();
  console.log(`idaho: ${r.ok} ok, ${r.failed} failed${r.skipped ? ' (skipped: no key)' : ''}`);
  process.exit(r.ok === 0 && !r.skipped ? 1 : 0);
}
