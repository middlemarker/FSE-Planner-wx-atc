import { paintCloudAmount, recolorCloudFractionPixels } from '../src/MapLayers/weatherTiles.mjs';
import { decodePng, encodePng } from './png.mjs';

const EARTH_RADIUS = 6378137;
const MERCATOR_LIMIT = Math.PI * EARTH_RADIUS;
const WMS = 'https://nowcoast.noaa.gov/geoserver/observations/satellite/ows';
const CAPABILITIES_URL = `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities`;

// Live nowCOAST GMGSI longwave extent. The older 60° description is short of this edge.
export const GMGSI_LATITUDE_LIMIT = 72.74;

const gmgsiTimeCache = { time: null, checkedAt: 0 };
const tileCache = new Map();

export function latitudeFromMercator(y) {
  return Math.atan(Math.sinh(y / EARTH_RADIUS)) * 180 / Math.PI;
}

export function mercatorY(latitude) {
  const phi = latitude * Math.PI / 180;
  return EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + phi / 2));
}

export function tileGeographicBounds(z, x, y) {
  const world = 2 ** z;
  const wrapped = ((x % world) + world) % world;
  const west = -180 + (wrapped / world) * 360;
  return {
    west,
    east: west + 360 / world,
    north: latitudeFromMercator(MERCATOR_LIMIT - (y / world) * 2 * MERCATOR_LIMIT),
    south: latitudeFromMercator(MERCATOR_LIMIT - ((y + 1) / world) * 2 * MERCATOR_LIMIT),
  };
}

export function pixelLatitude(z, y, row, height = 256) {
  const bounds = tileGeographicBounds(z, 0, y);
  const northY = mercatorY(bounds.north);
  const southY = mercatorY(bounds.south);
  return latitudeFromMercator(northY - ((row + 0.5) / height) * (northY - southY));
}

export function cloudTileNeeds(z, y, limit = GMGSI_LATITUDE_LIMIT) {
  const { south, north } = tileGeographicBounds(z, 0, y);
  if (south > limit || north < -limit) return 'modis';
  if (north <= limit && south >= -limit) return 'gmgsi';
  return 'both';
}

export function gmgsiRequestBounds(z, x, y, limit = GMGSI_LATITUDE_LIMIT) {
  const tile = tileGeographicBounds(z, x, y);
  const south = Math.max(tile.south, -limit);
  const north = Math.min(tile.north, limit);
  if (!(north > south)) return null;
  return { west: tile.west, south, east: tile.east, north };
}

export function gmgsiMapUrl(bounds, time) {
  const bbox = [bounds.south, bounds.west, bounds.north, bounds.east].map(value => value.toFixed(6)).join(',');
  const timeQuery = time ? `&TIME=${encodeURIComponent(time)}` : '';
  return `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=global_longwave_imagery_mosaic&STYLES=reflectance&FORMAT=image/png&TRANSPARENT=true&WIDTH=256&HEIGHT=256&CRS=EPSG:4326&BBOX=${bbox}${timeQuery}`;
}

export function gmgsiTimeFromCapabilities(xml) {
  const layer = String(xml).split('<Name>global_longwave_imagery_mosaic</Name>')[1] || '';
  const values = layer.match(/<Dimension name="time"[^>]*>([^<]+)<\/Dimension>/)?.[1]
    .split(',')
    .map(value => value.trim())
    .filter(Boolean) || [];
  return values.at(-1) || layer.match(/default="([^"]+)"/)?.[1] || null;
}

export async function gmgsiLatestTime(fetchImpl = fetch) {
  const cacheable = fetchImpl === fetch;
  if (cacheable && gmgsiTimeCache.time && Date.now() - gmgsiTimeCache.checkedAt < 10 * 60 * 1000) return gmgsiTimeCache.time;
  try {
    const response = await fetchImpl(CAPABILITIES_URL, {
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'FSE-Planner-wx-atc', Accept: 'application/xml' },
    });
    if (!response.ok) return null;
    const time = gmgsiTimeFromCapabilities(await response.text());
    if (cacheable && time) {
      gmgsiTimeCache.time = time;
      gmgsiTimeCache.checkedAt = Date.now();
    }
    return time;
  } catch {
    return null;
  }
}

function sampleBrightness(image, longitude, latitude) {
  if (latitude > image.north || latitude < image.south || longitude < image.west || longitude > image.east) return null;
  const sx = Math.min(image.width - 1, Math.max(0, Math.round(((longitude - image.west) / (image.east - image.west)) * image.width - 0.5)));
  const sy = Math.min(image.height - 1, Math.max(0, Math.round(((image.north - latitude) / (image.north - image.south)) * image.height - 0.5)));
  const offset = (sy * image.width + sx) * 4;
  const red = image.data[offset];
  const green = image.data[offset + 1];
  const blue = image.data[offset + 2];
  return {
    brightness: Math.round(red * 0.299 + green * 0.587 + blue * 0.114),
    alpha: image.data[offset + 3],
  };
}

function imageHasGap(data) {
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] <= 8) return true;
  }
  return false;
}

export function composeCloudTile({ width, height, z, x, y, infrared, modis }) {
  const output = new Uint8Array(width * height * 4);
  const modisStyled = modis ? new Uint8Array(modis) : null;
  if (modisStyled) recolorCloudFractionPixels(modisStyled);
  const bounds = tileGeographicBounds(z, x, y);
  const northY = mercatorY(bounds.north);
  const southY = mercatorY(bounds.south);
  for (let row = 0; row < height; row += 1) {
    const latitude = latitudeFromMercator(northY - ((row + 0.5) / height) * (northY - southY));
    for (let column = 0; column < width; column += 1) {
      const offset = (row * width + column) * 4;
      const longitude = bounds.west + ((column + 0.5) / width) * (bounds.east - bounds.west);
      const insideMosaic = Math.abs(latitude) <= GMGSI_LATITUDE_LIMIT;
      const sample = insideMosaic && infrared ? sampleBrightness(infrared, longitude, latitude) : null;
      if (sample && sample.alpha > 8) {
        paintCloudAmount(output, offset, sample.brightness / 255, sample.alpha);
        continue;
      }
      if (modisStyled && modisStyled.length >= offset + 4) output.set(modisStyled.subarray(offset, offset + 4), offset);
    }
  }
  return output;
}

async function fetchPng(fetchImpl, url) {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(20000),
    headers: { 'User-Agent': 'FSE-Planner-wx-atc', Accept: 'image/png' },
  });
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 8) return null;
  return decodePng(bytes);
}

export async function renderCloudMosaicTile(source, fetchImpl = fetch) {
  const { z, x, y, gmgsiTime, modisUrl } = source;
  const cacheable = fetchImpl === fetch;
  const cacheKey = `${z}/${x}/${y}/${gmgsiTime || ''}/${modisUrl || ''}`;
  const cached = tileCache.get(cacheKey);
  if (cacheable && cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.body;
  const needs = cloudTileNeeds(z, y);
  const requestBounds = needs === 'modis' ? null : gmgsiRequestBounds(z, x, y);
  let infrared = null;
  if (requestBounds) {
    const image = await fetchPng(fetchImpl, gmgsiMapUrl(requestBounds, gmgsiTime));
    if (image) infrared = { ...image, ...requestBounds };
  }
  let modis = null;
  const infraredIncomplete = !infrared || imageHasGap(infrared.data);
  if (modisUrl && (needs !== 'gmgsi' || infraredIncomplete)) {
    const image = await fetchPng(fetchImpl, modisUrl);
    if (image?.width === 256 && image.height === 256) modis = image.data;
  }
  if (!infrared && !modis) throw new Error('Cloud mosaic tile unavailable');
  const body = encodePng(256, 256, composeCloudTile({ width: 256, height: 256, z, x, y, infrared, modis }));
  if (cacheable) {
    tileCache.set(cacheKey, { body, at: Date.now() });
    if (tileCache.size > 180) tileCache.delete(tileCache.keys().next().value);
  }
  return body;
}
