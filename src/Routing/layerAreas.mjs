import pointInPolygon from 'point-in-polygon';

const BUILTIN = [
  { id: 'builtin:fse', name: 'FSE airports', group: 'Existing', kind: 'fse' },
  { id: 'builtin:zones', name: 'FSE airports landing area', group: 'Existing', kind: 'zones' },
  { id: 'builtin:sim', name: 'Simulator airports', group: 'Existing', kind: 'sim' },
  { id: 'builtin:jobs', name: 'Job and plane search', group: 'Existing', kind: 'jobs' },
  { id: 'builtin:route', name: 'Route finder', group: 'Existing', kind: 'route' },
];

let zoneKeysPromise = null;

export function polygonOf(points) {
  const ring = [];
  for (const point of points || []) {
    const lat = Number(point?.[0]);
    const lon = Number(point?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    ring.push([lat, lon]);
  }
  return ring.length >= 3 ? ring : null;
}

export function inPolygon(lat, lon, polygon) {
  if (!polygon || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return pointInPolygon([lat, lon], polygon)
    || pointInPolygon([lat, lon - 360], polygon)
    || pointInPolygon([lat, lon + 360], polygon);
}

export function existingLayerChoices(simLabel) {
  const simName = simLabel ? `${simLabel} airports` : 'Simulator airports';
  return BUILTIN.map(choice => choice.id === 'builtin:sim' ? { ...choice, name: simName } : { ...choice });
}

function airportCodes(values) {
  return [...new Set((values || [])
    .map(code => String(code).trim().toUpperCase())
    .filter(code => /^[A-Z0-9]{3,4}$/.test(code)))];
}

export function completeAirportFilter(filters) {
  return Array.isArray(filters?.size) && Array.isArray(filters?.surface) && Array.isArray(filters?.runway);
}

/** A custom layer can bias a search when it draws a region or names airports. */
export function customLayerChoice(record) {
  const info = record?.info || record?.layerInfo;
  const name = String(info?.display?.name || '').trim();
  const id = record?.id != null ? String(record.id) : '';
  if (!name || !id || id.startsWith('builtin:')) return null;
  const drawn = polygonOf(info.filters?.area);
  const gps = info.type === 'gps' ? polygonOf(info.data?.points) : null;
  const polygon = drawn || gps;
  const icaos = airportCodes(info.data?.icaos);
  const places = info.type === 'custom' && icaos.length > 0;
  if (!polygon && !places) return null;
  return {
    id,
    name,
    group: 'Custom',
    kind: polygon ? 'area' : 'list',
    polygon: polygon || null,
    icaos: places ? icaos : null,
    filters: info.filters || null,
  };
}

export function layerChoicesFromRecords(records, simLabel) {
  const custom = [];
  const seen = new Set();
  for (const record of records || []) {
    const choice = customLayerChoice(record);
    if (!choice || seen.has(choice.id)) continue;
    seen.add(choice.id);
    custom.push(choice);
  }
  custom.sort((a, b) => a.name.localeCompare(b.name));
  return [...existingLayerChoices(simLabel), ...custom];
}

export function choicesFromStorage(storage, simLabel) {
  const saved = storage?.get?.('layers', []) || [];
  return layerChoicesFromRecords(
    (Array.isArray(saved) ? saved : []).filter(item => item?.info && item.id != null),
    simLabel
  );
}

export function loadZoneKeys() {
  if (!zoneKeysPromise) {
    zoneKeysPromise = fetch('data/zones.json')
      .then(response => response.ok ? response.json() : {})
      .then(zones => new Set(Object.keys(zones || {})))
      .catch(() => new Set());
  }
  return zoneKeysPromise;
}

function collectJobIcaos(options, hideAirport, cleanLegsWithFlight) {
  const sim = options?.settings?.display?.sim;
  const set = new Set();
  let legs = {};
  try {
    legs = cleanLegsWithFlight(options.jobs || {}, options.flight || {}, options)?.[0] || {};
  } catch {
    legs = {};
  }
  for (const key of Object.keys(legs)) {
    const [from, to] = String(key).split('-');
    if (from) set.add(from);
    if (to) set.add(to);
  }
  for (const icao of Object.keys(options?.planes || {})) {
    if (hideAirport?.(icao, options.settings?.airport, sim)) continue;
    set.add(icao);
  }
  if (options?.fromIcao) set.add(options.fromIcao);
  if (options?.toIcao) set.add(options.toIcao);
  return set;
}

export async function resolveLayerContext({ selectedIds, choices, options, route, hideAirport, cleanLegsWithFlight, loadZones }) {
  const selected = new Set((selectedIds || []).map(id => String(id)));
  const chosen = (choices || []).filter(choice => selected.has(choice.id));
  const sim = options?.settings?.display?.sim;
  const context = {
    choices: chosen,
    sim,
    fse: new Set(),
    jobs: new Set(),
    route: new Set((route?.icaos || []).filter(Boolean)),
    zones: null,
    hidden: (icao, filters) => Boolean(hideAirport?.(icao, filters, sim)),
  };
  if (chosen.some(choice => choice.kind === 'fse')) {
    for (const icao of Object.keys(options?.icaodata || {})) {
      if (hideAirport?.(icao, options.settings?.airport, sim)) continue;
      context.fse.add(icao);
    }
  }
  if (chosen.some(choice => choice.kind === 'jobs') && cleanLegsWithFlight) {
    context.jobs = collectJobIcaos(options || {}, hideAirport, cleanLegsWithFlight);
  }
  if (chosen.some(choice => choice.kind === 'zones')) {
    try {
      context.zones = await (loadZones || loadZoneKeys)();
    } catch {
      context.zones = new Set();
    }
  }
  return context;
}

export function airportInChoice(icao, airport, choice, context) {
  if (!icao || !airport || !choice) return false;
  if (choice.kind === 'fse') return context?.fse?.has(icao) === true;
  if (choice.kind === 'zones') return context?.zones?.has(icao) === true;
  if (choice.kind === 'sim') {
    const sim = airport[context?.sim];
    return Array.isArray(sim) && sim.length > 0 && sim[0] !== null && sim[0] !== undefined;
  }
  if (choice.kind === 'jobs') return context?.jobs?.has(icao) === true;
  if (choice.kind === 'route') return context?.route?.has(icao) === true;
  if (choice.kind === 'list') {
    if (!choice.icaos?.includes(icao)) return false;
    if (completeAirportFilter(choice.filters) && context?.hidden) return !context.hidden(icao, choice.filters);
    return true;
  }
  if (choice.kind === 'area') {
    if (choice.icaos && !choice.icaos.includes(icao)) return false;
    // A drawn area and an ICAO list both apply. Settings cannot admit a point outside the polygon.
    if (!choice.polygon || !inPolygon(Number(airport.lat), Number(airport.lon), choice.polygon)) return false;
    if (polygonOf(choice.filters?.area) && completeAirportFilter(choice.filters) && context?.hidden) {
      return !context.hidden(icao, choice.filters);
    }
    return true;
  }
  return false;
}

export function memberLayerIds(icao, airport, context) {
  if (!context?.choices?.length) return [];
  const ids = [];
  for (const choice of context.choices) {
    if (airportInChoice(icao, airport, choice, context)) ids.push(choice.id);
  }
  return ids;
}
