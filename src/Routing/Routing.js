import React from 'react';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import MenuItem from '@mui/material/MenuItem';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Autocomplete from '@mui/material/Autocomplete';
import Typography from '@mui/material/Typography';
import Grid from '@mui/material/Grid';
import Tooltip from '@mui/material/Tooltip';
import InputAdornment from '@mui/material/InputAdornment';
import Link from '@mui/material/Link';
import IconButton from '@mui/material/IconButton';
import CloseIcon from '@mui/icons-material/Close';
import LinearProgress from '@mui/material/LinearProgress';
import Checkbox from '@mui/material/Checkbox';
import ListItemText from '@mui/material/ListItemText';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import StarIcon from '@mui/icons-material/Star';


import { getDistance, convertDistance, getBounds } from "geolib";

import RoutingWorker from './routing.worker.js';
import Result from './Result.js';
import Results from './Results.js';
import IcaoSearch from './IcaoSearch.js';
import RoutePreferences from './RoutePreferences.js';
import { normalizePreferences, preferencesActive, fleetAllows, planeKind, describePreference, srcFromAirports } from './preferences.mjs';
import { memberLayerIds, resolveLayerContext } from './layerAreas.mjs';
import { hideAirport, cleanLegsWithFlight, Plane } from "../util/utility.js";
import log from "../util/logger.js";
import Storage from "../Storage.js";

import EnvironmentOptions from './EnvironmentOptions.js';
import { useEnvironment } from '../Environment/EnvironmentProvider.js';
import { activePolicy, normalizePolicy, isFresh, VATSIM_MAX_AGE_MS } from '../Environment/defaults.mjs';
import { createEvaluator } from '../Environment/evaluate.mjs';

import aircrafts from "../data/aircraft.json";

const storage = new Storage();

const styles = {
  content: {
    overflowX: "hidden",
    overflowY: "auto",
    scrollbarWidth: "thin",
    background: "#fff"
  },
  formLabel: {
    marginBottom: 1.5,
    marginTop: 3
  }
};


const Routing = React.memo((props) => {
  const [savedSelections] = React.useState(() => storage.get('routeFinderSelections', {}));
  const savedAircraft = aircrafts[savedSelections.aircraftSpecsModel] ? new Plane(savedSelections.aircraftSpecsModel) : null;
  const [environmentPolicy, setEnvironmentPolicy] = React.useState(() => normalizePolicy(storage.get('environmentPolicyV1', {})));
  const environmentOptions = React.useMemo(() => ({
    weatherSource: environmentPolicy.weatherSource,
    refreshIntervalSec: environmentPolicy.refreshIntervalSec,
  }), [environmentPolicy.weatherSource, environmentPolicy.refreshIntervalSec]);
  const environment = useEnvironment(activePolicy(environmentPolicy) && !props.hidden, environmentOptions);
  const [searchError, setSearchError] = React.useState('');
  const [rejections, setRejections] = React.useState({});
  const searchSequence = React.useRef(0);
  const workersRef = React.useRef([]);
  const searchEvaluator = React.useRef(null);
  const detailCache = React.useRef(new Map());
  const searchPreferencesRef = React.useRef(null);
  const layerContextRef = React.useRef(null);
  React.useEffect(() => { storage.set('environmentPolicyV1', normalizePolicy(environmentPolicy)); }, [environmentPolicy]);
  React.useEffect(() => () => { searchSequence.current++; workersRef.current.forEach(w => w.terminate()); }, []);
  const [results, setResults] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [nbResults, setNbResults] = React.useState(0);
  const [moreSettings, setMoreSettings] = React.useState(false);
  const [maxPax, setMaxPax] = React.useState(savedAircraft ? savedAircraft.maxPax : '');
  const [maxCargo, setMaxCargo] = React.useState(savedAircraft ? savedAircraft.maxCargo : '');
  const [maxKg, setMaxKg] = React.useState(savedAircraft ? savedAircraft.maxKg : '');
  const [speed, setSpeed] = React.useState(savedAircraft ? savedAircraft.speed : 250);
  const [consumption, setConsumption] = React.useState(savedAircraft ? savedAircraft.GPH : 60);
  const [fuelCapacity, setFuelCapacity] = React.useState(savedAircraft ? savedAircraft.fuelCapacity : 500);
  const [fuelType, setFuelType] = React.useState(savedAircraft ? savedAircraft.fuelType : 1);
  const [rentFee, setRentFee] = React.useState(0);
  const [rentType, setRentType] = React.useState('dry');
  const [planeHome, setPlaneHome] = React.useState('');
  const [planeBonus, setPlaneBonus] = React.useState('');
  const [fromIcao, setFromIcao] = React.useState(() => props.options.icaodata[savedSelections.fromIcao] ? savedSelections.fromIcao : null);
  const [toIcao, setToIcao] = React.useState(() => props.options.icaodata[savedSelections.toIcao] ? savedSelections.toIcao : null);
  const [heading, setHeading] = React.useState('');
  const [maxHops, setMaxHops] = React.useState(props.options.settings.routeFinder.maxHops);
  const [maxStops, setMaxStops] = React.useState(props.options.settings.routeFinder.maxStops);
  const [idleTime, setIdleTime] = React.useState(props.options.settings.routeFinder.idleTime);
  const [fees, setFees] = React.useState(props.options.settings.routeFinder.fees.length ? props.options.settings.routeFinder.fees : ['No']);
  const [overheadLength, setOverheadLength] = React.useState(props.options.settings.routeFinder.overheadLength);
  const [approachLength, setApproachLength] = React.useState(props.options.settings.routeFinder.approachLength);
  const [memory, setMemory] = React.useState(props.options.settings.routeFinder.memory);
  const [jobsType, setJobsType] = React.useState(props.options.settings.routeFinder.jobsType);
  const [loop, setLoop] = React.useState(props.options.settings.routeFinder.returnLeg);
  const [avoidReturn, setAvoidReturn] = React.useState(!!props.options.settings.routeFinder.avoidReturnLegs);
  const [type, setType] = React.useState('rent');
  const [minLoad, setMinLoad] = React.useState(props.options.settings.routeFinder.minLoad);
  const [maxBadLegs, setMaxBadLegs] = React.useState(props.options.settings.routeFinder.maxBadLegs);
  const [maxEmptyLeg, setMaxEmptyLeg] = React.useState(props.options.settings.routeFinder.maxEmptyLeg);
  const [minDistLeg, setMinDistLeg] = React.useState(props.options.settings.routeFinder.minDistLeg);
  const [focus, setFocus] = React.useState(null);
  const [progress, setProgress] = React.useState(0);
  const [cancel, setCancel] = React.useState(null);
  const [availableModels, setAvailableModels] = React.useState([]);
  const [aircraftModels, setAircraftModels] = React.useState([]);
  const [aircraftSpecsModel, setAircraftSpecsModel] = React.useState(() => savedAircraft ? savedSelections.aircraftSpecsModel : null);
  const [editSpecs, setEditSpecs] = React.useState(false);
  const [planes, setPlanes] = React.useState({});
  const [preferences, setPreferences] = React.useState(() => normalizePreferences(storage.get('routePreferencesV1', {})));
  const [savedResults, setSavedResults] = React.useState([]);
  const [savedResultsUids, setSavedResultsUids] = React.useState(new Set());

  React.useEffect(() => {
    storage.set('routeFinderSelections', { fromIcao, toIcao, aircraftSpecsModel });
  }, [fromIcao, toIcao, aircraftSpecsModel]);

  React.useEffect(() => {
    const { home, ...stored } = normalizePreferences(preferences);
    storage.set('routePreferencesV1', stored);
  }, [preferences]);

  const icaodataArr = React.useMemo(() => Object.values(props.options.icaodata), [props.options.icaodata]);

  const setRoute = props.setRoute;

  const toggleSaveResult = (result) => {
    if (savedResultsUids.has(result.uid)) {
      setSavedResultsUids(prev => {
        const newSet = new Set(prev);
        newSet.delete(result.uid);
        return newSet;
      });
      setSavedResults(prev => prev.filter(r => r.uid !== result.uid));
    }
    else {
      setSavedResultsUids(prev => new Set([...prev, result.uid]));
      setSavedResults(prev => [...prev, result]);
    }
  };

  const clearSavedResults = () => {
    setSavedResultsUids(new Set());
    setSavedResults([]);
  };
  const enrichRoute = React.useCallback(result => {
    if (!result?.environment || !searchEvaluator.current) return result;
    if (!detailCache.current.has(result.id)) {
      detailCache.current.set(result.id, { ...result, environment: searchEvaluator.current.evaluate(result.icaos, { details: true, speed: result.plane?.speed }) });
      if (detailCache.current.size > 20) detailCache.current.delete(detailCache.current.keys().next().value);
    }
    return detailCache.current.get(result.id);
  }, []);
  const previewRoute = React.useCallback(result => setRoute(enrichRoute(result)), [setRoute, enrichRoute]);
  const showDetail = React.useCallback((result) => {
    const detailedResult = enrichRoute(result);
    setFocus(detailedResult);
    setRoute(detailedResult);
    // Center map on route
    const b = getBounds(result.icaos.map(elm => props.options.icaodata[elm]));
    props.mapRef.current.fitBounds([[b.minLat, b.minLng], [b.maxLat, b.maxLng]]);
  }, [props.options.icaodata, props.mapRef, setRoute, enrichRoute]);

  // Update list of available aircraft models
  React.useEffect(() => {
    const set = new Set();
    const obj = {};
    for (const icao of Object.keys(props.options.planes)) {
      const arr = [];
      for (const p of props.options.planes[icao]) {
        // Discard planes exclusively used for All-In assignments
        if (!p.allin) {
          arr.push(p);
          set.add(p.model);
        }
      }
      if (arr.length) {
        obj[icao] = arr;
      }
    }
    setPlanes(obj);
    setAvailableModels([...set].sort());
    setAircraftModels((oldAircraftModels) => oldAircraftModels.filter(elm => set.has(elm)));
  }, [props.options.planes]);

  const visiblePlanes = React.useMemo(() => {
    const next = {};
    for (const icao of Object.keys(planes)) {
      const list = planes[icao].filter(plane => fleetAllows(plane, preferences.fleet));
      if (list.length) next[icao] = list;
    }
    return next;
  }, [planes, preferences.fleet]);

  const visibleModels = React.useMemo(() => {
    const models = new Set();
    for (const list of Object.values(visiblePlanes)) {
      for (const plane of list) models.add(plane.model);
    }
    return [...models].sort();
  }, [visiblePlanes]);

  const [ownedCount, rentalCount] = React.useMemo(() => {
    let owned = 0;
    let rental = 0;
    for (const list of Object.values(planes)) {
      for (const plane of list) {
        const kind = planeKind(plane);
        if (kind === 'owned') owned += 1;
        else if (kind === 'rental') rental += 1;
      }
    }
    return [owned, rental];
  }, [planes]);

  const tagAirport = React.useCallback(
    (icao, airport) => memberLayerIds(icao, airport, layerContextRef.current),
    []
  );

  React.useEffect(() => {
    setAircraftModels(current => {
      const allowed = new Set(visibleModels);
      const next = current.filter(model => allowed.has(model));
      return next.length === current.length ? current : next;
    });
  }, [visibleModels]);

  const prepResults = (allResults, planesSpecs) => {
    const approachSpeedRatio = 0.4;
    const customPlaneBonus = planeHome ? parseInt(planeBonus, 10) : 0;
    for (var i = 0; i < allResults.length; i++) {
      const plane = planesSpecs[allResults[i].model];
      const totalDistance =
          allResults[i].distance
        + allResults[i].distance * overheadLength / 100
        + approachLength*(allResults[i].icaos.length-1);
      let time =
          allResults[i].distance/plane.speed
        + allResults[i].distance * overheadLength / 100 / plane.speed
        + approachLength*(allResults[i].icaos.length-1)/(plane.speed*approachSpeedRatio);
      // Compute fuel usage
      let fuelUsage = time * plane.GPH;
      let fuelCost = fuelUsage * (plane.fuelType === 1 ? 4.19 : 4.55);
      // Idle time at airport, added later because does not count for fuel usage
      time += (idleTime / 60)*(allResults[i].icaos.length-1);
      const h = Math.floor(time);
      const min = Math.floor((time-h)*60);
      const grossPay = allResults[i].pay;
      let pay = allResults[i].pay;

      // Compute ground fees: 10% for each assignment
      // (could be 0 or 5% if there is no FBO at the originating or destination airport,
      // but there is no way of knowing if that is the case, so 10% is always applied)
      let feeGround = pay*0.1;
      if (fees.includes('Ground')) {
        pay -= feeGround;
      }
      else {
        feeGround = 0;
      }

      // Compute booking fees : X%, where X is the number of PT assignments loaded in the
      // plane (0 if less than 5 assignments)
      let feeBooking = 0;
      // Used to store previous fees, because we apply the highest fee of all hops
      // that the assignment has traveled
      const feeHistory = {};
      for (var j = 0; j < allResults[i].icaos.length-1; j++) {
        if (!allResults[i].cargos[j].TripOnly.length) { continue; }
        // Compute the number of PT assignments in aircraft
        let nbPT = allResults[i].cargos[j].TripOnly.reduce((acc, c) => acc + (c.PT ? 1 : 0), 0);
        // No fee if less than 5 assignments
        if (nbPT <= 5) { nbPT = 0; }
        for (const c of allResults[i].cargos[j].TripOnly) {
          if (c.PT) {
            const key = c.from+'-'+c.to;
            if (!feeHistory[key]) { feeHistory[key] = 0; }
            feeHistory[key] = Math.max(feeHistory[key], nbPT);
            // The assignment has reached is destination, get the highest fee and apply it
            if (c.to === allResults[i].icaos[j+1]) {
              feeBooking += c.pay * feeHistory[key] / 100;
            }
          }
        }
        // Ensure to clean fee history for the current destination
        for (const key of Object.keys(feeHistory)) {
          if (key.endsWith(allResults[i].icaos[j+1])) {
            delete feeHistory[key];
          }
        }
      }
      if (fees.includes('Booking')) {
        pay -= feeBooking;
      }
      else {
        feeBooking = 0;
      }

      // Get plane reg, and compute rental cost and bonus
      let planeReg = null;
      let planeId = null;
      let rentalType = 'dry';
      let rentalCost = 0;
      let bonus = 0;
      let home = null;
      if (type === 'rent') {
        let lowestCost = null;
        const startIcao = allResults[i].icaos[0];
        const endIcao = allResults[i].icaos[allResults[i].icaos.length-1];
        for (const p of visiblePlanes[startIcao] || []) {
          if (p.model !== plane.model) { continue; }
          let cost = null;
          let t = null;
          let b = 0;
          if (p.dry) {
            cost = p.dry * time + fuelCost;
            t = 'dry';
          }
          if (p.wet && (!cost || p.wet * time < cost)) {
            cost = p.wet * time;
            t = 'wet';
          }
          // Wet and dry price set to 0 = owned plane => we use this
          if (!cost) {
            cost = 0;
            t = 'dry';
          }
          else {
            // Compute bonus
            b = Math.round(
              (
                  convertDistance(getDistance(props.options.icaodata[endIcao], props.options.icaodata[p.home]), 'sm')
                -
                  convertDistance(getDistance(props.options.icaodata[startIcao], props.options.icaodata[p.home]), 'sm')
              )
              * p.bonus / 100);
            cost += b;
          }
          if (lowestCost === null || cost < lowestCost || (cost === 0 && lowestCost === 0)) {
            planeReg = p.reg;
            planeId = p.id;
            lowestCost = cost;
            rentalCost = p[t] * time;
            rentalType = t;
            bonus = -b;
            const airport = props.options.icaodata[p.home];
            home = airport ? [airport.lon, airport.lat] : null;
          }
        }
      }
      else {
        rentalType = rentType;
        rentalCost = rentFee * time;
        const airport = planeHome ? props.options.icaodata[planeHome] : null;
        home = airport ? [airport.lon, airport.lat] : null;
        if (customPlaneBonus) {
          // Compute bonus
          const startIcao = allResults[i].icaos[0];
          const endIcao = allResults[i].icaos[allResults[i].icaos.length-1];
          bonus = -Math.round(
            (
                convertDistance(getDistance(props.options.icaodata[endIcao], props.options.icaodata[planeHome]), 'sm')
              -
                convertDistance(getDistance(props.options.icaodata[startIcao], props.options.icaodata[planeHome]), 'sm')
            )
            * customPlaneBonus / 100);
        }
      }
      // Subtract rental cost and bonus to total pay
      if (fees.includes('Rental')) {
        pay -= rentalCost - bonus;
      }
      else {
        rentalCost = 0;
        bonus = 0;
      }
      // Subtract fuel usage to total pay
      if (fees.includes('Fuel') && rentalType !== 'wet') {
        pay -= fuelCost;
      }
      else {
        fuelCost = 0;
      }

      // If rental is wet, no fuel cost
      if (rentalType === 'wet') {
        fuelCost = 0;
      }

      allResults[i].payNM = pay/totalDistance;
      allResults[i].payLeg = pay / (allResults[i].icaos.length - 1);
      allResults[i].payTime = pay/time;
      allResults[i].time = h+'H'+(min > 9 ? min : "0"+min);
      allResults[i].timeNb = time;
      allResults[i].pay = Math.round(pay);
      allResults[i].distance = Math.round(totalDistance);
      allResults[i].id = i;
      allResults[i].fuel = Math.ceil(fuelUsage);
      allResults[i].reg = planeReg;
      allResults[i].planeId = planeId;
      allResults[i].rentalType = rentalType;
      allResults[i].b = Math.round(bonus);
      allResults[i].grossPay = grossPay;
      allResults[i].feeGround = Math.ceil(feeGround);
      allResults[i].feeBooking = Math.ceil(feeBooking);
      allResults[i].rentalCost = Math.ceil(rentalCost);
      allResults[i].fuelCost = Math.ceil(fuelCost);
      allResults[i].plane = plane;
      if (preferencesActive(searchPreferencesRef.current)) {
        const prefs = searchPreferencesRef.current;
        allResults[i].preference = describePreference(
          allResults[i],
          srcFromAirports(allResults[i].icaos, props.options.icaodata, tagAirport),
          { ...prefs, home, maxHops }
        );
      }
    }

    setResults(allResults);
    setLoading(false);
    setCancel(null);
  }

  const startSearch = async () => {
    searchPreferencesRef.current = normalizePreferences({
      ...preferences,
      maxHops: Number(maxHops) || preferences.maxHops,
    });
    const searchId = ++searchSequence.current;
    const policy = normalizePolicy(environmentPolicy);
    setSearchError(''); setRejections({});
    let searchEnvironment = null;

    setProgress(0);
    setLoading(true);
    setNbResults(0);

    if (activePolicy(policy)) {
      searchEnvironment = await environment.refresh();
      if (searchId !== searchSequence.current) return;
      const strictAtc = ['departure', 'arrival', 'enroute'].some(k => policy[k] === 'require');
      if (strictAtc && (!isFresh(searchEnvironment.vatsim?.sourceUpdatedAt, Date.now(), VATSIM_MAX_AGE_MS) || !searchEnvironment.airspace?.features?.length)) {
        setSearchError('Required VATSIM data is missing or stale. Refresh live data before searching.');
        setLoading(false); return;
      }
      if (policy.weather === 'require' && !searchEnvironment.weather?.observations) {
        setSearchError('Required weather data is unavailable. Refresh live data before searching.');
        setLoading(false); return;
      }
    }
    const searchTime = Date.now();
    searchEvaluator.current = activePolicy(policy) ? createEvaluator(searchEnvironment, props.options.icaodata, policy, searchTime) : null;
    detailCache.current.clear();
    const rejected = {};

    // Check ICAO if free mode
    if (type === 'free') {
      if (!props.options.icaodata[fromIcao]) {
        alert('Invalid departing ICAO');
        setLoading(false);
        return false;
      }
      if (toIcao && !props.options.icaodata[toIcao]) {
        alert('Invalid destination ICAO');
        setLoading(false);
        return false;
      }
    }

    let layerContext = { choices: [] };
    try {
      layerContext = await resolveLayerContext({
        selectedIds: searchPreferencesRef.current.layers,
        choices: props.layerChoices,
        options: props.options,
        route: props.route,
        hideAirport,
        cleanLegsWithFlight,
      });
    } catch {
      layerContext = { choices: [] };
    }
    if (searchId !== searchSequence.current) return;
    layerContextRef.current = layerContext;

    // Job src
    const src = {};
    const addIcao = function(icao) {
      if (!src[icao]) {
        const airport = props.options.icaodata[icao];
        src[icao] = {
          c: [airport.lon, airport.lat],
          country: airport.country || '',
          layers: memberLayerIds(icao, airport, layerContext),
          r: []
        }
      }
    }

    // Compute aircraft specifications
    let planeMaxCargo = maxCargo;
    let planeMaxPax = maxPax;
    let planesSpecs = {};
    if (type === "rent") {
      planeMaxCargo = 0;
      planeMaxPax = 0;
      // Go through every available planes, to build an object
      // with the specifications of all plane models available
      for (const model of aircraftModels.length ? aircraftModels : visibleModels) {
        planesSpecs[model] = new Plane(model);
        planeMaxCargo = Math.max(planeMaxCargo, planesSpecs[model].maxCargo);
        planeMaxPax = Math.max(planeMaxPax, planesSpecs[model].maxPax);
      }
    }
    else {
      const listedSpeed = Number(aircrafts[aircraftSpecsModel]?.speed);
      planesSpecs['free'] = new Plane(aircraftSpecsModel, {
        maxPax: maxPax,
        maxCargo: maxCargo,
        maxKg: maxKg,
        ...(listedSpeed > 0 ? {} : { speed }),
        GPH: consumption,
        fuelType: fuelType,
        fuelCapacity: fuelCapacity
      });
    }

    // List of start points
    const icaos = [];
    if (type === "rent") {
      for (const icao of Object.keys(visiblePlanes)) {
        if (hideAirport(icao, props.options.settings.airport, props.options.settings.display.sim)) { continue; }
        for (const p of visiblePlanes[icao]) {
          if (!aircraftModels.length || aircraftModels.includes(p.model)) {
            icaos.push(icao);
            addIcao(icao);
            break;
          }
        }
      }
    }
    else {
      icaos.push(fromIcao);
      addIcao(fromIcao);
      if (toIcao) {
        addIcao(toIcao);
      }
    }
    const total = icaos.length;
    if (!total) { setSearchError('No available starting airports match this search.'); setLoading(false); return; }

    const paxSys = jobsType.includes("pax-sys");
    const paxTrip = jobsType.includes("pax-trip");
    const paxVIP = jobsType.includes("pax-vip");
    const cargoSys = jobsType.includes("cargo-sys");
    const cargoVIP = jobsType.includes("cargo-vip");

    // Compute jobs matching airplane specs
    for (const k of [...new Set([...Object.keys(props.options.jobs), ...Object.keys(props.options.flight)])]) {
      const [fr, to] = k.split('-');
      if (hideAirport(fr, props.options.settings.airport, props.options.settings.display.sim)) { continue; }
      if (hideAirport(to, props.options.settings.airport, props.options.settings.display.sim)) { continue; }
      const d = props.options.jobs[k] ? props.options.jobs[k].distance : props.options.flight[k].distance;
      if (d < minDistLeg) { continue; }
      const obj = {
        cargos: {
          TripOnly: [],
          VIP: []
        },
        distance: d,
        direction: props.options.jobs[k] ? props.options.jobs[k].direction : props.options.flight[k].direction,
      }
      const append = (v, obj) => {
        if (v['Trip-Only']) {
          for (const c of v['Trip-Only']) {
            if (c.pax && (
                  c.pax > planeMaxPax
              ||  (!c.PT && !paxSys)
              ||  (c.PT && !paxTrip)
            )) { continue; }
            if (!c.pax && (c.kg > planeMaxCargo || !cargoSys)) { continue; }
            obj.cargos.TripOnly.push({from: fr, to: to, ...c});
          }
        }
        if (v['VIP']) {
          for (const c of v['VIP']) {
            if (c.pax && (c.pax > planeMaxPax || !paxVIP)) { continue; }
            if (!c.pax && (c.kg > planeMaxCargo || !cargoVIP)) { continue; }
            obj.cargos.VIP.push({from: fr, to: to, ...c});
          }
        }
      }
      if (props.options.jobs[k]) {
        append(props.options.jobs[k], obj);
      }
      if (props.options.flight[k]) {
        append(props.options.flight[k], obj);
      }
      if (obj.cargos.TripOnly || obj.cargos.VIP) {
        // Add jobs departing from ICAO
        addIcao(fr);
        if (!src[fr].j) { src[fr].j = new Map(); }
        src[fr].j.set(to, obj);
        // Set reverse leg
        addIcao(to);
        src[to].r.push(fr);
      }
    }

    let maxWorkers = Math.min(navigator.hardwareConcurrency || 4, total, activePolicy(policy) ? 4 : Infinity);
    if (memory === 'vlow') { maxWorkers = Math.min(maxWorkers, 2); }
    if (memory === 'low') { maxWorkers = Math.min(maxWorkers, 4); }
    let done = 0;
    let allResults = [];
    let resultLimit = 0;
    switch (memory) {
      case 'vlow':
        resultLimit = 500;
        break;
      case 'low':
        resultLimit = 5000;
        break;
      case 'normal':
        resultLimit = 50000;
        break;
      case 'high':
        resultLimit = 500000;
        break;
      default:
        break;
    }
    if (resultLimit) {
      resultLimit = Math.round(resultLimit/Math.min(total, maxWorkers));
    }

    const execute = (worker, icao) => {
      let model = 'free';
      let home = null;
      const homeOf = (plane) => {
        const airport = props.options.icaodata[plane?.home];
        return airport ? [airport.lon, airport.lat] : null;
      };
      // If renting a plane, consider the plane with the largest capacity in Kg available.
      // Home follows the same plane the result will price: the lowest rental rate, and the
      // last zero-rate plane when several owned aircraft share that model.
      if (type === 'rent') {
        for (const p of visiblePlanes[icao] || []) {
          if (!planesSpecs[p.model]) { continue; }
          if (model === 'free' || planesSpecs[p.model].maxCargo > planesSpecs[model].maxCargo) {
            model = p.model;
          }
        }
        let bestRate = null;
        for (const p of visiblePlanes[icao] || []) {
          if (p.model !== model) continue;
          const rate = p.wet && (!p.dry || p.wet < p.dry) ? p.wet : (p.dry || 0);
          if (bestRate === null || rate < bestRate || (rate === 0 && bestRate === 0)) {
            bestRate = rate;
            home = homeOf(p);
          }
        }
      }
      else {
        const airport = planeHome ? props.options.icaodata[planeHome] : null;
        home = airport ? [airport.lon, airport.lat] : null;
      }
      worker.postMessage({
        searchId,
        fromIcao: icao,
        toIcao: type === 'rent' ? (loop ? icao : null) : (toIcao ? toIcao : null),
        heading: heading === '' ? false : parseInt(heading, 10),
        src: src,
        options: {
          maxKg: planesSpecs[model].maxKg,
          maxPax: planesSpecs[model].maxPax,
          maxCargo: planesSpecs[model].maxCargo,
          minPaxLoad: planesSpecs[model].maxPax*minLoad/100,
          minCargoLoad: planesSpecs[model].maxCargo*minLoad/100,
          range: planesSpecs[model].range,
          gph: planesSpecs[model].GPH,
          speed: planesSpecs[model].speed,
          maxStops: maxStops,
          maxEmptyLeg: maxEmptyLeg,
          model: model,
          resultLimit: resultLimit,
          avoidReturn: avoidReturn,
          preferences: { ...searchPreferencesRef.current, home }
        },
        maxHops: maxHops,
        maxBadLegs: parseInt(maxBadLegs, 10)
      });
    };
    const onmessage = ({data}, worker) => {
      if (data.searchId !== searchSequence.current) return;
      if (data.status === 'error') {
        workersRef.current.forEach(w => w.terminate()); workersRef.current = [];
        searchSequence.current++; setLoading(false); setCancel(null);
        setSearchError(data.message || 'Route search failed'); return;
      }

      if (data.status === 'finished') {
        for (const [reason, count] of Object.entries(data.rejected || {})) rejected[reason] = (rejected[reason] || 0) + count;
        allResults = allResults.concat(data.results);
        setNbResults(allResults.length);
        done += 1;
        const icao = icaos.pop();
        if (icao) {
          execute(worker, icao);
        }
        else {
          worker.terminate();
          if (done >= total) {
            workersRef.current = []; setRejections(rejected);
            prepResults(allResults, planesSpecs);
          }
        }
      }
      else if (data.status === 'progress') {
        setProgress(prev => prev + (data.progress/total));
      }
    };
    log.info("Executing Route Finder", {
      type: type,
      loop: loop,
      fromIcao: fromIcao,
      toIcao: toIcao,
      src: src,
      planesSpecs: planesSpecs,
      maxStops: maxStops,
      maxEmptyLeg: maxEmptyLeg,
      minDistLeg: minDistLeg,
      maxHops: maxHops,
      maxBadLegs: maxBadLegs
    });
    const workers = [];
    for (var i = 0; i < maxWorkers; i++) {
      const icao = icaos.pop();
      if (!icao) { break; }
      const worker = new RoutingWorker();
      worker.onmessage = (evt) => onmessage(evt, worker);
      worker.onerror = evt => onmessage({ data: { status: 'error', searchId, message: evt.message } }, worker);
      worker.postMessage({ type: 'init', searchId, searchTime, environment: searchEnvironment, environmentPolicy: policy });
      execute(worker, icao);
      workers.push(worker);
    }
    workersRef.current = workers;
    setCancel(workers);

  };

  const cancelWorkers = () => {
    searchSequence.current++;
    for (const worker of workersRef.current) {
      worker.terminate();
    }
    workersRef.current = [];
    setLoading(false);
    setCancel(null);
  }

  if (props.hidden) { return null; }

  return (
    <Box
      sx={{
        width: 400,
        background: "#eee",
        boxShadow: "0 0 20px rgba(0, 0, 0, 0.3)",
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        height: "100%",
        overflow: "hidden"
      }}
    >
      <Typography
        variant="h4"
        sx={{
          textAlign: "center",
          my: 3,
          mx: 2,
          fontWeight: 300,
          position: "relative"
        }}
      >
        Route finder
        <IconButton
          sx={{
            position: 'absolute',
            right: 0,
            top: 0,
            color: 'grey[500]',
          }}
          onClick={props.close}
          size="large"
        >
          <CloseIcon />
        </IconButton>
      </Typography>
      {searchError && <Alert severity="warning" sx={{ mx: 2, mb: 1 }}>{searchError}</Alert>}
      {results && !loading &&
        <React.Fragment>
          <Results
            showDetail={showDetail}
            setRoute={previewRoute}
            goTo={props.actions.current.goTo}
            actions={props.actions}
            options={props.options}
            icaodataArr={icaodataArr}
            close={() => {
              setResults(null);
              props.setRoute(null);
              setMoreSettings(false);
            }}
            rejections={rejections}
            results={results}
            savedResultsUids={savedResultsUids}
            clearSavedResults={clearSavedResults}
            type={type}
            display={focus ? false : true}
          />

          {focus &&
            <Result
              focus={focus}
              setFocus={setFocus}
              idleTime={idleTime}
              overheadLength={overheadLength}
              approachLength={approachLength}
              options={props.options}
              actions={props.actions}
              isSaved={savedResultsUids.has(focus.uid)}
              onToggleSave={toggleSaveResult}
            />
          }
        </React.Fragment>
      }
      {!results && !loading &&
        <Box sx={{ ...styles.content, ...{ p: 2 }}}>

          <ToggleButtonGroup
            value={type}
            exclusive
            onChange={(evt, newType) => {
              if (newType !== null) {
                setType(newType);
              }
            }}
            sx={{
              marginBottom: 1,
              marginTop: 2,
              width: '100%'
            }}
          >
            <ToggleButton value="rent" style={{flexGrow:1}}>Available planes</ToggleButton>
            <ToggleButton value="free" style={{flexGrow:1}}>Free search</ToggleButton>
          </ToggleButtonGroup>

          { type === "rent" ?
            <React.Fragment>
              <Box
                sx={{
                  background: "rgba(0, 0, 0, 0.04)",
                  borderRadius: 1,
                  border: "1px solid rgba(0, 0, 0, 0.12)",
                  p: 1
                }}
              >
                <Typography variant="body">
                  {preferences.fleet === 'rental'
                    ? 'Search for the best paying routes using rental aircraft.'
                    : preferences.fleet === 'all'
                      ? 'Search for the best paying routes using every loaded aircraft.'
                      : 'Search for the best paying routes using your own aircraft.'}
                </Typography>
              </Box>
              {!availableModels.length ?
                <Alert severity="error" sx={styles.formLabel}>You first need to load planes.</Alert>
              : !visibleModels.length ?
                <Alert severity="warning" sx={styles.formLabel}>No aircraft in that group are loaded.</Alert>
              :
                <Autocomplete
                  multiple
                  options={visibleModels}
                  onChange={(evt, value) => setAircraftModels(value)}
                  limitTags={2}
                  value={aircraftModels}
                  renderInput={(params) =>
                    <TextField
                      {...params}
                      label='Aircraft model(s)'
                      variant='outlined'
                      helperText='Leave empty for every model in this aircraft group'
                      sx={styles.formLabel}
                    />
                  }
                />
              }
              <FormControlLabel
                control={<Switch checked={loop} onChange={(evt) => setLoop(evt.target.checked)} />}
                label="Return plane to starting airport"
                sx={styles.formLabel}
              />
            </React.Fragment>
          :
            <React.Fragment>
              <Box
                sx={{
                  background: "rgba(0, 0, 0, 0.04)",
                  borderRadius: 1,
                  border: "1px solid rgba(0, 0, 0, 0.12)",
                  p: 1
                }}
              >
                <Typography variant="body">Search for the best paying routes given a starting location and an aircraft model.</Typography>
              </Box>
              <Typography variant="body1" sx={styles.formLabel}>Restrict search to specific route:</Typography>
              <Grid container spacing={1}>
                <Grid size={6}>
                  <IcaoSearch
                    options={icaodataArr}
                    label="From"
                    required
                    onChange={(evt, value) => {
                      if (value) {
                        setFromIcao(value.icao);
                      }
                      else {
                        setFromIcao(null);
                      }
                    }}
                    value={fromIcao ? props.options.icaodata[fromIcao] : null}
                  />
                </Grid>
                <Grid size={6}>
                  <IcaoSearch
                    options={icaodataArr}
                    label="To"
                    onChange={(evt, value) => {
                      if (value) {
                        setToIcao(value.icao);
                      }
                      else {
                        setToIcao(null);
                      }
                    }}
                    value={toIcao ? props.options.icaodata[toIcao] : null}
                    disabled={heading !== ""}
                  />
                  <TextField
                    label="Heading"
                    variant="outlined"
                    placeholder="180"
                    value={heading}
                    onChange={(evt) => setHeading(evt.target.value.replace(/[^0-9]/g, ''))}
                    slotProps={{
                      input: {endAdornment: <InputAdornment position="end">°</InputAdornment>},
                    }}
                    sx={{mt: 1}}
                    disabled={toIcao !== null}
                  />
                </Grid>
              </Grid>

              { toIcao &&
                <Alert severity="info" sx={styles.formLabel}>
                  Recommended algorithm parameters when setting a destination:
                  <ul>
                    <li><i>Max number of legs</i>: 10</li>
                    <li><i>Min plane load</i>: 20%</li>
                    <li><i>Max number of "bad" legs</i>: 2</li>
                    <li><i>Max length of empty legs</i>: 50NM</li>
                  </ul>
                </Alert>
              }

              <Typography variant="body1" sx={styles.formLabel}>Aircraft specifications:</Typography>
              <Autocomplete
                options={Object.keys(aircrafts)}
                onChange={(evt, model) => {
                  if (!model || !aircrafts[model]) { return; }
                  const p = new Plane(model);
                  setMaxKg(p.maxKg);
                  setMaxCargo(p.maxCargo);
                  setMaxPax(p.maxPax);
                  setFuelCapacity(p.fuelCapacity);
                  setSpeed(p.speed);
                  setConsumption(p.GPH);
                  setFuelType(p.fuelType);
                  setAircraftSpecsModel(model);
                }}
                value={aircraftSpecsModel}
                renderInput={(params) =>
                  <TextField
                    {...params}
                    label='Aircraft model'
                    variant='outlined'
                    required
                  />
                }
              />

              {editSpecs ?
                <React.Fragment>
                  <Grid container spacing={1} style={{marginTop:12}}>
                    <Grid size={6}>
                      <TextField
                        label="Max passengers"
                        placeholder="10"
                        variant="outlined"
                        required
                        value={maxPax}
                        onChange={(evt) => setMaxPax(evt.target.value.replace(/[^0-9]/g, ''))}
                      />
                    </Grid>
                    <Grid size={6}>
                      <TextField
                        label="Max cargo"
                        placeholder="500"
                        variant="outlined"
                        required
                        value={maxCargo}
                        onChange={(evt) => setMaxCargo(evt.target.value.replace(/[^0-9]/g, ''))}
                        slotProps={{
                          input: {endAdornment: <InputAdornment position="end">Kg</InputAdornment>},
                        }}
                      />
                    </Grid>
                  </Grid>
                  <Grid container spacing={1} style={{marginTop:12}}>
                    <Grid size={6}>
                      <Tooltip title="Maximum weight of fuel AND cargo (passengers + packages) the plane can handle.">
                        <TextField
                          label="Max weight (fuel + load)"
                          variant="outlined"
                          placeholder="2000"
                          required
                          slotProps={{
                            input: {endAdornment: <InputAdornment position="end">Kg</InputAdornment>},
                          }}
                          value={maxKg}
                          onChange={(evt) => setMaxKg(evt.target.value.replace(/[^0-9]/g, ''))}
                        />
                      </Tooltip>
                    </Grid>
                    <Grid size={6}>
                      <TextField
                        label="Cruise speed"
                        placeholder="250"
                        variant="outlined"
                        value={Number(aircrafts[aircraftSpecsModel]?.speed) > 0 ? aircrafts[aircraftSpecsModel].speed : speed}
                        onChange={(evt) => setSpeed(evt.target.value.replace(/[^0-9]/g, ''))}
                        required
                        disabled={Number(aircrafts[aircraftSpecsModel]?.speed) > 0}
                        helperText={Number(aircrafts[aircraftSpecsModel]?.speed) > 0 ? 'From the aircraft database' : 'Used when this model has no database cruise speed'}
                        slotProps={{
                          input: {endAdornment: <InputAdornment position="end">Kts</InputAdornment>},
                        }}
                      />
                    </Grid>

                  </Grid>
                  <Grid container spacing={1} style={{marginTop:12}}>
                    <Grid size={6}>
                      <TextField
                        label="Fuel capacity"
                        placeholder="500"
                        variant="outlined"
                        value={fuelCapacity}
                        onChange={(evt) => setFuelCapacity(evt.target.value.replace(/[^0-9]/g, ''))}
                        required
                        slotProps={{
                          input: {endAdornment: <InputAdornment position="end">Gallons</InputAdornment>},
                        }}
                      />
                    </Grid>
                    <Grid size={6}>
                      <Tooltip title="Used to compute an estimated fuel consumption cost.">
                        <TextField
                          label="Fuel consumption"
                          placeholder="60"
                          variant="outlined"
                          value={consumption}
                          onChange={(evt) => setConsumption(evt.target.value.replace(/[^0-9]/g, ''))}
                          required
                          slotProps={{
                            input: {endAdornment: <InputAdornment position="end">Gallons/Hour</InputAdornment>},
                          }}
                        />
                      </Tooltip>
                    </Grid>
                  </Grid>
                  <Grid container spacing={1} style={{marginTop:12}}>
                    <Grid size={4}>
                      <TextField
                        label="Fuel type"
                        variant="outlined"
                        value={fuelType}
                        onChange={(evt) => setFuelType(parseInt(evt.target.value))}
                        select
                        fullWidth
                        required
                      >
                        <MenuItem value="0">100LL</MenuItem>
                        <MenuItem value="1">Jet-A</MenuItem>
                      </TextField>
                    </Grid>
                    <Grid size={5}>
                      <Tooltip title="Leave it to 0 if using your own plane.">
                        <TextField
                          label="Rental price"
                          placeholder="0"
                          variant="outlined"
                          value={rentFee}
                          onChange={(evt) => setRentFee(evt.target.value.replace(/[^0-9]/g, ''))}
                          required
                          slotProps={{
                            input: {endAdornment: <InputAdornment position="end">$/hour</InputAdornment>},
                          }}
                        />
                      </Tooltip>
                    </Grid>
                    <Grid size={3}>
                      <TextField
                        label="Rent type"
                        variant="outlined"
                        value={rentType}
                        onChange={(evt) => setRentType(evt.target.value)}
                        select
                        fullWidth
                        required
                      >
                        <MenuItem value="dry">Dry</MenuItem>
                        <MenuItem value="wet">Wet</MenuItem>
                      </TextField>
                    </Grid>
                  </Grid>
                  <Grid container spacing={1} style={{marginTop:12}}>
                    <Grid size={6}>
                      <TextField
                        label="Bonus"
                        placeholder="0"
                        variant="outlined"
                        value={planeBonus}
                        onChange={(evt) => setPlaneBonus(evt.target.value.replace(/[^0-9]/g, ''))}
                        slotProps={{
                          input: {endAdornment: <InputAdornment position="end">$</InputAdornment>},
                        }}
                      />
                    </Grid>
                    <Grid size={6}>
                      <IcaoSearch
                        options={icaodataArr}
                        label="Aircraft home"
                        onChange={(evt, value) => {
                          if (value) {
                            setPlaneHome(value.icao);
                          }
                          else {
                            setPlaneHome(null);
                          }
                        }}
                        value={planeHome ? props.options.icaodata[planeHome] : null}
                      />
                    </Grid>
                  </Grid>
                </React.Fragment>
              :
                <Link href="#" onClick={(e) => { e.preventDefault(); setEditSpecs(true)}}>Edit aircraft specifications</Link>
              }
            </React.Fragment>
          }

          <RoutePreferences
            value={preferences}
            onChange={setPreferences}
            layers={props.layerChoices || []}
            showFleet={type === 'rent'}
            ownedCount={ownedCount}
            rentalCount={rentalCount}
          />

          <EnvironmentOptions value={environmentPolicy} onChange={setEnvironmentPolicy} environment={environment} />

          <Tooltip title="Skip a leg that flies straight back to the airport just left. A longer route home, such as A → B → C → A, is still allowed.">
            <FormControlLabel
              control={<Switch checked={avoidReturn} onChange={evt => setAvoidReturn(evt.target.checked)} />}
              label="Avoid out-and-back legs (A → B → A)"
              sx={styles.formLabel}
            />
          </Tooltip>

          {!moreSettings &&
            <Typography
              variant="body1"
              sx={{
                textAlign: "center",
                marginTop: 2
              }}
            >
              <Box
                component="span"
                sx={{
                  color: "#666",
                  cursor: "pointer",
                  "&:hover": {
                    color: "#000"
                  }
                }}
                onClick={() => setMoreSettings(true)}
              >
                More options...
              </Box>
            </Typography>
          }

          {moreSettings &&
            <Paper
              sx={{
                p:1,
                position: 'relative',
                mt: 2
              }}
              variant="outlined"
            >
              <IconButton
                sx={{
                  position: 'absolute',
                  right: 3,
                  top: 3,
                  color: 'grey[500]',
                }}
                onClick={() => setMoreSettings(false)}
              >
                <CloseIcon />
              </IconButton>

              <Typography variant="body1" sx={{...styles.formLabel, mt: 1}}>Advanced algorithm parameters:</Typography>
              <Grid container spacing={1}>
                <Grid size={6}>
                  <Tooltip title="Maximum number of legs in a route.">
                    <TextField
                      label="Max number of legs"
                      placeholder="5"
                      variant="outlined"
                      value={maxHops}
                      onChange={(evt) => setMaxHops(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                    />
                  </Tooltip>
                </Grid>
                <Grid size={6}>
                  <Tooltip title="Number of possible stops along a leg to drop passengers/cargo, in order to better fill the plane part of the leg.">
                    <TextField
                      label="Max intermediate stops"
                      variant="outlined"
                      placeholder="1"
                      value={maxStops}
                      onChange={(evt) => setMaxStops(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                    />
                  </Tooltip>
                </Grid>
              </Grid>
              <Grid container spacing={1} style={{marginTop:12}}>
                <Grid size={6}>
                  <Tooltip title="Try to always keep the plane at least this full.">
                    <TextField
                      label="Min plane load"
                      placeholder="80"
                      variant="outlined"
                      value={minLoad}
                      onChange={(evt) => setMinLoad(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                      slotProps={{
                        input: {endAdornment: <InputAdornment position="end">%</InputAdornment>},
                      }}
                    />
                  </Tooltip>
                </Grid>
                <Grid size={6}>
                  <Tooltip title="Number of possible legs bellow the minimum plane load or in the wrong direction (if destination is set).">
                    <TextField
                      label='Max number of "bad" legs'
                      variant="outlined"
                      placeholder="2"
                      value={maxBadLegs}
                      onChange={(evt) => setMaxBadLegs(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                    />
                  </Tooltip>
                </Grid>
              </Grid>
              <Grid container spacing={1} style={{marginTop:12}}>
                <Grid size={6}>
                  <Tooltip title="Maximum distance of entirely empty legs (no cargo/pax at all). Do not set this too high in dense airports areas, it quickly becomes very computer intensive.">
                    <TextField
                      label="Max length of empty legs"
                      variant="outlined"
                      placeholder="2"
                      value={maxEmptyLeg}
                      onChange={(evt) => setMaxEmptyLeg(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                      slotProps={{
                        input: {endAdornment: <InputAdornment position="end">NM</InputAdornment>},
                      }}
                    />
                  </Tooltip>
                </Grid>
                <Grid size={6}>
                  <Tooltip title="Minimum distance of legs with cargo/pax.">
                    <TextField
                      label="Min distance of legs"
                      variant="outlined"
                      placeholder="2"
                      value={minDistLeg}
                      onChange={(evt) => setMinDistLeg(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                      slotProps={{
                        input: {endAdornment: <InputAdornment position="end">NM</InputAdornment>},
                      }}
                    />
                  </Tooltip>
                </Grid>
              </Grid>
              <Grid container spacing={1} style={{marginTop:12}}>
                <Grid size={6}>
                  <Tooltip title="Adjust this setting if Route Finder is crashing">
                    <TextField
                      label="Memory usage"
                      variant="outlined"
                      value={memory}
                      onChange={(evt) => setMemory(evt.target.value)}
                      select
                      fullWidth
                    >
                      <MenuItem value="vlow">Very low</MenuItem>
                      <MenuItem value="low">Low</MenuItem>
                      <MenuItem value="normal">Normal</MenuItem>
                      <MenuItem value="high">High</MenuItem>
                      <MenuItem value="unlimited">No limit</MenuItem>
                    </TextField>
                  </Tooltip>
                </Grid>
              </Grid>

              <Typography variant="body1" sx={styles.formLabel}>Route parameters:</Typography>
              <Grid container spacing={1}>
                <Grid size={6}>
                  <Tooltip title="Time spent on ground at each stop (flight checks, taxi, etc.)">
                    <TextField
                      label="Idle and taxi time"
                      placeholder="2"
                      variant="outlined"
                      value={idleTime}
                      onChange={(evt) => setIdleTime(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                      slotProps={{
                        input: {endAdornment: <InputAdornment position="end">min</InputAdornment>},
                      }}
                    />
                  </Tooltip>
                </Grid>
                <Grid size={6}>
                  <Tooltip title="Added to the leg straight distance, to account for not straight routes.">
                    <TextField
                      label="Distance overhead"
                      placeholder="0"
                      variant="outlined"
                      value={overheadLength}
                      onChange={(evt) => setOverheadLength(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                      slotProps={{
                        input: {endAdornment: <InputAdornment position="end">%</InputAdornment>},
                      }}
                    />
                  </Tooltip>
                </Grid>
              </Grid>
              <Grid container spacing={1} style={{marginTop:12}}>
                <Grid size={6}>
                  <Tooltip title="Added to the leg straight distance, to account for approach circuits.">
                    <TextField
                      label="Approach distance"
                      placeholder="10"
                      variant="outlined"
                      value={approachLength}
                      onChange={(evt) => setApproachLength(evt.target.value.replace(/[^0-9]/g, ''))}
                      required
                      slotProps={{
                        input: {endAdornment: <InputAdornment position="end">NM</InputAdornment>},
                      }}
                    />
                  </Tooltip>
                </Grid>
                <Grid size={6}>
                  <TextField
                    label="Net earnings"
                    variant="outlined"
                    placeholder="No"
                    value={fees}
                    onChange={(evt) => {
                      const arr = evt.target.value;
                      if (arr.length === 0) {
                        arr.push('No');
                      }
                      else {
                        const i = arr.indexOf('No');
                        if (i > -1 && arr.length > 1) {
                          arr.splice(i, 1);
                        }
                      }
                      setFees(arr);
                    }}
                    select
                    fullWidth
                    slotProps={{
                      select: {
                        multiple: true,
                        renderValue: (selected) => selected.join(', ')
                      }
                    }}
                  >
                    <MenuItem value="No" style={{display:'none'}}>
                      <Checkbox checked={fees.indexOf("No") > -1} />
                      <ListItemText primary="No" />
                    </MenuItem>
                    <MenuItem value="Ground">
                      <Checkbox checked={fees.indexOf("Ground") > -1} />
                      <ListItemText primary="Ground crew fees" />
                    </MenuItem>
                    <MenuItem value="Booking">
                      <Checkbox checked={fees.indexOf("Booking") > -1} />
                      <ListItemText primary="Booking fees" />
                    </MenuItem>
                    <MenuItem value="Rental">
                      <Checkbox checked={fees.indexOf("Rental") > -1} />
                      <ListItemText primary="Rental cost & bonus" />
                    </MenuItem>
                    <MenuItem value="Fuel">
                      <Checkbox checked={fees.indexOf("Fuel") > -1} />
                      <ListItemText primary="Fuel cost" />
                    </MenuItem>
                  </TextField>
                </Grid>
              </Grid>

              <TextField
                label="Jobs type"
                variant="outlined"
                value={jobsType}
                onChange={(evt) => setJobsType(evt.target.value)}
                select
                fullWidth
                slotProps={{
                  select: {
                    multiple: true,
                    renderValue: (selected) => {
                      if (selected.length === 5) { return 'All' }
                      const arr = [];
                      if (selected.includes("pax-sys")) {
                        if (selected.includes("cargo-sys")) {
                          arr.push('Black');
                        }
                        else {
                          arr.push('Black pax');
                        }
                      }
                      else if (selected.includes("cargo-sys")) {
                        arr.push('Black cargo');
                      }
                      if (selected.includes("pax-trip")) {
                        arr.push('Green');
                      }
                      if (selected.includes("pax-vip")) {
                        if (selected.includes("cargo-vip")) {
                          arr.push('VIP');
                        }
                        else {
                          arr.push('VIP pax');
                        }
                      }
                      else if (selected.includes("cargo-vip")) {
                        arr.push('VIP cargo');
                      }
                      return arr.join(', ');
                    }
                  }
                }}
                sx={styles.formLabel}
              >
                <MenuItem value="pax-sys">
                  <Checkbox checked={jobsType.indexOf("pax-sys") > -1} />
                  <ListItemText primary="Black jobs - Passengers" />
                </MenuItem>
                <MenuItem value="cargo-sys">
                  <Checkbox checked={jobsType.indexOf("cargo-sys") > -1} />
                  <ListItemText primary="Black jobs - Cargo" />
                </MenuItem>
                <MenuItem value="pax-trip">
                  <Checkbox checked={jobsType.indexOf("pax-trip") > -1} />
                  <ListItemText primary="Green jobs" />
                </MenuItem>
                <MenuItem value="pax-vip">
                  <Checkbox checked={jobsType.indexOf("pax-vip") > -1} />
                  <ListItemText primary="VIP jobs - Passengers" />
                </MenuItem>
                <MenuItem value="cargo-vip">
                  <Checkbox checked={jobsType.indexOf("cargo-vip") > -1} />
                  <ListItemText primary="VIP jobs - Cargo" />
                </MenuItem>
              </TextField>

            </Paper>
          }

          <Box
            sx={{
              marginTop: 4,
              marginBottom: 2,
              textAlign: "center"
            }}
          >
            <Button
              variant="contained"
              color="primary"
              size="large"
              onClick={startSearch}
              disabled={
                !maxHops || maxStops === '' || minLoad === '' || maxBadLegs === '' || idleTime === ''
                         || overheadLength === '' || approachLength === '' || maxEmptyLeg === '' || minDistLeg === ''
                         || (type === "free" && (!fromIcao || !maxPax || !maxCargo || !maxKg || !speed || !consumption || !fuelCapacity || !aircraftSpecsModel))
                         || (type === "rent" && (!visibleModels.length))
              }
            >
              Find best routes
            </Button>
            <Button
              size="large"
              disabled={savedResults.length === 0}
              sx={{ m: 1 }}
              startIcon={<StarIcon sx={{ color: savedResults.length === 0 ? 'inherit' : 'gold' }} />}
              onClick={() => setResults(savedResults)}
            >
              View saved routes
            </Button>
          </Box>
        </Box>
      }
      {loading &&
        <Box
          sx={{
            m:2,
            textAlign: "center"
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <Box sx={{ width: '100%', mr: 1 }}>
              <LinearProgress variant="determinate" value={progress} sx={{ my: 2 }} />
            </Box>
            <Box sx={{ minWidth: 35 }}>
              <Typography variant="body2" color="text.secondary">{`${Math.floor(progress)}%`}</Typography>
            </Box>
          </Box>
          {cancel !== null &&
            <div>
              <Typography variant="body2">Searching routes...</Typography>
              <Typography variant="body2" gutterBottom>({nbResults} routes found)</Typography>
              <Button color="secondary" onClick={cancelWorkers}>
                Cancel
              </Button>
            </div>
          }
        </Box>
      }
    </Box>
  );

});

export default Routing;
