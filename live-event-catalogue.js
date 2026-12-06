// The catalogue records current behaviour and proposals. It does not drive announcements.
const liveEventCatalogue = [
  ["startup-time", "Session and lap flow", "Time left at startup", "Live", "Both", "Normal", "Ignition on for two seconds, or first pit exit when ignition detection is unavailable.", "Session type and time remaining. Optional short time-only readout."],
  ["time-reminders", "Session and lap flow", "Time running out", "Live", "Both", "Normal", "Cross five minutes or one minute remaining in practice or qualifying.", "Time only. Ideas include custom thresholds and an optional ten-second cue."],
  ["time-request", "Session and lap flow", "Time remaining on request", "Live", "Both", "On request", "Bound single press or double tap.", "Minutes and seconds. Say when the session has no time limit."],
  ["laps-request", "Session and lap flow", "Estimated laps left", "Live", "Both", "On request", "Bound input with race distance or enough timing data for an estimate.", "Whole laps or a fractional estimate. Distinguish estimates in timed races."],
  ["lap-timing", "Session and lap flow", "Lap timing starts", "Live", "Both", "Normal", "Leave the pits and start driving with lap announcements enabled.", "“Lap timing is active.” Could announce once per session or after each pit exit."],
  ["final-lap", "Session and lap flow", "Final lap", "Live", "Both", "High", "LMU lap count reaches final scheduled lap, or EVO supplies its final-lap flag.", "“Final lap.” Optionally include position or the gap behind."],
  ["session-expired", "Session and lap flow", "Session clock expired", "Idea", "Both", "Normal", "Timed session reaches zero and the game still permits completing the lap.", "“Time is up. Finish this lap.” Speak once."],
  ["formation", "Session and lap flow", "Formation details", "Verify", "Both", "Normal", "Formation phase or rolling-start state begins.", "Grid position, lane, or formation speed if the game supplies it."],
  ["start", "Session and lap flow", "Race goes green", "Live", "LMU", "High", "Transition from start or formation phase to green.", "Short “Green, green, green” or a tone."],
  ["finish", "Session and lap flow", "Finish and provisional result", "Live", "Both", "Normal", "Player takes the chequered flag or moves to finished state.", "Class and overall position, gaps and penalties. Official summary after results sync."],
  ["own-pb", "Lap pace and records", "New personal best", "Live", "Both", "Normal", "Valid completed lap beats an eligible personal best.", "Time gained. Optional lap time, ranked position or best-sector context."],
  ["near-own", "Lap pace and records", "Near personal best", "Live", "Both", "Normal", "Valid lap matches or falls within the configured gap to your PB.", "Match or time off. Shared threshold of 0.5 to 5 seconds."],
  ["friend-pb", "Lap pace and records", "Beat a friend’s PB", "Live", "Both", "Normal", "Valid lap overtakes a friend’s eligible benchmark in the same contest.", "First or full name, gain and position. Summarise multiple friends."],
  ["near-friend", "Lap pace and records", "Near a friend’s PB", "Live", "Both", "Normal", "Valid lap matches or falls within the configured gap to a friend’s benchmark.", "Name and gap. Could suppress repeat reports when the gap barely changes."],
  ["friend-beats", "Lap pace and records", "Friend beats my session best", "Live", "Both", "Normal", "An eligible friend goes quicker in your current session. EVO requires both drivers to share live lap times.", "Name and margin. Provisional until synced results verify the lap."],
  ["live-standings", "Lap pace and records", "Live friend benchmarks", "Live", "Both", "Silent / in-app", "LMU reads opponent scoring. EVO receives provisional laps via the Community Server.", "Updates the comparison behind the scenes. An optional on-demand readout could name the fastest friend."],
  ["official-record", "Lap pace and records", "Shared record beaten", "Live", "Both", "Silent / in-app", "Community Server sync finds a faster official record.", "Notification and optional chime. Keep separate from live in-session announcements."],
  ["last-lap", "Lap pace and records", "Last lap and delta", "Live", "Both", "Normal", "Complete a valid lap.", "Reads the lap time. PB and reference deltas are possible follow-ups."],
  ["sector-splits", "Lap pace and records", "Sector gain or loss", "Idea", "Both", "Normal", "Cross a sector line with valid split data.", "Gain or loss to PB, optimal lap, reference or rival. Speak only meaningful changes."],
  ["segment-pace", "Lap pace and records", "Corner or segment delta", "Idea", "Both", "Normal", "Complete a saved telemetry segment with a matched reference.", "Report time delta, entry speed or exit speed. Prefer on request or selected corners."],
  ["invalid-lap", "Lap pace and records", "Lap invalidated", "Live", "Both", "Normal", "Game marks a lap invalid before the timing line.", "One short callout. Give the reason only if the game provides it."],
  ["pace-trend", "Lap pace and records", "Recent pace trend", "Idea", "Both", "Normal", "Three or more comparable clean laps, or a bound input.", "Average pace and trend, excluding pit laps. Optional consistency report."],
  ["qualifying-gap", "Lap pace and records", "Gap to pole or target position", "Idea", "Both", "Normal", "Finish a qualifying lap or request current standings.", "Class pole gap, next position gap or time needed to reach a chosen grid slot."],
  ["stint-best", "Lap pace and records", "Stint best and consistency", "Idea", "Both", "Normal", "Set a stint best or request a stint summary.", "Best lap, median pace and lap count since leaving the pits."],
  ["race-position", "Position, traffic and flags", "Race position on request", "Live", "Both", "On request", "Bound input.", "Class position where available and overall position."],
  ["race-gaps", "Position, traffic and flags", "Race gaps on request", "Live", "Both", "On request", "Bound input with available timing ahead or behind.", "Read gaps ahead and behind. Separate from class-specific comparison buttons."],
  ["blue-flag", "Position, traffic and flags", "Blue flag", "Live", "Both", "High", "Game displays a blue flag while driving.", "“Blue flag” once per appearance. Optional repeat if the flag persists."],
  ["closing-car", "Position, traffic and flags", "Closing car countdown", "Live", "LMU", "High", "Closing car reaches estimated two seconds to catch. Option off by default.", "Rising tones around 2, 1.5, 1 and 0.5 seconds. Could limit to multiclass traffic."],
  ["position-change", "Position, traffic and flags", "Position gained or lost", "Idea", "Both", "Normal", "Class or overall position changes and remains stable.", "Class only, overall only, or both. Optionally ignore pit-cycle changes."],
  ["catching-ahead", "Position, traffic and flags", "Catching the car ahead", "Idea", "Both", "Normal", "Closing trend persists across sectors or comparable laps.", "Gap, gain per lap or estimated catch time. Report once at a useful threshold."],
  ["pressure-behind", "Position, traffic and flags", "Pressure from behind", "Live", "LMU", "Normal", "Same-class rival closes below a chosen gap.", "Time gap, closing rate or alert on threshold crossing only."],
  ["multiclass-traffic", "Position, traffic and flags", "Faster class or lapped traffic", "Verify", "Both", "Normal", "Track-relative closing rate and class identify a likely pass.", "Direction and class. Different cues for catching and being caught."],
  ["yellow-flag", "Position, traffic and flags", "Local yellow and clear", "Verify", "Both", "Urgent", "Local flag activates in a relevant sector and later clears.", "“Yellow ahead,” sector name, or short tone. Avoid unrelated sectors."],
  ["full-course-yellow", "Position, traffic and flags", "Full-course yellow or safety car", "Verify", "Both", "Urgent", "Game reports the race-control phase change.", "Flag type and phase. Read instructions or speed limit only when available."],
  ["penalty", "Position, traffic and flags", "Penalty or warning received", "Verify", "Both", "High", "Penalty count or race-control event changes.", "Penalty type and time to serve if exposed. Optional repeat before deadline."],
  ["contact-candidate", "Position, traffic and flags", "Nearby incident ahead", "Verify", "Both", "Urgent", "Reliable race-control/incident data identifies an event near your route.", "Short “Incident ahead.” Omit inferred crash locations and causes."],
  ["fuel-range", "Fuel, Virtual Energy and pits", "Fuel or VE range on request", "Live", "Both", "On request", "Bound input with fuel or Virtual Energy data.", "Estimated laps remaining, otherwise litres or energy percentage remaining."],
  ["saving-target", "Fuel, Virtual Energy and pits", "Energy saving target on request", "Live", "Both", "On request", "Bound input in a race with fuel/VE range and remaining distance available.", "Percent to save per lap to finish, or confirmation that range is sufficient."],
  ["fuel-pit", "Fuel, Virtual Energy and pits", "Pit this lap for fuel or VE", "Live", "Both", "High", "Estimated usable range cannot finish the current lap plus one more.", "“Box this lap.” Use VE when available. Avoid warning on a confirmed final lap."],
  ["box-box", "Fuel, Virtual Energy and pits", "Pit approach reminder", "Live", "Both", "High", "Pit approach detected while short on range, or 90% lap fallback.", "“Box, box, box.” At most once per lap."],
  ["usage-leader", "Fuel, Virtual Energy and pits", "Usage compared with class leader", "Live", "LMU", "On request", "Bound input with matching resource and recent clean laps for both cars.", "Average litres or VE percentage points more or less per lap, or unavailable."],
  ["usage-ahead", "Fuel, Virtual Energy and pits", "Gap and usage to car ahead", "Live", "LMU", "On request", "Bound input for the next car ahead in class.", "Same rival for gap and usage. A usable gap can be announced alone."],
  ["usage-behind", "Fuel, Virtual Energy and pits", "Gap and usage to car behind", "Live", "LMU", "On request", "Bound input for the next car behind in class.", "Seconds or laps plus average fuel/VE difference. Report if no class car is behind."],
  ["fuel-used", "Fuel, Virtual Energy and pits", "Own fuel or VE used last lap", "Idea", "Both", "Normal", "Complete a clean lap or press a bound input.", "Last lap, average of recent laps, or difference from a saving target."],
  ["fuel-threshold", "Fuel, Virtual Energy and pits", "Low fuel or VE threshold", "Live", "Both", "High", "Estimated fuel or VE range drops below one lap.", "One low-range warning until range recovers. Skip on the final lap."],
  ["pit-speed", "Fuel, Virtual Energy and pits", "Pit limiter and speed", "Verify", "Both", "High", "Pit entry approaches while limiter is off or speed exceeds a verified limit.", "Short limiter prompt, speed delta or tone."],
  ["pit-window", "Fuel, Virtual Energy and pits", "Pit window and mandatory stops", "Verify", "Both", "Normal", "Race rules or game state supply a stop window or outstanding requirement.", "Window opens/closes, laps remaining, or required stop count."],
  ["pit-service", "Fuel, Virtual Energy and pits", "Pit service and stop summary", "Verify", "Both", "Normal", "Car stops in its box or completes service.", "Fuel added, tyres changed, repairs, elapsed time. Use only confirmed changes."],
  ["pit-exit", "Fuel, Virtual Energy and pits", "Pit exit traffic", "Verify", "Both", "Urgent", "Car moves off pit exit with an approaching car on the merge path.", "Time to merge conflict or short warning. Require track and pit-lane geometry."],
  ["pit-rejoin", "Fuel, Virtual Energy and pits", "Predicted rejoin position", "Idea", "Both", "On request", "Bound input while considering a stop and enough gaps/stop-loss data exist.", "Estimated class rejoin position and nearest rival. State uncertainty."],
  ["damage-report", "Damage, tyres and temperatures", "Damage report on request", "Live", "Both", "On request", "Bound input with available damage readings.", "Affected zones and severity. LMU splitter, sides, rear wing, detached wheels and flats when identified."],
  ["damage-new", "Damage, tyres and temperatures", "New or worsening damage", "Live", "Both", "High", "A damage change settles for about three seconds.", "Group changes into one report. Use only supported locations and severity."],
  ["overheat", "Damage, tyres and temperatures", "Engine overheating", "Live", "LMU", "Urgent", "Game’s overheating warning becomes active.", "Short urgent voice. The actual coolant and oil readings are available on request."],
  ["engine-temps", "Damage, tyres and temperatures", "Coolant and oil on request", "Live", "Both", "On request", "Bound input with temperature channels.", "Read available temperatures in the configured units."],
  ["brake-peaks", "Damage, tyres and temperatures", "Last heavy braking temperatures", "Live", "Both", "On request", "Bound input after a completed heavy braking zone or significant heat spike.", "Front and rear axle peaks. Say when no qualifying zone has been captured."],
  ["tyre-temps", "Damage, tyres and temperatures", "Tyre temperatures on request", "Idea", "Both", "On request", "Bound input with available tyre temperature channels.", "Four corners, axle averages, hottest tyre or only out-of-range readings."],
  ["tyre-pressure", "Damage, tyres and temperatures", "Tyre pressures on request", "Idea", "Both", "On request", "Bound input with available tyre pressure channels.", "Four corners, target differences, or only outliers in selected units."],
  ["tyre-wear", "Damage, tyres and temperatures", "Tyre wear and tyre life", "Verify", "Both", "Normal", "Wear data is exposed and stabilises, or a bound input is pressed.", "Worst tyre or all four. Life estimate only after enough representative laps."],
  ["tyre-flat", "Damage, tyres and temperatures", "Tyre flat or wheel detached", "Live", "LMU", "Urgent", "Damage report detects the supported wheel-level flag.", "Name corner and fault. Candidate for a dedicated immediate alert."],
  ["tyre-slip", "Damage, tyres and temperatures", "Lockups and wheelspin", "Idea", "Both", "Normal", "Wheel speed or slip crosses a threshold during braking or acceleration.", "On-request summary, per-corner hints, or a quiet coaching tone."],
  ["tyre-warmup", "Damage, tyres and temperatures", "Tyres and brakes in range", "Idea", "Both", "Normal", "Readings hold within configurable targets after pit exit.", "First entry into range or exceptions only. Allow car-specific targets."],
  ["brake-warning", "Damage, tyres and temperatures", "Brake temperature warning", "Idea", "Both", "Normal", "Front or rear temperature exceeds a configured limit for long enough.", "Axle and temperature. Repeat only after clearing or worsening."],
  ["repair-estimate", "Damage, tyres and temperatures", "Repair or performance impact estimate", "Verify", "Both", "Normal", "Damage status or pit menu exposes estimated repair time or reliable loss.", "Read the verified estimate, or give a damage summary on request."],
  ["traction", "In-car adjustments and energy systems", "Traction control levels", "Live", "Both", "Normal", "Supported TC settings change while driving and settle.", "Actual value or clicks from session start. Use TC one/two/three qualifiers where available."],
  ["abs", "In-car adjustments and energy systems", "ABS level", "Live", "Both", "Normal", "Reported ABS setting changes and settles.", "Actual level or relative clicks. Say when it returns to its starting value."],
  ["brake-bias", "In-car adjustments and energy systems", "Brake bias", "Live", "Both", "Normal", "Front bias changes and settles.", "Actual front percentage. Click counts depend on a verified step size."],
  ["engine-map", "In-car adjustments and energy systems", "Motor or engine map", "Live", "Both", "Normal", "An exposed map setting changes and settles.", "Actual value or relative steps for known indexed maps."],
  ["regen-map", "In-car adjustments and energy systems", "Deployment and recharge settings", "Live", "EVO", "Normal", "An exposed EVO energy control changes and settles.", "Actual setting, or relative clicks for indexed controls with known steps."],
  ["chassis-adjustment", "In-car adjustments and energy systems", "Chassis and braking adjustments", "Live", "Both", "Normal", "Supported brake migration, anti-roll, damping or differential setting changes.", "Group settled adjustments. Actual value or applicable click count."],
  ["electronics-toggle", "In-car adjustments and energy systems", "Electronic modes and toggles", "Live", "EVO", "Normal", "A supported toggle or electronic mode changes.", "Read the mode or “on/off.” Relative mode can report a return to the starting state."],
  ["current-settings", "In-car adjustments and energy systems", "Current in-car settings on request", "Idea", "Both", "On request", "One bound input or separate bindings for setup groups.", "TC/ABS, braking, chassis or energy. Read changed values first if desired."],
  ["boost-ready", "In-car adjustments and energy systems", "Boost or overtake energy available", "Verify", "Both", "Normal", "Game exposes boost availability, remaining use or deployment state.", "Ready, depleted, time/use remaining or requested status."],
  ["hybrid-charge", "In-car adjustments and energy systems", "Hybrid state of charge", "Verify", "Both", "Normal", "Usable battery telemetry crosses a target or a bound input is pressed.", "Charge percentage and trend. Keep distinct from Virtual Energy."],
  ["adjustment-limit", "In-car adjustments and energy systems", "Setting at minimum or maximum", "Verify", "Both", "Normal", "Game exposes limits and the driver attempts or reaches a limit.", "“TC at maximum,” actual value or mute if unchanged."],
  ["rain", "Conditions and coaching", "Rain starts or intensifies", "Verify", "Both", "Normal", "Live rain intensity or wetness rises past a stable threshold.", "Change only, summary by sector if available, or on request."],
  ["track-conditions", "Conditions and coaching", "Track and air conditions", "Idea", "Both", "Normal", "Request current conditions or detect a meaningful trend.", "Air/track temperature, wetness or change since the start."],
  ["grip-transition", "Conditions and coaching", "Grip or surface transition", "Verify", "Both", "Normal", "Game exposes grip state or reliable surface change.", "Drying/wetting advisory or sector summary. Avoid inferred tyre advice without confidence."],
  ["wind", "Conditions and coaching", "Wind and changes", "Verify", "Both", "Normal", "Live direction and speed available, or request current conditions.", "Direction relative to straight or corner. Report meaningful changes only."],
  ["reference-coaching", "Conditions and coaching", "Reference lap coaching", "Idea", "Both", "Normal", "Complete a selected corner or braking zone with an aligned reference lap.", "Brake earlier/later, minimum speed or throttle pickup. One actionable cue at a time."],
  ["lift-coast", "Conditions and coaching", "Lift-and-coast prompt", "Idea", "Both", "Normal", "Approach a selected braking zone while working toward an energy target.", "Distance or short tone. Opt-in and car/track-specific."],
  ["debrief", "Conditions and coaching", "End-of-stint debrief", "Idea", "Both", "Normal", "Return to garage after recording a stint, or request a summary.", "Best lap, pace trend, fuel/VE use and notable damage or brake peaks."],
  ["new-telemetry", "Telemetry, sharing and app events", "New telemetry available", "Live", "Both", "Normal", "Finished recording becomes available with a complete lap.", "Voice, optional viewer loading and window behaviour according to General settings."],
  ["telemetry-reminder", "Telemetry, sharing and app events", "Recording setup reminder", "Live", "Both", "Silent / in-app", "The app presents its recording reminder.", "LMU recording must be enabled. EVO may require setting Telemetry Laps in each session."],
  ["monitoring-state", "Telemetry, sharing and app events", "Live monitoring and sim status", "Live", "Both", "Silent / in-app", "Sim opens, begins driving, returns to pits/garage, or closes.", "Status lights and tray indicator. Optional voice confirmation on request."],
  ["lap-request", "Telemetry, sharing and app events", "Someone requests a lap", "Live", "App", "Silent / in-app", "Community Server sync finds a new shared telemetry request.", "In-app notice and optional chime. Could offer a spoken short summary when parked."],
  ["lap-ready", "Telemetry, sharing and app events", "Requested lap ready or failed", "Live", "App", "Silent / in-app", "Requested lap imports successfully or cannot download.", "Notification, retry for failures and link to Imported Laps when ready."],
  ["update-ready", "Telemetry, sharing and app events", "Update ready to install", "Live", "App", "Silent / in-app", "A focused automatic download completes and verifies the installer.", "Ready notification. Progress while downloading; automatic downloads pause out of focus."],
  ["sync-error", "Telemetry, sharing and app events", "Server sync or upload warning", "Live", "App", "Silent / in-app", "The app encounters an actionable sharing or sync problem.", "In-app warning. Ideas include grouping repeated errors while driving."],
];
const liveEventCsvColumns = ["Event ID", "Group", "Event", "Status", "Game", "Suggested Priority", "Trigger", "Reporting Options", "Priority Decision", "Review Notes"];

function liveEventCatalogueCsv(rows,choices) {
  const quote = value => '"' + value.replaceAll('"','""') + '"';
  return [[...liveEventCsvColumns,'Review Selection','Enabled','Active Priority'],
    ...rows.map(row => [...row,'','',...choices(row[0])])]
    .map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

const liveEventReviewYes = new Set(['start', 'finish', 'last-lap', 'sector-splits', 'invalid-lap', 'qualifying-gap', 'stint-best', 'catching-ahead', 'pressure-behind', 'multiclass-traffic', 'yellow-flag', 'full-course-yellow', 'penalty', 'contact-candidate', 'fuel-used', 'fuel-threshold', 'pit-speed', 'pit-service', 'pit-exit', 'pit-rejoin', 'tyre-temps', 'tyre-pressure', 'tyre-wear', 'tyre-warmup', 'brake-warning', 'repair-estimate', 'hybrid-charge', 'adjustment-limit', 'rain', 'track-conditions', 'grip-transition']);
const liveEventReviewNo = new Set(['session-expired', 'formation', 'segment-pace', 'pace-trend', 'position-change', 'pit-window', 'tyre-slip', 'current-settings', 'boost-ready', 'wind', 'reference-coaching', 'lift-coast', 'debrief']);

const liveEventPreferenceKeys = {
  'startup-time':'engineerStartupTime','time-reminders':'engineerTimeReminders','lap-timing':'liveEngineerLapTiming',
  'final-lap':'engineerFinalLap','own-pb':'liveEngineerOwnBest','near-own':'liveEngineerNearOwn',
  'friend-pb':'liveEngineer','near-friend':'liveEngineerNearFriend','friend-beats':'liveEngineerFriendBeatsLap',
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
const liveEventMinimal = ['final-lap','blue-flag','overheat','fuel-pit','box-box',...Object.values(liveEventRequests)];
const liveEventPresets = {
  Minimal:liveEventMinimal,
  'Race Engineer':[...liveEventMinimal,'start','finish','closing-car','pressure-behind','damage-new'],
  'Lap Practice':[...liveEventMinimal,'startup-time','time-reminders','lap-timing','own-pb','near-own','last-lap','invalid-lap',...liveEventAdjustments],
  'Friends and Records':[...liveEventMinimal,'lap-timing','own-pb','near-own','friend-pb','near-friend','friend-beats','new-telemetry'],
  'All Available':[...liveEventControls]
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
    Object.keys(liveEventPreferenceKeys).every(id => typeof entry.options?.[liveEventPreferenceKeys[id]] === 'boolean') &&
    ['engineerPitFuel','engineerAdjustmentAnnouncements'].every(key => typeof entry.options?.[key] === 'boolean') &&
    validLiveEventOverrides(entry.options.liveEventOverrides) &&
    (!Object.hasOwn(entry.options,'engineerAdjustmentMode') || ['actual','relative'].includes(entry.options.engineerAdjustmentMode)) &&
    (!Object.hasOwn(entry.options,'liveEngineerFullNames') || typeof entry.options.liveEngineerFullNames === 'boolean') &&
    (!Object.hasOwn(entry.options,'liveEngineerNearGapMs') ||
      Number.isInteger(entry.options.liveEngineerNearGapMs) && entry.options.liveEngineerNearGapMs >= 500 &&
      entry.options.liveEngineerNearGapMs <= 5000 && entry.options.liveEngineerNearGapMs % 500 === 0)) &&
    new Set(value.map(entry => entry.name.toLowerCase())).size === value.length;
}
if (typeof module !== 'undefined') module.exports = {liveEventMinimal,liveEventPresetSettings,validLiveEventOverrides,validLiveEventPresets};
