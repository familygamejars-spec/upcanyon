// Read/write generated JSON in /data, always keeping the last good copy.
//
// - A failed collector run never wipes data: it keeps the old file and only records
//   the error in data/meta.json, so the site can show a "data may be stale" badge.
// - A data file is only rewritten when its data actually changed. Timing ("updated at",
//   "last attempt", errors) lives in data/meta.json, one small file. This keeps the
//   git history small even though the collectors commit every 10 minutes.
// - Error messages are scrubbed of API keys before they are saved (the repo is public).

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatasetMeta, Meta } from './types.ts';

export const DATA_DIR = process.env.DATA_DIR
  ? resolve(process.env.DATA_DIR)
  : resolve(dirname(fileURLToPath(import.meta.url)), '../../data');

export const dataPath = (rel: string) => join(DATA_DIR, rel);

const META = 'meta.json';

/** On-disk shape of a generated data file. Timing is in meta.json. */
export interface DataFile<T> {
  source: string;
  staleAfterMinutes: number;
  data: T;
}

export async function readJson<T>(rel: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(dataPath(rel), 'utf8')) as T;
  } catch (err: any) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

/** Write atomically (temp file + rename) so a crash never leaves half a file. */
export async function writeJson(rel: string, value: unknown): Promise<void> {
  const path = dataPath(rel);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n');
  await rename(tmp, path);
}

/** Remove secrets from text that may be saved or logged. */
export function redact(text: string): string {
  return text
    .replace(/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s"']+/gi, '$1REDACTED')
    .replace(new RegExp(
      [process.env.UDOT_API_KEY, process.env.IDAHO_511_API_KEY?.trim(), process.env.TOMTOM_API_KEY, process.env.CESIUM_ION_TOKEN]
        .filter((v): v is string => !!v && v.length >= 8)
        .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|') || '(?!)',
      'g',
    ), 'REDACTED');
}

let metaCache: Meta | null = null;
async function loadMeta(): Promise<Meta> {
  metaCache ??= (await readJson<Meta>(META)) ?? {};
  return metaCache;
}
/** Write meta.json. Call once at the end of a run (run-all does this). */
export async function flushMeta(): Promise<void> {
  if (metaCache) await writeJson(META, sortKeys(metaCache));
}
function sortKeys<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))) as T;
}

export async function getMeta(rel: string): Promise<DatasetMeta | undefined> {
  return (await loadMeta())[rel];
}

/**
 * Save fresh data. Refuses empty data unless `allowEmpty` (e.g. "no plows out right now"
 * is a real answer; "no forecast" is not). Only rewrites the file if the data changed.
 * Returns true if the file changed.
 */
export async function saveGood<T>(
  rel: string,
  source: string,
  data: T,
  staleAfterMinutes: number,
  opts: { allowEmpty?: boolean } = {},
): Promise<boolean> {
  const empty = data == null || (Array.isArray(data) && data.length === 0);
  if (empty && !opts.allowEmpty) throw new Error(`Refusing to save empty data to ${rel}`);

  const now = new Date().toISOString();
  const prev = await readJson<DataFile<T>>(rel);
  const changed =
    !prev ||
    prev.source !== source ||
    prev.staleAfterMinutes !== staleAfterMinutes ||
    JSON.stringify(prev.data) !== JSON.stringify(data);
  if (changed) await writeJson(rel, { source, staleAfterMinutes, data } satisfies DataFile<T>);

  const meta = await loadMeta();
  meta[rel] = {
    source,
    updatedAt: now,
    lastAttemptAt: now,
    lastError: null,
    changedAt: changed ? now : (meta[rel]?.changedAt ?? now),
    staleAfterMinutes,
  };
  return changed;
}

/**
 * Record a failed attempt. Keeps the previous data file untouched.
 * If there was never any good data, only the error is recorded (the page shows "no data yet").
 */
export async function saveFailure(rel: string, source: string, error: unknown, staleAfterMinutes: number): Promise<void> {
  const now = new Date().toISOString();
  const meta = await loadMeta();
  const prev = meta[rel];
  meta[rel] = {
    source,
    updatedAt: prev?.updatedAt ?? '',
    lastAttemptAt: now,
    lastError: redact(error instanceof Error ? error.message : String(error)),
    changedAt: prev?.changedAt ?? '',
    staleAfterMinutes,
  };
}

/** Minutes since this dataset was last attempted (Infinity if never). */
export async function minutesSinceAttempt(rel: string): Promise<number> {
  const m = await getMeta(rel);
  return m?.lastAttemptAt ? (Date.now() - Date.parse(m.lastAttemptAt)) / 60000 : Infinity;
}
