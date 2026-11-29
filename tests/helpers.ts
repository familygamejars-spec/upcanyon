import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Location, Stored, WeatherData } from '../collectors/lib/types.ts';

const DATA = join(import.meta.dirname, '..', 'data');

export const locations: Location[] = JSON.parse(readFileSync(join(DATA, 'locations.json'), 'utf8')).locations;

export function weather(slug: string): Stored<WeatherData> {
  return JSON.parse(readFileSync(join(DATA, 'weather', `${slug}.json`), 'utf8'));
}
