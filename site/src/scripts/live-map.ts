// 3D Live Map (home page). CesiumJS is self-hosted at /cesium (see scripts/copy-cesium.mjs) and
// loaded on demand, so the text on the page shows up first and phones that can't run WebGL still
// get the plain-text status list under the map.
//
// Keyless by default:
//   imagery  Esri World Imagery (satellite) or OpenStreetMap (streets)
//   terrain  Mapzen Terrain Tiles on AWS Open Data (terrarium PNGs), decoded in the browser
//   radar    NOAA nowCOAST WMS, past 2 hours
//   snow     NOAA WPC chance of 4+ inches, day 1/2/3
//   lightning NOAA nowCOAST strike density, latest 15 minutes (one image)
//   traffic  TomTom flow tiles, only when TOMTOM_API_KEY was set at build (off by default)
// Everything else comes from /map-data.json, built from /data at deploy time.
// With a Cesium ion token (CESIUM_ION_TOKEN at build), ion world terrain and Google Photorealistic
// 3D Tiles become available. Off by default.

import type * as CesiumNS from 'cesium';
import { decodePolyline } from '../lib/polyline';
import type { MapData } from '../lib/data';

type C = typeof CesiumNS;
type LayerId = 'pins' | 'resorts' | 'roads' | 'radar' | 'snow' | 'alerts' | 'cams' | 'plows' | 'incidents' | 'signs'
  | 'wind' | 'lightning' | 'fires' | 'avalanche' | 'skiruns' | 'traffic';
type Pin = MapData['pins'][number];
type Road = MapData['roads'][number];
type Cam = MapData['cams'][number];
type Plow = MapData['plows'][number];
type Incident = MapData['incidents'][number];
type Sign = MapData['signs'][number];
type Alert = MapData['alerts'][number];
type Resort = MapData['resorts'][number];
type Wind = MapData['wind'][number];
type Fire = MapData['fires'][number];
type Avy = MapData['avalanche'][number];
type SkiWay = { id: number; kind: 'run' | 'lift'; type: string; name: string; resort: string; line: [number, number][] };
type Picked =
  | { kind: 'pin'; item: Pin }
  | { kind: 'road'; item: Road }
  | { kind: 'cam'; item: Cam }
  | { kind: 'plow'; item: Plow }
  | { kind: 'incident'; item: Incident }
  | { kind: 'sign'; item: Sign }
  | { kind: 'alert'; item: Alert }
  | { kind: 'resort'; item: Resort }
  | { kind: 'wind'; item: Wind }
  | { kind: 'fire'; item: Fire }
  | { kind: 'avalanche'; item: Avy }
  | { kind: 'skiway'; item: SkiWay };

type PresetName = 'ski' | 'roads';
export const PRESETS: Record<PresetName, LayerId[]> = {
  ski: ['pins', 'resorts', 'skiruns', 'radar', 'snow', 'alerts'],
  roads: ['pins', 'roads', 'cams', 'plows', 'incidents', 'signs', 'alerts', 'traffic'],
};
// 'traffic' only has a toggle when a TomTom key was set at build; missing toggles count as off.
const ALL_LAYERS: LayerId[] = ['pins', 'resorts', 'roads', 'radar', 'snow', 'alerts', 'cams', 'plows', 'incidents', 'signs', 'wind', 'lightning', 'fires', 'avalanche', 'skiruns', 'traffic'];

const narrow = matchMedia('(max-width: 640px)').matches;
const VIEWS = narrow
  ? {
      // Phones (tall screens): look north up the Wasatch Front so the pins spread top to bottom,
      // Provo at the bottom, Ogden Valley at the top.
      home: { lon: -111.64, lat: 40.2, height: 44000, heading: 0, pitch: -40 },
      storm: { lon: -111.74, lat: 40.33, height: 19000, heading: 0, pitch: -38 },
    }
  : {
      // Over the Salt Lake valley looking northeast: Cottonwoods and Park City in front,
      // Ogden Valley up the Front on the left, Provo Canyon on the right.
      home: { lon: -112.27, lat: 40.11, height: 34000, heading: 40, pitch: -27 },
      // Storm mode: closer, on the canyons.
      storm: { lon: -111.97, lat: 40.47, height: 13000, heading: 82, pitch: -27 },
    };

const LEVEL_COLOR: Record<string, string> = {
  closed: '#dc2626',
  traction: '#f59e0b',
  caution: '#facc15',
  open: '#16a34a',
  unknown: '#94a3b8',
};
const LEVEL_SHORT: Record<string, string> = {
  closed: 'Closed', traction: 'Traction law', caution: 'Use caution', open: 'Open', unknown: 'No report',
};

const ESRI_IMAGERY = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
// Public domain US imagery. Esri's free terms may not cover an ad-supported site (see SOURCES.md),
// so this is the fallback default if ads are turned on.
const USGS_IMAGERY = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer';
const ESRI_PLACES = 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer';
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const RADAR_WMS = 'https://nowcoast.noaa.gov/geoserver/observations/weather_radar/wms';
const LIGHTNING_WMS = 'https://nowcoast.noaa.gov/geoserver/observations/lightning_detection/wms';
const TOMTOM_FLOW = 'https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png';
const WPC_WINTER = 'https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip/MapServer';
/** WPC layer ids: chance of at least 4 inches of snow on day 1, 2, 3. */
const WPC_DAY_LAYER: Record<string, string> = { '1': '1', '2': '6', '3': '11' };

const root = document.getElementById('live-map') as HTMLElement;
const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;

// ---------- small helpers ----------

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ago(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} days ago`;
}

const clock = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit' }).format(d);

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(s);
  });
}

function loadCss(href: string) {
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  document.head.append(l);
}

// ---------- keyless 3D terrain (terrarium tiles) ----------

function terrariumTerrain(Cesium: C): CesiumNS.TerrainProvider {
  const SIZE = 65; // heightmap samples per tile edge
  const MAX_Z = 14; // deepest terrarium level we fetch; deeper tiles sample from it
  const cache = new Map<string, Promise<Float32Array | null>>();

  function decoded(z: number, x: number, y: number): Promise<Float32Array | null> {
    const key = `${z}/${x}/${y}`;
    let p = cache.get(key);
    if (!p) {
      p = fetch(`${TERRARIUM}/${key}.png`)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((b) => createImageBitmap(b))
        .then((bmp) => {
          const canvas = new OffscreenCanvas(256, 256);
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(bmp, 0, 0);
          const px = ctx.getImageData(0, 0, 256, 256).data;
          const h = new Float32Array(256 * 256);
          for (let i = 0; i < h.length; i++) h[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
          return h;
        })
        .catch(() => null);
      cache.set(key, p);
      if (cache.size > 400) cache.delete(cache.keys().next().value!);
    }
    return p;
  }

  return new Cesium.CustomHeightmapTerrainProvider({
    width: SIZE,
    height: SIZE,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    credit: 'Terrain: Mapzen Terrain Tiles on AWS (USGS 3DEP, SRTM, others)',
    callback: async (x: number, y: number, level: number) => {
      const z = Math.min(level, MAX_Z);
      const scale = 2 ** (level - z);
      const ax = Math.floor(x / scale), ay = Math.floor(y / scale);
      const ox = (x % scale) / scale, oy = (y % scale) / scale;
      const src = await decoded(z, ax, ay);
      const out = new Float32Array(SIZE * SIZE);
      if (!src) return out; // sea level beats a hole in the globe
      for (let j = 0; j < SIZE; j++) {
        const v = Math.min(255, (oy + j / (SIZE - 1) / scale) * 256);
        const v0 = Math.min(255, Math.floor(v)), v1 = Math.min(255, v0 + 1), fv = v - v0;
        for (let i = 0; i < SIZE; i++) {
          const u = Math.min(255, (ox + i / (SIZE - 1) / scale) * 256);
          const u0 = Math.min(255, Math.floor(u)), u1 = Math.min(255, u0 + 1), fu = u - u0;
          const a = src[v0 * 256 + u0], b = src[v0 * 256 + u1], c = src[v1 * 256 + u0], d = src[v1 * 256 + u1];
          out[j * SIZE + i] = (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
        }
      }
      return out;
    },
  });
}

// ---------- the map ----------

async function start() {
  const data: MapData = await fetch('/map-data.json').then((r) => r.json());
  const ionToken = root.dataset.ionToken ?? '';

  (window as any).CESIUM_BASE_URL = '/cesium/';
  loadCss('/cesium/Widgets/widgets.css');
  await loadScript('/cesium/Cesium.js');
  const Cesium = (window as any).Cesium as C;
  if (ionToken) Cesium.Ion.defaultAccessToken = ionToken;

  const terrainProvider = ionToken
    ? await Cesium.CesiumTerrainProvider.fromIonAssetId(1)
    : terrariumTerrain(Cesium);

  // Ads on -> no Esri (its free terms exclude ad-supported sites); USGS imagery is the base instead.
  const esriOk = root.dataset.esri === 'true';
  const viewer = new Cesium.Viewer($('#cesium'), {
    baseLayer: Cesium.ImageryLayer.fromProviderAsync(Cesium.ArcGisMapServerImageryProvider.fromUrl(esriOk ? ESRI_IMAGERY : USGS_IMAGERY), {}),
    terrainProvider,
    animation: false,
    timeline: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
    creditContainer: $('#map-credits'),
  });
  const scene = viewer.scene;
  scene.globe.enableLighting = false;
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.maximumScreenSpaceError = narrow ? 3 : 2;
  scene.fog.enabled = true;
  const ctl = scene.screenSpaceCameraController;
  ctl.minimumZoomDistance = 600;
  ctl.maximumZoomDistance = 400000;
  // Mouse: left-drag pans, wheel zooms, and RIGHT-drag (or Shift/Ctrl + left-drag, or middle-drag)
  // rotates and tilts, like Google Earth. Touch: one finger pans; two fingers pinch-zoom, twist to
  // rotate and drag up/down to tilt (Cesium's PINCH handles all three).
  const E = Cesium.CameraEventType, K = Cesium.KeyboardEventModifier;
  // Wheel and trackpad zoom are handled below (zoomAtCursor), so laptop pinch (which browsers
  // send as Ctrl + wheel) zooms smoothly instead of being ignored. Cesium keeps touch pinch.
  ctl.zoomEventTypes = [E.PINCH];
  ctl.tiltEventTypes = [
    E.MIDDLE_DRAG, E.PINCH, E.RIGHT_DRAG,
    { eventType: E.LEFT_DRAG, modifier: K.SHIFT },
    { eventType: E.LEFT_DRAG, modifier: K.CTRL },
    { eventType: E.LEFT_DRAG, modifier: K.ALT },
  ];
  ctl.inertiaSpin = 0.85;
  ctl.inertiaTranslate = 0.85;
  const render = () => scene.requestRender();

  // Base layers: satellite (+ place names) or streets.
  const places = esriOk ? Cesium.ImageryLayer.fromProviderAsync(Cesium.ArcGisMapServerImageryProvider.fromUrl(ESRI_PLACES), {}) : null;
  if (places) viewer.imageryLayers.add(places);
  const streets = viewer.imageryLayers.addImageryProvider(
    new Cesium.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' }),
  );
  streets.show = false;
  // Created only when picked: Cesium probes a tile on setup, and USGS answers that probe with a 404.
  let usgs: CesiumNS.ImageryLayer | null = null;
  let google3d: CesiumNS.Cesium3DTileset | null = null;
  async function setBase(base: string) {
    const sat = viewer.imageryLayers.get(0);
    sat.show = base === 'satellite';
    if (base === 'usgs' && !usgs) {
      usgs = Cesium.ImageryLayer.fromProviderAsync(Cesium.ArcGisMapServerImageryProvider.fromUrl(USGS_IMAGERY), {});
      viewer.imageryLayers.add(usgs, 1);
    }
    if (usgs) usgs.show = base === 'usgs';
    if (places) places.show = base === 'satellite' || base === 'usgs';
    streets.show = base === 'streets';
    if (base === 'google3d' && ionToken && !google3d) {
      google3d = await Cesium.createGooglePhotorealistic3DTileset();
      scene.primitives.add(google3d);
    }
    if (google3d) google3d.show = base === 'google3d';
    scene.globe.show = base !== 'google3d';
    render();
  }

  // ---------- entity layers ----------
  const picked = new Map<CesiumNS.Entity, Picked>();
  const sources = {} as Record<Exclude<LayerId, 'radar' | 'snow' | 'lightning' | 'traffic'>, CesiumNS.CustomDataSource>;
  for (const id of ['avalanche', 'fires', 'skiruns', 'alerts', 'roads', 'wind', 'plows', 'signs', 'cams', 'incidents', 'resorts', 'pins'] as const) {
    sources[id] = new Cesium.CustomDataSource(id);
    sources[id].show = false;
    await viewer.dataSources.add(sources[id]);
  }
  const ground = { heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY };
  const pinBuilder = new Cesium.PinBuilder();
  const iconCache = new Map<string, Promise<HTMLCanvasElement>>();
  const icon = (maki: string | null, text: string, color: string, size: number) => {
    const key = `${maki}|${text}|${color}|${size}`;
    if (!iconCache.has(key)) {
      const c = Cesium.Color.fromCssColorString(color);
      iconCache.set(key, Promise.resolve(maki ? pinBuilder.fromMakiIconId(maki, c, size) : pinBuilder.fromText(text, c, size)));
    }
    return iconCache.get(key)!;
  };

  // 1. Canyon / resort pins
  // Desktop: label to the right of the dot. Phone (looking north, narrow): the Cottonwoods and Park
  // City run diagonally, so western pins label left, eastern pins right, the middle ones above.
  function labelPlacement(lon: number) {
    const side = !narrow ? 'right' : lon < -111.615 ? 'left' : lon > -111.55 ? 'right' : 'above';
    const H = Cesium.HorizontalOrigin, V = Cesium.VerticalOrigin;
    return side === 'left'
      ? { horizontalOrigin: H.RIGHT, verticalOrigin: V.CENTER, pixelOffset: new Cesium.Cartesian2(-14, 0) }
      : side === 'right'
        ? { horizontalOrigin: H.LEFT, verticalOrigin: V.CENTER, pixelOffset: new Cesium.Cartesian2(14, 0) }
        : { horizontalOrigin: H.CENTER, verticalOrigin: V.BOTTOM, pixelOffset: new Cesium.Cartesian2(0, -14) };
  }
  const pinEntities = new Map<string, CesiumNS.Entity>();
  const FRONT = new Cesium.Cartesian3(0, 0, -3000); // draw canyon labels over cams and incidents
  for (const p of data.pins) {
    const snow = p.snow?.next24In ? ` · ❄ ${p.snow.next24In}" 24h` : '';
    // Idaho areas are far from the Wasatch: one pin from far away; up close the resort pins take over.
    const idaho = p.state === 'ID';
    const far = idaho ? { distanceDisplayCondition: new Cesium.DistanceDisplayCondition(32000, Number.MAX_VALUE) } : {};
    const e = sources.pins.entities.add({
      position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat),
      point: { pixelSize: 18, color: Cesium.Color.fromCssColorString(LEVEL_COLOR[p.level]), outlineColor: Cesium.Color.WHITE, outlineWidth: 3, ...far, ...ground },
      label: {
        eyeOffset: FRONT,
        // One line, to the right of the dot: the Cottonwoods and Park City sit close together on
        // screen, and stacked two-line labels covered each other's dots.
        text: narrow ? `${p.shortName}${snow}` : `${p.shortName} · ${LEVEL_SHORT[p.level]}${snow}`,
        font: '600 13px system-ui, sans-serif',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(16,35,61,0.85)'),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        ...labelPlacement(p.lon),
        ...far,
        ...ground,
      },
    });
    picked.set(e, { kind: 'pin', item: p });
    pinEntities.set(p.slug, e);
  }

  // Road segments colored by status
  for (const r of data.roads) {
    for (const enc of r.lines) {
      const pts = decodePolyline(enc);
      if (pts.length < 2) continue;
      const e = sources.roads.entities.add({
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArray(pts.flatMap(([la, lo]) => [lo, la])),
          width: 5,
          material: Cesium.Color.fromCssColorString(LEVEL_COLOR[r.level]).withAlpha(0.9),
          clampToGround: true,
        },
      });
      picked.set(e, { kind: 'road', item: r });
    }
  }

  // 4. NWS warnings / advisories as outlined zones
  const alertColor = (ev: string) =>
    /warning/i.test(ev) ? '#e11d48' : /watch/i.test(ev) ? '#ea580c' : /advisory/i.test(ev) ? '#9333ea' : '#64748b';
  for (const a of data.alerts) {
    const color = Cesium.Color.fromCssColorString(alertColor(a.event));
    for (const ring of a.rings) {
      const flat = ring.flatMap(([lo, la]) => [lo, la]);
      const fill = sources.alerts.entities.add({
        polygon: { hierarchy: Cesium.Cartesian3.fromDegreesArray(flat), material: color.withAlpha(0.12), classificationType: Cesium.ClassificationType.TERRAIN },
      });
      const line = sources.alerts.entities.add({
        polyline: { positions: Cesium.Cartesian3.fromDegreesArray(flat), width: 3, material: color, clampToGround: true },
      });
      picked.set(fill, { kind: 'alert', item: a });
      picked.set(line, { kind: 'alert', item: a });
    }
  }

  // 5. Traffic cameras. There are ~1,000 in the map area, so nearby ones merge into a numbered
  // bubble; tapping a bubble zooms in until single cameras show.
  const camIcon = await icon('camera', '', '#2563eb', 26);
  for (const c of data.cams) {
    const e = sources.cams.entities.add({
      position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat),
      billboard: { image: camIcon, verticalOrigin: Cesium.VerticalOrigin.BOTTOM, ...ground },
    });
    picked.set(e, { kind: 'cam', item: c });
  }
  const bubbles = new Map<string, HTMLCanvasElement>();
  const bubble = (n: number) => {
    const text = n >= 100 ? '99+' : String(n);
    if (!bubbles.has(text)) bubbles.set(text, pinBuilder.fromText(text, Cesium.Color.fromCssColorString('#2563eb'), 40));
    return bubbles.get(text)!;
  };
  const cl = sources.cams.clustering;
  cl.enabled = true;
  cl.pixelRange = 38;
  cl.minimumClusterSize = 3;
  cl.clusterEvent.addEventListener((ids: CesiumNS.Entity[], cluster: any) => {
    cluster.label.show = false;
    cluster.billboard.show = true;
    cluster.billboard.id = ids;
    cluster.billboard.image = bubble(ids.length);
    cluster.billboard.verticalOrigin = Cesium.VerticalOrigin.BOTTOM;
    cluster.billboard.disableDepthTestDistance = Number.POSITIVE_INFINITY;
  });

  // 6. Snow plows with a fading 1-hour trail
  for (const p of data.plows) {
    const pts = p.trail;
    for (let i = 1; i < pts.length; i++) {
      const ageMin = (Date.now() - Date.parse(pts[i][2])) / 60000;
      const alpha = Math.max(0.15, 1 - ageMin / 60);
      sources.plows.entities.add({
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArray([pts[i - 1][1], pts[i - 1][0], pts[i][1], pts[i][0]]),
          width: 4,
          material: Cesium.Color.fromCssColorString('#f97316').withAlpha(alpha),
          clampToGround: true,
        },
      });
    }
    const e = sources.plows.entities.add({
      position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat),
      point: { pixelSize: 12, color: Cesium.Color.fromCssColorString('#f97316'), outlineColor: Cesium.Color.WHITE, outlineWidth: 2, ...ground },
    });
    picked.set(e, { kind: 'plow', item: p });
  }

  // 7. Incidents: closures, crashes, roadwork
  for (const ev of data.incidents) {
    const [maki, color] = ev.fullClosure
      ? ['roadblock', '#b91c1c']
      : ev.type === 'incident'
        ? ['car', '#dc2626']
        : ev.type === 'roadwork'
          ? ['triangle', '#ea580c']
          : ['danger', '#64748b'];
    const e = sources.incidents.entities.add({
      position: Cesium.Cartesian3.fromDegrees(ev.lon, ev.lat),
      billboard: { image: await icon(maki, '', color, 36), verticalOrigin: Cesium.VerticalOrigin.BOTTOM, ...ground },
    });
    picked.set(e, { kind: 'incident', item: ev });
  }

  // 8. Overhead sign messages
  const signIcon = await icon(null, 'i', '#7c3aed', 30);
  for (const s of data.signs) {
    const e = sources.signs.entities.add({
      position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat),
      billboard: { image: signIcon, verticalOrigin: Cesium.VerticalOrigin.BOTTOM, ...ground },
    });
    picked.set(e, { kind: 'sign', item: s });
  }

  // Ski resorts (data/resorts.json)
  const resortIcon = await icon('skiing', '', '#0ea5e9', 34);
  const resortEntities = new Map<string, CesiumNS.Entity>();
  for (const r of data.resorts) {
    const e = sources.resorts.entities.add({
      position: Cesium.Cartesian3.fromDegrees(r.lon, r.lat),
      billboard: { image: resortIcon, verticalOrigin: Cesium.VerticalOrigin.BOTTOM, eyeOffset: new Cesium.Cartesian3(0, 0, -1500), distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 32000), ...ground },
      label: {
        text: r.name,
        font: '600 12px system-ui, sans-serif',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(3,105,161,0.85)'),
        backgroundPadding: new Cesium.Cartesian2(6, 3),
        verticalOrigin: Cesium.VerticalOrigin.TOP,
        pixelOffset: new Cesium.Cartesian2(0, 4),
        eyeOffset: new Cesium.Cartesian3(0, 0, -1500),
        // Resorts appear once you're close enough for them not to pile up on the canyon pins.
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 32000),
        ...ground,
      },
    });
    picked.set(e, { kind: 'resort', item: r });
    resortEntities.set(r.id, e);
  }

  // 10a. Wind: an arrow pointing the way the wind blows, colored by speed, mph beside it up close.
  const windColor = (mph: number) => (mph >= 35 ? '#dc2626' : mph >= 20 ? '#f97316' : mph >= 10 ? '#facc15' : '#e2e8f0');
  const arrows = new Map<string, HTMLCanvasElement>();
  // Measured = solid arrow; forecast = hollow arrow in the same color.
  const arrow = (color: string, hollow: boolean) => {
    const key = `${color}|${hollow}`;
    if (!arrows.has(key)) {
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      const g = c.getContext('2d')!;
      g.translate(16, 16);
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(0, -13); g.lineTo(8, -2); g.lineTo(3, -2); g.lineTo(3, 13); g.lineTo(-3, 13); g.lineTo(-3, -2); g.lineTo(-8, -2); g.closePath();
      if (hollow) {
        g.lineWidth = 4.5;
        g.strokeStyle = 'rgba(15,23,42,0.9)';
        g.stroke();
        g.lineWidth = 2.5;
        g.strokeStyle = color;
        g.stroke();
      } else {
        g.fillStyle = color;
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = 'rgba(15,23,42,0.9)';
        g.stroke();
      }
      arrows.set(key, c);
    }
    return arrows.get(key)!;
  };
  // ~250 arrows: hidden when zoomed far out, where they'd pile into one blob along I-15.
  const windRange = new Cesium.DistanceDisplayCondition(0, 220000);
  for (const w of data.wind) {
    const position = Cesium.Cartesian3.fromDegrees(w.lon, w.lat);
    // Local north at this spot, so "rotation" is a compass bearing (counter-clockwise, hence minus).
    const north = Cesium.Matrix4.multiplyByPointAsVector(
      Cesium.Transforms.eastNorthUpToFixedFrame(position), Cesium.Cartesian3.UNIT_Y, new Cesium.Cartesian3(),
    );
    const e = sources.wind.entities.add({
      position,
      billboard: {
        image: arrow(windColor(w.mph), w.kind === 'forecast'),
        scale: 0.8,
        rotation: -Cesium.Math.toRadians((w.fromDeg + 180) % 360), // points downwind
        alignedAxis: Cesium.Cartesian3.normalize(north, north),
        distanceDisplayCondition: windRange,
        ...ground,
      },
      label: {
        text: `${w.mph} mph`,
        font: '600 12px system-ui, sans-serif',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(15,23,42,0.75)'),
        backgroundPadding: new Cesium.Cartesian2(4, 2),
        pixelOffset: new Cesium.Cartesian2(15, 0),
        horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
        // Speeds show at the normal map zoom too (was close-up only); they shrink a little as you zoom out.
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 150000),
        scaleByDistance: new Cesium.NearFarScalar(20000, 1, 150000, 0.8),
        ...ground,
      },
    });
    picked.set(e, { kind: 'wind', item: w });
  }

  // 10b. Wildfire perimeters (mostly summer; the layer is empty-but-honest in winter).
  const fireIcon = await icon('fire-station', '', '#dc2626', 32);
  for (const f of data.fires) {
    let sumLon = 0, sumLat = 0, n = 0;
    for (const ring of f.rings) {
      const flat = ring.flatMap(([lo, la]) => [lo, la]);
      for (const [lo, la] of ring) { sumLon += lo; sumLat += la; n++; }
      const fill = sources.fires.entities.add({
        polygon: { hierarchy: Cesium.Cartesian3.fromDegreesArray(flat), material: Cesium.Color.fromCssColorString('#dc2626').withAlpha(0.28), classificationType: Cesium.ClassificationType.TERRAIN },
      });
      const line = sources.fires.entities.add({
        polyline: { positions: Cesium.Cartesian3.fromDegreesArray(flat), width: 2, material: Cesium.Color.fromCssColorString('#b91c1c'), clampToGround: true },
      });
      picked.set(fill, { kind: 'fire', item: f });
      picked.set(line, { kind: 'fire', item: f });
    }
    if (!n) continue;
    const e = sources.fires.entities.add({
      position: Cesium.Cartesian3.fromDegrees(sumLon / n, sumLat / n),
      billboard: { image: fireIcon, verticalOrigin: Cesium.VerticalOrigin.BOTTOM, ...ground },
    });
    picked.set(e, { kind: 'fire', item: f });
  }

  // 10c. Avalanche danger by forecast zone (avalanche.org). Fill = the danger color; zones with no
  // current rating get a grey outline only, so the map never implies a rating that isn't there.
  const DANGER = ['', 'Low', 'Moderate', 'Considerable', 'High', 'Extreme'];
  const avyRated = (z: Avy) => !z.offSeason && z.level >= 1 && !!z.end && Date.parse(z.end) > Date.now();
  for (const z of data.avalanche) {
    const rated = avyRated(z);
    const color = Cesium.Color.fromCssColorString(rated ? z.color : '#888888');
    let best: [number, number][] = [];
    for (const [outer, ...holes] of z.polygons) {
      if (outer.length > best.length) best = outer;
      const flat = (r: [number, number][]) => Cesium.Cartesian3.fromDegreesArray(r.flatMap(([lo, la]) => [lo, la]));
      if (rated) {
        const fill = sources.avalanche.entities.add({
          polygon: {
            hierarchy: new Cesium.PolygonHierarchy(flat(outer), holes.map((h) => new Cesium.PolygonHierarchy(flat(h)))),
            material: color.withAlpha(0.35), classificationType: Cesium.ClassificationType.TERRAIN,
          },
        });
        picked.set(fill, { kind: 'avalanche', item: z });
      }
      const line = sources.avalanche.entities.add({
        polyline: { positions: flat(outer), width: rated ? 2 : 1.5, material: color.withAlpha(rated ? 0.95 : 0.7), clampToGround: true },
      });
      picked.set(line, { kind: 'avalanche', item: z });
    }
    if (!best.length) continue;
    // Label at the middle of the largest outline's bounding box.
    const lons = best.map((p) => p[0]), lats = best.map((p) => p[1]);
    const e = sources.avalanche.entities.add({
      position: Cesium.Cartesian3.fromDegrees((Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2),
      label: {
        text: rated ? `${z.name}: ${DANGER[z.level]}` : z.name,
        font: '600 13px system-ui, sans-serif', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK, outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 400000),
        ...ground,
      },
    });
    picked.set(e, { kind: 'avalanche', item: z });
  }

  // 10d. Ski runs and lifts (OpenStreetMap). Fetched from /ski-runs.json the first time the layer is
  // shown; drawn only when zoomed in to a resort (thousands of lines would be noise at state scale).
  // Colors follow US trail signs; OSM is volunteer-mapped, so the panel always points to the
  // resort's own trail map.
  const RUN_STYLE: Record<string, { color: string; label: string; width: number; dash?: boolean }> = {
    novice: { color: '#16a34a', label: 'Easiest (green circle)', width: 2.5 },
    easy: { color: '#16a34a', label: 'Easier (green circle)', width: 2.5 },
    intermediate: { color: '#2563eb', label: 'More difficult (blue square)', width: 2.5 },
    advanced: { color: '#0f172a', label: 'Most difficult (black diamond)', width: 2.5 },
    expert: { color: '#0f172a', label: 'Experts only (double black)', width: 3.5, dash: true },
    freeride: { color: '#f97316', label: 'Freeride / ungroomed', width: 2, dash: true },
    extreme: { color: '#dc2626', label: 'Extreme', width: 2, dash: true },
    '': { color: '#94a3b8', label: 'Difficulty not mapped', width: 2 },
  };
  const LIFT_LABEL: Record<string, string> = {
    chair_lift: 'Chairlift', gondola: 'Gondola', cable_car: 'Tram', mixed_lift: 'Chondola', drag_lift: 'Surface lift',
    't-bar': 'T-bar', 'j-bar': 'J-bar', platter: 'Platter lift', rope_tow: 'Rope tow', magic_carpet: 'Magic carpet',
  };
  const SKI_NEAR = new Cesium.DistanceDisplayCondition(0, 30000);
  let skiLoad: Promise<void> | null = null;
  function skiRunsLoad() {
    skiLoad ??= (async () => {
      const ways = decodeSkiWays(await fetch('/ski-runs.json').then((r) => r.json()).catch(() => []));
      for (const w of ways) {
        const positions = Cesium.Cartesian3.fromDegreesArray(w.line.flatMap(([lo, la]) => [lo, la]));
        let e: CesiumNS.Entity;
        if (w.kind === 'lift') {
          const mid = w.line[Math.floor(w.line.length / 2)];
          e = sources.skiruns.entities.add({
            polyline: { positions, width: 2.5, material: Cesium.Color.fromCssColorString('#dc2626'), clampToGround: true, distanceDisplayCondition: SKI_NEAR },
            ...(w.name ? { position: Cesium.Cartesian3.fromDegrees(mid[0], mid[1]), label: {
              text: w.name, font: '600 12px system-ui, sans-serif', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.fromCssColorString('#7f1d1d'),
              outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 9000), ...ground,
            } } : {}),
          });
        } else {
          const st = RUN_STYLE[w.type] ?? RUN_STYLE[''];
          const color = Cesium.Color.fromCssColorString(st.color);
          e = sources.skiruns.entities.add({
            polyline: {
              positions, width: st.width, clampToGround: true, distanceDisplayCondition: SKI_NEAR,
              material: st.dash ? new Cesium.PolylineDashMaterialProperty({ color, dashLength: 12 }) : color,
            },
          });
        }
        picked.set(e, { kind: 'skiway', item: w });
      }
      render();
    })();
    return skiLoad;
  }
  /** Undo the compact format written by site/src/pages/ski-runs.json.ts. */
  function decodeSkiWays(rows: unknown[][]): SkiWay[] {
    return rows.map((r, i) => {
      const [k, type, name, resort, ...d] = r as [string, string, string, string, ...number[]];
      const line: [number, number][] = [];
      let x = 0, y = 0;
      for (let j = 0; j + 1 < d.length; j += 2) { x += d[j]; y += d[j + 1]; line.push([x / 1e5, y / 1e5]); }
      return { id: i, kind: k === 'l' ? 'lift' : 'run', type, name, resort, line };
    });
  }
  function skiRunsShow(on: boolean) {
    sources.skiruns.show = on;
    if (on) void skiRunsLoad();
  }

  // ---------- imagery overlays (loaded only when turned on) ----------

  // 2. Animated radar, past 2 hours: one frame every 15 minutes (9 frames).
  // Each frame is ONE image of all of Utah (not tiles), so a visitor costs NOAA 9 requests total.
  // Tiled WMS (12 frames x dozens of tiles) got us rate-limited by nowCOAST's firewall in testing.
  // Utah + Idaho in one image per frame (1408x2048 keeps about the same sharpness Utah alone had).
  const REGION = { west: -117.3, south: 36.8, east: -108.8, north: 49.1 };
  const RADAR_FRAMES = 9;
  const RADAR_STEP_MS = 15 * 60000;
  let radarFrames: { layer: CesiumNS.ImageryLayer; time: Date }[] = [];
  let radarTimer = 0;
  let radarIndex = 0;
  const radarChip = $('#radar-time');
  function radarUrl(time: Date) {
    const q = new URLSearchParams({
      service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'conus_base_reflectivity_mosaic', styles: '',
      crs: 'EPSG:4326', bbox: `${REGION.south},${REGION.west},${REGION.north},${REGION.east}`, // 1.3.0 + EPSG:4326 = lat,lon order
      width: '1408', height: '2048', format: 'image/png', transparent: 'true', time: time.toISOString().replace('.000', ''),
    });
    return `${RADAR_WMS}?${q}`;
  }
  function radarStart() {
    if (!radarFrames.length) {
      const latest = Math.floor((Date.now() - 5 * 60000) / RADAR_STEP_MS) * RADAR_STEP_MS;
      const rect = Cesium.Rectangle.fromDegrees(REGION.west, REGION.south, REGION.east, REGION.north);
      for (let k = RADAR_FRAMES - 1; k >= 0; k--) {
        const time = new Date(latest - k * RADAR_STEP_MS);
        const layer = Cesium.ImageryLayer.fromProviderAsync(
          Cesium.SingleTileImageryProvider.fromUrl(radarUrl(time), { rectangle: rect, credit: 'Radar: NOAA nowCOAST' }),
          { alpha: 0 },
        );
        viewer.imageryLayers.add(layer);
        radarFrames.push({ layer, time });
      }
    }
    for (const f of radarFrames) f.layer.show = true;
    radarChip.hidden = false;
    radarIndex = radarFrames.length - 1;
    const tick = () => {
      radarFrames.forEach((f, i) => (f.layer.alpha = i === radarIndex ? 0.7 : 0));
      const f = radarFrames[radarIndex];
      radarChip.textContent = `Radar ${clock(f.time)}${radarIndex === radarFrames.length - 1 ? ' (latest)' : ''}`;
      render();
      const hold = radarIndex === radarFrames.length - 1 ? 2000 : 650;
      radarIndex = (radarIndex + 1) % radarFrames.length;
      radarTimer = window.setTimeout(tick, hold);
    };
    clearTimeout(radarTimer);
    tick();
  }
  function radarStop() {
    clearTimeout(radarTimer);
    for (const f of radarFrames) f.layer.show = false;
    radarChip.hidden = true;
    render();
  }

  // 3. Snowfall forecast shading (WPC chance of 4+ inches). Like radar: one Utah-wide image.
  let snowLayer: CesiumNS.ImageryLayer | null = null;
  let snowDay = '1';
  function snowUrl(day: string) {
    const q = new URLSearchParams({
      bbox: `${REGION.west},${REGION.south},${REGION.east},${REGION.north}`, bboxSR: '4326', imageSR: '4326',
      size: '1408,2048', layers: `show:${WPC_DAY_LAYER[day]}`, transparent: 'true', format: 'png32', f: 'image',
    });
    return `${WPC_WINTER}/export?${q}`;
  }
  function snowShow(on: boolean) {
    if (on && !snowLayer) {
      snowLayer = Cesium.ImageryLayer.fromProviderAsync(
        Cesium.SingleTileImageryProvider.fromUrl(snowUrl(snowDay), {
          rectangle: Cesium.Rectangle.fromDegrees(REGION.west, REGION.south, REGION.east, REGION.north),
          credit: 'Snowfall: NOAA Weather Prediction Center',
        }),
        { alpha: 0.55 },
      );
      viewer.imageryLayers.add(snowLayer);
    }
    if (snowLayer) snowLayer.show = on;
    render();
  }
  $<HTMLSelectElement>('#snow-day').addEventListener('change', (e) => {
    snowDay = (e.target as HTMLSelectElement).value;
    if (snowLayer) viewer.imageryLayers.remove(snowLayer, true);
    snowLayer = null;
    snowShow(layerOn('snow'));
  });

  // 10d. Lightning: NOAA strike density, latest 15 minutes. One Utah + Idaho image, like radar.
  let lightningLayer: CesiumNS.ImageryLayer | null = null;
  function lightningShow(on: boolean) {
    if (on && !lightningLayer) {
      const q = new URLSearchParams({
        service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'ldn_lightning_strike_density', styles: '',
        crs: 'EPSG:4326', bbox: `${REGION.south},${REGION.west},${REGION.north},${REGION.east}`,
        width: '1408', height: '2048', format: 'image/png', transparent: 'true',
      });
      lightningLayer = Cesium.ImageryLayer.fromProviderAsync(
        Cesium.SingleTileImageryProvider.fromUrl(`${LIGHTNING_WMS}?${q}`, {
          rectangle: Cesium.Rectangle.fromDegrees(REGION.west, REGION.south, REGION.east, REGION.north),
          credit: 'Lightning: NOAA nowCOAST',
        }),
        { alpha: 0.85 },
      );
      viewer.imageryLayers.add(lightningLayer);
    }
    if (lightningLayer) lightningLayer.show = on;
    render();
  }

  // 9. Traffic flow speeds (TomTom), only when a key was built in. Tiles load only when shown.
  const tomtomKey = root.dataset.tomtomKey ?? '';
  let trafficLayer: CesiumNS.ImageryLayer | null = null;
  function trafficShow(on: boolean) {
    if (!tomtomKey) return;
    if (on && !trafficLayer) {
      trafficLayer = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: `${TOMTOM_FLOW}?key=${encodeURIComponent(tomtomKey)}&tileSize=256`,
          maximumLevel: 18,
          credit: 'Traffic: TomTom',
        }),
      );
    }
    if (trafficLayer) trafficLayer.show = on;
    render();
  }

  // ---------- layer toggles + presets ----------

  const box = (id: LayerId) => root.querySelector<HTMLInputElement>(`input[data-layer="${id}"]`);
  const layerOn = (id: LayerId) => !!box(id)?.checked;
  let legendFocus: LayerId | null = null;
  function apply() {
    for (const id of ALL_LAYERS) {
      const on = layerOn(id);
      if (id === 'radar') on ? radarStart() : radarStop();
      else if (id === 'snow') snowShow(on);
      else if (id === 'lightning') lightningShow(on);
      else if (id === 'traffic') trafficShow(on);
      else if (id === 'skiruns') skiRunsShow(on);
      else sources[id].show = on;
    }
    root.dataset.layers = ALL_LAYERS.filter(layerOn).join(' ');
    // Quick toggles (chips) and the legend mirror the checkboxes.
    document.querySelectorAll<HTMLElement>('[data-toggle]').forEach((t) => t.setAttribute('aria-pressed', String(layerOn(t.dataset.toggle as LayerId))));
    // One color key at a time: the layer turned on most recently, else the first one that's on.
    const legends = [...document.querySelectorAll<HTMLElement>('[data-legend]')];
    if (!legendFocus || !layerOn(legendFocus)) legendFocus = (legends.map((l) => l.dataset.legend as LayerId).find(layerOn)) ?? null;
    legends.forEach((l) => (l.hidden = l.dataset.legend !== legendFocus));
    render();
  }
  // A quick toggle just flips the layer's checkbox; the checkbox's change handler does the rest.
  document.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach((t) => t.addEventListener('click', () => {
    const b = box(t.dataset.toggle as LayerId);
    if (!b) return;
    b.checked = !b.checked;
    if (b.checked) legendFocus = t.dataset.toggle as LayerId;
    b.dispatchEvent(new Event('change'));
  }));
  function setPreset(name: PresetName, extra: LayerId[] = []) {
    for (const id of ALL_LAYERS) {
      const b = box(id);
      if (b) b.checked = PRESETS[name].includes(id) || extra.includes(id);
    }
    root.dataset.preset = name;
    root.querySelectorAll<HTMLButtonElement>('[data-preset-btn]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.presetBtn === name)),
    );
    apply();
  }
  root.querySelectorAll<HTMLButtonElement>('[data-preset-btn]').forEach((b) =>
    b.addEventListener('click', () => setPreset(b.dataset.presetBtn as PresetName)),
  );
  for (const id of ALL_LAYERS)
    box(id)?.addEventListener('change', () => {
      root.dataset.preset = 'custom';
      root.querySelectorAll('[data-preset-btn]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      apply();
    });
  $<HTMLSelectElement>('#base-map').addEventListener('change', (e) => setBase((e.target as HTMLSelectElement).value));

  // Bottom sheet (layers) and side panel (details) never cover each other.
  const sheet = $('#layer-sheet');
  const panel = $('#map-panel');
  const layersBtn = $('#layers-btn');
  const openSheet = (open: boolean) => {
    sheet.hidden = !open;
    layersBtn.setAttribute('aria-expanded', String(open));
    if (open) panel.hidden = true;
  };
  layersBtn.addEventListener('click', () => openSheet(!!sheet.hidden));
  $('#layer-sheet-close').addEventListener('click', () => openSheet(false));
  $('#map-panel-close').addEventListener('click', () => {
    panel.hidden = true;
    root.dataset.panel = '';
  });

  // ---------- tap anything: side panel ----------

  function badge(level: string) {
    return `<span class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold text-slate-900" style="background:${LEVEL_COLOR[level]}">${esc(LEVEL_SHORT[level])}</span>`;
  }
  function panelHtml(p: Picked): string {
    switch (p.kind) {
      case 'pin': {
        const l = p.item;
        const snow = l.snow
          ? `<p class="mt-2 text-sm"><strong>Forecast snow:</strong> ${l.snow.next24In}" next 24 h · ${l.snow.next48In}" 48 h · ${l.snow.next72In}" 72 h <span class="text-slate-500">(NWS)</span></p>`
          : '';
        const segs = l.segments
          .map((s) => `<li class="flex items-start justify-between gap-2"><span>${esc(s.name)}<br><span class="text-slate-500">${esc(s.condition || 'No condition reported')}${s.restriction && s.restriction.toLowerCase() !== 'none' ? ` · ${esc(s.restriction)}` : ''}</span></span>${badge(s.level)}</li>`)
          .join('');
        const alerts = l.alerts.length ? `<p class="mt-2 text-sm font-semibold text-rose-700 dark:text-rose-300">${l.alerts.map(esc).join(', ')}</p>` : '';
        const roadLine = `<p class="mt-1">${badge(l.level)}${l.levelLabel !== LEVEL_SHORT[l.level] ? ` <span class="text-sm">${esc(l.levelLabel)}</span>` : ''}</p>`;
        return `<h3 class="text-lg font-bold">${esc(l.name)}</h3>
          ${roadLine}
          ${alerts}
          <p class="mt-2 text-sm">${esc(l.summary)}</p>${snow}
          ${segs ? `<ul class="mt-3 space-y-2 text-sm">${segs}</ul>` : ''}
          <p class="mt-2 text-xs text-slate-500">Roads: ${l.state === 'ID' ? 'Idaho 511' : 'UDOT'} · Weather: NWS</p>
          <a href="${esc(l.url)}" data-full-details class="mt-4 inline-block rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">Full details →</a>`;
      }
      case 'road':
        return `<h3 class="text-lg font-bold">${esc(p.item.name)}</h3><p class="mt-1">${badge(p.item.level)}</p>
          <p class="mt-2 text-sm">${esc(p.item.condition || 'No condition reported')}${p.item.restriction && p.item.restriction.toLowerCase() !== 'none' ? ` · ${esc(p.item.restriction)}` : ''}</p>
          <p class="mt-2 text-xs text-slate-500">Source: ${esc(p.item.source)} road conditions</p>`;
      case 'cam':
        return `<h3 class="text-lg font-bold">${esc(p.item.name)}</h3><p class="text-sm text-slate-500">${esc(p.item.roadway)}</p>
          <img src="${esc(p.item.img)}" alt="${esc(p.item.source)} camera: ${esc(p.item.name)}" class="mt-2 w-full rounded-lg bg-slate-200" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('p'),{className:'mt-2 text-sm',textContent:'This camera has no image right now.'}))">
          ${p.item.source === 'Idaho 511'
            ? `<p class="mt-1 text-xs text-slate-500">Live image from Idaho 511, loaded straight from 511.idaho.gov. Opened ${esc(clock(new Date()))}.</p>
          <a class="mt-2 inline-block text-sm text-brand-600 underline" href="https://511.idaho.gov/" target="_blank" rel="noopener">Idaho 511</a>`
            : `<p class="mt-1 text-xs text-slate-500">Live image from UDOT, loaded straight from udottraffic.utah.gov. Opened ${esc(clock(new Date()))}.</p>
          <a class="mt-2 inline-block text-sm text-brand-600 underline" href="https://www.udottraffic.utah.gov/cctv" target="_blank" rel="noopener">All UDOT cameras</a>`}`;
      case 'plow':
        return `<h3 class="text-lg font-bold">Snow plow ${esc(p.item.name)}</h3>
          <p class="mt-1 text-sm">Last seen ${esc(ago(p.item.seen))}${p.item.bearing ? `, heading ${esc(p.item.bearing)}` : ''}.</p>
          <p class="mt-1 text-sm text-slate-500">The orange trail fades over the last hour.</p>`;
      case 'incident': {
        const e = p.item;
        const what = e.fullClosure ? 'Road closed' : e.type === 'incident' ? 'Crash or incident' : e.type === 'roadwork' ? 'Roadwork' : 'Road event';
        return `<h3 class="text-lg font-bold">${esc(what)}${e.subType ? `: ${esc(e.subType)}` : ''}</h3>
          <p class="text-sm text-slate-500">${esc(e.roadway)} ${esc(e.direction)}${e.reported ? ` · reported ${esc(ago(e.reported))}` : ''}</p>
          <p class="mt-2 text-sm">${esc(e.description)}</p>${e.location ? `<p class="mt-1 text-sm text-slate-500">${esc(e.location)}</p>` : ''}
          <p class="mt-2 text-xs text-slate-500">Source: ${esc(e.source)}</p>`;
      }
      case 'sign':
        return `<h3 class="text-lg font-bold">Overhead sign</h3><p class="text-sm text-slate-500">${esc(p.item.name)}</p>
          <div class="mt-2 rounded-lg bg-black p-3 font-mono text-sm uppercase leading-snug text-amber-300">${p.item.messages.map(esc).join('<br>')}</div>`;
      case 'resort': {
        const r = p.item;
        const hours = r.hours
          ? `<p class="mt-2 text-sm"><strong>Lift hours:</strong> ${esc(r.hours)} <a class="text-brand-600 underline" href="${esc(r.hoursSource)}" target="_blank" rel="noopener">source</a>, checked ${esc(r.hoursVerified)}</p>`
          : `<p class="mt-2 text-sm"><strong>Lift hours:</strong> <a class="text-brand-600 underline" href="${esc(r.website)}" target="_blank" rel="noopener">see ${esc(r.name)}'s website</a></p>`;
        const snow = r.snow ? `<p class="mt-1 text-sm"><strong>Forecast snow:</strong> ${r.snow.next24In}" next 24 h · ${r.snow.next48In}" 48 h · ${r.snow.next72In}" 72 h <span class="text-slate-500">(NWS, ${esc(r.area)})</span></p>` : '';
        return `<h3 class="text-lg font-bold">${esc(r.name)}</h3>
          ${r.state === 'WY' ? `<p class="mt-1 text-sm">In Wyoming, reached from Driggs, Idaho.</p>` : ''}
          ${r.area ? `<p class="mt-1 text-sm">Road via ${esc(r.area)}: ${badge(r.level)}</p>` : ''}
          ${hours}${snow}
          <div class="mt-4 flex flex-wrap gap-2">
            ${r.url ? `<a href="${esc(r.url)}" data-full-details class="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">Conditions &amp; cams →</a>` : ''}
            ${r.trailMapUrl ? `<a href="${esc(r.trailMapUrl)}" target="_blank" rel="noopener" data-trail-map class="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-slate-700">Official trail map ↗</a>` : ''}
            <a href="${esc(r.website)}" target="_blank" rel="noopener" class="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-slate-700">Official site ↗</a>
          </div>`;
      }
      case 'wind': {
        const w = p.item;
        const gust = w.gustMph && w.gustMph > w.mph ? `, gusts ${w.gustMph} mph` : '';
        const when = w.kind === 'measured' ? `Measured ${esc(ago(w.time))}` : 'Forecast for this hour';
        return `<h3 class="text-lg font-bold">Wind ${w.mph} mph from the ${esc(w.from)}${esc(gust)}</h3>
          <p class="mt-1 text-sm">${esc(w.name)}</p>
          <p class="mt-1 text-sm text-slate-500">${when} · ${esc(w.source)}</p>
          <p class="mt-2 text-xs text-slate-500">Arrows point the way the wind is blowing. Solid = measured, hollow = forecast.</p>`;
      }
      case 'fire': {
        const f = p.item;
        const size = f.acres != null ? `${f.acres.toLocaleString('en-US')} acres` : 'Size not reported';
        const cont = f.containedPct != null ? ` · ${f.containedPct}% contained` : '';
        return `<h3 class="text-lg font-bold">${esc(f.name)} Fire</h3>
          <p class="mt-1 text-sm">${esc(size)}${esc(cont)}${f.state ? ` · ${esc(f.state)}` : ''}</p>
          ${f.updated ? `<p class="mt-1 text-sm text-slate-500">Perimeter updated ${esc(ago(f.updated))}</p>` : ''}
          <a class="mt-2 inline-block text-sm text-brand-600 underline" href="https://www.nifc.gov/fire-information" target="_blank" rel="noopener">NIFC fire information</a>
          <p class="mt-2 text-xs text-slate-500">Source: NIFC WFIGS interagency perimeters</p>`;
      }
      case 'skiway': {
        const w = p.item;
        const resort = data.resorts.find((r) => r.id === w.resort);
        const what = w.kind === 'lift' ? (LIFT_LABEL[w.type] ?? 'Lift') : (RUN_STYLE[w.type] ?? RUN_STYLE['']).label;
        const map = resort?.trailMapUrl
          ? `<a class="mt-3 inline-block rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white" href="${esc(resort.trailMapUrl)}" target="_blank" rel="noopener" data-trail-map>View official trail map ↗</a>`
          : resort ? `<a class="mt-3 inline-block text-sm text-brand-600 underline" href="${esc(resort.website)}" target="_blank" rel="noopener">${esc(resort.name)} website ↗</a>` : '';
        return `<h3 class="text-lg font-bold">${esc(w.name || (w.kind === 'lift' ? 'Unnamed lift' : 'Unnamed run'))}</h3>
          <p class="mt-1 text-sm">${esc(what)}${resort ? ` · ${esc(resort.name)}` : ''}</p>
          <p class="mt-2 text-xs text-slate-500">Mapped by OpenStreetMap volunteers, not the resort: it can be incomplete or out of date, and it doesn't show whether a run or lift is open today.</p>
          ${map}
          <p class="mt-2 text-xs text-slate-500">© OpenStreetMap contributors (ODbL)</p>`;
      }
      case 'avalanche': {
        const z = p.item;
        const rated = avyRated(z);
        const until = z.end ? new Date(z.end).toLocaleString('en-US', { timeZone: 'America/Denver', weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
        return `<h3 class="text-lg font-bold">${esc(z.name)}</h3>
          <p class="mt-1 text-sm">${esc(z.center)}</p>
          ${rated
            ? `<p class="mt-2"><span class="rounded px-2 py-1 font-bold" style="background:${esc(z.color)};color:${z.level === 2 ? '#141b21' : '#fff'}">${z.level} · ${DANGER[z.level]}</span>${z.warning ? ' <span class="rounded bg-red-700 px-2 py-1 text-sm font-bold text-white">Warning</span>' : ''}</p>
               ${z.travelAdvice ? `<p class="mt-2 text-sm">"${esc(z.travelAdvice)}"</p>` : ''}
               ${until ? `<p class="mt-1 text-sm text-slate-500">Valid until ${esc(until)} (Mountain time)</p>` : ''}`
            : `<p class="mt-2 text-sm">${z.offSeason ? 'Off season: no daily rating yet.' : 'No current rating for this zone.'}</p>`}
          <p class="mt-2 text-xs text-slate-500">Backcountry only. Open ski resorts do their own avalanche control.</p>
          <a class="mt-2 inline-block rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white" href="${esc(z.link)}" target="_blank" rel="noopener">Full forecast ↗</a>
          <p class="mt-2 text-xs text-slate-500">Source: ${esc(z.center)} via avalanche.org</p>`;
      }
      case 'alert':
        return `<h3 class="text-lg font-bold">${esc(p.item.event)}</h3><p class="mt-1 text-sm">${esc(p.item.headline)}</p>
          ${p.item.ends ? `<p class="mt-1 text-sm text-slate-500">Until ${esc(new Date(p.item.ends).toLocaleString('en-US', { timeZone: 'America/Denver', weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</p>` : ''}
          <a class="mt-2 inline-block text-sm text-brand-600 underline" href="https://alerts.weather.gov/search?area=UT" target="_blank" rel="noopener">NWS alerts for Utah</a>`;
    }
  }
  function openPanel(p: Picked) {
    $('#map-panel-body').innerHTML = panelHtml(p);
    openSheet(false);
    panel.hidden = false;
    root.dataset.panel = p.kind;
  }
  viewer.screenSpaceEventHandler.setInputAction((m: { position: CesiumNS.Cartesian2 }) => {
    const hit = scene.pick(m.position);
    if (Array.isArray(hit?.id)) {
      // A camera bubble: zoom in on the cameras it holds.
      const now = viewer.clock.currentTime;
      const pts = (hit.id as CesiumNS.Entity[]).map((e) => e.position!.getValue(now)!).filter(Boolean);
      const sphere = Cesium.BoundingSphere.fromPoints(pts);
      viewer.camera.flyToBoundingSphere(sphere, {
        offset: new Cesium.HeadingPitchRange(viewer.camera.heading, Cesium.Math.toRadians(-50), sphere.radius * 3 + 2500),
        duration: 1,
      });
      return;
    }
    const entity = hit?.id as CesiumNS.Entity | undefined;
    const p = entity ? picked.get(entity) : undefined;
    if (p) openPanel(p);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // ---------- on-screen camera buttons (rotate, tilt, zoom, compass) ----------

  /** Point on the ground at the middle of the screen, which the buttons rotate and tilt around. */
  function centerTarget(): CesiumNS.Cartesian3 | undefined {
    const c = scene.canvas;
    const mid = new Cesium.Cartesian2(c.clientWidth / 2, c.clientHeight / 2);
    const ray = viewer.camera.getPickRay(mid);
    // Terrain may still be loading: fall back to the plain globe surface so buttons never do nothing.
    return (ray && scene.globe.pick(ray, scene)) || viewer.camera.pickEllipsoid(mid) || undefined;
  }
  /** Orbit the camera around the screen-center point. dHeading/dPitch in degrees. */
  function orbit(dHeading: number, dPitch: number, duration = 0.35) {
    const target = centerTarget();
    if (!target) return;
    const cam = viewer.camera;
    const range = Cesium.Cartesian3.distance(cam.positionWC, target);
    const pitch = Cesium.Math.clamp(cam.pitch + Cesium.Math.toRadians(dPitch), Cesium.Math.toRadians(-89), Cesium.Math.toRadians(-8));
    cam.flyToBoundingSphere(new Cesium.BoundingSphere(target, 0), {
      offset: new Cesium.HeadingPitchRange(cam.heading + Cesium.Math.toRadians(dHeading), pitch, range),
      duration,
    });
  }
  function zoom(factor: number) {
    const target = centerTarget();
    const cam = viewer.camera;
    const range = target ? Cesium.Cartesian3.distance(cam.positionWC, target) : cam.positionCartographic.height;
    const next = Cesium.Math.clamp(range * factor, ctl.minimumZoomDistance, ctl.maximumZoomDistance);
    if (target) {
      cam.flyToBoundingSphere(new Cesium.BoundingSphere(target, 0), {
        offset: new Cesium.HeadingPitchRange(cam.heading, cam.pitch, next),
        duration: 0.35,
      });
    } else cam.zoomIn(range - next);
  }
  /** Ground point under a screen position (canvas pixels). */
  function groundAt(x: number, y: number): CesiumNS.Cartesian3 | undefined {
    const p = new Cesium.Cartesian2(x, y);
    const ray = viewer.camera.getPickRay(p);
    return (ray && scene.globe.pick(ray, scene)) || viewer.camera.pickEllipsoid(p) || undefined;
  }
  /** Google-Maps-style zoom toward the point under the cursor. factor < 1 zooms in. */
  function zoomAtCursor(x: number, y: number, factor: number) {
    const cam = viewer.camera;
    const target = groundAt(x, y) ?? centerTarget();
    if (!target) return;
    const dist = Cesium.Cartesian3.distance(cam.positionWC, target);
    const next = Cesium.Math.clamp(dist * factor, ctl.minimumZoomDistance, ctl.maximumZoomDistance);
    const dir = Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(target, cam.positionWC, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    cam.move(dir, dist - next);
  }
  // Zoom at the cursor with the mouse wheel / two-finger scroll, but only once the map is "engaged"
  // (clicked, until the pointer leaves it) or full screen, so scrolling the page past the map doesn't
  // stall on it. Trackpad pinch (Ctrl + wheel) always zooms.
  let engaged = false;
  const scrollHint = root.querySelector<HTMLElement>('[data-scroll-hint]');
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  scene.canvas.addEventListener('pointerdown', () => { engaged = true; if (scrollHint) scrollHint.style.opacity = '0'; });
  scene.canvas.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') engaged = false; });
  // Capture phase on the map's container runs before Cesium's own canvas wheel listener (which always
  // cancels page scrolling), so an un-engaged scroll never reaches Cesium and the page scrolls normally.
  root.addEventListener(
    'wheel',
    (ev) => {
      if (ev.target !== scene.canvas || ev.ctrlKey || engaged || root.dataset.expanded === 'true') return;
      ev.stopPropagation();
      if (scrollHint) {
        scrollHint.style.opacity = '1';
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => (scrollHint.style.opacity = '0'), 1200);
      }
    },
    { capture: true, passive: true },
  );
  scene.canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const px = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaMode === 2 ? ev.deltaY * 400 : ev.deltaY;
      const k = ev.ctrlKey ? 0.012 : 0.0025; // pinch deltas are small, wheel deltas big
      const rect = scene.canvas.getBoundingClientRect();
      zoomAtCursor(ev.clientX - rect.left, ev.clientY - rect.top, Math.exp(Cesium.Math.clamp(px * k, -0.6, 0.6)));
    },
    { passive: false },
  );
  // Ctrl/right-click drags rotate the map; don't pop the browser menu.
  scene.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // Double-click / double-tap zooms in on that spot (Google Maps).
  viewer.screenSpaceEventHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  viewer.screenSpaceEventHandler.setInputAction((m: { position: CesiumNS.Cartesian2 }) => {
    const target = groundAt(m.position.x, m.position.y);
    if (!target) return;
    const cam = viewer.camera;
    const range = Cesium.Cartesian3.distance(cam.positionWC, target);
    cam.flyToBoundingSphere(new Cesium.BoundingSphere(target, 0), {
      offset: new Cesium.HeadingPitchRange(cam.heading, cam.pitch, Math.max(ctl.minimumZoomDistance, range * 0.45)),
      duration: 0.5,
    });
  }, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

  /** Slide the camera over the ground. dx = right, dy = forward, as a fraction of the view distance. */
  function pan(dx: number, dy: number) {
    const cam = viewer.camera;
    const target = centerTarget();
    const range = target ? Cesium.Cartesian3.distance(cam.positionWC, target) : cam.positionCartographic.height;
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(cam.positionWC, new Cesium.Cartesian3());
    const flat = (v: CesiumNS.Cartesian3) => {
      const r = Cesium.Cartesian3.subtract(v, Cesium.Cartesian3.multiplyByScalar(up, Cesium.Cartesian3.dot(v, up), new Cesium.Cartesian3()), new Cesium.Cartesian3());
      return Cesium.Cartesian3.normalize(r, r);
    };
    // Looking almost straight down, "forward" is the top of the screen.
    const fwd = flat(Math.abs(cam.pitch) > Cesium.Math.toRadians(75) ? cam.upWC : cam.directionWC);
    const right = flat(cam.rightWC);
    const move = Cesium.Cartesian3.add(
      Cesium.Cartesian3.multiplyByScalar(fwd, dy * range, new Cesium.Cartesian3()),
      Cesium.Cartesian3.multiplyByScalar(right, dx * range, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    );
    cam.flyTo({
      destination: Cesium.Cartesian3.add(cam.positionWC, move, new Cesium.Cartesian3()),
      orientation: { heading: cam.heading, pitch: cam.pitch, roll: 0 },
      duration: 0.3,
    });
  }

  // Keyboard (click the map first): arrows pan, Shift+arrows rotate/tilt, +/- zoom, N faces north.
  scene.canvas.tabIndex = 0;
  scene.canvas.setAttribute('aria-label', '3D map. Arrow keys pan, Shift plus arrows rotate and tilt, plus and minus zoom.');
  scene.canvas.addEventListener('pointerdown', () => scene.canvas.focus({ preventScroll: true }));
  scene.canvas.addEventListener('keydown', (ev) => {
    const k = ev.key;
    const handled = () => ev.preventDefault();
    if (ev.shiftKey && k === 'ArrowLeft') { orbit(-20, 0); return handled(); }
    if (ev.shiftKey && k === 'ArrowRight') { orbit(20, 0); return handled(); }
    if (ev.shiftKey && k === 'ArrowUp') { orbit(0, 10); return handled(); }
    if (ev.shiftKey && k === 'ArrowDown') { orbit(0, -10); return handled(); }
    if (k === 'ArrowLeft') { pan(-0.25, 0); return handled(); }
    if (k === 'ArrowRight') { pan(0.25, 0); return handled(); }
    if (k === 'ArrowUp') { pan(0, 0.25); return handled(); }
    if (k === 'ArrowDown') { pan(0, -0.25); return handled(); }
    if (k === '+' || k === '=') { zoom(0.6); return handled(); }
    if (k === '-' || k === '_') { zoom(1.6); return handled(); }
    if (k === 'n' || k === 'N') { orbit(-Cesium.Math.toDegrees(viewer.camera.heading), 0, 0.6); return handled(); }
  });

  const ctrl = (id: string, fn: () => void) => $(`[data-cam="${id}"]`).addEventListener('click', fn);
  // Full screen: the map fills the window (CSS), Esc or the button exits.
  const expandBtn = $('[data-cam="expand"]');
  const setExpanded = (on: boolean) => {
    root.dataset.expanded = String(on);
    document.documentElement.classList.toggle('overflow-hidden', on);
    expandBtn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    expandBtn.setAttribute('aria-pressed', String(on));
    setTimeout(() => { viewer.resize(); render(); }, 50);
  };
  ctrl('expand', () => setExpanded(root.dataset.expanded !== 'true'));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && root.dataset.expanded === 'true') setExpanded(false); });

  // Go to: fly to any canyon area or resort and open its panel.
  root.querySelectorAll<HTMLSelectElement>('select[data-goto]').forEach((g) => g.addEventListener('change', (ev) => {
    const sel = ev.target as HTMLSelectElement;
    const [kind, id] = sel.value.split(':');
    sel.value = '';
    const item = kind === 'resort' ? data.resorts.find((r) => r.id === id) : data.pins.find((p) => p.slug === id);
    if (!item) return;
    if (kind === 'resort' && !layerOn('resorts')) { box('resorts')!.checked = true; apply(); }
    // Aim at the mountain, not sea level under it (the base areas sit 1,500-2,700 m up).
    const groundH = scene.globe.getHeight(Cesium.Cartographic.fromDegrees(item.lon, item.lat)) ?? 2200;
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(item.lon, item.lat, groundH), 0), {
      offset: new Cesium.HeadingPitchRange(viewer.camera.heading, Cesium.Math.toRadians(-35), kind === 'resort' ? 7000 : 14000),
      duration: 1.5,
    });
    openPanel(kind === 'resort' ? { kind: 'resort', item: item as Resort } : { kind: 'pin', item: item as Pin });
  }));
  ctrl('north', () => orbit(-Cesium.Math.toDegrees(viewer.camera.heading), 0, 0.6));
  // Compass needle follows the camera heading.
  const needle = $('[data-compass-needle]');
  let lastCam = '';
  scene.postRender.addEventListener(() => {
    const key = `${viewer.camera.heading.toFixed(3)},${viewer.camera.pitch.toFixed(3)}`;
    if (key === lastCam) return;
    lastCam = key;
    needle.style.transform = `rotate(${-Cesium.Math.toDegrees(viewer.camera.heading)}deg)`;
    root.dataset.heading = String(Math.round(Cesium.Math.toDegrees(viewer.camera.heading)) % 360);
    root.dataset.pitch = String(Math.round(Cesium.Math.toDegrees(viewer.camera.pitch)));
  });
  viewer.camera.percentageChanged = 0.01;
  // The gesture hint fades after the first touch or 8 seconds.
  const hideHints = () => root.querySelectorAll<HTMLElement>('.map-hint').forEach((h) => (h.style.opacity = '0'));
  scene.canvas.addEventListener('pointerdown', hideHints, { once: true });
  setTimeout(hideHints, 8000);

  // ---------- camera ----------

  const fly = (v: typeof VIEWS.home, duration = 0) => {
    const dest = Cesium.Cartesian3.fromDegrees(v.lon, v.lat, v.height);
    const orientation = { heading: Cesium.Math.toRadians(v.heading), pitch: Cesium.Math.toRadians(v.pitch), roll: 0 };
    if (duration) viewer.camera.flyTo({ destination: dest, orientation, duration });
    else viewer.camera.setView({ destination: dest, orientation });
  };
  const startView = data.storm ? VIEWS.storm : VIEWS.home;
  fly(startView);
  $('#reset-view').addEventListener('click', () => fly(startView, 1.2));

  // Storm mode: zoom to the canyons with radar and plows on.
  if (data.storm) {
    const banner = $('#storm-banner');
    banner.hidden = false;
    banner.textContent = `${data.storm.event}: ${data.storm.locations.join(', ')}. Storm mode is on: radar and plows shown.`;
    setPreset('ski', ['plows']);
    root.dataset.storm = 'true';
  } else {
    setPreset('ski');
  }

  // Test hook (read-only): lets the Playwright tests find a pin on screen and tap it.
  (window as any).__upcanyonMap = {
    viewer,
    screenPositionOfPin(slug: string) {
      const e = pinEntities.get(slug);
      const pos = e?.position?.getValue(viewer.clock.currentTime);
      if (!pos) return null;
      const carto = Cesium.Cartographic.fromCartesian(pos);
      const h = scene.globe.getHeight(carto) ?? 0;
      const onGround = Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, h);
      const xy = scene.cartesianToCanvasCoordinates(onGround);
      return xy ? { x: xy.x, y: xy.y } : null;
    },
  };
  // data-tiles="true" once every terrain + imagery tile in view has loaded (scripts/social-snap.ts waits on it).
  scene.postRender.addEventListener(() => {
    const t = String(scene.globe.tilesLoaded);
    if (root.dataset.tiles !== t) root.dataset.tiles = t;
  });
  root.dataset.ready = 'true';
  render();
}

if (root) {
  start().catch((err) => {
    console.warn('3D map failed to start:', err);
    root.dataset.ready = 'error';
    $('#map-fallback').hidden = false;
  });
}
