// Build-time data access. Everything is read from /data at the repo root.
// Each data file holds { source, staleAfterMinutes, data }; timing lives in data/meta.json
// and is merged in here, so pages get { updatedAt, lastAttemptAt, lastError, ... , data }.
import type {
  Location,
  Meta,
  RoadStatusLevel,
  Stored,
  UdotCamera,
  UdotEvent,
  UdotPass,
  Webcam,
  UdotRoad,
  UdotStation,
  WeatherData,
} from '../../../collectors/lib/types.ts';
import locationsFile from '../../../data/locations.json';
import webcamsFile from '../../../data/webcams.json';

export type { Location, RoadStatusLevel, Stored, UdotCamera, UdotEvent, UdotPass, UdotRoad, WeatherData, Webcam };

export const TIME_ZONE = 'America/Denver';

export const locations: Location[] = (locationsFile as unknown as { locations: Location[] }).locations;

const files = import.meta.glob<{ source: string; staleAfterMinutes: number; data: unknown }>(
  ['../../../data/weather/*.json', '../../../data/udot/*.json'],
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
