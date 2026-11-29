// Unit checks for the NWS collector's map helpers (no browser needed).
import { expect, test } from '@playwright/test';
import { simplify, snowInWindow } from '../collectors/nws-weather.ts';

test.describe('snowInWindow', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const values = [
    { validTime: '2026-12-01T06:00:00+00:00/PT12H', value: 50.8 }, // 2", half of it after `now`
    { validTime: '2026-12-01T18:00:00+00:00/PT6H', value: 25.4 }, // 1"
    { validTime: '2026-12-02T00:00:00+00:00/P1D', value: 50.8 }, // 2" over 24 h
    { validTime: '2026-12-03T12:00:00+00:00/PT6H', value: null },
  ];
  test('prorates intervals that straddle now and the window end', () => {
    expect(snowInWindow(values, now, 24)).toBe(3); // 1 + 1 + half of 2
    expect(snowInWindow(values, now, 48)).toBe(4);
  });
  test('zero when nothing is forecast', () => {
    expect(snowInWindow([{ validTime: '2026-12-01T12:00:00+00:00/PT6H', value: 0 }], now, 24)).toBe(0);
  });
});

test('simplify keeps closed rings closed and drops collinear points', () => {
  const ring: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5], [0, 0]];
  const out = simplify(ring);
  expect(out.length).toBe(5); // 4 corners + closing point
  expect(out[0]).toEqual(out[out.length - 1]);
});
