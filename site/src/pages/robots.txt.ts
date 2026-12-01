// Static endpoint: robots.txt pointing crawlers at the sitemap on the configured site URL.
import type { APIContext } from 'astro';

export function GET({ site }: APIContext) {
  const base = (site?.href ?? 'https://goupcanyon.com/').replace(/\/$/, '');
  return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`, { headers: { 'Content-Type': 'text/plain' } });
}
