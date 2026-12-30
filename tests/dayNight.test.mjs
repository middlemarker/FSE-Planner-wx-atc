import test from 'node:test';
import assert from 'node:assert/strict';
import { civilNightAlpha, isNight, sunElevationDeg, sunPosition } from '../src/MapLayers/dayNight.mjs';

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

test('the shade is full once the sun has set and clear while it is up', () => {
  assert.equal(civilNightAlpha(4), 0);
  assert.equal(civilNightAlpha(0), 0);
  assert.ok(civilNightAlpha(-0.4) > 0.4 && civilNightAlpha(-0.4) < 0.6);
  assert.equal(civilNightAlpha(-0.833), 1);
  assert.equal(civilNightAlpha(-3), 1);
  assert.equal(civilNightAlpha(-6), 1);
  assert.equal(civilNightAlpha(-40), 1);
});

test('late December puts Tromsø on the night side and Oslo in daylight', () => {
  const date = new Date('2026-12-30T10:00:00Z');
  const sun = sunPosition(date);
  const tromso = sunElevationDeg(69.65, 18.96, sun);
  const oslo = sunElevationDeg(59.91, 10.75, sun);
  assert.ok(tromso < -2, tromso);
  assert.equal(civilNightAlpha(tromso), 1);
  assert.ok(oslo > 0, oslo);
  assert.equal(civilNightAlpha(oslo), 0);
});

test('June noon fully shades civil night and leaves polar day clear', () => {
  const sun = sunPosition(new Date('2026-06-21T12:00:00Z'));
  assert.ok(sunElevationDeg(70, 180, sun) > 0);
  assert.equal(civilNightAlpha(sunElevationDeg(70, 180, sun)), 0);
  assert.ok(sunElevationDeg(0, 180, sun) < -6);
  assert.equal(civilNightAlpha(sunElevationDeg(0, 180, sun)), 1);
  assert.ok(sunElevationDeg(-80, 0, sun) < -6);
  assert.equal(civilNightAlpha(sunElevationDeg(-80, 0, sun)), 1);
});
