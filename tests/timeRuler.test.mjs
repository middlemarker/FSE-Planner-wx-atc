import test from 'node:test';
import assert from 'node:assert/strict';
import { instantFromSliceId, pickWeatherFrame, rulerClockLabel, rulerTargetMs, sliceIdForInstant } from '../src/MapLayers/timeRuler.mjs';

const now = Date.parse('2026-12-30T12:00:00.000Z');

test('the ruler is centered on the current UTC instant', () => {
  assert.equal(rulerTargetMs(now, 0), now);
  assert.equal(new Date(rulerTargetMs(now, -3)).toISOString(), '2026-12-30T09:00:00.000Z');
  assert.equal(new Date(rulerTargetMs(now, 12)).toISOString(), '2026-12-31T00:00:00.000Z');
  assert.equal(rulerTargetMs(now, 40), rulerTargetMs(now, 12));
  assert.equal(rulerClockLabel(now, 0), 'Live · 12:00Z');
  assert.equal(rulerClockLabel(now, -2), '−2h · 10:00Z');
  const id = sliceIdForInstant(now);
  assert.equal(id, 't20261230T120000Z');
  assert.equal(instantFromSliceId(id), now);
});

test('past hours use observations and future hours use forecasts when a frame is close', () => {
  const layers = [
    { id: 'cloud_cover_mosaic', kind: 'recent', slices: [
      { id: 't20261230T100000Z', valid_start: '2026-12-30T10:00:00.000Z' },
      { id: 'latest', valid_start: '2026-12-30T11:00:00.000Z' },
    ] },
    { id: 'cloud_cover_daily', kind: 'daily_composite', slices: [
      { id: 'latest', valid_start: '2026-12-29T00:00:00.000Z' },
    ] },
    { id: 'precipitation_recent', kind: 'recent', slices: [
      { id: 't20261230T093000Z', valid_start: '2026-12-30T09:30:00.000Z' },
    ] },
    { id: 'precipitation_forecast', kind: 'forecast', slices: [
      { id: 'soon', valid_start: '2026-12-30T12:30:00.000Z' },
    ] },
  ];
  assert.equal(pickWeatherFrame(layers, rulerTargetMs(now, -2), { future: false }).slice, 't20261230T100000Z');
  assert.equal(pickWeatherFrame(layers.filter(layer => layer.id.startsWith('precipitation')), rulerTargetMs(now, 1), { future: true }).provider, 'precipitation_forecast');
  assert.equal(pickWeatherFrame(layers.filter(layer => layer.id.startsWith('cloud')), rulerTargetMs(now, 4), { future: true }), null);
  assert.equal(pickWeatherFrame(layers.filter(layer => layer.id.startsWith('precipitation')), rulerTargetMs(now, -8), { future: false }), null);
});
