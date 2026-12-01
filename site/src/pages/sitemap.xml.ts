// Static endpoint: sitemap of every public page, using the configured site URL (SITE_URL).
import type { APIContext } from 'astro';
import { locations, liveWalls } from '../lib/data';

export function GET({ site }: APIContext) {
  const base = (site?.href ?? 'https://goupcanyon.com/').replace(/\/$/, '');
  const paths = [
    '/',
    '/cams/',
    '/incidents/',
    '/traction-checker/',
    '/live/',
    '/passes/',
    '/sources/',
    '/privacy/',
    '/disclosure/',
    ...locations.map((l) => `/${l.slug}/`),
    ...liveWalls().map((w) => `/live/${w.id}/`),
  ];
  const urls = paths.map((p) => `  <url><loc>${base}${p}</loc></url>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
}
