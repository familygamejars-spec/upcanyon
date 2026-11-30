import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const script = new URL('../scripts/add-webcam.ts', import.meta.url).pathname;
const base = ['--location', 'big-cottonwood-canyon', '--name', 'Test Cam', '--shows', 'base area', '--kind', 'page',
  '--url', 'https://example.com/cams', '--source-name', 'Example Resort', '--source-url', 'https://example.com/', '--permission', 'pending'];

function run(args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'webcams-'));
  const file = join(dir, 'webcams.json');
  copyFileSync(new URL('../data/webcams.json', import.meta.url), file);
  try {
    const out = execFileSync('node', [script, ...args], { env: { ...process.env, WEBCAMS_FILE: file }, encoding: 'utf8', stdio: 'pipe' });
    return { ok: true, out, file: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (e: any) {
    return { ok: false, out: String(e.stderr), file: JSON.parse(readFileSync(file, 'utf8')) };
  }
}

test.describe('scripts/add-webcam.ts', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', 'node script, once is enough'));

  test('adds a valid camera with today\'s date and a made-up id', () => {
    const r = run(base);
    expect(r.ok, r.out).toBe(true);
    const cam = r.file.webcams.at(-1);
    expect(cam).toMatchObject({ id: 'big-cottonwood-canyon-test-cam', location: 'big-cottonwood-canyon', kind: 'page', permission: 'pending' });
    expect(cam.addedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  for (const [why, args, msg] of [
    ['unknown location', ['--location', 'nowhere'], /unknown --location/],
    ['bad permission', ['--permission', 'maybe'], /--permission must be/],
    ['bad kind', ['--kind', 'gif'], /--kind must be/],
    ['http url', ['--url', 'http://example.com/cams'], /https/],
    ['duplicate id', ['--id', 'brighton-parking-live'], /already exists/],
  ] as const) {
    test(`rejects ${why} and leaves the file alone`, () => {
      const before = JSON.parse(readFileSync(new URL('../data/webcams.json', import.meta.url), 'utf8')).webcams.length;
      const a = [...base];
      for (let i = 0; i < args.length; i += 2) {
        const k = a.indexOf(args[i]);
        if (k >= 0) a[k + 1] = args[i + 1]; else a.push(args[i], args[i + 1]);
      }
      const r = run(a);
      expect(r.ok).toBe(false);
      expect(r.out).toMatch(msg);
      expect(r.file.webcams.length).toBe(before);
    });
  }
});
