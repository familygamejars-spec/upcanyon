// Build-time data access. Everything is read from /data at the repo root.
// Each data file holds { source, staleAfterMinutes, data }; timing lives in data/meta.json
// and is merged in here, so pages get { updatedAt, lastAttemptAt, lastError, ... , data }.
import type {
  Location,
  MapAlert,
  Meta,
  PlowTrack,
  RoadStatusLevel,
  Stored,
  UdotCamera,
  UdotEvent,
  UdotPass,
  UdotPlow,
  UdotSign,
  Webcam,
  UdotRoad,
  UdotStation,
  WeatherData,
} from '../../../collectors/lib/types.ts';
import locationsFile from '../../../data/locations.json';
import webcamsFile from '../../../data/webcams.json';
import tractionFile from '../../../data/traction-rules.json';
import resortsFile from '../../../data/resorts.json';
import type { Rules as TractionRules } from './traction';

export type { Location, RoadStatusLevel, Stored, UdotCamera, UdotEvent, UdotPass, UdotRoad, WeatherData, Webcam };

export const TIME_ZONE = 'America/Denver';

export const locations: Location[] = (locationsFile as unknown as { locations: Location[] }).locations;

const files = import.meta.glob<{ source: string; staleAfterMinutes: number; data: unknown }>(
  ['../../../data/weather/*.json', '../../../data/udot/*.json', '../../../data/nws/alerts-ut.json'],
  { eager: true, import: 'default' },
);
const metaFiles = import.meta.glob<Meta>('../../../data/meta.json', { eager: true, import: 'default' });
const meta: Meta = Object.values(metaFiles)[0] ?? {};

/** A data file (e.g. "udot/roads.json") merged with its timing from meta.json, or null if never collected. */
export function stored<T>(rel: string): Stored<T> | null {
  const entry = Object.entries(files).find(([path]) => path.endsWith(`/data/${rel}`));
  if (!entry) return null;
  const file = entry[1];
  const m = meta[rel];
  return {
    source: file.source,
    staleAfterMinutes: m?.staleAfterMinutes ?? file.staleAfterMinutes,
    updatedAt: m?.updatedAt || m?.changedAt || '',
    lastAttemptAt: m?.lastAttemptAt ?? '',
    lastError: m?.lastError ?? null,
    data: file.data as T,
  };
}

export const getWeather = (slug: string) => stored<WeatherData>(`weather/${slug}.json`);
export const getLocation = (slug: string) => locations.find((l) => l.slug === slug);

export function formatTime(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
    ...opts,
  }).format(new Date(iso));
}

export const typeLabel: Record<Location['type'], string> = {
  canyon: 'Canyon',
  resort: 'Resort area',
  freeway: 'Freeway',
};

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// ---------- UDOT road status per location ----------

export const levelInfo: Record<RoadStatusLevel, { label: string; short: string; rank: number; tone: 'red' | 'amber' | 'yellow' | 'green' | 'gray' }> = {
  closed: { label: 'Closed', short: 'Closed', rank: 4, tone: 'red' },
  traction: { label: 'Traction law in effect', short: 'Traction law', rank: 3, tone: 'amber' },
  caution: { label: 'Snow or ice on the road', short: 'Use caution', rank: 2, tone: 'yellow' },
  open: { label: 'Open', short: 'Open', rank: 1, tone: 'green' },
  unknown: { label: 'No report', short: 'No report', rank: 0, tone: 'gray' },
};

/** A pass station reading counts only if UDOT's station feed shows it reported in the last 3 hours. */
const PASS_READING_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export interface PassReading extends UdotPass { readingAt: string }

export interface LocationRoads {
  roadsStored: Stored<UdotRoad[]> | null;
  eventsStored: Stored<UdotEvent[]> | null;
  roads: UdotRoad[];
  /** Worst level across this location's segments, raised to "closed" by a full-closure event nearby. */
  level: RoadStatusLevel;
  passes: PassReading[];
  events: (UdotEvent & { distanceKm: number })[];
}

export function locationRoads(l: Location, now = Date.now()): LocationRoads {
  const roadsStored = stored<UdotRoad[]>('udot/roads.json');
  const eventsStored = stored<UdotEvent[]>('udot/events.json');
  const passStored = stored<UdotPass[]>('udot/passes.json');
  const stations = stored<UdotStation[]>('udot/stations.json')?.data ?? [];

  const names = l.udot?.roads ?? [];
  const roads = names
    .map((n) => roadsStored?.data.find((r) => r.name === n))
    .filter((r): r is UdotRoad => !!r);

  const radius = l.udot?.eventRadiusKm ?? 10;
  const events = (eventsStored?.data ?? [])
    .map((e) => ({ ...e, distanceKm: distanceKm(l.lat, l.lon, e.lat, e.lon) }))
    .filter((e) => e.distanceKm <= radius && (!e.start || Date.parse(e.start) <= now))
    .sort((a, b) => (b.reported ?? '').localeCompare(a.reported ?? ''));

  let level: RoadStatusLevel = roads.length
    ? roads.reduce<RoadStatusLevel>((w, r) => (levelInfo[r.level].rank > levelInfo[w].rank ? r.level : w), 'unknown')
    : 'unknown';
  if (events.some((e) => e.fullClosure && e.type === 'incident')) level = 'closed';

  const passes: PassReading[] = (l.udot?.passes ?? [])
    .map((n) => passStored?.data.find((p) => p.name === n))
    .filter((p): p is UdotPass => !!p && !!p.stationName)
    .map((p) => {
      const st = stations.find((s) => s.name.trim() === p.stationName.trim());
      return { ...p, readingAt: st?.lastUpdated ?? '' };
    })
    .filter((p) => p.readingAt && now - Date.parse(p.readingAt) <= PASS_READING_MAX_AGE_MS && p.airTempF != null);

  return { roadsStored, eventsStored, roads, level, passes, events };
}

/** One-line summary used on the home page and in meta descriptions. */
export function summaryLine(w: Stored<WeatherData> | null): string {
  if (!w) return 'No weather data yet.';
  const n = w.data.nowForecast;
  const alerts = w.data.alerts.length;
  const parts: string[] = [];
  if (n) parts.push(`${n.temperature}°${n.temperatureUnit}, ${n.shortForecast.toLowerCase()}`);
  const next = w.data.periods[0];
  if (next) parts.push(`${next.name}: ${next.shortForecast.toLowerCase()}`);
  parts.push(alerts ? `${alerts} NWS alert${alerts > 1 ? 's' : ''}` : 'no NWS alerts');
  return parts.join(' · ');
}

export function minutesAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
}

// ---------- cams ----------

export const webcams: Webcam[] = (webcamsFile as unknown as { webcams: Webcam[] }).webcams;

/** Nearest enabled UDOT cameras within the location's radius (images allowed per owner, see SOURCES.md). */
export function nearbyUdotCams(l: Location, max = 6): (UdotCamera & { distanceKm: number; imageUrl: string })[] {
  const cams = stored<UdotCamera[]>('udot/cameras.json')?.data ?? [];
  const radius = l.udot?.eventRadiusKm ?? 10;
  return cams
    .map((c) => ({ ...c, distanceKm: distanceKm(l.lat, l.lon, c.lat, c.lon) }))
    .filter((c) => c.distanceKm <= radius)
    .map((c) => ({ ...c, imageUrl: c.views.find((v) => v.status === 'Enabled')?.url ?? '' }))
    .filter((c) => c.imageUrl)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, max);
}

export const locationWebcams = (l: Location) => webcams.filter((w) => w.location === l.slug);

export { youtubeId } from './youtube';

// ---------- 3D Live Map data (built into /map-data.json) ----------

import { decodePolyline } from './polyline';

/** Area the map covers: Wasatch Front, Park City, Ogden Valley, Provo/Heber. */
export const MAP_BOUNDS = { south: 39.7, north: 41.75, west: -112.45, east: -110.8 };
const inBounds = (lat: number, lon: number) =>
  lat >= MAP_BOUNDS.south && lat <= MAP_BOUNDS.north && lon >= MAP_BOUNDS.west && lon <= MAP_BOUNDS.east;

export interface LayerStamp { source: string; updatedAt: string; staleAfterMinutes: number; lastError: string | null }
const stamp = (rel: string): LayerStamp | null => {
  const s = stored<unknown>(rel);
  return s ? { source: s.source, updatedAt: s.updatedAt, staleAfterMinutes: s.staleAfterMinutes, lastError: s.lastError } : null;
};

/** Winter Storm Warning at any of our locations turns on storm mode. */
export function stormAlert(): { event: string; locations: string[] } | null {
  const hits = locations.filter((l) => getWeather(l.slug)?.data.alerts.some((a) => a.event === 'Winter Storm Warning'));
  return hits.length ? { event: 'Winter Storm Warning', locations: hits.map((l) => l.shortName) } : null;
}

export function mapData() {
  const pins = locations.map((l) => {
    const r = locationRoads(l);
    const w = getWeather(l.slug);
    return {
      slug: l.slug,
      name: l.name,
      shortName: l.shortName,
      lat: l.lat,
      lon: l.lon,
      url: `/${l.slug}/`,
      level: r.level,
      levelLabel: levelInfo[r.level].label,
      segments: r.roads.map((x) => ({ name: x.name, level: x.level, condition: x.roadCondition, restriction: x.restriction })),
      closures: r.events.filter((e) => e.fullClosure).length,
      summary: summaryLine(w),
      tempF: w?.data.nowForecast?.temperature ?? null,
      snow: w?.data.snow ?? null,
      alerts: (w?.data.alerts ?? []).map((a) => a.event),
    };
  });

  const geometry = stored<Record<string, string[]>>('udot/road-geometry.json')?.data ?? {};
  const roads = (stored<UdotRoad[]>('udot/roads.json')?.data ?? [])
    .map((r) => ({ id: r.id, name: r.name, level: r.level, condition: r.roadCondition, restriction: r.restriction, lines: geometry[r.id] ?? [] }))
    .filter((r) => r.lines.some((enc) => decodePolyline(enc).some(([la, lo]) => inBounds(la, lo))));

  // Freeway, US and state-route cameras (canyons are state routes). City-street cameras are left
  // off the map to keep it readable; they're still on the location pages when nearby.
  const cams = (stored<UdotCamera[]>('udot/cameras.json')?.data ?? [])
    .filter((c) => inBounds(c.lat, c.lon) && /^(I|US|SR)[ -]?\d/i.test(c.roadway))
    .map((c) => ({ id: c.id, name: c.location, roadway: c.roadway, lat: c.lat, lon: c.lon, img: c.views.find((v) => v.status === 'Enabled')?.url ?? '' }))
    .filter((c) => c.img);

  const plowNow = stored<UdotPlow[]>('udot/plows.json')?.data ?? [];
  const tracks = stored<PlowTrack[]>('udot/plow-history.json')?.data ?? [];
  const plows = plowNow
    .filter((p) => inBounds(p.lat, p.lon))
    .map((p) => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, bearing: p.bearing, seen: p.lastUpdated, trail: tracks.find((t) => t.id === p.id)?.points ?? [] }));

  const incidents = (stored<UdotEvent[]>('udot/events.json')?.data ?? [])
    .filter((e) => inBounds(e.lat, e.lon))
    .map((e) => ({
      id: e.id, type: e.type, subType: e.subType, roadway: e.roadway, direction: e.direction,
      description: e.description.length > 280 ? `${e.description.slice(0, 277)}…` : e.description,
      location: e.location, fullClosure: e.fullClosure, lat: e.lat, lon: e.lon, reported: e.reported,
    }));

  const signs = (stored<UdotSign[]>('udot/signs.json')?.data ?? [])
    .filter((s) => inBounds(s.lat, s.lon))
    .map((s) => ({ id: s.id, name: s.name, roadway: s.roadway, direction: s.direction, lat: s.lat, lon: s.lon, messages: s.messages }));

  const alerts = (stored<MapAlert[]>('nws/alerts-ut.json')?.data ?? []).map((a) => ({ ...a }));

  // Ski resorts (data/resorts.json), with the road status of the canyon/area they're reached by.
  const resorts = (resortsFile as unknown as { resorts: { id: string; name: string; lat: number; lon: number; location: string | null; website: string; hours: string | null; hoursSource: string | null; hoursVerified: string | null }[] }).resorts
    .map((r) => {
      const pin = r.location ? pins.find((p) => p.slug === r.location) : undefined;
      return { ...r, url: pin?.url ?? null, area: pin?.name ?? null, level: pin?.level ?? 'unknown', levelLabel: pin?.levelLabel ?? 'No report', snow: pin?.snow ?? null };
    });

  return {
    generatedAt: new Date().toISOString(),
    bounds: MAP_BOUNDS,
    storm: stormAlert(),
    pins,
    roads,
    cams,
    plows,
    incidents,
    signs,
    alerts,
    resorts,
    stamps: {
      roads: stamp('udot/roads.json'),
      weather: stamp(`weather/${locations[0].slug}.json`),
      cams: stamp('udot/cameras.json'),
      plows: stamp('udot/plow-history.json'),
      incidents: stamp('udot/events.json'),
      signs: stamp('udot/signs.json'),
      alerts: stamp('nws/alerts-ut.json'),
    },
  };
}

export type MapData = ReturnType<typeof mapData>;

// ---------- traction checker ----------

export const tractionRules = tractionFile as unknown as TractionRules;

export type TractionStatus = 'in-effect' | 'closed' | 'not-in-effect' | 'unknown';

/** Is the traction law in effect on this route right now, per UDOT's road-conditions feed? */
export function tractionRouteStatus(routeId: string) {
  const route = tractionRules.routes.find((r) => r.id === routeId);
  const roadsStored = stored<UdotRoad[]>('udot/roads.json');
  const segments = (route?.udotRoads ?? [])
    .map((n) => roadsStored?.data.find((r) => r.name === n))
    .filter((r): r is UdotRoad => !!r);
  const status: TractionStatus = !segments.length
    ? 'unknown'
    : segments.some((r) => r.level === 'closed')
      ? 'closed'
      : segments.some((r) => r.level === 'traction')
        ? 'in-effect'
        : 'not-in-effect';
  return {
    status,
    segments: segments.map((r) => ({ name: r.name, restriction: r.restriction, condition: r.roadCondition, level: r.level })),
    updatedAt: roadsStored?.updatedAt ?? '',
    staleAfterMinutes: roadsStored?.staleAfterMinutes ?? 30,
    lastError: roadsStored?.lastError ?? null,
  };
}
