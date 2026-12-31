import { distanceNm } from '../Environment/geometry.mjs';

export function planeKind(plane) {
  if (plane?.allin) return 'allin';
  const dry = Number(plane?.dry) || 0;
  const wet = Number(plane?.wet) || 0;
  return dry <= 0 && wet <= 0 ? 'owned' : 'rental';
}

export function fleetAllows(plane, fleet) {
  const kind = planeKind(plane);
  if (fleet === 'owned') return kind === 'owned';
  if (fleet === 'rental') return kind === 'rental';
  return kind !== 'allin';
}

export function normalizePreferences(value = {}) {
  const near = Math.round(Number(value.nearStartNm) || 0);
  return {
    fleet: ['owned', 'rental', 'all'].includes(value.fleet) ? value.fleet : 'owned',
    layers: [...new Set((value.layers || []).map(id => String(id).trim()).filter(Boolean))],
    nearStartNm: near >= 20 ? Math.min(1500, near) : 0,
    homeward: Boolean(value.homeward),
    fewerLegs: Boolean(value.fewerLegs),
    home: Array.isArray(value.home) && value.home.length === 2 && value.home.every(Number.isFinite) ? value.home.map(Number) : null,
    maxHops: Math.max(1, Math.round(Number(value.maxHops) || 5)),
  };
}

export function areaBiasActive(preferences) {
  return Boolean(preferences?.layers?.length || preferences?.nearStartNm);
}

export function preferencesActive(preferences) {
  return Boolean(areaBiasActive(preferences) || preferences?.homeward || preferences?.fewerLegs);
}

export function srcFromAirports(icaos, icaodata, tag) {
  const src = {};
  for (const icao of icaos || []) {
    const airport = icaodata?.[icao];
    if (!airport) continue;
    src[icao] = {
      c: [Number(airport.lon), Number(airport.lat)],
      country: airport.country || '',
      layers: tag ? tag(icao, airport) : [],
    };
  }
  return src;
}

function airportPreferred(icao, src, preferences, start) {
  const airport = src?.[icao];
  if (!airport?.c) return false;
  const selected = preferences.layers;
  if (selected?.length && airport.layers?.some(id => selected.includes(id))) return true;
  if (preferences.nearStartNm && start && src[start]?.c && distanceNm(airport.c, src[start].c) <= preferences.nearStartNm) return true;
  return false;
}

/** Share of route distance whose endpoints fall in a preferred area. 0–1. */
export function areaScore(icaos, src, preferences) {
  if (!areaBiasActive(preferences) || !icaos || icaos.length < 2) return 0;
  let inside = 0;
  let total = 0;
  for (let i = 1; i < icaos.length; i++) {
    const from = src?.[icaos[i - 1]];
    const to = src?.[icaos[i]];
    if (!from?.c || !to?.c) continue;
    const distance = distanceNm(from.c, to.c);
    if (!(distance > 0)) continue;
    const credit = (Number(airportPreferred(icaos[i - 1], src, preferences, icaos[0])) + Number(airportPreferred(icaos[i], src, preferences, icaos[0]))) / 2;
    inside += credit * distance;
    total += distance;
  }
  return total ? inside / total : 0;
}

/** How much closer the destination is to the aircraft home than the departure. 0–1. */
export function homewardScore(icaos, src, home) {
  if (!home || !icaos || icaos.length < 2) return 0;
  const start = src?.[icaos[0]]?.c;
  const end = src?.[icaos[icaos.length - 1]]?.c;
  if (!start || !end) return 0;
  const fromHome = distanceNm(start, home);
  const toHome = distanceNm(end, home);
  if (!(fromHome > 1)) return toHome <= 1 ? 1 : 0;
  return Math.max(0, Math.min(1, (fromHome - toHome) / fromHome));
}

export function fewerLegsScore(icaos, maxHops) {
  const legs = Math.max(1, (icaos?.length || 2) - 1);
  const cap = Math.max(1, Number(maxHops) || 1);
  if (cap <= 1) return legs === 1 ? 1 : 0;
  return Math.max(0, Math.min(1, (cap - legs) / (cap - 1)));
}

/** Pay multiplier. Always at least 1, so a route outside the bias is never dropped. */
export function preferenceFactor(route, src, preferences) {
  if (!preferencesActive(preferences)) return 1;
  let factor = 1;
  if (areaBiasActive(preferences)) factor += 0.45 * areaScore(route.icaos, src, preferences);
  if (preferences.homeward) factor += 0.25 * homewardScore(route.icaos, src, preferences.home);
  if (preferences.fewerLegs) factor += 0.15 * fewerLegsScore(route.icaos, preferences.maxHops);
  return factor;
}

export function describePreference(route, src, preferences) {
  if (!preferencesActive(preferences)) return null;
  return {
    area: areaBiasActive(preferences) ? Math.round(100 * areaScore(route.icaos, src, preferences)) : null,
    homeward: preferences.homeward ? Math.round(100 * homewardScore(route.icaos, src, preferences.home)) : null,
    fewerLegs: preferences.fewerLegs ? Math.round(100 * fewerLegsScore(route.icaos, preferences.maxHops)) : null,
    factor: preferenceFactor(route, src, preferences),
  };
}
