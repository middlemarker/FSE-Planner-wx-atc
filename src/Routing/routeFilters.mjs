const CATEGORY_RANK = { VFR: 0, MVFR: 1, IFR: 2, LIFR: 3 };

function numberSet(value) {
  return value !== '' && value != null && Number(value) > 0;
}

function pointsMatch(points, mode) {
  if (!mode) return true;
  if (!points?.length) return false;
  if (mode === 'covered') return points.every(point => point.state === 'covered');
  if (mode === 'live') return points.every(point => point.state === 'covered' && point.confidence !== 'booked');
  return true;
}

function categoryMatch(observations, phase, limit) {
  if (!limit) return true;
  const max = CATEGORY_RANK[limit];
  const rows = (observations || []).filter(item => item.phase === phase);
  if (!Number.isInteger(max) || !rows.length) return false;
  return rows.every(item => Number.isInteger(CATEGORY_RANK[item.category]) && CATEGORY_RANK[item.category] <= max);
}

/** Post-search ATC and weather focus. Blank fields do not exclude a route. */
export function matchesEnvironment(result, filter = {}) {
  const env = result?.environment;
  const active = numberSet(filter.minAtc) || filter.depAtc || filter.arrAtc || numberSet(filter.minTrack)
    || numberSet(filter.minWeather) || filter.depWx || filter.arrWx || filter.wxOnTarget;
  if (!active) return true;
  if (!env) return false;
  if (numberSet(filter.minAtc) && (Number(env.coverageScore) || 0) < Number(filter.minAtc)) return false;
  if (!pointsMatch(env.departures, filter.depAtc)) return false;
  if (!pointsMatch(env.arrivals, filter.arrAtc)) return false;
  if (numberSet(filter.minTrack) && (env.unknown || (Number(env.fraction) || 0) * 100 < Number(filter.minTrack))) return false;
  if (numberSet(filter.minWeather) && (Number(env.weatherScore) || 0) < Number(filter.minWeather)) return false;
  if (!categoryMatch(env.observations, 'departure', filter.depWx)) return false;
  if (!categoryMatch(env.observations, 'arrival', filter.arrWx)) return false;
  if (filter.wxOnTarget && (!(env.observations || []).length || env.observations.some(item => item.meets !== true))) return false;
  return true;
}
