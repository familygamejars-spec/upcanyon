// Search titles and descriptions for location pages. Worded like the questions people type into
// Google ("is provo canyon open", "i 15 road conditions today", "bogus basin webcam"), taken from
// the Search Console query report on 2026-12-12. The description never states the live status:
// Google caches it for days, and a stale "Open" on a closed canyon would mislead drivers.
import { STATE_NAME, stateOf } from './data';
import type { Location } from './data';

/** The name people search for: `seoName`, or `name` without its "(...)" part. */
export const searchName = (l: Location) => l.seoName ?? l.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();

export function locationTitle(l: Location): string {
  const n = searchName(l);
  if (l.type === 'canyon') return `Is ${n} Open? Road Conditions, Traction Law & Cams | UpCanyon`;
  if (l.type === 'freeway') return `${n}, ${STATE_NAME[stateOf(l)]} Road Conditions Today: Closures & Cams | UpCanyon`;
  return `${n} Road Conditions, Webcams & Snow Forecast | UpCanyon`;
}

export function locationDescription(l: Location): string {
  const n = searchName(l);
  const src = stateOf(l) === 'ID' ? 'Idaho 511' : 'UDOT';
  const resorts = l.resorts.filter((r) => !n.includes(r));
  const to = resorts.length ? ` to ${resorts.join(' and ')}` : '';
  if (l.type === 'canyon') {
    return `Is ${n} open right now? Live ${src} road status${to}, traction law and chain check, road cams, avalanche danger and the 7-day snow forecast. Road status updates every 10 minutes.`;
  }
  if (l.type === 'freeway') {
    return `Is ${n} open right now? Live ${src} closures, crashes, roadwork, road cams and weather for ${l.name}. Road status updates every 10 minutes.`;
  }
  return `${n} road conditions now: live ${src} road status${to}, webcams, 24/48/72-hour snow forecast and avalanche danger. Road status updates every 10 minutes.`;
}
