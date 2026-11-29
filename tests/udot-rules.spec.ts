// Collector rules that decide what the site says about roads. No browser needed.
import { expect, test } from '@playwright/test';
import { classifyRoad, isNoiseSign } from '../collectors/udot.ts';
import { redact } from '../collectors/lib/store.ts';

test.describe('road status classification', () => {
  const cases: [string, string, string][] = [
    ['none', 'Dry', 'open'],
    ['none', 'wet', 'open'],
    ['none', 'patchy snow', 'caution'],
    ['none', 'Snow Packed', 'caution'],
    ['none', 'Icy', 'caution'],
    ['Road Closed', 'Dry', 'closed'],
    ['none', 'Closed', 'closed'],
    ['Traction Law in Effect', 'snow', 'traction'],
    ['Chains Required', 'snow', 'traction'],
    ['4WD/AWD or chains required', 'snow', 'traction'],
    ['High wind warning', 'Dry', 'caution'],
    ['', '', 'unknown'],
  ];
  for (const [restriction, condition, want] of cases) {
    test(`"${restriction}" + "${condition}" -> ${want}`, () => {
      expect(classifyRoad(restriction, condition)).toBe(want);
    });
  }
});

test('travel-time, speed-limit and blank signs are dropped; real messages kept', () => {
  expect(isNoiseSign(['NO_MESSAGE'])).toBe(true);
  expect(isNoiseSign(['65'])).toBe(true);
  expect(isNoiseSign(['TIME TO\nPG BLVD\t8min\nTIMP HWY\t15min'])).toBe(true);
  expect(isNoiseSign([])).toBe(true);
  expect(isNoiseSign(['CRASH AHEAD\nRIGHT LANE CLOSED'])).toBe(false);
  expect(isNoiseSign(['TRACTION LAW\nIN EFFECT'])).toBe(false);
  expect(isNoiseSign(['ROADWORK 5 MILE AHEAD', 'ROADWORK ONE WAY FLAGGING'])).toBe(false);
});

test('API keys are scrubbed from saved error messages', () => {
  expect(redact('HTTP 500 for https://www.udottraffic.utah.gov/api/v2/get/event?key=abc123secret&format=json'))
    .toBe('HTTP 500 for https://www.udottraffic.utah.gov/api/v2/get/event?key=REDACTED&format=json');
});

test('no API key is stored in committed data', async () => {
  const { readFileSync } = await import('node:fs');
  const meta = readFileSync(new URL('../data/meta.json', import.meta.url), 'utf8');
  expect(meta).not.toMatch(/key=(?!REDACTED)[A-Za-z0-9]/);
  if (process.env.UDOT_API_KEY) expect(meta).not.toContain(process.env.UDOT_API_KEY);
});
