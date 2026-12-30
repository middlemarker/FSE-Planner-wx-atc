export const RULER_HOURS = 12;
export const RULER_MATCH_MS = 45 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function rulerTargetMs(nowMs, offsetHours) {
  const offset = Math.max(-RULER_HOURS, Math.min(RULER_HOURS, Number(offsetHours) || 0));
  return nowMs + offset * HOUR_MS;
}

export function rulerClockLabel(nowMs, offsetHours) {
  const offset = Math.max(-RULER_HOURS, Math.min(RULER_HOURS, Number(offsetHours) || 0));
  const clock = `${new Date(rulerTargetMs(nowMs, offset)).toISOString().slice(11, 16)}Z`;
  if (offset === 0) return `Live · ${clock}`;
  const sign = offset > 0 ? '+' : '−';
  return `${sign}${Math.abs(offset)}h · ${clock}`;
}

export function sliceIdForInstant(ms) {
  if (!Number.isFinite(ms)) return null;
  return `t${new Date(ms).toISOString().replace(/[-:]/g, '').replace('.000Z', 'Z')}`;
}

export function instantFromSliceId(id) {
  const match = /^t(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(id || '');
  if (!match) return null;
  const ms = Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function gibsTimeToken(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/** Nearest historical or forecast frame. `latest` is the live alias and is not a ruler step. */
export function pickWeatherFrame(layers, targetMs, { future = false } = {}) {
  let best = null;
  let bestDelta = Infinity;
  let bestStart = Infinity;
  for (const layer of layers || []) {
    const historical = layer.kind === 'recent';
    if (future ? layer.kind !== 'forecast' : !historical) continue;
    for (const slice of layer.slices || []) {
      if (!slice || slice.id === 'latest') continue;
      const start = Date.parse(slice.valid_start || '');
      if (!Number.isFinite(start)) continue;
      const delta = Math.abs(start - targetMs);
      if (delta < bestDelta || (delta === bestDelta && start < bestStart)) {
        bestDelta = delta;
        bestStart = start;
        best = { provider: layer.id, slice: slice.id, validStart: slice.valid_start };
      }
    }
  }
  if (!best || bestDelta > RULER_MATCH_MS) return null;
  return best;
}
