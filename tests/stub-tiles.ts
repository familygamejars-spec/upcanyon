// Keep automated tests off other people's tile servers (NOAA nowCOAST rate-limited us while the
// map was being built). Imagery/radar/snow images get a transparent PNG, terrain gets a flat
// sea-level tile, and service metadata (ArcGIS ?f=json) gets a minimal stand-in.
// The screenshot test does NOT use this: it loads the real map once, for review.
import type { Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';

export function png(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgba).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const CLEAR = png(1, 1, [0, 0, 0, 0]);
const SEA_LEVEL = png(256, 256, [128, 0, 0, 255]); // terrarium: (R*256 + G + B/256) - 32768 = 0 m
const ARCGIS_META = {
  currentVersion: 11, singleFusedMapCache: false, spatialReference: { wkid: 4326 },
  fullExtent: { xmin: -180, ymin: -90, xmax: 180, ymax: 90, spatialReference: { wkid: 4326 } },
  copyrightText: 'test stub',
};

const HOSTS = /^https:\/\/(nowcoast\.noaa\.gov|mapservices\.weather\.noaa\.gov|services\.arcgisonline\.com|s3\.amazonaws\.com\/elevation-tiles-prod|tile\.openstreetmap\.org|basemap\.nationalmap\.gov|www\.udottraffic\.utah\.gov\/map\/Cctv|511\.idaho\.gov\/map\/Cctv|api\.tomtom\.com)\//;

export async function stubMapTiles(page: Page) {
  await page.route(HOSTS, (route) => {
    const url = route.request().url();
    if (/[?&]f=p?json/.test(url)) return route.fulfill({ json: ARCGIS_META });
    if (url.includes('elevation-tiles-prod')) return route.fulfill({ body: SEA_LEVEL, contentType: 'image/png' });
    return route.fulfill({ body: CLEAR, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' } });
  });
}
