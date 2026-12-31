import test from 'node:test';
import assert from 'node:assert/strict';
import { runSearch } from '../src/Routing/routingCore.mjs';
import { distanceNm } from '../src/Environment/geometry.mjs';
import { areaScore, describePreference, fleetAllows, normalizePreferences, planeKind, preferenceFactor } from '../src/Routing/preferences.mjs';
import { airportInChoice, customLayerChoice, inPolygon, memberLayerIds, resolveLayerContext } from '../src/Routing/layerAreas.mjs';

const geo = {
  getDistance: (a, b) => distanceNm(a, b) * 1852,
  convertDistance: meters => meters / 1852,
  getRhumbLineBearing: (a, b) => b[0] >= a[0] ? 90 : 270,
};

test('owned aircraft are the zero-price planes, and FSE all-in planes stay separate', () => {
  assert.equal(planeKind({ dry: 0, wet: 0 }), 'owned');
  assert.equal(planeKind({ dry: 120, wet: 0 }), 'rental');
  assert.equal(planeKind({ dry: 0, wet: 0, allin: true }), 'allin');
  assert.equal(fleetAllows({ dry: 0, wet: 0 }, 'owned'), true);
  assert.equal(fleetAllows({ dry: 80, wet: 0 }, 'owned'), false);
  assert.equal(fleetAllows({ dry: 0, wet: 0, allin: true }, 'all'), false);
  assert.equal(fleetAllows({ dry: 80, wet: 0 }, 'all'), true);
});

test('an area raises a route that stays inside and keeps a route that leaves', () => {
  const src = {
    AAAA: { c: [0, 0], country: 'Norway', layers: ['region'] },
    BBBB: { c: [1, 0], country: 'Norway', layers: ['region'] },
    FARA: { c: [10, 0], country: 'Spain', layers: [] },
  };
  const preferences = { layers: ['region'], nearStartNm: 0, homeward: false, fewerLegs: false, home: null, maxHops: 4 };
  const inside = { icaos: ['AAAA', 'BBBB'], pay: 40 };
  const outside = { icaos: ['AAAA', 'FARA'], pay: 400 };
  assert.equal(areaScore(inside.icaos, src, preferences), 1);
  assert.equal(areaScore(outside.icaos, src, preferences), 0.5);
  assert.ok(preferenceFactor(inside, src, preferences) > preferenceFactor(outside, src, preferences));
  assert.ok(preferenceFactor(outside, src, preferences) > 1);
  const described = describePreference(outside, src, preferences);
  assert.equal(described.area, 50);
  assert.equal(described.homeward, null);
});

test('search keeps a lower-paying route inside the preferred area', () => {
  const src = {};
  for (const [id, x, country] of [['AAAA', 0, 'Norway'], ['BBBB', 1, 'Norway'], ['FARA', 10, 'Spain']]) {
    src[id] = { c: [x, 0], r: [], country, layers: id === 'FARA' ? [] : ['region'] };
  }
  function job(a, b, pay) {
    src[a].j ||= new Map();
    src[a].j.set(b, { distance: Math.round(distanceNm(src[a].c, src[b].c)), direction: 90, cargos: { TripOnly: [{ from: a, to: b, pax: 1, kg: 77, pay, id: a + b }], VIP: [] } });
    src[b].r.push(a);
  }
  job('AAAA', 'BBBB', 40);
  job('AAAA', 'FARA', 400);
  const options = { range: 2000, speed: 120, gph: 10, maxKg: 1500, maxPax: 4, maxCargo: 600, minPaxLoad: 0, minCargoLoad: 0, maxStops: 0, maxEmptyLeg: 20, model: 'test', resultLimit: 1 };
  const base = { src, fromIcao: 'AAAA', toIcao: null, heading: false, maxHops: 2, maxBadLegs: 1, options };
  const plain = runSearch(structuredClone(base), { geo }).results.map(route => route.icaos.join('-'));
  assert.deepEqual(plain, ['AAAA-FARA']);
  base.options.preferences = { layers: ['region'], nearStartNm: 0, homeward: false, fewerLegs: false, home: null, maxHops: 2 };
  const biased = runSearch(structuredClone(base), { geo }).results.map(route => route.icaos.join('-')).sort();
  assert.deepEqual(biased, ['AAAA-BBBB', 'AAAA-FARA']);
});

test('saved radius areas are dropped and layer ids are kept', () => {
  const stored = normalizePreferences({
    areas: [{ icao: 'ENGM', lon: 10, lat: 60, radiusNm: 250 }],
    countries: ['Norway'],
    layers: ['builtin:sim', 'builtin:sim', ' norway '],
  });
  assert.equal(stored.areas, undefined);
  assert.equal(stored.countries, undefined);
  assert.deepEqual(stored.layers, ['builtin:sim', 'norway']);
});

test('a drawn area contains the airports inside it, including across the dateline', () => {
  const polygon = [[-1, -1], [-1, 2], [1, 2], [1, -1]];
  assert.equal(inPolygon(0, 0, polygon), true);
  assert.equal(inPolygon(0, 1, polygon), true);
  assert.equal(inPolygon(0, 10, polygon), false);
  assert.equal(inPolygon(0, -179.5, [[-1, 179], [-1, 181], [1, 181], [1, 179]]), true);
  const choice = customLayerChoice({
    id: 'norway',
    info: {
      type: 'all',
      display: { name: 'Southern Norway' },
      filters: { area: polygon, size: [0, 23500], surface: [1], runway: [0, 30000] },
      data: {},
    },
  });
  assert.equal(choice.kind, 'area');
  const context = { choices: [choice], hidden: (icao, filters) => !inPolygon(icao === 'FARA' ? 0 : 0, icao === 'FARA' ? 10 : 0, filters.area) };
  assert.deepEqual(memberLayerIds('AAAA', { lat: 0, lon: 0 }, context), ['norway']);
  assert.deepEqual(memberLayerIds('FARA', { lat: 0, lon: 10 }, context), []);
});

test('a custom airport list is a place set and a short GPS trace is not an area', () => {
  const list = customLayerChoice({
    id: 'mine',
    info: { type: 'custom', display: { name: 'Mine' }, filters: {}, data: { icaos: ['ENGM', 'engm', 'not an airport'] } },
  });
  assert.equal(list.kind, 'list');
  assert.deepEqual(list.icaos, ['ENGM']);
  assert.equal(airportInChoice('ENGM', { lat: 60, lon: 11 }, list, {}), true);
  assert.equal(airportInChoice('ENBR', { lat: 60, lon: 5 }, list, {}), false);
  assert.equal(customLayerChoice({
    id: 'pt',
    info: { type: 'gps', display: { name: 'Two points' }, filters: {}, data: { points: [[60, 10, 'a'], [61, 11, 'b']] } },
  }), null);
  const ring = customLayerChoice({
    id: 'ring',
    info: { type: 'gps', display: { name: 'Ring' }, filters: {}, data: { points: [[0, 0, 'a'], [0, 1, 'b'], [1, 0, 'c']] } },
  });
  assert.equal(ring.kind, 'area');
  assert.equal(inPolygon(0.2, 0.2, ring.polygon), true);
  assert.equal(customLayerChoice({ id: 'all', info: { type: 'all', display: { name: 'Every airport' }, filters: {}, data: {} } }), null);
});

test('a custom list and a drawn area both have to contain the airport', () => {
  const polygon = [[-1, -1], [-1, 2], [1, 2], [1, -1]];
  const choice = customLayerChoice({
    id: 'both',
    info: {
      type: 'custom',
      display: { name: 'Listed box' },
      filters: { area: polygon, size: [0, 23500], surface: [1, 2, 3, 4, 5, 7], runway: [0, 30000] },
      data: { icaos: ['AAAA', 'FARA', 'fara'] },
    },
  });
  assert.equal(choice.kind, 'area');
  assert.deepEqual(choice.icaos, ['AAAA', 'FARA']);
  const context = { choices: [choice], hidden: () => false };
  assert.equal(airportInChoice('AAAA', { lat: 0, lon: 0 }, choice, context), true);
  assert.equal(airportInChoice('FARA', { lat: 0, lon: 10 }, choice, context), false);
  assert.equal(airportInChoice('BBBB', { lat: 0, lon: 0 }, choice, context), false);
  assert.deepEqual(memberLayerIds('AAAA', { lat: 0, lon: 0 }, context), ['both']);
  assert.deepEqual(memberLayerIds('FARA', { lat: 0, lon: 10 }, context), []);
});

test('existing layers use the airports already on that layer', async () => {
  const choices = [
    { id: 'builtin:sim', name: 'MSFS airports', group: 'Existing', kind: 'sim' },
    { id: 'builtin:route', name: 'Route finder', group: 'Existing', kind: 'route' },
    { id: 'builtin:jobs', name: 'Job and plane search', group: 'Existing', kind: 'jobs' },
  ];
  const options = {
    settings: { display: { sim: 'msfs' }, airport: {} },
    icaodata: {},
    jobs: {},
    flight: {},
    planes: { ENGM: [{}] },
    fromIcao: 'ENBR',
  };
  const context = await resolveLayerContext({
    selectedIds: ['builtin:sim', 'builtin:route', 'builtin:jobs'],
    choices,
    options,
    route: { icaos: ['ENTC'] },
    hideAirport: () => false,
    cleanLegsWithFlight: () => [{ 'ENVA-ENCN': {} }],
    loadZones: async () => new Set(),
  });
  const inside = { lat: 60, lon: 11, msfs: [60, 11] };
  const outside = { lat: 60, lon: 11, msfs: [null] };
  assert.deepEqual(memberLayerIds('ENGM', inside, context).sort(), ['builtin:jobs', 'builtin:sim']);
  assert.deepEqual(memberLayerIds('ENBR', outside, context), ['builtin:jobs']);
  assert.deepEqual(memberLayerIds('ENVA', outside, context), ['builtin:jobs']);
  assert.deepEqual(memberLayerIds('ENTC', outside, context), ['builtin:route']);
});
