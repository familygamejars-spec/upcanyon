// Build-time data access. Everything is read from /data at the repo root.
import type { Location, Stored, WeatherData } from '../../../collectors/lib/types.ts';
import locationsFile from '../../../data/locations.json';

export type { Location, Stored, WeatherData };

export const TIME_ZONE = 'America/Denver';

export const locations: Location[] = (locationsFile as { locations: Location[] }).locations;

const weatherFiles = import.meta.glob<Stored<WeatherData>>('../../../data/weather/*.json', {
  eager: true,
  import: 'default',
});

export function getWeather(slug: string): Stored<WeatherData> | null {
  for (const [path, value] of Object.entries(weatherFiles)) {
    if (path.endsWith(`/${slug}.json`)) return value;
  }
  return null;
}

export function getLocation(slug: string): Location | undefined {
  return locations.find((l) => l.slug === slug);
}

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
