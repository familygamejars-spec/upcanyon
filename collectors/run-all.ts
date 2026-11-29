// Runs every collector. Exits non-zero only if ALL of them fail,
// so one broken source never blocks the others (or the deploy).
// Writes data/status.json with the outcome of each collector.

import { writeJson } from './lib/store.ts';
import * as nwsWeather from './nws-weather.ts';
import type { CollectorResult } from './nws-weather.ts';

// Add new collectors here (udot.ts in build step 3, extras.ts in step 7).
const collectors: { name: string; run: () => Promise<CollectorResult> }[] = [
  { name: 'nws-weather', run: nwsWeather.run },
];

const only = process.argv[2]; // optional: run one collector by name
const results: (CollectorResult & { crashed?: boolean })[] = [];

for (const c of collectors) {
  if (only && c.name !== only) continue;
  console.log(`> ${c.name}`);
  try {
    results.push(await c.run());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  CRASH ${msg}`);
    results.push({ name: c.name, ok: 0, failed: 1, errors: [msg], crashed: true });
  }
}

await writeJson('status.json', { ranAt: new Date().toISOString(), results });

const allFailed = results.length > 0 && results.every((r) => r.ok === 0);
console.log(results.map((r) => `${r.name}: ${r.ok} ok, ${r.failed} failed`).join('\n'));
process.exit(allFailed ? 1 : 0);
