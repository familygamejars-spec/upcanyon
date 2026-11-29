// Everything the 3D Live Map draws, built from /data at build time (one small file instead of
// shipping the full UDOT feeds to every visitor). Rebuilt on every data refresh deploy.
import type { APIRoute } from 'astro';
import { mapData } from '../lib/data';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(mapData()), { headers: { 'Content-Type': 'application/json' } });
