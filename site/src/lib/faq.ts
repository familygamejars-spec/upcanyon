// FAQ for a location page: hand-written entries from data/locations.json (`faq`) first, then
// answers built from live data at build time (refreshed on every data deploy). The same list feeds
// the visible FAQ section and the FAQPage JSON-LD, so they can never disagree.
import {
  DANGER_LABEL, avalancheCurrent, avalancheFor, formatTime, getWeather, levelInfo, locationRoads, stateOf, tractionRouteStatus, tractionRules,
} from './data';
import type { Location } from './data';

export interface Faq { q: string; a: string }

/** UDOT location text without its internal project number: "SB I-15 at 200 N | PIN 22727" -> "SB I-15 at 200 N". */
export function cleanLocation(s: string | null | undefined): string {
  return (s ?? '').replace(/\s*\|\s*PIN\s*\d+\s*$/i, '').trim();
}

/** Full closures on this location right now, from the state 511 feed (UDOT or Idaho 511). */
export function closuresNow(l: Location) {
  return locationRoads(l).events.filter((e) => e.fullClosure);
}

export function locationFaq(l: Location): Faq[] {
  const out: Faq[] = [];
  for (const f of l.faq ?? []) if (f.q && f.a) out.push({ q: f.q, a: f.a });
  const roads = locationRoads(l);
  const w = getWeather(l.slug);
  const updated = roads.roadsStored?.updatedAt;
  const asOf = updated ? ` (as of ${formatTime(updated)})` : '';
  const roadSource = stateOf(l) === 'ID' ? 'Idaho 511' : 'UDOT';

  // Chains / 4WD: only where a traction-law route is defined (Utah canyons).
  const route = tractionRules.routes.find((r) => r.location === l.slug);
  if (route) {
    const t = tractionRouteStatus(route.id);
    const now =
      t.status === 'in-effect' ? `Yes, right now UDOT reports traction law restrictions on ${route.name}${asOf}.`
      : t.status === 'closed' ? `The road is closed right now${asOf}, so no one can drive up.`
      : t.status === 'not-in-effect' ? `Not right now: UDOT isn't reporting traction law restrictions on ${route.name}${asOf}.`
      : `UDOT hasn't reported a status for ${route.name} in the latest update.`;
    out.push({
      q: `Do I need chains or 4WD for ${l.name} today?`,
      a: `${now} When the traction law is on, AWD and 4WD vehicles need M+S or snowflake (3PMSF) tires, and 2WD vehicles need snowflake tires or chains. Our chain checker on this page tells you whether your car meets it. Requirements can change during storms, so check UDOT before you go.`,
    });
  }

  // Resort pages: people asking "is Pomerelle open" may mean the ski area, and we only know the road.
  out.push({
    q: l.type === 'resort' ? `Is the road to ${l.name} open right now?` : `Is ${l.name} open right now?`,
    a: roads.roads.length
      ? `${levelInfo[roads.level].label}${asOf}, based on ${roadSource} road reports for ${roads.roads.length === 1 ? 'the road' : `${roads.roads.length} road segments`} in this area. The status refreshes automatically, usually within the hour; the time above shows how fresh it is.`
      : l.roadNote ?? `${roadSource} isn't reporting road conditions for this area at the moment. Check the cameras and forecast on this page.`,
  });

  // Freeways: "when will I-15 reopen" is the top closure-day search. Answer from live closure events.
  if (l.type === 'freeway') {
    const closures = closuresNow(l);
    const name = l.name.replace(/\s*\(.*\)$/, '');
    out.push({
      q: `When will ${name} reopen?`,
      a: closures.length === 0
        ? `${roadSource} isn't reporting any full closure on ${name}${asOf}. If you're stuck in a backup, it's likely a crash or lane closure: see "Incidents & roadwork nearby" on this page.`
        : closures.map((e) => `${cleanLocation(e.location) || `${e.roadway}${e.direction ? ` ${e.direction}` : ''}`} is closed (${e.description.replace(/\.$/, '')}). ${e.plannedEnd ? `${roadSource} expects it to reopen by ${formatTime(e.plannedEnd)}.` : `${roadSource} hasn't posted a reopening time.`}`).join(' ')
          + ' Times are estimates and can change; this page refreshes about every 10 minutes.',
    });
  }

  const snow = w?.data.snow;
  if (snow) {
    out.push({
      q: `How much snow is forecast for ${l.name}?`,
      a: `The National Weather Service forecasts ${snow.next24In}" in the next 24 hours, ${snow.next48In}" in 48 hours and ${snow.next72In}" in 72 hours for this spot. The forecast refreshes about every 30 minutes.`,
    });
  }

  const avy = avalancheFor(l);
  if (avy) {
    const z = avy.zone;
    const where = `the ${z.name} zone (${z.center})`;
    out.push({
      q: `What is the avalanche danger near ${l.name}?`,
      a: avalancheCurrent(z)
        ? `${DANGER_LABEL[z.level]} (${z.level} of 5) in ${where}, valid until ${formatTime(z.end)}. That rating is for the backcountry; open ski resorts do their own avalanche control. Read the full forecast at ${z.link} before heading out.`
        : `${z.center} has no current rating for ${where}. Check ${z.link} before heading into the backcountry.`,
    });
  }

  // Skip on single-resort pages, where the answer would just repeat the page name.
  if (l.resorts.length && !(l.type === 'resort' && l.resorts.length === 1)) {
    out.push({
      q: `Which ski resorts are reached through ${l.name}?`,
      a: `${l.resorts.join(', ')}. See "Which passes work here?" on this page for the season passes each one takes.`,
    });
  }

  out.push({
    q: 'Where does this information come from?',
    a: `Road conditions, cameras and incidents come from ${roadSource}; weather, alerts and snow forecasts from the National Weather Service. UpCanyon collects them automatically and isn't affiliated with either. Always check official sources before you drive.`,
  });
  return out;
}
