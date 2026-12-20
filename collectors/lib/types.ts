// Shared data shapes. No Node imports here: the Astro site imports this file too.

export type LocationType = 'canyon' | 'resort' | 'freeway';

export interface FaqItem { q: string; a: string }

/** Which UDOT data belongs to a location. Names must match UDOT's exactly (see data/locations.json). */
export interface LocationUdot {
  /** UDOT road-condition segment names, e.g. "SR-210 Upper Little Cottonwood Canyon" */
  roads: string[];
  /** UDOT mountain pass names, e.g. "SR-210 Little Cottonwood Canyon" */
  passes: string[];
  /** Show UDOT events within this many km of the location point (canyons, areas). */
  eventRadiusKm: number;
  /**
   * Freeway segments: match events and cameras by distance (km) to the UDOT road lines of `roads`
   * instead of a radius around the point, because roadway names in UDOT's feeds are inconsistent.
   */
  corridorKm?: number;
  /** Only events/cameras inside this box count (splits a long UDOT segment between two pages). */
  clip?: { south: number; north: number; west?: number; east?: number };
}

export interface Location {
  slug: string;
  name: string;
  shortName: string;
  /** Name used in the page's <title> and search description, worded the way people search
   *  ("US-95 White Bird Hill"). Defaults to `name` without its "(...)" part. */
  seoName?: string;
  type: LocationType;
  /** UT (default) or ID. Utah locations use `udot`, Idaho locations use `idaho`. */
  state?: 'UT' | 'ID';
  /** Idaho 511: road segments on these routes (ITD names, e.g. "SH-75") within radiusKm, and events/cams within radiusKm. */
  idaho?: {
    routes: string[];
    radiusKm: number;
    /** Freeways: the exact Idaho 511 winter-road segment names that make up this stretch (like udot.roads).
     *  When set, roads are these segments and events/cams must be within corridorKm of their lines. */
    segments?: string[];
    corridorKm?: number;
  };
  lat: number;
  lon: number;
  routes: string[];
  resorts: string[];
  intro: string;
  /** Hand-written road answer for places the state 511 feed doesn't cover (e.g. Bogus Basin Road,
   *  a county road the resort plows). Shown in Road status and the FAQ when there are no 511 segments. */
  roadNote?: string;
  faq: FaqItem[];
  udot?: LocationUdot;
  /** The owner's own videos (GoPro runs etc.), newest first. */
  videos?: LocationVideo[];
}

/** A generated data file merged with its data/meta.json entry (what the site reads). */
export interface Stored<T> {
  source: string;
  /** When `data` was last fetched successfully (ISO). */
  updatedAt: string;
  /** When the collector last tried, success or not (ISO). */
  lastAttemptAt: string;
  /** Error from the latest attempt, or null if it worked. */
  lastError: string | null;
  /** Data is "stale" once it is older than this many minutes. */
  staleAfterMinutes: number;
  data: T;
}

export interface ForecastPeriod {
  name: string;
  startTime: string;
  isDaytime: boolean;
  temperature: number | null;
  temperatureUnit: string;
  precipChance: number | null;
  windSpeed: string;
  windDirection: string;
  shortForecast: string;
  detailedForecast: string;
  icon: string;
}

export interface Observation {
  stationId: string;
  stationName: string;
  distanceKm: number;
  elevationM: number | null;
  timestamp: string;
  textDescription: string;
  temperatureF: number | null;
  windMph: number | null;
  windGustMph: number | null;
  windDirection: number | null;
  humidity: number | null;
  /** True if the station is close enough (distance and elevation) to stand for this location. */
  representative: boolean;
}

export interface Alert {
  id: string;
  event: string;
  severity: string;
  headline: string;
  description: string;
  instruction: string | null;
  onset: string | null;
  ends: string | null;
  url: string;
}

export interface WeatherData {
  slug: string;
  lat: number;
  lon: number;
  /** NWS forecast office + grid, for links back to forecast.weather.gov */
  gridId: string;
  gridX: number;
  gridY: number;
  elevationM: number | null;
  forecastUpdated: string | null;
  /** The next hour from the hourly forecast at this exact point. */
  nowForecast: ForecastPeriod | null;
  /** Next 12 hours, hourly. */
  hourly: ForecastPeriod[];
  /** 7-day forecast, day + night periods. */
  periods: ForecastPeriod[];
  /** Nearest NWS observation station (often in the valley, so labelled with its distance). */
  observation: Observation | null;
  alerts: Alert[];
  forecastPageUrl: string;
  /** NWS gridded snowfall forecast at this point, inches. Null if the grid call failed. */
  snow?: SnowTotals | null;
}

export interface SnowTotals {
  next24In: number;
  next48In: number;
  next72In: number;
  /** When NWS last updated the grid. */
  gridUpdated: string | null;
}

/** A statewide NWS alert with its area outline, for the map. */
export interface MapAlert {
  id: string;
  event: string;
  severity: string;
  headline: string;
  onset: string | null;
  ends: string | null;
  url: string;
  zones: string[];
  /** Outline rings as [lon, lat] pairs. Either from the alert itself or from its zones. */
  rings: [number, number][][];
}

// ---------- run metadata ----------

/** data/meta.json: one small file updated every run, so data files only change when their data does. */
export interface DatasetMeta {
  source: string;
  /** Last successful fetch (ISO). */
  updatedAt: string;
  /** Last attempt, success or not (ISO). */
  lastAttemptAt: string;
  /** Error from the latest attempt, or null. Never contains API keys. */
  lastError: string | null;
  /** When the stored data last actually changed (ISO). */
  changedAt: string;
  staleAfterMinutes: number;
}
export type Meta = Record<string, DatasetMeta>;

// ---------- UDOT (udottraffic.utah.gov) ----------

export type RoadStatusLevel = 'closed' | 'traction' | 'caution' | 'open' | 'unknown';

export interface UdotRoad {
  id: number;
  name: string;
  roadCondition: string;
  weatherCondition: string;
  restriction: string;
  /** Our reading of `restriction` + conditions. See classifyRoad() in collectors/udot.ts. */
  level: RoadStatusLevel;
  lastUpdated: string | null;
  /** Idaho only: route name (e.g. "SH-75") and hazard notes like "Animals on Roadway". */
  roadway?: string;
  notes?: string[];
}

export interface UdotEvent {
  id: number;
  roadway: string;
  direction: string;
  type: 'incident' | 'roadwork' | 'other';
  subType: string;
  category: string;
  description: string;
  location: string;
  county: string;
  lanesAffected: string;
  fullClosure: boolean;
  severity: string;
  lat: number;
  lon: number;
  reported: string | null;
  start: string | null;
  plannedEnd: string | null;
}

export interface UdotAlert {
  id: number;
  message: string;
  notes: string | null;
  start: string | null;
  end: string | null;
  lastUpdated: string | null;
  regions: string[];
  highImportance: boolean;
}

export interface UdotPass {
  id: number;
  name: string;
  roadway: string;
  lat: number;
  lon: number;
  maxElevationFt: number | null;
  stationName: string;
  airTempF: number | null;
  surfaceTempF: number | null;
  surfaceStatus: string;
  windDirection: string;
  windMph: number | null;
  gustMph: number | null;
  visibilityMi: number | null;
  forecasts: string;
  cameraIds: number[];
}

export interface UdotPlow {
  id: number;
  name: string;
  bearing: string;
  lat: number;
  lon: number;
  lastUpdated: string | null;
}

/** data/udot/plow-history.json: last 60 minutes of plow positions. */
export interface PlowTrack {
  id: number;
  /** [lat, lon, iso time], oldest first */
  points: [number, number, string][];
}

export interface UdotCamera {
  id: number;
  roadway: string;
  direction: string;
  location: string;
  lat: number;
  lon: number;
  /** UDOT camera page/image links. Shown as link cards only: see SOURCES.md. */
  views: { id: number; url: string; status: string }[];
}

export interface UdotSign {
  id: string;
  name: string;
  roadway: string;
  direction: string;
  lat: number;
  lon: number;
  messages: string[];
}

export interface UdotStation {
  id: number;
  name: string;
  lat: number;
  lon: number;
  airTempF: number | null;
  surfaceTempF: number | null;
  surfaceStatus: string | null;
  humidity: number | null;
  windMph: number | null;
  gustMph: number | null;
  windDirection: string | null;
  lastUpdated: string | null;
}

// ---------- hand-edited: data/webcams.json, location videos ----------

/**
 * allowed   = we may show the image/stream on our page (owner has permission, recorded in `permissionNote`)
 * link-only = show a card that links to the owner's page (default for resort cams)
 * pending   = asked for permission, waiting; shown as link-only
 */
export type WebcamPermission = 'allowed' | 'link-only' | 'pending';

export interface Webcam {
  id: string;
  /** Location slug this cam belongs to (shown on that page). */
  location: string;
  name: string;
  /** What you'll see, e.g. "lift lines, snow stake, base area" */
  shows: string;
  /** page = a web page of cams; image = a still image URL; youtube = a YouTube video/live ID or URL */
  kind: 'page' | 'image' | 'youtube';
  /** For page: the page. For image: the image URL. For youtube: video ID or URL. */
  url: string;
  sourceName: string;
  sourceUrl: string;
  permission: WebcamPermission;
  permissionNote: string;
  lat?: number;
  lon?: number;
  /** Resort id from data/resorts.json; live YouTube cams with a resort appear on its /live/ wall. */
  resort?: string;
  addedOn: string;
}

/** A video for a location page, e.g. the owner's GoPro run. Hosted on YouTube, embedded click-to-play. */
export interface LocationVideo {
  title: string;
  /** YouTube link or 11-character video ID */
  youtube: string;
  /** e.g. "Run: Chip's Run to Big Emma" */
  description?: string;
  recordedOn?: string;
}

// ---------- generated: data/extras/ (collectors/extras.ts) ----------

/** NIFC WFIGS current wildfire perimeter. Rings are [lon, lat] pairs. */
export interface Fire {
  id: string;
  name: string;
  state: string;
  acres: number | null;
  containedPct: number | null;
  updated: string | null;
  rings: [number, number][][];
}

/** One avalanche forecast zone from avalanche.org (the centers' shared public map feed).
 *  polygons = list of polygons, each a list of rings ([lon, lat] pairs); the first ring is the outline. */
export interface AvalancheZone {
  id: string;
  name: string;
  center: string;
  centerId: string;
  centerLink: string;
  state: string;
  /** "low" | "moderate" | "considerable" | "high" | "extreme" | "no rating" */
  danger: string;
  /** 1-5, or -1 for no rating */
  level: number;
  color: string;
  /** The center's own one-line travel advice for this danger level, verbatim. */
  travelAdvice: string;
  /** The center's full forecast for this zone. */
  link: string;
  start: string | null;
  end: string | null;
  offSeason: boolean;
  /** True when the center has an avalanche warning or watch out for this zone. */
  warning: boolean;
  polygons: [number, number][][][];
}

// ---------- generated: data/osm/ski.json (collectors/osm-ski.ts) ----------

/** A ski run or lift from OpenStreetMap (ODbL). line = [lon, lat] pairs. */
export interface SkiWay {
  id: number;
  kind: 'run' | 'lift';
  /** run: novice | easy | intermediate | advanced | expert | freeride | extreme | '' ; lift: OSM aerialway value */
  type: string;
  name: string;
  resort: string;
  line: [number, number][];
}
