// Traction / chain checker logic. Pure functions over data/traction-rules.json, used by the
// browser widget and by the tests. No network, no state.

export type Drive = '2wd' | 'awd' | '4wd';
export type Tires = 'ms' | '3pmsf' | 'other';
export type YesNo = 'yes' | 'no';
export type Tread = 'yes' | 'no' | 'unknown';

export interface Alternative { tires?: Tires[]; minTread32?: number | null; devices?: boolean }
export interface TractionClass {
  name: string;
  summary: string;
  appliesToPassengerVehicles: boolean;
  requirements?: { awd: Alternative[]; '2wd': Alternative[] };
  quote: string;
  source: string;
}
export interface Route { id: string; name: string; class: string; location: string; udotRoads: string[]; uncertain?: string }
export interface Rules {
  lastVerified: string;
  sources: { name: string; url: string; checked: string }[];
  classes: Record<string, TractionClass>;
  routes: Route[];
  uncertain: string[];
}

export interface Input { drive: Drive; tires: Tires; devices: YesNo; tread: Tread; route: string }
export type Verdict = 'meets' | 'does-not-meet' | 'unsure';
export interface Result {
  verdict: Verdict;
  className: string;
  /** Plain-words explanation of the verdict. */
  reason: string;
  /** What would make the vehicle qualify (empty when it already does). */
  fix: string;
  /** Whether this route's class asks about tread depth at all. */
  treadMatters: boolean;
}

const TIRE_WORDS: Record<Tires, string> = {
  ms: 'M+S tires',
  '3pmsf': 'snow tires (3-peak mountain snowflake)',
  other: 'tires without an M+S or snowflake marking',
};

/** AWD and 4WD are treated the same by the rule. */
const driveKey = (d: Drive): 'awd' | '2wd' => (d === '2wd' ? '2wd' : 'awd');

export function treadMatters(rules: Rules, routeId: string): boolean {
  const r = rules.routes.find((x) => x.id === routeId);
  const c = r && rules.classes[r.class];
  return !!c?.requirements?.awd.concat(c.requirements['2wd']).some((a) => a.tires && a.minTread32);
}

export function check(rules: Rules, input: Input): Result {
  const route = rules.routes.find((r) => r.id === input.route);
  if (!route) throw new Error(`Unknown route ${input.route}`);
  const cls = rules.classes[route.class];
  if (!cls?.requirements) throw new Error(`Class ${route.class} has no passenger-vehicle requirements`);
  const alts = cls.requirements[driveKey(input.drive)];
  const tread = treadMatters(rules, route.id);
  const driveWord = input.drive === '2wd' ? '2WD' : input.drive.toUpperCase();

  const tireAlt = alts.find((a) => a.tires);
  const tireOk = !!tireAlt?.tires?.includes(input.tires);
  const minTread = tireAlt?.minTread32 ?? null;
  const devicesOk = input.devices === 'yes' && alts.some((a) => a.devices);
  const allowed = (tireAlt?.tires ?? []).map((t) => TIRE_WORDS[t]).join(' or ');

  // Tires alone qualify?
  let tiresQualify: boolean | 'unknown' = tireOk;
  if (tireOk && minTread) tiresQualify = input.tread === 'yes' ? true : input.tread === 'no' ? false : 'unknown';

  if (tiresQualify === true) {
    return {
      verdict: 'meets', className: cls.name, treadMatters: tread, fix: '',
      reason: `A ${driveWord} vehicle with ${TIRE_WORDS[input.tires]} on all wheels${minTread ? ` and at least ${minTread}/32" of tread` : ''} meets ${cls.name}.`,
    };
  }
  if (devicesOk) {
    const why = !tireOk
      ? `Your ${TIRE_WORDS[input.tires]} don't qualify on their own for a ${driveWord} vehicle, but`
      : tiresQualify === false
        ? `Your tires have less than ${minTread}/32" of tread, but`
        : `We can't tell if your tread is deep enough, but`;
    return {
      verdict: 'meets', className: cls.name, treadMatters: tread, fix: '',
      reason: `${why} carrying chains or socks that fit meets ${cls.name}. Put them on when signs say "Traction Devices Required".`,
    };
  }
  if (tiresQualify === 'unknown') {
    return {
      verdict: 'unsure', className: cls.name, treadMatters: tread,
      reason: `Your tires are the right kind, but ${cls.name} also needs at least ${minTread}/32" of tread on every tire.`,
      fix: `Check your tread (a tire shop can measure it, or use a tread gauge), or carry chains or socks that fit.`,
    };
  }
  return {
    verdict: 'does-not-meet', className: cls.name, treadMatters: tread,
    reason: !tireOk
      ? `A ${driveWord} vehicle needs ${allowed} on all wheels for ${cls.name}. ${TIRE_WORDS[input.tires][0].toUpperCase()}${TIRE_WORDS[input.tires].slice(1)} don't count, and you don't have chains or socks.`
      : `Your tires are the right kind, but ${cls.name} needs at least ${minTread}/32" of tread, and you don't have chains or socks.`,
    fix: !tireOk
      ? `Get ${allowed} on all four wheels, or carry chains or socks that fit at least two drive tires.`
      : `Replace worn tires, or carry chains or socks that fit at least two drive tires.`,
  };
}
