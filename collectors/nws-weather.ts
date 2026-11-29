// NWS weather collector (api.weather.gov, no key; User-Agent required).
// For each location: 7-day forecast, hourly forecast, nearest observation, active alerts.
// Output: data/weather/<slug>.json (last-good envelope, see lib/store.ts).
//
// Calls per location: forecast + hourly + alerts + stations + 1-3 observations.
// /points lookups are cached in data/nws/points.json because they almost never change.

import { readFile } from 'node:fs/promises';
import { getJson } from './lib/http.ts';
import { dataPath, flushMeta, readJson, redact, saveFailure, saveGood, writeJson } from './lib/store.ts';
import type { Alert, ForecastPeriod, Location, Observation, WeatherData } from './lib/types.ts';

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

async function collectOne(loc: Location, pointCache: Record<string, PointInfo>): Promise<WeatherData> {
  const pt = await getPoint(loc, pointCache);
  const forecast = (await getJson(`${pt.forecast}?units=us`, { headers: GEO })).properties;
  const hourly = (await getJson(`${pt.forecastHourly}?units=us`, { headers: GEO })).properties;
  // Alerts must succeed: silently showing "no alerts" when there are some is worse than stale data.
  const alerts = await activeAlerts(loc);
  // The observation is a nice-to-have; a failure here doesn't fail the location.
  const observation = await nearestObservation(loc, pt.observationStations, forecast.elevation?.value ?? null).catch(() => null);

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
  };
}

export interface CollectorResult { name: string; ok: number; failed: number; errors: string[] }

export async function run(): Promise<CollectorResult> {
  const locations = await loadLocations();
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
  return result;
}

if (import.meta.main) {
  const r = await run();
  await flushMeta();
  console.log(`nws-weather: ${r.ok} ok, ${r.failed} failed`);
  process.exit(r.ok === 0 ? 1 : 0);
}
