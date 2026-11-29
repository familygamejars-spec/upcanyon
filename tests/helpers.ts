import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Location, Meta, Stored, WeatherData } from '../collectors/lib/types.ts';

const DATA = join(import.meta.dirname, '..', 'data');
const read = (rel: string) => JSON.parse(readFileSync(join(DATA, rel), 'utf8'));

export const locations: Location[] = read('locations.json').locations;

/** A data file merged with its data/meta.json timing, the same way the site reads it. */
export function stored<T>(rel: string): Stored<T> {
  const file = read(rel);
  const m = (read('meta.json') as Meta)[rel];
  return {
    source: file.source,
    staleAfterMinutes: m?.staleAfterMinutes ?? file.staleAfterMinutes,
    updatedAt: m?.updatedAt ?? '',
    lastAttemptAt: m?.lastAttemptAt ?? '',
    lastError: m?.lastError ?? null,
    data: file.data,
  };
}

export const weather = (slug: string) => stored<WeatherData>(`weather/${slug}.json`);
