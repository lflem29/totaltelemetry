// The catalogue describes current behaviour. It does not drive announcements.
const liveEventCatalogue = [
  ["session-clock", "Session and lap flow", "Session time and local clock", "Live", "Both", "On request", "Press the bound input.", "Remaining session time and the local time."],
  ["race-laps", "Session and lap flow", "Estimated race laps remaining", "Live", "Both", "Normal", "At 25%, 50% and 75%, and when the estimated race distance changes.", "Remaining laps, rounded up."],
  ["pit-exit-greeting", "Session and lap flow", "Pit exit greeting", "Live", "Both", "Normal", "Leave the pits or garage and start driving.", "The Live Engineer says “Radio check. I’ve got you” once per departure, unless a driving report is due."],
  ["startup-time", "Session and lap flow", "Time left at startup", "Live", "Both", "Normal", "At 25% of the first driven lap in a timed session.", "Says the session type and time remaining."],
  ["time-reminders", "Session and lap flow", "Time running out", "Live", "Both", "Normal", "Halfway through timed practice or qualifying, and at ten and five minutes remaining.", "Reads the time remaining when the call plays."],
  ["laps-request", "Session and lap flow", "Estimated laps left", "Live", "Both", "On request", "Bound input with race distance or enough timing data for an estimate.", "Reads the estimated laps remaining, rounded up to whole laps, when available."],
  ["final-lap", "Session and lap flow", "Final lap", "Live", "Both", "Normal", {lmu:"You start the final scheduled lap.",evo:"The game marks the final lap."}, "Says “This is your final lap.”"],
  ["lap-toggle", "Lap pace and records", "Lap reporting toggle", "Live", "Both", "On request", "Press the bound input to turn last-lap calls on or off.", "Says “I will report your lap times” when on and “No more lap times” when off."],
  ["sector-toggle", "Lap pace and records", "Sector reporting mode", "Live", "LMU", "On request", "Press the bound button to cycle through Off, Sector Times, and Delta to PB.", "Delta to PB compares each completed sector with the same sector from your personal-best lap when its splits are available."],
  ["own-pb", "Lap pace and records", "New personal best", "Live", "Both", "Normal", "A valid lap sets or improves an eligible personal best.", "Announces the first PB and gives the time gained on later improvements."],
  ["near-own", "Lap pace and records", "Near personal best", "Live", "Both", "Normal", "Valid lap matches or falls within the configured gap to your PB.", "Match or time off. Shared threshold of 0.5 to 5 seconds."],
  ["friend-pb", "Lap pace and records", "Beat a friend’s PB", "Live", "Both", "Normal", "Valid lap overtakes a friend’s eligible benchmark in the same contest.", "Says whose PB you beat and by how much. When you pass multiple friends, announces your standing or that you beat several records."],
  ["near-friend", "Lap pace and records", "Near a friend’s PB", "Live", "Both", "Normal", "Valid lap matches or falls within the configured gap to a friend’s benchmark.", "Says your friend’s name and how far off their PB you were, or confirms a match."],
  ["friend-beats", "Lap pace and records", "Friend beats my PB", "Live", "Both", "Normal", "A friend in the same session beats your eligible personal best for the layout and class.", "Name and margin. Provisional until synced results verify the lap."],
  ["live-standings", "Lap pace and records", "Live friend benchmarks", "Live", "Both", "Silent / in-app", "LMU reads opponent scoring. EVO receives provisional laps via the Community Server.", "Updates the benchmarks used for live comparisons."],
  ["official-record", "Lap pace and records", "Shared record beaten", "Live", "Both", "Silent / in-app", "Community Server sync finds a faster official record.", "Notification and optional chime. Keep separate from live in-session announcements."],
  ["last-lap", "Lap pace and records", "Last lap time", "Live", "Both", "Normal", "Complete a valid lap while lap reporting is on.", "Reads your completed lap time. Choose whether reporting starts on or off."],
  ["invalid-lap", "Lap pace and records", "Lap invalidated", "Live", "Both", "Normal", "Game marks a lap invalid before the timing line.", "Says “Lap invalidated.”"],
  ["race-gaps", "Position, traffic and flags", "Race gaps on request", "Live", "Both", "On request", "Bound input during a race.", "Reads race gaps ahead and behind, or explains why a gap is unavailable."],
  ["race-range", "Fuel, Virtual Energy and pits", "Fuel or Virtual Energy range", "Live", "Both", "Normal", "At 25%, 50% and 75% of the race.", "Estimated laps of fuel or Virtual Energy remaining."],
  ["last-usage", "Fuel, Virtual Energy and pits", "Last-lap usage", "Live", "Both", "On request", "Press the bound input after completing a clean lap.", "Your fuel or Virtual Energy use on the last measured lap."],
  ["battery-low", "Fuel, Virtual Energy and pits", "Hypercar battery low", "Live", "LMU", "Normal", "Hybrid battery charge falls below the threshold. The default is 25%.", "Reads the battery charge threshold."],
  ["fuel-range", "Fuel, Virtual Energy and pits", "Fuel or VE range on request", "Live", "Both", "On request", "Bound input with fuel or Virtual Energy data.", "Estimated laps remaining."],
  ["fuel-pit", "Fuel, Virtual Energy and pits", "Pit this lap for fuel or VE", "Live", "Both", "Urgent", "Estimated usable range cannot finish the current lap plus one more.", "“Pit this lap. You are almost out of fuel.” Uses VE for the range estimate when available. Avoid warning on a confirmed final lap."],
  ["box-box", "Fuel, Virtual Energy and pits", "Pit approach reminder", "Live", "Both", "Urgent", "Pit approach detected while short on range, or 90% lap fallback.", "“Box, box, box.” At most once per lap."],
  ["usage-leader", "Fuel, Virtual Energy and pits", "Usage compared with class leader", "Live", "LMU", "On request", "Bound input during a race.", "Compares both drivers’ last completed lap usage. Explains if you’re outside a race, leading the class or missing a reading."],
  ["usage-ahead", "Fuel, Virtual Energy and pits", "Gap and usage to car ahead", "Live", "LMU", "On request", "Bound input for the next car ahead in class.", "Reads the gap and last-lap usage for the same rival, or explains what’s unavailable."],
  ["usage-behind", "Fuel, Virtual Energy and pits", "Gap and usage to car behind", "Live", "LMU", "On request", "Bound input for the next car behind in class.", "Reads the gap and last-lap usage for the same rival, or explains what’s unavailable."],
  ["fuel-threshold", "Fuel, Virtual Energy and pits", "Critical fuel or Virtual Energy", "Live", "Both", "Urgent", "Estimated range might not be enough to reach pit entry.", "One low-range warning until range recovers. Skip on the final lap."],
  ["engine-temp-warning", "Damage, tyres and temperatures", "Coolant and oil temperature warning", "Live", "Both", "High", "Coolant or oil reaches its own temperature limit.", "Names the hot fluid and reads its temperature."],
  ["brake-temp-warning", "Damage, tyres and temperatures", "Brake temperature warning", "Live", "Both", "High", "An axle exceeds the limit in two consecutive heavy braking zones.", "Names the hot axle or axles."],
  ["tyre-temperatures", "Damage, tyres and temperatures", "Tyre temperatures on request", "Live", "Both", "On request", "Press the bound input.", "Names the hottest tyre and reads its temperature."],
  ["tyre-temp-warning", "Damage, tyres and temperatures", "Tyre overheating", "Live", "Both", "High", "A tyre reaches the configured temperature.", "Names the hottest tyre and reads its temperature."],
  ["brake-warmup", "Damage, tyres and temperatures", "Brakes up to temperature", "Live", "Both", "Normal", "Both axles stay at or above the configured temperature for the configured duration.", "Says “Brakes up to temperature.” Can repeat after the brakes cool in the pits."],
  ["tyre-warmup", "Damage, tyres and temperatures", "Tyres up to temperature", "Live", "Both", "Normal", "All four tyres exceed the configured temperature.", "Confirms that the tyres are up to temperature."],
  ["tyre-wear", "Damage, tyres and temperatures", "Tyre wear on request", "Live", "LMU", "On request", "Press the bound input.", "Names the most worn tyre and reads its remaining life."],
  ["damage-report", "Damage, tyres and temperatures", "Damage report on request", "Live", "Both", "On request", "Bound input with available damage readings.", {lmu:"Names the damage and its severity, including detached wheels and flat tyres when detected.",evo:"Names the affected body and suspension areas and reads the damage percentages."}],
  ["damage-new", "Damage, tyres and temperatures", "New or worsening damage", "Live", "Both", "Normal", "A damage change settles for about three seconds.", "Reads the full current damage report. Use only supported locations and severity."],
  ["overheat", "Damage, tyres and temperatures", "Engine overheating", "Live", "LMU", "Urgent", "Game’s overheating warning becomes active.", "Short urgent voice. The actual coolant and oil readings are available on request."],
  ["engine-temps", "Damage, tyres and temperatures", "Coolant and oil on request", "Live", "Both", "On request", "Bound input with temperature channels.", "Read available temperatures in the configured units."],
  ["brake-peaks", "Damage, tyres and temperatures", "Last heavy braking temperatures", "Live", "Both", "On request", "Bound input after a completed heavy braking zone or significant heat spike.", "Front and rear axle peaks. Say when no qualifying zone has been captured."],
  ["tyre-flat", "Damage, tyres and temperatures", "Tyre flat or wheel detached", "Live", "LMU", "Urgent", "Damage report detects the supported wheel-level flag.", "Names the affected corner and fault."],
  ["traction", "In-car adjustments and energy systems", "Traction control levels", "Live", "Both", "Normal", "A supported setting changes and settles on track or in the pits.", {lmu:"Reads TC, TC Cut and TC Slip.",evo:"Reads traction control, TC cut and stability control."}],
  ["abs", "In-car adjustments and energy systems", "ABS level", "Live", "Both", "Normal", "Reported ABS setting changes and settles.", "Actual level or relative clicks. Say when it returns to its starting value."],
  ["brake-bias", "In-car adjustments and energy systems", "Brake bias", "Live", "Both", "Normal", {lmu:"Front brake bias changes and settles.",evo:"Front brake bias or electronic brake balance changes and settles."}, "Says front or rear. Click counts use the reported level or a step learned from repeatable bias changes."],
  ["engine-map", "In-car adjustments and energy systems", {lmu:"Motor map",evo:"Engine map and turbo"}, "Live", "Both", "Normal", "A supported setting changes and settles.", {lmu:"Says Race or Safety Car on GT3, LMP2 and LMP3 cars that support both maps.",evo:"Reads changes to the engine map or turbo setting."}],
  ["regen-increase", "In-car adjustments and energy systems", "Increase regen", "Live", "LMU", "On request", "Bind the same button you use to increase regen in the game.", "Says “Regen increased” when you press the button."],
  ["regen-decrease", "In-car adjustments and energy systems", "Decrease regen", "Live", "LMU", "On request", "Bind the same button you use to decrease regen in the game.", "Says “Regen decreased” when you press the button."],
  ["regen-map", "In-car adjustments and energy systems", "Energy deployment and recharge maps", "Live", "EVO", "Normal", "An energy deployment or recharge map changes and settles.", "Reads the selected level."],
  ["chassis-adjustment", "In-car adjustments and energy systems", "Chassis and braking adjustments", "Live", "Both", "Normal", "A supported chassis setting changes and settles.", {lmu:"Reads brake migration and anti-roll bar changes.",evo:"Reads differential and damper changes."}],
  ["electronics-toggle", "In-car adjustments and energy systems", "Electronic modes and toggles", "Live", "EVO", "Normal", "A supported toggle or electronic mode changes.", "Energy heat charging, energy overtake and performance mode."],
  ["new-telemetry", "Telemetry, sharing and app events", "New telemetry available", "Live", "Both", "Normal", "Finished recording becomes available with a complete lap.", "Says “New telemetry available.” Viewer loading follows your General settings."],
  ["telemetry-reminder", "Telemetry, sharing and app events", "Recording setup reminder", "Live", "Both", "Silent / in-app", "The app presents its recording reminder.", "LMU recording must be enabled. EVO may require setting Telemetry Laps in each session."],
  ["monitoring-state", "Telemetry, sharing and app events", "Live monitoring and sim status", "Live", "Both", "Silent / in-app", "Sim opens, begins driving, returns to pits/garage, or closes.", "Shows the current sim state in the app and system tray."],
  ["lap-request", "Telemetry, sharing and app events", "Someone requests a lap", "Live", "App", "Silent / in-app", "Community Server sync finds a new shared telemetry request.", "Shows an in-app notice and plays the notification chime when enabled."],
  ["lap-ready", "Telemetry, sharing and app events", "Requested lap ready or failed", "Live", "App", "Silent / in-app", "Requested lap imports successfully or cannot download.", "Notification, retry for failures and link to Imported Laps when ready."],
  ["update-ready", "Telemetry, sharing and app events", "Update ready to install", "Live", "App", "Silent / in-app", "A focused automatic download completes and verifies the installer.", "Ready notification. Progress while downloading; automatic downloads pause out of focus."],
  ["sync-error", "Telemetry, sharing and app events", "Server sync or upload warning", "Live", "App", "Silent / in-app", "The app encounters an actionable sharing or sync problem.", "Shows an in-app warning."],
];
const engineerEventLimits = {
  engineerBatteryLowPercent:{label:'Battery charge threshold',min:1,max:100,defaultValue:25,step:1,unit:'percent'},
  engineerCoolantLimit:{label:'Coolant',min:110,max:120,defaultValue:115,step:1},
  engineerOilLimit:{label:'Oil',min:110,max:120,defaultValue:115,step:1},
  engineerBrakeWarmLimit:{label:'Brake warm-up temperature',min:100,max:600,defaultValue:300,step:10},
  engineerBrakeWarmSeconds:{label:'Brake warm-up duration',min:1,max:15,defaultValue:3,step:1,unit:'seconds'},
  engineerBrakeLimit:{label:'Brakes',min:300,max:1200,defaultValue:850,step:25},
  engineerTyreWarmLimit:{label:'Warm tyres',min:30,max:100,defaultValue:60,step:1},
  engineerTyreHotLimit:{label:'Hot tyres',min:75,max:150,defaultValue:90,step:1}
};
const liveEventReviewYes = new Set([ 'last-lap', 'sector-splits', 'invalid-lap', 'qualifying-gap', 'stint-best', 'catching-ahead',  'multiclass-traffic', 'yellow-flag', 'full-course-yellow', 'penalty', 'contact-candidate', 'fuel-used', 'fuel-threshold', 'pit-speed', 'pit-service', 'pit-exit', 'pit-rejoin', 'tyre-temps', 'tyre-pressure', 'tyre-wear', 'tyre-warmup', 'brake-warning', 'repair-estimate', 'hybrid-charge', 'adjustment-limit', 'rain', 'track-conditions', 'grip-transition']);
const liveEventReviewNo = new Set(['session-expired', 'formation', 'segment-pace', 'pace-trend', 'pit-window', 'tyre-slip', 'current-settings', 'boost-ready', 'wind', 'reference-coaching', 'lift-coast', 'debrief']);

const liveEventPreferenceKeys = {
  'pit-exit-greeting':'engineerPitExitGreeting',
  'startup-time':'engineerStartupTime','time-reminders':'engineerTimeReminders',
  'final-lap':'engineerFinalLap','own-pb':'liveEngineerOwnBest','near-own':'liveEngineerNearOwn',
  'friend-pb':'liveEngineer','near-friend':'liveEngineerNearFriend','friend-beats':'liveEngineerFriendBeatsLap',
  'damage-new':'engineerDamageAnnouncements',
  'overheat':'engineerOverheatAnnouncements','new-telemetry':'simTelemetryAnnouncement'
};
const liveEventFuel = ['fuel-pit','box-box'];
const liveEventAdjustments = ['traction','abs','brake-bias','engine-map','regen-map','chassis-adjustment','electronics-toggle'];
const liveRegenButtonSpeech = new Map([
  ['regen-increase','Regen increased.'],
  ['regen-decrease','Regen decreased.']
]);
const liveEventRequests = {
  'regen-increase':'regen-increase','regen-decrease':'regen-decrease',
  'laps-left':'laps-request',gaps:'race-gaps',range:'fuel-range',
  'usage-leader':'usage-leader','usage-ahead':'usage-ahead','usage-behind':'usage-behind',
  'session-clock':'session-clock','last-usage':'last-usage','sector-toggle':'sector-toggle','lap-toggle':'lap-toggle',
  'tyre-wear':'tyre-wear','tyre-temperatures':'tyre-temperatures',damage:'damage-report','engine-temperatures':'engine-temps','braking-temperatures':'brake-peaks'
};
const liveEngineerGameLabels = {lmu:'LMU',evo:'AC EVO'};
const liveEngineerGames = Object.keys(liveEngineerGameLabels);
const liveEventSupportsGame = (sim,game) => sim === 'Both' || sim === (game === 'evo' ? 'EVO' : 'LMU');
const controllerActionSims = new Map(liveEventCatalogue.map(([id,,,,sim]) => [id,sim]));
const controllerActionSupportsGame = (action,game) => typeof action === 'string' && Object.hasOwn(liveEventRequests,action) &&
  liveEventSupportsGame(controllerActionSims.get(liveEventRequests[action]),game);
const lapReportingEnabled = (overrides,override) => overrides?.['lap-toggle']?.enabled !== false &&
  (override ?? overrides?.['last-lap']?.enabled === true);
const sectorReportingModes = ['off','times','delta'];
const sectorReportingStartMode = entry => sectorReportingModes.includes(entry?.startMode)
  ? entry.startMode : entry?.startEnabled === true ? 'times' : 'off';
const liveEventNew = ['last-lap','invalid-lap','fuel-threshold','race-laps','race-range',
  'battery-low','engine-temp-warning','brake-temp-warning','brake-warmup','tyre-temp-warning','tyre-warmup','tyre-flat'];
const liveEventRanks = ['Urgent','High','On request','Normal','Silent'];
const liveEventControls = new Set([
  ...Object.keys(liveEventPreferenceKeys),...liveEventFuel,...liveEventAdjustments,...Object.values(liveEventRequests),...liveEventNew
]);
const liveEventMinimal = ['pit-exit-greeting','final-lap','overheat','fuel-pit','box-box','battery-low',...Object.values(liveEventRequests)];
const liveEventIndependentAnnouncements = ['own-pb','near-own','friend-pb','near-friend','friend-beats','new-telemetry'];
const liveEngineerBooleanKeys = [
  ...Object.entries(liveEventPreferenceKeys).filter(([id]) => !liveEventIndependentAnnouncements.includes(id)).map(([,key]) => key),
  'engineerPitFuel','engineerAdjustmentAnnouncements'
];
const liveEventPresets = {
  Minimal:liveEventMinimal,
  'Race Engineer':[...liveEventMinimal,'damage-new'],
  'Lap Practice':[...liveEventMinimal,'startup-time','time-reminders','last-lap','invalid-lap',...liveEventAdjustments],
  'All Available':[...liveEventControls].filter(id => !liveEventIndependentAnnouncements.includes(id))
};
function liveEventPresetSettings(ids) {
  const enabled = new Set(ids);
  return {
    ...Object.fromEntries(Object.entries(liveEventPreferenceKeys).map(([id,key]) => [key,enabled.has(id)])),
    engineerPitFuel:liveEventFuel.some(id => enabled.has(id)),
    engineerAdjustmentAnnouncements:liveEventAdjustments.some(id => enabled.has(id)),
    liveEventOverrides:Object.fromEntries([...liveEventFuel,...liveEventAdjustments,...Object.values(liveEventRequests),...liveEventNew]
      .map(id => [id,{enabled:enabled.has(id)}]))
  };
}
function validLiveEventOverrides(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([id,entry]) => liveEventControls.has(id) && entry && typeof entry === 'object' &&
      Object.keys(entry).every(key => key === 'enabled' && typeof entry.enabled === 'boolean' || key === 'priority' && liveEventRanks.includes(entry.priority) ||
        id === 'sector-toggle' && (key === 'startEnabled' && typeof entry.startEnabled === 'boolean' ||
          key === 'startMode' && sectorReportingModes.includes(entry.startMode))));
}
function validLiveEventPresets(value) {
  return Array.isArray(value) && value.length <= 30 && value.every(entry =>
    typeof entry?.name === 'string' && entry.name.trim() === entry.name && entry.name.length > 0 && entry.name.length <= 40 &&
    liveEngineerBooleanKeys.every(key => typeof entry.options?.[key] === 'boolean' ||
      key === 'engineerPitExitGreeting' && entry.options?.[key] === undefined) &&
    validLiveEventOverrides(entry.options.liveEventOverrides) &&
    (!Object.hasOwn(entry.options,'engineerAdjustmentMode') || ['actual','relative'].includes(entry.options.engineerAdjustmentMode)) &&
    Object.entries(engineerEventLimits).every(([key,{min,max,step}]) =>
      !Object.hasOwn(entry.options,key) || Number.isInteger(entry.options[key]) &&
        entry.options[key] >= min && entry.options[key] <= max && (entry.options[key] - min) % step === 0)) &&
    new Set(value.map(entry => entry.name.toLowerCase())).size === value.length;
}
function liveEngineerEventOptions(value) {
  const options = {};
  for (const key of liveEngineerBooleanKeys) {
    if (typeof value?.[key] === 'boolean') options[key] = value[key];
  }
  if (['actual','relative'].includes(value?.engineerAdjustmentMode)) options.engineerAdjustmentMode = value.engineerAdjustmentMode;
  for (const [key,{min,max,step}] of Object.entries(engineerEventLimits)) {
    const number = value?.[key];
    if (Number.isInteger(number) && number >= min && number <= max && (number - min) % step === 0) options[key] = number;
  }
  if (validLiveEventOverrides(value?.liveEventOverrides)) {
    options.liveEventOverrides = Object.fromEntries(Object.entries(value.liveEventOverrides)
      .filter(([id]) => !liveEventIndependentAnnouncements.includes(id)));
  }
  return options;
}

function liveEngineerProfileWithChanges(profile,changes) {
  const next = {...profile,...liveEngineerEventOptions(changes)};
  if (validLiveEventPresets(changes.liveEventCustomPresets)) {
    next.liveEventCustomPresets = changes.liveEventCustomPresets.map(({name,options}) => ({name,options:liveEngineerEventOptions(options)}));
  }
  const selection = changes.liveEventPresetSelection;
  if (typeof selection === 'string' && (selection === '' ||
      selection.startsWith('built:') && Object.hasOwn(liveEventPresets,selection.slice(6)) ||
      selection.startsWith('saved:') && next.liveEventCustomPresets.some(item => item.name === selection.slice(6)))) {
    next.liveEventPresetSelection = selection;
  }
  if (typeof changes.liveEventPresetEdited === 'boolean') next.liveEventPresetEdited = changes.liveEventPresetEdited;
  return next;
}

const directInputController = device => typeof device === 'string' && /^directinput:[a-f0-9]{32}$/.test(device);
const controllerButtonKey = ({device,button}) => JSON.stringify([device,button]);

function rememberControllerButtonNames(names,bindings) {
  const remembered = {...names};
  for (const binding of bindings) {
    if (typeof binding?.label !== 'string') continue;
    const key = controllerButtonKey(binding);
    const label = binding.label.trim();
    if (label) remembered[key] = label;
    else delete remembered[key];
  }
  return remembered;
}
if (typeof module !== 'undefined') module.exports = {directInputController,controllerButtonKey,rememberControllerButtonNames,controllerActionSupportsGame,liveEngineerGames,lapReportingEnabled,sectorReportingModes,sectorReportingStartMode,engineerEventLimits,liveEventMinimal,liveEventPresets,liveEventPresetSettings,liveEventIndependentAnnouncements,liveEngineerBooleanKeys,liveEngineerProfileWithChanges,validLiveEventOverrides,validLiveEventPresets};
