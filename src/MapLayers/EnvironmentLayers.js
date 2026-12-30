import React from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import { Box, Typography, Checkbox, FormControlLabel, IconButton, Popover, FormControl, Select, MenuItem, Slider, LinearProgress } from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpacityIcon from '@mui/icons-material/Opacity';
import { ENVIRONMENT_API, useEnvironment } from '../Environment/EnvironmentProvider.js';
import { formatController, matchControllers, sectorControllers } from '../Environment/vatsim.mjs';
import { wrapLon, containsPoint } from '../Environment/geometry.mjs';
import { CATEGORY_COLORS, isFresh, VATSIM_MAX_AGE_MS, WEATHER_MAX_AGE_MS } from '../Environment/defaults.mjs';
import { formatVisibility, formatWind } from '../Environment/weather.mjs';
import { coverageHatchSegments, coverageTileSample, effectiveNativeZoom, isUnsupportedZoomNotice, recolorCloudFractionPixels, tileHasVisibleCoverage } from './weatherTiles.mjs';
import { layerProductTime, shortUpdated } from './layerTime.mjs';
import { civilNightAlpha, sunElevationDeg, sunPosition } from './dayNight.mjs';
import { pickWeatherFrame, RULER_HOURS, rulerClockLabel, rulerTargetMs } from './timeRuler.mjs';

const cloudSymbols = { CLR: '○', SKC: '○', NSC: '○', NCD: '○', FEW: '◔', SCT: '◑', BKN: '◕', OVC: '●', VV: '⊗', OVX: '⊗', UNKNOWN: '?' };
const WEATHER_TYPE_ORDER = [
  { id: 'cloud_cover', label: 'Clouds', stack: 410, defaultLayer: 'cloud_cover_mosaic' },
  { id: 'ceiling', label: 'Cloud ceiling', stack: 416, defaultLayer: 'cloud_ceiling_forecast' },
  { id: 'radar', label: 'Rain radar', stack: 422, defaultLayer: 'radar_norway' },
  { id: 'precipitation', label: 'Precipitation', stack: 430, defaultLayer: 'precipitation_recent' },
];
const weatherLayerDefaults = { weatherMap: false, weatherSelections: null };
const DAY_NIGHT_OPACITY = 20;
function preferences() {
  const defaults = { vatsim: false, weather: false, dayNight: false, dayNightOpacity: DAY_NIGHT_OPACITY, ...weatherLayerDefaults };
  try {
    const stored = JSON.parse(localStorage.getItem('environmentLayersV1') || '{}');
    // 45 was the previous built-in night shade. Keep an explicit choice.
    if (stored.dayNightOpacity === 45) stored.dayNightOpacity = DAY_NIGHT_OPACITY;
    return { ...defaults, ...stored };
  }
  catch { return defaults; }
}
function weatherTypes(catalog) {
  const listed = catalog?.types?.length ? catalog.types : WEATHER_TYPE_ORDER;
  return listed.map(type => {
    const known = WEATHER_TYPE_ORDER.find(item => item.id === type.id);
    return { ...known, ...type, stack: type.stack ?? known?.stack ?? 430, label: type.label || known?.label || type.id };
  }).sort((a, b) => a.stack - b.stack);
}
function migrateCloudProvider(stored, catalog) {
  if (!stored || stored.weatherCloudSource === 'mosaic') return stored;
  const mosaic = catalog?.layers?.some(layer => layer.id === 'cloud_cover_mosaic' && layer.available);
  if (!mosaic) return stored;
  const cloud = stored.weatherSelections?.cloud_cover;
  const next = { ...stored, weatherCloudSource: 'mosaic' };
  if (cloud?.provider === 'cloud_cover_daily') {
    next.weatherSelections = {
      ...stored.weatherSelections,
      cloud_cover: { ...cloud, provider: 'cloud_cover_mosaic', slice: '' },
    };
  }
  return next;
}
function buildWeatherSelections(catalog, stored) {
  const selections = {};
  const layers = catalog?.layers || [];
  const legacyLayer = stored?.weatherSelections ? null : layers.find(layer => layer.id === stored?.weatherLayer);
  for (const type of weatherTypes(catalog)) {
    const providers = layers.filter(layer => layer.phenomenon === type.id);
    const previous = stored?.weatherSelections?.[type.id] || {};
    const fallback = providers.find(layer => layer.id === (type.defaultLayer || previous.provider)) || providers.find(layer => layer.available) || providers[0];
    const provider = providers.some(layer => layer.id === previous.provider) ? previous.provider : (fallback?.id || '');
    const providerLayer = providers.find(layer => layer.id === provider);
    let enabled = Boolean(previous.enabled);
    if (!stored?.weatherSelections) enabled = type.id === 'cloud_cover' || type.id === 'precipitation' || legacyLayer?.phenomenon === type.id;
    selections[type.id] = {
      enabled: enabled && Boolean(providerLayer?.available),
      provider,
      slice: previous.slice || '',
      opacity: Number.isFinite(Number(previous.opacity)) ? Number(previous.opacity) : Math.round((providerLayer?.defaultOpacity ?? 0.55) * 100),
    };
  }
  return selections;
}
function popup(lines) {
  const div = document.createElement('div');
  div.style.maxWidth = '340px';
  for (const line of lines.filter(Boolean)) { const row = document.createElement('div'); row.textContent = line; div.appendChild(row); }
  return div;
}
function rasterPaneZ(stack) {
  const value = Number(stack);
  if (!Number.isFinite(value)) return 370;
  // Routes live in Leaflet's overlay pane at 400. Keep cloud under precipitation.
  // Both stay under the civil-night shade (390) and VATSIM sectors (393).
  if (value >= 400) return Math.min(389, 370 + Math.max(0, value - 410));
  return Math.max(210, Math.min(389, value));
}
function layerLabel(name, time, stale = false) {
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline' }}>
    {name}
    {time ? <Typography component="span" variant="caption" sx={{ ml: 0.75, color: stale ? 'warning.main' : 'text.secondary', fontSize: '0.7rem', whiteSpace: 'nowrap' }}>{time}</Typography> : null}
  </Box>;
}
function isStandingNote(text) {
  return /provider-styled|stretched view|contributing radar|latest complete daily|light hatch/i.test(text);
}
function focusedNotice(text) {
  const value = String(text || '').trim();
  if (/complete daily composite was unavailable/i.test(value)) return 'Incomplete coverage';
  if (/tile failed to load/i.test(value)) return 'Tile failed to load';
  if (/image failed to load/i.test(value)) return 'Image failed to load';
  return value.replace(/^Weather layers:\s*/i, '');
}
function layerImageUrl(manifest) {
  if (!manifest?.image) return null;
  return manifest.image.startsWith('/') ? `${ENVIRONMENT_API}${manifest.image}` : manifest.image;
}
function layerTileUrl(manifest) {
  const template = manifest?.tile?.urlTemplate;
  if (!template) return null;
  return template.startsWith('/') ? `${ENVIRONMENT_API}${template}` : template;
}
function tileUrlFromTemplate(template, z, x, y) {
  return template.replaceAll('{z}', String(z)).replaceAll('{x}', String(x)).replaceAll('{y}', String(y));
}
function paintNoCoverageHatch(context, coords, tileSize) {
  context.save();
  context.strokeStyle = 'rgba(58, 64, 74, 0.62)';
  context.lineWidth = 1;
  context.beginPath();
  for (const [x0, y0, x1, y1] of coverageHatchSegments(coords.x, coords.y, tileSize)) {
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
  }
  context.stroke();
  context.restore();
}
function loadTileImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('tile image failed'));
    image.src = url;
  });
}

function createCoverageTileLayer(urlTemplate, options = {}) {
  const minNativeZoom = options.minNativeZoom ?? 0;
  const maxNativeZoom = options.maxNativeZoom ?? minNativeZoom;
  const tileSize = options.tileSize || 256;
  const prepared = new Map();
  const prepare = (url) => {
    const cached = prepared.get(url);
    if (cached) return cached;
    const job = (async () => {
      let image = null;
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          image = await loadTileImage(url);
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!image) {
        prepared.delete(url);
        throw lastError;
      }
      const canvas = document.createElement('canvas');
      canvas.width = tileSize;
      canvas.height = tileSize;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, tileSize, tileSize);
      try {
        const pixels = context.getImageData(0, 0, tileSize, tileSize);
        if (isUnsupportedZoomNotice(pixels.data)) return { blocked: true };
        if (options.colorTreatment === 'cloud-fraction-alpha') {
          recolorCloudFractionPixels(pixels.data);
          context.putImageData(pixels, 0, 0);
        }
        return { canvas, covered: tileHasVisibleCoverage(pixels.data), blocked: false };
      } catch {
        return { image, covered: true, blocked: false };
      }
    })().catch(error => {
      prepared.delete(url);
      throw error;
    });
    prepared.set(url, job);
    return job;
  };
  const CoverageLayer = L.GridLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('canvas');
      tile.width = tileSize;
      tile.height = tileSize;
      tile.style.pointerEvents = 'none';
      const context = tile.getContext('2d');
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        done(error || null, tile);
      };
      const key = `${coords.z}:${coords.x}:${coords.y}`;
      options.onTileState?.(key, 'requested');
      const showNoCoverage = () => {
        context.clearRect(0, 0, tileSize, tileSize);
        paintNoCoverageHatch(context, coords, tileSize);
        options.onTileState?.(key, 'missing');
        finish(null);
      };
      const zoom = Math.max(minNativeZoom, Math.min(maxNativeZoom, coords.z));
      const sample = coverageTileSample(coords, zoom, tileSize);
      if (!sample) showNoCoverage();
      else {
        prepare(tileUrlFromTemplate(urlTemplate, sample.z, sample.x, sample.y)).then(source => {
          if (settled) return;
          if (!source || source.blocked || !source.covered) { showNoCoverage(); return; }
          context.clearRect(0, 0, tileSize, tileSize);
          context.imageSmoothingEnabled = sample.sourceSize !== tileSize;
          const bitmap = source.canvas || source.image;
          context.drawImage(bitmap, sample.sourceX, sample.sourceY, sample.sourceSize, sample.sourceSize, 0, 0, tileSize, tileSize);
          options.onTileState?.(key, 'available');
          finish(null);
        }).catch(() => {
          if (!settled) showNoCoverage();
        });
      }
      return tile;
    },
  });
  const layer = new CoverageLayer({
    pane: options.pane,
    opacity: options.opacity,
    attribution: options.attribution,
    interactive: false,
    tileSize,
  });
  layer.on('tileunload', event => {
    const coords = event.coords;
    options.onTileState?.(`${coords.z}:${coords.x}:${coords.y}`, null);
  });
  return layer;
}
function createCivilNightLayer(options) {
  const samples = 96;
  const NightLayer = L.GridLayer.extend({
    createTile(coords) {
      const tilePx = this.getTileSize().x;
      const canvas = document.createElement('canvas');
      canvas.width = samples;
      canvas.height = samples;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const image = context.createImageData(samples, samples);
      const pixels = image.data;
      const sun = sunPosition(this.options.date);
      const scale = tilePx / samples;
      for (let row = 0; row < samples; row++) {
        const y = coords.y * tilePx + (row + 0.5) * scale;
        for (let col = 0; col < samples; col++) {
          const x = coords.x * tilePx + (col + 0.5) * scale;
          const latLng = this._map.unproject(L.point(x, y), coords.z);
          const alpha = civilNightAlpha(sunElevationDeg(latLng.lat, latLng.lng, sun));
          pixels[(row * samples + col) * 4 + 3] = Math.round(alpha * 255);
        }
      }
      context.putImageData(image, 0, 0);
      return canvas;
    },
  });
  return new NightLayer({
    pane: options.pane,
    opacity: options.opacity,
    date: options.date,
    tileSize: 256,
    updateWhenIdle: false,
    keepBuffer: 1,
  });
}
function layerOpacity(value) {
  return Math.max(0, Math.min(1, Number(value || 55) / 100));
}
function createEquirectangularRasterLayer(imageUrl, options = {}) {
  const RasterLayer = L.GridLayer.extend({
    initialize(layerOptions) {
      L.GridLayer.prototype.initialize.call(this, layerOptions);
      this._source = null;
      this._loadSource(imageUrl);
    },
    _loadSource(url) {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        this._source = {
          width: canvas.width,
          height: canvas.height,
          data: context.getImageData(0, 0, canvas.width, canvas.height).data,
        };
        this.redraw();
        options.onSettle?.();
      };
      image.onerror = () => { options.onError?.(); options.onSettle?.(); };
      image.src = url;
    },
    createTile(coords, done) {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;
      tile.style.pointerEvents = 'none';
      const context = tile.getContext('2d');
      if (!this._source) {
        setTimeout(() => done(null, tile), 0);
        return tile;
      }
      const output = context.createImageData(size.x, size.y);
      const worldSize = size.x * Math.pow(2, coords.z);
      const source = this._source;
      for (let y = 0; y < size.y; y++) {
        const worldY = coords.y * size.y + y;
        if (worldY < 0 || worldY >= worldSize) continue;
        const mercatorY = worldY / worldSize;
        const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * mercatorY))) * 180 / Math.PI;
        const sourceY = Math.max(0, Math.min(source.height - 1, Math.floor((90 - lat) / 180 * source.height)));
        for (let x = 0; x < size.x; x++) {
          const worldX = coords.x * size.x + x;
          const wrappedX = ((worldX % worldSize) + worldSize) % worldSize;
          const sourceX = Math.max(0, Math.min(source.width - 1, Math.floor(wrappedX / worldSize * source.width)));
          const sourceIndex = (sourceY * source.width + sourceX) * 4;
          const outputIndex = (y * size.x + x) * 4;
          output.data[outputIndex] = source.data[sourceIndex];
          output.data[outputIndex + 1] = source.data[sourceIndex + 1];
          output.data[outputIndex + 2] = source.data[sourceIndex + 2];
          output.data[outputIndex + 3] = source.data[sourceIndex + 3];
        }
      }
      context.putImageData(output, 0, 0);
      setTimeout(() => done(null, tile), 0);
      return tile;
    },
  });
  return new RasterLayer(options);
}
function sectorTooltipLines(sector, now) {
  const controllers = sector.controllers?.length ? sector.controllers.map(controller => formatController(controller, now)) : [sector.callsigns.join(', ')];
  const bookedOnly = sectorControllers(sector).length > 0 && sectorControllers(sector).every(controller => controller.online === false);
  const header = [sector.name, sector.facility, bookedOnly ? 'booked later' : null, sector.confidence === 'inferred' ? 'inferred' : ''].filter(Boolean).join(' · ');
  return [header, ...controllers];
}
function displayGeometry(geometry, center) {
  const polygon = rings => {
    const origin = center + wrapLon(rings[0][0][0] - center);
    return rings.map(r => {
      let previous = origin;
      return r.map(([lon, lat]) => { previous += wrapLon(lon - previous); return [previous, lat]; });
    });
  };
  return { ...geometry, coordinates: geometry.type === 'Polygon' ? polygon(geometry.coordinates) : geometry.coordinates.map(polygon) };
}
// Persist by names in a separate key: legacy positional custom-layer storage is untouched.
export default function EnvironmentLayers({ map }) {
  const [visible, setVisible] = React.useState(preferences);
  const [weatherErrorEl, setWeatherErrorEl] = React.useState(null);
  const [layerNoticeEl, setLayerNoticeEl] = React.useState(null);
  const [layerCatalog, setLayerCatalog] = React.useState(null);
  const [layerViews, setLayerViews] = React.useState({});
  const [layerError, setLayerError] = React.useState('');
  const [layerLoadingCount, setLayerLoadingCount] = React.useState(0);
  const [layerReload, setLayerReload] = React.useState(0);
  const weatherRasterRef = React.useRef(new Map());
  const preferLatestRef = React.useRef(false);
  const tileInflight = React.useRef(new Set());
  const tileWave = React.useRef({ started: 0, finished: 0 });
  const tileFrame = React.useRef(0);
  const [tileProgress, setTileProgress] = React.useState({ pending: 0, started: 0, finished: 0 });
  React.useEffect(() => () => { cancelAnimationFrame(tileFrame.current); cancelAnimationFrame(tileStatsFrame.current); }, []);
  const publishTiles = React.useCallback(() => {
    cancelAnimationFrame(tileFrame.current);
    tileFrame.current = requestAnimationFrame(() => {
      const pending = tileInflight.current.size;
      const wave = tileWave.current;
      setTileProgress(pending ? { pending, started: wave.started, finished: wave.finished } : { pending: 0, started: 0, finished: 0 });
      if (!pending) tileWave.current = { started: 0, finished: 0 };
    });
  }, []);
  const noteTile = React.useCallback((key, starting) => {
    const tiles = tileInflight.current;
    if (starting) {
      if (tiles.has(key)) return;
      tiles.add(key);
      tileWave.current.started += 1;
    } else if (tiles.delete(key)) {
      tileWave.current.finished += 1;
    }
    publishTiles();
  }, [publishTiles]);
  const tileStateRef = React.useRef(new Map());
  const tileStatsFrame = React.useRef(0);
  const [tileDebug, setTileDebug] = React.useState(false);
  const [tileStats, setTileStats] = React.useState({});
  const publishTileStats = React.useCallback(() => {
    cancelAnimationFrame(tileStatsFrame.current);
    tileStatsFrame.current = requestAnimationFrame(() => {
      const next = {};
      for (const [id, tiles] of tileStateRef.current) {
        let requested = 0;
        let loaded = 0;
        let available = 0;
        for (const state of tiles.values()) {
          requested += 1;
          if (state !== 'requested') loaded += 1;
          if (state === 'available') available += 1;
        }
        next[id] = { requested, loaded, available };
      }
      setTileStats(next);
    });
  }, []);
  const noteTileState = React.useCallback((id, key, state) => {
    let tiles = tileStateRef.current.get(id);
    if (!tiles) {
      tiles = new Map();
      tileStateRef.current.set(id, tiles);
    }
    if (state) tiles.set(key, state);
    else tiles.delete(key);
    publishTileStats();
  }, [publishTileStats]);
  const clearTileState = React.useCallback((id) => {
    tileStateRef.current.delete(id);
    publishTileStats();
  }, [publishTileStats]);
  const releaseTiles = React.useCallback((id) => {
    let changed = false;
    for (const key of tileInflight.current) {
      if (key === `image:${id}` || key.startsWith(`${id}:`)) {
        tileInflight.current.delete(key);
        changed = true;
      }
    }
    if (changed) publishTiles();
  }, [publishTiles]);
  const live = useEnvironment(visible.vatsim || visible.weather);
  const { snapshot, now } = live;
  const airports = snapshot.airspace?.airports;
  const matched = React.useMemo(() => matchControllers(snapshot.vatsim, snapshot.airspace), [snapshot.vatsim, snapshot.airspace]);
  const fresh = isFresh(snapshot.vatsim?.sourceUpdatedAt, now, VATSIM_MAX_AGE_MS);
  const layerItems = layerCatalog?.layers || [];
  const types = React.useMemo(() => weatherTypes(layerCatalog), [layerCatalog]);
  const selections = visible.weatherSelections;
  const selectionsRef = React.useRef(selections);
  selectionsRef.current = selections;
  const enabledSignature = types.map(type => {
    const selection = selections?.[type.id];
    return selection?.enabled ? `${type.id}:${selection.provider}:${selection.slice || ''}` : '';
  }).join('|');
  const opacitySignature = types.map(type => `${type.id}:${selections?.[type.id]?.opacity ?? ''}`).join('|');
  const layerLoading = layerLoadingCount > 0;
  const updateSelection = (typeId, patch) => setVisible(current => ({
    ...current,
    weatherSelections: {
      ...current.weatherSelections,
      [typeId]: { ...current.weatherSelections?.[typeId], ...patch },
    },
  }));
  React.useEffect(() => { try { localStorage.setItem('environmentLayersV1', JSON.stringify(visible)); } catch { /* Optional preference persistence. */ } }, [visible]);
  const [dayMinute, setDayMinute] = React.useState(() => Math.floor(Date.now() / 60000));
  const [mapHours, setMapHours] = React.useState(0);
  React.useEffect(() => {
    if (!visible.dayNight && !visible.weatherMap) return undefined;
    const tick = () => setDayMinute(Math.floor(Date.now() / 60000));
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  }, [visible.dayNight, visible.weatherMap]);
  React.useEffect(() => {
    if (!map || !visible.dayNight) return undefined;
    const pane = map.getPane('dayNight') || map.createPane('dayNight');
    pane.style.zIndex = '390';
    pane.style.pointerEvents = 'none';
    const shade = createCivilNightLayer({
      pane: 'dayNight',
      opacity: Math.max(0, Math.min(1, Number(visible.dayNightOpacity ?? DAY_NIGHT_OPACITY) / 100)),
      date: new Date(rulerTargetMs(Date.now(), mapHours)),
    }).addTo(map);
    return () => { shade.remove(); };
  }, [map, visible.dayNight, visible.dayNightOpacity, dayMinute, mapHours]);
  React.useEffect(() => {
    if (!visible.weatherMap) return undefined;
    const controller = new AbortController();
    setLayerLoadingCount(count => count + 1);
    setLayerError('');
    fetch(`${ENVIRONMENT_API}/weather/layers`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then(data => setLayerCatalog(data))
      .catch(error => { if (error.name !== 'AbortError') setLayerError(`Weather layers: ${error.message}`); })
      .finally(() => setLayerLoadingCount(count => Math.max(0, count - 1)));
    return () => controller.abort();
  }, [visible.weatherMap, layerReload]);
  React.useEffect(() => {
    if (!layerCatalog) return;
    setVisible(current => {
      const migrated = migrateCloudProvider(current, layerCatalog);
      if (migrated.weatherSelections && types.every(type => migrated.weatherSelections[type.id])) return migrated;
      return { ...migrated, weatherSelections: buildWeatherSelections(layerCatalog, migrated), weatherCloudSource: 'mosaic' };
    });
  }, [layerCatalog, types]);
  const weatherClock = mapHours === 0 ? 0 : dayMinute;
  React.useEffect(() => {
    const currentSelections = selectionsRef.current;
    if (!visible.weatherMap || !currentSelections) {
      preferLatestRef.current = false;
      setLayerViews({});
      return undefined;
    }
    const controller = new AbortController();
    const preferLatest = preferLatestRef.current;
    const catalogLayers = layerCatalog?.layers || [];
    const targetMs = rulerTargetMs(Date.now(), mapHours);
    const jobs = types.flatMap(type => {
      const selection = currentSelections[type.id];
      if (!selection?.enabled) return [];
      const providers = catalogLayers.filter(layer => layer.phenomenon === type.id && layer.available);
      const ids = mapHours === 0 ? [selection.provider].filter(Boolean) : providers.map(layer => layer.id);
      return ids.map(provider => ({ type, selection, provider }));
    });
    const requests = jobs.map(async ({ type, selection, provider }) => {
      setLayerLoadingCount(count => count + 1);
      try {
        const timelineResponse = await fetch(`${ENVIRONMENT_API}/weather/layers/${encodeURIComponent(provider)}/timeline`, { signal: controller.signal });
        if (!timelineResponse.ok) throw new Error(`HTTP ${timelineResponse.status}`);
        return { type, selection, provider, timeline: await timelineResponse.json(), error: '' };
      } catch (error) {
        if (error.name === 'AbortError') return null;
        return { type, selection, provider, timeline: null, error: error.message };
      } finally {
        setLayerLoadingCount(count => Math.max(0, count - 1));
      }
    });
    Promise.all(requests).then(async results => {
      if (controller.signal.aborted) return;
      preferLatestRef.current = false;
      const next = {};
      const byType = new Map();
      for (const result of results) {
        if (!result) continue;
        const list = byType.get(result.type.id) || [];
        list.push(result);
        byType.set(result.type.id, list);
      }
      await Promise.all([...byType.entries()].map(async ([typeId, list]) => {
        const selection = list[0].selection;
        if (mapHours === 0) {
          const result = list[0];
          const timeline = result.timeline;
          const frames = timeline?.slices || [];
          const slice = !preferLatest && frames.some(frame => frame.id === selection.slice) ? selection.slice : (timeline?.selected || frames[0]?.id || '');
          if (slice !== selection.slice) {
            setVisible(current => {
              const currentSelection = current.weatherSelections?.[typeId];
              if (!currentSelection || currentSelection.provider !== selection.provider || currentSelection.slice === slice) return current;
              return { ...current, weatherSelections: { ...current.weatherSelections, [typeId]: { ...currentSelection, slice } } };
            });
          }
          if (result.error || !slice) {
            next[typeId] = { provider: selection.provider, timeline, manifest: null, slice: slice || selection.slice, error: result.error || timeline?.unavailableReason || 'No time slice is available.' };
            return;
          }
          try {
            setLayerLoadingCount(count => count + 1);
            const manifestResponse = await fetch(`${ENVIRONMENT_API}/weather/layers/${encodeURIComponent(selection.provider)}/${encodeURIComponent(slice)}/manifest`, { signal: controller.signal });
            if (!manifestResponse.ok) throw new Error(`HTTP ${manifestResponse.status}`);
            next[typeId] = { provider: selection.provider, timeline, manifest: await manifestResponse.json(), slice, error: '' };
          } catch (error) {
            if (error.name === 'AbortError') return;
            next[typeId] = { provider: selection.provider, timeline, manifest: null, slice, error: error.message };
          } finally {
            setLayerLoadingCount(count => Math.max(0, count - 1));
          }
          return;
        }
        const picked = pickWeatherFrame(list.map(result => ({
          id: result.provider,
          kind: catalogLayers.find(layer => layer.id === result.provider)?.kind,
          slices: result.timeline?.slices || [],
        })), targetMs, { future: mapHours > 0 });
        const clock = `${new Date(targetMs).toISOString().slice(11, 16)}Z`;
        if (!picked) {
          next[typeId] = { provider: selection.provider, timeline: null, manifest: null, slice: '', error: list.find(result => result.error)?.error || (mapHours > 0 ? `No forecast for ${clock}` : `No image for ${clock}`) };
          return;
        }
        const timeline = list.find(result => result.provider === picked.provider)?.timeline || null;
        try {
          setLayerLoadingCount(count => count + 1);
          const manifestResponse = await fetch(`${ENVIRONMENT_API}/weather/layers/${encodeURIComponent(picked.provider)}/${encodeURIComponent(picked.slice)}/manifest`, { signal: controller.signal });
          if (!manifestResponse.ok) throw new Error(`HTTP ${manifestResponse.status}`);
          next[typeId] = { provider: picked.provider, timeline, manifest: await manifestResponse.json(), slice: picked.slice, error: '' };
        } catch (error) {
          if (error.name === 'AbortError') return;
          next[typeId] = { provider: picked.provider, timeline, manifest: null, slice: picked.slice, error: error.message };
        } finally {
          setLayerLoadingCount(count => Math.max(0, count - 1));
        }
      }));
      if (controller.signal.aborted) return;
      setLayerViews(next);
      setLayerError(Object.values(next).find(view => view?.error && !/^No (image|forecast) for /.test(view.error))?.error || '');
    });
    return () => controller.abort();
  }, [visible.weatherMap, enabledSignature, layerReload, types, layerCatalog, mapHours, weatherClock]);
  React.useEffect(() => {
    for (const [name, z] of [['environmentSectors', 393], ['environmentWeather', 395]]) {
      const pane = map.getPane(name) || map.createPane(name);
      pane.style.zIndex = String(z);
    }
    const sectorLayer = L.layerGroup().addTo(map), weatherLayer = L.layerGroup().addTo(map);
    const sectorRenderer = L.svg({ pane: 'environmentSectors', padding: 0.2 }).addTo(map);
    const renderer = L.canvas({ pane: 'environmentWeather', padding: 0.2 });
    const coverageTip = L.tooltip({ direction: 'top', offset: [0, -14], opacity: 0.96, interactive: false });
    let timer, hoverTimer = null, hoverFrame = 0, hoverEvent = null, pendingKey = '', openKey = '', dwellLatLng = null, dragging = false, disposed = false;
    const hatchFill = () => {
      const svg = sectorRenderer._container;
      if (!svg) return '#777';
      if (!svg.querySelector('#fse-booked-atc-hatch-v4')) {
        const ns = 'http://www.w3.org/2000/svg';
        const defs = svg.querySelector('defs') || svg.insertBefore(document.createElementNS(ns, 'defs'), svg.firstChild);
        const pattern = document.createElementNS(ns, 'pattern');
        pattern.id = 'fse-booked-atc-hatch-v4';
        pattern.setAttribute('patternUnits', 'userSpaceOnUse');
        pattern.setAttribute('width', '22');
        pattern.setAttribute('height', '22');
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', 'M0,22 l22,-22');
        path.setAttribute('stroke', '#b7c0cc'); path.setAttribute('stroke-width', '1'); path.setAttribute('stroke-opacity', '0.55');
        pattern.appendChild(path); defs.appendChild(pattern);
      }
      return 'url(#fse-booked-atc-hatch-v4)';
    };
    const hideCoverageTip = () => {
      clearTimeout(hoverTimer); hoverTimer = null; pendingKey = ''; openKey = '';
      if (map.hasLayer(coverageTip)) map.removeLayer(coverageTip);
    };
    const sectorsAt = latlng => {
      const point = [wrapLon(latlng.lng), latlng.lat];
      return matched.sectors.filter(sector => sector.geometry && containsPoint(sector.geometry, point))
        .sort((a, b) => (a.facility === 'APP' ? 0 : 1) - (b.facility === 'APP' ? 0 : 1) || (a.name || '').localeCompare(b.name || ''));
    };
    const inspectCoverage = event => {
      if (disposed || dragging || !visible.vatsim) { hideCoverageTip(); return; }
      const sectors = sectorsAt(event.latlng);
      const key = sectors.map(sector => `${sector.id}:${sector.confidence}:${sector.callsigns.join(',')}`).join('|');
      dwellLatLng = event.latlng;
      if (!key) { hideCoverageTip(); return; }
      if (key === openKey) { coverageTip.setLatLng(event.latlng); return; }
      if (key === pendingKey) return;
      clearTimeout(hoverTimer);
      pendingKey = key; openKey = '';
      if (map.hasLayer(coverageTip)) map.removeLayer(coverageTip);
      hoverTimer = setTimeout(() => {
        if (disposed || pendingKey !== key) return;
        const lines = sectors.flatMap((sector, index) => sectorTooltipLines(sector, now).map((line, lineIndex) => lineIndex === 0 && index ? `— ${line}` : line));
        coverageTip.setLatLng(dwellLatLng).setContent(popup(lines));
        if (!map.hasLayer(coverageTip)) coverageTip.addTo(map);
        openKey = key;
      }, 550);
    };
    const onCoverageMove = event => {
      hoverEvent = event;
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => { hoverFrame = 0; if (hoverEvent) inspectCoverage(hoverEvent); });
    };
    const draw = () => {
      sectorLayer.clearLayers(); weatherLayer.clearLayers();
      const center = map.getCenter().lng;
      const coverageOpacity = Math.max(0, Math.min(1, Number(visible.vatsimOpacity ?? 100) / 100));
      if (visible.vatsim) for (const sector of matched.sectors) {
        if (!sector.geometry) continue;
        const feature = { type: 'Feature', properties: {}, geometry: displayGeometry(sector.geometry, center) };
        const bookedOnly = sectorControllers(sector).length > 0 && sectorControllers(sector).every(controller => controller.online === false);
        const liveColor = sector.facility === 'APP' ? '#5c1496' : '#0a47b0';
        const color = bookedOnly ? (sector.facility === 'APP' ? '#c4b6d0' : '#b3c0d4') : (!fresh ? '#4a4a4a' : liveColor);
        L.geoJSON(feature, { pane: 'environmentSectors', renderer: sectorRenderer, interactive: false, style: { color, fillColor: bookedOnly ? hatchFill() : color, weight: bookedOnly ? 1.25 : 3, opacity: coverageOpacity, fillOpacity: (bookedOnly ? 1 : 0.18) * coverageOpacity, dashArray: bookedOnly ? '6 8' : undefined } })
          .addTo(sectorLayer);
      }
      if (visible.vatsim) for (const [id, controllers] of Object.entries(matched.airportControllers)) {
        const airport = airports?.[id];
        if (!airport) continue;
        const lon = center + wrapLon(airport.lon - center);
        const bookedOnly = controllers.length > 0 && controllers.every(controller => controller.online === false);
        const color = bookedOnly ? '#b7c8ce' : (!fresh ? '#4a4a4a' : '#03566f');
        L.circleMarker([airport.lat, lon], { renderer, radius: 12, weight: bookedOnly ? 1.25 : 3, color, opacity: coverageOpacity, fill: false, dashArray: bookedOnly ? '5 7' : undefined })
          .bindTooltip(popup([id, ...controllers.map(c => formatController(c, now))]))
          .bindPopup(popup([`${id} · ${airport.name || 'Airport ATC'}`, bookedOnly ? 'Booked future coverage, not online now' : null, ...controllers.map(c => formatController(c, now)), snapshot.vatsim?.sourceUpdatedAt, fresh ? 'Online at snapshot time' : 'Stale snapshot']))
          .addTo(sectorLayer);
      }
      if (visible.weather) {
        const bounds = map.getBounds().pad(0.1), cells = new Set(), zoom = map.getZoom();
        let count = 0;
        for (const obs of Object.values(snapshot.weather?.observations || {})) {
          // Hourly NOAA cycle reports identify the station but carry no coordinates. Leaflet treats a null latitude as a missing point and throws.
          if (!Number.isFinite(obs.lat) || !Number.isFinite(obs.lon)) continue;
          const lon = center + wrapLon(obs.lon - center), position = L.latLng(obs.lat, lon);
          if (!position || !bounds.contains(position)) continue;
          const pixel = map.latLngToContainerPoint(position), size = zoom < 7 ? 28 : 15;
          const cell = `${Math.floor(pixel.x / size)}:${Math.floor(pixel.y / size)}`;
          if (cells.has(cell) || count >= 2000) continue;
          cells.add(cell); count++;
          const known = isFresh(obs.observedAt, now, WEATHER_MAX_AGE_MS), category = known ? obs.category : 'UNKNOWN';
          const clouds = (obs.clouds || []).map(c => `${c.cover} ${c.baseFtAGL === null ? 'unknown base' : `${c.baseFtAGL} ft AGL`}`).join(', ');
          L.circleMarker(position, { renderer, pane: 'environmentWeather', radius: zoom >= 8 ? 6 : 4, weight: 1, color: '#fff', fillColor: CATEGORY_COLORS[category], fillOpacity: 0.95 })
            .bindTooltip(popup([`${obs.stationId} · ${category} ${cloudSymbols[obs.cloudCover] || '?'}`]), { permanent: zoom >= 9, direction: 'top' })
            .bindPopup(popup([`${obs.stationId} · ${category}${known ? '' : ' (stale)'}`, obs.observedAt,
              `${cloudSymbols[obs.cloudCover] || '?'} ${clouds || obs.cloudCover}`, `Ceiling: ${obs.skyKnown ? obs.ceilingFtAGL === null ? 'no reported ceiling' : `${obs.ceilingFtAGL} ft AGL` : 'unknown'}`,
              `Visibility: ${formatVisibility(obs.visibility)}`,
              `Wind: ${formatWind(obs)}`, obs.raw, `Source: ${obs.source === 'NOAA-cycle' ? 'NOAA METAR cycles' : 'NOAA Aviation Weather Center'}`]))
            .addTo(weatherLayer);
        }
      }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(draw, 120); };
    const onDragStart = () => { dragging = true; hideCoverageTip(); };
    const onDragEnd = () => { dragging = false; };
    const container = map.getContainer();
    const onLeave = () => hideCoverageTip();
    draw();
    map.on('moveend', schedule);
    map.on('mousemove', onCoverageMove);
    map.on('dragstart', onDragStart);
    map.on('dragend', onDragEnd);
    container.addEventListener('mouseleave', onLeave);
    return () => {
      disposed = true; clearTimeout(timer); clearTimeout(hoverTimer); cancelAnimationFrame(hoverFrame); hideCoverageTip();
      map.off('moveend', schedule); map.off('mousemove', onCoverageMove); map.off('dragstart', onDragStart); map.off('dragend', onDragEnd);
      container.removeEventListener('mouseleave', onLeave);
      sectorLayer.remove(); sectorRenderer.remove(); weatherLayer.remove(); renderer.remove();
    };
  }, [map, matched, visible.vatsim, visible.vatsimOpacity, visible.weather, snapshot.weather, snapshot.vatsim, airports, fresh, now]);
  const viewSignature = types.map(type => {
    const selection = selections?.[type.id];
    const view = layerViews[type.id];
    return selection?.enabled ? `${type.id}:${view?.provider || selection.provider}:${view?.slice || ''}:${view?.manifest?.tile?.urlTemplate || view?.manifest?.image || ''}` : '';
  }).join('|');
  React.useEffect(() => {
    const removeAll = () => {
      weatherRasterRef.current.forEach(entry => { entry.unbind?.(); entry.overlay.remove(); });
      weatherRasterRef.current.clear();
      tileInflight.current.clear();
      tileWave.current = { started: 0, finished: 0 };
      publishTiles();
      tileStateRef.current.clear();
      publishTileStats();
    };
    if (!visible.weatherMap || !selections) { removeAll(); return undefined; }
    const active = new Set();
    for (const type of types) {
      const selection = selections[type.id];
      const view = layerViews[type.id];
      const manifest = view?.manifest;
      if (!selection?.enabled || !manifest) continue;
      active.add(type.id);
      const signature = `${view.provider || selection.provider}:${view.slice}:${manifest.tile?.urlTemplate || manifest.image || ''}`;
      const existing = weatherRasterRef.current.get(type.id);
      if (existing?.signature === signature) continue;
      existing?.unbind?.();
      existing?.overlay.remove();
      releaseTiles(type.id);
      clearTileState(type.id);
      const paneName = `environmentWeatherRaster-${type.id}`;
      const pane = map.getPane(paneName) || map.createPane(paneName);
      pane.style.zIndex = String(rasterPaneZ(type.stack));
      pane.style.pointerEvents = 'none';
      const imageUrl = layerImageUrl(manifest);
      const tileUrl = layerTileUrl(manifest);
      if (!imageUrl && !tileUrl) continue;
      let unbind = () => {};
      const overlay = tileUrl
        ? createCoverageTileLayer(tileUrl, {
          pane: paneName,
          opacity: layerOpacity(selection.opacity),
          tileSize: manifest.tile.tileSize || 256,
          minNativeZoom: manifest.tile.minNativeZoom ?? 0,
          maxNativeZoom: effectiveNativeZoom(manifest.tile.maxNativeZoom, manifest.data_kind),
          colorTreatment: manifest.tile.colorTreatment || (manifest.layer === 'cloud_cover_daily' ? 'cloud-fraction-alpha' : undefined),
          attribution: manifest.attribution,
          onTileState: (key, state) => noteTileState(type.id, key, state),
        })
        : createEquirectangularRasterLayer(imageUrl, {
          pane: paneName,
          opacity: layerOpacity(selection.opacity),
          interactive: false,
          onError: () => setLayerError('Weather layer image failed to load from the provider.'),
          onSettle: () => noteTile(`image:${type.id}`, false),
        });
      if (tileUrl) {
        const tileKey = event => `${type.id}:${event.coords?.z}:${event.coords?.x}:${event.coords?.y}`;
        const start = event => noteTile(tileKey(event), true);
        const done = event => noteTile(tileKey(event), false);
        const failed = event => { setLayerError('Weather layer tile failed to load from the provider.'); done(event); };
        overlay.on('tileloadstart', start);
        overlay.on('tileload', done);
        overlay.on('tileerror', failed);
        unbind = () => { overlay.off('tileloadstart', start); overlay.off('tileload', done); overlay.off('tileerror', failed); };
      } else {
        noteTile(`image:${type.id}`, true);
      }
      overlay.addTo(map);
      weatherRasterRef.current.set(type.id, { overlay, signature, unbind });
    }
    for (const [id, entry] of weatherRasterRef.current) {
      if (!active.has(id)) { entry.unbind?.(); entry.overlay.remove(); releaseTiles(id); clearTileState(id); weatherRasterRef.current.delete(id); }
    }
    return undefined;
  }, [map, visible.weatherMap, viewSignature, selections, types, layerViews, noteTile, releaseTiles, publishTiles, noteTileState, clearTileState, publishTileStats]);
  React.useEffect(() => {
    if (!selections) return;
    for (const type of types) weatherRasterRef.current.get(type.id)?.overlay.setOpacity(layerOpacity(selections[type.id]?.opacity));
  }, [opacitySignature, selections, types]);
  const weatherNotices = [];
  if (layerError) weatherNotices.push({ severity: 'error', text: focusedNotice(layerError) });
  for (const type of types) {
    const selection = selections?.[type.id];
    if (!selection?.enabled) continue;
    const view = layerViews[type.id];
    if (view?.error) {
      const missing = /^No (image|forecast) for /.test(view.error);
      weatherNotices.push({ severity: missing ? 'warning' : 'error', text: `${type.label}: ${focusedNotice(view.error)}` });
    }
    for (const warning of view?.manifest?.warnings || []) {
      if (isStandingNote(warning)) continue;
      weatherNotices.push({ severity: 'warning', text: `${type.label}: ${focusedNotice(warning)}` });
    }
  }
  const weatherNoticeSeverity = weatherNotices.some(notice => notice.severity === 'error') ? 'error' : 'warning';
  const refreshing = live.loading || layerLoading;
  const tilesLoading = tileProgress.pending > 0;
  const layerActivity = refreshing || tilesLoading;
  const layerProgressValue = tilesLoading && tileProgress.started > 0 ? Math.round(100 * tileProgress.finished / tileProgress.started) : null;
  const refreshLayers = () => {
    preferLatestRef.current = true;
    live.refresh();
    setLayerReload(count => count + 1);
  };
  const vatsimUpdated = shortUpdated(snapshot.vatsim?.sourceUpdatedAt || snapshot.vatsim?.fetchedAt, now);
  const metarUpdated = shortUpdated(snapshot.weather?.fetchedAt || snapshot.weather?.sourceUpdatedAt, now);
  const progressBar = layerActivity ? <LinearProgress
    variant={layerProgressValue == null ? 'indeterminate' : 'determinate'}
    value={layerProgressValue ?? 0}
    aria-label="Map layers loading"
    sx={{ height: 3 }}
  /> : null;
  return <Box sx={{ mt: 2, borderTop: '1px solid #ddd', pt: 1 }}>
    {map && progressBar && createPortal(
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 650, pointerEvents: 'none' }}>{progressBar}</Box>,
      map.getContainer(),
    )}
    {map && (visible.dayNight || visible.weatherMap) && createPortal(
      <Box sx={{ position: 'absolute', left: '50%', bottom: 16, transform: 'translateX(-50%)', zIndex: 650, width: 'min(480px, calc(100% - 32px))', px: 2, pt: 0.75, pb: 0.25, bgcolor: 'rgba(255,255,255,0.94)', borderRadius: 1, boxShadow: 1 }}>
        <Typography variant="caption" sx={{ display: 'block', textAlign: 'center', lineHeight: 1.2 }}>{rulerClockLabel(dayMinute * 60000, mapHours)}</Typography>
        <Slider
          size="small"
          min={-RULER_HOURS}
          max={RULER_HOURS}
          step={1}
          value={mapHours}
          marks={[{ value: -12, label: '−12' }, { value: -6, label: '−6' }, { value: 0, label: 'Live' }, { value: 6, label: '+6' }, { value: 12, label: '+12' }]}
          valueLabelDisplay="auto"
          valueLabelFormat={value => rulerClockLabel(Date.now(), value)}
          onChange={(event, value) => setMapHours(value)}
          aria-label="Map time"
          sx={{ mt: 0.5, mb: 0, '& .MuiSlider-markLabel': { fontSize: '0.65rem' } }}
        />
      </Box>,
      map.getContainer(),
    )}
    {progressBar && <Box sx={{ mb: 0.5 }}>{React.cloneElement(progressBar)}</Box>}
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      <Typography variant="subtitle1" sx={{ flexGrow: 1 }}>Live environment</Typography>
      <IconButton size="small" disabled={refreshing} aria-label="Refresh weather and VATSIM" onClick={refreshLayers}>
        <RefreshIcon fontSize="small" sx={refreshing ? { animation: 'fse-layer-spin 0.8s linear infinite', '@keyframes fse-layer-spin': { to: { transform: 'rotate(360deg)' } } } : undefined} />
      </IconButton>
    </Box>
    <FormControlLabel label={layerLabel('VATSIM coverage', vatsimUpdated, Boolean(snapshot.vatsim) && !fresh)} control={<Checkbox checked={visible.vatsim} onChange={e => setVisible(v => ({ ...v, vatsim: e.target.checked }))} />} />
    {visible.vatsim && <Box sx={{ px: 1 }}>
      <Slider
        size="small"
        min={10}
        max={100}
        step={5}
        value={Number(visible.vatsimOpacity ?? 100)}
        valueLabelDisplay="auto"
        valueLabelFormat={value => `${value}%`}
        onChange={(event, value) => setVisible(current => ({ ...current, vatsimOpacity: value }))}
        aria-label="VATSIM coverage opacity"
      />
    </Box>}
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      <FormControlLabel label={layerLabel('Weather / METAR', metarUpdated, Boolean(snapshot.weather) && !isFresh(snapshot.weather.fetchedAt || snapshot.weather.sourceUpdatedAt, now, WEATHER_MAX_AGE_MS))} control={<Checkbox checked={visible.weather} onChange={e => setVisible(v => ({ ...v, weather: e.target.checked }))} />} />
      {live.errors.weather && <IconButton size="small" color="warning" aria-label="Weather problem" onClick={event => setWeatherErrorEl(event.currentTarget)}><ErrorOutlineIcon fontSize="small" /></IconButton>}
    </Box>
    <Popover open={Boolean(weatherErrorEl)} anchorEl={weatherErrorEl} onClose={() => setWeatherErrorEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
      <Typography variant="body2" sx={{ p: 1.5, maxWidth: 260 }}>{String(live.errors.weather || '').replace(/^weather:\s*/i, '')}</Typography>
    </Popover>
    <FormControlLabel label="Day and night" control={<Checkbox checked={Boolean(visible.dayNight)} onChange={event => setVisible(current => ({ ...current, dayNight: event.target.checked }))} />} />
    {visible.dayNight && <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1 }}>
      <OpacityIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
      <Slider
        size="small"
        min={10}
        max={100}
        step={5}
        value={Number(visible.dayNightOpacity ?? DAY_NIGHT_OPACITY)}
        valueLabelDisplay="auto"
        valueLabelFormat={value => `${value}%`}
        onChange={(event, value) => setVisible(current => ({ ...current, dayNightOpacity: value }))}
        aria-label="Day and night shading opacity"
      />
    </Box>}
    <Box sx={{ mt: 1, pt: 1, borderTop: '1px solid #eee' }}>
      <Box sx={{ display: 'flex', alignItems: 'center' }}>
        <FormControlLabel label="Weather map layers" control={<Checkbox checked={visible.weatherMap} onChange={e => setVisible(v => ({ ...v, weatherMap: e.target.checked }))} />} />
        {weatherNotices.length > 0 && <IconButton size="small" color={weatherNoticeSeverity} aria-label="Weather layer notices" onClick={event => setLayerNoticeEl(event.currentTarget)}><ErrorOutlineIcon fontSize="small" /></IconButton>}
      </Box>
      {visible.weatherMap && <FormControlLabel label="Tile debug" control={<Checkbox size="small" checked={tileDebug} onChange={event => setTileDebug(event.target.checked)} />} />}
      {visible.weatherMap && tileDebug && <Box sx={{ pl: 1, pb: 0.5 }}>
        {types.map(type => {
          const selection = selections?.[type.id];
          if (!selection?.enabled) return null;
          const stats = tileStats[type.id] || { requested: 0, loaded: 0, available: 0 };
          return <Typography key={type.id} variant="caption" display="block">{type.label}: {stats.requested} requested · {stats.loaded} loaded · {stats.available} available</Typography>;
        })}
      </Box>}
      <Popover open={Boolean(layerNoticeEl)} anchorEl={layerNoticeEl} onClose={() => setLayerNoticeEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ p: 1.5, maxWidth: 260 }}>
          {weatherNotices.map((notice, index) => <Typography key={index} variant="body2" color={notice.severity === 'error' ? 'error' : 'warning'} sx={{ mb: index < weatherNotices.length - 1 ? 1 : 0 }}>{notice.text}</Typography>)}
        </Box>
      </Popover>
      {visible.weatherMap && selections && <Box sx={{ pl: 1 }}>
        {types.map(type => {
          const providers = layerItems.filter(layer => layer.phenomenon === type.id && layer.available);
          const selection = selections[type.id];
          if (!selection || !providers.length) return null;
          const providerId = providers.some(layer => layer.id === selection.provider) ? selection.provider : providers[0].id;
          const view = layerViews[type.id];
          return <Box key={type.id}>
            <FormControlLabel
              label={layerLabel(type.label, selection.enabled ? layerProductTime(view, now) : '')}
              control={<Checkbox checked={selection.enabled} onChange={event => updateSelection(type.id, { enabled: event.target.checked, provider: providerId })} />}
            />
            {selection.enabled && <>
              {providers.length > 1 && <FormControl fullWidth size="small" sx={{ mb: 0.5 }}>
                <Select
                  value={providerId}
                  onChange={event => updateSelection(type.id, { provider: event.target.value, slice: '' })}
                  aria-label={`${type.label} provider`}
                >
                  {providers.map(provider => <MenuItem key={provider.id} value={provider.id}>{provider.providerLabel}</MenuItem>)}
                </Select>
              </FormControl>}
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1 }}>
                <OpacityIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                <Slider
                  size="small"
                  min={10}
                  max={100}
                  step={5}
                  value={Number(selection.opacity || 55)}
                  valueLabelDisplay="auto"
                  valueLabelFormat={value => `${value}%`}
                  onChange={(event, value) => updateSelection(type.id, { opacity: value })}
                  aria-label={`${type.label} opacity`}
                />
              </Box>
            </>}
          </Box>;
        })}
      </Box>}
    </Box>
  </Box>;
}
