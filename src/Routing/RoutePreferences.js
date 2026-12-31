import React from 'react';
import { Autocomplete, Box, Chip, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

const buttonSx = { flex: 1, py: 0.4, fontSize: '0.75rem', lineHeight: 1.3, textTransform: 'none' };

export default function RoutePreferences({ value, onChange, layers, showFleet, ownedCount, rentalCount }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const known = new Set((layers || []).map(layer => layer.id));
  const selected = (layers || []).filter(layer => value.layers.includes(layer.id));
  const missing = value.layers.filter(id => !known.has(id));

  return <Box sx={{ my: 2, p: 1.5, border: '1px solid #ddd', borderRadius: 1 }}>
    <Typography variant="subtitle1">Preferences</Typography>
    <Typography variant="caption" display="block" sx={{ mb: 1.25 }}>
      These change the order. Every paying route stays in the list, and a route that matches ranks higher.
    </Typography>
    {showFleet && <>
      <Typography variant="body2" sx={{ mb: 0.5 }}>Aircraft</Typography>
      <ToggleButtonGroup exclusive size="small" fullWidth value={value.fleet} onChange={(_, fleet) => fleet && set({ fleet })} sx={{ mb: 0.5 }}>
        <ToggleButton value="owned" sx={buttonSx}>Owned</ToggleButton>
        <ToggleButton value="rental" sx={buttonSx}>For rent</ToggleButton>
        <ToggleButton value="all" sx={buttonSx}>All loaded</ToggleButton>
      </ToggleButtonGroup>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.25 }}>
        {ownedCount} owned · {rentalCount} for rent. Owned aircraft are the ones with no rental price.
      </Typography>
    </>}
    <Typography variant="body2" sx={{ mb: 0.75 }}>Prefer areas</Typography>
    <Autocomplete
      multiple
      size="small"
      options={layers || []}
      groupBy={layer => layer.group}
      getOptionLabel={layer => layer.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      value={selected}
      onChange={(_, next) => set({ layers: [...next.map(layer => layer.id), ...missing] })}
      limitTags={3}
      renderInput={(params) => <TextField {...params} label="Map layers" placeholder="Choose a layer" />}
      sx={{ mb: 1 }}
    />
    {missing.length > 0 && <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: 1 }}>
      {missing.map(id => <Chip key={id} size="small" label="Saved layer is no longer on the map" onDelete={() => set({ layers: value.layers.filter(item => item !== id) })} />)}
    </Box>}
    <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
      Choose an existing map layer, or a custom layer with a drawn area, a GPS outline, or a list of airports. Routes through those places rank higher. Routes outside stay in the list.
    </Typography>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
      <Typography variant="body2" sx={{ flex: 1 }}>Stay near the aircraft</Typography>
      <TextField
        size="small"
        value={value.nearStartNm ? String(value.nearStartNm) : ''}
        placeholder="Off"
        onChange={event => {
          const digits = event.target.value.replace(/[^0-9]/g, '');
          set({ nearStartNm: digits === '' ? 0 : Number(digits) });
        }}
        sx={{ width: 110 }}
        slotProps={{ input: { endAdornment: <Typography variant="caption">NM</Typography> } }}
      />
    </Box>
    <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
      Blank means the whole world. 20 NM or more ranks routes that stay near the aircraft higher and still lists the ones that wander off.
    </Typography>
    <ToggleButtonGroup size="small" value={[value.homeward && 'homeward', value.fewerLegs && 'fewer'].filter(Boolean)} onChange={(_, next) => set({ homeward: next.includes('homeward'), fewerLegs: next.includes('fewer') })} sx={{ flexWrap: 'wrap' }}>
      <ToggleButton value="homeward" sx={buttonSx}>Finish closer to home</ToggleButton>
      <ToggleButton value="fewer" sx={buttonSx}>Fewer legs</ToggleButton>
    </ToggleButtonGroup>
  </Box>;
}
