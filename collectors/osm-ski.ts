// Ski runs and lifts for every resort in data/resorts.json, from OpenStreetMap via the Overpass API.
//   way["piste:type"="downhill"]   -> runs, colored by piste:difficulty
//   way["aerialway"=<lift types>]  -> lifts (chairs, gondolas, surface lifts)
// ONE query a week covering a ~13 x 13 km box around every resort: runs barely change and Overpass
// is a free shared server that asks automated users to stay light. Output: data/osm/ski.json.
// License: OpenStreetMap data is ODbL. The map credits "© OpenStreetMap contributors"; this extract
// is a derived database, so it stays available under the ODbL (the repo is public). See SOURCES.md.
// We never copy resort trail-map images; resorts get a link to their own trail map instead.

import { readFile } from 'node:fs/promises';
import { getJson } from './lib/http.ts';
import { dataPath, minutesSinceAttempt, saveFailure, saveGood } from './lib/store.ts';
import type { SkiWay } from './lib/types.ts';

const REL = 'osm/ski.json';
const SOURCE = 'OpenStreetMap contributors (ODbL), via Overpass API';
const EVERY_MIN = 7 * 24 * 60;
const STALE_MIN = 21 * 24 * 60;
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const LIFTS = new Set(['chair_lift', 'gondola', 'cable_car', 'mixed_lift', 'drag_lift', 't-bar', 'j-bar', 'platter', 'rope_tow', 'magic_carpet']);
const DIFFICULTY = new Set(['novice', 'easy', 'intermediate', 'advanced', 'expert', 'freeride', 'extreme']);

export interface CollectorResult { name: string; ok: number; failed: number; skipped?: boolean; errors: string[]; warnings: string[] }

const round = (n: number) => Math.round(n * 1e5) / 1e5;

/** Keep a point only if it's ~25 m or more from the last kept one (always keep the ends). */
function thin(geom: { lat: number; lon: number }[]): [number, number][] {
  const out: [number, number][] = [];
  geom.forEach((g, i) => {
    const last = out[out.length - 1];
    const far = !last || Math.abs(last[0] - g.lon) > 0.0003 || Math.abs(last[1] - g.lat) > 0.00023;
    if (far || i === geom.length - 1) out.push([round(g.lon), round(g.lat)]);
  });
  return out;
}

export async function due(): Promise<boolean> {
  return (await minutesSinceAttempt(REL)) >= EVERY_MIN;
}

export async function run(opts: { force?: boolean } = {}): Promise<CollectorResult> {
  const result: CollectorResult = { name: 'osm-ski', ok: 0, failed: 0, errors: [], warnings: [] };
  if (!opts.force && !(await due())) return { ...result, skipped: true };
  const resorts: { id: string; name: string; lat: number; lon: number }[] =
    JSON.parse(await readFile(dataPath('resorts.json'), 'utf8')).resorts;
  const ways = new Map<number, SkiWay>();
  const boxOf = (r: { lat: number; lon: number }) =>
    [r.lat - 0.06, r.lon - 0.08, r.lat + 0.06, r.lon + 0.08].map((n) => n.toFixed(3)).join(',');
  /** Which resort a way belongs to: the one whose box holds its first point, else the nearest. */
  const resortFor = (lon: number, lat: number) =>
    resorts.reduce((best, r) => (Math.hypot(r.lon - lon, r.lat - lat) < Math.hypot(best.lon - lon, best.lat - lat) ? r : best)).id;
  try {
    const q = `[out:json][timeout:180];(${resorts.map((r) => `way[~"^(piste:type|aerialway)$"~"."](${boxOf(r)});`).join('')});out tags geom;`;
    const raw = await getJson<any>(`${OVERPASS}?data=${encodeURIComponent(q)}`, { timeoutMs: 200000, retries: 2 });
    if (!Array.isArray(raw?.elements)) throw new Error('Overpass: no elements list in the response');
    {
      for (const e of raw.elements) {
        const t = e.tags ?? {};
        if (ways.has(e.id) || !Array.isArray(e.geometry) || e.geometry.length < 2) continue;
        const isRun = t['piste:type'] === 'downhill' && t.area !== 'yes';
        const isLift = LIFTS.has(t.aerialway);
        if (!isRun && !isLift) continue;
        const line = thin(e.geometry);
        if (line.length < 2) continue;
        ways.set(e.id, {
          id: e.id,
          kind: isLift ? 'lift' : 'run',
          type: isLift ? t.aerialway : DIFFICULTY.has(t['piste:difficulty']) ? t['piste:difficulty'] : '',
          name: String(t['piste:name'] ?? t.name ?? '').trim(),
          resort: resortFor(e.geometry[0].lon, e.geometry[0].lat),
          line,
        });
      }
    }
    // A near-empty answer means something broke upstream: keep last week's map instead.
    if (ways.size < 500) throw new Error(`Overpass returned only ${ways.size} runs + lifts; keeping the previous data`);
    const rows = [...ways.values()].sort((a, b) => a.id - b.id);
    const changed = await saveGood(REL, SOURCE, rows, STALE_MIN);
    console.log(`  ${REL}: ${rows.length} runs + lifts ${changed ? '(changed)' : '(same)'}`);
    result.ok++;
  } catch (err) {
    await saveFailure(REL, SOURCE, err, STALE_MIN);
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  FAIL ${REL}: ${msg}`);
    result.failed++;
    result.errors.push(msg);
  }
  return result;
}
