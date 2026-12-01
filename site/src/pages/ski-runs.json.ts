// Ski runs + lifts for the 3D map's "Ski runs and lifts" layer (data/osm/ski.json, OpenStreetMap, ODbL).
// Its own file, fetched by the map only when the layer is on, so /map-data.json stays small.
// Compact format (~4x smaller): [kind 'r'|'l', type, name, resortId, x0, y0, dx1, dy1, ...] where
// x/y are lon/lat x 1e5 as integers, each point after the first stored as the change from the last.
// Decoded in site/src/scripts/live-map.ts (decodeSkiWays).
import type { APIRoute } from 'astro';
import { skiWays } from '../lib/data';

export const GET: APIRoute = () => {
  const rows = skiWays().map((w) => {
    let px = 0, py = 0;
    const pts: number[] = [];
    for (const [lon, lat] of w.line) {
      const x = Math.round(lon * 1e5), y = Math.round(lat * 1e5);
      pts.push(x - px, y - py);
      px = x; py = y;
    }
    return [w.kind === 'lift' ? 'l' : 'r', w.type, w.name, w.resort, ...pts];
  });
  return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
};
