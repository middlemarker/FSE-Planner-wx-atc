import test from 'node:test';
import assert from 'node:assert/strict';
import { isNight, nightRing, sunPosition } from '../src/MapLayers/dayNight.mjs';

test('June noon leaves the Arctic in day and the Antarctic in night', () => {
  const date = new Date('2026-06-21T12:00:00Z');
  const sun = sunPosition(date);
  assert.ok(sun.declinationDeg > 22 && sun.declinationDeg < 24, sun.declinationDeg);
  assert.ok(Math.abs(sun.subsolarLon) < 5, sun.subsolarLon);
  assert.equal(isNight(50, 0, date), false);
  assert.equal(isNight(50, 180, date), true);
  assert.equal(isNight(70, 180, date), false);
  assert.equal(isNight(-80, 0, date), true);
});

test('December noon puts the Arctic in night and the Antarctic in day', () => {
  const date = new Date('2026-12-21T12:00:00Z');
  const sun = sunPosition(date);
  assert.ok(sun.declinationDeg < -22 && sun.declinationDeg > -24, sun.declinationDeg);
  assert.equal(isNight(80, 0, date), true);
  assert.equal(isNight(-80, 0, date), false);
  assert.equal(isNight(40, 0, date), false);
  assert.equal(isNight(40, 180, date), true);
});

test('equinox noon is day on the prime meridian and night on the date line', () => {
  const date = new Date('2026-03-20T12:00:00Z');
  const sun = sunPosition(date);
  assert.ok(Math.abs(sun.declinationDeg) < 1, sun.declinationDeg);
  assert.equal(isNight(45, 0, date), false);
  assert.equal(isNight(45, 180, date), true);
  assert.equal(isNight(0, 0, date), false);
  assert.equal(isNight(0, 150, date), true);
});

test('the night side of the ring matches the horizon', () => {
  const date = new Date('2026-06-21T18:00:00Z');
  const ring = nightRing(date, 1);
  const darkSouth = ring[0][0] < 0;
  for (const lon of [-120, -30, 10, 140]) {
    const boundary = ring.find(point => Math.abs(point[1] - lon) < 0.01);
    assert.ok(boundary, `missing boundary at ${lon}`);
    const towardNight = darkSouth ? boundary[0] - 8 : boundary[0] + 8;
    const towardDay = darkSouth ? boundary[0] + 8 : boundary[0] - 8;
    if (Math.abs(towardNight) < 75) assert.equal(isNight(towardNight, lon, date), true, `night ${lon}`);
    if (Math.abs(towardDay) < 75) assert.equal(isNight(towardDay, lon, date), false, `day ${lon}`);
  }
});

test('the night ring closes through the dark pole and crosses every longitude', () => {
  const june = nightRing(new Date('2026-06-21T12:00:00Z'), 2);
  const december = nightRing(new Date('2026-12-21T00:00:00Z'), 2);
  assert.equal(june[0][0] < 0, true);
  assert.equal(december[0][0] > 0, true);
  assert.equal(june.at(-1)[1], 360);
  assert.ok(june.length > 360);
  assert.ok(june.every(point => Math.abs(point[0]) <= 85.06));
});
