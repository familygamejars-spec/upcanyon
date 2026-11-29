// UDOT Traffic API collector (udottraffic.utah.gov/developers/doc). Needs UDOT_API_KEY.
//
// UDOT allows 10 calls per 60 seconds. lib/http.ts spaces calls to this host 7 s apart,
// and every endpoint returns the whole state in one call, so a full run is:
//   every run (10 min): road conditions, mountain passes, events, alerts, plows, signs  = 6 calls
//   hourly:             cameras, weather stations                                       = +2 calls
//
// Output (data/udot/): roads.json, road-geometry.json, passes.json, events.json, alerts.json,
// plows.json, plow-history.json (last 60 min), signs.json, cameras.json, stations.json.
// Unix times are converted to ISO strings. Fields we don't use are dropped to keep the repo small.

import { readFile } from 'node:fs/promises';
import { getJson } from './lib/http.ts';
import { dataPath, flushMeta, minutesSinceAttempt, readJson, redact, saveFailure, saveGood } from './lib/store.ts';
import type { DataFile } from './lib/store.ts';
import type {
  Location,
  PlowTrack,
  RoadStatusLevel,
  UdotAlert,
  UdotCamera,
  UdotEvent,
  UdotPass,
  UdotPlow,
  UdotRoad,
  UdotSign,
  UdotStation,
} from './lib/types.ts';

const HOST = 'https://www.udottraffic.utah.gov';
export const SOURCE = 'UDOT Traffic (udottraffic.utah.gov)';
const FAST_STALE_MIN = 30; // fetched every 10 min
const SLOW_STALE_MIN = 150; // fetched hourly
const SLOW_EVERY_MIN = 55;
const PLOW_HISTORY_MIN = 60;

export interface CollectorResult { name: string; ok: number; failed: number; skipped?: boolean; errors: string[]; warnings: string[] }

// ---------- helpers ----------

const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null);
const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
const round = (n: number, d = 5) => Math.round(n * 10 ** d) / 10 ** d;
const str = (v: unknown) => (v == null ? '' : String(v).trim());

async function udot<T = any[]>(version: 'v2' | 'v3', name: string): Promise<T> {
  const key = process.env.UDOT_API_KEY;
  if (!key) throw new Error('UDOT_API_KEY is not set');
  const data = await getJson<T>(`${HOST}/api/${version}/get/${name}?key=${encodeURIComponent(key)}&format=json`);
  if (!Array.isArray(data)) throw new Error(`UDOT ${name}: expected a list, got ${typeof data}`);
  return data;
}

// ---------- classification ----------

/**
 * Our reading of a road segment's status. UDOT's `Restriction` field said "none" on every
 * segment when this was written (Nov 2026), so the non-"none" wording below is a best guess
 * and is listed in SOURCES.md for the owner to verify during the first storms.
 */
export function classifyRoad(restriction: string, roadCondition: string): RoadStatusLevel {
  const r = restriction.toLowerCase().trim();
  const c = roadCondition.toLowerCase().trim();
  if (/clos/.test(r) || /clos/.test(c)) return 'closed';
  if (r && r !== 'none') {
    if (/traction|chain|4x4|4wd|awd|all.?wheel|four.?wheel|snow tire|tire/.test(r)) return 'traction';
    return 'caution';
  }
  if (/snow|ice|icy|slush|slick|frost/.test(c)) return 'caution';
  if (/dry|wet|clear/.test(c)) return 'open';
  return 'unknown';
}

/** Overhead signs that only show travel times, speed limits or nothing change constantly and say nothing about conditions. */
export function isNoiseSign(messages: string[]): boolean {
  const lines = messages.map((m) => m.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (lines.length === 0) return true;
  return lines.every(
    (m) =>
      /^no[_ ]message$/i.test(m) ||
      /^\d{2}$/.test(m) || // variable speed limit
      /^(time to|travel time)\b.*\d+\s*min/i.test(m) ||
      /^[^.!]*?\d+\s*min(ute)?s?(\s+[^.!]*?\d+\s*min(ute)?s?)*$/i.test(m),
  );
}

// ---------- datasets ----------

async function roads(result: CollectorResult): Promise<Set<string>> {
  const raw = await udot('v3', 'roadconditions');
  const list: UdotRoad[] = raw
    .map((r: any) => ({
      id: r.Id,
      name: str(r.RoadwayName),
      roadCondition: str(r.RoadCondition),
      weatherCondition: str(r.WeatherCondition),
      restriction: str(r.Restriction),
      level: classifyRoad(str(r.Restriction), str(r.RoadCondition)),
      lastUpdated: iso(r.LastUpdated),
    }))
    .sort((a, b) => a.id - b.id);
  const geometry = Object.fromEntries(
    raw
      .map((r: any) => [r.Id, Array.isArray(r.EncodedPolyline) ? r.EncodedPolyline : r.EncodedPolyline ? [r.EncodedPolyline] : []])
      .sort((a: any, b: any) => a[0] - b[0]),
  );
  await saveGood('udot/roads.json', SOURCE, list, FAST_STALE_MIN);
  await saveGood('udot/road-geometry.json', SOURCE, geometry, SLOW_STALE_MIN * 24);
  result.ok += 2;
  return new Set(list.map((r) => r.name));
}

async function passes(result: CollectorResult): Promise<Set<string>> {
  const raw = await udot('v2', 'mountainpasses');
  const list: UdotPass[] = raw
    .map((p: any) => ({
      id: p.Id,
      name: str(p.Name),
      roadway: str(p.Roadway),
      lat: round(p.Latitude),
      lon: round(p.Longitude),
      maxElevationFt: num(p.MaxElevation),
      stationName: str(p.StationName),
      airTempF: num(p.AirTemperature),
      surfaceTempF: num(p.SurfaceTemp),
      surfaceStatus: str(p.SurfaceStatus),
      windDirection: str(p.WindDirection),
      windMph: num(p.WindSpeed),
      gustMph: num(p.WindGust),
      visibilityMi: num(p.Visibility),
      forecasts: str(p.Forecasts),
      cameraIds: str(p.CameraId)
        .split(',')
        .map((c) => parseInt(c.split('--')[0], 10))
        .filter(Number.isFinite),
    }))
    .sort((a, b) => a.id - b.id);
  await saveGood('udot/passes.json', SOURCE, list, FAST_STALE_MIN);
  result.ok++;
  return new Set(list.map((p) => p.name));
}

async function events(result: CollectorResult) {
  const raw = await udot('v2', 'event');
  const type = (t: string): UdotEvent['type'] =>
    t === 'accidentsAndIncidents' ? 'incident' : t === 'roadwork' ? 'roadwork' : 'other';
  const list: UdotEvent[] = raw
    .map((e: any) => ({
      id: e.ID,
      roadway: str(e.RoadwayName),
      direction: str(e.DirectionOfTravel),
      type: type(str(e.EventType)),
      subType: str(e.EventSubType),
      category: str(e.EventCategory),
      description: str(e.Description),
      location: str(e.Location),
      county: str(e.County),
      lanesAffected: str(e.LanesAffected),
      fullClosure: !!e.IsFullClosure,
      severity: str(e.Severity),
      lat: round(e.Latitude),
      lon: round(e.Longitude),
      reported: iso(e.Reported),
      // UDOT's LastUpdated ticks every minute even when nothing changed, so it isn't stored.
      start: iso(e.StartDate),
      plannedEnd: iso(e.PlannedEndDate),
    }))
    .sort((a, b) => a.id - b.id);
  await saveGood('udot/events.json', SOURCE, list, FAST_STALE_MIN, { allowEmpty: true });
  result.ok++;
}

async function alerts(result: CollectorResult) {
  const raw = await udot('v2', 'alerts');
  const list: UdotAlert[] = raw
    .map((a: any) => ({
      id: a.Id,
      message: str(a.Message),
      notes: a.Notes ? str(a.Notes) : null,
      start: iso(a.StartTime),
      end: iso(a.EndTime),
      lastUpdated: iso(a.LastUpdated),
      regions: Array.isArray(a.Regions) ? a.Regions.map(str) : [],
      highImportance: !!a.HighImportance,
    }))
    .sort((a, b) => a.id - b.id);
  await saveGood('udot/alerts.json', SOURCE, list, FAST_STALE_MIN, { allowEmpty: true });
  result.ok++;
}

async function plows(result: CollectorResult) {
  const raw = await udot('v2', 'servicevehicles');
  const list: UdotPlow[] = raw
    .filter((p: any) => Number.isFinite(p.Latitude) && Number.isFinite(p.Longitude))
    .map((p: any) => ({
      id: p.Id,
      name: str(p.Name),
      bearing: str(p.Bearing),
      lat: round(p.Latitude),
      lon: round(p.Longitude),
      lastUpdated: iso(p.LastUpdated),
    }))
    .sort((a, b) => a.id - b.id);
  // No plows out is a real answer (no storm), so empty is allowed.
  await saveGood('udot/plows.json', SOURCE, list, FAST_STALE_MIN, { allowEmpty: true });

  // Keep the last 60 minutes of positions per plow for the map's fading trail.
  const prev = (await readJson<DataFile<PlowTrack[]>>('udot/plow-history.json'))?.data ?? [];
  const cutoff = Date.now() - PLOW_HISTORY_MIN * 60_000;
  const tracks = new Map<number, PlowTrack>(prev.map((t) => [t.id, { id: t.id, points: [...t.points] }]));
  for (const p of list) {
    if (!p.lastUpdated) continue;
    const t = tracks.get(p.id) ?? { id: p.id, points: [] };
    const last = t.points.at(-1);
    if (!last || last[2] !== p.lastUpdated) t.points.push([p.lat, p.lon, p.lastUpdated]);
    tracks.set(p.id, t);
  }
  const history = [...tracks.values()]
    .map((t) => ({ id: t.id, points: t.points.filter((pt) => Date.parse(pt[2]) >= cutoff) }))
    .filter((t) => t.points.length > 0)
    .sort((a, b) => a.id - b.id);
  await saveGood('udot/plow-history.json', SOURCE, history, FAST_STALE_MIN, { allowEmpty: true });
  result.ok += 2;
}

async function signs(result: CollectorResult) {
  const raw = await udot('v2', 'messagesigns');
  const list: UdotSign[] = raw
    .map((s: any) => ({
      id: str(s.Id),
      name: str(s.Name),
      roadway: str(s.Roadway),
      direction: str(s.DirectionOfTravel),
      lat: round(s.Latitude),
      lon: round(s.Longitude),
      messages: (Array.isArray(s.Messages) ? s.Messages : []).map((m: unknown) => str(m)),
      // UDOT's LastUpdated changes on every refresh even when the text doesn't, so it isn't stored.
    }))
    .filter((s) => !isNoiseSign(s.messages))
    .sort((a, b) => a.id.localeCompare(b.id));
  await saveGood('udot/signs.json', SOURCE, list, FAST_STALE_MIN, { allowEmpty: true });
  result.ok++;
}

async function cameras(result: CollectorResult) {
  const raw = await udot('v2', 'cameras');
  const list: UdotCamera[] = raw
    .map((c: any) => ({
      id: c.Id,
      roadway: str(c.Roadway),
      direction: str(c.Direction),
      location: str(c.Location),
      lat: round(c.Latitude),
      lon: round(c.Longitude),
      views: (Array.isArray(c.Views) ? c.Views : []).map((v: any) => ({ id: v.Id, url: str(v.Url), status: str(v.Status) })),
    }))
    .sort((a, b) => a.id - b.id);
  await saveGood('udot/cameras.json', SOURCE, list, SLOW_STALE_MIN);
  result.ok++;
}

async function stations(result: CollectorResult) {
  const raw = await udot('v2', 'weatherstations');
  const list: UdotStation[] = raw
    .map((s: any) => ({
      id: s.Id,
      name: str(s.StationName),
      lat: round(s.Latitude),
      lon: round(s.Longitude),
      airTempF: num(s.AirTemperature),
      surfaceTempF: num(s.SurfaceTemp),
      surfaceStatus: s.SurfaceStatus ? str(s.SurfaceStatus) : null,
      humidity: num(s.RelativeHumidity),
      windMph: num(s.WindSpeedAvg),
      gustMph: num(s.WindSpeedGust),
      windDirection: s.WindDirection ? str(s.WindDirection) : null,
      lastUpdated: iso(s.LastUpdated),
    }))
    .sort((a, b) => a.id - b.id);
  await saveGood('udot/stations.json', SOURCE, list, SLOW_STALE_MIN);
  result.ok++;
}

// ---------- run ----------

async function loadLocations(): Promise<Location[]> {
  return JSON.parse(await readFile(dataPath('locations.json'), 'utf8')).locations;
}

export async function run(opts: { force?: boolean } = {}): Promise<CollectorResult> {
  const result: CollectorResult = { name: 'udot', ok: 0, failed: 0, errors: [], warnings: [] };
  if (!process.env.UDOT_API_KEY) {
    console.log('  skip  UDOT_API_KEY not set');
    return { ...result, skipped: true };
  }

  const slowDue = opts.force || (await minutesSinceAttempt('udot/cameras.json')) >= SLOW_EVERY_MIN;
  const jobs: [string, string, number, (r: CollectorResult) => Promise<unknown>][] = [
    ['roads', 'udot/roads.json', FAST_STALE_MIN, roads],
    ['passes', 'udot/passes.json', FAST_STALE_MIN, passes],
    ['events', 'udot/events.json', FAST_STALE_MIN, events],
    ['alerts', 'udot/alerts.json', FAST_STALE_MIN, alerts],
    ['plows', 'udot/plows.json', FAST_STALE_MIN, plows],
    ['signs', 'udot/signs.json', FAST_STALE_MIN, signs],
    ...(slowDue
      ? ([
          ['cameras', 'udot/cameras.json', SLOW_STALE_MIN, cameras],
          ['stations', 'udot/stations.json', SLOW_STALE_MIN, stations],
        ] as [string, string, number, (r: CollectorResult) => Promise<unknown>][])
      : []),
  ];

  let roadNames = new Set<string>();
  let passNames = new Set<string>();
  for (const [name, rel, stale, job] of jobs) {
    try {
      const out = await job(result);
      if (name === 'roads') roadNames = out as Set<string>;
      if (name === 'passes') passNames = out as Set<string>;
      console.log(`  ok    ${name}`);
    } catch (err) {
      const msg = redact(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      await saveFailure(rel, SOURCE, err, stale);
      result.failed++;
      result.errors.push(msg);
      console.error(`  FAIL  ${msg}`);
    }
  }

  // Warn when locations.json names a road or pass UDOT doesn't have (renamed upstream?).
  for (const loc of await loadLocations()) {
    for (const r of loc.udot?.roads ?? []) {
      if (roadNames.size && !roadNames.has(r)) result.warnings.push(`${loc.slug}: UDOT has no road segment named "${r}"`);
    }
    for (const p of loc.udot?.passes ?? []) {
      if (passNames.size && !passNames.has(p)) result.warnings.push(`${loc.slug}: UDOT has no mountain pass named "${p}"`);
    }
  }
  for (const w of result.warnings) console.warn(`  WARN  ${w}`);
  return result;
}

if (import.meta.main) {
  const r = await run({ force: true });
  await flushMeta();
  console.log(`udot: ${r.ok} ok, ${r.failed} failed${r.skipped ? ' (skipped: no key)' : ''}`);
  process.exit(r.ok === 0 && !r.skipped ? 1 : 0);
}
