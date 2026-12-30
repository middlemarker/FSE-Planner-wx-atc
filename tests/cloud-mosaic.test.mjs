import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng, encodePng } from '../server/png.mjs';
import {
  cloudTileNeeds,
  composeCloudTile,
  gmgsiMapUrl,
  gmgsiRequestBounds,
  gmgsiTimeFromCapabilities,
  gmgsiTimesFromCapabilities,
  pixelLatitude,
  renderCloudMosaicTile,
  tileGeographicBounds,
} from '../server/cloud-mosaic.mjs';
import { weatherLayerCatalog, weatherLayerManifest, weatherLayerTileSource, weatherLayerTimeline } from '../server/weather-layers.mjs';
import { sliceIdForInstant } from '../src/MapLayers/timeRuler.mjs';

function findTileY(z, predicate) {
  for (let y = 0; y < 2 ** z; y += 1) {
    if (predicate(tileGeographicBounds(z, 0, y))) return y;
  }
  return null;
}

function filled(width, height, red, green, blue, alpha = 255) {
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = red;
    data[index + 1] = green;
    data[index + 2] = blue;
    data[index + 3] = alpha;
  }
  return data;
}

function pngChunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0);
  return Buffer.concat([length, name, data, crc]);
}

test('cloud mosaic uses recent infrared inside the product edge and MODIS beyond it', () => {
  const polar = findTileY(6, bounds => bounds.south > 72.74);
  const mid = findTileY(6, bounds => bounds.north < 60 && bounds.south > 0);
  const edge = findTileY(6, bounds => bounds.north > 72.74 && bounds.south < 72.74);
  const south = findTileY(6, bounds => bounds.north < -72.74);
  const norway = findTileY(6, bounds => bounds.south > 68 && bounds.north < 72.74);
  assert.equal(cloudTileNeeds(6, polar), 'modis');
  assert.equal(cloudTileNeeds(6, south), 'modis');
  assert.equal(cloudTileNeeds(6, mid), 'gmgsi');
  assert.equal(cloudTileNeeds(6, norway), 'gmgsi');
  assert.equal(cloudTileNeeds(6, edge), 'both');
  assert.ok(pixelLatitude(6, edge, 0) > 72.74);
  assert.ok(pixelLatitude(6, edge, 255) < 72.74);
  assert.equal(gmgsiRequestBounds(6, 0, polar), null);

  const width = 8;
  const height = 32;
  const infrared = {
    width: 1,
    height: 1,
    data: filled(1, 1, 0, 0, 0),
    ...gmgsiRequestBounds(6, 0, edge),
  };
  const modis = filled(width, height, 255, 0, 5);
  const mixed = composeCloudTile({ width, height, z: 6, x: 0, y: edge, infrared, modis });
  const polarRow = Array.from({ length: height }, (_, row) => row).find(row => pixelLatitude(6, edge, row, height) > 72.74);
  const infraredRow = Array.from({ length: height }, (_, row) => row).find(row => pixelLatitude(6, edge, row, height) <= 72.74);
  assert.ok(polarRow < infraredRow);
  assert.deepEqual(Array.from(mixed.subarray(polarRow * width * 4, polarRow * width * 4 + 4)), [36, 38, 42, 255]);
  assert.deepEqual(Array.from(mixed.subarray(infraredRow * width * 4, infraredRow * width * 4 + 4)), [255, 255, 255, 96]);

  const polarPixels = composeCloudTile({
    width,
    height,
    z: 6,
    x: 0,
    y: polar,
    infrared: null,
    modis,
  });
  assert.deepEqual(Array.from(polarPixels.subarray(0, 4)), [36, 38, 42, 255]);

  const clearInfrared = {
    width: 1,
    height: 1,
    data: filled(1, 1, 0, 0, 0),
    ...tileGeographicBounds(6, 0, mid),
  };
  const midPixels = composeCloudTile({ width, height, z: 6, x: 0, y: mid, infrared: clearInfrared, modis });
  assert.deepEqual(Array.from(midPixels.subarray(4, 8)), [255, 255, 255, 96]);

  const aligned = new Uint8Array(2 * 4);
  aligned.set([0, 0, 0, 255, 255, 255, 255, 255]);
  const placed = composeCloudTile({
    width: 2,
    height: 1,
    z: 6,
    x: 0,
    y: mid,
    infrared: { aligned: true, data: aligned, width: 2, height: 1 },
    modis,
  });
  assert.deepEqual(Array.from(placed.subarray(0, 4)), [255, 255, 255, 96]);
  assert.deepEqual(Array.from(placed.subarray(4, 8)), [36, 38, 42, 255]);

  const gap = composeCloudTile({
    width,
    height,
    z: 6,
    x: 0,
    y: mid,
    infrared: { ...clearInfrared, data: filled(1, 1, 255, 255, 255, 0) },
    modis,
  });
  assert.deepEqual(Array.from(gap.subarray(0, 4)), [36, 38, 42, 255]);
});

test('GMGSI map request uses latitude-longitude order and the latest hour', () => {
  const xml = '<Name>global_longwave_imagery_mosaic</Name><Dimension name="time" default="2026-11-26T18:00:00Z">2026-11-26T18:00:00.000Z,2026-11-26T19:00:00.000Z</Dimension>';
  assert.equal(gmgsiTimeFromCapabilities(xml), '2026-11-26T19:00:00.000Z');
  const url = gmgsiMapUrl({ south: 40, west: -10, north: 55, east: 15 }, '2026-11-26T19:00:00.000Z');
  assert.match(url, /CRS=EPSG:4326/);
  assert.match(url, /BBOX=40\.000000,-10\.000000,55\.000000,15\.000000/);
  const mercator = gmgsiMapUrl({ west: 0, south: 100, east: 400, north: 500, width: 1024, height: 256 }, '2026-11-26T19:00:00.000Z', 'EPSG:3857');
  assert.match(mercator, /CRS=EPSG:3857/);
  assert.match(mercator, /WIDTH=1024/);
  assert.match(mercator, /BBOX=0\.00,100\.00,400\.00,500\.00/);
  assert.match(url, /TIME=2026-11-26T19%3A00%3A00\.000Z/);
  const range = '<Name>global_longwave_imagery_mosaic</Name><Dimension name="time" default="2026-12-30T08:00:00.000Z">2026-12-30T06:00:00.000Z/2026-12-30T08:00:00.000Z/PT1H</Dimension>';
  assert.deepEqual(gmgsiTimesFromCapabilities(range), [
    '2026-12-30T06:00:00.000Z',
    '2026-12-30T07:00:00.000Z',
    '2026-12-30T08:00:00.000Z',
  ]);
  assert.equal(gmgsiTimeFromCapabilities(range), '2026-12-30T08:00:00.000Z');
  assert.match(url, /LAYERS=global_longwave_imagery_mosaic/);
});

test('PNG decode keeps grayscale alpha from the satellite mosaic', () => {
  const stride = 2;
  const raw = Buffer.from([0, 10, 255, 0, 200, 0]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 4;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  const image = decodePng(png);
  assert.deepEqual(Array.from(image.data), [10, 10, 10, 255, 200, 200, 200, 0]);
  const roundTrip = decodePng(encodePng(1, 1, Uint8Array.of(36, 38, 42, 255)));
  assert.deepEqual(Array.from(roundTrip.data), [36, 38, 42, 255]);
  assert.equal(raw.length, 2 * (stride + 1));
});

test('cloud mosaic manifest names both sources and skips infrared outside the band', async () => {
  const clouds = weatherLayerCatalog().types.find(type => type.id === 'cloud_cover');
  assert.equal(clouds.defaultLayer, 'cloud_cover_mosaic');
  assert.deepEqual(clouds.providers, ['cloud_cover_mosaic', 'cloud_cover_daily']);
  const fetchImpl = (url) => {
    const href = String(url);
    if (href.includes('GetCapabilities')) {
      return Promise.resolve(new Response('<Name>global_longwave_imagery_mosaic</Name><Dimension name="time" default="2026-11-26T19:00:00Z">2026-11-26T18:00:00.000Z,2026-11-26T19:00:00.000Z</Dimension>'));
    }
    const date = href.match(/\/(\d{4}-\d{2}-\d{2})\//)?.[1];
    const length = date === '2026-11-26' ? '155' : '20000';
    return Promise.resolve(new Response('', {
      status: 200,
      headers: { 'content-length': length, 'layer-time-actual': '2026-11-26T00:00:00Z' },
    }));
  };
  const now = Date.parse('2026-11-26T20:00:00Z');
  const manifest = await weatherLayerManifest('cloud_cover_mosaic', 'latest', { now, fetchImpl });
  assert.equal(manifest.valid_start, '2026-11-26T19:00:00.000Z');
  assert.equal(manifest.fill_valid_start, '2026-11-25T00:00:00.000Z');
  assert.equal(manifest.tile.colorTreatment, undefined);
  assert.match(manifest.warnings.join(' '), /72\.74/);
  assert.match(manifest.warnings.join(' '), /2026-11-25/);
  const polar = findTileY(6, bounds => bounds.south > 72.74);
  const mid = findTileY(6, bounds => bounds.north < 60 && bounds.south > 0);
  const edge = findTileY(6, bounds => bounds.north > 72.74 && bounds.south < 72.74);
  const polarSource = await weatherLayerTileSource('cloud_cover_mosaic', 'latest', 6, 0, polar, { now, fetchImpl });
  const midSource = await weatherLayerTileSource('cloud_cover_mosaic', 'latest', 6, 10, mid, { now, fetchImpl });
  const edgeSource = await weatherLayerTileSource('cloud_cover_mosaic', 'latest', 6, 4, edge, { now, fetchImpl });
  assert.equal(polarSource.needs, 'modis');
  assert.equal(midSource.needs, 'gmgsi');
  const timeline = await weatherLayerTimeline('cloud_cover_mosaic', { now, fetchImpl });
  const hourId = sliceIdForInstant(Date.parse('2026-11-26T18:00:00.000Z'));
  assert.equal(timeline.selected, 'latest');
  assert.ok(timeline.slices.some(slice => slice.id === hourId));
  const older = await weatherLayerTileSource('cloud_cover_mosaic', hourId, 6, 10, mid, { now, fetchImpl });
  assert.equal(older.gmgsiTime, '2026-11-26T18:00:00.000Z');
  assert.equal(edgeSource.needs, 'both');
  assert.match(polarSource.modisUrl, /MODIS_Terra_Cloud_Fraction_Day\/default\/2026-11-25\//);
  assert.equal(await weatherLayerTileSource('cloud_cover_mosaic', 'latest', 8, 0, 0, { now, fetchImpl }), null);
});

test('a rendered infrared tile is styled once and a polar tile uses MODIS', async () => {
  const mid = findTileY(6, bounds => bounds.north < 60 && bounds.south > 0);
  const polar = findTileY(6, bounds => bounds.south > 72.74);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const href = String(url);
    const rgba = filled(256, 256, href.includes('GetMap') ? 0 : 255, 0, href.includes('GetMap') ? 0 : 5);
    return new Response(encodePng(256, 256, rgba), { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const midBody = await renderCloudMosaicTile({
    z: 6,
    x: 32,
    y: mid,
    gmgsiTime: '2026-11-26T19:00:00.000Z',
    modisUrl: 'https://gibs.earthdata.nasa.gov/example.png',
  }, fetchImpl);
  assert.equal(calls.some(url => url.includes('GetMap')), true);
  assert.equal(calls.some(url => url.includes('gibs.earthdata.nasa.gov')), false);
  assert.deepEqual(Array.from(decodePng(midBody).data.subarray(0, 4)), [255, 255, 255, 96]);
  calls.length = 0;
  const polarBody = await renderCloudMosaicTile({
    z: 6,
    x: 0,
    y: polar,
    gmgsiTime: '2026-11-26T19:00:00.000Z',
    modisUrl: 'https://gibs.earthdata.nasa.gov/example.png',
  }, fetchImpl);
  assert.equal(calls.some(url => url.includes('GetMap')), false);
  assert.equal(calls.some(url => url.includes('gibs.earthdata.nasa.gov')), true);
  assert.deepEqual(Array.from(decodePng(polarBody).data.subarray(0, 4)), [36, 38, 42, 255]);
});
