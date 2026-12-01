// NWS weather collector (api.weather.gov, no key; User-Agent required).
// For each location: 7-day forecast, hourly forecast, nearest observation, active alerts.
// Output: data/weather/<slug>.json (last-good envelope, see lib/store.ts).
//        data/nws/alerts-ut.json: every active Utah and Idaho alert with its outline, for the map
//        (file name kept from when it was Utah only).
//        data/nws/zones.json: cached, simplified NWS zone outlines (zones almost never change).
//
// Calls per location: forecast + hourly + gridpoint (snow) + alerts + stations + 1-3 observations.
// Plus 1 statewide alerts call, and 1 call per zone outline we haven't cached yet.
// /points lookups are cached in data/nws/points.json because they almost never change.

import { readFile } from 'node:fs/promises';
import { getJson } from './lib/http.ts';
import { dataPath, flushMeta, readJson, redact, saveFailure, saveGood, writeJson } from './lib/store.ts';
import type { Alert, ForecastPeriod, Location, MapAlert, Observation, SnowTotals, WeatherData } from './lib/types.ts';

const API = 'https://api.weather.gov';
const SOURCE = 'National Weather Service (api.weather.gov)';
const STALE_AFTER_MINUTES = 90; // collected every 30 min, so 3 missed runs = stale
const MAX_OBS_AGE_MS = 3 * 60 * 60 * 1000;
// A station only counts as "conditions here" if it is this close. Otherwise the page leads with the
// NWS hourly forecast for the exact point (labelled as a forecast) and shows the station as a footnote.
const REPRESENTATIVE_KM = 10;
const REPRESENTATIVE_ELEV_M = 400;
const GEO = { Accept: 'application/geo+json' };

interface PointInfo {
  lat: number;
  lon: number;
  gridId: string;
  gridX: number;
  gridY: number;
  forecast: string;
  forecastHourly: string;
  observationStations: string;
}

const cToF = (c: number | null | undefined) => (c == null ? null : Math.round((c * 9) / 5 + 32));
const kmhToMph = (k: number | null | undefined) => (k == null ? null : Math.round(k / 1.609344));

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

async function loadLocations(): Promise<Location[]> {
  const raw = JSON.parse(await readFile(dataPath('locations.json'), 'utf8'));
  return raw.locations as Location[];
}

async function getPoint(loc: Location, cache: Record<string, PointInfo>): Promise<PointInfo> {
  const hit = cache[loc.slug];
  if (hit && hit.lat === loc.lat && hit.lon === loc.lon) return hit;
  const p = (await getJson(`${API}/points/${loc.lat},${loc.lon}`, { headers: GEO })).properties;
  const info: PointInfo = {
    lat: loc.lat,
    lon: loc.lon,
    gridId: p.gridId,
    gridX: p.gridX,
    gridY: p.gridY,
    forecast: p.forecast,
    forecastHourly: p.forecastHourly,
    observationStations: p.observationStations,
  };
  cache[loc.slug] = info;
  return info;
}

function toPeriod(p: any): ForecastPeriod {
  return {
    name: p.name ?? '',
    startTime: p.startTime,
    isDaytime: !!p.isDaytime,
    temperature: p.temperature ?? null,
    temperatureUnit: p.temperatureUnit ?? 'F',
    precipChance: p.probabilityOfPrecipitation?.value ?? null,
    windSpeed: p.windSpeed ?? '',
    windDirection: p.windDirection ?? '',
    shortForecast: p.shortForecast ?? '',
    detailedForecast: p.detailedForecast ?? '',
    icon: p.icon ?? '',
  };
}

async function nearestObservation(loc: Location, stationsUrl: string, pointElevM: number | null): Promise<Observation | null> {
  const stations = (await getJson(stationsUrl, { headers: GEO })).features ?? [];
  const ranked = stations
    .map((f: any) => ({
      id: f.properties.stationIdentifier as string,
      name: f.properties.name as string,
      elevationM: f.properties.elevation?.value ?? null,
      km: distanceKm(loc.lat, loc.lon, f.geometry.coordinates[1], f.geometry.coordinates[0]),
    }))
    .sort((a: any, b: any) => a.km - b.km)
    .slice(0, 3);

  for (const s of ranked) {
    try {
      const o = (await getJson(`${API}/stations/${s.id}/observations/latest`, { headers: GEO, retries: 1 }))
        .properties;
      const temp = o.temperature?.value;
      if (temp == null || Date.now() - Date.parse(o.timestamp) > MAX_OBS_AGE_MS) continue;
      return {
        stationId: s.id,
        stationName: s.name,
        distanceKm: Math.round(s.km * 10) / 10,
        elevationM: s.elevationM,
        timestamp: o.timestamp,
        textDescription: o.textDescription ?? '',
        temperatureF: cToF(temp),
        windMph: kmhToMph(o.windSpeed?.value),
        windGustMph: kmhToMph(o.windGust?.value),
        windDirection: o.windDirection?.value ?? null,
        humidity: o.relativeHumidity?.value == null ? null : Math.round(o.relativeHumidity.value),
        representative:
          s.km <= REPRESENTATIVE_KM &&
          pointElevM != null &&
          s.elevationM != null &&
          Math.abs(pointElevM - s.elevationM) <= REPRESENTATIVE_ELEV_M,
      };
    } catch {
      // try the next station
    }
  }
  return null;
}

async function activeAlerts(loc: Location): Promise<Alert[]> {
  const features = (await getJson(`${API}/alerts/active?point=${loc.lat},${loc.lon}`, { headers: GEO })).features ?? [];
  return features.map((f: any) => {
    const p = f.properties;
    return {
      id: p.id,
      event: p.event,
      severity: p.severity,
      headline: p.headline ?? p.event,
      description: p.description ?? '',
      instruction: p.instruction ?? null,
      onset: p.onset ?? p.effective ?? null,
      ends: p.ends ?? p.expires ?? null,
      url: p['@id'] ?? f.id,
    };
  });
}

// ---------- snowfall (NWS gridded forecast) ----------

/** ISO 8601 duration like PT6H or P1DT12H, in ms. */
function durationMs(d: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d);
  if (!m) return 0;
  return ((+(m[1] ?? 0) * 24 + +(m[2] ?? 0)) * 60 + +(m[3] ?? 0)) * 60000;
}

/** Sum snowfall (mm) over [now, now + hours], prorating intervals that straddle the edges. Returns inches. */
export function snowInWindow(values: { validTime: string; value: number | null }[], now: number, hours: number): number {
  const end = now + hours * 3600000;
  let mm = 0;
  for (const v of values) {
    if (!v.value) continue;
    const [startIso, dur] = v.validTime.split('/');
    const a = Date.parse(startIso);
    const b = a + durationMs(dur ?? '');
    if (!(b > a)) continue;
    const overlap = Math.min(b, end) - Math.max(a, now);
    if (overlap > 0) mm += v.value * (overlap / (b - a));
  }
  return Math.round((mm / 25.4) * 10) / 10;
}

async function snowTotals(pt: PointInfo): Promise<SnowTotals> {
  const g = (await getJson(`${API}/gridpoints/${pt.gridId}/${pt.gridX},${pt.gridY}`, { headers: GEO, retries: 1 })).properties;
  const s = g.snowfallAmount;
  if (!s || !Array.isArray(s.values)) throw new Error('No snowfallAmount in grid');
  if (s.uom && s.uom !== 'wmoUnit:mm') throw new Error(`Unexpected snowfall unit ${s.uom}`);
  const now = Date.now();
  return {
    next24In: snowInWindow(s.values, now, 24),
    next48In: snowInWindow(s.values, now, 48),
    next72In: snowInWindow(s.values, now, 72),
    gridUpdated: g.updateTime ?? null,
  };
}

async function collectOne(loc: Location, pointCache: Record<string, PointInfo>): Promise<WeatherData> {
  const pt = await getPoint(loc, pointCache);
  const forecast = (await getJson(`${pt.forecast}?units=us`, { headers: GEO })).properties;
  const hourly = (await getJson(`${pt.forecastHourly}?units=us`, { headers: GEO })).properties;
  // Alerts must succeed: silently showing "no alerts" when there are some is worse than stale data.
  const alerts = await activeAlerts(loc);
  // The observation is a nice-to-have; a failure here doesn't fail the location.
  const observation = await nearestObservation(loc, pt.observationStations, forecast.elevation?.value ?? null).catch(() => null);
  // Snow totals are also optional: the pin just shows no snow number if this fails.
  const snow = await snowTotals(pt).catch((err) => {
    console.warn(`  warn  ${loc.slug}: snow totals unavailable (${redact(String(err?.message ?? err))})`);
    return null;
  });

  const periods = (forecast.periods ?? []).map(toPeriod);
  const hours = (hourly.periods ?? []).map(toPeriod);
  if (periods.length === 0) throw new Error('NWS returned no forecast periods');

  return {
    slug: loc.slug,
    lat: loc.lat,
    lon: loc.lon,
    gridId: pt.gridId,
    gridX: pt.gridX,
    gridY: pt.gridY,
    elevationM: forecast.elevation?.value ?? null,
    forecastUpdated: forecast.updateTime ?? forecast.generatedAt ?? null,
    nowForecast: hours[0] ?? null,
    hourly: hours.slice(0, 12),
    periods: periods.slice(0, 14),
    observation,
    alerts,
    forecastPageUrl: `https://forecast.weather.gov/MapClick.php?lat=${loc.lat}&lon=${loc.lon}`,
    snow,
  };
}

// ---------- statewide alerts with outlines (map layer) ----------

type Ring = [number, number][];

/** Douglas-Peucker in degrees; outlines only need to look right at map scale. */
export function simplify(ring: Ring, eps = 0.003): Ring {
  if (ring.length <= 4) return ring;
  // A closed ring starts and ends on the same point, which has no line between them to measure
  // against. Split it at the point farthest from the start and simplify each half.
  const [fx, fy] = ring[0], [lx, ly] = ring[ring.length - 1];
  if (fx === lx && fy === ly) {
    let far = 1;
    for (let k = 1; k < ring.length - 1; k++)
      if (Math.hypot(ring[k][0] - fx, ring[k][1] - fy) > Math.hypot(ring[far][0] - fx, ring[far][1] - fy)) far = k;
    return [...simplifyLine(ring.slice(0, far + 1), eps).slice(0, -1), ...simplifyLine(ring.slice(far), eps)];
  }
  return simplifyLine(ring, eps);
}

function simplifyLine(ring: Ring, eps: number): Ring {
  if (ring.length <= 2) return ring.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack: [number, number][] = [[0, ring.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1e-12;
    let best = -1, idx = -1;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs(dy * ring[k][0] - dx * ring[k][1] + x2 * y1 - y2 * x1) / len;
      if (d > best) { best = d; idx = k; }
    }
    if (best > eps) { keep[idx] = 1; stack.push([i, idx], [idx, j]); }
  }
  return ring.filter((_, k) => keep[k]).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
}

/** Outer rings, simplified. Rings that shrink below a triangle (tiny islands) are dropped. */
function outerRings(geometry: any): Ring[] {
  if (!geometry) return [];
  const rings: Ring[] =
    geometry.type === 'Polygon' ? [geometry.coordinates[0]]
    : geometry.type === 'MultiPolygon' ? geometry.coordinates.map((p: any) => p[0])
    : [];
  return rings.map((r) => simplify(r)).filter((r) => r.length >= 4);
}

async function statewideAlerts(): Promise<{ alerts: MapAlert[]; zonesFetched: number }> {
  const zoneCache = (await readJson<Record<string, Ring[]>>('nws/zones.json')) ?? {};
  const features = (await getJson(`${API}/alerts/active?area=${process.env.NWS_ALERT_AREA ?? 'UT,ID'}`, { headers: GEO })).features ?? [];
  let zonesFetched = 0;
  const alerts: MapAlert[] = [];
  for (const f of features) {
    const p = f.properties;
    const zoneUrls: string[] = p.affectedZones ?? [];
    const zones = zoneUrls.map((u) => u.split('/').pop()!);
    let rings = outerRings(f.geometry);
    if (rings.length === 0) {
      for (const [i, url] of zoneUrls.entries()) {
        const id = zones[i];
        if (!zoneCache[id]) {
          try {
            const z = await getJson(url, { headers: GEO, retries: 1 });
            zoneCache[id] = outerRings(z.geometry);
            zonesFetched++;
          } catch (err) {
            console.warn(`  warn  zone ${id}: ${redact(String((err as Error)?.message ?? err))}`);
            continue;
          }
        }
        rings.push(...zoneCache[id]);
      }
    }
    alerts.push({
      id: p.id,
      event: p.event,
      severity: p.severity,
      headline: p.headline ?? p.event,
      onset: p.onset ?? p.effective ?? null,
      ends: p.ends ?? p.expires ?? null,
      url: p['@id'] ?? f.id,
      zones,
      rings,
    });
  }
  if (zonesFetched) await writeJson('nws/zones.json', zoneCache);
  return { alerts, zonesFetched };
}

export interface CollectorResult { name: string; ok: number; failed: number; errors: string[] }

export async function run(): Promise<CollectorResult> {
  // ONLY=slug,slug fetches just those locations (e.g. right after adding new ones).
  const only = process.env.ONLY?.split(',').map((x) => x.trim()).filter(Boolean);
  const locations = (await loadLocations()).filter((l) => !only?.length || only.includes(l.slug));
  const pointCache = (await readJson<Record<string, PointInfo>>('nws/points.json')) ?? {};
  const result: CollectorResult = { name: 'nws-weather', ok: 0, failed: 0, errors: [] };

  for (const loc of locations) {
    const rel = `weather/${loc.slug}.json`;
    try {
      const data = await collectOne(loc, pointCache);
      await saveGood(rel, SOURCE, data, STALE_AFTER_MINUTES);
      result.ok++;
      console.log(`  ok    ${loc.slug} (${data.alerts.length} alerts, obs: ${data.observation?.stationId ?? 'none'})`);
    } catch (err) {
      await saveFailure(rel, SOURCE, err, STALE_AFTER_MINUTES);
      result.failed++;
      const msg = redact(`${loc.slug}: ${err instanceof Error ? err.message : String(err)}`);
      result.errors.push(msg);
      console.error(`  FAIL  ${msg}`);
    }
  }
  await writeJson('nws/points.json', pointCache);

  try {
    const { alerts, zonesFetched } = await statewideAlerts();
    // "No alerts in Utah" is a real answer, so empty is allowed here.
    await saveGood('nws/alerts-ut.json', SOURCE, alerts, STALE_AFTER_MINUTES, { allowEmpty: true });
    result.ok++;
    console.log(`  ok    statewide alerts (${alerts.length} active, ${zonesFetched} new zone outlines)`);
  } catch (err) {
    await saveFailure('nws/alerts-ut.json', SOURCE, err, STALE_AFTER_MINUTES);
    result.failed++;
    const msg = redact(`statewide alerts: ${err instanceof Error ? err.message : String(err)}`);
    result.errors.push(msg);
    console.error(`  FAIL  ${msg}`);
  }
  return result;
}

if (import.meta.main) {
  const r = await run();
  await flushMeta();
  console.log(`nws-weather: ${r.ok} ok, ${r.failed} failed`);
  process.exit(r.ok === 0 ? 1 : 0);
}
