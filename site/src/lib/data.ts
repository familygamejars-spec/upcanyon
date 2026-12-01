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
  Fire,
  AvalancheZone,
  SkiWay,
} from '../../../collectors/lib/types.ts';
import locationsFile from '../../../data/locations.json';
import webcamsFile from '../../../data/webcams.json';
import tractionFile from '../../../data/traction-rules.json';
import resortsFile from '../../../data/resorts.json';
import cameraPermissionsFile from '../../../data/camera-permissions.json';
import passesFile from '../../../data/passes.json';
import affiliatesFile from '../../../data/affiliates.json';
import type { Rules as TractionRules } from './traction';
import { decodePolyline } from './polyline';

export type { Location, RoadStatusLevel, Stored, UdotCamera, UdotEvent, UdotPass, UdotRoad, WeatherData, Webcam };

export const TIME_ZONE = 'America/Denver';

export const locations: Location[] = (locationsFile as unknown as { locations: Location[] }).locations;

const files = import.meta.glob<{ source: string; staleAfterMinutes: number; data: unknown }>(
  ['../../../data/weather/*.json', '../../../data/udot/*.json', '../../../data/idaho/*.json', '../../../data/extras/*.json', '../../../data/osm/*.json', '../../../data/nws/alerts-ut.json'],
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
export const stateOf = (l: Location): 'UT' | 'ID' => l.state ?? 'UT';
export const STATE_NAME = { UT: 'Utah', ID: 'Idaho' } as const;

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

// ---------- freeway corridors ----------

const corridorCache = new Map<string, [number, number][][]>();
/** Decoded UDOT road lines ([lat, lon][]) for a location's `udot.roads`. */
function corridorLines(l: Location): [number, number][][] {
  const hit = corridorCache.get(l.slug);
  if (hit) return hit;
  const roadsData = stored<UdotRoad[]>('udot/roads.json')?.data ?? [];
  const geometry = stored<Record<string, string[]>>('udot/road-geometry.json')?.data ?? {};
  const lines = (l.udot?.roads ?? [])
    .map((n) => roadsData.find((r) => r.name === n))
    .flatMap((r) => (r ? geometry[String(r.id)] ?? [] : []))
    .map((enc) => decodePolyline(enc));
  corridorCache.set(l.slug, lines);
  return lines;
}

/** Shortest distance (km) from a point to a polyline, flat-earth approximation (fine under ~50 km). */
function distanceToLineKm(lat: number, lon: number, line: [number, number][]): number {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][1] - lon) * kx, ay = (line[i - 1][0] - lat) * ky;
    const bx = (line[i][1] - lon) * kx, by = (line[i][0] - lat) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Idaho freeways: the decoded lines of the location's named Idaho 511 segments (cached). */
const idahoLineCache = new Map<string, [number, number][][]>();
function idahoSegmentLines(l: Location): [number, number][][] {
  if (!l.idaho?.segments) return [];
  let lines = idahoLineCache.get(l.slug);
  if (!lines) {
    const roads = stored<UdotRoad[]>('idaho/roads.json')?.data ?? [];
    const geometry = stored<Record<string, string[]>>('idaho/road-geometry.json')?.data ?? {};
    lines = roads.filter((r) => l.idaho!.segments!.includes(r.name)).flatMap((r) => (geometry[String(r.id)] ?? []).map(decodePolyline));
    idahoLineCache.set(l.slug, lines);
  }
  return lines;
}

/** Does a point belong to this location? Freeways: near its road lines (and inside its clip box). Others: within the radius. */
export function nearLocation(l: Location, lat: number, lon: number, radiusKm = l.udot?.eventRadiusKm ?? 10): { hit: boolean; distanceKm: number } {
  if (stateOf(l) === 'ID') {
    // Idaho 511 events and cameras: freeways within corridorKm of their segments, others within the radius.
    const d = distanceKm(l.lat, l.lon, lat, lon);
    const lines = idahoSegmentLines(l);
    if (lines.length) return { hit: Math.min(...lines.map((line) => distanceToLineKm(lat, lon, line))) <= (l.idaho!.corridorKm ?? 1), distanceKm: d };
    return { hit: !!l.idaho && d <= l.idaho.radiusKm, distanceKm: d };
  }
  const u = l.udot;
  if (u?.clip) {
    const c = u.clip;
    if (lat < c.south || lat > c.north || (c.west != null && lon < c.west) || (c.east != null && lon > c.east)) return { hit: false, distanceKm: Infinity };
  }
  const lines = u?.corridorKm ? corridorLines(l) : [];
  if (u?.corridorKm && lines.length) {
    const d = Math.min(...lines.map((line) => distanceToLineKm(lat, lon, line)));
    return { hit: d <= u.corridorKm, distanceKm: distanceKm(l.lat, l.lon, lat, lon) };
  }
  const d = distanceKm(l.lat, l.lon, lat, lon);
  return { hit: d <= radiusKm, distanceKm: d };
}

/** Idaho 511 winter-road segments on the location's routes that come within its radius. */
function idahoRoads(l: Location, now: number): LocationRoads {
  const roadsStored = stored<UdotRoad[]>('idaho/roads.json');
  const eventsStored = stored<UdotEvent[]>('idaho/events.json');
  const geometry = stored<Record<string, string[]>>('idaho/road-geometry.json')?.data ?? {};
  const cfg = l.idaho;
  const roads = !cfg ? [] : cfg.segments
    ? cfg.segments.map((n) => roadsStored?.data.find((r) => r.name === n)).filter((r): r is UdotRoad => !!r)
    : (roadsStored?.data ?? []).filter((r) => cfg.routes.includes(r.roadway ?? '') &&
      (geometry[String(r.id)] ?? []).some((enc) => distanceToLineKm(l.lat, l.lon, decodePolyline(enc)) <= cfg.radiusKm));
  const events = (eventsStored?.data ?? [])
    .map((e) => ({ ...e, near: nearLocation(l, e.lat, e.lon) }))
    .filter((e) => e.near.hit && (!e.start || Date.parse(e.start) <= now))
    .map(({ near, ...e }) => ({ ...e, distanceKm: near.distanceKm }))
    .sort((a, b) => (b.reported ?? '').localeCompare(a.reported ?? ''));
  let level: RoadStatusLevel = roads.reduce<RoadStatusLevel>((w, r) => (levelInfo[r.level].rank > levelInfo[w].rank ? r.level : w), 'unknown');
  if (events.some((e) => e.fullClosure && e.type === 'incident')) level = 'closed';
  return { roadsStored, eventsStored, roads, level, passes: [], events };
}

export function locationRoads(l: Location, now = Date.now()): LocationRoads {
  if (stateOf(l) === 'ID') return idahoRoads(l, now);
  const roadsStored = stored<UdotRoad[]>('udot/roads.json');
  const eventsStored = stored<UdotEvent[]>('udot/events.json');
  const passStored = stored<UdotPass[]>('udot/passes.json');
  const stations = stored<UdotStation[]>('udot/stations.json')?.data ?? [];

  const names = l.udot?.roads ?? [];
  const roads = names
    .map((n) => roadsStored?.data.find((r) => r.name === n))
    .filter((r): r is UdotRoad => !!r);

  const events = (eventsStored?.data ?? [])
    .map((e) => ({ ...e, near: nearLocation(l, e.lat, e.lon) }))
    .filter((e) => e.near.hit && (!e.start || Date.parse(e.start) <= now))
    .map(({ near, ...e }) => ({ ...e, distanceKm: near.distanceKm }))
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
  if (stateOf(l) !== 'UT') return [];
  const cams = stored<UdotCamera[]>('udot/cameras.json')?.data ?? [];
  // (Idaho cams: see idahoCams(); link cards only.)
  return cams
    .map((c) => ({ ...c, near: nearLocation(l, c.lat, c.lon) }))
    .filter((c) => c.near.hit)
    .map(({ near, ...c }) => ({ ...c, distanceKm: near.distanceKm }))
    .map((c) => ({ ...c, imageUrl: c.views.find((v) => v.status === 'Enabled')?.url ?? '' }))
    .filter((c) => c.imageUrl)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, max);
}

/** Per-source switch for showing road-camera images (data/camera-permissions.json, hard rule 8). */
export const cameraImagesAllowed = {
  udot: (cameraPermissionsFile as any).udot?.images === true,
  idaho: (cameraPermissionsFile as any).idaho?.images === true,
};

/**
 * Nearest Idaho 511 cameras for an Idaho location. `link` is the live image on 511.idaho.gov; it's
 * shown inline only when cameraImagesAllowed.idaho, otherwise as a link card.
 */
export function idahoCams(l: Location, max = 6): (UdotCamera & { distanceKm: number; link: string })[] {
  if (stateOf(l) !== 'ID') return [];
  const cams = stored<UdotCamera[]>('idaho/cameras.json')?.data ?? [];
  return cams
    .map((c) => ({ ...c, near: nearLocation(l, c.lat, c.lon) }))
    .filter((c) => c.near.hit)
    .map(({ near, ...c }) => ({ ...c, distanceKm: near.distanceKm, link: c.views.find((v) => v.status === 'Enabled')?.url ?? '' }))
    .filter((c) => c.link)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, max);
}

export const locationWebcams = (l: Location) => webcams.filter((w) => w.location === l.slug);

import { youtubeId } from './youtube';
export { youtubeId };

// ---------- 3D Live Map data (built into /map-data.json) ----------


/** Area the map covers: Wasatch Front, Park City, Ogden Valley, Provo/Heber. */
export const MAP_BOUNDS = { south: 39.7, north: 41.75, west: -112.45, east: -110.8 };
const inBounds = (lat: number, lon: number) =>
  lat >= MAP_BOUNDS.south && lat <= MAP_BOUNDS.north && lon >= MAP_BOUNDS.west && lon <= MAP_BOUNDS.east;

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
/** "SSW" -> 202.5 (the direction the wind blows FROM). Null for calm/variable/unknown. */
export function compassDeg(dir: string | null | undefined): number | null {
  const i = COMPASS.indexOf(String(dir ?? '').trim().toUpperCase());
  return i < 0 ? null : i * 22.5;
}

export interface LayerStamp { source: string; updatedAt: string; staleAfterMinutes: number; lastError: string | null }
const stamp = (rel: string): LayerStamp | null => {
  const s = stored<unknown>(rel);
  return s ? { source: s.source, updatedAt: s.updatedAt, staleAfterMinutes: s.staleAfterMinutes, lastError: s.lastError } : null;
};

/** Winter Storm Warning at any of our locations turns on storm mode. */
export function stormAlert(): { event: string; locations: string[] } | null {
  // Storm mode zooms to the Wasatch, so only Utah warnings trigger it.
  const hits = locations.filter((l) => stateOf(l) === 'UT').filter((l) => getWeather(l.slug)?.data.alerts.some((a) => a.event === 'Winter Storm Warning'));
  return hits.length ? { event: 'Winter Storm Warning', locations: hits.map((l) => l.shortName) } : null;
}

export function mapData() {
  // Freeway segments are drawn as colored road lines; pins are for canyons and ski areas.
  const pins = locations.filter((l) => l.type !== 'freeway').map((l) => {
    const r = locationRoads(l);
    const w = getWeather(l.slug);
    return {
      slug: l.slug,
      name: l.name,
      shortName: l.shortName,
      state: stateOf(l),
      lat: l.lat,
      lon: l.lon,
      url: `/${l.slug}/`,
      level: r.level,
      levelLabel: levelInfo[r.level].label,
      segments: r.roads.map((x) => ({ name: x.roadway ? `${x.roadway}: ${x.name}` : x.name, level: x.level, condition: x.roadCondition, restriction: x.restriction })),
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
    .filter((r) => r.lines.some((enc) => decodePolyline(enc).some(([la, lo]) => inBounds(la, lo))))
    .map((r) => ({ ...r, source: 'UDOT' }));
  // Idaho: only the segments that belong to our Idaho locations (the whole state would be too big).
  const idGeometry = stored<Record<string, string[]>>('idaho/road-geometry.json')?.data ?? {};
  const idSeen = new Set<number>();
  for (const l of locations.filter((x) => stateOf(x) === 'ID')) {
    for (const r of locationRoads(l).roads) {
      if (idSeen.has(r.id)) continue;
      idSeen.add(r.id);
      roads.push({ id: r.id, name: `${r.roadway}: ${r.name}`, level: r.level, condition: r.roadCondition, restriction: r.restriction, lines: idGeometry[r.id] ?? [], source: 'Idaho 511' });
    }
  }

  // Freeway, US and state-route cameras (canyons are state routes). City-street cameras are left
  // off the map to keep it readable; they're still on the location pages when nearby.
  const cams = (stored<UdotCamera[]>('udot/cameras.json')?.data ?? [])
    .filter((c) => inBounds(c.lat, c.lon) && /^(I|US|SR)[ -]?\d/i.test(c.roadway))
    .map((c) => ({ id: c.id, name: c.location, roadway: c.roadway, lat: c.lat, lon: c.lon, img: c.views.find((v) => v.status === 'Enabled')?.url ?? '' }))
    .filter((c) => c.img)
    .map((c) => ({ ...c, source: 'UDOT' }));
  if (cameraImagesAllowed.idaho) {
    const seen = new Set<number>();
    for (const l of locations.filter((x) => stateOf(x) === 'ID')) {
      for (const c of idahoCams(l, 12)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        cams.push({ id: c.id, name: c.location, roadway: c.roadway, lat: c.lat, lon: c.lon, img: c.link, source: 'Idaho 511' });
      }
    }
  }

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
      location: e.location, fullClosure: e.fullClosure, lat: e.lat, lon: e.lon, reported: e.reported, source: 'UDOT',
    }));
  const idIncidentIds = new Set<number>();
  for (const l of locations.filter((x) => stateOf(x) === 'ID')) {
    for (const e of locationRoads(l).events) {
      if (idIncidentIds.has(e.id)) continue;
      idIncidentIds.add(e.id);
      incidents.push({
        id: e.id, type: e.type, subType: e.subType, roadway: e.roadway, direction: e.direction,
        description: e.description.length > 280 ? `${e.description.slice(0, 277)}…` : e.description,
        location: e.location, fullClosure: e.fullClosure, lat: e.lat, lon: e.lon, reported: e.reported, source: 'Idaho 511',
      });
    }
  }

  const signs = (stored<UdotSign[]>('udot/signs.json')?.data ?? [])
    .filter((s) => inBounds(s.lat, s.lon))
    .map((s) => ({ id: s.id, name: s.name, roadway: s.roadway, direction: s.direction, lat: s.lat, lon: s.lon, messages: s.messages }));

  const alerts = (stored<MapAlert[]>('nws/alerts-ut.json')?.data ?? []).map((a) => ({ ...a }));

  // Ski resorts (data/resorts.json), with the road status of the canyon/area they're reached by.
  const resorts = (resortsFile as unknown as { resorts: { id: string; name: string; state: 'UT' | 'ID' | 'WY'; lat: number; lon: number; location: string | null; website: string; trailMapUrl: string | null; hours: string | null; hoursSource: string | null; hoursVerified: string | null }[] }).resorts
    .map((r) => {
      const pin = r.location ? pins.find((p) => p.slug === r.location) : undefined;
      return { ...r, url: pin?.url ?? null, area: pin?.name ?? null, level: pin?.level ?? 'unknown', levelLabel: pin?.levelLabel ?? 'No report', snow: pin?.snow ?? null };
    });

  // Wind: UDOT road weather stations (measured, Utah) + the NWS forecast for this hour at every
  // location (covers Idaho too). Stations silent for 3+ hours are left off.
  const stationWind = (stored<UdotStation[]>('udot/stations.json')?.data ?? [])
    .filter((st) => st.windMph != null && compassDeg(st.windDirection) != null && st.lastUpdated && Date.now() - Date.parse(st.lastUpdated) < 3 * 3600e3)
    .map((st) => ({
      id: `udot-${st.id}`, name: st.name, lat: st.lat, lon: st.lon, mph: Math.round(st.windMph!), gustMph: st.gustMph == null ? null : Math.round(st.gustMph),
      fromDeg: compassDeg(st.windDirection)!, from: st.windDirection!, time: st.lastUpdated, kind: 'measured' as const, source: 'UDOT weather station',
    }));
  const forecastWind = locations.flatMap((l) => {
    const f = getWeather(l.slug)?.data.nowForecast;
    const mph = f ? Math.max(...(String(f.windSpeed ?? '').match(/\d+/g) ?? []).map(Number)) : NaN;
    const deg = compassDeg(f?.windDirection);
    if (!f || !Number.isFinite(mph) || deg == null) return [];
    return [{ id: `nws-${l.slug}`, name: l.name, lat: l.lat, lon: l.lon, mph, gustMph: null, fromDeg: deg, from: f.windDirection, time: f.startTime, kind: 'forecast' as const, source: 'NWS forecast' }];
  });
  const wind = [...stationWind, ...forecastWind];

  const fires = stored<Fire[]>('extras/fires.json')?.data ?? [];
  const avalanche = avalancheZones();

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
    wind,
    fires,
    avalanche,
    stamps: {
      roads: stamp('udot/roads.json'),
      idahoRoads: stamp('idaho/roads.json'),
      weather: stamp(`weather/${locations[0].slug}.json`),
      cams: stamp('udot/cameras.json'),
      plows: stamp('udot/plow-history.json'),
      incidents: stamp('udot/events.json'),
      signs: stamp('udot/signs.json'),
      alerts: stamp('nws/alerts-ut.json'),
      stations: stamp('udot/stations.json'),
      fires: stamp('extras/fires.json'),
      avalanche: stamp('extras/avalanche.json'),
      skiruns: stamp('osm/ski.json'),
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

// ---------- cams page (all UDOT cams, built into /cams.json) ----------

export interface CamListItem {
  id: number;
  name: string;
  roadway: string;
  dir: string;
  lat: number;
  lon: number;
  /** Live still image, when that source's images are allowed (data/camera-permissions.json). */
  img: string;
  /** Idaho cams: link to the image on 511.idaho.gov. */
  link: string;
  state: 'UT' | 'ID';
  /** Location slugs this camera belongs to (same rules as the location pages). */
  where: string[];
}

/** Every UDOT and Idaho 511 camera. Ours first (in location order), then the rest by road. */
export function allUdotCams(): CamListItem[] {
  const order = new Map(locations.map((l, i) => [l.slug, i]));
  const idaho: CamListItem[] = (stored<UdotCamera[]>('idaho/cameras.json')?.data ?? []).map((c): CamListItem => ({
    id: c.id,
    name: c.location,
    roadway: c.roadway,
    dir: c.direction && !['None', 'Unknown'].includes(c.direction) ? c.direction : '',
    lat: c.lat,
    lon: c.lon,
    img: cameraImagesAllowed.idaho ? c.views.find((v) => v.status === 'Enabled')?.url ?? '' : '',
    link: c.views.find((v) => v.status === 'Enabled')?.url ?? '',
    state: 'ID',
    where: locations.filter((l) => stateOf(l) === 'ID' && nearLocation(l, c.lat, c.lon).hit).map((l) => l.slug),
  })).filter((c) => c.link);
  const cams = stored<UdotCamera[]>('udot/cameras.json')?.data ?? [];
  return [...cams
    .map((c): CamListItem => ({
      id: c.id,
      name: c.location.replace(/,\s*[A-Z]{2,3}$/, ''),
      roadway: c.roadway === 'Unknown' ? '' : c.roadway,
      dir: c.direction && !['None', 'Unknown'].includes(c.direction) ? c.direction : '',
      lat: c.lat,
      lon: c.lon,
      img: c.views.find((v) => v.status === 'Enabled')?.url ?? '',
      link: '',
      state: 'UT',
      where: locations.filter((l) => stateOf(l) === 'UT' && nearLocation(l, c.lat, c.lon).hit).map((l) => l.slug),
    }))
    .filter((c) => c.img), ...idaho]
    .sort((a, b) => {
      const oa = a.where.length ? Math.min(...a.where.map((w) => order.get(w)!)) : 999;
      const ob = b.where.length ? Math.min(...b.where.map((w) => order.get(w)!)) : 999;
      return oa - ob || (a.roadway || '~').localeCompare(b.roadway || '~') || a.name.localeCompare(b.name);
    });
}

/** Resorts listed in data/resorts.json. */
export const resortList = (resortsFile as unknown as { resorts: { id: string; name: string; state: 'UT' | 'ID' | 'WY'; location: string | null; website: string }[] }).resorts;

export interface LiveWall {
  id: string;
  name: string;
  state: 'UT' | 'ID' | 'WY';
  website: string;
  location: Location | null;
  cams: { id: string; yt: string; title: string; sourceName: string; sourceUrl: string }[];
}

/**
 * One live wall per resort that has allowed YouTube live cams (webcams.json `resort` field),
 * in resorts.json order. Snow stakes go first, then lifts, then the rest, as listed.
 */
export function liveWalls(): LiveWall[] {
  return resortList
    .map((r) => {
      const cams = webcams
        .filter((w) => w.resort === r.id && w.kind === 'youtube' && w.permission === 'allowed')
        .map((w) => ({ id: w.id, yt: youtubeId(w.url) ?? '', title: w.name.replace(/^[^:]+:\s*/, ''), sourceName: w.sourceName.replace(/\s*\(YouTube\)$/, ''), sourceUrl: w.sourceUrl }))
        .filter((c) => c.yt);
      const rank = (t: string) => (/snow ?stake/i.test(t) ? 0 : /summit|top/i.test(t) ? 1 : 2);
      cams.sort((a, b) => rank(a.title) - rank(b.title));
      return { id: r.id, name: r.name, state: r.state, website: r.website, location: locations.find((l) => l.slug === r.location) ?? null, cams };
    })
    .filter((w) => w.cams.length > 0);
}

// ---------- passes & tickets (data/passes.json, hand-edited) ----------

export interface PassAccess { access: string; verified: boolean }
export interface SkiPass {
  id: string;
  name: string;
  group: string;
  season: string | null;
  price: string | null;
  summary: string;
  restrictions: string;
  buyUrl: string;
  sources: string[];
  kids?: boolean;
  resorts: Record<string, PassAccess>;
}
export const passData = passesFile as unknown as { lastVerified: string; notFound: string[]; passes: SkiPass[]; resortNotes: Record<string, string> };

export interface ResortInfo { id: string; name: string; state: 'UT' | 'ID' | 'WY'; location: string | null; website: string; trailMapUrl: string | null }
export const resortInfo = (resortsFile as unknown as { resorts: ResortInfo[] }).resorts;

/** Passes that work at one resort (data/resorts.json id), in the order of passes.json. */
export function passesForResort(id: string) {
  return passData.passes.filter((p) => p.resorts[id]).map((p) => ({ pass: p, access: p.resorts[id] }));
}

// ---------- affiliate links (data/affiliates.json, hand-edited; empty until the owner joins a program) ----------

export interface Affiliate { id: string; title: string; text: string; url: string; program: string; category: string; locations: string[] }
export const affiliates = (affiliatesFile as unknown as { items: Affiliate[] }).items;
export const affiliatesFor = (slug?: string) => affiliates.filter((a) => !a.locations.length || (slug && a.locations.includes(slug)));

// ---------- avalanche danger (data/extras/avalanche.json, from avalanche.org) ----------

/** North American Avalanche Danger Scale names, for labels. */
export const DANGER_LABEL: Record<number, string> = { 1: 'Low', 2: 'Moderate', 3: 'Considerable', 4: 'High', 5: 'Extreme' };

export function avalancheZones(): AvalancheZone[] {
  return stored<AvalancheZone[]>('extras/avalanche.json')?.data ?? [];
}

/** Ray-casting point-in-ring test. Ring is [lon, lat] pairs. */
function inRing(lon: number, lat: number, ring: [number, number][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The avalanche forecast zone a point is in (outer ring in, not inside a hole), or null. */
export function avalancheZoneAt(lat: number, lon: number): AvalancheZone | null {
  for (const z of avalancheZones()) {
    for (const [outer, ...holes] of z.polygons) {
      if (inRing(lon, lat, outer) && !holes.some((h) => inRing(lon, lat, h))) return z;
    }
  }
  return null;
}

/** Does this zone have a rating that hasn't expired yet (at build time)? */
export function avalancheCurrent(z: AvalancheZone, now = Date.now()) {
  if (z.offSeason || z.level < 1 || !z.end) return false;
  const end = Date.parse(z.end);
  return Number.isFinite(end) && end > now;
}

/** Avalanche zone for a mountain location: the zone it's in, else one within 5 km (e.g. Park City, just
 *  below the Wasatch Crest). Freeways get none: the card is for people heading into the mountains. */
export function avalancheFor(l: Location): { zone: AvalancheZone; near: boolean } | null {
  if (l.type === 'freeway') return null;
  const inside = avalancheZoneAt(l.lat, l.lon);
  if (inside) return { zone: inside, near: false };
  let best: { zone: AvalancheZone; km: number } | null = null;
  for (const z of avalancheZones()) {
    for (const [outer] of z.polygons) {
      for (const [lo, la] of outer) {
        const km = Math.hypot((lo - l.lon) * 85, (la - l.lat) * 111);
        if (km <= 5 && (!best || km < best.km)) best = { zone: z, km };
      }
    }
  }
  return best ? { zone: best.zone, near: true } : null;
}

// ---------- ski runs + lifts (data/osm/ski.json, OpenStreetMap, ODbL) ----------

export function skiWays(): SkiWay[] {
  return stored<SkiWay[]>('osm/ski.json')?.data ?? [];
}
