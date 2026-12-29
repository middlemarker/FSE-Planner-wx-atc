import React from 'react';
import { Box, Typography, Button, Alert } from '@mui/material';
import { CATEGORY_COLORS, atcActive } from './defaults.mjs';
import { formatUtc } from './vatsim.mjs';
import { formatSky } from './weather.mjs';
import { createEvaluator } from './evaluate.mjs';
import { useEnvironment } from './EnvironmentProvider.js';

function skyColor(observation) {
  return CATEGORY_COLORS[observation.state === 'known' ? observation.category : 'UNKNOWN'];
}

function trackLegs(evaluation) {
  return (evaluation.legs || []).map(leg => {
    const ratio = leg.totalNm > 0 && !leg.unknown ? `${Math.round(100 * leg.coveredNm / leg.totalNm)}%` : 'unknown';
    return `${leg.from}→${leg.to} ${ratio}`;
  }).join(' · ');
}

function ConditionLine({ evaluation }) {
  const policy = evaluation.policy || {};
  const atcOn = atcActive(policy);
  const weatherOn = policy.weather && policy.weather !== 'off';
  const enrouteOn = policy.enroute && policy.enroute !== 'off';
  const parts = [
    atcOn && `ATC ${Math.round(evaluation.coverageScore)}`,
    enrouteOn && `Track ${evaluation.unknown ? 'unknown' : `${Math.round(evaluation.fraction * 100)}%`}`,
    weatherOn && `Weather ${Math.round(evaluation.weatherScore)}`,
    atcOn && weatherOn && `Score ${Math.round(evaluation.routeScore)}`,
  ].filter(Boolean);
  if (!parts.length) return null;
  return <Typography variant="body2">{parts.join(' · ')}</Typography>;
}

function WeatherHints({ observations }) {
  if (!observations?.length) return null;
  return <Typography variant="body2" component="div">
    {observations.map((observation, index) => <Box component="span" key={`${observation.phase}:${observation.icao}:${index}`} sx={{ color: skyColor(observation), mr: 1.25 }}>
      {observation.phase === 'arrival' ? 'Arr' : 'Dep'} {observation.icao} {formatSky(observation)}{observation.meets === false ? ' · off target' : ''}
    </Box>)}
  </Typography>;
}

export default function EnvironmentSummary({ result, detailed = false, airports }) {
  const environmentOptions = React.useMemo(() => ({
    weatherSource: result.environment?.policy?.weatherSource,
    refreshIntervalSec: result.environment?.policy?.refreshIntervalSec,
  }), [result.environment?.policy?.weatherSource, result.environment?.policy?.refreshIntervalSec]);
  const live = useEnvironment(detailed && !!result.environment, environmentOptions);
  const [checked, setChecked] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setChecked(null), [result]);
  const e = checked || result.environment;
  if (!e) return null;
  const atcOn = atcActive(e.policy);
  const weatherOn = e.policy?.weather && e.policy.weather !== 'off';
  const enrouteOn = e.policy?.enroute && e.policy.enroute !== 'off';
  const legs = enrouteOn ? trackLegs(e) : '';
  if (!detailed) return <Box sx={{ mt: 0.5 }}>
    <ConditionLine evaluation={e} />
    {legs && e.legs?.length > 1 && <Typography variant="caption" display="block">{legs}</Typography>}
    <WeatherHints observations={weatherOn ? e.observations : []} />
  </Box>;
  return <Box component="details" sx={{ flex: '0 1 auto', minHeight: 0, maxHeight: '40%', overflow: 'auto', background: '#fff', borderBottom: '1px solid #eee' }}>
    <Box component="summary" sx={{ cursor: 'pointer', px: 2, py: 1, position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
      <Typography variant="body2">ATC and weather</Typography>
      <ConditionLine evaluation={e} />
    </Box>
    <Box sx={{ px: 2, pb: 1.5 }}>
      <WeatherHints observations={weatherOn ? e.observations : []} />
      <Typography variant="caption" display="block">Snapshot {e.snapshotTime ? new Date(e.snapshotTime).toUTCString() : 'unavailable'}</Typography>
      {enrouteOn && <Typography variant="body2">Track by leg: {legs || 'none'}</Typography>}
      {enrouteOn && <Typography variant="body2">Longest uncovered gap: {e.unknown ? 'unknown' : `${e.longestGapNm.toFixed(1)} NM`}</Typography>}
      {atcOn && [...e.departures.map(v => ({ ...v, phase: 'Departure' })), ...e.arrivals.map(v => ({ ...v, phase: 'Arrival' }))].map((v, i) =>
        <Typography key={i} variant="body2">{v.phase} {v.icao}: {v.state}{v.callsigns?.length ? ` (${v.callsigns.join(', ')})` : ''}{v.confidence === 'inferred' ? ' — inferred' : ''}{v.confidence === 'booked' ? ' — booked' : ''}{v.at ? ` · ${v.phase === 'Arrival' ? 'ETA' : 'at'} ${formatUtc(v.at, Date.parse(e.evaluatedAt))}` : ''}{v.booking ? ` · booking ${formatUtc(v.booking.start, Date.parse(v.at || e.evaluatedAt))}–${formatUtc(v.booking.end, Date.parse(v.at || e.evaluatedAt))}` : ''}</Typography>)}
      {weatherOn && e.observations.map((v, i) => <Box key={`${v.phase}:${v.icao}:${i}`} sx={{ mt: 1 }}>
        <Typography variant="body2" sx={{ color: skyColor(v) }}>{v.phase === 'arrival' ? 'Arrival' : 'Departure'} {v.icao}: {formatSky(v)}{v.meets === false ? ` · ${v.targetReason}` : ''}</Typography>
        <Typography variant="caption" display="block">{[v.stationId, v.observedAt ? new Date(v.observedAt).toUTCString() : 'No observation', (v.clouds || []).map(cloud => `${cloud.cover}${cloud.baseFtAGL == null ? '' : ` ${cloud.baseFtAGL} ft`}`).join(', ')].filter(Boolean).join(' · ')}</Typography>
        {v.raw && <Typography variant="caption" display="block" sx={{ overflowWrap: 'anywhere' }}>{v.raw}</Typography>}
      </Box>)}
      {checked && <Alert severity={e.eligible ? 'success' : 'warning'} sx={{ mt: 1 }}>{e.eligible ? 'Still meets the selected requirements.' : e.reasons.join('; ')}</Alert>}
      <Button size="small" disabled={busy} onClick={async () => {
        setBusy(true);
        try { const snapshot = await live.refresh(); setChecked(createEvaluator(snapshot, airports, result.environment.policy, Date.now(), { speed: result.plane?.speed }).evaluate(result.icaos, { details: true, speed: result.plane?.speed })); }
        finally { setBusy(false); }
      }}>Recheck selected route</Button>
      <Typography variant="caption" display="block">Search again to discover routes using the latest data. Booked enroute and arrival coverage counts only while the flight is there, at the aircraft cruise speed. A controller who is online now still counts for the route.</Typography>
    </Box>
  </Box>;
}
