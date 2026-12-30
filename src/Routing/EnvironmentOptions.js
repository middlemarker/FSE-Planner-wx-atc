import React from 'react';
import { Box, Typography, ToggleButton, ToggleButtonGroup, TextField, MenuItem, Slider, FormControlLabel, Checkbox, Alert, Button, InputAdornment } from '@mui/material';
import { atcActive, CATEGORY_ORDER, CLOUD_ORDER, categorySpan, cloudSpan, WEATHER_BASES, WEATHER_SOURCES, DEFAULT_WEATHER_TARGET } from '../Environment/defaults.mjs';
import { applyScoreShare, scoreShares } from '../Environment/scoreWeights.mjs';

const buttonSx = { flex: 1, py: 0.4, fontSize: '0.75rem', lineHeight: 1.3, textTransform: 'none' };

function Modes({ value, onChange }) {
  return <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, next) => next !== null && onChange(next)} sx={{ flex: 1 }}>
    <ToggleButton value="off" sx={buttonSx}>Ignore</ToggleButton>
    <ToggleButton value="prefer" sx={buttonSx}>Prefer</ToggleButton>
    <ToggleButton value="require" sx={buttonSx}>Require</ToggleButton>
  </ToggleButtonGroup>;
}

function Setting({ label, hint, children }) {
  return <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
    <Box sx={{ width: 108, flexShrink: 0 }}>
      <Typography variant="body2">{label}</Typography>
      {hint && <Typography variant="caption" color="text.secondary" display="block">{hint}</Typography>}
    </Box>
    {children}
  </Box>;
}

function Choices({ value, options, onChange }) {
  return <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, next) => next !== null && onChange(next)} sx={{ flex: 1 }}>
    {options.map(([id, text]) => <ToggleButton key={id} value={id} sx={buttonSx}>{text}</ToggleButton>)}
  </ToggleButtonGroup>;
}

function Section({ title, children, open = false }) {
  return <Box component="details" open={open} sx={{ mt: 1 }}>
    <Typography component="summary" variant="body2" sx={{ cursor: 'pointer', color: 'primary.main' }}>{title}</Typography>
    <Box sx={{ mt: 1 }}>{children}</Box>
  </Box>;
}

function Importance({ label, value, onChange }) {
  return <Box sx={{ px: 0.5 }}>
    <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
      <Typography variant="caption">{label}</Typography>
      <Typography variant="caption">{value}%</Typography>
    </Box>
    <Slider size="small" min={0} max={100} step={1} value={value} valueLabelDisplay="auto" valueLabelFormat={next => `${next}%`} onChange={(_, next) => onChange(next)} />
  </Box>;
}

const CLOUD_WORDS = { CLR: 'Clear', FEW: 'Few', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast' };
const SUGGESTIONS = [
  { label: 'VFR', categoryFrom: 'VFR', categoryTo: 'VFR', category: 'VFR', coverFrom: 'CLR', coverTo: 'SCT', cover: 'SCT' },
  { label: 'MVFR', categoryFrom: 'MVFR', categoryTo: 'MVFR', category: 'MVFR', coverFrom: 'SCT', coverTo: 'BKN', cover: 'BKN' },
  { label: 'IFR', categoryFrom: 'IFR', categoryTo: 'IFR', category: 'IFR', coverFrom: 'BKN', coverTo: 'OVC', cover: 'OVC' },
];

function spanLabel(order, from, to, words) {
  const start = words ? words[order[from]] : order[from];
  const end = words ? words[order[to]] : order[to];
  return from === to ? start : `${start} – ${end}`;
}

function CategoryRange({ target, onChange }) {
  const [from, to] = categorySpan(target);
  return <Box sx={{ px: 0.5, mb: 1.5 }}>
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
      <Typography variant="body2">Flight category</Typography>
      <Typography variant="body2">{spanLabel(CATEGORY_ORDER, from, to)}</Typography>
    </Box>
    <Slider size="small" min={0} max={CATEGORY_ORDER.length - 1} step={1} value={[from, to]} marks={CATEGORY_ORDER.map((id, value) => ({ value, label: id }))} valueLabelDisplay="off"
      onChange={(_, next) => {
        const [start, end] = next;
        onChange({ categoryFrom: CATEGORY_ORDER[start], categoryTo: CATEGORY_ORDER[end], category: start === 0 && end === CATEGORY_ORDER.length - 1 ? 'any' : CATEGORY_ORDER[end] });
      }}
      sx={{ '& .MuiSlider-markLabel': { fontSize: '0.7rem' } }} />
  </Box>;
}

function CloudRange({ target, onChange }) {
  const [from, to] = cloudSpan(target);
  return <Box sx={{ px: 0.5, mb: 1.5 }}>
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
      <Typography variant="body2">Cloud cover</Typography>
      <Typography variant="body2">{spanLabel(CLOUD_ORDER, from, to, CLOUD_WORDS)}</Typography>
    </Box>
    <Slider size="small" min={0} max={CLOUD_ORDER.length - 1} step={1} value={[from, to]} marks={CLOUD_ORDER.map((id, value) => ({ value, label: id }))} valueLabelDisplay="off"
      onChange={(_, next) => {
        const [start, end] = next;
        onChange({ coverFrom: CLOUD_ORDER[start], coverTo: CLOUD_ORDER[end], cover: start === 0 && end === CLOUD_ORDER.length - 1 ? 'any' : CLOUD_ORDER[end] });
      }}
      sx={{ '& .MuiSlider-markLabel': { fontSize: '0.7rem' } }} />
  </Box>;
}

function suggestionMatches(target, suggestion) {
  return suggestion.categoryFrom === target.categoryFrom && suggestion.categoryTo === target.categoryTo
    && suggestion.coverFrom === target.coverFrom && suggestion.coverTo === target.coverTo;
}

function TargetFields({ title, target, onChange }) {
  return <Box sx={{ mb: 1.5 }}>
    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>{title}</Typography>
    <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 1 }}>
      {SUGGESTIONS.map(suggestion => <Button key={suggestion.label} size="small" variant={suggestionMatches(target, suggestion) ? 'contained' : 'outlined'} onClick={() => { const { label, ...patch } = suggestion; onChange(patch); }} sx={{ textTransform: 'none' }}>{suggestion.label}</Button>)}
    </Box>
    <CategoryRange target={target} onChange={onChange} />
    <CloudRange target={target} onChange={onChange} />
    <TextField select fullWidth size="small" sx={{ mb: 1 }} label="Ceiling" value={String(target.baseFt)}
      onChange={event => onChange('baseFt', Number(event.target.value))}>
      {WEATHER_BASES.map(option => <MenuItem key={option.id} value={String(option.id)}>{option.label}</MenuItem>)}
    </TextField>
  </Box>;
}

function sourceText(weather) {
  const names = weather?.sources?.map(source => source.name).filter(Boolean);
  if (names?.length) return names.join(' · ');
  if (weather?.source === 'AWC') return 'NOAA Aviation Weather Center';
  if (weather?.source === 'NOAA-cycle') return 'NOAA METAR cycles';
  if (weather?.source === 'VATSIM') return 'VATSIM METAR';
  return 'No weather loaded yet';
}

function sourceHint(source) {
  return WEATHER_SOURCES.find(item => item.id === source)?.hint || '';
}

function weatherTime(weather) {
  const timestamp = weather?.sourceUpdatedAt || weather?.fetchedAt;
  return timestamp ? new Date(timestamp).toUTCString() : 'Not loaded';
}

export default function EnvironmentOptions({ value, onChange, environment }) {
  const set = (key, next) => onChange({ ...value, [key]: next });
  const changeDepartureTarget = (key, next) => {
    const patch = key && typeof key === 'object' ? key : { [key]: next };
    const departureWeather = { ...(value.departureWeather || DEFAULT_WEATHER_TARGET), ...patch };
    onChange({ ...value, departureWeather, arrivalWeather: value.sameWeatherTarget !== false ? { ...departureWeather } : value.arrivalWeather });
  };
  const changeArrivalTarget = (key, next) => {
    const patch = key && typeof key === 'object' ? key : { [key]: next };
    onChange({ ...value, arrivalWeather: { ...(value.arrivalWeather || DEFAULT_WEATHER_TARGET), ...patch } });
  };
  const atcOn = atcActive(value);
  const airportsOn = value.departure !== 'off' || value.arrival !== 'off';
  const impacts = [
    value.departure !== 'off' && ['departureWeight', 'Departure ATC'],
    value.arrival !== 'off' && ['arrivalWeight', 'Arrival ATC'],
    value.enroute !== 'off' && ['enrouteWeight', 'Route ATC'],
    value.weather !== 'off' && ['weatherWeight', 'Weather'],
  ].filter(Boolean);
  const weightShares = scoreShares(impacts.map(([key]) => value[key]));
  const setWeightShare = (index, next) => {
    const weights = applyScoreShare(impacts.map(([key]) => value[key]), index, next);
    const patch = {};
    impacts.forEach(([key], item) => { patch[key] = weights[item]; });
    onChange({ ...value, ...patch });
  };
  const departureTarget = value.departureWeather || DEFAULT_WEATHER_TARGET;
  return <Box sx={{ my: 2, display: 'grid', gap: 1.5 }}>
    <Box sx={{ p: 1.5, border: '1px solid #ddd', borderRadius: 1 }}>
      <Typography variant="subtitle1">ATC VATSIM Coverage</Typography>
      <Typography variant="caption" display="block" sx={{ mb: 1.25 }}>Live VATSIM coverage. A booking counts only while the airplane is in that airspace. A controller who is online now still counts for the whole route.</Typography>
      <Setting label="Departure"><Modes value={value.departure} onChange={next => set('departure', next)} /></Setting>
      <Setting label="Enroute" hint="Direct track"><Modes value={value.enroute} onChange={next => set('enroute', next)} /></Setting>
      <Setting label="Arrival"><Modes value={value.arrival} onChange={next => set('arrival', next)} /></Setting>
      {atcOn && <FormControlLabel label="Predict coverage from VATSIM bookings" control={<Checkbox size="small" checked={value.predictBookings !== false} onChange={event => set('predictBookings', event.target.checked)} />} />}
      {atcOn && value.predictBookings !== false && <Setting label="Planning speed" hint="When the aircraft has no cruise speed">
        <TextField size="small" value={value.planningSpeedKt ?? 300} onChange={event => {
          const digits = event.target.value.replace(/[^0-9]/g, '');
          set('planningSpeedKt', digits === '' ? '' : Number(digits));
        }} onBlur={() => {
          const speed = Number(value.planningSpeedKt);
          set('planningSpeedKt', Number.isFinite(speed) && speed > 0 ? Math.max(40, Math.min(700, Math.round(speed))) : 300);
        }} slotProps={{ htmlInput: { inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">kt</InputAdornment> } }} sx={{ width: 120 }} />
      </Setting>}
      {atcOn && <Section title="ATC matching and route coverage">
        {airportsOn && <>
          <Setting label="Airports"><Choices value={value.scope} options={[['endpoints', 'First and last'], ['every-leg', 'Every stop']]} onChange={next => set('scope', next)} /></Setting>
          <Setting label="Counts as covered" hint="Higher ATC counts"><Choices value={value.service} options={[['tower', 'Tower or higher'], ['approach', 'Approach or higher'], ['any', 'Any ATC']]} onChange={next => set('service', next)} /></Setting>
        </>}
        {value.enroute !== 'off' && <>
          <Box sx={{ px: 0.5, mb: 1 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}><Typography variant="body2">Minimum of the track covered</Typography><Typography variant="body2">{value.minimumCoverage}%</Typography></Box>
            <Slider size="small" min={0} max={100} step={5} value={value.minimumCoverage} valueLabelDisplay="auto" onChange={(_, next) => set('minimumCoverage', next)} />
          </Box>
          <Setting label="Measure"><Choices value={value.enrouteScope} options={[['each-leg', 'Each leg'], ['itinerary', 'Whole trip']]} onChange={next => set('enrouteScope', next)} /></Setting>
        </>}
        <FormControlLabel label="Also count approximate sector shapes" control={<Checkbox size="small" checked={value.allowInferred} onChange={event => set('allowInferred', event.target.checked)} />} />
      </Section>}
    </Box>
    <Box sx={{ p: 1.5, border: '1px solid #ddd', borderRadius: 1 }}>
      <Typography variant="subtitle1">Weather</Typography>
      <Typography variant="caption" display="block" sx={{ mb: 1.25 }}>Observed METAR for route scoring.</Typography>
      <Setting label="Source" hint={sourceHint(value.weatherSource)}><Choices value={value.weatherSource} options={WEATHER_SOURCES.map(item => [item.id, item.label])} onChange={next => set('weatherSource', next)} /></Setting>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1 }}>
        <Box>
          <Typography variant="body2">Updated</Typography>
          <Typography variant="caption" color="text.secondary" display="block">{weatherTime(environment.snapshot?.weather)}</Typography>
          <Typography variant="caption" color="text.secondary" display="block">{sourceText(environment.snapshot?.weather)}</Typography>
        </Box>
        <Button size="small" disabled={environment.loading} onClick={environment.refresh}>{environment.loading ? 'Updating…' : 'Update weather'}</Button>
      </Box>
      <Setting label="Use in routes"><Modes value={value.weather} onChange={next => set('weather', next)} /></Setting>
      {value.weather !== 'off' && <>
        <Section title="Ideal weather" open>
          <Typography variant="caption" display="block" sx={{ mb: 1 }}>Choose the flight category and cloud cover you want. Each range stays as you set it. Ceiling is separate.</Typography>
          <FormControlLabel sx={{ mb: 1 }} label="Same conditions at origin and destination" control={<Checkbox size="small" checked={value.sameWeatherTarget !== false} onChange={event => {
            const same = event.target.checked;
            onChange({ ...value, sameWeatherTarget: same, arrivalWeather: same ? { ...departureTarget } : { ...(value.arrivalWeather || departureTarget) } });
          }} />} />
          <TargetFields title={value.sameWeatherTarget !== false ? 'Origin and destination' : 'Origin'} target={departureTarget} onChange={changeDepartureTarget} />
          {value.sameWeatherTarget === false && <TargetFields title="Destination" target={value.arrivalWeather || DEFAULT_WEATHER_TARGET} onChange={changeArrivalTarget} />}
        </Section>
      </>}
    </Box>
    {impacts.length > 1 && <Box sx={{ p: 1.5, border: '1px solid #ddd', borderRadius: 1 }}>
      <Typography variant="subtitle1">Ranking</Typography>
      <Typography variant="caption" display="block" sx={{ mb: 1 }}>Each slider is that factor's share of the route score. The shares always add up to 100%. Require still filters routes when its share is 0%.</Typography>
      <Section title="Score weights" open>
        {impacts.map(([key, label], index) => <Importance key={key} label={label} value={weightShares[index]} onChange={next => setWeightShare(index, next)} />)}
      </Section>
    </Box>}
    {Object.keys(environment.errors).length > 0 && <Alert severity="warning">Live data unavailable: {Object.keys(environment.errors).join(', ')}. The last successful reports stay visible with their times.</Alert>}
    {atcOn && <Button size="small" disabled={environment.loading} onClick={environment.refresh}>{environment.loading ? 'Updating…' : 'Refresh live ATC'}</Button>}
  </Box>;
}
