const DEG = Math.PI / 180;
// Geometric center at apparent sunset: solar radius plus standard refraction.
const APPARENT_SUNSET_DEG = -0.833;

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

/** Solar elevation in degrees. Positive is above the horizon. */
export function sunElevationDeg(lat, lon, sun) {
  const dec = sun.declinationDeg * DEG;
  const ha = (sun.greenwichDeg + lon - sun.rightAscensionDeg) * DEG;
  const sine = Math.sin(lat * DEG) * Math.sin(dec) + Math.cos(lat * DEG) * Math.cos(dec) * Math.cos(ha);
  return Math.asin(Math.max(-1, Math.min(1, sine))) / DEG;
}

/** True when the sun is below the horizon. The limb is counted as day. */
export function isNight(lat, lon, date) {
  return sunElevationDeg(lat, lon, sunPosition(date)) < 0;
}

/**
 * Shade amount for night. Daylight stays clear. The shade rises while the
 * sun's disc crosses the horizon and is full once the sun has set.
 */
export function civilNightAlpha(elevationDeg) {
  if (elevationDeg >= 0) return 0;
  if (elevationDeg <= APPARENT_SUNSET_DEG) return 1;
  return elevationDeg / APPARENT_SUNSET_DEG;
}
