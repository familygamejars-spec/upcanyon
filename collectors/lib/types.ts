// Shared data shapes. No Node imports here: the Astro site imports this file too.

export type LocationType = 'canyon' | 'resort' | 'freeway';

export interface FaqItem { q: string; a: string }

export interface Location {
  slug: string;
  name: string;
  shortName: string;
  type: LocationType;
  lat: number;
  lon: number;
  routes: string[];
  resorts: string[];
  intro: string;
  faq: FaqItem[];
}

/** Every generated data file is wrapped in this envelope. */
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
}
