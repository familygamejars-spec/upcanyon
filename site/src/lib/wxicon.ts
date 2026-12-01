// Pick a weather picture for an NWS forecast period. NWS puts its condition code in the period's
// icon URL, e.g. https://api.weather.gov/icons/land/night/ovc/snow,30 -> "ovc" then "snow".
// We draw our own icons (components/WeatherIcon.astro) instead of loading NWS images.
export type WxKind = 'clear' | 'partly' | 'cloudy' | 'rain' | 'snow' | 'mix' | 'thunder' | 'fog' | 'wind';

const CODE: Record<string, WxKind> = {
  skc: 'clear', few: 'clear', hot: 'clear', cold: 'clear',
  sct: 'partly', bkn: 'partly',
  ovc: 'cloudy',
  rain: 'rain', rain_showers: 'rain', rain_showers_hi: 'rain',
  snow: 'snow', blizzard: 'snow',
  rain_snow: 'mix', rain_sleet: 'mix', snow_sleet: 'mix', sleet: 'mix', fzra: 'mix', rain_fzra: 'mix', snow_fzra: 'mix',
  tsra: 'thunder', tsra_sct: 'thunder', tsra_hi: 'thunder',
  fog: 'fog', haze: 'fog', smoke: 'fog', dust: 'fog',
  wind_skc: 'wind', wind_few: 'wind', wind_sct: 'partly', wind_bkn: 'partly', wind_ovc: 'cloudy',
};
// Weather beats sky: "ovc/snow" is a snow day.
const RANK: WxKind[] = ['thunder', 'snow', 'mix', 'rain', 'fog', 'wind', 'cloudy', 'partly', 'clear'];

/** Lower = more significant weather (thunder first, clear last). */
export const wxRank = (k: WxKind) => RANK.indexOf(k);

export function wxKind(icon: string | null | undefined, text = ''): WxKind {
  const codes = (icon ?? '').match(/\/icons\/land\/(?:day|night)\/([^?]+)/)?.[1]
    .split('/').map((c) => CODE[c.split(',')[0]]).filter((k): k is WxKind => !!k) ?? [];
  if (codes.length) return codes.sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0];
  // Fallback: the forecast words.
  const t = text.toLowerCase();
  if (/thunder/.test(t)) return 'thunder';
  if (/snow|flurr|blizzard/.test(t)) return /rain|sleet|freezing/.test(t) ? 'mix' : 'snow';
  if (/sleet|freezing/.test(t)) return 'mix';
  if (/rain|shower|drizzle/.test(t)) return 'rain';
  if (/fog|haze|smoke/.test(t)) return 'fog';
  if (/overcast|cloudy/.test(t) && !/partly|mostly sunny|mostly clear/.test(t)) return 'cloudy';
  if (/partly|mostly/.test(t)) return 'partly';
  if (/wind|breezy/.test(t)) return 'wind';
  return 'clear';
}

export const WX_LABEL: Record<WxKind, string> = {
  clear: 'Clear', partly: 'Partly cloudy', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow',
  mix: 'Rain and snow mix', thunder: 'Thunderstorms', fog: 'Fog or haze', wind: 'Windy',
};
