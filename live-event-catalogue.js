// The catalogue describes current behaviour. It does not drive announcements.
const liveEventCatalogue = [
  ["pit-exit-greeting", "Session and lap flow", "Pit exit greeting", "Live", "Both", "Normal", "Leave the pits or garage and start driving.", "The Live Engineer says “I’ve got you” once per departure."],
  ["startup-time", "Session and lap flow", "Time left at startup", "Live", "Both", "Normal", "Ignition on for two seconds, or first pit exit when ignition detection is unavailable.", "Says the session type and time remaining."],
  ["time-reminders", "Session and lap flow", "Time running out", "Live", "Both", "Normal", "Cross five minutes or one minute remaining in practice or qualifying.", "Says the time remaining at five minutes and one minute."],
  ["time-request", "Session and lap flow", "Time remaining on request", "Live", "Both", "On request", "Bound single press or double tap.", "Hours and minutes. Say when less than one minute remains or session time is unavailable."],
  ["laps-request", "Session and lap flow", "Estimated laps left", "Live", "Both", "On request", "Bound input with race distance or enough timing data for an estimate.", "Reads the estimated laps remaining, rounded to one decimal place, when available."],
  ["final-lap", "Session and lap flow", "Final lap", "Live", "Both", "High", "LMU lap count reaches final scheduled lap, or EVO supplies its final-lap flag.", "Says “Final lap.”"],
  ["start", "Session and lap flow", "Race goes green", "Live", "LMU", "High", "Transition from start or formation phase to green.", "Says “Green, green, green.”"],
  ["finish", "Session and lap flow", "Finish and provisional result", "Live", "Both", "Normal", "Player takes the chequered flag or moves to finished state.", "Says “Race finished,” followed by your class position if available, or your overall position if available."],
  ["own-pb", "Lap pace and records", "New personal best", "Live", "Both", "Normal", "Valid completed lap beats an eligible personal best.", "Says how much faster you were than your previous eligible PB."],
  ["near-own", "Lap pace and records", "Near personal best", "Live", "Both", "Normal", "Valid lap matches or falls within the configured gap to your PB.", "Match or time off. Shared threshold of 0.5 to 5 seconds."],
  ["friend-pb", "Lap pace and records", "Beat a friend’s PB", "Live", "Both", "Normal", "Valid lap overtakes a friend’s eligible benchmark in the same contest.", "Says whose PB you beat and by how much. When you pass multiple friends, announces your standing or that you beat several records."],
  ["near-friend", "Lap pace and records", "Near a friend’s PB", "Live", "Both", "Normal", "Valid lap matches or falls within the configured gap to a friend’s benchmark.", "Says your friend’s name and how far off their PB you were, or confirms a match."],
  ["friend-beats", "Lap pace and records", "Friend beats my PB", "Live", "Both", "Normal", "A friend in the same session beats your eligible personal best for the layout and class.", "Name and margin. Provisional until synced results verify the lap."],
  ["trophy-change", "Lap pace and records", "My trophy changes", "Live", "Both", "Normal", "Official Community Server results change one of your medals.", "Medal earned, changed or lost. Combine multiple changes from the same sync."],
  ["live-standings", "Lap pace and records", "Live friend benchmarks", "Live", "Both", "Silent / in-app", "LMU reads opponent scoring. EVO receives provisional laps via the Community Server.", "Updates the benchmarks used for live comparisons."],
  ["official-record", "Lap pace and records", "Shared record beaten", "Live", "Both", "Silent / in-app", "Community Server sync finds a faster official record.", "Notification and optional chime. Keep separate from live in-session announcements."],
  ["last-lap", "Lap pace and records", "Last lap time", "Live", "Both", "Normal", "Complete a valid lap.", "Reads your completed lap time."],
  ["invalid-lap", "Lap pace and records", "Lap invalidated", "Live", "Both", "Normal", "Game marks a lap invalid before the timing line.", "Says “Lap invalidated.”"],
  ["race-position", "Position, traffic and flags", "Race position on request", "Live", "Both", "On request", "Bound input.", "Class position where available and overall position."],
  ["race-gaps", "Position, traffic and flags", "Race gaps on request", "Live", "Both", "On request", "Bound input with available timing ahead or behind.", "Read gaps ahead and behind. Separate from class-specific comparison buttons."],
  ["blue-flag", "Position, traffic and flags", "Blue flag", "Live", "Both", "High", "Game displays a blue flag while driving.", "Says “Blue flag” when the flag appears."],
  ["closing-car", "Position, traffic and flags", "Closing car countdown", "Live", "LMU", "High", "A car behind reaches the selected time to catch, from 0.5 to 5 seconds. Default is 2 seconds.", "Rising tones at half-second thresholds."],
  ["pressure-behind", "Position, traffic and flags", "Pressure from behind", "Live", "LMU", "Normal", "During a race, the car behind in your class closes to within one second.", "Says “Car behind in class, within one second.”"],
  ["fuel-range", "Fuel, Virtual Energy and pits", "Fuel or VE range on request", "Live", "Both", "On request", "Bound input with fuel or Virtual Energy data.", "Estimated laps remaining, otherwise litres or energy percentage remaining."],
  ["saving-target", "Fuel, Virtual Energy and pits", "Energy saving target on request", "Live", "Both", "On request", "Bound input in a race with fuel/VE range and remaining distance available.", "Percent to save per lap to finish, or confirmation that range is sufficient."],
  ["fuel-pit", "Fuel, Virtual Energy and pits", "Pit this lap for fuel or VE", "Live", "Both", "High", "Estimated usable range cannot finish the current lap plus one more.", "“Box this lap.” Use VE when available. Avoid warning on a confirmed final lap."],
  ["box-box", "Fuel, Virtual Energy and pits", "Pit approach reminder", "Live", "Both", "High", "Pit approach detected while short on range, or 90% lap fallback.", "“Box, box, box.” At most once per lap."],
  ["usage-leader", "Fuel, Virtual Energy and pits", "Usage compared with class leader", "Live", "LMU", "On request", "Bound input with matching resource and recent clean laps for both cars.", "Average litres or VE percentage points more or less per lap, or unavailable."],
  ["usage-ahead", "Fuel, Virtual Energy and pits", "Gap and usage to car ahead", "Live", "LMU", "On request", "Bound input for the next car ahead in class.", "Same rival for gap and usage. A usable gap can be announced alone."],
  ["usage-behind", "Fuel, Virtual Energy and pits", "Gap and usage to car behind", "Live", "LMU", "On request", "Bound input for the next car behind in class.", "Seconds or laps plus average fuel/VE difference. Report if no class car is behind."],
  ["fuel-threshold", "Fuel, Virtual Energy and pits", "Low fuel or VE threshold", "Live", "Both", "High", "Estimated fuel or VE range drops below one lap.", "One low-range warning until range recovers. Skip on the final lap."],
  ["damage-report", "Damage, tyres and temperatures", "Damage report on request", "Live", "Both", "On request", "Bound input with available damage readings.", "Affected zones and severity. LMU splitter, sides, rear wing, detached wheels and flats when identified."],
  ["damage-new", "Damage, tyres and temperatures", "New or worsening damage", "Live", "Both", "High", "A damage change settles for about three seconds.", "Group changes into one report. Use only supported locations and severity."],
  ["overheat", "Damage, tyres and temperatures", "Engine overheating", "Live", "LMU", "Urgent", "Game’s overheating warning becomes active.", "Short urgent voice. The actual coolant and oil readings are available on request."],
  ["engine-temps", "Damage, tyres and temperatures", "Coolant and oil on request", "Live", "Both", "On request", "Bound input with temperature channels.", "Read available temperatures in the configured units."],
  ["brake-peaks", "Damage, tyres and temperatures", "Last heavy braking temperatures", "Live", "Both", "On request", "Bound input after a completed heavy braking zone or significant heat spike.", "Front and rear axle peaks. Say when no qualifying zone has been captured."],
  ["tyre-flat", "Damage, tyres and temperatures", "Tyre flat or wheel detached", "Live", "LMU", "Urgent", "Damage report detects the supported wheel-level flag.", "Names the affected corner and fault as part of the damage report."],
  ["traction", "In-car adjustments and energy systems", "Traction control levels", "Live", "Both", "Normal", "Supported TC settings change while driving and settle.", "Actual value or clicks from session start. Use TC one/two/three qualifiers where available."],
  ["abs", "In-car adjustments and energy systems", "ABS level", "Live", "Both", "Normal", "Reported ABS setting changes and settles.", "Actual level or relative clicks. Say when it returns to its starting value."],
  ["brake-bias", "In-car adjustments and energy systems", "Brake bias", "Live", "Both", "Normal", "Front bias changes and settles.", "Reads the current front bias percentage. In relative mode, also announces a return to the starting value."],
  ["engine-map", "In-car adjustments and energy systems", "Motor or engine map", "Live", "Both", "Normal", "An exposed map setting changes and settles.", "Actual value or relative steps for known indexed maps."],
  ["regen-map", "In-car adjustments and energy systems", "Deployment and recharge settings", "Live", "EVO", "Normal", "An exposed EVO energy control changes and settles.", "Actual setting, or relative clicks for indexed controls with known steps."],
  ["chassis-adjustment", "In-car adjustments and energy systems", "Chassis and braking adjustments", "Live", "Both", "Normal", "Supported brake migration, anti-roll, damping or differential setting changes.", "Group settled adjustments. Actual value or applicable click count."],
  ["electronics-toggle", "In-car adjustments and energy systems", "Electronic modes and toggles", "Live", "EVO", "Normal", "A supported toggle or electronic mode changes.", "Read the mode or “on/off.” Relative mode can report a return to the starting state."],
  ["new-telemetry", "Telemetry, sharing and app events", "New telemetry available", "Live", "Both", "Normal", "Finished recording becomes available with a complete lap.", "Says “New telemetry available.” Viewer loading follows your General settings."],
  ["telemetry-reminder", "Telemetry, sharing and app events", "Recording setup reminder", "Live", "Both", "Silent / in-app", "The app presents its recording reminder.", "LMU recording must be enabled. EVO may require setting Telemetry Laps in each session."],
  ["monitoring-state", "Telemetry, sharing and app events", "Live monitoring and sim status", "Live", "Both", "Silent / in-app", "Sim opens, begins driving, returns to pits/garage, or closes.", "Shows the current sim state in the app and system tray."],
  ["lap-request", "Telemetry, sharing and app events", "Someone requests a lap", "Live", "App", "Silent / in-app", "Community Server sync finds a new shared telemetry request.", "Shows an in-app notice and plays the notification chime when enabled."],
  ["lap-ready", "Telemetry, sharing and app events", "Requested lap ready or failed", "Live", "App", "Silent / in-app", "Requested lap imports successfully or cannot download.", "Notification, retry for failures and link to Imported Laps when ready."],
  ["update-ready", "Telemetry, sharing and app events", "Update ready to install", "Live", "App", "Silent / in-app", "A focused automatic download completes and verifies the installer.", "Ready notification. Progress while downloading; automatic downloads pause out of focus."],
  ["sync-error", "Telemetry, sharing and app events", "Server sync or upload warning", "Live", "App", "Silent / in-app", "The app encounters an actionable sharing or sync problem.", "Shows an in-app warning."],
];
const liveEventCsvColumns = ["Event ID", "Group", "Event", "Status", "Game", "Suggested Priority", "Trigger", "What You’ll Hear", "Priority Decision", "Review Notes"];

function liveEventCatalogueCsv(rows,choices) {
  const quote = value => '"' + value.replaceAll('"','""') + '"';
  return [[...liveEventCsvColumns,'Review Selection','Enabled','Active Priority'],
    ...rows.map(row => [...row,'','',...choices(row[0])])]
    .map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

const liveEventReviewYes = new Set(['start', 'finish', 'last-lap', 'sector-splits', 'invalid-lap', 'qualifying-gap', 'stint-best', 'catching-ahead', 'pressure-behind', 'multiclass-traffic', 'yellow-flag', 'full-course-yellow', 'penalty', 'contact-candidate', 'fuel-used', 'fuel-threshold', 'pit-speed', 'pit-service', 'pit-exit', 'pit-rejoin', 'tyre-temps', 'tyre-pressure', 'tyre-wear', 'tyre-warmup', 'brake-warning', 'repair-estimate', 'hybrid-charge', 'adjustment-limit', 'rain', 'track-conditions', 'grip-transition']);
const liveEventReviewNo = new Set(['session-expired', 'formation', 'segment-pace', 'pace-trend', 'position-change', 'pit-window', 'tyre-slip', 'current-settings', 'boost-ready', 'wind', 'reference-coaching', 'lift-coast', 'debrief']);

const liveEventPreferenceKeys = {
  'pit-exit-greeting':'engineerPitExitGreeting',
  'startup-time':'engineerStartupTime','time-reminders':'engineerTimeReminders',
  'final-lap':'engineerFinalLap','own-pb':'liveEngineerOwnBest','near-own':'liveEngineerNearOwn',
  'friend-pb':'liveEngineer','near-friend':'liveEngineerNearFriend','friend-beats':'liveEngineerFriendBeatsLap','trophy-change':'communityTrophyAnnouncements',
  'blue-flag':'engineerBlueFlag','closing-car':'engineerClosingCountdown','damage-new':'engineerDamageAnnouncements',
  'overheat':'engineerOverheatAnnouncements','new-telemetry':'simTelemetryAnnouncement'
};
const liveEventFuel = ['fuel-pit','box-box'];
const liveEventAdjustments = ['traction','abs','brake-bias','engine-map','regen-map','chassis-adjustment','electronics-toggle'];
const liveEventRequests = {
  'time-left':'time-request','laps-left':'laps-request',position:'race-position',gaps:'race-gaps',range:'fuel-range',
  'saving-target':'saving-target','usage-leader':'usage-leader','usage-ahead':'usage-ahead','usage-behind':'usage-behind',
  damage:'damage-report','engine-temperatures':'engine-temps','braking-temperatures':'brake-peaks'
};
const liveEventNew = ['start','finish','last-lap','invalid-lap','pressure-behind','fuel-threshold'];
const liveEventRanks = ['Urgent','High','On request','Normal','Silent'];
const liveEventControls = new Set([
  ...Object.keys(liveEventPreferenceKeys),...liveEventFuel,...liveEventAdjustments,...Object.values(liveEventRequests),...liveEventNew
]);
const liveEventMinimal = ['pit-exit-greeting','final-lap','blue-flag','overheat','fuel-pit','box-box',...Object.values(liveEventRequests)];
const liveEventIndependentAnnouncements = ['own-pb','near-own','friend-pb','near-friend','friend-beats','trophy-change','new-telemetry'];
const liveEventPresets = {
  Minimal:liveEventMinimal,
  'Race Engineer':[...liveEventMinimal,'start','finish','closing-car','pressure-behind','damage-new'],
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
      Object.keys(entry).every(key => key === 'enabled' && typeof entry.enabled === 'boolean' || key === 'priority' && liveEventRanks.includes(entry.priority)));
}
function validLiveEventPresets(value) {
  return Array.isArray(value) && value.length <= 30 && value.every(entry =>
    typeof entry?.name === 'string' && entry.name.trim() === entry.name && entry.name.length > 0 && entry.name.length <= 40 &&
    Object.values(liveEventPreferenceKeys).every(key => typeof entry.options?.[key] === 'boolean' ||
      ['engineerPitExitGreeting','communityTrophyAnnouncements'].includes(key) && entry.options?.[key] === undefined) &&
    ['engineerPitFuel','engineerAdjustmentAnnouncements'].every(key => typeof entry.options?.[key] === 'boolean') &&
    validLiveEventOverrides(entry.options.liveEventOverrides) &&
    (!Object.hasOwn(entry.options,'engineerAdjustmentMode') || ['actual','relative'].includes(entry.options.engineerAdjustmentMode)) &&
    (!Object.hasOwn(entry.options,'engineerClosingCountdownTicks') ||
      Number.isInteger(entry.options.engineerClosingCountdownTicks) && entry.options.engineerClosingCountdownTicks >= 1 &&
      entry.options.engineerClosingCountdownTicks <= 10) &&
    (!Object.hasOwn(entry.options,'liveEngineerFullNames') || typeof entry.options.liveEngineerFullNames === 'boolean') &&
    (!Object.hasOwn(entry.options,'liveEngineerNearGapMs') ||
      Number.isInteger(entry.options.liveEngineerNearGapMs) && entry.options.liveEngineerNearGapMs >= 500 &&
      entry.options.liveEngineerNearGapMs <= 5000 && entry.options.liveEngineerNearGapMs % 500 === 0)) &&
    new Set(value.map(entry => entry.name.toLowerCase())).size === value.length;
}
if (typeof module !== 'undefined') module.exports = {liveEventMinimal,liveEventPresetSettings,validLiveEventOverrides,validLiveEventPresets};
