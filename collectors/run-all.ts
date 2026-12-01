// Runs every collector that is due. Exits non-zero only if ALL of them fail,
// so one broken source never blocks the others (or the deploy).
//
// collect.yml calls this every 10 minutes. Each collector decides from data/meta.json
// whether it's due, so a late or skipped GitHub run doesn't throw the schedule off:
//   udot          every run (10 min); cameras + weather stations hourly
//   idaho         every run (10 min); cameras hourly
//   nws-weather   every 30 min
//   extras        every 30 min (WFIGS fire perimeters, avalanche.org danger)
//   osm-ski       weekly (OpenStreetMap ski runs + lifts)
//
// Usage: node collectors/run-all.ts [collector-name] [--force]

import { readFile } from 'node:fs/promises';
import { dataPath, flushMeta, minutesSinceAttempt } from './lib/store.ts';
import type { Location } from './lib/types.ts';
import * as nwsWeather from './nws-weather.ts';
import * as udot from './udot.ts';
import * as idaho from './idaho.ts';
import * as extras from './extras.ts';
import * as osmSki from './osm-ski.ts';

interface Result { name: string; ok: number; failed: number; skipped?: boolean; errors: string[]; warnings?: string[] }

const args = process.argv.slice(2);
const force = args.includes('--force') || process.env.FORCE === '1';
const only = args.find((a) => !a.startsWith('--'));

async function weatherDue(): Promise<boolean> {
  const locations: Location[] = JSON.parse(await readFile(dataPath('locations.json'), 'utf8')).locations;
  // Run if any location's weather was last tried 25+ minutes ago (or never).
  for (const l of locations) if ((await minutesSinceAttempt(`weather/${l.slug}.json`)) >= 25) return true;
  return false;
}

// Add new collectors here.
const collectors: { name: string; due: () => Promise<boolean>; run: () => Promise<Result> }[] = [
  { name: 'udot', due: async () => true, run: () => udot.run({ force }) },
  { name: 'idaho', due: async () => true, run: () => idaho.run({ force }) },
  { name: 'nws-weather', due: weatherDue, run: nwsWeather.run },
  { name: 'extras', due: extras.due, run: () => extras.run({ force }) },
  { name: 'osm-ski', due: osmSki.due, run: () => osmSki.run({ force }) },
];

const results: Result[] = [];
for (const c of collectors) {
  if (only && c.name !== only) continue;
  if (!force && !(await c.due())) {
    console.log(`> ${c.name}: not due yet`);
    continue;
  }
  console.log(`> ${c.name}`);
  try {
    results.push(await c.run());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  CRASH ${msg}`);
    results.push({ name: c.name, ok: 0, failed: 1, errors: [msg] });
  }
}

await flushMeta();

const ran = results.filter((r) => !r.skipped);
const allFailed = ran.length > 0 && ran.every((r) => r.ok === 0);
for (const r of results) console.log(`${r.name}: ${r.skipped ? 'skipped' : `${r.ok} ok, ${r.failed} failed`}`);
process.exit(allFailed ? 1 : 0);
