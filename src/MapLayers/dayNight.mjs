const DEG = Math.PI / 180;
const MERCATOR_LIMIT = 85.05112878;

function wrap360(deg) {
  return ((deg % 360) + 360) % 360;
}

function wrap180(deg) {
  return wrap360(deg + 180) - 180;
}

/** Julian Date from a UTC instant. ΔT is ignored; a map shade does not need it. */
export function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** Declination and the longitude where the sun is overhead. */
export function sunPosition(date) {
  const n = julianDate(date) - 2451545.0;
  const meanLongitude = (280.460 + 0.9856474 * n) * DEG;
  const anomaly = (357.528 + 0.9856003 * n) * DEG;
  const ecliptic = meanLongitude + DEG * (1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly));
  const centuries = n / 36525;
  const tilt = (23.43929111 - centuries * (46.8150 + centuries * (0.00059 - centuries * 0.001813)) / 3600) * DEG;
  const rightAscension = Math.atan2(Math.sin(ecliptic) * Math.cos(tilt), Math.cos(ecliptic));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
  const greenwich = wrap360(280.46061837 + 360.98564736629 * n + 0.000387933 * centuries * centuries - centuries ** 3 / 38710000);
  return {
    declinationDeg: declination / DEG,
    subsolarLon: wrap180(rightAscension / DEG - greenwich),
    rightAscensionDeg: rightAscension / DEG,
    greenwichDeg: greenwich,
  };
}

function hourAngleDeg(lon, sun) {
  return sun.greenwichDeg + lon - sun.rightAscensionDeg;
}

/** True when the sun is below the horizon. The limb is counted as day. */
export function isNight(lat, lon, date) {
  const sun = sunPosition(date);
  const dec = sun.declinationDeg * DEG;
  const ha = hourAngleDeg(lon, sun) * DEG;
  const sine = Math.sin(lat * DEG) * Math.sin(dec) + Math.cos(lat * DEG) * Math.cos(dec) * Math.cos(ha);
  return sine < 0;
}

/**
 * Night-side ring for a Leaflet polygon. Longitudes run past the antimeridian
 * so the fill stays one piece on a Web Mercator map. The ring closes through
 * the pole that is in darkness.
 */
export function nightRing(date, stepDeg = 1) {
  const sun = sunPosition(date);
  const dec = sun.declinationDeg * DEG;
  const tanDec = Math.tan(dec);
  const points = [];
  const step = stepDeg > 0 ? stepDeg : 1;
  for (let lon = -360; lon <= 360 + 1e-9; lon += step) {
    const ha = hourAngleDeg(lon, sun) * DEG;
    let lat = Math.atan2(-Math.cos(ha), tanDec || 1e-8) / DEG;
    if (lat > MERCATOR_LIMIT) lat = MERCATOR_LIMIT;
    if (lat < -MERCATOR_LIMIT) lat = -MERCATOR_LIMIT;
    points.push([lat, lon]);
  }
  const darkPole = (sun.declinationDeg < 0 ? 1 : -1) * MERCATOR_LIMIT;
  return [[darkPole, -360], ...points, [darkPole, 360]];
}
