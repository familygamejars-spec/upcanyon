// Read/write generated JSON in /data, always keeping the last good copy.
// A failed collector run never wipes data: it keeps the old `data`, and only
// records the error and attempt time, so the site can show a "may be stale" badge.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Stored } from './types.ts';

export const DATA_DIR = process.env.DATA_DIR
  ? resolve(process.env.DATA_DIR)
  : resolve(dirname(fileURLToPath(import.meta.url)), '../../data');

export const dataPath = (rel: string) => join(DATA_DIR, rel);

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

/** Save fresh data. Refuses empty data so a bad response can't blank a page. */
export async function saveGood<T>(
  rel: string,
  source: string,
  data: T,
  staleAfterMinutes: number,
): Promise<void> {
  if (data == null || (Array.isArray(data) && data.length === 0)) {
    throw new Error(`Refusing to save empty data to ${rel}`);
  }
  const now = new Date().toISOString();
  const stored: Stored<T> = {
    source,
    updatedAt: now,
    lastAttemptAt: now,
    lastError: null,
    staleAfterMinutes,
    data,
  };
  await writeJson(rel, stored);
}

/**
 * Record a failed attempt. Keeps the previous data untouched.
 * If there was never any good data, nothing is written (the page shows "no data yet").
 */
export async function saveFailure(rel: string, error: unknown): Promise<void> {
  const prev = await readJson<Stored<unknown>>(rel);
  if (!prev) return;
  prev.lastAttemptAt = new Date().toISOString();
  prev.lastError = error instanceof Error ? error.message : String(error);
  await writeJson(rel, prev);
}
