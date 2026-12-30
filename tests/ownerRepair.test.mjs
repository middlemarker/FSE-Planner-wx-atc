import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerAircraftNeedingRepair } from '../src/util/ownerRepair.mjs';

test('lists the saved owner aircraft that need repair and skips other owners', () => {
  const repairs = ownerAircraftNeedingRepair([
    { SerialNumber: '1', Registration: 'STR775', MakeModel: 'Beechcraft Starship 2000A', Location: 'ESSA', Home: 'ESSA', Owner: 'glideslope', NeedsRepair: '1' },
    { SerialNumber: '2', Registration: 'N188EJ', MakeModel: 'Beechcraft Starship 2000A', Location: 'KFHU', Home: 'KSDL', Owner: 'ExecJet Aviation (CXDriver227)', NeedsRepair: '1' },
    { SerialNumber: '1', Registration: 'STR775', MakeModel: 'Beechcraft Starship 2000A', Location: 'ESSA', Home: 'ESSA', Owner: 'glideslope', NeedsRepair: '1' },
  ], [
    { SerialNumber: '3', Registration: 'STR776', MakeModel: 'Beechcraft Starship 2000A', Location: 'LOWG', Home: 'ENGM', Owner: 'glideslope', NeedsRepair: '1' },
    { SerialNumber: '4', Registration: 'SE-OK', MakeModel: 'Socata TBM 850', Location: 'ESSA', Home: 'ESSA', Owner: 'glideslope', NeedsRepair: '0' },
  ], 'glideslope', ['glideslope']);
  assert.deepEqual(repairs.map(plane => plane.reg), ['STR775', 'STR776']);
  assert.equal(repairs[0].location, 'ESSA');
});
