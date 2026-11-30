import { expect, test } from '@playwright/test';
import { classifyIdahoRoad } from '../collectors/idaho.ts';

test('Idaho winter-road status reading', () => {
  expect(classifyIdahoRoad('Dry', [])).toBe('open');
  expect(classifyIdahoRoad('Wet', ['Animals on Roadway', 'Rock Fall'])).toBe('open'); // hazards are notes
  expect(classifyIdahoRoad('Icy Patches', [])).toBe('caution');
  expect(classifyIdahoRoad('Slush', [])).toBe('caution');
  expect(classifyIdahoRoad('Snow Covered', [])).toBe('caution');
  expect(classifyIdahoRoad('Dry', ['Chains Required'])).toBe('traction');
  expect(classifyIdahoRoad('Closed', [])).toBe('closed');
  expect(classifyIdahoRoad('Dry', ['Road Closed'])).toBe('closed');
  expect(classifyIdahoRoad('No Report', [])).toBe('unknown');
});
