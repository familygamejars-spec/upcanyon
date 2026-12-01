// Polite fetch for every collector:
// - an identifying User-Agent with a contact email (CONTACT_EMAIL env var)
// - a minimum gap between calls to the same host (per-host rate limit)
// - retries with backoff on network errors, 429 and 5xx, honouring Retry-After
// - a timeout on every request

import { redact } from './store.ts';

const CONTACT = process.env.CONTACT_EMAIL || 'contact@example.com';
export const USER_AGENT = `UpCanyon/0.1 (+https://goupcanyon.com; ${CONTACT})`;

/** Minimum milliseconds between requests per host. UDOT allows 10 calls / 60 s; we use 1 per 7 s. */
const HOST_GAP_MS: Record<string, number> = {
  'api.weather.gov': 1000,
  'www.udottraffic.utah.gov': 7000,
  'udottraffic.utah.gov': 7000,
  '511.idaho.gov': 7000, // Idaho 511: also 10 calls / 60 s
  'overpass-api.de': 5000, // OpenStreetMap Overpass: shared free server, keep it gentle
};
const DEFAULT_GAP_MS = 1000;

const lastCall = new Map<string, number>();
// Serialise calls per host so concurrent callers still respect the gap.
const queues = new Map<string, Promise<unknown>>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface FetchOptions {
  headers?: Record<string, string>;
  retries?: number;
  timeoutMs?: number;
}

export class HttpError extends Error {
  status: number;
  url: string;
  constructor(status: number, url: string, body: string) {
    // URLs can carry API keys (UDOT uses ?key=), so scrub before the message is stored or logged.
    super(redact(`HTTP ${status} for ${url}${body ? `: ${body.slice(0, 200)}` : ''}`));
    this.status = status;
    this.url = redact(url);
  }
}

async function waitForSlot(host: string): Promise<void> {
  const gap = HOST_GAP_MS[host] ?? DEFAULT_GAP_MS;
  const wait = (lastCall.get(host) ?? 0) + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall.set(host, Date.now());
}

function retryAfterMs(res: Response): number | null {
  const h = res.headers.get('retry-after');
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs)) return secs * 1000;
  const date = Date.parse(h);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

async function doFetch(url: string, opts: FetchOptions): Promise<Response> {
  const host = new URL(url).host;
  const retries = opts.retries ?? 3;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await waitForSlot(host);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...opts.headers },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
      });
      if (res.ok) return res;
      const body = await res.text().catch(() => '');
      lastErr = new HttpError(res.status, url, body);
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === retries) throw lastErr;
      await sleep(retryAfterMs(res) ?? 2000 * 2 ** attempt);
    } catch (err) {
      lastErr = err;
      if (err instanceof HttpError && !(err.status === 429 || err.status >= 500)) throw err;
      if (attempt === retries) break;
      await sleep(2000 * 2 ** attempt);
    }
  }
  if (lastErr instanceof HttpError) throw lastErr;
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw new Error(redact(`${msg} (${new URL(url).host}${new URL(url).pathname})`));
}

/** Fetch a URL politely. Calls to the same host run one at a time with the host's gap. */
export function politeFetch(url: string, opts: FetchOptions = {}): Promise<Response> {
  const host = new URL(url).host;
  const prev = queues.get(host) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => doFetch(url, opts));
  queues.set(host, next);
  return next;
}

export async function getJson<T = any>(url: string, opts: FetchOptions = {}): Promise<T> {
  const res = await politeFetch(url, opts);
  return (await res.json()) as T;
}
