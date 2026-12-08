'use strict';
const popoutWindows = new Map();
const $ = id => {
  const inline = document.getElementById(id);
  if (inline) return inline;
  for (const popup of popoutWindows.values()) {
    const element = !popup.closed && popup.document.getElementById(id);
    if (element) return element;
  }
  return null;
};
const palette = ['#c6f36c', '#75dfc2', '#7baeff', '#eaa8ed'];
const comparison = ['#f0a479', '#f9cc81', '#d3a8ff', '#f68398'];
const wheels = ['FL', 'FR', 'RL', 'RR'];
const tyreChannels = {
  'TyresTempCentre': 'Centre Tread', 'TyresTempLeft': 'Left Tread', 'TyresTempRight': 'Right Tread',
  'TyresRubberTemp': 'Tyre Temperature', 'TyresCarcassTemp': 'Carcass', 'TyresRimTemp': 'Rim Temperature'
};
const speedActivations = [
  ['ABS', '#ff626c', '#a8192d'],
  ['TC', '#45d4df', '#007482']
];
const chartSpecs = [
  ['Speed','Ground Speed'], ['Throttle','Throttle Pos'], ['Brake','Brake Pos'], ['Gear','Gear'],
  ['Steering','Steering Pos'], ['Brake Temperatures','Brakes Temp'], ['Tyre Temperatures','tyres'],
  ['Tyre Pressures','TyresPressure'], ['Oil Temperature','Engine Oil Temp'], ['Water Temperature','Engine Water Temp']
];
const defaultHiddenGraphs = ['Engine Oil Temp', 'Engine Water Temp'];
const builtInGraphKeys = new Set(chartSpecs.map(([, key]) => key));
const builtIn = {
  Driving: ['Ground Speed','Throttle Pos','Brake Pos','Gear','Steering Pos','Engine RPM'],
  'Tyres & Brakes': ['Brakes Temp','Brakes Force','TyresTempCentre','TyresPressure','Tyres Wear','TyresCompound',
    'Brake Thickness','Brake Bias Rear','Brake Pos','Brakes Air Temp','Brake Migration'],
  Engine: ['Engine RPM','Engine Oil Temp','Engine Water Temp','Fuel Level','Turbo Boost Pressure','OverheatingState'],
  'G Forces': ['G Force Lat','G Force Long','G Force Vert'],
  'Fuel & Energy': ['Fuel Level','Virtual Energy','SoC','Regen Rate','FuelMixtureMap','Throttle Pos','Brake Pos'],
  'Wheel Slip': ['Ground Speed','Wheel Speed','ABS','TC','TCLevel','TCCut','TCSlipAngle'],
  Suspension: ['Susp Pos','Front3rdDeflection','Rear3rdDeflection','FrontRideHeight','RideHeights','RearRideHeight']
};
const evoChannelPresets = {
  Driving: ['Ground Speed','Throttle Pos','Brake Pos','Gear','Steering Pos','Engine RPM','Clutch Pos'],
  'Tyres & Brakes': ['Brakes Temp','Brake Torque','TyresTempCentre','TyresPressure','Tyre Air Temp','Brake Pos'],
  Engine: ['Engine RPM','Gear','Fuel Level','Throttle Pos'],
  'G Forces': ['G Force Lat','G Force Long'],
  Fuel: ['Fuel Level','Ground Speed','Throttle Pos'],
  'Wheel Slip': ['Ground Speed','Wheel Speed','Wheel Slip Ratio','ABS','TC'],
  Suspension: ['Susp Pos','Upper Bump Stop Travel','AERO_HEIGHT0','AERO_HEIGHT1','AERO_HEIGHT2','AERO_HEIGHT3']
};
const defaultTelemetryGraphScrollPercent = 30;
let settings = {};
let sessions = [], resultEvents = [], resultGameVersions = [], resultRecords = [];
let unreadableSessionFiles = {};
let scanBusy = false, runningScanAgain = false, scanKey, scanRevision;
let scanFailed = false;
let selected, lap, reference, primary, secondary;
const loadedTraceLabel = 'Loaded Lap';
const referenceTraceLabel = 'Reference Lap';
let referenceLoading = false;
let referenceSessionPath;
let referenceSessionLapId;
let manualReference = undefined;
let loadGeneration = 0, ready = false;
let view = 'library';
let windowFocus = 'main';
const listScrollPositions = new Map();
const listScrollContainers = {
  library:['library','session-wrap','imported-laps-table','results-distance'],
  records:['records','records-table'],
  trophies:['trophy-standings','trophy-by-track-table']
};
let enabled = new Set(builtIn.Driving), chartRows = [], readoutRows = [];
let range = [0, 1], cursor = 0, playTime = 0, pinned = false, playing = false, playbackUpdatedAt = 0;
let graphAxis = 'distance';
let selection = null;
let pinnedGraph;
let summaryCursorFlash, summaryCursorFlashTimer;
const summaryCursorFlashDuration = 5000;
const summaryCursorFlashInterval = 200;
let renderRequest;
const maxChartOverlays = 3;
let mergeChoices = new Set();
let mergeChart;
const mergeColors = ['#c6f36c','#74d8ff','#ffb583','#d7a5ff','#70e4c0','#ff91ad','#f4dc72','#a2b4ff'];
const graphColor = (key, fallback = palette[0], evo = isEvoWorkspace()) => viewChannelSetting('colors',evo)?.[key] || fallback;

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function trackCountryKey(name) {
  return String(name ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,' ').trim();
}
const tracksByCountry = {
  at: ['Red Bull Ring'],
  au: ['Mount Panorama','Mount Panorama Circuit','Bathurst'],
  bh: ['Bahrain','Bahrain International','Bahrain International Circuit','Sakhir'],
  be: ['Spa','Spa-Francorchamps','Circuit de Spa-Francorchamps'],
  br: ['Interlagos','Autódromo José Carlos Pace','Autódromo de Interlagos'],
  de: ['Nürburgring','Nürburgring GP','Nürburgring 24h','Nürburgring Sprint',
    'Nürburgring Nordschleife','Nürburgring Touristenfahrten','Nordschleife','Nordschleife Touristenfahrten'],
  fr: ['Le Mans','Circuit de la Sarthe','Le Mans 24h','24 Heures du Mans','Mulsanne Circuit',
    'Paul Ricard','Circuit Paul Ricard','Le Castellet'],
  it: ['Monza','Autodromo Nazionale Monza','Autodromo Nazionale di Monza',
    'Imola','Autodromo Enzo e Dino Ferrari','Autodromo Internazionale Enzo e Dino Ferrari'],
  jp: ['Fuji','Fuji Speedway','Fuji International Speedway','Suzuka','Suzuka Circuit'],
  pt: ['Algarve','Algarve International Circuit','Autódromo Internacional do Algarve','Portimão','Portimão Circuit'],
  qa: ['Qatar','Lusail','Lusail International','Lusail International Circuit','Losail International Circuit'],
  es: ['Barcelona','Catalunya','Circuit de Barcelona','Circuit de Catalunya','Circuit de Barcelona-Catalunya'],
  gb: ['Silverstone','Silverstone Circuit','Silverstone International','Brands Hatch','Brands Hatch Circuit','Donington Park',
    'Oulton Park','Oulton Park Circuit','Oulton Park GP','Oulton Park International','Oulton Park Fosters','Oulton ParkFosters'],
  us: ['Sebring','Sebring International Raceway','COTA','Circuit of the Americas',
    'Daytona','Daytona International Speedway','Laguna Seca','WeatherTech Raceway Laguna Seca',
    'Road Atlanta','Michelin Raceway Road Atlanta','Long Beach','Grand Prix of Long Beach',
    'Streets of Long Beach','Streets of Long Beach Circuit','Watkins Glen','Watkins Glen International'],
  za: ['Kyalami','Kyalami Grand Prix','Kyalami Grand Prix Circuit'],
};
const trackCountryCodes = new Map(Object.entries(tracksByCountry).flatMap(([country,names]) =>
  names.map(name => [trackCountryKey(name),country])));
// Public-domain PNGs from Flagpedia, embedded for offline use on Windows.
const trackFlagImages = {
  at: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbAQMAAAA03l8tAAAABlBMVEXIEC7///94b0yLAAAAEklEQVQI12NgIAv8BwGSSbIAADA3LNT5TsD+AAAAAElFTkSuQmCC',
  au: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAMAAADImI+JAAAAdVBMVEUBIWn+/v8LKm8rRoLsS2lZa5sCI2rkACvAyNojP317jLGrtc2qtc3FzN1fc6FBWY/5w83ecIr+8vQRL3P5x9DY3ejU2OVeZpZLVIn709oYNndNZJacqcWLmrra3unVZ4Xy9Pj22uFEXJHIz94VM3XUZYPb3+rlcwqvAAAAz0lEQVQoz7WQyRKDIBBEB2STRHHfTdQs//+JQVxiSlNFDunLAPOomW4gycVnAHDi/KwLoyEJ4EjFgyQpXcBcY54C+IpmdAQNNmxavv8+C62sLyPEeVRGXTbelx72BF5BfqC16bpgB25lRnd6KucoKvuP0UaOdObT4CUkzEczNA3ItZheq2oxhKYUlMHmeNiK4ps3+7jXzFSN0W3g/jMgY5WSwS+i1BLcBrS4c6x+xrJpZGxDtgi1NpwSCAlls44rxG5vfEnxHozjvUFaw//0ApepC3HnUeodAAAAAElFTkSuQmCC',
  za: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbCAMAAAA5zj1cAAAAhFBMVEUAd0ngPDEAFIkAAAD///+/3dH/uBwUfEUIe0+8pyf8/vw3lHBhjzcxIwXU6ODwtB7iRjwNII+SxbHpcWmhoCyIYg6DXg7XmxfSmBYrjmd6uKCYoM/87Ovm6PP1v7vl7u7osiBJV6vzsa3d7edMijuLwaxIiTyEvaerstheRAo7SqT87+6ZeG5DAAAAyElEQVQ4y63T2RaCIBAG4IkhKsvM9t0W29///YIsRByQi/7r/3yHZQZAZR3x/ajlDRRZDflrElJsRmEAJbr1oCB6nW+ze4v4yYnCUiQa7XtQwLkw0IsTBcS4gp4dqCxiFR1zEv0UMV6Iw1WjGSdSFBFnQkxLtF3Pr1hFqaCOiXqL+DDu9AdRnTEPOGPgrSWX5AHvaP/MJmW1EH+9ezJGFe3poThVtOZxd2R0rAl3cKpo7oyTU0W9hZzfU9ZYlFzm4XRRLrWXk3kD8dcRLMX+MrkAAAAASUVORK5CYII=',
  be: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAjBAMAAAAUF1WdAAAAD1BMVEXvM0AAAAD92iX4oi2okRgdxzYaAAAAGUlEQVQoz2MQBAMRJTAwYICAUcFRwWEhCADCrTMjCu9IjwAAAABJRU5ErkJggg==',
  bh: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAYCAMAAAC/Wk/yAAAANlBMVEXaKRz52Nb98O/dOS3ysKvbLiH/+vn////odm7hU0n41NHfRjv75ePunJbqhn7voZvri4Tzt7OphiblAAAAaUlEQVQoz52TSw6AMAhES0tLsX7vf1kXJkY35OmsJ8ADJtmtqdcUyB7Ky2BGs9aRUdZCKh6e2IxNncKE4G8YQTB5c9RaK4SxeS8UJgL/Y6StOQxdz3UaZhR0QvwUOigMfdwPUYDhkjCuJ9MHCXu7EJvFAAAAAElFTkSuQmCC',
  br: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAcCAMAAAAkyw3kAAAAkFBMVEUAlED/ywAwJoEOlzwemjdQSI83oDHjxQZKpC2fthhGN3NAM3VZU5fywAjEmyQ/NYf5yQFoU101K4OVd0OvuRRzdKTSwQuOshx8ryFjqifCvQ+p0MFGP4y8w8q+0tKXrLjwyATrxwXltRC+lyhkXp+JdW12XlWkgji0uM+rqnXr8vDS593K4tmZflSJj7ROQ3x/jyqZAAAA70lEQVQ4y82T2RKCMAxFTaEKBSwUcQEUF9y3//87IwVxpEp9cbyPmTNZbpJO56/U7WphxghgZLRzVg9QPasFM20oZX9MOpmDFwaOE4QeLCbv08UAfUYKsT5AbKq5sY8ceQhJf6zyZIiNeawGmYeB4atThhxiPzsektku4i6SW8VQ0hOAtStE6kZZMkVyI2NPTpmDypOqMo2SLGVVdGA2QAchLtnLKWqAdemAins+eifzaaN0PUzICTYniurpWb2hwp6lQzjFjJzQnC5V9lSGr8ppXC5Wbwx/WeH1wwr1j+KLM9M/XPkKvs4r6D/Xz3QDO1IMs+uu/zEAAAAASUVORK5CYII=',
  de: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAYAgMAAAD16ldTAAAACVBMVEUAAADdAAD/zgDGIigcAAAAFUlEQVQY02NgoBEIhQPqMlfBAVWZANYST7G6bxb2AAAAAElFTkSuQmCC',
  es: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbCAMAAAA5zj1cAAAApVBMVEX6vQCtFRnBPxP3tgCkSRTxsQC9miCtkjL3ugDcdwrVkwndpwauUEi3k3ecLQyvGx01YomtXy3Zhha+gw+4LiCzn4jKeBKyYgjmoAOkXUK/RhC1kJmmKh+0oKCbYwN5OAWWHxSVi0HypQNcdGsDAgC9g1j6vgSWhnLfsSXCn169cE24eBuaNwzQaiOYagW8bxWIOhqoKhPLdq4yUHR+UgVZLWaBHkAs3esWAAAAk0lEQVQ4y+WTVxLDIAxESQwBAwb33tKc3sv9j5YbWJp8JvurNzsrzYpMkCI/BU6RIt9phqIcJSOpEGBu7c2WA+iXOWmbtTmTACh42PdelSgwp+d2nXdvTjuAc3X5vL6qJo4XQEZ9qd8PXaR7yDE5GFOf6XbNRrmB8cgcKaUraJm5z4NiE4RLH3FyIUaG6Pb85XN9AIg9CvrV7UGSAAAAAElFTkSuQmCC',
  fr: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbBAMAAAD8PtBdAAAAD1BMVEUAJlT////OESbvr7aqtsYrjF9NAAAAGUlEQVQoz2NgAAMWQTAwUgIDhlHBUUG8ggBpKyX5efKDZQAAAABJRU5ErkJggg==',
  gb: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAMAAADImI+JAAAANlBMVEX////w8vfyxcx8jbJCWpAOLHFVa5sBIWnIEC7WTGLnv8qAkLTheYpecqHx0digrMfz3+T21dqBS5WQAAAApUlEQVQoz8WTyxpFMAyEpyqOuhTv/7IntImmurAzC59kfsIIhA5wnn6iASMLgzbIT2Fk6joUaAUKBsiJm+kJ0iyuR1mQBam8Cex1dINkZ6EesSZwrR8JfdYWl7AcbCRw5ypytYmPpy6w3X6jL8HXL6PxOODgTPYEcnXmFe94cuBsdJzwpIFrRwK3WPkJLQqL2aUoUVisXjOvLizWWNyMVljrV0gz/wdhEi0lRIbcAAAAAElFTkSuQmCC',
  it: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbBAMAAAD8PtBdAAAAElBMVEXOKzcAkkb///+q28EBkkbvt7tlcfnnAAAAGUlEQVQoz2NwFAQBYSUwCGCAgFHBUUG8ggBTFC/I4rFoIQAAAABJRU5ErkJggg==',
  jp: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbCAMAAAA5zj1cAAAAOVBMVEW8AC3dfJPMPF7ILFHQTGvuvcjADzn////55urjkaXyzte9BTHqrbvDHEP++fr77/Hst8PmobHXZ4H4lhdsAAAAcUlEQVQ4y9XTuw6AIAyF4XKVclXf/2FNjDF0OMjgwj9/YWgLbZPRkjA4Zhc+YbB0Z8MYHp6efB7BmOgtRQyroQ6aCmEm0Q6hklBBqCXUEHoJPYRm9kUr4QkhS8gQttK70vBmHM1tRkyS/7me+Xtc+hdeTWcZDIhvaeAAAAAASUVORK5CYII=',
  pt: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAbCAMAAAA5zj1cAAAA3lBMVEX/AAAAZgDjeAn6AAAEYwDcogDtUwqbtwDmXhr5QT76fHz+/v62xOLf5PJ6pgC/zgCpvAD1LwCYswCjuADuYyutwwD6MC/1ZwDXxADjjADuSgDsAADllgDkqgDo3wDkswDvIwDZ1wDSqQBclgDopwDpxADoaxJ+rADcjwreTADrNwCKqwA1fgBRhgDM0gAZbQDq6gDrOgD8EhLvRAr22M3qk1L6OTbsfip4lMmZrNg7hADjFADRggDyBADkmDXcvzH0dFOTrhryRjl9jiS2ozbcXEvrMwAAWgDz9fry9PltbfP7AAAA0ElEQVQ4y+XTxxKCQBAEUNgl56CIAZUgihkQzDn//w95t8rBs/b5naZ7CPItxKf8MKRGEf4CDstl0+s47SLYNaj7KKqvexUYDjTuhuMY9zkvhOBkOg0ZIcsEJtzYGICKMbZ4UZJE3toiBoAGq3ElUZbFEkdXEQDH7ATNF8vlYo7ajg1AljXz/CnLD4unG1UA+gp11WeSNNMPnaAGQMo1zygVhBTtm806dEdFHVxOScLvWi5d0Iw2JI+9fq1RKep6paoaHbT0b9bjM/j/fuYzfAEwIRPN3DfXmAAAAABJRU5ErkJggg==',
  qa: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAQBAMAAACW+SCeAAAAKlBMVEX///+KFTiWLEzPnq3ly9OiRWH+/f2+fJH+/Pz8+PncuMPcucOxY3uwYXgli/3YAAAAQElEQVQY02NgAAE2d0VBJAAWY+CwxSLIMCsQi0ojQSwqWbCoZDPFptIZm0psTsIqiF27KbFOwu742djMtCHsJAAW/xQZyhbn1gAAAABJRU5ErkJggg==',
  us: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAVBAMAAADGNLEtAAAALVBMVEX////GU3LZjKGzGUINM2PsxtAYPWotT3hed5enma46WoBPa46zGkMkR3Jrgp+6ntXWAAAAiklEQVQY02Nwc0lJcQMSxghgw+CRVdaWkVXWooQEGFxaPLxKWjxcGJCBn1fJExAWRAJglUuAKlEEPdyXgA1A0e62LTu9bFt2CopF3iCh9LItKE5yX5tVe31tVgmq9pL0NLcy95RQJMAAdiUQo2ifCQUoKrECY0xgw6CEBWDXLogFYBfECrBahM1JAItMTcEiMDpsAAAAAElFTkSuQmCC',
};
const countryNames = new Intl.DisplayNames('en-AU',{type:'region'});
function trackCountryCode(track) {
  const name = trackCountryKey(track);
  if (/\b(?:barcelona|catalunya|catalonia)\b/.test(name)) return 'es';
  if (/\b(?:cota|circuit of the americas|watkins glen|indianapolis|indy road course|ims road course)\b/.test(name)) return 'us';
  if (/\b(?:lusail|losail)\b/.test(name)) return 'qa';
  const paulRicard = /\b(?:(?:circuit ?)?paul ?ricard|le ?castellet|circuit du castellet)\b/.test(name);
  return trackCountryCodes.get(paulRicard ? 'paul ricard' : name);
}
function trackCountryFlag(track, fallback) {
  const country = trackCountryCode(track) ?? trackCountryCode(fallback);
  if (!country) return;
  const flag = node('img',undefined,'track-country-flag');
  flag.src = 'data:image/png;base64,' + trackFlagImages[country];
  flag.alt = countryNames.of(country.toUpperCase());
  flag.dataset.tooltip = flag.alt;
  return flag;
}
function trackLayoutTitle(track, layout) {
  return layout && trackCountryKey(layout) !== trackCountryKey(track) ? track + ' · ' + layout : track;
}
function trackLabel(tag, text, venue) {
  const label = node(tag,text);
  const flag = trackCountryFlag(venue,text);
  if (flag) label.prepend(flag);
  return label;
}

function carNameKey(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
}
const carManufacturers = {
  abarth: ['Abarth','ABA'],
  adess: ['ADESS','ADE','ad25'],
  alfaromeo: ['Alfa Romeo','ALFA'],
  alpine: ['Alpine','ALP','a424'],
  astonmartin: ['Aston Martin','AM','valkyrie','vantage'],
  audi: ['Audi','AUD'],
  bmw: ['BMW','BMW','mhybridv8','m4lmgt3'],
  cadillac: ['Cadillac','CAD','vseriesr'],
  caterham: ['Caterham','CAT'],
  chevrolet: ['Chevrolet','CHEV','corvette','z06lmgt3','c8rgte'],
  dallara: ['Dallara','DAL'],
  duqueine: ['Duqueine','DUQ','d09'],
  ferrari: ['Ferrari','FER','499p','296lmgt3','488gte'],
  ford: ['Ford','FORD','mustang'],
  genesis: ['Genesis','GEN','gmr001'],
  ginetta: ['Ginetta','GIN','g61ltp325'],
  glickenhaus: ['Glickenhaus','SCG','scg007'],
  honda: ['Honda','HON'],
  hyundai: ['Hyundai','HYU'],
  isottafraschini: ['Isotta Fraschini','IF','tipo6'],
  ktm: ['KTM','KTM'],
  lamborghini: ['Lamborghini','LAM','huracan','sc63'],
  lancia: ['Lancia','LAN'],
  lexus: ['Lexus','LEX','rcflmgt3'],
  ligier: ['Ligier','LIG','jsp325','jsp320'],
  lotus: ['Lotus','LOT'],
  maserati: ['Maserati','MAS'],
  mazda: ['Mazda','MAZ'],
  mclaren: ['McLaren','MCL','720s'],
  mercedes: ['Mercedes-AMG','AMG','mercedes','amg'],
  mini: ['MINI','MINI'],
  nissan: ['Nissan','NIS','datsun'],
  oreca: ['ORECA','ORECA','07gibson'],
  peugeot: ['Peugeot','PEU','9x8'],
  porsche: ['Porsche','POR','963','911'],
  renault: ['Renault','REN'],
  toyota: ['Toyota','TOY','gr010','tr010'],
  vanwall: ['Vanwall','VAN','vandervell'],
  volkswagen: ['Volkswagen','VW','vw'],
};
const manufacturerPrefixes = Object.entries(carManufacturers).flatMap(([id,[name,,...aliases]]) =>
  [name,...aliases].map(alias => [carNameKey(alias),id]));
// Rasterised marks from Simple Icons (CC0); the Lexus emblem is from Wikimedia Commons (Lexus Logo.svg).
// The ADESS, Duqueine, Ginetta and Ligier marks are from the manufacturers' websites.
const manufacturerBadgeImages = {
  adess: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAhCAYAAABpwa0hAAADJklEQVR42t2Zy2sUQRDGfzPpNRrBt6ARozcDkYCgomA8iRIlXgRFPCgi3vTgv5CL6EkRL/4D5uBFxZugiA8EvQg5KIKPgyiIGDHJmp0pD1ZDs+5u98Qk02PBMMPsvOqrr76q6k1EhEBLAHtxL7AH2KnHPfp7jGa/qw58B6adc2IKOr8EuAAcBwb4DywEgNRx/hYwbNED8ogjP2cAWGfPqfO/9L4U6Ko6AxKPBrjUHwf69FwSAFjZOT8nDLAP2wdsnq+PiDkFEs3zMxpVUep3shngW8B18xX95QVSu2E84pcBW4DdTWWwFeUTvX4YeAosUvAWyvFMy/FdYIe+O/V870sfADkwAqwFGh2QtcA8Ae7r8WQJDKgrA0NtxnRAtAEsBY4E5LVNjau6TxYw+q5Y1wqmnjEeERsEdunD25W8XH97rdHPnd5hIU1m8U4xnoe54teOAZk6PAZMAIuVPWkJDDBFb+wEwErgsIf6udLuI3BFwchKrGo/CmpASwCMRvAEsMqjpolzz6iqcF6C44kTjP4ivUhzJ2i7PAPcBg541L+qZlP6mWlT+weBIUfgQiyLxLm0SCdqWuQ0mvs9jsCFWCUHI9OCGj3A6cC2N6aRWJwUnhUDbO0+CGwoID6VHolNCyU95US2y4P2JPBW+36JgAEpsEl7kUIAdGm+D2jn56ORBeA6cFFfWKYI2uB1Azd1eMtD9Ms01cwRYLU2EzUP0j+Ba8DXyBidF70hdQafowGKbqn+CHhf0tzfrhXuLtqzuAzYDmwLoI5lwA2HOXkkAORFtSh1nDobcL0VxnfA4wiE75+Bs6WvF9gf0EPbSN8BPs8m5yJqhQGmLADHgDUeZ+y4Wdc5odKR131/qiXskBPhxLNGMA48dOaGKgOwLtWhZ69n1cedFMecmbvqGiAGOK+Od+r9rbpm2mjE6nyqXWkWOA8kKfDFoXPuUN2WlYbT818CPlDOml/IIDQFvNFvbbTw5+9NRPpE5IF0tgkRuSwiNRFJdCOyLdX9VhF5JYFmV4RWACdVCzbqSDwNfAJeAPeA501NR6ziJsB6XdIb4s9fesvapfdv1BSkbQG0pb4AAAAASUVORK5CYII=',
  duqueine: 'iVBORw0KGgoAAAANSUhEUgAAACwAAAAwCAYAAABqkJjhAAAIYUlEQVR42rWae7DVVRXHP79z7uWlECivEuKlQT6miAnUCopxegwPE0RJmizNFBzL0sSakowZH5UWRZMSOGpohGNUNGGao2lmpWI1mGlwEUERkURely733G9/8N202NxzOPdie2bP/v32b++11157re9aa59TSCKUAii5beXQ0ggc6zoAeCvQD+gD9AC6A72Asse3ADuBZmA3sA14Bdji+rprpZ21GgABbW73M2iGE6NxYhdgGHAi8G5gpJ8HAb0950jKPmA78CLwLLAeeBpY4+cosHJivJBUhB10ASYAU4EPASe1s9A2L7QFWAdsAv5tKba4/Y8l1N2n0hU42qcxEBjqtrdrXv4KPAysBB4zPYAiSbgMXAJcALwnTHwJeAZ4CHgB+BfQBOwJRDpbugI9geOB4cAIC+tEq1pk/jbgFmAfkrpKWqb/lc2SfihpiqRjJFGjliQ1tFPLru31lw5Ds6+kMyX9yLyk8nNJPZB0uTsqkm6WNDAjUEhq9IIlL1q4lrOW0BKYK0JN/YXbxrChfDMDJN0gaZ95vBJJT5vZ26vsuDiMRN7s2t56i8zjUyXgGCPEIhvKT4AngDusXwLmA5ONDEvcD3CNrXqRoa0BWGyDGg782OOuAh4H7jSNm4FTgNHArR4zHrjO693k8YvN221u+5SCcu+0RU8DfmMLX2mDnAi8y32fBt4CfBH4ArAAGOeFG4BzLYSBwEwzeIYZ+Z3b6YbMfsDngOu9wcnm5Rzj88OGs2b3qyFzGhiibjQS7DMc7QRedd8Oj5sJfM9SfMkn0w94A9hqHG0ONIcCJ/t9u1GmC/APQ+iZhskEnYONHMmJHGC4NfMs/YDve4HVZnArMDvg8lrgbuDrwF7gLGAZ8DKwy1LvaSiUvWJhRpIaNtgr7vbmm/wM0D/Qin5CJUsNS7LFzA4EngemePCV1usTgBmW4g+Ab/rbafZOAs4zxu7yM97M3+0lS8bUddb/X3hjk4F7PH4hsAEY4vcebpuR9Kgh4+wOWHKCt/T+UUkja4yth16t79PM4+8bLHos1eSeU0yRAo8UaxACEtw3CHjO+jbU+rzHLrvFYxsDvUqIDQgxTAq6KiF4KptGX79vbXDwERmutBM9Kes7wZY+1s8DgNeAd4bxq4H7retrAnNktKJwaOc7FgrACw3WHxwy1ipJ+fs63lgL3GtDSpY/1vB3OvApYIzh7w5gngOmcpVwslbp73YDkqZaP35Zp2cr16nn4+1WU2mSNKGDNJJu32sa05A0QtIeSRsk9aqT6VIWR6TYoIuk7tnYayS1esHdkj5cJ9OJh17mrVnSyJJ1eKOBun/mRKqpRjIehVbG3muBbja0wn1lG2J3YLnxvBJ0uto62C+83ca8oWRv9owHnFIHwwrfuwAfCSiyzTo8x3SH+DllGLvt1pcYq2utlfpHuX0W2Jt2+IjbU+swgJ5mOm12tuOLZOWrgLl+nmrQr5jR5JzGARd6Tukw673P7R/2i2u/npxuHfuj49KihgFcbENN/VdL2iLpaOvlYIeCkyWtkNQWdDiW5yX1yeLk9uLwxzz+A5IOMHyUpJcdKI+o4n2SkcxyDJ0C7okmeJW/v80GslTSWn9rDUixRNJOv59aZa30PsQ8bbZAiIwsMZFLq1hxksJASTskTQrfmkz0bEl/Mp1bJO3yc5ulvlfSWEmjJJ1RA40a3F7o+UsTT/Hjx/3xvhrHlHZ+n6R/ShouabSkp7Lj/pKkSzLptobcrF78Xek5M9JGouR6W0otkk6qcVSF9SlJLpZWJ5BI+nLGaMXtK040qyWkqe8dPpFXretIKkq2+LJd60+NnzOrQE5CgkeBScAK4GdOgTbb4rs5hZqUQWDJ8wfYZVeqQFrqO9fQt9zZRxk4xKBGW8k3STo2ZLa5Hl9q622StFHSdZJutQSXSbozk66y91nBM+Z2Uti7rfepvDfyGKOnkq+KVgHHAbPakRBOOBc6wBnmSGpKCFPHAH+r4cl0QFr7MTmOSSc+w6HqA04cUth50ODE2AK3lzmFaXM60wacD1zktKrNtdXOpGsIBTc6tYrpTVojXTQuCQ6nFMYe5SwG4LuZsKCKUa3y0V0dYKaQ9LiPKT/q16wWqVwu6bnMMCuur0s6TtIa93/SazS6/bz7HzI/BxlmqUrMO99SuMKBR8XHPypIAyeg9wO/9vES8sMdITtpCyqy0Hdo3/a92SLfp1Wsil/x8zzPO9gwa8BKciR3+f14SW+4L10dLQ7zlgaJzg0SjuUuQ1qrpAftPCqSrjCN2zNHcQjsVWO4cEywxQTO8bfVXqDF/Y9IGiZpumPqNtcJkh7w2GZJT0j6bFhjgeePNzI1SvqYx281zaJehiPMnW/Cm3yT+Rm/twRHsD2T+oNerLukMZJODnCYbGGCx94Q3P16911cK8CvJxW6x4R+6/e7wxFXsiN/0el+UYVeDGr+IumrHvsrz18Rshg6ynBSjf4h6rre3+ZZ6qk0e2PDM90rBTrVbOVa01hv9Kh5T0GdCef7nY9J0mUhjBznEHFkBy9OEoTNNs29kj5YT65XT+aah3qtATtziZU6QG+6GZUju7qy6XqvpspBFeQA/BPu61pn2l4EZs8KQfy8jqT+HbkVTwS/FZDigkzfa81P0j/PECj/REH2k8ObwnC+6E2Zk6h1yRL75gZk+U6dm+00w7mkvxFQYpGknhnWxrG9nDKlMr+jku0sw7mk5xjSJOnPRo18/GmSngzwN6czkj0ShnNJT5S0zgztkPQ1Sd3s6eYF41rnsZ2S7JEynOvnYEnLw5E/6asAhSxkUAcvAv8vDOcMXOSLu1Q2ZkFP+UjXK7K/H3S2lMKF4AD/HCbHvptDptF2pAv9F3IG1F03r2tbAAAAAElFTkSuQmCC',
  ginetta: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAqCAYAAAADBl3iAAAE3ElEQVR42uWaW4gcRRSGv+6dXUWM8W4uSxTEiIuKgsoiXgiIeHuJkUgSL3kQAkoIqKC+6IP7YFSCDyqIoogikkRN8IYGEwPe3oKuESX4osRV4kpI0DW7O/374Ckpxumu6pnunYUpOPRQdF3Of/5zqa5JJF0LJPRnyxrAGmA90OwzIAQMJpLOBnYB5/UhA/YnkjAGvAxkQNoHlgeYBG5NJKXAELATuL4PQHD6PQBscQBkwFXA+8ACezGJQFLzJG64fSSRyn8ArAKmU6/zM+Alm0QRiyY2LpkHkpZQ/iDwIPA3gIsBqSm9GNgDLI9whUngL2AgErC6WgLMACcCp+SwUt679wCvmG5ZowWdX4DNxoQQknuBDcBgDwFIbD+nAdvtWdReNXEG/48Bvs8PATuAG3JY4AZMAbcD782DGHAucKftt5UBMh2OAa+ZCyTtAHCukAGjwEcFAdEBMw5cB/zuWaOXTCjd0hzFvgJeLAiIqVWOF1k6ybys0Atx+w7J/wJlKwN8FiwyP18ecIUjwE3AF97YkLXmKnUqFJ/aAeCDcLdViORkBAfMbuAWl1p6nBXK+U4OAH5AfAe4sSAtuv6NwLMRLBi2lFXn4UtAAzgMTHQCgM+CK4CPgZMCAXECWAH8kAOC61sJPA9M1+QOTqFp4K6ga0oqktSeT+rf1lT75vpfl5TYuKRlrsRkgaRdqr89I2nAW7etjjEAJJIWS/quAITM+qclrWoBrx2go5IOS5o1aVYgmc0lSV9KOtkDnk4B8Dd9h7dYEQv2SzrLY0LefE8FWFW2ZSZ/SlpRYITSADhFjpP0bqQrbA6wIJG0RNL3tumZgHVjmntvLFb5WAD8yS6X9IeHdp4rHJF0dYQrrK/I+k2P+gtDfu9LURbIywpPAA9FpMU9VhtMtakN/DT7AnCl1eppTiFzvh26iqL+UeBmO9bHFGRRWaAddRcFAqLfvymCjidIWiZpqaRhk6XWd7qke81FlMM6t9ZjZahf1gVaqbvOi955m8okHZR0QScbMxn2wC5S/lNLr9HU7xQAt0BD0o5IFrxh+TjN2ZxfN7jfAxZ0twdSb2bpdLRTkOnAKm6RyyID4oyk1SU2OGDPTS1sygP44S4Y1hEA/mJjkSz41mJHiKJ+oVQErpt3t8WQ0tTvFgC34BmSxiNB2BKwlJtzoaTPI6h/yFjYsfW7AcBfdE0gILoNH5V0TURt8LSNmw0Aen+3yncLgLPYoKS3I1mw16J1a0B0SqyUdCzC7z+UdHxBYJ0TAPyNXyJpssBniyznnudIOlAApOv7TdLFVVi/CgDKBsRM0oSkES/ip5KGJG2LZNHGqpSvCgDnCmdK+jpSia1WSzRsjvsix+20+qBr6lcJgG+N1Ra8ssCRNZO01kt5k4F6wlWVI1Vav0oAXAU3GKje/P5xSRdK+iTy/Q1VK1/2NBh7WrzU/nBxasQt80/AErtfTApOlm8Ba4HZmE/d3VyMVHHvvg94LvKWeZl9vU0Ct7mP2EfOyj+51/FHiMQ+j38TcS4PndmbwKPAgVJn/B4CkBkAh4DHjbJFVksDbNrWeps7Vxcj3TLAyZvAbSX/duNud3+2e4Yf67J+XS4gj75j5sOpsSELSNPGT5nf16p8XQzwmSC7OB2xe8M0ArxB4FdgqwdIbe0fKzEuK9vlZjoAAAAASUVORK5CYII=',
  ligier: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAaCAYAAAAHfFpPAAAE+ElEQVR42tWZbYgWVRTHfzPz7K6ua7K1sFlYUZhJpRVKaUkvVAZKUJIJbVkZhmQfCvIlstYK3/pQRqRQWqYrJoZkL1iQ2ZeUygpLTS03E7PSzFUR1H3896H/1HV6ZnejL+OFYZ65c8499/zvuWf+5z6RJE6xVg0MB0YCA4AGIAIOA9uBNcAqYLflE6CcN1hUIAAiQEAj0M+/jwEHgB1ACRgH3AvUA1uBzcDPwHH39QMGA6cDHwJPGZTINv7lbKlAK5tO7iDwI3AmcAHQB7jBq90b+BK4C1jfwVjDgCnARmA20JwBObAqFf26U1K7pGclNUn6QNJhSXskLZR0u6TGHN1bJP0m6V1JJUmRr79liup0yfdx+qvdlnl/maT5+qf9KmmxpFsl1WRkGyRtk7Taz0kIQhGdj32/3M6N8XNVdvKSzpX0sk5umyQ9asdDEP6QNCMAobAApGG6xc6lzmdBSoLnqyV9ngFil6TJkuotM9T9gzx+XEQAUqfukbRfUvcKq54HRA9JC+zk0QCI7R4PSa9KWhdGWoh6qQNDlfZoHOh1diVd1KvytVVScyCXdDJ+TWBjmh0/7ittyyUNk3RA0sAUhKImwb7/M39MtdPtksq+S1KrAZhqcKsiSRFwETAVmAtsAGLgRA5RKQEv+hu7BHgaOM9sK6rwbU+AX4BJwAxgG7DSevW2lcqmNg4BpwFfAIuA521XGVIT2W4bsBeY5ucysBC4z7+T4I5J0nAgSZnga2ZYZwF7cgBI3HczsBoYZdY1BWjJAaDdE//awK4F7jbBaQZe8JghQUnH6Gb5T4HJwFHPKwkAKANVwMNmhpcE8+5mu33dF1tH/v0cMKlk2jjaSO8BajxwXGE1BTxi+rkGeB1YATR1wMpqPPlVXqX3gG/9rq4CQ0snuBdYDjxgJ9NVPGj5WqCnxweYFQAu4IijbmUmiiMD8hhQVzKtrHZI4snmtT7AjcATwDVAD4ddXlvvyY9wyM0EBpnmLrBTcWb1y3ZuN3Al8IqjZ6cjZ6BlN3v8nub8S63fHkRJVSf0+2gJeNKozaxULLivG/A4cL8HXwa85clPz+ilCNfagQe9vaqdM96wXsl7PcrYilzczAbedEE0OLAxxu96A5uCbZS2FNBewJyMLyeCOU4Hmkvev92tUMn52KXmft+bgV3OAxu8AlGFouYI8JK3yAQb3OdiZqMTYF1O0mx1aO8AJrq/2qu7DPjEITzUCbAliNzYcvOcnNP9HybB9+1HUtTPYH8Tm5CnZMlSR6RoVuYzWPbzZkm/myHGkqroIpFJSVISGEn+g17cRb2UCH1nIhRLqs6hy9l5pe9m2NljwfdfZolXmQdcXFQilDrSJKlNUm3AHDtb9V6Sllagwt9IGmWZxZLWVqLCRSuGYofr/C4WQzdJ2pgphrZLmiipzjLXuX9AkYuhkM5e6gk3ZcrhUPZCSYsyjn8mabyknoFco6RD3laFL4fDA5GxduqOzPshkloCp3dKmifp2gqJs7drgLdPlQOR7DXaTs6RNEHSx84P30ua62Ov+hzdkc76K4KwPymfFOlUmIDDn+265HyfEg8BrgDOAdYBDwFf5ejHwPWuH4YCz5g4VTwZLuKx+Bk+3i6bTLUBP5nWjgXGm0r/AGzxu2PW62+q3AN4x9Vna6YQKuz/Al1tsY/JRzgqGszwDrsi/MiF176u/DHyJ+gZy+r6/hT5AAAAAElFTkSuQmCC',
  alfaromeo: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAAHrUlEQVRogb3aeYxdVR0H8M9Mh0ppcWHKtFAKtZS2LC0aJcpSWyomyqIgECyLg1s1KktAAeMfIEJEFFFcglIXxIhpwBg1FlKgRCCKCkiAChRBFClIQVAooMD4x/c85vb2vTtvOsVvcvLuved3zv39zm89574emwdTsRhvwVzMRD+2Kv3r8Tjux934LVbhkbG+uGcMY/txDI7DNFyHG3FPaf/Es4V2ArbBbBFwP+yPh3AZfiwC/l+wA74qq3cx9mlDMwVHVtrebWh6RJBv41FcKAvximELnIGHcaasaCfMxRM4vbQ1WFTrXyxaVH4/h7U4rbxrs2IO/iiq3q4L+l2wDkvxUdyFg0rf8bIIl5bnJ1fGTcNy3CbmtllwOP6O95X7KfgmjmgYM1M0sBTniAbGlb6fY0m5nlD6dq2NP1aEPGyMvPsY/iwaaGGROOsq/FR7jbwGH6/cf8Dwii7FVdge2+JBiV7EL44t17tJ1Fo6FubvErWOl9WCN+NqnI3VhaadEBNFW1MwqdZ3vITSB/HF8mwcvoshiVAkYKzeFCEOl5Wfhl6x/SNL3554Ep9En+FQvLM47Iry0j9gJa4p13eL4J8RH6miDz/CTbgV8yp9O4gmDu2W+Tli8y2z+YZEiNYq744fVOj3L4yukpWaUenrrf3OFKe+RvLGAeX568p7JuEBDOJLEqYniDk9bGPBN8J4iTYthz0Lv8J8WZlJEuJ6xDSuFJVf0mG+c8qcZ+JNeG+lb34R/GfiD0QTa/BD8ZOHxE9I0rzVCCH2DFxeud8b/8C9mFV5vkBi9lBp3+ow3wk4r9L2q/XPLeMfNWz3xBzXtaFfjk93Yn6aqKnukPMLs63VOwh/qzBfF2Br7NvhHb14h/jTUbiiMsdzhsPm2ZLQWlgs9VYnHpHy4MwOL54tdrqfOOg7GwQYhwvwwdocW0m5MNTQnhZN9IqZzilCPoWLyjyfL/NvgH6pberlQY/YYisk3inqndcgAOwkWjsQL4zAdLX9Xsx1+/K+Z8ThT5UItSMmF177VXCCeDyJy+8p1++WYovY32C57iRAn/jQ18vzn0hAWFlpNzYI8AJOKeOIMx8spcURWFaef0fCuL7y4P04SVZ8Nc6XeL1lEWahZNdLNaOvrNLEcj9FgsAtFZrxEhx6bYxxEkYXYi8J39/HhwtfrYR4Gb4sodd2Evere4O+Muiscn+1DUvikUxomiS7xeKc3ZrQEE6UbH9NmetivK02f4+Y6ECf1DaryuAWXhA1Pi2JaRv8RvdYgnPFhk/sQLOXLFIdj0nmHhInPgnPi1YnScgdwvVK6P2a1D0K0VGSoFaXZ5/CJ2ovadLAa3G04eqzExbZePVfMpzUTsBny/V82bE9XfghxeKFxDwWYUC8+3tSB00uhL/EG0chQB3HiRM+34bhelteGTfLsBktk2AwSYrHyWKeK3oL4RpZ/Sdwe5F0XWWiOxoYbMI5EkneIM7bhIdtuLm5Two5khzvKnxdJxpZU3jzuOFS+dViPg9I1Bkv/vBErT1lw5V7rtb/iCS9F4286kOFuXY7sDsK8ydL8tpayvB5khjXEUerokdi8bskWYwmgrTaTWK/TULeL6X3h3Qu0FaKFrbEteIjyyr9z/S1GTSEr5Tr/jb93eDf4sxVXIFf1549V579t8M8L1Xo3i6rvr5K0Fc6Jxg+w6kz8qzhiNRCq0Zv4TH8tXK/vs2YY0qr4z+Sb77Qpq9fzLU6bwsvC3Of5vOYe2ys4m6i0EQRqluzO6rNHHc28DUda3qLAE1HGGuwR0N/JzyDQ6T07gan1+53lmzbCbOxpk9WeK5k43a4TiLKbV0yUsXtZe4jZC9d39wfZFj7M2p9Cxt4Uua9p1fCUn3nU8WVcoqwqRgn8XpX2RNXW9XR76+NGxTH74QFSnkzVZJI00HvVUZXzLXwKtljd+MD1VOH3TWvfq/kmoHWg99p1sICKTlGK8DRXTD+rA0zMPxCwmYnLFRWv5UHLpOa5cYOA26Q4/JBI+8JqphRuT5faqwqnixzV531YMn+1zbMe5ycI72MfilTmxLXgKT2WbrXwAEVmvWGs/CDckpRT6Q7SbCY0sDHtp14vVB2QE3Yx8ib+jou0dl8TqnQDeBmG1e+dZwru7GNME1UOdJHhgM1H6u0wyKpjc6Tk+1/lXErSv+O4oeHjDDP9MLj1E4Ep9mwJu+EfSVydStAHYNl3EUSfW4z8sqTkH5qE8EWcnx3bBNRwYDU+i/qfLTYCUvEJ24uTDXZfAuDcjgw4teb2bK6u41EWLCnnJ9eL1vTmQ20uxaatRJl9m+grWJe4WnWSIQtHCaZcYeRCCuYKSa4An8STa4Uwe6UTctVUvN0zYjY/V/kjGpUWCoRZzRCVDFRnG2q4XOi0WK6LMZHNnG8paKJbs1pc2IPWflNZr6FQ8X+2m1GXikMlneO2mw6YRex6eVe2Y/R0yUq3WJ0ftIVtpCPC2vliHtyM/mosK1k2LUS5zf7h+4qtpNN/yNySrzApv3noleqymVS21ygIcN2wlj/7LFEkt4Mqd9vkK+R90r12jqymSgfSObITmqBlBcPSFV5uRR5o8ZYBKhiQJLSW4XB14tZVP9u85gwXP27zT/G+uL/ARk2U9GFtj4mAAAAAElFTkSuQmCC',
  audi: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAADrUlEQVRoge3Xy29VVRQG8F8LCkUKiBSDjyqgMYgTKeIjGIRI/AMUDTrxEZ9DJcaJcWqc+RgZJyo1gehIrSgMNRSC9YGFRCVKixrxEV6Vlkqvg71O7u3pOeeq4/MlN+vuu7+19l5r77X2utSoUaNGjRo1atSoUeN/oqNi7lKsxHz8jm9wroA3G6uDfxZH8HOJzcuxAl34FcP4u4B3IW7AEpzB9zhe7UpCB7ZiP6bQaPmcwXZcH9xr8AZO5XgNfI1HMSscfAwHC3inwsbKsLka/RjL8aawD/fJBb11cAl2YlOMvwtHxnAZ1mORdAr9YWxeOPYZjmIu1kT0YDDkLSEPYggT6A2b8/EXduABKfon8Sl+ivl1ETDYE2v/2epId0uEhnC7mejC09I1aYQjz4duHmtj81kE94ZjeXSHjXPBOxtrdBVwN+BLzROetm5/TAyUKGfow6TmsW4s4XXgoxYHBipsbtK8rpOKHc0wD7uC+3b2401h4KjiaLZiTyi/H/LzEt5dMT+MQ/F9cwn3i5h/N+TuNntYgNHYcx+8FoqPt1FcHryjmIMDMe4r4O6MubuxJb7vKOCtjbl96JSqTSPWqsKTwXsFDoc3S9ooPRRKL8b4uRg/U8A9Lt3nOVJij0tlM49tYePZGL8U4wfb7GVp8IY7cQX+kGp9FXpDHs7JK3O8uejBD1K1GcePsejcf2mzVzWOS1WotzN+qHrQMjRCduZko4TXarOjDbedzSJ0YKpTSojFUtSqMBryupw8luNNSBG6Wop4F66SrtBEjjtSYnNUNZbi4mztVyWPn2ijtFzKlRHTk7io7O2IuXtwr/Ik7ou5/ZpJPKV9Ej8Vei9nRqYkrxe2Udwdih+EPFDC22xmGb2zhDsU8++F/KTNHhZJkZ/SErztobxLeizKsMb0h+yOCu6A5kP2YQVvo+kP2Y0V3IvwcXDfap3olp7nhvRcbyhR3mZmK7GggLtOqu2ZA4NSzc9jIV4ws5UoCuLGlj1+JfVI0yrFYumeZkd9RLqbp6VSuz42O4F3NJu5ManxGpGStk+zY90b8taQh6QrMy4l9m0RmKyZu1/Kr5NSg3hMCu7NUhtOumJb5Zq5DB2xsUGcN72lPY03sSq4K/A6TuR42Sk+LLXTs/CIZiPW+jkRNrKkXSVdjTM53vkIxhYV7XQePbhWOqrfpD80kwW82bHwMimSR/BLic1lUu8/LziHYnN5XCC15D3hzLfaP7Q1atSoUaNGjRo1atT4b/gHzwQmj4Y9rxwAAAAASUVORK5CYII=',
  honda: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAAFMklEQVRoge2ZS2heRRTHf7nNo7aa5Etta0SD1BqilRZsqa1taKyL2oUIKqKIpQh148KNFNQuVHAliAZciKAI6kIXvhAXJYpiiRpQkPrAaLQPm7Tm2aa2NUk/F+eMM5nO3Lnf18+V+cNl7p2Z85rHmTPnwgIW8P9GXRX924FWoKTlEqAFyLRPSctFQLO+nwTm9H1Cyzmt/0vrJrUcAcq1MOBKoBvYAqwBOoCrgaaizKvEOeAIcBj4HjgAfAH8EeocMuAu4DFgs1N3CvgFGAJ+BYaBcWBMy7+B01qCjGYZmFEZ9Vq2ansTMnNNQJs+y5BBWwVcC6wGljo69APPAe/GLL8U+EAFl4Gfgb3I6GfI0rge2BBjUANsUBklZAmuBfYBvzt6vc98wwBoQKaqDMyq4vVO+30OgzKynGqNDk/GPU5bE/AMcF7bPvf04ymHcHeA+Q6P+b211FzhD9JtgT6POu37TOVSYEor34swv9lj/nyttHbQ68m4KdKvT9snkX3ELodoW4So02PeXyutHQx4MlZF+t3h9Lkf4CX9mMD6ch8rPOZnqa07XYJ4MFdGW6Rvk8ovAy9mwDptOIhskhAmA0xiU1wNNiKOxKCMLOsQzgE/6vu6DFipHyM5Aoyfd7G1QiXzsMX7nsKe3CEc1rI9wx73MYsN/FnoLqZbIWz2vn1ZPoa1bMmQAwzktM3DhPe9lfieqQR1wCavLmXAmJbNGdCoH5XOQAm4MaleGl1IGOFiPEFzRstFGTYeSs1AaFRibrcS3BKoSw2m2Y/lDLsMZhNE/hIC6EnQFEGIR2oGjLcsZ1jFGyOdDUIz0MPF74PtgbrUDBiXO5thpyNlQGgG2pCIsVp0ISF0EVkuzCF6KgOm9aMh0tkg5hlCI1gUMdqUAUbXadeAVGgQY7ojQZeHGG3KjRoDTrsGLE4QxQzYjsRKlaIE3F6hLAOj63SGXKzBhhQxjEXq64E9CdoQHiK+72KyDK7Q8mSGPZZDm6ko073AVQl6FyuBx6uUBVbX4Qw45lVWw7QZuWh0JXiA3C36uPD0LSoLHAPqsQa0J4jGkTA3lorpBL5DLt2fAcexN71WYDlyct9JvsOYJb2JjQHHQNIo5hLRHKNQTDD/0vFfPMcTOrQ4fXdmwGDAshhGE+21QNHlAzBYjySqzNK4DvgpwXx1QsAo8CVwFOsO25Cs3ibiV0VXRh46tZxB8kWA3HDKwBMJ4o/In/6XyV/flwCvJXjEMiMGT2q/H8AGYt9quT5BnLeEhoBHkDtrDGeAh4FDOX1SM2B0/AasAQNabiM/usxj/gLpkBxk6nurlFGHvcoOgFW2T8tlSBKrUubngXdy6Hy8RTwD8mcOXQ9wub7vB2vA19gT+cEcBjEDDpCf1fAxAnwVacu7zJiQZRBvD8wBr+r7bsRjhBDbA/tzhMYQo4kNUgdyZgG8EuqwAntQ9REOtG4l7Dn8tEgRdEd4hdI1jcAn2j5CzoH7ADaF3ceFM7E2IHASL9VdEA1IIsHnd4PXrwP4VNvmkNzov/AFv4nE2r1InH8QeB14A3Fbg0je3vxRaUP2ThHv42MGeBoZpGnghPIaUr3WI/txF3CZGrsH+NBlEgvMrgGeBe7GHkzTyMY5osJGvWeW+Zdx85vJoNWRZ34vNSOxTSsSjptfTGuwf2HOAm8jB9hRX9HUX8oSsBPJ3WxUw5YnaC4WJ4DfEM/YD3xMTnRa6W9WkHCgAxm1Fn3Mr9XF2g6yxk3a0v0B6CaKJ5FZm9L3Q9is2wIWsIAC+AeTqH5qNAuqLwAAAABJRU5ErkJggg==',
  hyundai: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAADuklEQVRoge3YW4ydUxQH8N90OkV1St3KAwkeFHGr1CUiMS4ZkkqUusUDETQuLw0SFBGEJ4nEm2QUjx5E0ic8yLhGlLi1bm2GBkGrTTutttPOHA9rH+fMmX3O952Tpl6+f7JzvnPO3mv919p7rb3WR4UKFSpUqFChQs/oO4CyZuE4zMMRGEzPsBPj2J6e/8LUgVDaqwHzMYRzcDoW4TQcVnL9bvyA77EeX+M97OiWSDcGnI1rMYyLMbtg/kZ8KnamH0eKHTkJCzPr9+NjvI01+KYLbm0xgFvwIWpp7MH7eAbXieNQaxmrdHZOP07GMjyFd/BPi4wPcHPi0BPxB/B7E+m3ksC5TfNWZMi/3ItCcfyuxliLvN9wv+Id/w+L8W1avA3P44TMvCXCsGZle3B8jwbA5SIOWp1SE3FyXpGAezAhMsQIjm4z73BsyChZ3SPxQ/CciINWmRtETNSwF3e1E/KIhteHCxS+lFFUwxU9kF8mMlJOXg3L07zbRQqu4eFWITcKr/8pUmInXITJjKLtyp/TWVhqenLIjTER8HVcIO6TqSbDHIWt4uhcWqC4D5+0UfZTCeKDIvC/KyBeHyszMoaTAX+L1OyJNHmkBIHbOijbLR8zc3AVXtM4AmXGZhFrObyhka59kb4sLiA/F5sKlH4lEsFNwntvii0vS7p5PNqBy5I0Z62kYD8OLTCgvlMHY2wV5Uo79GOfVHqMpy+zOiyYn4QeLAMe78CFcPb+ugGfp0Xnd1iwqkciO8QxWimyxt3imHVa84vpt30O9SP0mWRtTQRGDvOwpQvS43hF3AlzMvKOMfMGbx63FpCHV9Pcx2CBSElT8hfYgyWJrxMBPFiCwMY2Mj5SXCEPiSO/RUqjcEMyYFxcFnX04+cC4qO4poTiOgbkM9OkOBqdcFYiPiVu8Gl4KAnaiTvSb8s7EF8v+oNucWUbeS8WrFuqUejlLjhwpyiYaqKAyhVs+0QvkDvfZbA6I/NH7QN3IV4XXt+r4dy2OFeUru2yylCPxImyvDWAd8tnwBPxgobXvxQtbCnMxn2imWhWNiaajrK9bytGzHTKiqb/B0W5skbUZjX8int10dA0Y0CUBaNmeu1dPI3rcYrpVWMr+vBkhvwfIhifFZXpRNN/o6JK7thSdtPUn6nR1F+SETyZCG3CLtFX1BuUC3FqgfwJ05v6dWVI9fpaZRCXiTcVZ4geYpHiG7SOXfKvVXZ2S+RAvtjqw7Hi5l6QPuuX2rggty19bhY7U6FChQoVKlSo8H/iX3zV1I3kGdROAAAAAElFTkSuQmCC',
  ktm: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAACH0lEQVRoge3WzYtOURzA8c+8lFFKUSxGCYmUWFB2rJCkibz8BTY2VrJhI4qNZkMhLzum2VlII4kQk5pSspC3zDA1FMI0xjwW95ncue659z7Tw2bOt87invM95/c75zn3dx8ikUgkEolEIpHITKVlGnNWoKvZieRwG/3/YuFzqP2HtrlKMu3T2MArnCxxtmF1YOwCPlaI86iRpJpJO97JP9UhtDUzWGtO375A8Bp2pLz9GEuNjWCT5PQ7A/Gu4Vfq+UQgTl/K6UBPwHuTF+R+QH4tOb0OXMqMPcWS+vzrBQewoULyNRyrO/Nwr8C7mk1+bYF8CIvwONN/A3Pr8zsxHpj/1p+qV5R8DduxFM9LvIPZDVwMiKPYhQ+Z/m5T7/SRgmCn6s7xkqQmJNdwuMTL/qLm43tA/ISfmb4zmc23SipUKNg6SfUqS2oM3yp4o5iVTuBwhUnp9hUrU/O3FLgvKpx8o+1BOvk2yUva6CIDmF1fo7fA+9zk5Gs4nd5AV4F4p2Sh81hoakkta1/wrILXXzC2N72BWwHpveSe9ZUEuttA8iNYjyclXk/dC40vnkx+leTNz5Mm6/ECDDaQZKgNSf5itONHgdctKQp7AuOD6dM/G5DG07vERuEaX6W9xLLUoeU5E5LvzSRHA17vpNCCA5jjb4ZxOdO3E8tz3CpckXxHSD5Su3OcAdxMPW/FmhzvoeTaRiKRSCQSiUQikRnMb6ZdxR8v2oJsAAAAAElFTkSuQmCC',
  maserati: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAADsUlEQVRogdWaS2xNQRjHf7eXW1WJejU2NohnxQL1aFErkdhppOIVjxUSISLRDUljI/GKYMVCsFKJUCRekYgFkXg1KiRShAoJ0XIp7bWYue53zr3nnnOmMxr/5OSeM/O9Zr55fN/MTeIW44AyoNOVghJXgjXmA/NcKnDdgBqg1rEOZygB3gGvgEQ/22KEhUBGPzNdKXE5hBrE+wqHepygArXyZD3wGRjiQpErD2zEa3AFsMaRLusoR03ejO95g9oTrMKFB7YDL4Bt+rsH2Aq0A1sc6LOOSfp3ANAL/CxQ98+wEnO3jyQ3fMoNZZRpGwIRNoRSwBNgkYHyYeK9woB/kdadMuD9ixRqQvYCh4GBMXiryXlgagy+JLAH+A10AINi8BZEozDkJjA8It9iwRc1HhoG3BB8jbEsDcAooFsIbUOFyWFYK3iWRaAfCzwTPN1atxW04F3TOwgfFnsF/a4Q2snAe5+OliiGRd0Hzurf76i1vAU1J4otixPE+8QQuiPAFS27y6fTCsq14AywVJQX64DH5HrzbhE6KWOJpu/CQex0Rgs/H4G2BOWtbAM+RdRxTtNb7f0sGshNrsoQ2vHkx0KjQ3gqUbt2hhjhd5xY6BpqPxgIrAqhLbRshuXGq1H7Ti9wPYZdsXAP1UNPQ+hOkO+BQyE8rZruXh9tLIomYVB1AE0CeEt+A9qKyJ0j6JpsGVsItULR/gAaGUL4nykBPAcEjdNTjFJyE62dwqcN+4QxnUBafO8uQJ/QsjJadql1q324Lwya7atLAR9EfTNwWXy/RgVrErNFfezxb5KR3Rfv9b66erxL7CXgovgeg3cjBG+c9MDAnthYh7dHs8MoiVqdsnVpVB4wAvghyh/i7biXom69e/OhCu/EnKXL1/rK5W7a7Ktbrstn+MqnxTXG5MgvgTfD+o6afOV4s6c0qudBJSUyNe0Gvml6mW5+QTXEKWSQZvtpjWvMAIMG7ACGGvBFwde4DKanxmdQoa9NXCHkBKIQTDwAcAq4bcgbhHYTJhMP3CE4JOgrngNz4zCYeOAkFpNtH6ImPn/Rl5uTg8BgVPx+FLWJTQc2hfAdR21mVcBmctnbtmJMLvAYdU5U5yu/RPAy6T9pqANuaVn/HEFLaQ3BDVgQU1a/IAn8It/4bDpqFabLaDH0ADvJP5T9jWqYVdi+/txAcKqZxSPgmGW91nCa8Hjngk2Ftj1QRfj5z0eUF6zA1Q36VdQNjUQa9d+J/wKFbim7inIYwvWfPZzjD2nwJ/F1wXcVAAAAAElFTkSuQmCC',
  mazda: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAAEGElEQVRoge3YW4iVVRQH8J/jjKJ2QRpJEgzSbqaV9RBOoKEVREx0gaj3LlAPkdKNgsIeCqK3QijGsqiHoocIopeiSYnCLJ2i6UJlmSamgTU5pXPpYe/Bz+Pe53zfOWfmpfnD5sDZa//Xf3/7ttZiGtP4f2NGm/lmYQFmxzY3/n8E/8Z2AMfa5bDZCSzAaqzEBbEtxBklxx/CfnyDQXyBj3CwST2lcDYew06MYbzNbSxyP4rFZUWVWYGLsRE3lLDfj32xDWM0/j8Tc3AWFuHMBjxjeBuP48sSGpOYi+ejiNxX+wxPYC3mV+Cej3XCh9lRh38Uzzl+lkpjCb7NkB7DC1helbQOVuDFyJ3yOYhzypJdJGyBFNGnbRZeixXRR8r3vqitLhZhT4agT7gmJxuzsTmjYY9wjpLoQH9m4Mva/2bUQ0f0mdLyQew/CfdmBgwIX2WqMTv6Tmm6u9b4NPyeMV4zNXqTWJPRtB/ziob3ZQzHhYk9hFOmSnX09aAQduR03VMc8FUdw+JEHkH3JArvjj5yu6HYdk0MOr+EcbEN41X0tFF4T+QcrqhlKWEpqgwqtp24XQgVqmImbosczfq/i/x1VaUNqrYiPXFMq3774ONM52YMVSAbwVMyd3RER7QZqcA7JP+wbYO9mc45wqHaIH8fp9pb6EqI74p9ZXl2Yb2QY8zN2PwCfyU6jiQELImT+bDEF3zNiS/3DLzeYMxI5N4QfdUidcD/lBHza4KgiG7hNfy8jqD7C/br69jtEA5jo+s5tVOOibOo7djdgKyIq7E9wTEsXHNL8U+if7uQE5TFjwmOw6LY1MGpgg48gKM1PFuF4Kv439FoW++wp/BHQudP5LdB5SwI10ivaHHPXtsEb5d0ZrgD3sw4a5g8ZLDOySsxsV/XNsm5LKPxjQ7hikzhyiadvS9UFmrxsLCdmsFlmf8H4Crp2W1p0hl0OvHt2Km5cGMCfRmNqwlpYmrf/haFNItbC1w3tcDTKZ2jH1Z4MLckDMbR24LjLuHu3qu1D9Gb0fZS0WhVxmhbC47hFtzcIsfWhK5xXFHWsJXlbxU3ZjT1p4xXSocVB4Ryy1RjoXAOa/WM4vLcoGcTA8aFYlOV0mGrmC9f4Hqm3sBOvJcZOKBC1bgFLJYP399V4jo+XajVpwiGhArFZFToZgmPXS6J6o/aSpNtyhCNC5HhRuGJbxXL8KQQmOX8bZJOkhqWC3vxdAOhPwjZ06BQnjkoJEl/O54YzROCw1OFuH85LsQl0snLBL4WVuWdBjrrYibuxM/yX6jdbTfu0Fr4kZzI9UL95tAkiD6EV3CdCrlCsxXnTmH5V+FSnIvzhO3RKGwYESpv3+M7IdD7JP6O1hmXxGSUzLuFYnGX4/XUISEfOCx86WlMYxptwn8EiMHWEYUNrQAAAABJRU5ErkJggg==',
  mini: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAACvElEQVRoge3XTahVVRTA8d97iiH4RfFQxLRwJA3CFPUlpIVhhIMUnWiRQRMngjpRFDWiQKiBc8GRCEYE2YfRJKLyKX5RUU1qoJT6zGeUTwKfH4O1L+94ua97znlen8H+w4Z7zt3rY5+91tp7kclkMplMJpP539LVAZ3j0IunMT29u4xz6MOtDti8L0zD2+jHnTRupdF47sdbmDpGPo7IS7iI2ziK9ZiF8WnMwob03238jhfHxNMWvIEhfI9FJeYvTnOH8HoH/SrFyuTI55hUQW5Skhkyyp3owjbxVeqwXCTos/inouxkfCcS/aua9k90iYT6AHMrCs/AROF8X00HlohF/CtyqAq/Yl1Nu7pFIn5aV0GBo2IXx9URHt/0vBRPlZCbmcYO9GA1PsIVzMcCHMBGHMJacQ78jDX4Ei/gWxzBKlFez5ew/RO+GenPR3HKcN1uN+ZgoSiNm5OOj3Ez/b4mYv03HBc5dxpPitB5BrMr2DuHx4oON+/AAJ4T8f1fbMebIm57cAav4KA40FrRL3aimcb5cRDvtrF7GYPFF90tJt0QX+xqG2UMX0WuJF0bcWyEubuxCxNK6G1mIPk02G5ikTLh9IQIoS+wBX9jntYh1IO9Sa4YQnPa2DirKWyKNIdQkQFxyLQqVTOxB8vwGfanxQ7gF2xK87aIErlTnBPv4Q/8iX0iaV9Oc9/ROok/VC4aKtGNC8n50fIJLqlZRssyAYfF4dEYg2KLe0eht1ck8I0m3UfwSBkFVfqBaXhfxHSDZSKBe9W7SvSJ+P668P46tuKvivpqsUIk7DH3Lqwdk5PMTTzfAb8q8Vpy5AflLoVL8GOS2dBBvyqxQtyNGg3Nq3jccEMzWyy00dBcEFeJh4qpos5fMnJLeVEcaFPul9FONfWLxKWu2NSfxUkPcVOfyWQymUwmk3nA3AXzgsOfLJdpeQAAAABJRU5ErkJggg==',
  nissan: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAAEPUlEQVRoge3ZW4iVVRQH8F+i4aVxvEU03gqK7qlYZmbRZYouzxL1UmAPZYRR9hDYBbKii1BJYUmIFVEh3TNsUiLILDUzyvBFsItZXqY0dRwdp4e1T+ebb06Nc+Y7k8H8YXPO/vbe/7X2be219qYPfTiqMRhDaingmIJ4jsUVmIapOBMjMDCVt2AXvsdqrMIKHChIftU4GwuwA+25tBc/pLS3QvnO1PacXtca47EEbUmZg1iGe3ChWDp5DBKzMwfvpzbtieOlxNkruBX7kvBf8QBGV8HTgPuxLXHtx6yCdKyIOixNwg6J6R9WAG89nk6c7XgTQwvg7SRkVRLws1gKRWMKfkoyVitmcBAj/0UiXqu65XKkaMCXGVn1RZC+kQi/VeCo/Avq8FWS+Y4emvrZiehHtR35PBqwJcmeUy3JOGFt2jC9GL26halJdgtOrobgZTECzxWoVHexIOnwencbnid6v0tBG6lK1GE7Dgs35YhwPNaLnj9eG726hUeUjciJ/1TpBrwtdn+r8mF1Uu316xJjlN2OQ/gO7+EmyiZqlM6n3yHhiB0NqEe/3LcDwsj04T/HWnyIkZlv0/BpJn+pCEBKaMCraMql5Zk6/TCvQp0m4XLn8RDW4PQKZZ/gYx038blY2x+ThalqQqOy6ZyUqTwMEzL5uTgV84W5LaE9878Rd+N27MkptCWXn4J7sQkLcVmOa6LYyCtT2TYch8mljXGLsLVNGK5r/CZci8ZcqsvU2Y4BFepMyHWoP54XPtd1OB83V5B5h4j8VuKE0sdSB5pxlbBKH+nstOUdqofxYCJsTmk/FikfOOtxDTZn6jTjRtyX4ZotwsplOAUf4AlhGbP4E9cmjhXivNI/U2EXrhRr7dkKI5DFxPS7OfNtoFhOg1J+lPBh8qZ4d6bOODEQm3Bnpk47ntR5JvaIQVmOxaUOrEu9IwLtRryi43XI79iQyZ+FGRU6Nk9MMbEUK9X5RswgzBTLdoaOe+kSsb9OS537Gn+kst24WvhqDRX4+9Cr+D+7Eq3ivglcj7fEfjig7DhVFUgUjHHKztxBsYfeVdnUIk7kdanB/Nrr1yUeE7qsk7H/XWGSsArNjuxgqxXqhWU8rIqrnMWi5y8UrFR3sDDp8Fo1jUeL8+GwcOZ6G9PFKtivB3txlhiBrXrx8hVjlW/p7uop2ZJEtFHc+dcaQ8Wp3y7C3B6/YQzBZ4lwg9rOxFjlC4U1CrzkrRMBTulK/eKiiDO4CL8kGavU4DpniLAGpUeJRTq7vNVghLA2pceSpTrGFYVjpvKT0U48qjorMV54paXnqX24rSAdu8QYvKj8KNEm4oi5whWudPgNT2VzhQvdlmm7RO9aub9xBp4SIWb+Ea9VmN+typdl2bQDz4iHwqpR1DPrAFwuwskLRMAzUjnyahHLbaN4fflchIWtBcmvGQar/GLZhz4cLfgLCqwmjdkHJzwAAAAASUVORK5CYII=',
  renault: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAAEt0lEQVRogcWZeahVVRTGf097ZpllZa8ibKaIaMAym41KLEkhexCFDWhGWFLRAIaR2QBGYoMVRBgZZZRhYKhFqRVNNs9FgxU2YWmZaM/y3f44Z/u+/Z1777vDOdcPLrx3fmuvve65+6y99jqQn14ESulnNbCjsBuFlYDncpw3F40gDnCCsEHA78ZLwEktjrGi2oA36QnsS2A74XeSDb4EvNbaMCvrPOLAxgnbG9gg7HOzHd3SSMuoL3FQb5P8IkEPCdsIDAHel2sfA31aGG9Gk4jv6OnCDgC6hN2RXh9tY8a3KlhXf+BHCWSx8aeErQN2E7ZM2Cpg+6KDLSdNjd3AUGFHAVuE32Bjj0vHBD6l6GBdg4A/JIAnjS8RthrYAegwm4Vi8xswsMB4M9LUuBk4SNipxGt8Unp9GXCC2B0K/Ct2txQbco88Nd5v/A1hX5HsCWPS/18x27li+zewZ2FRix6USTcAewkbR3z3O0lS7adybZTY70OSXgO7p+DYM6lxhrC+wGfC3iHZE/z6h8S5f5awLuDAIr/AfJlsDbCzsInEd/9MYecaO1/YrsBaYfMKip0jiVPjNcL6Az8IW1Fm/OvCvwP6CZsmbAtwdL6hJ1oqk3xPvPlcJ6wbOL7M+FOIf4UrhA0AfhG2KN/Qs6nxEmG7EJfLT1fx87zY/ZwGHjTZ5jgtn9ATaWr8hOTBDLpN2H/AYVX8HEG8DKcKawe+FvYWcWHYsPwBHCOsA1gv7OEa/M0T+3XA7sIusLnGNhl7JgX6XZkjbBNJudyb9gP+kXEzhbUB7wn7gvhwVLcmUHld+p4w0wdX0Wwqf/FRNuelDUVONjV6ZnhC2J/ES6E3DU7HVFp6LwsLxWDd0tToudkfxpsa8K+53x/+YcTl9rX1Oh9IUuIGB48ZXyzM02GtGpCODX6eMf6ssDUk6TqjSufR7vQT1M94l/zdTpxWa1Wok8r59DnDBlmXphDvrscI81p+er3OgVtlvJ8pThZWAq5swD/twDfiZKnxZmr5PYj3jznGlwtbRXYF1KyLiO/EGcK8lp9dh9/7ZJyfKc6xOS9sMHYgeUY+EGcriTeyRmr5/Yk3sturzJdL3ygcB8NHO29eyz9ag7/HxX5t6iNovM11dpOxb5WuyXDODfJ8fngVP75/XC/Mn7lXc4odyGaFicK8ll9YxY+W0z8Rt+CvsjlOzCn2rVpUZXKv5ctN7jfhMmH13ISG1dvPr7V8uZ9/BZWX4c3UvgybUrUH0Gv5s4SNNdYpzBPB3IJiB6qnQK/lPyJJgX1IWinhemi3BN0tbBOwb5FfAJJOXJhwI8mGFqS1/LtpoBcT331tt/hmOKvg2IFsGfCA8VDLjyQpAb4V2+Vm+4iw9WQbwIVphky8GThY2DB6+kJXi103MFzsDiEuCKcVGrHJWynzjXeQPVMsMJsFwn4Fdiow3rLyZtZQ49OF+4nrWOITV0PlcrPyM/MSYYOBv4T5mfclYd5mbKm8oRte8t0r17zrMNLGNFUuNyvvG60ku1fcJfZtJL0l3yu2qfylhr439nZLp9lu8xfdQdo71Y+2W/yleK7lcrPy7nWJ7JvHy43nXi43qxeIA5wszF+K51Yu/w+xllhl2Lj8SwAAAABJRU5ErkJggg==',
  volkswagen: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABmJLR0QA/wD/AP+gvaeTAAAGW0lEQVRogb2ae4hXVRDHP7urbr4ttfVdK1uuWYERmVJSRP7RA0LcNsIHSBLp6kaWhlZGRGBUZgQJShY9SBHKzKRSs6JUNnpniqVpaFvb5ms118f++mPO6Tfn/M65e+/u2sCB/Z35zpy5556ZMzN3i+gYGgjcCFwLjACGA32BHobfBDQCe4CdwHZgM1DfQeu3ifoDtcCXQK6Now6YA/T7Pw0fCrwAnEgw7AxwEPgF2fF9wKkE/HFgKTDkXBpeCiw0i/kG/A68AdyDHKHOAfkSoAKYDrxuZEIPsgDo0tHGjwS+Dyxox7Q26JyWoO87oLLdVhu6E3FCvcBH3u8fgKIMOouMjJU/jTi11nkMmNRe42cCZ5XSemCq4X3gLXhbBr23e7Jvmvkq4C813wI80Fbj7/MW2QYMUPybPP6nGXR/5slepXjDgR89fm1W46txd34VcF4AV+ctNDaF7rGezMYApjfuMT1LhuN0KXBUCa8FOkWwVZ4xb6fQ/44nMyGC6wp8onBNSDBJpFLcaLOF8M5bKgF24+5UUvSoxH2z35Ls/H2QiGTx39BKiH1EgRuQFKE1uhd3R5cnYFd42Mkp9Ffgnoj5MeBQ3Nv1jhTKQd5QvZI7CQwK4AYZnsXtJ3zhhWgG7lEabBnFCjQPOXeWTqVUfhJJLSyVIvmNT7WGZ2kJEv/TULP6uzvwoA/oT2Fu8xXpL6c+uK/5MNBL8XuZOcs/BPRMqbsz8LNn23G8BPB+D2BHlpvwGU92nuLN93hPZdDr+5gdNRoUS4l3IJEmDQ1GXrWVPYAcmVLzt/aRNMEBxL/2R2zbbkED1eQ/SCzXwGkpFwN42ZOdboaeW5FBX60n+7l6oBagDOBuBdiMpMNn1Nwe0qe3I3Hj/F4zdG7T6mVkqDtudMshVd8r6vddIBHETiw0wis9wZkpF4XCm1aPdzPoediT3WTmp6q558HNKq8zoHLcCuoAbohNonEJD3B9Sh29kRpay44zvOFqbgNI2WcnypSSZZ6Ch1IuDoXZZg7YmkH+cU92veKVkN/c3UXIk16AnPsuhgFSn+4mnws1Ik9/NIUB5cDN3txGxJ9ao74GZ++RHHA1ci9Z+s3Y1wj50Hc4oGwp7k4sSmFAe2mxt+aaAOYn8iH5vwc4EgAOwC3ijyA71BrNRu4WPWankPPXOwuMCuB26QdoVOBQ6vA07o4sbsWInkiq4PvAEdz0IkQ6IuaQ7kWI/jT8BnCd+MIAuB9unnOc5JvUv3z0SCoNh+Fmq6eBSwK4UsPLIT4aDKM+PeEZ8mIEV4K7If7YS7y6W+5hYzf25QrzPriOWhMR6gP8rXDNwMUBXLVnxFtIw0vPVQfkKnDvnWbgoogtUxRuCbipRMjjLelqLYfc1j5t8zCjgSuQFMLO1QXkXvPkYm8Y4FW8zRioFjhEvAbuQd55csi9oevf8Z4RmxTvQ483XvFG4eZeJwhXdCDHz+ZHLSif1e2RqogwSCWkDVmteGs93q2KN8HjrVW8NR7v2YT1b1G4bZoxRzFCfRpL3ZCus8W2IMdkBG4WugM3JBchHQUd30cgDS19vI4h1WGM1ims46/9cS+QMQlKanB3bAOFdcCMgNxkD7OSwvbkkwnrjib/sE0ELlQdjbYQr4dLkX5/LFT+QdiPOhOvrqz/nZ/wABsV9rkQYAjuW5iSoEy3OfyxKEFuboLcowlyOlI2EXdyFuDuSHkEF+oU5JCStCwiA/E0o4F4l2IYbsd6XgQHSDqtW3l1SGkXIl0Z2bEsSbkhP7fKEejzGOqGGyG/JkUzrBKJBlZofUSohHxaayNLmq8qQ3C7FweNoT51At5TuKNI4zkVVeGGxXWES8pqD5OW9G0aSl+6IvWz3pyJGfQDMAv3NX9B4VfEYqTDnANuyKD7SiQk7sNtN4L0aLd6a2dpKjg0C/dNNFDY9L0GeKwNuuciX3k0TTRr6J1vs/GWJuH6RA55vR32FRG4DPe82zOf+djEqJL8UdG7swo5OsVRyTgVI42q1bhv2Uab1A6blrogzSb/k2sO+BV4CXH+CsJFSyekwqoy2NBt3oTE+bTfDdpEg5FCIvTF3o5mpBm2y4wDuKEzZPgSEm7Yc0F9kU7DdtyMMu1oQVLiGtJ1OoKU5et6EpUh53kM4i/lSIar/92mAamJdyKGf4wUSO2ifwEaqjz4CWAS4wAAAABJRU5ErkJggg==',
  astonmartin: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAALCAYAAAA5vw7pAAACw0lEQVR4AayUWYiOURjHjy1L1qxhkD3LjS3LhS3JcmO/IUshW4Qi2eVC1pJIoVCSbEWUXaHkgqwhRGhmavaZZpqmmd/v63un6Zv5mubrq+d3/s973vOe5zznfc5pHEIogG9p5A9ztYNE60DHX0hnrBwTKGPSAWkkg7n2w1gYHGcMehJ6QDpjFZtAZyY9Ao0g0ZrQ0Qrcva5oL5gKwyGy1jhtwV1viWobaV7Dlzhv0MWgNbeB9uD8rgE39KeZBr2hGxjT2E3x67LLdGZEH2/l4Rocg2UwC0aDu4mEXJp86Af2I2EXjUF3oJZhKdoM3sNVWAnaU5q30BEuwg1YAo7z2yv4UZxR+MYoRI2JBP+aMWfysBQOg2uNbUiUAH1hPs0IWAV34DashmhyF/iE5xag3aM5By7MeSzFmzwfgn0wETTn3YZzEBxfgtqHxOwB7TzQ/CuPcYpB868vx3HBd9E1MBIWQMwMHHPizSR0PDgwD3WntqBzwVJBQibNAVgHP+A/7AUX/godBO7+V/QCuGMLUUvHv/sd/yM8hL4wAVz4ZvQ3aJbOHBwTd0Nz8N1Mz9UU/GpLTCB6cQZnCPSETWAClkkX/NOwBwzm7vzCvw/boQ9YWtatO+44N8BxnhPVRe9k3FEwwRWosUz4FH4bKALPg0l1x7cyzqK1LFkCNQf6y603x2bxwkDvUBfnTl7Cfwkm4Th1A8/Wt0m6e8d5tkwsg0X46gf0BTwC/9AJ1D7r31hreTY2ktwcmPxt3W8G0m0gD/xQ/AowgeloJzAwEqIzoO9BVNfTeOvNQE3eby0JN+MTfTVvNx7rt1QScNZhNP5eb53z+P/AHba8PBeWgf2T6R8Hz8ES+ol6/c1GP4N/z0vBQ28ZVdLXIEs1gShIOY417K1yHX83eFV6ATzD99byYN/CzwZvExP3lvMbLwlvN16lZlUAAAD///Ksso0AAAAGSURBVAMAGvex5/r9UeIAAAAASUVORK5CYII=',
  bmw: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAHPElEQVR4AbyaZ4glRRDHZ816Zj3jiVlBMWcRc0L9YM6CYBbzKeqZA+acMOEhZgUV1A8GTCBiFhOeGXMWcw6/3zj1eLs70zPz3rtd6j9V3V3dPT1dXd1db6fJBvNnOwvR1NngL/BvBf4m/zygrnUQ+6N+G5lI938AX+wT+HFgWvANeA7cA+4Gz4Kvgf0dA1fXOr8jHwV6JhvspfLNVPoHXACmByeBhcFQgXnha4LtwQ5gLTAeRLkzcALpGcCFwLZugbemtgM4kR40jz3g34KZgC91JvxTIC3LQx2BmJOyWCZPZdln8LOAdWeB29bucHUOhzempgOYjhY1izPgX4HZgF9ZE0AcRn7dyFgcYT4QNCGELv4rsm3NCv8SXALk9omYpiYDWJUm/gRzg3WBL/QTvIoWLAo0jVeR3wOuBVimmcnL8DOZ84MwN/tclHSS6gawC7VfAC5Up/tp5DqKGTgaxXEFXAuIWdkMmN+NN0jYl31+gLwNqKTUALTz26mpfc4IXwRsBeooBqDeHTzuBUGpGVDnCR4/Ask+nen7SGwGSqlqABugraf5Hj4PuAJ8CB4AN4IUaUK6SHV25bEdkDSJ1AxYtj6KumJYTq41TeshUqXmVDYA3eLjVLDDOeGng4PB7GBzsDNwevX3iKNoN3JcgJqBJuRL6C7FtpRV0UcU2O5FcPeQmC0Xt5uj5jTqfUdlUFmTgWV2uBGCPt6Fq7vzS0wi70UwBXSTL3wIGW5YukN9uybwA3l6K/P8KKeRVhfWIb2bCRe9g1idxGMgaOZCCFddJLNs5ABOpcQR62184UdJPww0pc/hfn3d3GrI54AgbdcXvpwMTQ7WIQcUCWfmZBLq6hwQcwrfr5logmauwsOBOHDrbUhaLxUmSXL0AE4h9zugt/kFrvdwAflVPOfcRZ6d+yWuR14O2IG2i1hK3TvwEBq3AuvonuV+DM1T01XXWXgFHU1GU3oH+TfgR3LP8GhC8n/qngHPK+b6FeRC/+0AlDfh4Uy4oanjIn+dvLakd7Nfbd26z/O4Cmjnfmk3tRVJy52FpZGD9ITKt/kQNiQXa/BwBww3RjKnR3guDzzb+KVsWJv1RcjumSZSM8ztIOTJwEG4bnxBZ+tl8rrJj+cxxP0pz48BHJanskwbK8RhzM1lSXJsdCW4ZyJY36TDsE0b2puHa0+v5bmIZCktQa51doJ3FrHbvukUPBJYPvKrmNcv5igaeKrgKeZ6sPxiH86Ai0fb83hrXgq6z1R5r2W62mOLym8VPMU0t3yfcACLFZo3FDzFXFSp8n7KvKnplVy0mkiqreOLwgkOII4G+vkiv5TtV5o72MxLi+Z02YVYyr4ocnd0AOsUiTp2WZ3CAMqPLNoIp1IkK9kkB2Dpmz7SyLx91agMrDiODqkG3XDHxwC8ZKeUXeSp8qlR5lks1a47dseNusOmlOsaS9VtW+YRxjqexeRVeN+CmIG6VR9HZ3dpddtAz9IG8eKeuXzHKuT7QQwgtvQqZQ9RlrlLyscCfqxUP/mpNQawQEqTMs8osDElZy3VoRGPzhqIeE2qgkfqVPkgy7rvEFXtrmCBM9A0InaEFcDVYGrTdQ07mOwAvCKqn9uUQgXixfevKB9kdt25zBiV/Z3rAD5WAvuCFGmT+l49UGz5Kf1ey96lon3BKunQomSKA9Bd6WWMPhT5lcybkoVu9V70lQeNpRo06N3dE2xnEYd9N6ibxYk0DlRN6jTVWa+BohagmsGBzgCuNQd4XYMlyQtNHOycaq+ZyQoNC71jN7nQhInlZqwJRftPIrgfeMFBTJJhEO+tKnkMiQu66V5gW3s1qOiBUv9vuCdX7x6A4UQzHaG8Dt5bI2LhMdi1dBOVYooRG9HaaNkWrJbitrZpaHYPwDzjQoYuws7NS8GIhS8c3mlPlB2IpiV0DmSV0kvkWvcZeBMyMuK7HdCtPHIAeiLDGm3vvnonX0bvZDA2+nDKQ5YbFjkQQV0DW4iN6TU0jWLEeiWZdRZxnigexn0U89OeQgsYWjQ0OUQdLyWGaYy2ecI0z7avoawtxbu4RofVHTkDFhqI3QLB+LwhdcSeyE4NlHmuSZlSXeOGMX0X9weDw8P0ywagglHofRC0uYgHkRxz8uU94mxJz6XOpWoA6GeGWbRX3ZbrwryxhGvJlzfA/GBVx6kBWEd73RhhHNCrGI1GrKH+iu3Dvlw3BpENMFe2WDcAK/pDgzbo2cNotNPqArVskPAjeTyxD2NUBhJq12CTAfiSXmaMX3qEcFq9eI/8hUa9XvE2FTVTD4hGre0jfmejqJqaDiBa8AihO9QmDQE61cLf0Pw9LfTq+Fwo+D8S1hVGvu8kz7ZbHUvaDoA+ctIrWDcuHleSa6DJlxH+aHE/ef4aI5TdeS0TbkhGxHXZ/q5mW52YP/UakxUbK5coxv87uEbc6mOX9GejrdH3F0uhvDJpzeJ8uP9PYajGndrBk9Ub/QcAAP//IYd4YgAAAAZJREFUAwCcU1DgNb8atwAAAABJRU5ErkJggg==',
  cadillac: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAATCAYAAADWOo4fAAAC+klEQVR4AdSXWchNURSA928ohKKkiBQyvBhClJQHyoM3IkmJB2UqSjxQPCgPKDI8KPFgiEyZh1DGFIqIB5ExMmQW4vtu52i795z7n/v/Un+tb6+911p7n732Pnufe5uFEL7BrybKNxNoz+SVrxR1TQTnylRDBxNwB6bQagXrYAns+k/wmJplJT2c63z0ZxNAh50Uj2EubISJMCliNvXJDWAkfeJxyusL8d8oyHXi2oIL/BLtYoc0AdqhuwU8g/4wLmIA9YbI1Ho6HcbvhIpg8s+JVzpbSJyA7acUbcAMj6FTzlBvyEE/S79q5+oe/uMFcW7uQJoE3cJfO6BhuQV0gUH/iIGMk8dqfEUXpiOxyjKLlPIdOJQ4ZqLL382e2G7WyBHiy8eJ23X4i8r0JPBkokuqPIHXJWsIs9AX4WFEekYwFRYvBieZh8+Ln5FXdy6Lk6c6ZlINFa/Qj8TjNbWdeo+INdSztvsU9jwZjsM7eys6i17Yz2Xg1R4/+wAxnk1UcA7qEuU7oPGLBaSvE9WqUofXQfP4hN/tr4UP9InlYNJ4keg/KiuB/Yn3TaLrU07cJPJYxAAzamQz8Z7DlAe0ldMWMVkJ7E4C+qLzJhXbxxC3pwpb8DWW3oyhpDthvURWAumrs48IPzRuZzWMn0BsHh/xNQYP8A7GUPZaxGQloH89hdfmfbSHaQQ6j3n4qsl3nO0KMIQYP5g/0V4MvgHefJdo+01ai66QvAScVAuiL4CD3UKfgDnwDm5HePXRrFmW0uMaXIZR8Aj8zeUPyaHUn4BfcmOcywLaFZKXgIGuhK/RYBq+813RroKH3JvKw2vMCux+4o2ZRv0tuOqokmg35j2tu9APFK9lf6oMo3Ee7OfY2rvRtp9fcM+Xz8FUKdUSqIwOwd8urk5rnD6gOfoquGpO2m+H1+YqbKPBmA5oV3ID2v8ed9CvYBNcAccwzjFNxtcWczGpNYGsUf25MB5HS3AifdD+PNfmLslYbNvAc2VMJ+ru1lF0o+Q3AAAA///S3ki/AAAABklEQVQDAG2FVqyrUYjKAAAAAElFTkSuQmCC',
  chevrolet: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAQCAYAAABQrvyxAAABKklEQVR4AcxWPQ4BYRD1U0hcQUMkKo0LiNZPp9ISvQOIRpTiArQKrShEpRJnoFC5gUYivEmszI4tvtnZWPJezJu8b2ZeopBK2D9PjLAQz8MjigDht0fwMsoASdyjIex2BAXoYOxcQVhN0Oz68soApJc4p6cgrCZodklvgQ7m29dcoD6BE0fCpoLrXM83DZhelwEawlSBHjoSNhVc53q+tpi+hb7zAHs0OK4QN/BfkBeHNEnzAFVqMOZYHXd5FgfQT/tBPS/AggTjhdVxl1kcUAQ5Sp6gAGmILsixg5gpCbsKrvOPYuqBawqw4o133cf3QEnYVXCdXxZTa1xTgAwaGwPx1ATN7hE23cEPKEALykI8N0Gzeyw3UQDZC6u1/0jD7vG9izKAb/CvxAsAAP//yF+R4gAAAAZJREFUAwC8q5ERNgGzZAAAAABJRU5ErkJggg==',
  ferrari: 'iVBORw0KGgoAAAANSUhEUgAAACMAAAAwCAYAAACbm8NsAAAFw0lEQVR4AayYB8jlRBDHY++KvffuiRx2wYYVey8o2EXEhg1soKggYkEFERVBBCuigqioWE7s2PUQezt7v97vfr9c9vs2eclL8vIe88/Mzm42k83szOxbOOn+u5MplgdXgk7UxZh9efL/YCVwArgePA62BQNRF2Ne5InrgePBXUA6isuu4AXQmgY1ZiGedDn4G8wAL4FArtI+NP4Di4PVQSNqa8w5zPoWeAVsAhYBi4IlQKCtEcaBFcBUsBNYDNRSG2OOYTZXY2f4HuA0IGmQn0ZZLMNlTzAdbAlsbwW/GfSlNsZoyGrMNgfE9A+Nb8AUEOhPhCXBZ8BV/Bh+CehLbYxxl3zEbG7lveFPg1nAFXBr34Ac6OFM+Bm+H3CljoD3pTbGONGOXC4AL4NDgQ46Fr4qcGvDUhrDdTZwRRyjoU/S7kttjSmb7KdMOTPjMn3lBwRj0TbwXUAtDcOYsJO+jJ7mtt6Y9gPAyPwqvJa6GqNP+JBbubhjYCnp6NsjnQ0OBPoMrD91MUYfWIvp54K9QDyXsec9dFsAY80EeC3FE4TB7pp5NHwYrJTuRXs4kPQNnVg5wE83kcZVwIi8DryWyox5P7vLh32fyTG7jsYZINCGQci4230pZA1yhU5FbkRFY+Ic4wTrc3GV/BwuubJveyT6a4BJEpajX2lNAm5pX+Y+5DoytSSxMd78IHdNAyZCWOL3luuonytkeAKuMY/Ai2QmXw7l88CofTK8H31A59cgZ8wnKHwLdwJiYiBbWgEYeWGNyfRwGaPd4hfDrXlgPfQ2mt2ANCasjNtwczQHAZfYz2F+0ZlRJZt5aYA/GHMFWBm4OhpxI7L5C9ZDZnRzmsaPD8bczrB3wTMgJpfQdlgh5X4wBRj6V2SQ/rYKvIrM9D/SabA8Dp6ujG9gWWCtgi4Zz0XDzoO3IX1ojegG/c+VilQ50eSqfy2L1pg0zpW5h4bcukPndWldvqfQh7yDWEsa4zzH1o5cMOC1BSz5HX4uGOvNVmY6mhWc/rImHZJRU8sNarabYAcGPQqMMbC+NJlefdOAeQryBI2xNvEbm3VfR1mkDVDo3LBaeocRdwNfDlZL1tAOesOLxsTf1YCm3iAnD9DJwoqlN4aOAne+s9D5xuYsPz3NSvqFHsd5Xy7OoE+MmAm/shLxN/R3AIvrOACi6iHTgYHTT+HxpWdAprAsNV3sbzu1SCGDDqzjXkj7K1AkqzxXTadztYr9ZW0PdhZYZX3GNwPfpnYWjVF3oheQ5gt4kdZFYeFkQjRN0MyRp4DgC6HD8rMsVhkKjEVpkV9mjPnotjBLBXeXeWpcu6TfOtkIXOzSP2Kdq2VStbB/zI7MGMUc/Ex+85yy0LiIdlkFtzv6MvJQF4w0nDzHIHevcc2t3ePA9LcijyQmQh013HhTEEr4X+jcaZ/C9b3T4a6uYaWzMeaiW5jwC2CI+BZ+PiijgwvKZ2m7+iOfr+ozMa4RvZmN2g5u6XE0vCr6Xk2fBRos+Y6LhTpslLoaE1d6lgkmvNHZ85KpwnBhYjaq96SZrsbEj7MuPilWFGTrmsPQeRw2aPacpYZhjG/JMxKDoEcW5SIMklZ+7iBXxFUy8ubGDcMYJ3eXWKaGv0nih9xPw+AGS6yzL0UwlrmrEEdpGMY425lcfChshHyYx5h4BQx0D42MKAhNjDFueCAzlvgAz1X/Mo/xxdBv3eOBzzRxLfpA/pUWEm/QGeSC3MPrjDmEO8zg7gAn/pC2f4ccAPfzyC0faaYxy+2rLMzy8saoM8a8YWAyFxnCPS34zc20ZmP/h9EYx+gzPtioKm97vEnfxhvr0KQW1omdx20rLzvgqa9E3cpU3ljR4Tb3jyJ9y7hSMaxcPUxjzEmGeLO583rkKX9qhdabKrpaqS3EPQjqT/pWq5vD4GEY48Hegso5jSvygdDVGLO2wc5SwiJ8ICPCTV2MsRrcKJvInWQCzJqDsfkAAAD//wxqa5kAAAAGSURBVAMAoZT4oLMczX8AAAAASUVORK5CYII=',
  ford: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAASCAYAAAAdZl26AAAEgklEQVR4AazWd+j/UxTH8Y+9N9myd8mM7FFWyCp/kBGSwh+SlZCRRGREFJmRkc0fyMymzJBNslf2fD5+fp+v7+/3/X1/v2+/fDqvzzn3nnvf95xzzz33zjqYuZ95SzR1m3Bd+C38PRX+qP3LZJCn1v+eztwt4ouHmSKGTGTi7A06PrwdGPJ+/PywajgrzBkWDVuGPcIB4ehw+mQcE9dHt1WysXPEzwhrBt/6IO7b98f3DbOEGdKMHLilL4jex/Fnw3ph1/BF2ClcGd4IFv46/ni4M4jspfGzJ+OSuD66x5KNNefNZN/YMf5l2DnsHT6bDLt0ffK4NC0HFm60lPDBY5NXCr+Gh8OP4d6wQVgsiL5IieZstckgtZ6u/VUQgNgU9GctQYhNoiX7903Rt8ajtb8P1j4p7js/xOcPU9DUDjyR9oGwYLg72NYP4yuE0SRyDN68TpEUKUYN5RfqvyEsFTjHqdGQkmukmx6tkvKjwIZb44sEQWRf4r80dIDBIrV/3S+Hn8NBYTySt0+mFGnz3kpGn/fH4G/jF4ehY+8knxu2C9sGaSeNEidEhzfKt56KHxes6dwNOCAy39XJiffih4WJ0KkNYtjc8dWDNFs6bhekFydrTlpj5QQLPxQXxaGu5hh6vR42xcaQwiDAC6Wx3iwcED2nnjH1T4hE8cFGbhxE+6o4RzaJbxTk6z3xmaF1mnRhmB69lFKG3M8BpVCOydf6Z0ivNEIURfquZNXlhPi6wRY/HxcdOZw4QreNSOMLzoVMUHbHHzUYrJbymrAjB+ITIpXA1jofwwkuIZFXUTgmN+dLKZVstfFSYq769glHBQdYvwA4E84M/bXpZIN0TpwYceC5hh4c1PrYuLR8mhuDNIlNIhXikCRRjw0Yz1AOyXt90tOOkK/oT2qpJM7Ja7UdTmXzwORzwkTo0wbtGZ7jwKYJcni4YM1pksgbP1QqlSvWcLtuGH8kuD+ujiPO4ox0QZHp3bra39ThRo8NGG8X3Pav1qGYxMYlZf32tJsx6K8EkfNu8b6R33WNIQvsV6/tB4d1mdp3BHO3jyPRYcARNTittIq4i0naXFC/ObHBPP25saXOu8nunpPjLrDYGBIkNtpRNv/JAaN+6s/FdHPcbSev70seTaqNycO+ixI+CYjORbZ+jeWCwiAlfcctK/cXqB857LsTgkAITOJg2f6eCZ4bsSmIY86OsTelYSubJ9Xo2iMkirZX1ESBwYxiKGP0iyIwajhxWMFerIOOMwyqOdDmLHk09MOhddopBeDM5CFJL28vNqg6nja7pdwhjNBwB0Y6EtyQLoq1kz205Lrc5ZDxe9XvzpASif8LSQkpZGfsivOoOgkIG9ZqFU8JlTDxP2LQf62xkpNuu0RAdfEGcnhE+LKG2zF5bDF139PCs9kD7LT0o3FibU+VreOCwVBzvURVJ233itR1vlQ9acOGpkybZuTAcBaDz6vhyWAhu3N57XmD+i0f7YpD5mJzEF1GR6YH8inJnsZKpkPu1aliscFzW5B8e5fGecZLr8Tp0z8AAAD//7SjKewAAAAGSURBVAMAqV4J2lfnvtgAAAAASUVORK5CYII=',
  lamborghini: 'iVBORw0KGgoAAAANSUhEUgAAACkAAAAwCAYAAACMuVOlAAAGd0lEQVR4AcyYdagtVRSH59nx7OZh1x8WFopYWNiJjYmtYIuBiYEiYnchdqFgi4qBiF2gDzsQCxW79fsOe727Z87M3BP36Tus36zYa/ass3PtPVUx/G8CVfwK/qnBm9gWBePAwDRMkDPz1Z/BHcBgYCX6FE2fx+G/gKfAQDRMkN/zRQNcA74KsK4L4UEzIujzJHwGsDYYiKx4oBd5yXcNALFDdvehSHatmBt5BbAnGIr80KAVTM+LuwODewZ+PjgIGNQR8JPBGeA68Ch4AjwIrgRbgJ5pmCB/5yvrAlttTfjR4GbwELgb3ASuASeA3cDOYC9wKbgB+OfOho9KwwRZrfwPDN+Bz8GH4F3wPvgMaAu8ij4HWAkcAxYGrTSWQcaHtkR4CdjFthxiLb2SrP6ZJNazsQ7yCz5zL7CVNoBfC+zWr+AHgDqaps6Y28YqSFvPYObNK89kZ/pl6PqI7ZFXBNKLPtowbJCzU7lroa2HWEsu+LZwXng7ystA2tRHG4YJ0rH0LZXPAtpoJgrnB/mOczW6rf4b3GEBa6ZBgnQpscsWb662q8QuXSez7oM8D3AnugLeSv0GeSK1uRbC+qKV8R4PzgJBbgDKs/I4EzRSv0Ge1ljT6AW34nI8CHI8h3xsCHW8nyAPSRU44O3upPbMNkuesRT9nXSZu9bBCnXoJ8ijUgV23dNJ7pe5fjoGzZ4uqrx8cUWfpPYT5IK85dYHK/bw0SMWwM+cEla4E8l34HE4qJL5Z9VW9Bqk3aHvN6kG9+Ykjspew2N98CMYjcyUunz8cJexxmD6pfljHwmukUlsZRunUtdKxc19NGDVOnuvQV6eXt4lcdkiPnqAa+S5+P0EPGaYZyKWKBrBlK5UoNJLkI7F6XQG7jIevEy13A6jcooayW8cSak7zHJwjxqwEt2XtDzTT6Zi1DE5LZ55Fz+P7gHLsemivhR6r/RCchwHF7BJtESS3kq8xPyXJUNFMcXKTfmYcXvMF+fwc8wZhHV7xFD2aLEQDuaQz8E3AjnFhOl7dnuImi2vqUc5Fm0XfM848sPSu1vDVwd2u3axTFEU7j7+GUFxmfy3ZcuIdtKI2JNkgqvjgTyiRWIDwNShWLqcSJ6PNDqZzIYM+C4NVbQFuWTVGf0RYLeZDzprb0S3xW2BO5GDnFTKwT9A0UcgdqhukmxLySWgRG1BVhNVXzS9+gRhR+D4dMl4HdmZ+wA8KOp1uNhCXrXsF4WJm6YJy805PaBZ5LF4J4WE8VFZ0kts+aQ5nmwB4d6bzCU2saSVFb9hkuuebUDCbvf+yG7+EndPmd6EeI5HLW7hoZ+YYAXotWTr2PQX1JaWjQ78sqWs7YvqnwzkG4Frruuwx4zbkt9ccPNP/Sc2Bek9Dn5F9fDukmIXCcsDtkbIcmex3G6UN8HhY4Cux/rYsnLXYXco5cbF3H+lg+NP7k2ETW8XeUNmd5lRWya28pHh4SR/BG87A71HuWP5T7j1epmAWKamlsy9rGRvDCa9VmYXmCzEzKWocIGWB/wzyqfysPVhJXLBty43i+gtA6zN0NuCtOnt1k2o3rON47PtIH8KfpLL1HEIGwIT2egN1A6ZmTscrMvDXOw26vd3PCqPtiBtAceFF1OnV97L1TlRHFO2GmLhlufBajEVUE3pXGI8LVLUIXeod5CWBtEDiCPUFqRelju4lat4G4Pj1PHnH1HGNIl2TVL+/hvY4uYCsUPewkWCkZ97OoU+DELehnzs7Y+jwQj/uePTRR1zhxy/HYHHWsDrlW3gQcsi/AX6orogvQ2LSpwwIcu385FwVeL3JC6z60zllG1BJ4Y7knov8E93+dUFmV97eEubv+R4C91tzm0xlp84k6+XHL6G+1GXIcRiPh4/gDZyonaVV4M0WQgnk4eQ5V6Cyl06/LhjyxtbbSK2RieByYdDwrXPyaBstpOvrb5ThSfLqq1rMc8zH1spXvAoa0uox52OwyJaSXs+ix2n/hF3LqFs9+tXRf6dSDJKPtWWPCeVxi5h19kKrmGpqHg2CeaKZtqq5pBe2iv3C1cH37HnVlOoIg/Sw7oplT5xRn5MJUOeM16P3ZlrK8VpElPf5L5vHbZo6xnHbeq8hupzuze0DW6TzxwtmS8j7jLxRdc692z1tkt6yycbDNIBP3X2hZggmrxDdHu0O+xebf85DNKE1fEQH89bMmz/KzdIs2A3fQMxzZdPUfgXAAD//+p1QccAAAAGSURBVAMA158Z4i6qP88AAAAASUVORK5CYII=',
  lexus: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAF0UlEQVR4AcSaachuUxTHn+sarjnznKEMX8xTCSlCElFuISRDpvDxGj5ICCWZIxlSfCDchCIyfTALZUwk8zy7873/33nOPu9617OHc97nPPe+rXXWuNc5a+999t5nPe9qg37+ZinMdsI7hIuFyzP4umx7C9cTjg3jJnCpnmChcJnwa+EFwtWFOThQxneFfwtJ9GHRGcNMEqC339IdufnNomsKY/CPlJ8L3xfm4GQZvxACj3Ppgl0TeErB6e39RC3Qm1dKQXIB15e8i3AvYQmelcO6whOEdMwxoq2gbQLbKxqBjxW18KiE2cINhNcKY7BDTOl0F0m+VxjgaTHvCYvQJoHbFOUroYXvJKwhnCtkRESSEKZHyoF3AhtTiY6CBxk5FgT4JJYS4OHpHRvgcAnbCJcIS8BD5O7B1HvTBGEhYAr+W+tYEBj5ZIykQQHuEvqH31C6F4Vt4Y2CY2p6scT+bNouNfw0NpXAefICRRpYR9xfwrZwuhxTK5RMg3d0+U2Ygs2d4RcnV2IsAXqZ3q8c6gvD+n/NtyUPFhz9ShZz5z0L+k3EMKVFpiCWwB9T5orzPVEpC5cHCvaTCvZg5j2zSypTmukV7AOfwN2NZcjcKWLnosRWcEbB67GC3ZrZI341iu8NP5LAucbIEnahkduynxYc9yjYY+atjJIRWDvIdgT8isHhLPi1pRvJkd1XJAr05IdRS15JZzKdgte3gbEJHBCUNf2xpl3IRwXnmbxPIaTtGDqKE0Azhc4KXjXdtaZdyBZy3lKYgo9lKO3acknCl85yP3IYAV5W5ICfBaYDnfZyRdrtGdF1Vb1iGpwGTwKs8XbDeR5DR9xR/sQRiQJnfuZx1NhBeYPznUMCnGus/hYrtORzLyZnmVNbxim5PeMcdiOBq52So6xTZcWDZOUsLxKF26PafpTzSKC06ZRu9VLB4eKCvat5gWkwlwTAoAvH2CAbGmXZK+x5xTtd4hU9yPaoM8s+PLG7vmic32mXwltThjH0fGs3zX0CdrdrnBKMb+vd7Ceit40jUwVp2vuH8HLjGGGoOETUlYqV55yKm/DFP3BuPttHYc3fySocT9nFqXoT59hIPgG7oVk/z1/nFU4OH+pO3YvIB1cTiAT+bKTBYC3D59h5GeM4551M2Ma0acOJIYEbRbvAtCGMNDw7opuUaj4JPOSi7+9kL1Jx8zor88Fh5T55dn0b7yoSaD4Oasv5NU0RVpiUDf0k1n7iztblZaGFT0jAz9nqmGq9HN+mtEKSfSN7FIUu+zgLSADFTVxqxIkaUC2OkEUjmlWj4LeI5ovscvcMpROkL3q55itFpMTSJECvUqcMdz4zMAlK+SVXVUs0603dVK7DFCLywVwMlr7MqJT5BcA0nyi7T4huE/ggKGt6hGhpzd9WPhwr+KmJEjz4jXR8H/8kyijx0v8nnnO8RY7uHI2pef4gO+1oz0rD0n69dExVlnVWIO4TUKYh2ATQ+KoCN0BfQj5D+S4G+UbYWg2oUjBKbP18sVGMssh+QXlkM/lSuKId7Q+TTGH4MlGm6tuifqWUagg+AWpBdupwtCj9QDGMNJnrNQprl+ORd9MnIP/Bkbqw5opUwKmTXqiElXjhOH6Fud+r4qtakGgDsQQwMtTQgPuKKdU85dIbUN2+x0R7TfyhwhFIJcAIbOy8Ke2x3PIiOVOvItVwW2jg2+KQ1B1SCeD/uy68aPYF4oMH+UnZ0onI2BFYZYjJfLfH5ScUx9dspZqCXAJ4sdQRnGUROeDxYkhkvqgfKalaA0U1yoWMODFtQ8rwJ1pFjC8lENqwLMaCHScHSub8CMc+crTkHNAZrCTUXult1n4/PZ5TAEY3V+2TyxDaJoA3w0ngRyRwc5EGiLO7JH5NwZZCevo++e0s9MD/TxD/KG/Iydw4Z4/ZTpGSduzU4y6v/HDI5ykPzkqn0N2AB+nWYsr7BbFs89ycnZRtv3Q2YgQ4ujMCtOPY7ivOCtseVgAAAP//PvPgRwAAAAZJREFUAwCWVvlowG80igAAAABJRU5ErkJggg==',
  mclaren: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAHCAYAAABOfc6SAAABUUlEQVR4AdSSTStFURSGj+sjwkSi+BWUosjARMqAAQkDQwZmRBRiImMTYzHyA0wxkP9hYEARIR/X85zO0ul0f8C9p/fZ71prr87e++xTSmrnaWerK/AF5aAWDjDKZt/hBY6hAf5VzQdoYpcncAstUAeLEPolKFU6wDATj+A1YamuGM278UpyTmJugWCnQBd5J0R9jbgZtiFqW8SNYL6J38MGTIM6ZXiGN6iHcvEAZxSvoQOUC/wQjIDyS7jRPC7iXJ4BkvEcu8QPcAjGU/gY+Gvs4/ZO4gdgnz15LqgvgTpnaINUcQCv65XKHKxDyAUuI8FXQe0xeKXSS1yUfYMUfe83XtQsBTeNpbLHtW7IhiDk+2eyxD/DD7qc5al5gD6iT2iFHjiCkF9sIhI85rziuIX8DUTtiV7Vz+DCWCo3lAbZcJe5PcF8Vgv7iADPx6RJ8gcAAP//YKHkAwAAAAZJREFUAwA0yEerqKtgwgAAAABJRU5ErkJggg==',
  mercedes: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAGT0lEQVR4AcyZV8gkRRCA16wIZ06n54MJc1bMigFzQJBTDCCKqIgBUYwoYuDMIgYwYUQfRBSMiD6YH0yg6BkQTCjmgDnc9w3bS/29M7M9+9/9d0vVVnWFnqmZDtU1C/fmzs9+ptPV5eA/4P8N+C/yWaC2+sBODibbyZlc/i/QG/sCei64CNgEXu9slNrq8yf8GeDYYIfjON+D03/g1eBi4LiwOI7XgvZln7DdoGsA59O9w+No6EJgDj8heAVUvx7Ut+OQWgf+KPBl8EcwB/vSx75Py5Vt7dIAFqWTb8FLwRw+QbAj6E0sC90BvA/8EPQJ6/sx/P2gdstBtd0J+hGYw/UIvgb1g7RDSQCb08Xf4ApghNdoLAmuBfpkIZ3gJazXBe3jdWiElWl4zRnQVhgVwEy83wQj/EbDibod1EkIqQX1SbFPYmqofWyN3Llk37AD+BRub7AR2gJwTD6YeV5Fe2nQSQdphV2D9oDAN7HOFft2Ukebp2jsBtZCUwCO43xV2IoeXAIhRbB/sHLsh2Yr69LsG4lGz9NYHRyCugB8lY7PaLwEjTfALrBzMHYeheZI1jkxLbP6nPbQ/Q4JMPoBjLABDZdDyJTCL1xtYzDCl7EhnwdwEULHIaSCy/h/H+wKvsXcx9Uml41qv4vBJWCCVWAOAQeQB3DxQNPrueFc0Bvvt3yNm/lPjXikyIf6c7B6JPC9GIDretS54cR2F36PGuPda2Slovxe7k2OMYBtkxB6JzgZqFutOqUI2cVdtp8JsiMTnwI4NQn69IQ+HZdsVuOYT8gak1bRgUFrKnKY7RTANTb66M5rqttvLjDEldCcKt3QdTIG4IoRE6eTVSygGEdGtbEZwNrZzb6atbs2fb1NPm26Jp8ofy424GcYwN0wCcznEz8uPbbF8cQWXanq12A40wDi6jPOphX6q9iTqv/6v0kdH/tdmqH22d6FBpAa0hv8q8di6Zotlub5LeoiVdzIpuUBPFvURbPRw6jabnIZ9KbHkLHhieiZB/BNVHbkPXIeWuDjAeX7Arsmk7eiIg8g6kp5kz8P4/mRs83f1MDdNU+Z23ySzhNc4ifkQgqrtVWmED0qxlWh0K0yc0l11TuoapX/TdjR8zewZ3k/PY+bT3awbzJ9FIUIKYIto1UewClR2cJbWfPA32LSSeVbsJTiWxnleHo0MADrNUlmMSrxddQ6j+O9NLd/jE7iskezEVy9nBceXxuNUKwBJrjLAM5LLWjbpNoU/R/gKDBACwA+zYMxdmWS3wJeHaQVfkdrUQFSC/GwNMsAPCxHy7gzJ7lD620a3ghkCMxeH0Kq3j7rCgAuf+q0sXKnDy5DoN6iwllDml5vm0w22w59bUaddDcnpk/fgd4I1oGJ3/oozGYPh5aCNSd9rOp5s3V+VyKcDUa4IzSqY6YBKPMJS0Vfv3LRJXIjhRk6NNRvjzy/CKJisK5qjdSn7pKcOzonrdZ5LeffJsGgOq+rUJYfIU0JfMVuUuoduz4pLyQ6OZWpm1v4NB3Zt2janPpfCrn34j3BVqCuGhUpAKU6ScVUuvAE5FPWzielbirQooDXtL6aMuRYnjTY6j40qhj+dIIMwLKKdX3H+UA4xYyVEgtrX2XX3Te1YwDKqnElA1rrvwI6v+F4bmBVMIHtxA/lQlbiLOklg3NgNgTnF0znwreBCcxi40o0FICGK/kX0PKeEymIpoR1mTVliReztBjbtQGYrrp8RUOXMtf7KJuXvFmxX2jiNRzSfkOIstoANPD71jEyAd+Dd0hB5il48M+zg724oqk3ZCLkkzhqrT/GOow6J/V3MK7VkLkK9mlGekvWq5tm41G3LQD7cQLtIhPQZMr0w68m7o5B1We7Eb+3uTHapxlp9LZAoC7KJvCjAtD4Bf68UfcF2AH43cr58gGS/cCu4CZlgue4jnVP+3HddxJ/ZqMNSwLQ3wnlOdZvuLYj+qn0cQRu7y5z3tRxtP0utiJUMCU5AsZ0xMO/tn4QrysC+41sNWxNHyDtUBpA6sXClGPVrdybSPJEDdKbuh3Bi6BVDu1MCh+gbZ5fd/jXxiOqfedfKXFrhq4BpJ7MHPX1MFT0pJJjRh2CZsL25RvK1KObOo62arZwVXKsegw07b612bTSGKzfmt1nnLx+N7up0oz5NwcAAP//K2q/jAAAAAZJREFUAwCv4vPOSkE7OgAAAABJRU5ErkJggg==',
  peugeot: 'iVBORw0KGgoAAAANSUhEUgAAACwAAAAwCAYAAABqkJjhAAAH4ElEQVR4AczZBax1RxEH8FPcHYK7O8HdAyE4AYI7gRAgEAgOwTU41NvUU/fU3ds0ldTTNvWm7q7/3+nd9/aet/fed7/3Je3L/M/Mzs7ZM29ldnbvvbrpf/dO9cODJwUfDtYKDgwuDe6ocHvkW4NbgpuCG0Yg06ljU7+jjYNit3bwkcA3fOs+kSdScfglsfh2sE2gIQ1fH/mI4N/BZwMf/Uv4W4LHBGtU0I4P3Te6+wcPHIFMp45N/Y423hy7Pwf+Kd/wrcNS9m0+8GXblPn20vBOIyrekcKewVcDDWn4QZFfFXwh0Ogu4WcGq5u0qW3f8K1X5wO+zQe+fCVlvr01/A4Oh3f/yuPU4MrgnkZ84tt/OFYcJk/DR1P522Cz4NAAGcL6fcNIbxr9KsKfAnM+rDOsW0XYOzg2eGLwkGDfYPPgd4E5rD1IsU2tyoti+ung+cH7AvPxN+G/CIzEf8On0eGp/HVgeL0fsacX5/no4LTgguCdganoWz+PfEpgYbL5YeSfBTsFY9Ry2BAcF6tPBBaZFR+xpyPz1CNh3c15PDJ4RPDYoPSwBfy0lF8X/DEoZA6+PYWvB+bnbeE1WUvKl+RxTvD74IPBGLUcFg1OjJVe1SsRO722boSfBp8KkCG+LIJ/0EcskBQ7vXZ2BFgzHH0sDzZXhwuVvmuhmWo/ic7U4WDE6eTFoUVxstaLHl+L4g/BFsGqkiH3T5be3S4NGYVvhIsSYT1t2T8bj5bDZWga5ne/quXwqnj12rwk7GwYbqrsFw4WzSaRLVSjs2ROpm4uWh0Om5Pm+BX5sh3pk+EW1/vDbePCl/LHU94hMC3M6Yjz00odtvfvlc9a9b8MvzYoU+q6yH8L5AkvCn9OIMKwlQKwE4+jXj6txOEv5zNC2dHhPg4Rp5LNhsMFNqOLp74xqOTw+QPdcosSGrH4B6MXHjfihX0zwunBVcGQvheF74oMT44snwibSedxWHZUYujMN2Kwa2AblRZG7Hz4KRHE2bBugzz0PEefHdm0eVM4Ehp3jGCBCpVyBCmorC3qqWRzOorD+8fMHAubSnrUsMuLRYUyrHrovOpNU0W2Zb5S757HwQGy+Xwogs1pt3BthHXeP54wBc9L3cEctuO8MYVZdGEMbLtyV5FBr0Y1k/4/w4IPJ8dG2zrk9ZFbpJP2YGzo5L0tI7pH5aEh00ZeKn/YOrpzg+WQnGSanbZfGAO9bQHb9VJcQvLkSzlsf3/Nkuq7FNJEW6nsyjwThsTbu2qX95Qc1ZayPyGw1hX5AxEmjbbk6RIOC+QWUWzHSO5bhoejzl/TQtDDxt5eLNhAFktdJ/uTftpIaj3ZtHsmoYHHR3c7h8M7hoaEXPCZCP05KtwonBD+uWASsZlU19Lbwi3OYd3QD/X8tDA7AoVQZNKTa9hW9YbQpH6PUaV5LDSJoyNVzx7aP2c/th+Z2A1H4gKzqBcKI+FZ4X3UKQ5LWn4U5QKNBI6tE1noC1sg81jeIJYWpRPuNaUwg8uDtcFMhMALzihCxXVMn1sXhxk5qlQ2vShvteD+2ZcWHw+IaDPYOBxJ6tcnzAHRh7mjGA4vy8PRKWyM5CNn0RSHyU4IeAuyrKK3in+cgkVoizUPDZeTQ9RzUXG6vORwoINKuXC7aS/XDjv+1EPcG1QPw/KMlOW2wp05nWLniLRR13WiTdhcVKaFl76Uh3gcNkbfT+k7QU+1w3qJM31F42HI4RWps5JFjaMiu9n5YnhNjvp1eZasPVt/y86id5Tq62qHKSQthpg8hOO5najo3cjYId0/FF3hkzaiUj/kNhd5Rks/Fi6HDhvyer4OG3CacGi0kayXSnN4OHfdvQ1XfkynUj01akMpwMtrxdBheYXjjOSmtivyUyNw0CIw54fRI9UdnYuQbpl//epv2PLNP1/S1t6Esheqx9siTzxmp66Qni5yzc1xFy61bpq8z4RKB1j5w1h1y+FDYvHuYFWo5AFjvTKlIVdUkxIhzjrcjr3ecpiBpHxsslMO0FrV/xvYTCsekEo5TCvu0g2PXDHvFnKJvlA9bLEnpSwKhC0hRx9RY1jx3iguD2pygViXyS4cHfWFSeUadjtrRFZX63t5Ug+rdJk3KZ7ays09p2C2BZtGqENfit39PCo4wz0hZblH2BLy/sSwOM1hLT03DyffsCXkQGnhPbiqEZvrj/mny2Yk1nLGzwiTdkXfcr50CqmaXRRnOawnDek/Fl8Zk5zr6p5y7D8mFqVXvety5QXRye5eGT6J/poK5z8n6YhtmuWwt+S974owHP6oepID1/P2PdGWuwrZnPs0OYJLk1Q1yYbkvb83ayvlchxmLtGxBTvXKddwZLfzlaO8XpZushE1JE1+MlBuwTHMlVY53bRsFnTLddgLQp2byFa+emMM/DzAwYidf9CuSDYCeAtGzvZrarXql+jmcdjLT8/D4bR1gBS3v5X6NwTIFo47BOBDOP7bUXXEsG5ieV6HNeT06neKVnalvvzK5G5NuQXHLimpH2Ba9RN1q+KwxmzdbozcWaxBsUz4ngRr59ibQmHzkQbme2PR2qWe+wxD7r5ssaYtuZOzQG25HG5bzdCuxGFNW2za8MuRzcDhlL6Gmx510la2drq6fi5ZA3O90LWtvxu1tvw46P7NsUlyZPt2K6mOTcxWRhpaWQvjb4sin4/KwdQO5+rATwVRrR66EwAA///PF0FxAAAABklEQVQDAF1TbIzMucdYAAAAAElFTkSuQmCC',
  porsche: 'iVBORw0KGgoAAAANSUhEUgAAACYAAAAwCAYAAAB9sggoAAAIUklEQVR4AbTZBYxtSRHG8fNgcXd3dwguYSEQ3CVAwuIQNGiCu0MIHiR4sOCuARZ3dw/urGHL6v93Mj1777yRO7tvJ/3dqpbTXae6uqr6zEmm1f/O3tDrhleHQ8Mx4ahwePh3OHgN/4pq02fMYdVfE64fzhFWKlsJdvKefnj4WjD5j6P3D/jvRF8SPhV+E04R0DNE4TTRu4bnh3eHF4cDw5nD/cIPgnm+EX1ksFZkuSwKdqq6vh+ODF8MHwo/DL8NlwhPDbT28ujHgkVOHaXFS0UfEAh/4+g7w6PDvcPQ8EXjnxYuG/YEL/PB6OeDNQlMhqrTRLBPxh0dvhruE04arhK8+S2jFwjGfSG6X1BM9ssYW/O56PkCTf4++pBAE5HpkH682Aeizw2KFzprzO3Cr8LVgjE3i9ohshxowRvWcNNwuXDlsCd8K5w3eJPIXM7Wry2ITMbAy6q8K/wufDnQ8i2iXiIyGc/e9N1ZQ2CDr40q+q3x4CoEPVfUlu9PsPiJCj3wiCoGW8wiNDKMmJ3ZonM2Bh4avUiwjb+O/mEN+NfF227zGWNRWn5/7W8Ntw6KtWjVtr+wBi/hEM1bWX0up+2XHdDEs+MVAjw+xltdPfqmQLN/jjJq6r9M/IXDMwIt47XZBYvZXsKb07aZy5zmtm2EYafs+lrNMZehMZVP98OYLXBQ/LMCO3tO9GTh3OHp4Upht8Xcd+shc7DTZ8aPtSjEGvetjVuJTOsac+quWcuFwpPCmcLjwj+DLWaUD4z/afhjUPbv55Lh+BZb/oQe5mJokJKuU13bumBOjDfgHmyDvW/MRHNUbQu4Ccf7LXXoZ4OErXqCiy21Nlu3Y4eTcuOs366B1iJz4QAJosJ9DN4WOCTaB2hhX+BQgv13zLpG+bFHxQ8B+BjGeZbajN8ThWtHPxsWC1PYF5gFE8tMThDA/68fi4OtddTZ2+ive/pSP/ojcyH0zOyDn8NMRrADFiZ7UTz/FZm4CC6Bz/pFDXcJW5VFIbcas2r7LJhM4R09cavgJPI9nCVhhRsxjbDchHBCaxxtw0+0csjQmJPnxHGCBBE+OFPe+8Nry3uB68XrF0s3Gjm73Ni2WOd2nPJVMNuYBVtvshgKb/cTaFG/NOdB1d8c7hj4HunO9+LPE74evhs4UKbxzfj/BLbqgMhM7lmdf1wFs8Ys3DOTyWkOz16EF/TyNbCxz0TvFRSLvi/mqoEgnhP/BGc5GGE/Xp85zxjdbZkFMzH/5GE+S0D15n+vQQDHsyupCpdR82Rh+dfIBiSG2rU9JeYaQaLJTglcdVdlfSvZF7cgG7hiU8gubYNt40T/VNtPAkrY2KUiqF+6lvcEmozsVfSz0VWwrjGz/KgfJ5JLGIkeu+IyaOav9W9WjNfvJW7fAFlwZK8iZ/NyO+HnPTlrTD4k4sskTPz/OuTokYn25FJsbWDa8Cd71eSl0Lf5CdIbiWfshJdn0exOYPOzxggmgPNVto2d2VqCsCnJnckHxlZa7IgaaToysVVZgiRR3cmUi42QN57Ttx3IchA/5k0E5HssjGa0C9Ul1kHQYLxkb/g5bXIqho9nAqjMF10Vdm72/BymIy340pLto8XtJnII3tAAF5LIerlgnDkGvDA/VvOcvltnJ7hbHE1jf+spLsJV68nxtwnoVuDDuA526crFPbhpqffoUpFYchsa3ba89E6g8SMI5hbt6sY7rwI+TKptMa7BC7hpsbexzfpcBYewQtsLanSoDpimWXtuTm5E2hbh8B08BHPB6LmViggwBo40e9RRizF8tyF1EIMdFtoWPYQyflLok6IbMyDSzMbvTW8yWleg4ibDN3RxccJY5B91mPxVUcUFw0G4QhWps2A+fJ1bOTOgaXG4IdMN+llPrWmu+krlYY16ZfhEWCz7VWHo3AbXI0xJn2S/dsRNvSGTAyGQ49kgs7h5FeMj0yn9DIFcANwDGd4q8OVGas1uzAM0gp6uHymQywrfRRAHapzUjVRWMlyOQ+W+un5Lknv5GPKVJl0VFuRAGS6v/9Kede98bFRm8bOok+iwcNKvr+7kc0ux68UpFV00uLq5ja0LJm3xVjp3A1tGe77icNROKUP3kuItP/eYJqQ5tnPbeB9SCCNlor2apvf6CXcKDsW6YNXn/N4D+N2CUE6ojzEWAwfB5wK3bCZz9yZlSx+JvjG4RLvtx86F4NL3ueKBmennL0FiFzlBxXYJVRdfm4WbwPpMgLrcOLWyFduuDcRnAR6/pDENQorvCgx5t5BQelHuQcjywc6cr+iHoLQ44FSKiVL0uidpt/XwM0w0M2s/jrc3dlJ2C/mWo7821cSuCOJDnt0Y7aitd3g4XGPYpTxM34yNgmlkF+P4qq8KTtIh8vVQ7m9xz4oE6Gbg3I33DW2pfzPBvAXnaWuWBq9YkeOLk3ySUypO0gbB2dfsp9bmuljU3VW8jj2ubCaYXg+LZ952pzRl9EvwPAs+dz4vhpCyDx8E1e3ESKlc//hMX7cbuly2Eswob8zniHPcyE4YKbZnXTh8V8UThv2N+kdrJJQTKEOuunfZTjCjnR7pthjIw28Hcc8ztswpE7DdRxn3+etwCh0Oqburod2oefOyk2AWEfuo38Sbz7LcKnOwqGdlIou9NMXmzKl/sW+J30mwMfj0MQ7EdneBhsxF/JQeP3GuHfdzh1i5HE3Gbl9WFcwssgnjhR71reDk2SqOeoxxKjlTn0xH27bUQtsO2NApxnEj7IkR+/o4hrClwaPq0ilZBrfAt2lfCbsVbEzqK7ebt5yLH+LFh81wG/4BJvURwEfMHM+uRI+vYCaXIksuuQZfr8VEl1sZ7o0aAMbE7r4cCwAA//+/dgNiAAAABklEQVQDAJbQK2ZxYdkiAAAAAElFTkSuQmCC',
  toyota: 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAhCAYAAACfiCi5AAAFTUlEQVR4AbSYV6gsRRCG15wTxosRETFgejALPiiCvoiZq2IAr4oBA5gFE2bFHEEFFQVRHwTFLIgoBlT0SRC9mHMWc/i+dntOb53uPbOee5f6u6r+qp7pnp7tMIsOFsxveS6zPjgNPAX+acDY6cQ2ANZBzU7+bwdW47a3gdzQH7HngyvA7qAlxi4n+D6wjvX/wL4drAEmlkk7cCt3+At8CY4GLfFJx1iNM2dxinngc+C1b0T3lj4d8AZPcEWf1jHoso5Pcm+4RQK2x4+yHUTM2w/uC5DFax+P470eQy8GxooVxiWcRdAh3gOd5QOMrYCN2RD9CCjlHJwVQZSVIM4FpTyMsybwWl7zE+wse2L8Cc4GTRnXge+pdQkoxZv5Z32rJIN9UfBL98LSCbbXXBtuHVDKxTjfgKrUOrAcmQ5h+RQdBZ9SOdykTZMDYcxDJTmZ8jiQxdhR2Wnoj+HN8+ljJlmF0jbZNswpiR1YldBPIErtnY45+v7J1WIHiuvALcDXA5Xk0lTOXMytpNg2O9OFYge+6iKjxk6jbtPLF/+BjJdBFl+P/Bo4BWd+nF6rEczXSeGyA98mpl44tS1ZD3VsbrzErhYB+xT+6oVdM73XDbXAkOvamjuwP4GVQRaH3RUz++rfKM4ALdm5CLxZ2Nl8PhvorUFLnHW8Vxk/H+cqkMW2On0PcgceyJGh9o935dAu1WU4f4OXwLKglMNLZwb7sBD3tXoFzms762COyAV4blNQnTyoZQfmYPivRyV5NJX/FfLxacj5B/2ZFGeGDEcRavAuhdOh73AJOdcQwoNDKXI9tSv7tnBeG9XJr1gldxd+FhfYOXbAVTaT6ustCiyNHTmopmxE5CPwaYDcenB9xQVxmZB8c/CvtgNbBPLJ4OueRGGP70MvbLmbG3ivuIhCD16zKDDXDhT+WNON1iFkOKTCd9B5GWpW4q7UB+M1hf8l79XropN0IF7wAIgVgDcVmEmcwZx2bdTjMOJ+9E3gWpDFOsIV3weT+Yl0rQNLTXSF6ck2/ERoG+WGTByMfwK4F8xGXB9G6tc64AwxkjShM26O33HCa8X0vSJhB54J5HnBn9RNC0yj0kENvi99TUh82g7EJ74uSdOGCq6veGxs5e7SCvTglyDHszSqk3l24LPOnTJemDKzNaOuTb+tSp62WrEW/0YIuADOtwPycWl3VfTgYqwvnHlybu2Lg4ehHPcQn+0+ejOSNgelOCl0e6F7iDgfozp5r7P6GS8WaZ6VCzeZbqmTQfEqmETeDsluY9KqnEfAuPOxOsOYw+Rcnblx+usi6ObsyMI/Arv8bFKefQk1xXvbBttSJnUjHAPxPGold4h91wYPMtYRd1J8B1yty02YHPSM4vHRe8dEJ5mOix3wPOqusUsYGr+gywMJblVcwMqAXyJsSMmdWToNe1/4+EpDDWybm0LthNgBSYfXoftdZwh9P4E4nPFVG6Yk5UbMnORUCmN+0auEEuVBxZyH8LwnKolben3blohc1DqQY742ceEw5ucW9/VxF2tMeOhR13BqjYTzo5dPtjsqwmVx/+SWPvsjelwHTPSGVn5Hp4DvobOKu0ZPUuV/xyOhB5EiPZl+MLAxyaHYGLwOfM/9AODrgduJnAvqKR1TMWbqgFUcvk0wHMJn0Q4xKon1XTM+xJPPqE2jnrpyXO1D2YZ6XheVxM64e5Xz1Of3qBRoFTagFavxu0Fax0XpDuyWbFoJ1DjT/K/5v3Ca9Vuou1f5XrAxvRJDkl/o/MLmkxLO++5CPXyXXx9CtcFzEH5h2BLtRzTr+l87Ft8RQk0m/wIAAP//rMp6TgAAAAZJREFUAwBnbN88eJEzxwAAAABJRU5ErkJggg==',
};
function carLabel(tag, text, ...names) {
  const label = node(tag,text);
  const manufacturer = [...names,text].map(carNameKey)
    .map(name => manufacturerPrefixes.find(([prefix]) => name.startsWith(prefix))?.[1]).find(Boolean);
  if (manufacturer) {
    const [name,initials] = carManufacturers[manufacturer];
    const badge = node('span',undefined,'car-manufacturer-badge');
    badge.dataset.manufacturer = manufacturer;
    badge.role = 'img';
    badge.setAttribute('aria-label',name);
    badge.dataset.tooltip = name;
    const image = manufacturerBadgeImages[manufacturer];
    if (image) badge.style.setProperty('--manufacturer-mark','url(data:image/png;base64,' + image + ')');
    else badge.dataset.initials = initials;
    label.prepend(badge);
  }
  return label;
}

const uiIconPaths = {
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v2M3 7v12h16l3-8H7l-4 8',
  wave: 'M2 12h4l3-8 5 16 3-8h5',
  chevronUp: 'm6 15 6-6 6 6',
  chevronDown: 'm6 9 6 6 6-6',
  arrowUp: 'M12 20V4m-6 6 6-6 6 6',
  arrowDown: 'M12 4v16m-6-6 6 6 6-6',
  chevronLeft: 'm15 6-6 6 6 6',
  chevronRight: 'm9 6 6 6-6 6',
  wheel: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-2.5 1L4 8m10.5 3L20 8m-8 6v7',
  watch: 'M10 2h4m-2 7v4m6-8 2-2M20 13a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  checkeredFlag: 'M4 22V3m0 1h16v12H4m5-12v12m6-12v12M4 10h16',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v5m8-5v5',
  ruler: 'M3 8h18v8H3zM7 8v4m5-4v6m5-6v4',
  clock: 'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0Zm-9-5v5l3 2',
  reset: 'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  camera: 'M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Zm11 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  dock: 'M15 10v5h-5m5 0 6-6M18 18v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10',
  pop: 'M13 5h6v6m0-6-9 9m0-9H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4',
  aero: 'M3 6q9 6 18 0v4q-9 6-18 0V6Zm5 7v5m8-5v5M5 18h14',
  suspension: 'M8 3h8m-4 0v3L6 8l12 3-12 3 12 3-6 2v2m-4 0h8',
  exitFull: 'M3 3l6 6m-5 0h5V4m12-1-6 6m5 0h-5V4M3 21l6-6m-5 0h5v5m12 1-6-6m5 0h-5v5',
  full: 'M8 3H3v5m13-5h5v5m0 8v5h-5m-8 0H3v-5M3 3l6 6m12-6-6 6m6 12-6-6M3 21l6-6',
  settings: 'M10 3h4l.6 2.6 2 .9 2.3-1.4 2 3.4-1.9 1.8v2.4l1.9 1.8-2 3.4-2.3-1.4-2 .9L14 21h-4l-.6-2.6-2-.9-2.3 1.4-2-3.4L5 12.7v-2.4L3.1 8.5l2-3.4 2.3 1.4 2-.9L10 3ZM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0',
  sliders: 'M5 3v5m0 4v9m7-18v9m0 4v5m7-18v2m0 4v12M2 8h6v4H2zm7 4h6v4H9zm7-7h6v4h-6z',
  bookmark: 'M10 3H6a1 1 0 0 0-1 1v17l7-4 7 4v-9M17 2v8m-4-4h8',
  segment: 'M4 12h16M9 7l-5 5 5 5m6-10 5 5-5 5',
  clearBookmark: 'M10 3H6a1 1 0 0 0-1 1v17l7-4 7 4v-9M13 6h8',
  request: 'M8 3v10m-4-4 4 4 4-4M3 15v5h8m11-4a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-5-3v3l2 1',
  close: 'M6 6l12 12M18 6 6 18',
  star: 'M12 3l2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.3-.9L12 3Z',
  edit: 'm15 5 4 4M4 20l4.5-1 12-12a2.8 2.8 0 0 0-4-4l-12 12L4 20Z',
  trash: 'M3 6h18M9 6V4h6v2m4 0-1 14H6L5 6m5 4v6m4-6v6',
  update: 'M20 4v5h-5m5 0a8 8 0 1 0 .1 6',
  fitTrack: 'M7 3H3v4m14-4h4v4m0 10v4h-4M7 21H3v-4m4-2V9a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-2a2 2 0 0 0-2 2v1a2 2 0 0 1-4 0Z',
  importLap: 'M8 7V4h7l4 4v12H8v-3m7-13v4h4M3 12h10m-3-3 3 3-3 3',
  share: 'M15.4 5.5l-6.8 4m0 5 6.8 4M21 4a3 3 0 1 0-6 0 3 3 0 1 0 6 0ZM9 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0Zm12 8a3 3 0 1 0-6 0 3 3 0 1 0 6 0Z',
  circuit: 'M4 15c0-2 2-3 3-5l2-4c1-2 4-2 5 0l1 3c.5 1 1 1 2 1h2a2 2 0 0 1 2 2v4a3 3 0 0 1-3 3H7a3 3 0 0 1-3-4Z',
  compare: 'M3 5h7v14H3zM14 5h7v14h-7zM6 9h1m-1 4h1m10-4h1m-1 4h1',
  summary: 'M9 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M9 3h6v4H9Zm0 14v-3m3 3v-5m3 5v-7',
  resultsList: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-8v.1',
  gauge: 'M4 18a9 9 0 1 1 16 0H4Zm8-3 4-5M6 13h1m5-6v1m5 5h1',
  save: 'M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 0v6h10V3M7 21v-7h10v7',
  zoomIn: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6',
  pin: 'M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Zm3 11v7',
  lock: 'M7 11V7a5 5 0 0 1 10 0v4m-5 4v2M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z',
  unlock: 'M7 11V7a5 5 0 0 1 9-3m-4 11v2M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z',
  play: 'M7 4l14 8-14 8V4Z',
  pause: 'M7 5h3v14H7zm7 0h3v14h-3z',
  globe: 'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z'
};
function uiIcon(key) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', uiIconPaths[key]);
  icon.append(path);
  return icon;
}
function addButtonIcon(button, key) {
  button.classList.add('icon-button');
  if (!button.childElementCount && button.textContent) {
    button.replaceChildren(node('span', button.textContent, 'icon-button-label'));
  }
  button.prepend(uiIcon(key));
}
for (const button of document.querySelectorAll('[data-ui-icon]')) {
  addButtonIcon(button, button.dataset.uiIcon);
}
$('record-version').before(uiIcon('lock'));

const activeLoads = new Map();
const screenLoadKeys = new Set(['startup','session-index','primary-lap',
  'event-results','schedule','trophies']);
const loadingScreen = $('loading-screen');
const referenceTraceStatus = $('reference-trace-status');
const referenceTraceAnnouncement = $('reference-trace-announcement');
const loadingScreenLine = $('loading-screen-line');
let loadingScreenTimer;
function renderLoadingScreen() {
  const visibleLoads = [...activeLoads].filter(([,entry]) => !entry.views.length || entry.views.includes(view));
  const [foregroundKey,foreground] = visibleLoads.findLast(([key]) => screenLoadKeys.has(key)) ?? [];
  const status = $('header-loading-status');
  const label = foreground?.label ?? visibleLoads.findLast(([key]) => key !== 'reference-lap')?.[1].label ?? '';
  if (status.textContent !== label) status.textContent = label;
  if (!foreground) {
    clearTimeout(loadingScreenTimer);
    loadingScreenTimer = undefined;
    loadingScreen.hidden = true;
    return;
  }
  $('loading-screen-label').textContent = foreground.label;
  loadingScreenLine.classList.toggle('loading-line-compact',foregroundKey === 'primary-lap');
  const hasProgress = Number.isFinite(foreground.progress);
  loadingScreenLine.toggleAttribute('data-determinate',hasProgress);
  if (hasProgress) loadingScreenLine.style.setProperty('--loading-progress',
    Math.max(0,Math.min(1,foreground.progress)) * 100 + '%');
  if (loadingScreen.hidden && loadingScreenTimer === undefined) {
    loadingScreenTimer = setTimeout(() => {
      loadingScreenTimer = undefined;
      loadingScreen.hidden = false;
    },150);
  }
}
function beginLoad(key,label,...views) {
  const entry = {label,views};
  activeLoads.delete(key);
  activeLoads.set(key,entry);
  renderLoadingScreen();
  return progress => {
    if (activeLoads.get(key) !== entry) return;
    if (progress == null) activeLoads.delete(key);
    else entry.progress = progress;
    renderLoadingScreen();
  };
}

function handleSelectBoundaryKey(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !['Home','End'].includes(event.key)) return;
  const select = event.target;
  if (!select.matches?.('select:not(:disabled,[multiple],[size],:open)')) return;
  const owner = select.ownerDocument.defaultView;
  if (owner.getComputedStyle(select).appearance !== 'base-select') return;
  const options = [...select.options].filter(option =>
    !option.matches(':disabled,[hidden]') && !option.closest('optgroup[hidden]'));
  const next = event.key === 'Home' ? options[0] : options.at(-1);
  if (!next) return;
  event.preventDefault();
  if (next.selected) return;
  select.selectedIndex = next.index;
  select.dispatchEvent(new owner.Event('input',{bubbles:true,composed:true}));
  select.dispatchEvent(new owner.Event('change',{bubbles:true}));
}
document.addEventListener('keydown',handleSelectBoundaryKey);

function option(select, label, value) {
  const el = node('option', label);
  el.value = value;
  select.append(el);
}
const statusTimers = new WeakMap();
function setStatus(element, text, {error = false, temporary = true} = {}) {
  clearTimeout(statusTimers.get(element));
  statusTimers.delete(element);
  element.classList.toggle('status-error', error);
  element.textContent = text;
  if (text && temporary) {
    statusTimers.set(element, setTimeout(() => setStatus(element, ''), 20_000));
  }
}
function number(value, digits = 2) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}
const darkSurfaceDeltaColours = {'corner-loss':'#ef8f91','corner-gain':'#82d5a3'};
const lightSurfaceDeltaColours = {'corner-loss':'#9b353a','corner-gain':'#246844'};
let timeDeltaColours = darkSurfaceDeltaColours;

function timeDeltaClass(seconds) {
  const milliseconds = Math.round(seconds * 1000);
  return milliseconds > 0 ? 'corner-loss' : milliseconds < 0 ? 'corner-gain' : undefined;
}
function timeGapLabel(seconds, includeUnit = true) {
  if (!Number.isFinite(seconds)) return '—';
  const rounded = Math.round(seconds * 1000) / 1000;
  return (rounded > 0 ? '+' : '') + number(rounded, 3) + (includeUnit ? ' s' : '');
}
function lapTime(seconds, decimals = 3) {
  if (!Number.isFinite(seconds)) return '—';
  const unitsPerSecond = 10 ** decimals;
  const unitsPerMinute = 60 * unitsPerSecond;
  const rounded = Math.round(seconds * unitsPerSecond);
  const remainder = ((rounded % unitsPerMinute) / unitsPerSecond).toFixed(decimals);
  return Math.floor(rounded / unitsPerMinute) + ':' + remainder.padStart(3 + decimals, '0');
}
function spokenLapTime(milliseconds) {
  const rounded = Math.round(milliseconds / 10);
  const minutes = Math.floor(rounded / 6000);
  const seconds = Math.floor(rounded / 100) % 60;
  const digits = ['zero','one','two','three','four','five','six','seven','eight','nine'];
  const fraction = String(rounded % 100).padStart(2,'0').split('').map(digit => digits[Number(digit)]).join(' ');
  const minuteSpeech = minutes ? minutes + (minutes === 1 ? ' minute, ' : ' minutes, ') : '';
  return minuteSpeech + seconds + ' point ' + fraction + ' seconds';
}
const australianDateTime = new Intl.DateTimeFormat('en-AU', {
  day:'2-digit', month:'2-digit', year:'numeric',
  hour:'numeric', minute:'2-digit'
});
const australianDate = new Intl.DateTimeFormat('en-AU', {day:'2-digit', month:'2-digit', year:'numeric'});
const recordCutoffDate = new Intl.DateTimeFormat('en-AU', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
function recordingDate(value) {
  const text = value ?? '';
  const timestamp = text.match(/\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}Z(?=\.duckdb$|$)/i)?.[0] ?? text;
  return new Date(timestamp.replace(/T(\d\d)_(\d\d)_(\d\d)Z$/i, 'T$1:$2:$3Z'));
}
function dateLabel(value, formatter = australianDateTime) {
  const parsed = recordingDate(value);
  return Number.isNaN(+parsed) ? value : formatter.format(parsed);
}
function weekdayPeriod(date) {
  const weekday = date.toLocaleDateString('en-AU', {weekday:'long'});
  const hour = date.getHours();
  if (hour < 5 || hour >= 21) return weekday + ' night';
  if (hour < 12) return weekday + ' morning';
  if (hour < 17) return weekday + ' afternoon';
  return weekday + ' evening';
}
function lapLabel(l) {
  return (l.number === null ? 'Recording' : 'Lap ' + l.number) + ' · ' + lapTimingLabel(l) +
    (l.time && l.validity === 'unconfirmed' ? ' · validity unconfirmed' : '');
}
function lapTimingLabel(l) {
  if (l.time) return lapTime(l.time);
  if (l.kind !== 'complete') return l.kind;
  return l.validity === 'no official time' ? 'No official time' : 'No recorded time';
}
function addLoadedLapLabel(cell, sessionPath, lapId, resultsStage) {
  if (!sessionPath) return;
  const label = node('small', 'Loaded', 'loaded-lap-label');
  label.dataset.loadedPath = sessionPath;
  if (lapId != null) label.dataset.loadedLap = String(lapId);
  if (resultsStage) label.dataset.resultsStage = resultsStage;
  cell.append(label);
  updateLoadedLapLabel(label);
}
function updateLoadedLapLabel(label) {
  if (label.dataset.resultsStage) {
    label.hidden = Boolean(selected) || eventRace.event?.path !== label.dataset.loadedPath ||
      eventRace.event.session !== label.dataset.resultsStage;
    return;
  }
  label.hidden = !(ready && selected?.path === label.dataset.loadedPath &&
    (label.dataset.loadedLap == null || String(lap?.id) === label.dataset.loadedLap));
}
function positionListActions(key, empty) {
  const actions = $(key + '-list-actions');
  const container = $(key + (empty ? '-empty-state' : '-list-toolbar'));
  if (actions.parentElement === container) return;
  const focused = actions.contains(document.activeElement) ? document.activeElement : null;
  container.append(actions);
  focused?.focus({preventScroll:true});
}
function setListCount(id, shown, total, item) {
  const count = $(id);
  count.hidden = !total;
  count.textContent = 'Showing ' + shown.toLocaleString() + ' of ' + total.toLocaleString() + ' ' +
    item + (total === 1 ? '' : 's');
}
function addLoadedReferenceLabel(cell, sessionPath, lapId) {
  if (!sessionPath) return;
  const label = node('small', 'Loaded Reference Lap', 'loaded-reference-label reference-color');
  label.dataset.referencePath = sessionPath;
  if (lapId != null) label.dataset.referenceLap = String(lapId);
  cell.append(label);
  updateLoadedReferenceLabel(label);
}
function updateLoadedReferenceLabel(label) {
  const loaded = secondary && reference?.session.path === label.dataset.referencePath &&
    (label.dataset.referenceLap == null || String(reference.lap.id) === label.dataset.referenceLap);
  const staged = referenceSessionPath === label.dataset.referencePath &&
    (label.dataset.referenceLap == null || String(referenceSessionLapId) === label.dataset.referenceLap);
  label.hidden = !loaded && !staged;
  label.textContent = loaded ? 'Loaded Reference Lap' : 'Reference Lap Selected';
}
function referenceLapCells(driver, track, layout, car, time, version) {
  return [node('td', driver || 'Unknown Driver'), trackLabel('td', track || 'Unknown',track || layout),
    node('td', layout || 'Unknown'), carLabel('td', car || 'Unknown'),
    node('td', lapTime(time), 'numeric-cell session-best'), node('td', version || 'Unknown')];
}
function renderSessionDetailsMatchup(session, currentLap, comparison) {
  const matchup = $('session-details-matchup');
  matchup.hidden = !comparison;
  if (!comparison) {
    matchup.replaceChildren();
    return;
  }
  const loadedDriver = session?.driver?.trim();
  const referenceDriver = comparison.session?.driver?.trim();
  const sameDriver = loadedDriver && loadedDriver.toLowerCase() === referenceDriver?.toLowerCase();
  const loadedLabel = (sameDriver ? null : loadedDriver) ||
    (currentLap?.number == null ? 'Loaded Lap' : 'Lap ' + currentLap.number);
  const referenceLabel = (sameDriver ? null : referenceDriver) ||
    (comparison.lap?.number == null ? 'Reference Lap' : 'Lap ' + comparison.lap.number);
  matchup.replaceChildren(node('span', loadedLabel, 'selected-color'), ' vs ',
    node('span', referenceLabel, 'reference-color'));
}
function renderSessionCard(output, session, currentLap, empty, compare = false) {
  if (!session) {
    output.textContent = empty;
    return;
  }
  const track = session.trackName || session.track || session.filename;
  const title = node('span',undefined,'loaded-session-track');
  const name = trackLabel('strong',track,session.trackName);
  name.dataset.tooltip = track;
  title.append(name);
  const badge = recordClassBadge(session);
  if (badge) title.append(badge);

  const details = [session.driver, session.model || session.car, session.recorded && dateLabel(session.recorded)]
    .filter(Boolean).join(' · ');
  const line = node('span',undefined,'loaded-session-line');
  if (details) line.append(node('span',details,'loaded-session-description'));
  if (currentLap?.time > 0) {
    line.append(node('strong',lapTime(currentLap.time),'loaded-session-time'));
    if (compare && lap?.time > 0) {
      const gap = Math.round(currentLap.time * 1000) - Math.round(lap.time * 1000);
      const delta = node('span',timeGapLabel(gap / 1000),'loaded-session-delta');
      delta.dataset.faster = String(gap < 0);
      line.append(delta);
    }
  }
  line.dataset.tooltip = [...line.children].map(child => child.textContent).join(' · ');
  output.replaceChildren(title,line);
}

const loadedCardPulses = new WeakMap();
function updateLoadedCardPulse(output, key) {
  const previous = loadedCardPulses.get(output);
  if (previous?.key === key) return;
  previous?.animation?.cancel();
  const state = {key};
  loadedCardPulses.set(output,state);
  if (key && view === 'library' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    state.animation = output.parentElement.animate([
      {borderColor:'var(--rule)',backgroundColor:'var(--raised)'},
      {borderColor:'var(--accent)',backgroundColor:'color-mix(in srgb,var(--raised),var(--accent) 12%)'},
      {borderColor:'var(--rule)',backgroundColor:'var(--raised)'}
    ],{duration:620,iterations:3,easing:'ease-in-out'});
  }
}

function renderLoadedSessions() {
  renderSessionDetailsMatchup(selected, lap, secondary ? reference : null);
  const loadedSession = selected ?? eventRace.event;
  const output = $('loaded-session');
  renderSessionCard(output,loadedSession,lap,'No session loaded');
  updateLoadedCardPulse(output,loadedSession && JSON.stringify([loadedSession.path,loadedSession.session]));
  if (isEvoWorkspace()) {
    renderEvoReferenceCard();
    refreshEvoReferenceSuggestion();
  }
  $('open-loaded-telemetry').hidden = !ready || !lap;
  $('clear-loaded-session').hidden = !(selected || eventRace.event);
  syncCompatibleReferenceFilters();
  const pending = referenceSessionPath
    ? selected?.evoId ? evoReferenceSession(referenceSessionPath) :
      (settings.comparisonLaps ?? []).find(session => session.path === referenceSessionPath)
      ?? sessions.find(session => session.path === referenceSessionPath)
    : undefined;
  const comparisonSession = secondary ? reference?.session : pending;
  const comparisonLap = secondary ? reference?.lap
    : pending?.lap ?? pending?.laps?.find(item => referenceSessionLapId == null
      ? item.time > 0 && item.time === pending.best : item.id === referenceSessionLapId);
  const comparisonOutput = $('loaded-comparison');
  renderSessionCard(comparisonOutput,comparisonSession,comparisonLap,'No reference lap loaded',true);
  if (secondary || !reference) updateLoadedCardPulse(comparisonOutput,secondary ? referenceKey(reference) : '');

  refreshFastestSharedLap();
  $('clear-loaded-reference').hidden = $('remove-reference-session').hidden = !(comparisonSession || referenceSessionPath);
  document.querySelectorAll('.loaded-reference-label').forEach(updateLoadedReferenceLabel);
  document.querySelectorAll('.loaded-lap-label').forEach(updateLoadedLapLabel);
  document.querySelectorAll('.reference-match-guide').forEach(guide => { guide.hidden = !ready; });
  if (!$('telemetry-bookmarks').hidden) renderTelemetryBookmarks();
  refreshSessionComparison();
}
const visualiserNames = ['aero','suspension'];
$('setups-tab').onclick = () => setView('setups');
let finishScheduleLoading;
let schedulePresentation = 0;
const defaultScheduleZoom = 100;
const scheduleZoom = {lmu:defaultScheduleZoom,evo:defaultScheduleZoom};
const scheduleZoomButtons = [
  {button:$('schedule-zoom-out'),step:-10,limit:60},
  {button:$('schedule-zoom-reset'),limit:defaultScheduleZoom},
  {button:$('schedule-zoom-in'),step:10,limit:160}
];
function renderScheduleZoom(game) {
  for (const {button,limit} of scheduleZoomButtons) button.disabled = scheduleZoom[game] === limit;
}
for (const {button,step} of scheduleZoomButtons) {
  button.onclick = () => {
    const game = isEvoWorkspace() ? 'evo' : 'lmu';
    scheduleZoom[game] = step === undefined ? defaultScheduleZoom : scheduleZoom[game] + step;
    renderScheduleZoom(game);
    void lmu.setScheduleZoom(game,scheduleZoom[game]).catch(console.warn);
  };
}
function syncScheduleView() {
  if (!lmu.showSchedule) return;
  const evo = document.documentElement.hasAttribute('data-active-evo');
  const prefix = evo ? 'evo-' : '';
  const panel = $(prefix+'schedule');
  const retry = $(prefix+'schedule-retry');
  const active = evo ? !panel.hidden : view === 'schedule';
  $('schedule-zoom').hidden = !active;
  if (active) renderScheduleZoom(evo ? 'evo' : 'lmu');
  const keepBackdrop = active && retry.hidden && $('game-selector').open;
  const obscured = !retry.hidden || keepBackdrop || document.querySelector('dialog[open]');
  const top = !active ? false : obscured ? null : Math.ceil(panel.getBoundingClientRect().top);
  const finish = Number.isInteger(top) || top === false ? finishScheduleLoading : undefined;
  if (finish) finishScheduleLoading = undefined;
  const presentation = ++schedulePresentation;
  const backdrop = $('schedule-menu-backdrop');
  const backdropGame = evo ? 'evo' : 'lmu';
  const restoringLiveView = Number.isInteger(top) && !backdrop.hidden && backdrop.dataset.game === backdropGame;
  const clearBackdrop = () => {
    backdrop.hidden = true;
    backdrop.removeAttribute('src');
  };
  const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if ((!keepBackdrop && !restoringLiveView) || backdrop.dataset.game !== backdropGame) clearBackdrop();
  void lmu.showSchedule(top,backdropGame,keepBackdrop).then(async frame => {
    if (presentation !== schedulePresentation) return;
    if (restoringLiveView) {
      await afterPaint();
      if (presentation === schedulePresentation) clearBackdrop();
      return;
    }
    if (!frame || !keepBackdrop || !$('game-selector').open) return;
    backdrop.dataset.game = backdropGame;
    backdrop.style.top = frame.top + 'px';
    backdrop.style.width = frame.width + 'px';
    backdrop.style.height = frame.height + 'px';
    backdrop.src = frame.src;
    try {
      await backdrop.decode();
      if (presentation !== schedulePresentation || !$('game-selector').open) return;
      backdrop.hidden = false;
      await afterPaint();
    } catch {
      if (presentation === schedulePresentation) clearBackdrop();
    }
    if (presentation === schedulePresentation && $('game-selector').open) {
      await lmu.showSchedule(null,backdropGame,true,true);
    }
  }).catch(() => {
    if (!Number.isInteger(top) || panel.hidden ||
        evo !== document.documentElement.hasAttribute('data-active-evo')) return;
    clearBackdrop();
    $(prefix+'schedule-status').textContent = evo ? 'EVO Daily Racing could not be loaded.' : 'RaceControl could not be loaded.';
    retry.hidden = false;
  }).finally(() => finish?.());
}
function openSchedule() {
  $('schedule-status').textContent = '';
  $('schedule-retry').hidden = true;
  if (lmu.showSchedule) finishScheduleLoading = beginLoad('schedule','Loading RaceControl','schedule');
  setView('schedule');
}
$('schedule-tab').onclick = $('schedule-retry').onclick = openSchedule;
$('evo-schedule-retry').onclick = () => {
  $('evo-schedule-status').textContent = '';
  $('evo-schedule-retry').hidden = true;
  syncScheduleView();
};
if (lmu.showSchedule) {
  const scheduleLayout = new ResizeObserver(syncScheduleView);
  scheduleLayout.observe(document.querySelector('.masthead'));
  scheduleLayout.observe(document.body);
  window.addEventListener('resize', syncScheduleView);
  const scheduleOverlays = new MutationObserver(syncScheduleView);
  document.querySelectorAll('dialog, #game-selector').forEach(element =>
    scheduleOverlays.observe(element,{attributeFilter:['open']}));
}
for (const name of visualiserNames) {
  const button = $(name + '-tab');
  const indicator = uiIcon('pop');
  button.append(indicator);
  button.onclick = () => toggleVisualiser(name,button,indicator);
}
const navigationViews = {
  'library-tab':'library',
  'results-tab':'event-results',
  'viewer-tab':'viewer',
  'records-tab':'records',
  'open-trophy-standings':'trophies',
  'schedule-tab':'schedule',
  'setups-tab':'setups'
};
function setView(name, recordScope) {
  const changingView = name !== view;
  if (changingView) {
    if (view === 'records') notifiedRecord = undefined;
    if (view === 'event-results') {
      closeDriverLapTimes();
      $('event-race-stints').hidePopover();
      $('event-race-chat').hidePopover();
      $('event-vehicle-contact').hidePopover();
    }
    for (const id of listScrollContainers[view] ?? []) {
      const element = $(id);
      if (!element.hidden) listScrollPositions.set(id,[element.scrollLeft,element.scrollTop]);
    }
  }
  view = name;
  for (const [id, target] of Object.entries(navigationViews)) {
    const active = name === target;
    $(id).classList.toggle('active',active);
    $(id).setAttribute('aria-pressed',String(active));
  }
  renderLoadingScreen();
  $('schedule').hidden = name !== 'schedule';
  syncScheduleView();
  $('setups').hidden = name !== 'setups';
  if (name === 'setups' && changingView) void setupFileAction('library');
  $('library').hidden = name !== 'library';
  syncResultsView();
  const showTelemetry = name === 'viewer' && Boolean(lap);
  if (changingView || (name === 'viewer' && !showTelemetry)) hideScrollThumbs(document.body);
  $('viewer').hidden = !showTelemetry;
  $('viewer-empty').hidden = name !== 'viewer' || showTelemetry;
  if (!$('viewer-empty').hidden) {
    const evo = isEvoWorkspace();
    const resultsOnly = evo ? Boolean(evoResultId) : Boolean(eventRace.event);
    $('viewer-empty-title').textContent = resultsOnly ? 'No Telemetry Available' : 'No Session Loaded';
    $('viewer-empty-description').textContent = resultsOnly
      ? (evo ? 'This session has no linked telemetry.' : 'Only XML results are available for this session.')
      : 'Open a session from My Sessions to view its telemetry.';
  }
  $('records').hidden = name !== 'records';
  trophySection.hidden = name !== 'trophies';
  $('export-best-lap').hidden = !showTelemetry;
  updateViewerResultsShortcut();
  if (!showTelemetry) stop();
  if (name === 'library') { renderLibrary(); renderLoadedSessions(); }
  if (name === 'records') {
    renderRecords(recordScope);
    if (changingView) refreshRecordShareCount();
    if (isEvoWorkspace()) void refreshEvoRecords();
    else {
      void refreshFriendRecords();
      if (changingView) {
        void refreshSharedRecordLaps();
        void refreshTrophyStandings().catch(() => {});
      }
    }
  }
  if (name === 'trophies' && changingView) {
    if (isEvoWorkspace()) void refreshEvoRecords();
    else void loadTrophyStandings();
  }
  if (showTelemetry) scheduleRender();
  for (const id of (changingView ? listScrollContainers[name] : undefined) ?? []) {
    const location = listScrollPositions.get(id);
    if (location && !$(id).hidden) $(id).scrollTo(...location);
  }
}
const carClasses = ['GTE', 'GT3', 'LMP3', 'LMP2', 'Hypercar'];
const temperatureThresholds = [
  ['tyres', 'Tyres', 90], ['brakes', 'Brakes', 701],
  ['oil', 'Engine oil', 110], ['water', 'Engine water', 100]
];
const classOptimalTemperatureMax = {
  GTE: {tyres: 90, brakes: 750},
  GT3: {tyres: 90, brakes: 750},
  LMP3: {tyres: 92, brakes: 700},
  LMP2: {tyres: 92, brakes: 800},
  Hypercar: {tyres: 94, brakes: 850}
};
function hotTemperature(carClass, key, evo = Boolean(selected?.evoId)) {
  const category = evo ? carClass || 'other' : carClasses.includes(carClass) ? carClass : 'other';
  const byClass = evo ? settings.evoHotTemperaturesByClass : settings.hotTemperaturesByClass;
  const overrides = byClass?.[category] ?? {};
  if (Object.hasOwn(overrides, key)) return overrides[key];
  if (evo && category !== 'GT3' && Object.hasOwn(byClass?.other ?? {}, key)) return byClass.other[key];
  if (!evo && Object.hasOwn(settings.hotTemperatures ?? {}, key)) return settings.hotTemperatures[key];
  const fallback = temperatureThresholds.find(([channel]) => channel === key)?.[2];
  if (!Object.hasOwn(classOptimalTemperatureMax,category) || fallback === undefined) return fallback;
  return (classOptimalTemperatureMax[category][key] ?? fallback) + 1;
}
const orangeInterfaceColour = '#f59e42';
const greenInterfaceColour = '#2a6204';
const defaultInterfaceBackgroundColour = '#101513';
const defaultGraphBackgroundColour = '#171e1a';
const defaultCardColour = '#1d2721';
function backgroundColour(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
function isLightBackground(colour) {
  const [red, green, blue] = colour.slice(1).match(/../g).map(hex => {
    const channel = parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722 > 0.179;
}
let lightGraphBackground = false;
function textScale() { return 0.9 * (settings.textScalePercent ?? 100) / 100; }
function interfaceColourMode() {
  const mode = settings.interfaceColourMode;
  if (mode === 'orange' || mode === 'green' || mode === 'custom') return mode;
  const colour = backgroundColour(settings.interfaceColour, greenInterfaceColour).toLowerCase();
  if (colour === orangeInterfaceColour) return 'orange';
  return colour === greenInterfaceColour ? 'green' : 'custom';
}
function activeInterfaceColour() {
  const mode = interfaceColourMode();
  if (mode === 'orange') return orangeInterfaceColour;
  if (mode === 'green') return greenInterfaceColour;
  return backgroundColour(settings.interfaceColour, greenInterfaceColour);
}
const interfaceColourOptions = [
  ['header','Header','#131a16'], ['panel','Panels and Dialogs','#171e1a'],
  ['raised','Cards and Inactive Tabs',defaultCardColour], ['control','Inputs and Secondary Buttons','#202a23'],
  ['rule','Borders and Dividers',defaultCardColour], ['fg','Primary Text','#ecf2e9'],
  ['muted','Secondary Text','#a4b3a7'], ['button-ink','Primary Button Text','#ffffff'],
  ['focus','Keyboard Focus and Graph Cursor','#e8f0dd'],
  ['accent','Loaded Lap and Highlights','#c6f36c'], ['reference','Reference Lap','#f0a479'],
  ['warning','Warnings and Time Loss','#ff8787'], ['graph-grid','Graph Grid','#2a382e'],
  ['graph-axis','Graph Axes and Labels','#a4b3a7'], ['map-surface','Track Map Background','#111915'],
  ['map-brake','Track Map Braking','#ff4545'], ['map-throttle','Track Map Throttle','#32e260'],
];
const elementColour = (key, fallback) => backgroundColour(settings.elementColours?.[key],fallback);
const borderColoursLinked = () => settings.linkBorderColours !== false;
const linkBorderColours = node('input');
linkBorderColours.type = 'checkbox';
linkBorderColours.onchange = () => {
  const linked = linkBorderColours.checked;
  const change = {linkBorderColours:linked};
  if (!linked && !elementColour('rule','')) {
    change.elementColours = {...settings.elementColours,rule:elementColour('raised',defaultCardColour)};
  }
  save(change);
  refreshTheme();
};
const elementColourFields = interfaceColourOptions.map(([key,label,defaultColour]) => {
  const field = node('label',label);
  const input = node('input');
  input.type = 'color';
  field.append(input);
  if (key === 'rule') {
    const group = node('div',undefined,'border-colour-field');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Border colour settings');
    const link = node('label','Link to Cards and Inactive Tabs','border-colour-link');
    link.append(linkBorderColours);
    group.append(field,link);
    $('element-colours').append(group);
  } else {
    $('element-colours').append(field);
  }
  input.oninput = () => {
    settings.elementColours = {...settings.elementColours,[key]:input.value};
    applyAppearance();
    redrawSummaryPlots();
    if (key === 'raised') interfaceColourFields();
  };
  input.onchange = () => {
    save({elementColours:{...settings.elementColours,[key]:input.value}});
    refreshTheme();
  };
  return {key,input,defaultColour};
});

function interfaceColourFields() {
  $('interface-colour').value = activeInterfaceColour();
  const linked = borderColoursLinked();
  linkBorderColours.checked = linked;
  for (const {key,input,defaultColour} of elementColourFields) {
    const linkedBorder = key === 'rule' && linked;
    input.disabled = linkedBorder;
    input.value = elementColour(linkedBorder ? 'raised' : key,defaultColour);
  }
}
const cornerRadiusControls = [
  {key:'interfaceCornerRadius',id:'interface-corner-radius',property:'--interface-radius'},
  {key:'buttonCornerRadius',id:'button-corner-radius',property:'--button-radius'}
].map(({key,id,property}) => {
  const input = $(id);
  const output = $(id + '-value');
  function update(value) {
    const radius = Number.isInteger(value) && value >= 0 && value <= 28 ? value : 14;
    const cssValue = radius + 'px';
    document.documentElement.style.setProperty(property,cssValue);
    for (const popup of popoutWindows.values()) {
      if (!popup.closed) popup.document.documentElement.style.setProperty(property,cssValue);
    }
    input.value = radius;
    input.setAttribute('aria-valuetext',radius + ' pixels');
    output.value = radius + ' px';
  }
  input.oninput = () => {
    settings[key] = input.valueAsNumber;
    update(settings[key]);
    if (key === 'interfaceCornerRadius') redrawSummaryPlots();
  };
  input.onchange = () => save({[key]:input.valueAsNumber});
  return {key,update};
});
function applyAppearance() {
  for (const {key,update} of cornerRadiusControls) update(settings[key]);
  const root = document.documentElement;
  const interfaceColour = activeInterfaceColour();
  root.style.setProperty('--interface-colour', interfaceColour);
  const buttonFill = interfaceColour.toLowerCase() === orangeInterfaceColour ? '#ba5600' : interfaceColour;
  root.style.setProperty('--button-fill', buttonFill);
  const lightButton = isLightBackground(buttonFill);
  const linkedBorders = borderColoursLinked();
  for (const [key] of interfaceColourOptions) {
    const border = key === 'rule';
    const fallback = border ? defaultCardColour : '';
    const colour = border && linkedBorders ? '' : elementColour(key,fallback);
    if (colour) root.style.setProperty('--' + key,colour);
    else root.style.removeProperty('--' + key);
  }
  root.style.setProperty('--button-ink', elementColour('button-ink',lightButton ? '#000' : '#fff'));
  palette[0] = elementColour('accent','#c6f36c');
  comparison[0] = elementColour('reference','#f0a479');
  root.style.setProperty('--button-shade', lightButton ? '#fff' : '#000');
  const background = backgroundColour(settings.interfaceBackgroundColour, defaultInterfaceBackgroundColour);
  const graphBackground = backgroundColour(settings.graphBackgroundColour, '');
  const lightInterface = isLightBackground(background);
  root.style.colorScheme = lightInterface ? 'light' : 'dark';
  root.toggleAttribute('data-light-interface',lightInterface);
  lightGraphBackground = !!graphBackground && isLightBackground(graphBackground);
  root.style.setProperty('--bg', background);
  timeDeltaColours = isLightBackground(elementColour('panel','#171e1a'))
    ? lightSurfaceDeltaColours : darkSurfaceDeltaColours;
  root.style.setProperty('--time-loss',timeDeltaColours['corner-loss']);
  root.style.setProperty('--time-gain',timeDeltaColours['corner-gain']);
  root.style.setProperty('--temperature-cooler',timeDeltaColours === lightSurfaceDeltaColours ? '#235c91' : '#83bdf2');
  root.style.setProperty('--fastest-lap',timeDeltaColours === lightSurfaceDeltaColours ? '#7425a3' : '#c084fc');
  root.style.setProperty('--background-text', lightInterface ? '#000' : '#fff');
  root.style.setProperty('--graph-bg', graphBackground);
  root.style.setProperty('--graph-text', lightGraphBackground ? '#171e1a' : '');
  root.style.setProperty('--text-scale', String(textScale()));
  for (const popup of popoutWindows.values()) {
    if (!popup.closed) popup.document.documentElement.style.cssText = root.style.cssText;
  }
  $('text-scale-value').value = (settings.textScalePercent ?? 100) + '%';
  for (const chart of chartRows) chart.cache = null;
  if (selected) {
    paintLapHistory();
    redrawSummaryPlots();
  }
  scheduleRender();
}
function settingsFields() {
  $('desktop-update-source-row').hidden = !settings.publicDesktopEdition;
  $('desktop-update-source').value = settings.desktopUpdateSource ?? 'community';
  $('settings-updates').hidden = !settings.desktopUpdatesSupported;
  $('settings-installed-version').textContent = document.title.split(' · ')[0] +
    (settings.appVersion ? ' ' + settings.appVersion : '');
  $('download-desktop-updates').checked = settings.downloadDesktopUpdatesInBackground === true;
  $('settings-primary-driver').textContent = settings.primaryDriver || 'Awaiting Confirmation';
  $('settings-confirm-driver').hidden = !lmu.confirmPrimaryDriver || (!settings.primaryDriver && !primaryDriverChoices.length);
  $('settings-confirm-driver').textContent = settings.primaryDriver ? 'Change Primary Driver' : 'Confirm Your Driver';
  refreshPreviousStatsDriver();
  $('share-track-records').checked = settings.shareTrackRecords === true;
  $('auto-upload-fastest-telemetry').checked = settings.autoUploadFastestTelemetry === true;
  $('notification-sound').checked = settings.notificationSound === true;
  $('manage-track-records').disabled = !settings.communityOwnerConfigured;
  if (!$('settings-panel-telemetry-data').hidden || $('telemetry-name-fields').childElementCount) renderTelemetryData();
  $('ignore-zero-lap-sessions').checked = settings.ignoreZeroLapSessions !== false;
  const server = settings.communityServer;
  $('community-host').value = server?.host ?? '';
  $('community-port').value = server?.port ?? 8787;
  $('community-https').checked = server?.https ?? false;
  $('community-key').placeholder = settings.communityUsesBundledKey ? 'Bundled shared key in use' :
    settings.communityConfigured ? 'Saved shared key' : '';
  $('community-settings-status').textContent = settings.communityOwnerConfigured ? 'Shared key and owner password saved.' : settings.communityConfigured ? 'Shared access key saved.' : '';

  updateDiscordSettings();
  interfaceColourFields();
  $('interface-background-colour').value = backgroundColour(settings.interfaceBackgroundColour, defaultInterfaceBackgroundColour);
  $('graph-background-colour').value = backgroundColour(settings.graphBackgroundColour, defaultGraphBackgroundColour);
  $('text-scale').value = settings.textScalePercent ?? 100;
  $('telemetry-graph-scroll-speed').value = settings.telemetryGraphScrollPercent ?? defaultTelemetryGraphScrollPercent;
  $('session-row-action').value = settings.sessionRowAction ?? 'load';
  $('settings-tab-live').hidden = settings.simTelemetryBetaAvailable !== true;
  for (const [id,key] of Object.entries(liveEngineerOptions)) communityRecordOption(id).checked = settings[key] === true;
  communityRecordOption('live-engineer-near-gap').value = liveEngineerNearGapMs();
  communityRecordOption('mute-community-records-during-races').checked = settings.muteCommunityRecordsDuringRaces === true;
  communityRecordOption('live-engineer-full-names').checked = settings.liveEngineerFullNames === true;
  $('sim-telemetry-close-to-tray').checked = settings.simTelemetryCloseToTray === true;
  $('windows-startup-option').hidden = settings.windowsStartupAvailable !== true;
  if (!$('settings-panel-general').hidden) void refreshWindowsStartup();
  $('sim-telemetry-announcement').checked = settings.simTelemetryAnnouncement === true;
  $('sim-telemetry-focus-window').checked = settings.simTelemetryFocusWindow === true;
  $('announcement-voice').value = announcementVoice();
  syncSimTelemetryOptions();
  $('sim-telemetry-volume').value = simTelemetryAnnouncementVolume();
  updateSimTelemetryVolume();
  if (!$('settings-panel-live').hidden) void refreshSimTelemetryOutputs();
  updateGameSelector();
  $('keep-popouts-above-main').checked = settings.keepPopoutsAboveMain !== false;
  $('show-all-tooltips').checked = settings.showAllTooltips === true;
  $('remember-popout-placement').checked = settings.rememberPopoutPlacement !== false;
  $('lock-window-1080p').checked = settings.lockWindow1080p === true;
  $('racing-line-spread').value = racingLineSpread();
  for (const type of ['telemetry','secondaryTelemetry','results','setups']) {
    $(type + '-path').textContent = (type === 'setups' ? settings.lmuSetupsFolder : settings[type]) || 'Folder not set';
  }
  const hasSecondaryTelemetry = Boolean(settings.secondaryTelemetry);
  $('choose-secondary-telemetry').hidden = hasSecondaryTelemetry;
  $('change-secondary-telemetry').hidden = !hasSecondaryTelemetry;
  $('open-secondary-telemetry').hidden = !hasSecondaryTelemetry;
  syncTelemetryMaintenanceButtons();
  refreshUnitFields();
}
let distanceReport, distanceRequest;
let savingPreviousStatsDriver = false;
const distanceNumber = new Intl.NumberFormat(undefined, {maximumFractionDigits:0});
const previousStatsDriverSelect = $('previous-stats-driver');
function refreshPreviousStatsDriver() {
  const primary = normaliseDriverName(settings.primaryDriver);
  const resultsNames = distanceReport?.folder === settings.results ? distanceReport?.data?.driverNames ?? [] : [];
  const names = new Map();
  for (const name of [settings.previousStatsDriver, ...primaryDriverChoices.map(driver => driver.name), ...resultsNames]) {
    const key = normaliseDriverName(name);
    if (key && key !== primary && !names.has(key)) names.set(key,name);
  }
  setRecordOptions(previousStatsDriverSelect, 'None', [...names.values()].sort((a,b) => a.localeCompare(b)),
    settings.previousStatsDriver);
  previousStatsDriverSelect.disabled = !primary || savingPreviousStatsDriver;
}
previousStatsDriverSelect.onchange = async () => {
  const status = $('previous-stats-driver-status');
  status.textContent = '';
  savingPreviousStatsDriver = true;
  previousStatsDriverSelect.disabled = true;
  try {
    const saved = await lmu.save({previousStatsDriver:previousStatsDriverSelect.value});
    settings.previousStatsDriver = saved.previousStatsDriver;
    refreshResultsDistance();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    savingPreviousStatsDriver = false;
    refreshPreviousStatsDriver();
  }
};
function resultsDistanceKey() {
  return JSON.stringify([settings.results,settings.primaryDriver,settings.previousStatsDriver]);
}
function favouriteDistanceRow(label, km) {
  const item = node('li');
  const row = node('div', undefined, 'favourite-distance-row');
  row.append(label,node('small',distanceNumber.format(convert('',km,'km')) + ' ' + displayUnit('','km')));
  item.append(row);
  return item;
}
const evoTrackLengthsKm = {
  'brands hatch': {gp:3.916, indy:1.944},
  'circuit de spa francorchamps': {gp:7.004},
  'donington park': {gp:4.020, national:3.186},
  'fuji speedway': {gp:4.563},
  imola: {gp:4.909},
  kyalami: {gp:4.522},
  'mount panorama': {gp:6.213},
  'red bull ring': {gp:4.318, national:2.336},
  'road atlanta': {gp:4.088},
  suzuka: {gp:5.807}
};
function evoTrackLengthKm(track, layout) {
  return evoTrackLengthsKm[trackCountryKey(track)]?.[trackCountryKey(layout).split(' ')[0]];
}

function evoDistanceReport() {
  const driver = normaliseDriverName(settings.evoDriver);
  const cars = new Map();
  const tracks = new Map();
  let km = 0, laps = 0, uncounted = 0;
  for (const result of evoEntries) {
    if (result.kind !== 'results' || !driver) continue;
    const length = evoTrackLengthKm(result.track,result.layout);
    for (const row of result.drivers) {
      const name = evoDriverName(row);
      if (normaliseDriverName(name) !== driver || !Number.isInteger(row.laps) || row.laps <= 0) continue;
      if (!length) {
        uncounted += row.laps;
        continue;
      }
      const distance = length * row.laps;
      km += distance;
      laps += row.laps;
      tracks.set(result.track,(tracks.get(result.track) ?? 0) + distance);
      if (!row.car_name) continue;
      const carClass = evoDisplayClass(evoMetadataClass(row.car_name,row),row.car_name) || 'Other';
      if (!cars.has(carClass)) cars.set(carClass,new Map());
      const group = cars.get(carClass);
      group.set(row.car_name,(group.get(row.car_name) ?? 0) + distance);
    }
  }
  const rank = (group, key, limit = group.size) => [...group]
    .sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0,limit)
    .map(([name,km]) => ({[key]:name,km}));
  return {uncounted, preferred:laps ? {
    km,laps,
    classDistanceKm:Object.fromEntries([...cars].map(([key,group]) => [key,[...group.values()].reduce((a,b) => a+b,0)])),
    favouriteCars:Object.fromEntries([...cars].map(([key,group]) => [key,rank(group,'car',3)])),
    favouriteTracks:rank(tracks,'track')
  } : undefined};
}
function renderResultsDistance() {
  refreshPreviousStatsDriver();
  const evo = isEvoWorkspace();
  $('results-distance').hidden = evo ? !evoEntries.some(entry => entry.kind === 'results') : !settings.results;
  const report = distanceReport?.key === resultsDistanceKey() ? distanceReport : undefined;
  const totals = report?.data?.drivers ?? [];
  const driver = normaliseDriverName(settings.primaryDriver);
  const evoReport = evo ? evoDistanceReport() : null;
  const preferred = evo ? evoReport.preferred
    : driver ? totals.find(total => normaliseDriverName(total.name || total.id) === driver) : undefined;
  $('distance-total').textContent = preferred ? distanceNumber.format(convert('',preferred.km,'km')) + ' ' + displayUnit('','km') : '';
  $('track-hours').hidden = evo || !preferred;
  const hours = Math.round((preferred?.trackSeconds ?? 0) / 3600);
  $('track-hours-total').textContent = Number.isFinite(preferred?.trackSeconds)
    ? hours.toLocaleString() + (hours === 1 ? ' hour' : ' hours') : '—';
  $('favourite-cars').hidden = !preferred;
  const classDistance = preferred?.classDistanceKm ?? {};
  const rankedClasses = (evo ? Object.keys(classDistance) : carClasses).flatMap(carClass => carClass === 'LMP2'
    ? ['WEC','ELMS'].map(lmp2Variant => ({carClass,lmp2Variant})) : [{carClass}])
    .map(category => ({category,label:evo ? category.carClass : recordClassLabel(category)}))
    .sort((a,b) => (classDistance[b.label] ?? 0) - (classDistance[a.label] ?? 0));
  $('favourite-car-classes').replaceChildren(...rankedClasses.flatMap(({category,label}) => {
    const favourites = preferred?.favouriteCars?.[label] ?? [];
    const value = node('dd', favourites.length ? undefined : '—');
    if (favourites.length) {
      const list = node('ol');
      list.append(...favourites.map(({car,km}) => favouriteDistanceRow(carLabel('span',car),km)));
      value.append(list);
    }
    const heading = node('dt');
    const badge = evo ? evoClassBadge(label) : recordClassBadge(category,label);
    heading.append(badge ?? label);
    return [heading, value];
  }));
  const tracks = preferred?.favouriteTracks ?? [];
  $('favourite-tracks').hidden = !tracks.length;
  $('favourite-track-list').replaceChildren(...tracks.map(({track,km}) => favouriteDistanceRow(trackLabel('span',track),km)));
  $('distance-confirm-driver').hidden = Boolean(settings.primaryDriver || !primaryDriverChoices.length);
  const status = $('distance-status');
  if (evo) {
    $('distance-confirm-driver').hidden = Boolean(settings.evoDriver) || $('results-distance').hidden;
    status.classList.toggle('explanatory-text', !settings.evoDriver || Boolean(preferred));
    status.textContent = (!settings.evoDriver ? 'Choose your EVO driver to see their distance.'
      : preferred ? 'Estimated from ' + preferred.laps.toLocaleString() + ' laps in EVO results.'
      : 'No distance available for ' + settings.evoDriver + '.') +
      (evoReport.uncounted ? ' Layout distance unavailable for ' + evoReport.uncounted.toLocaleString() + ' laps.' : '');
    return;
  }
  const problem = report?.data?.errors;
  status.classList.toggle('explanatory-text', Boolean(report && !report.error && totals.length && (preferred || !driver)));
  status.textContent = report?.error
    ?? (!report ? ''
      : !totals.length ? 'No driver distance available in the results files.'
      : preferred ? 'Estimated from ' + preferred.laps.toLocaleString() + ' laps in the results folder.'
      : driver ? 'No distance was found for ' + settings.primaryDriver + '.'
      : 'Confirm your primary driver to see their distance.') + (problem ? ' ' + problem + ' results files could not be counted.' : '');
}
function refreshResultsDistance() {
  const folder = settings.results;
  const key = resultsDistanceKey();
  if (distanceReport?.folder !== folder) distanceReport = undefined;
  if (!folder || (distanceRequest?.key === key && distanceRequest.revision === scanRevision)) return;
  const request = {key,revision:scanRevision};
  distanceRequest = request;
  const finishLoading = distanceReport?.key !== key
    ? beginLoad('distance','Calculating distance from results','library') : undefined;
  if (distanceReport?.key !== key) renderResultsDistance();
  lmu.resultsDistance().then(data => {
    if (resultsDistanceKey() !== key || distanceRequest !== request) return;
    if (distanceReport?.key === key && JSON.stringify(data) === JSON.stringify(distanceReport.data)) return;
    distanceReport = {folder, key, data};
    renderResultsDistance();
  }).catch(() => {
    if (resultsDistanceKey() !== key || distanceRequest !== request) return;
    distanceReport = {folder, key, error:'Could not calculate distance from the results folder.'};
    renderResultsDistance();
  }).finally(() => {
    if (distanceRequest === request) distanceRequest = undefined;
    finishLoading?.();
  });
}
function normaliseDriverName(name) {
  return String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function chartDriverLabels() {
  const knownName = value => {
    const name = String(value ?? '').trim().replace(/\s+/g, ' ');
    return /^unknown(?: driver)?$/i.test(name) ? '' : name;
  };
  const loaded = knownName(selected?.driver);
  const compared = knownName(reference?.session.driver);
  return [
    loaded || loadedTraceLabel,
    compared && normaliseDriverName(compared) !== normaliseDriverName(loaded) ? compared : referenceTraceLabel
  ];
}

let primaryDriverChoices = [];
let deferredDriverConfirmation = false;
function updateDriverConfirmation() {
  const selectedName = $('primary-driver-choice').value;
  $('primary-driver-confirm').disabled = !selectedName ||
    normaliseDriverName(selectedName) === normaliseDriverName(settings.primaryDriver);
}
function fillDriverChoices(current) {
  const select = $('primary-driver-choice');
  select.replaceChildren();
  if (!primaryDriverChoices.length) option(select, 'No recorded driver names', '');
  for (const driver of primaryDriverChoices) {
    const label = Number.isFinite(driver.laps) ? driver.name + ' · ' + driver.laps.toLocaleString() + ' completed laps' : driver.name;
    option(select, label, driver.name);
  }
  const preferred = primaryDriverChoices.find(driver => normaliseDriverName(driver.name) === normaliseDriverName(current));
  if (preferred) select.value = preferred.name;
  select.disabled = !primaryDriverChoices.length;
  updateDriverConfirmation();
}
function openDriverPicker() {
  $('confirm-primary-driver-title').textContent = settings.primaryDriver ? 'Change Primary Driver' : 'Confirm Your Driver Name';
  $('primary-driver-status').textContent = primaryDriverChoices.length ? '' : 'Record a completed timed lap to add a driver name.';
  fillDriverChoices(settings.primaryDriver);
  $('confirm-primary-driver').showModal();
}
$('settings-confirm-driver').onclick = () => {
  if ($('folders').open) $('folders').close();
  openDriverPicker();
};
$('distance-confirm-driver').onclick = () => {
  if (isEvoWorkspace()) {
    $('settings-button').click();
    $('evo-primary-driver').focus();
  } else $('settings-confirm-driver').onclick();
};
$('primary-driver-choice').onchange = updateDriverConfirmation;
$('primary-driver-later').onclick = () => $('confirm-primary-driver').close();
$('confirm-primary-driver').onclose = () => { deferredDriverConfirmation = true; };
$('primary-driver-confirm').onclick = async () => {
  const button = $('primary-driver-confirm');
  button.disabled = true;
  try {
    Object.assign(settings,await lmu.confirmPrimaryDriver($('primary-driver-choice').value));
    friendConnectionGeneration++;
    recordUploadStates.clear();
    recordRequests = [];
    recordRequestErrors.clear();
    requestedLapFailures.clear();
    $('confirm-primary-driver').close();
    loadRecordNotifications();
    settingsFields();
    renderResultsDistance();
    resultRecords = [];
    refreshRecordsFromScan();
    void scan();
  } catch (error) {
    $('primary-driver-status').textContent = error.message;
  } finally {
    updateDriverConfirmation();
  }
};
function bindTabs(listId, onChange, root = document) {
  const tabs = [...root.getElementById(listId).querySelectorAll('[role=tab]')];
  function select(activeTab) {
    if (activeTab.hidden || activeTab.disabled || activeTab.getAttribute('aria-selected') === 'true') return;
    for (const tab of tabs) {
      const active = tab === activeTab;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      root.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
    }
    onChange?.();
  }
  for (const tab of tabs) {
    tab.onclick = () => select(tab);
    tab.onkeydown = event => {
      const available = tabs.filter(item => !item.hidden && !item.disabled);
      const index = available.indexOf(tab);
      const target = {ArrowLeft:(index + available.length - 1) % available.length,
        ArrowRight:(index + 1) % available.length, Home:0, End:available.length - 1}[event.key];
      if (target === undefined || !available[target]) return;
      event.preventDefault();
      select(available[target]);
      available[target].focus();
    };
  }
  return tabs;
}
const resetSettingsScroll = () => { $('settings-panels').scrollTop = 0; };
const sharedGameSettings = [
  ['settings-panel-telemetry-data','settings-panel-evo-channels'],
  ['settings-panel-temperatures','settings-panel-evo-thresholds']
].map(([lmu,evo]) => ({lmu:$(lmu),evo:$(evo),controls:[...$(lmu).children]}));
bindTabs('settings-tabs',() => {
  const game = $('settings-tab-evo').getAttribute('aria-selected') === 'true' ? 'evo' : 'lmu';
  for (const panel of sharedGameSettings) {
    if (panel.controls[0].parentElement !== panel[game]) panel[game].append(...panel.controls);
  }
  renderTelemetryData();
  const live = $('settings-panel-live');
  if (!live.hidden) void refreshSimTelemetryOutputs();
  if (['settings-tab-folders','settings-tab-evo'].some(id => $(id).getAttribute('aria-selected') === 'true')) {
    void refreshSettingsFolderStatus(game);
  }
  syncSimTelemetryOptions();
  if (!$('settings-panel-general').hidden) void refreshWindowsStartup();
  refreshUnitFields();
  resetSettingsScroll();
});

bindTabs('settings-telemetry-tabs',() => { resetSettingsScroll(); void refreshSettingsFolderStatus('lmu'); });
bindTabs('settings-evo-tabs',() => { resetSettingsScroll(); void refreshSettingsFolderStatus('evo'); });
bindTabs('evo-session-tabs', () => {
  $('evo-workspace').scrollTop = 0;
  if (!communityPanel.hidden) void loadCommunityPage(1);
  else { communityScroll.disconnect(); finishCommunityList(); }
});

const setupEnergy = [
  ['Virtual Energy','GENERAL.VirtualEnergySetting'],
  ['Fuel Ratio','GENERAL.FuelSetting'],
  ['Fuel Carried','GENERAL.FuelCapacitySetting']
];
const setupElectronics = [
  ['Onboard TC','CONTROLS.TractionControlMapSetting'],
  ['TC Power Cut','CONTROLS.TCPowerCutMapSetting'],
  ['TC Slip Angle','CONTROLS.TCSlipAngleMapSetting']
];
const twoMotorMapClasses = new Set(['GT3','LMP2','LMP3']);
const setupMotorMapKey = 'ENGINE.EngineMixtureSetting';
const setupBrakeBias = ['Brake Bias','CONTROLS.RearBrakeSetting'];
const setupAbs = ['ABS','CONTROLS.AntilockBrakeSystemMapSetting'];
const setupRearWing = ['Rear Wing','REARWING.RWSetting'];
const setupWheels = [
  ['Compound','Compound'],['Tyre Pressure','Pressure'],['Camber','Camber'],['Brake Disc','BrakeDisc']
];
const setupSuspension = [
  ['Spring Rate','Spring','Spring'],['Tender Spring Rate','TenderSpring','TenderSpring'],
  ['Packers','Packer','Packer'],['Ride Height','RideHeight'],['Spring Rubber','SpringRubber']
];
const setupDampers = [
  ['Slow Bump','SlowBump','SlowBump'],['Slow Rebound','SlowRebound','SlowRebound'],
  ['Fast Bump','FastBump','FastBump'],['Fast Rebound','FastRebound','FastRebound']
];
let loadedSetup, comparisonSetup, setupBusy = false, setupUploading = false;
let setupLibrary, setupRefreshPending;
const setupGames = {lmu:{},evo:{}};
const setupFilters = [
  [$('setup-class-filter'),'All Classes',entry => recordClassLabel(setupVehicle(entry)) || 'Unknown Class'],
  [$('setup-car-filter'),'All Cars',entry => setupVehicle(entry).model],
  [$('setup-track-filter'),'All Track Variants',entry => entry.track ?? 'Unspecified Track Variant']
];

function setupVehicle(entry) {
  const classes = entry.vehicleClass.toLowerCase().split(/\s+/);
  const carClass = carClasses.find(value => classes.includes(value.toLowerCase())) ??
    (classes.includes('lmgt3') ? 'GT3' : classes.some(value => value === 'lmh' || value === 'lmdh') ? 'Hypercar' : undefined);
  return {model:entry.model.replaceAll('_',' '),carClass,lmp2Variant:classes.some(value => value.startsWith('elms')) ? 'ELMS' : 'WEC'};
}

function matchesSetupComparison(entry, baseline = loadedSetup) {
  if (!baseline || entry.id === baseline.id || entry.track !== baseline.track) return false;
  const vehicle = setupVehicle(entry);
  const loaded = setupVehicle(baseline);
  if (entry.evo || baseline.evo) return Boolean(entry.evo && baseline.evo && carNameKey(vehicle.model) === carNameKey(loaded.model));
  const classKey = (setup, car) => recordClassLabel(car) ?? setup.vehicleClass.toLowerCase();
  return vehicle.model.toLowerCase() === loaded.model.toLowerCase() &&
    classKey(entry,vehicle) === classKey(baseline,loaded);
}

function renderSetupPicker(picker,entries,selected,placeholder) {
  const filenames = new Map();
  for (const entry of entries) {
    const name = entry.filename.toLowerCase();
    filenames.set(name,(filenames.get(name) ?? 0) + 1);
  }
  picker.replaceChildren();
  option(picker,placeholder,'');
  for (const entry of entries.slice().sort((a,b) => a.filename.localeCompare(b.filename,undefined,{numeric:true}) || a.folder.localeCompare(b.folder))) {
    const name = entry.filename.replace(/\.(?:svm|carsetup)$/i,'');
    const duplicate = filenames.get(entry.filename.toLowerCase()) > 1;
    option(picker,duplicate ? `${name} · ${entry.folder || 'Setups Folder'}` : name,entry.id);
  }
  if (entries.some(entry => entry.id === selected?.id)) picker.value = selected.id;
  picker.disabled = setupBusy || !entries.length;
}

function renderSetupLibrary() {
  let entries = setupLibrary?.entries ?? [];
  for (const [select,placeholder,fact] of setupFilters) {
    const previous = select.value;
    const choices = [...new Set(entries.map(fact))].sort((a,b) => a.localeCompare(b,undefined,{numeric:true}));
    select.replaceChildren();
    option(select,placeholder,'');
    for (const choice of choices) option(select,choice,choice);
    if (choices.includes(previous)) {
      select.value = previous;
      entries = entries.filter(entry => fact(entry) === previous);
    }
    select.disabled = setupBusy || !choices.length;
  }
  $('setup-clear-filters').disabled = setupBusy || !setupFilters.some(([select]) => select.value);
  renderSetupPicker($('setup-file-picker'),entries,loadedSetup,entries.length ? 'Choose a Setup' : 'No Setups Found');
  const matches = (setupLibrary?.entries ?? []).filter(entry => matchesSetupComparison(entry));
  renderSetupPicker($('setup-comparison-picker'),matches,comparisonSetup,
    loadedSetup && !matches.length ? 'No Matching Setups' : 'No Comparison');
  $('upload-community-setup').disabled = setupBusy || setupUploading || !loadedSetup;
  $('setup-empty-description').textContent = setupLibrary?.unavailable
    ? (isEvoWorkspace() ? 'Save a setup in EVO to create its Car Setups folder.' : 'Check the Le Mans Ultimate installation location in Settings.')
    : setupLibrary && !setupLibrary.entries.length ? (isEvoWorkspace() ? 'Save a setup in EVO, then return to this tab.' : 'Save a setup in LMU, then return to this tab.')
    : 'Choose a setup from the list to view it.';
  renderCommunitySetupComparisonPicker();
}

for (const [select] of setupFilters) select.onchange = renderSetupLibrary;
$('setup-clear-filters').onclick = () => {
  for (const [select] of setupFilters) select.value = '';
  renderSetupLibrary();
  $('setup-class-filter').focus();
};
$('setup-file-picker').onchange = ({target}) => {
  if (target.value && target.value !== loadedSetup?.id) void setupFileAction('load',target.value);
  else renderSetupLibrary();
};
$('setup-comparison-picker').onchange = ({target}) => {
  if (target.value) {
    void setupFileAction('compare',target.value);
  } else {
    comparisonSetup = undefined;
    renderSetups();
  }
};

function setupDisplayValue(setup,id,compound) {
  const field = setup?.fields[id];
  if (!field) return;
  if (id === setupMotorMapKey && twoMotorMapClasses.has(setupVehicle(setup).carClass)) {
    if (/^safety[ -]?car$/i.test(field.label)) return 'Safety Car';
    if (/^race$/i.test(field.label)) return 'Race';
    if (/^(?:Index )?\d+$/.test(field.label)) return ['Safety Car','Race'][Number(field.index)] ?? field.label;
  }
  if (compound) {
    return setupVehicle(setup).carClass === 'GT3' ? 'Medium' : field.label.replace(/^\d+(?:[.,]\d+)?\s*%\s*/,'');
  }
  const fuelNeedsCalculation = id === 'GENERAL.FuelCapacitySetting' && field.label.startsWith('Index ');
  return fuelNeedsCalculation ? 'Calculated by LMU' : field.label;
}

function setupQuantity(label) {
  const match = /^(Index |[BPR])?([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[+-]?\.\d+)\s*(?:([a-z°%]+(?:\/[a-z]+)?)|(:)\s*\d+(?:\.\d+)?)?(?:\s*\([^()]+\))?$/i.exec(label);
  if (!match) return;
  const [,prefix,value,unit,ratio] = match;
  const suffix = ratio || unit === '%' ? 'pp' : unit ?? (prefix ? 'step' : '');
  return {value:Number(value.replaceAll(',','')),scale:((prefix ?? '') + (ratio || unit || '')).toLowerCase(),suffix};
}

function setupDifference(before,after) {
  if (before === after) return '';
  if (before === undefined || after === undefined) return 'Changed';
  const a = setupQuantity(before), b = setupQuantity(after);
  if (!a || !b || a.scale !== b.scale || !Number.isFinite(a.value) || !Number.isFinite(b.value)) return 'Changed';
  const difference = Number((b.value-a.value).toFixed(6));
  if (!difference) return 'Changed';
  const suffix = a.suffix === 'step' && Math.abs(difference) !== 1 ? 'steps' : a.suffix;
  return (difference > 0 ? '+' : '−') + Math.abs(difference) + (suffix ? ' ' + suffix : '');
}

function setupValue(loadedSetup, comparisonSetup, id, compound) {
  const before = setupDisplayValue(loadedSetup,id,compound);
  const after = setupDisplayValue(comparisonSetup,id,compound);
  const output = (setup,value) => node('output',value ?? '—',
    setup.fields[id]?.locked || value === undefined ? 'setup-value muted' : 'setup-value');
  if (!comparisonSetup) return output(loadedSetup,before);
  const pair = node('span',undefined,'setup-value-pair');
  const loaded = output(loadedSetup,before);
  loaded.setAttribute('aria-label','Loaded setup value');
  const comparison = output(comparisonSetup,after);
  comparison.setAttribute('aria-label','Comparison setup value');
  pair.append(loaded,comparison);
  const difference = setupDifference(before,after);
  if (difference) {
    const badge = node('span',difference === 'Changed' ? '≠' : difference,'setup-difference');
    if (difference === 'Changed') {
      badge.dataset.tooltip = difference;
      badge.setAttribute('role','img');
      badge.setAttribute('aria-label',difference);
    }
    pair.append(badge);
  }
  return pair;
}

function setupCard(loadedSetup, comparisonSetup, title, rows, headings) {
  const card = node('section',undefined,'setup-card');
  card.append(node('h3',title));
  const table = node('table');
  table.setAttribute('aria-label',title);
  if (headings) {
    const header = table.createTHead().insertRow();
    for (const [index,label] of ['Setting',...headings].entries()) {
      const cell = node('th');
      cell.scope = 'col';
      const text = node('span',label,'setup-column-label');
      if (index === 0) cell.append(text);
      else {
        const heading = node('span',undefined,'setup-value-heading');
        heading.append(text);
        cell.append(heading);
      }
      header.append(cell);
    }
  }
  const body = table.createTBody();
  for (const [label,...fields] of rows) {
    if (!fields.some(id => loadedSetup.fields[id] || comparisonSetup?.fields[id])) continue;
    const row = body.insertRow();
    const name = node('th',label);
    name.scope = 'row';
    row.append(name);
    for (const id of fields) row.insertCell().append(setupValue(loadedSetup,comparisonSetup,id,label === 'Compound'));
  }
  if (!body.rows.length) return;
  card.append(table);
  return card;
}

function setupColumn(...cards) {
  const column = node('div',undefined,'setup-column');
  const visible = cards.filter(Boolean);
  if (!visible.length) return;
  column.append(...visible);
  return column;
}

function setupNotesCard(loadedSetup, comparisonSetup, notesLabels) {
  if (!loadedSetup.notes && !comparisonSetup?.notes) return;
  const card = node('section',undefined,'setup-card setup-notes');
  card.append(node('h3','Notes'));
  if (comparisonSetup) card.append(node('h4',notesLabels[0]));
  card.append(node('p',loadedSetup.notes || '—'));
  if (comparisonSetup) card.append(node('h4',notesLabels[1],'setup-comparison-note'),
    node('p',comparisonSetup.notes || '—','setup-comparison-note'));
  return card;
}

function setupAxle(cardFor, axle, title, rows, thirdSpring = false) {
  const prefix = axle.toUpperCase();
  const fields = rows.map(([label,key,centre]) => [label,`${prefix}LEFT.${key}Setting`,
    ...(thirdSpring ? [centre && `SUSPENSION.${axle}3rd${centre}Setting`] : []),`${prefix}RIGHT.${key}Setting`]);
  const card = cardFor(`${axle} ${title}`,fields,thirdSpring ? ['Left','Third Spring','Right'] : ['Left','Right']);
  card?.classList.add('setup-wide');
  return card;
}

function renderSetups() {
  $('setup-empty').hidden = Boolean(loadedSetup);
  const hasValues = loadedSetup && (!loadedSetup.evo || Object.keys(loadedSetup.fields).length > 0);
  $('setup-workspace').hidden = !hasValues;
  $('setup-identity').hidden = !loadedSetup;
  $('setup-artwork').hidden = true;
  $('setup-comparison-legend').hidden = !comparisonSetup;
  $('setup-title').textContent = loadedSetup?.filename.replace(/\.(?:svm|carsetup)$/i,'') ?? 'Setups';
  if (!loadedSetup) return;
  const vehicle = setupVehicle(loadedSetup);
  if (!loadedSetup.evo && carProfileRow(vehicle) >= 0) {
    setVisualiserCarProfile($('setup-car-profile'),vehicle);
    $('setup-artwork').hidden = false;
  }
  const badge = loadedSetup.evo
    ? evoClassBadge(evoMetadataClass(vehicle.model),vehicle.model) : recordClassBadge(vehicle);
  $('setup-identity').replaceChildren(...[loadedSetup.track && trackLabel('span',loadedSetup.track),
    node('span',vehicle.model),badge].filter(Boolean));
  if (hasValues) renderSetupValues($('setup-workspace'),loadedSetup,comparisonSetup);
}

function renderSetupSection(workspace, section, ...cards) {
  const content = workspace.querySelector('[data-setup-section=' + section + ']');
  const visible = cards.filter(Boolean);
  content.replaceChildren(...visible);
  content.parentElement.hidden = !visible.length;
}

function renderEvoSetupValues(workspace, setup, comparison, notesLabels) {
  let viewer = workspace.querySelector('.evo-setup-viewer');
  if (!viewer) {
    viewer = node('div',undefined,'evo-setup-viewer');
    workspace.append(viewer);
  }
  const card = (title, rows, headings) => setupCard(setup,comparison,title,rows,headings);
  const cornerHeadings = ['FL','FR','RL','RR'];
  const corners = (title, rows) => card(title,
    rows.map(([label,key]) => [label,...cornerHeadings.map(prefix => prefix + key)]),cornerHeadings);
  const axleHeadings = ['Front','Rear'];
  const suspension = corners('Suspension',[['Wheel Rate','WheelRate'],
    ['Bump Stop Rate','BumpStopRate'],['Bump Stop Range','BumpStopRange']]);
  const axles = card('Suspension',[
    ['Anti-roll Bar','frontArb','rearArb'],['Brake Bias','brakeBias',undefined],['Steering Ratio','steeringRatio',undefined],
    ['Differential Preload',undefined,'diffPreload']
  ],axleHeadings);
  if (suspension && axles) {
    const table = axles.querySelector('table');
    table.setAttribute('aria-label','Suspension axle settings');
    suspension.append(table);
  }

  let notes = setupNotesCard(setup,comparison,notesLabels);
  if (!notes) {
    notes = node('section',undefined,'setup-card setup-notes');
    notes.append(node('h3','Notes'),node('p','No notes recorded.'));
  }
  notes.tabIndex = 0;
  notes.setAttribute('aria-label','Setup notes');
  viewer.replaceChildren(...[
    setupColumn(
      corners('Tyres',[['Pressure','Pressure'],['Toe','Toe'],['Camber','Camber'],['Caster','Caster']]),
      corners('Dampers',[['Slow Bump','SlowBump'],['Slow Rebound','SlowRebound']])
    ),
    setupColumn(suspension ?? axles, card('Aero',[
      ['Ride Height','frontRideHeight','rearRideHeight'],['Rear Wing',undefined,'rearWing']
    ],axleHeadings)),
    setupColumn(card('Electronics',[
      ['Traction Control','tc1'],['Traction Control 2','tc2'],['ABS','abs'],['Telemetry Laps','telemetryLaps']
    ]),card('Fuel & Strategy',[['Fuel','fuel']]),notes)
  ].filter(Boolean));
}

function renderSetupValues(workspace, loadedSetup, comparisonSetup, notesLabels = ['Loaded','Comparison']) {
  workspace.classList.toggle('evo-setup-workspace',Boolean(loadedSetup.evo));
  workspace.classList.toggle('comparing-setups',Boolean(comparisonSetup));
  if (loadedSetup.evo) {
    renderEvoSetupValues(workspace,loadedSetup,comparisonSetup,notesLabels);
    return;
  }
  const card = (...args) => setupCard(loadedSetup,comparisonSetup,...args);
  const axle = (...args) => setupAxle(card,...args);
  const setups = [loadedSetup,comparisonSetup];
  const hasVirtualEnergy = setups.some(setup => setup?.fields['GENERAL.VirtualEnergySetting']);
  const energy = hasVirtualEnergy ? setupEnergy.filter(([,id]) => setups.some(setup =>
    setup?.fields[id] && setup.fields[id].label !== 'N/A')) : [['Fuel Carried','GENERAL.FuelSetting']];
  const energyTitle = hasVirtualEnergy ? 'Virtual Energy' : 'Fuel';
  const motorMapLabel = twoMotorMapClasses.has(setupVehicle(loadedSetup).carClass) ? 'Motor Map' : 'Engine Mixture';
  const render = (section,...cards) => renderSetupSection(workspace,section,...cards);
  render('basic',setupColumn(card(energyTitle,energy.filter(([label]) => label !== 'Fuel Ratio')),
    card('Aero',[setupRearWing])),card('Electronics',[setupBrakeBias,setupAbs,...setupElectronics]));
  render('powertrain',setupColumn(card('Engine',[...energy,
    ['Rev Limiter','ENGINE.RevLimitSetting'],[motorMapLabel,setupMotorMapKey],
    ['Water Radiator Cover','BODYAERO.WaterRadiatorSetting'],['Oil Radiator Cover','BODYAERO.OilRadiatorSetting']]),
  card('Electronics',[...setupElectronics,['Regen Level','ENGINE.RegenerationMapSetting'],['Electric Motor Map','ENGINE.ElectricMotorMapSetting']])),
  setupColumn(card('Differential',[
    ['Power','DRIVELINE.DiffPowerSetting'],['Coast','DRIVELINE.DiffCoastSetting'],['Preload','DRIVELINE.DiffPreloadSetting'],
    ['Front Power','DRIVELINE.FrontDiffPowerSetting'],['Front Coast','DRIVELINE.FrontDiffCoastSetting'],
    ['Front Preload','DRIVELINE.FrontDiffPreloadSetting']]),card('Gearing',[['Ratio Set','DRIVELINE.RatioSetSetting']]),setupNotesCard(loadedSetup,comparisonSetup,notesLabels)));
  render('wheels',axle('Front','Wheels',setupWheels),axle('Rear','Wheels',setupWheels),
    card('Brakes',[setupBrakeBias,['Brake Migration','CONTROLS.BrakeMigrationSetting'],['Max Pedal Force','CONTROLS.BrakePressureSetting']]),
    card('Brake Cooling and ABS',[
      ['Front Brake Duct Cooling','BODYAERO.BrakeDuctSetting'],['Rear Brake Duct Cooling','BODYAERO.BrakeDuctRearSetting'],setupAbs
    ]));
  for (const [section,rows] of [['suspension',setupSuspension],['dampers',setupDampers]]) {
    render(section,axle('Front','Suspension',rows,true),axle('Rear','Suspension',rows,true));
  }
  const caster = card('Front Caster',[['Caster','SUSPENSION.LeftCasterSetting','SUSPENSION.RightCasterSetting']],['Left','Right']);
  caster?.classList.add('setup-wide');
  render('chassis',caster,setupColumn(card('Front Chassis',[
    ['Toe-in','SUSPENSION.FrontToeInSetting'],['Anti-roll Bar','SUSPENSION.FrontAntiSwaySetting'],
    ['Front Wheel Track','SUSPENSION.FrontWheelTrackSetting'],['Wheel Range (Lock)','CONTROLS.SteerLockSetting'],
    ['Front Diffuser','FRONTWING.FWSetting']]),card('Rear Chassis',[
    ['Toe-in','SUSPENSION.RearToeInSetting'],['Anti-roll Bar','SUSPENSION.RearAntiSwaySetting'],
    ['Rear Wheel Track','SUSPENSION.RearWheelTrackSetting'],setupRearWing])),
  setupColumn(card('Weight',[
    ['Vertical','GENERAL.CGHeightSetting'],['Lateral','GENERAL.CGRightSetting'],['Weight Distribution','GENERAL.CGRearSetting']]),
  card('Advanced Chassis',Array.from({length:4},(_,index) => [`Chassis Adjustment ${index}`,`SUSPENSION.ChassisAdj0${index}Setting`]))));
}

function forgetLocalSetup(id) {
  if (setupLibrary) setupLibrary.entries = setupLibrary.entries.filter(entry => entry.id !== id);
  if (loadedSetup?.id === id) loadedSetup = comparisonSetup = undefined;
  if (comparisonSetup?.id === id) comparisonSetup = undefined;
  renderSetups();
}

function revealSetupInLibrary(entry) {
  for (const [select,,fact] of setupFilters) {
    if (select.value && select.value !== fact(entry)) select.value = '';
  }
}

async function setupFileAction(action,id) {
  if (isEvoWorkspace()) return evoSetupFileAction(action,id);
  if (setupBusy) {
    if (action === 'library') setupRefreshPending = {id:id ?? setupRefreshPending?.id};
    return;
  }
  const loading = action !== 'library';
  const focused = document.activeElement;
  setupBusy = true;
  $('setup-clear-filters').disabled = true;
  for (const [select] of setupFilters) select.disabled = true;
  $('setup-file-picker').disabled = true;
  $('setup-comparison-picker').disabled = true;
  $('upload-community-setup').disabled = true;
  $('setup-browser').setAttribute('aria-busy','true');
  $('setup-workspace').inert = true;
  const status = $('setup-status');
  setStatus(status,loading ? '' : 'Reading Setups…',{temporary:false});
  try {
    const result = await lmu.setupFile(loading ? 'load' : 'library',id);
    if (!result || isEvoWorkspace()) return;
    if (loading && result.unavailable) {
      forgetLocalSetup(id);
      setStatus(status,'This setup was removed from the LMU folder.',{temporary:false});
      return;
    }
    if (loading) {
      if (action === 'compare') {
        if (!matchesSetupComparison(result.setup)) throw new Error('Choose a setup for the same car, class and track variant.');
        comparisonSetup = result.setup;
      } else {
        loadedSetup = result.setup;
        if (comparisonSetup && !matchesSetupComparison(comparisonSetup)) comparisonSetup = undefined;
      }
      if (result.entry && setupLibrary) {
        const {entry} = result;
        setupLibrary.entries = [...setupLibrary.entries.filter(item => item.id !== entry.id),entry];
        if (action === 'load') revealSetupInLibrary(entry);
      }
      renderSetups();
    } else {
      setupLibrary = result;
      const previousId = loadedSetup?.id;
      const downloaded = id && result.entries.find(entry => entry.id === id);
      if (previousId || downloaded) {
        let current = downloaded && await lmu.setupFile('load',downloaded.id);
        if (isEvoWorkspace()) return;
        if (current?.setup) revealSetupInLibrary(downloaded);
        else {
          if (current?.unavailable) forgetLocalSetup(downloaded.id);
          current = result.entries.some(entry => entry.id === previousId)
            ? await lmu.setupFile('load',previousId) : undefined;
          if (isEvoWorkspace()) return;
          if (current?.unavailable) forgetLocalSetup(previousId);
        }
        loadedSetup = current?.setup;
        const match = comparisonSetup && result.entries.find(entry => entry.id === comparisonSetup.id);
        if (match && matchesSetupComparison(match)) {
          try {
            const result = await lmu.setupFile('load',match.id);
            if (isEvoWorkspace()) return;
            if (result?.unavailable) forgetLocalSetup(match.id);
            const comparison = result?.setup;
            comparisonSetup = comparison && matchesSetupComparison(comparison) ? comparison : undefined;
          } catch {
            comparisonSetup = undefined;
          }
        } else comparisonSetup = undefined;
        renderSetups();
      }
      setStatus(status,result.unavailable ? 'The LMU Setups folder is unavailable.' :
        previousId && !loadedSetup ? 'The loaded setup was removed from the LMU folder.' :
        result.skipped ? `${result.skipped} ${result.skipped === 1 ? 'setup or folder could' : 'setups or folders could'} not be read.` : '',{temporary:false});
    }
  } catch (error) {
    setStatus(status,error.message.replace(/^Error invoking remote method 'setup-file': (Error: )?/,''),{error:true,temporary:false});
  } finally {
    setupBusy = false;
    $('setup-workspace').inert = false;
    $('setup-browser').removeAttribute('aria-busy');
    if (status.textContent === 'Reading Setups…') setStatus(status,'');
    renderSetupLibrary();
    if (view === 'setups' && focused?.closest('#setups') && !focused.disabled && document.activeElement === document.body) focused.focus();
    if (setupRefreshPending) {
      const {id} = setupRefreshPending;
      setupRefreshPending = undefined;
      if (view === 'setups' || id) void setupFileAction('library',id);
    }
  }
}
async function readEvoSetup(id) {
  const {entries,values} = await lmu.evoSetupLibrary(id);
  const entry = entries.find(item => item.id === id);
  if (!entry || !Object.keys(values ?? {}).length) return;
  return {...entry,evo:true,model:entry.car,vehicleClass:'',fields:values};
}

async function evoSetupFileAction(action,id) {
  if (setupBusy) return;
  setupBusy = true;
  const status = $('setup-status');
  try {
    if (action === 'compare') {
      const setup = await readEvoSetup(id);
      if (!isEvoWorkspace()) return;
      if (!setup || !matchesSetupComparison(setup)) throw new Error('Choose a readable EVO setup for the same car and track.');
      comparisonSetup = setup;
      setStatus(status,'');
      return;
    }
    const selectedId = id ?? loadedSetup?.id;
    const {root,entries,values} = await lmu.evoSetupLibrary(selectedId);
    if (!isEvoWorkspace()) return;
    setupLibrary = {unavailable:!root,entries:entries.map(entry => ({...entry,evo:true,
      folder:entry.car+' / '+entry.track,model:entry.car,vehicleClass:/\bGT[234]\b/i.exec(entry.car)?.[0] ?? ''}))};
    const selected = setupLibrary.entries.find(entry => entry.id === selectedId);
    loadedSetup = selected ? {...selected,fields:values ?? {}} : undefined;
    if (comparisonSetup && !matchesSetupComparison(comparisonSetup)) comparisonSetup = undefined;
    if (loadedSetup && id) revealSetupInLibrary(loadedSetup);
    setStatus(status,loadedSetup && !Object.keys(loadedSetup.fields).length ? 'Setup values are unavailable for this file.' : '',
      {temporary:false});
  } catch (error) {
    if (isEvoWorkspace()) setStatus(status,error.message,{error:true,temporary:false});
  } finally {
    setupBusy = false;
    if (isEvoWorkspace()) {
      renderSetups();
      renderSetupLibrary();
    }
  }
}

function communitySetupError(error) {
  return error.message.replace(/^Error invoking remote method 'community-setup': (Error: )?/, '');
}

function showSetupConfirmation(title,message) {
  $('setup-confirmation-title').textContent = title;
  $('setup-confirmation-message').textContent = message;
  $('setup-confirmation').showModal();
}

$('upload-community-setup').onclick = async () => {
  if (!loadedSetup || setupBusy || setupUploading) return;
  const {id,filename} = loadedSetup;
  const status = $('setup-status');
  let uploaded = false;
  setupUploading = true;
  $('upload-community-setup').disabled = true;
  setStatus(status,'Uploading ' + filename + '…',{temporary:false});
  try {
    const result = await lmu.communitySetup('upload',id,loadedSetup.evo ? 'evo' : 'lmu');
    if (result?.unavailable) {
      forgetLocalSetup(id);
      renderSetupLibrary();
      setStatus(status,'This setup was removed from the game folder.',{temporary:false});
    } else if (result?.alreadyShared) {
      setStatus(status,'This setup is already shared.',{temporary:false});
    } else if (result) {
      setStatus(status,'');
      uploaded = true;
    }
  } catch (error) {
    setStatus(status,communitySetupError(error),{error:true,temporary:false});
  } finally {
    setupUploading = false;
    $('upload-community-setup').disabled = setupBusy || !loadedSetup;
  }
  if (uploaded) {
    showSetupConfirmation('Setup Uploaded',`${filename} was uploaded to the community server.`);
  }
};

const communitySetupsDialog = $('community-setups-dialog');
const communitySetupSearch = $('community-setup-search');
const communitySetupQuery = communitySetupSearch.querySelector('input');
const communitySetupStatus = $('community-setup-status');
const communitySetupPreview = $('community-setup-preview');
const communitySetupPreviewCompare = $('community-setup-preview-compare');
const communitySetupPreviewStatus = $('community-setup-preview-status');
const communitySetupPreviewValues = $('setup-workspace').cloneNode(true);
communitySetupPreviewValues.id = 'community-setup-preview-values';
for (const element of communitySetupPreviewValues.querySelectorAll('[id]')) element.id = 'preview-' + element.id;
for (const section of communitySetupPreviewValues.querySelectorAll('[aria-labelledby]')) {
  section.setAttribute('aria-labelledby','preview-' + section.getAttribute('aria-labelledby'));
}
communitySetupPreview.append(communitySetupPreviewValues);
const communitySetupFilters = [
  ['track','All Track Variants'],['class','All Classes'],['car','All Cars'],['driver','All Uploaders']
].map(([key,label]) => ({key,label,select:communitySetupSearch.elements.namedItem(key)}));
let communitySetupCatalog, communitySetupBusy = false, communitySetupCriteria = {};
let communitySetupRefreshPending = false;
let communitySetupGame = 'lmu';
let previewedSetup;

function renderCommunitySetupComparisonPicker() {
  if (!previewedSetup?.setup) return;
  const {setup,comparison,comparing} = previewedSetup;
  const matches = (setupLibrary?.entries ?? []).filter(entry => matchesSetupComparison(entry,setup));
  renderSetupPicker(communitySetupPreviewCompare,matches,comparison,
    matches.length ? 'No Comparison' : 'No Matching Local Setups');
  communitySetupPreviewCompare.disabled ||= Boolean(comparing);
}

function renderCommunitySetupPreview() {
  const {setup,comparison} = previewedSetup;
  $('community-setup-preview-legend').hidden = !comparison;
  renderSetupValues(communitySetupPreviewValues,setup,comparison,['Shared Setup','Local Setup']);
  renderCommunitySetupComparisonPicker();
}

function communitySetupRowAction(entry,action) {
  return $('community-setup-list').querySelector(`[data-setup-id="${entry.id}"] [data-setup-action="${action}"]`);
}

async function previewCommunitySetup(entry) {
  const preview = previewedSetup = {entry,game:communitySetupGame};
  $('community-setup-preview-title').textContent = entry.filename.replace(/\.(?:svm|carsetup)$/i,'');
  const vehicle = setupVehicle(entry);
  $('community-setup-preview-details').textContent = [vehicle.model,recordClassLabel(vehicle),entry.track,
    entry.driver && 'Uploaded by ' + entry.driver].filter(Boolean).join(' · ');
  $('download-previewed-setup').disabled = true;
  $('community-setup-preview-compare-label').hidden = true;
  $('community-setup-preview-legend').hidden = true;
  communitySetupPreviewValues.hidden = true;
  setStatus(communitySetupPreviewStatus,'Loading Setup Preview…',{temporary:false});
  communitySetupPreview.showModal();
  try {
    const result = await lmu.communitySetup('preview',entry.id,preview.game);
    if (previewedSetup !== preview || !communitySetupPreview.open) return;
    if (!result?.setup) throw new Error('This setup is no longer available on the community server.');
    preview.setup = result.setup;
    renderCommunitySetupPreview();
    $('download-previewed-setup').disabled = false;
    $('community-setup-preview-compare-label').hidden = false;
    communitySetupPreviewValues.hidden = false;
    setStatus(communitySetupPreviewStatus,'');
  } catch (error) {
    if (previewedSetup === preview && communitySetupPreview.open) {
      setStatus(communitySetupPreviewStatus,communitySetupError(error),{error:true,temporary:false});
    }
  }
}

communitySetupPreviewCompare.onchange = async ({target}) => {
  const preview = previewedSetup;
  if (!preview?.setup || preview.comparing || setupBusy) return;
  const id = target.value;
  preview.comparison = undefined;
  setStatus(communitySetupPreviewStatus,'');
  if (!id) {
    renderCommunitySetupPreview();
    return;
  }
  preview.comparing = true;
  target.disabled = true;
  try {
    const local = preview.game === 'evo' ? {setup:await readEvoSetup(id)} : await lmu.setupFile('load',id);
    if (previewedSetup !== preview || !communitySetupPreview.open) return;
    if (local?.unavailable) {
      forgetLocalSetup(id);
      throw new Error('This setup was removed from the LMU folder.');
    }
    if (!local?.setup || !matchesSetupComparison(local.setup,preview.setup)) {
      throw new Error('Choose a local setup for the same car, class and track variant.');
    }
    preview.comparison = local.setup;
  } catch (error) {
    if (previewedSetup === preview && communitySetupPreview.open) {
      setStatus(communitySetupPreviewStatus,error.message,{error:true,temporary:false});
    }
  } finally {
    if (previewedSetup === preview && communitySetupPreview.open) {
      preview.comparing = false;
      renderCommunitySetupPreview();
      if (!target.disabled && document.activeElement === document.body) target.focus();
    }
  }
};

communitySetupPreview.addEventListener('close', () => {
  if (communitySetupPreview.open || !previewedSetup) return;
  const {entry} = previewedSetup;
  previewedSetup = undefined;
  if (communitySetupsDialog.open && !communitySetupBusy) {
    (communitySetupRowAction(entry,'preview') ?? communitySetupQuery).focus({preventScroll:true});
  }
});

$('download-previewed-setup').onclick = () => {
  if (!previewedSetup?.setup || communitySetupBusy) return;
  const {entry} = previewedSetup;
  previewedSetup = undefined;
  communitySetupPreview.close();
  (communitySetupRowAction(entry,'download') ?? communitySetupQuery).focus({preventScroll:true});
  void communitySetupAction('download',entry);
};

function readCommunitySetupCriteria() {
  return {query:communitySetupQuery.value.trim(),
    ...Object.fromEntries(communitySetupFilters.map(({key,select}) => [key,select.value]))};
}

function renderCommunitySetups() {
  const catalog = communitySetupCatalog;
  const rows = (catalog?.setups ?? []).map(entry => {
    const row = node('tr');
    row.dataset.setupId = entry.id;
    const vehicle = setupVehicle(entry);
    for (const value of [entry.filename.replace(/\.(?:svm|carsetup)$/i,''),communitySetupGame === 'evo' ? entry.model : vehicle.model,
      recordClassLabel(vehicle) || 'Unknown',entry.track || '—',entry.driver || '—']) {
      const cell = node('td',value);
      cell.dataset.tooltip = value;
      row.append(cell);
    }
    const actions = node('div',undefined,'actions');
    const preview = node('button','Preview','button-secondary');
    preview.type = 'button';
    preview.dataset.setupAction = 'preview';
    preview.disabled = communitySetupBusy;
    preview.setAttribute('aria-label','Preview ' + entry.filename);
    preview.onclick = () => previewCommunitySetup(entry);
    actions.append(preview);
    const download = node('button','Download');
    download.type = 'button';
    download.dataset.setupAction = 'download';
    download.disabled = communitySetupBusy;
    download.setAttribute('aria-label','Download ' + entry.filename);
    download.onclick = () => communitySetupAction('download',entry);
    actions.append(download);
    if (catalog.ownerActions) {
      const remove = node('button','Remove','community-remove');
      remove.type = 'button';
      remove.dataset.setupAction = 'remove';
      remove.disabled = communitySetupBusy;
      remove.setAttribute('aria-label','Remove ' + entry.filename);
      remove.onclick = () => communitySetupAction('remove',entry);
      actions.append(remove);
    }
    row.insertCell().append(actions);
    return row;
  });
  $('community-setup-list').replaceChildren(...rows);
  $('community-setup-prev').disabled = communitySetupBusy || !catalog || catalog.page <= 1;
  $('community-setup-next').disabled = communitySetupBusy || !catalog || catalog.page >= catalog.pageCount;
  $('refresh-community-setups').disabled = communitySetupBusy;
  $('community-setup-page').textContent = catalog?.total
    ? `Page ${catalog.page} of ${catalog.pageCount} · ${catalog.total} ${catalog.total === 1 ? 'setup' : 'setups'}` : '';
  for (const control of communitySetupSearch.elements) control.disabled = communitySetupBusy;
  for (const {key,select} of communitySetupFilters) {
    select.disabled = communitySetupBusy || (!catalog?.filterOptions?.[key]?.length && !select.value);
  }
  communitySetupsDialog.setAttribute('aria-busy',String(communitySetupBusy));
}

async function loadCommunitySetups(page = 1, criteria = communitySetupCriteria, quiet = false) {
  communitySetupCatalog = await lmu.communitySetup('list',{page,...criteria},communitySetupGame);
  communitySetupCriteria = criteria;
  for (const {key,label,select} of communitySetupFilters) {
    const choices = new Set(communitySetupCatalog?.filterOptions?.[key]);
    if (criteria[key]) choices.add(criteria[key]);
    select.replaceChildren();
    option(select,label,'');
    for (const choice of choices) option(select,choice,choice);
    select.value = criteria[key] || '';
  }
  if (communitySetupCatalog && (!quiet || !communitySetupStatus.textContent || communitySetupStatus.dataset.catalogStatus === 'true')) {
    communitySetupStatus.dataset.catalogStatus = 'true';
    setStatus(communitySetupStatus,communitySetupCatalog.total ? '' :
    Object.values(criteria).some(Boolean) ? 'No setups match these filters.' : 'No setups have been shared yet.',{temporary:false});
  }
}

async function communitySetupAction(action,entry,page,criteria,quiet = false) {
  if (communitySetupBusy) return;
  let downloadMessage;
  const table = $('community-setups-table');
  const scroll = action === 'list' && !quiet ? 0 : table.scrollTop;
  const focused = document.activeElement;
  const focusedSetup = focused.closest('[data-setup-id]')?.dataset.setupId;
  const focusedAction = focused.dataset.setupAction;
  communitySetupBusy = true;
  renderCommunitySetups();
  const stage = {list:'Loading Community Setups…',download:'Downloading Setup…',remove:'Removing Setup…'};
  if (!quiet) {
    delete communitySetupStatus.dataset.catalogStatus;
    setStatus(communitySetupStatus,stage[action],{temporary:false});
  }
  try {
    if (action === 'list') {
      await loadCommunitySetups(page,criteria,quiet);
    } else {
      const result = await lmu.communitySetup(action,entry.id,communitySetupGame);
      if (!result) setStatus(communitySetupStatus,'');
      else if (action === 'download' && !result.unavailable) {
        setStatus(communitySetupStatus,'');
        const gameName = communitySetupGame === 'evo' ? 'EVO' : 'LMU';
        downloadMessage = `Saved ${result.filename} to the ${gameName} folder for ${result.track}.`;
        if (communitySetupGame === 'evo') void setupFileAction('library');
        else void setupFileAction('library',result.localSetupId);
      } else {
        communitySetupCatalog = {...communitySetupCatalog,
          setups:communitySetupCatalog.setups.filter(item => item.id !== entry.id),
          total:Math.max(0,communitySetupCatalog.total - 1)};
        const message = result.unavailable ? 'This setup is no longer available on the community server.'
          : 'Setup removed from the community server.';
        setStatus(communitySetupStatus,message,{temporary:false});
        await loadCommunitySetups(communitySetupCatalog.page,communitySetupCriteria,true);
      }
    }
  } catch (error) {
    if (action === 'list') communitySetupStatus.dataset.catalogStatus = 'true';
    setStatus(communitySetupStatus,communitySetupError(error),{error:true,temporary:false});
  } finally {
    communitySetupBusy = false;
    renderCommunitySetups();
    table.scrollTop = scroll;
    if (communitySetupsDialog.open && (focusedSetup || communitySetupsDialog.contains(focused)) &&
        (document.activeElement === document.body || document.activeElement === communitySetupsDialog)) {
      const control = focusedSetup
        ? table.querySelector(`[data-setup-id="${focusedSetup}"] [data-setup-action="${focusedAction}"]`)
        : focused;
      (control && !control.disabled ? control : communitySetupQuery).focus({preventScroll:true});
    }
    if (communitySetupRefreshPending) {
      communitySetupRefreshPending = false;
      if (communitySetupsDialog.open && view === 'setups' && windowFocus === 'main') refreshCommunitySetups(true);
    }
  }
  if (downloadMessage) showSetupConfirmation('Setup Downloaded',downloadMessage);
}

function refreshCommunitySetups(quiet = false) {
  if (communitySetupBusy) {
    communitySetupRefreshPending = true;
    return;
  }
  void communitySetupAction('list',undefined,communitySetupCatalog?.page ?? 1,communitySetupCriteria,quiet);
}
$('refresh-community-setups').onclick = () => refreshCommunitySetups();

function browseCommunitySetups(game) {
  if (communitySetupBusy) return;
  if (communitySetupGame !== game) {
    communitySetupQuery.value = '';
    for (const {select} of communitySetupFilters) select.value = '';
  }
  communitySetupGame = game;
  $('community-setups-title').textContent = game === 'evo' ? 'EVO Community Setups Browser' : 'Community Setups Browser';
  communitySetupCatalog = undefined;
  communitySetupsDialog.showModal();
  void communitySetupAction('list',undefined,1,readCommunitySetupCriteria());
}
$('browse-community-setups').onclick = () => browseCommunitySetups(isEvoWorkspace() ? 'evo' : 'lmu');
communitySetupSearch.onsubmit = event => {
  event.preventDefault();
  void communitySetupAction('list',undefined,1,readCommunitySetupCriteria());
};
for (const {select} of communitySetupFilters) {
  select.onchange = () => communitySetupAction('list',undefined,1,readCommunitySetupCriteria());
}
$('clear-community-setup-search').onclick = () => {
  communitySetupQuery.value = '';
  for (const {select} of communitySetupFilters) select.value = '';
  void communitySetupAction('list',undefined,1,{});
};
$('community-setup-prev').onclick = () => communitySetupAction('list',undefined,communitySetupCatalog.page - 1);
$('community-setup-next').onclick = () => communitySetupAction('list',undefined,communitySetupCatalog.page + 1);


function updateListFilterState(bar, reset, hasExtraFilter = false) {
  let active = hasExtraFilter || Boolean(bar.querySelector('input[type=checkbox]:checked:not(:disabled)'));
  for (const select of bar.querySelectorAll('select')) {
    const selected = !select.disabled && Boolean(select.value) && select.value !== select.options[0]?.value;
    select.toggleAttribute('data-active-filter',selected);
    active ||= selected;
  }
  reset.toggleAttribute('data-filter-idle',!active);
}

function filterLibraryEntries(id, entries, fields = id === 'imported-lap-filters'
  ? [...recordFields, ['driver', 'All Drivers', entry => entry.driver]] : recordFields) {
  const controls = $(id);
  const filters = fields.map(([key, label, read]) => {
    const select = controls.querySelector('[name="' + key + '"]');
    const valueOf = entry => read(entry)?.trim() || 'Unknown';
    const track = controls.querySelector('[name="track"]').value;
    const available = key === 'layout' && track
      ? entries.filter(entry => (fields[0][2](entry)?.trim() || 'Unknown') === track) : entries;
    const values = [...new Set(available.map(valueOf))].sort((a, b) => a.localeCompare(b));
    if (select.options.length !== values.length + 1 ||
        values.some((value, index) => select.options[index + 1]?.value !== value)) {
      const prior = select.value;
      select.replaceChildren();
      option(select, label, '');
      for (const value of values) option(select, value, value);
      if (values.includes(prior)) select.value = prior;
    }
    return {key, value:select.value, valueOf};
  });
  const matches = entries.filter(entry => filters.every(({value, valueOf}) => !value || value === valueOf(entry)));
  const sortKey = controls.querySelector('[name="sort"]').value;
  const sort = filters.find(({key}) => key === sortKey);
  if (sort) matches.sort((a, b) => sort.valueOf(a).localeCompare(sort.valueOf(b)));
  return matches;
}

const useAsReferenceLabel = 'Use as Reference Lap';
let compatibleReferencesOnly = false;
const noCompatibleReferences = 'No compatible references match your filters. Uncheck Show Compatible References Only to include other results.';
function syncCompatibleReferenceFilters() {
  for (const input of document.querySelectorAll('.compatible-reference-filter input')) {
    input.checked = compatibleReferencesOnly && !input.disabled;
    input.parentElement.hidden = !selected;
  }
}
function setCompatibleReferencesOnly(checked) {
  compatibleReferencesOnly = checked;
  syncCompatibleReferenceFilters();
}
for (const input of document.querySelectorAll('.compatible-reference-filter input')) {
  input.onchange = () => {
    setCompatibleReferencesOnly(input.checked);
    if (isEvoWorkspace()) {
      renderEvoLibrary();
      refreshRecordsFromScan();
    } else renderLibrary({resetRecentSessions:true});
  };
}
function referenceDimensions(value) {
  return [value.trackName || value.track, value.trackLayout || value.track, recordClassLabel(value)]
    .map(field => field?.trim().toLowerCase());
}

function compatibleReferenceSessions(first, second) {
  if (!first || !second || Boolean(first.evoId) !== Boolean(second.evoId)) return false;
  const current = referenceDimensions(first);
  return referenceDimensions(second).every((field,index) => Boolean(field && field === current[index]));
}

function referenceUnavailableReason(session, hasTelemetry, isCurrentLap = false) {
  if (!selected || !lap) return 'Load a session to choose a reference lap.';
  if (lap.kind !== 'complete') return 'Select a complete lap before choosing a reference.';
  if (isCurrentLap) return 'This lap is already the loaded lap.';
  if (!hasTelemetry) return 'No complete telemetry lap is available as a reference.';
  if (session.path === selected.path) return '';
  const current = referenceDimensions(selected);
  const candidate = referenceDimensions(session);
  if (!current.concat(candidate).every(Boolean)) return 'Track, layout or car class information is missing.';
  if (candidate[0] !== current[0]) return 'Different track. Choose a lap from the loaded track.';
  if (candidate[1] !== current[1]) return 'Different track layout. Choose a lap from the loaded layout.';
  if (candidate[2] !== current[2]) return 'Different car class. Choose a lap from the loaded car class.';
  return '';
}

function confirmInApp(owner, {title,detail,action}) {
  if (!owner.defaultView || owner.querySelector('#app-confirmation[open]')) return Promise.resolve(false);
  const dialog = owner.createElement('dialog');
  dialog.id = 'app-confirmation';
  dialog.setAttribute('aria-labelledby','app-confirmation-title');
  dialog.setAttribute('aria-describedby','app-confirmation-detail');
  const heading = node('h2',title);
  heading.id = 'app-confirmation-title';
  const message = node('p',detail,'explanatory-text');
  message.id = 'app-confirmation-detail';
  const form = node('form',undefined,'actions');
  form.method = 'dialog';
  const cancel = node('button',action ? 'Cancel' : 'Close','button-secondary');
  cancel.value = 'cancel';
  cancel.autofocus = true;
  form.append(cancel);
  if (action) {
    const confirm = node('button',action);
    confirm.value = 'confirm';
    form.append(confirm);
  }
  dialog.append(heading,message,form);
  owner.body.append(dialog);
  return new Promise(resolve => {
    const win = owner.defaultView;
    const finish = confirmed => {
      win.removeEventListener('pagehide',unload);
      dialog.remove();
      resolve(confirmed);
    };
    const unload = () => finish(false);
    win.addEventListener('pagehide',unload,{once:true});
    dialog.addEventListener('close',() => finish(dialog.returnValue === 'confirm'),{once:true});
    dialog.showModal();
  });
}

lmu.onConfirmation?.(async (id,options) => {
  const confirmed = await confirmInApp(document,options);
  lmu.answerConfirmation(id,confirmed);
});

const tooltipRows = new WeakMap();

function fillTooltip(tooltip, detail, heading, checks) {
  tooltip.replaceChildren();
  if (heading) {
    const title = tooltip.ownerDocument.createElement('strong');
    title.textContent = heading;
    tooltip.append(title);
  }
  if (!checks) {
    const description = tooltip.ownerDocument.createElement('span');
    description.className = 'explanatory-text';
    description.textContent = detail;
    tooltip.append(description);
    return;
  }
  const rows = tooltip.ownerDocument.createElement('dl');
  rows.className = 'explanation-tooltip-rows';
  for (const {title,status,available,tone} of checks) {
    const label = tooltip.ownerDocument.createElement('dt');
    const value = tooltip.ownerDocument.createElement('dd');
    label.textContent = title;
    value.textContent = status;
    if (tone) value.dataset.tone = tone;
    if (typeof available === 'boolean') {
      value.className = 'session-data-badge';
      value.dataset.available = String(available);
    }
    rows.append(label,value);
  }
  tooltip.append(rows);
}

function observeTooltips(owner) {
  const win = owner.defaultView;
  let trigger, tooltip, observer, pointer;
  const dismiss = () => {
    observer?.disconnect();
    tooltip?.remove();
    trigger = tooltip = observer = pointer = undefined;
  };
  const position = () => {
    const anchor = pointer ?? trigger.getBoundingClientRect();
    const {width,height} = tooltip.getBoundingClientRect();
    const left = Math.max(8,Math.min(anchor.left + (anchor.width - width) / 2,win.innerWidth - width - 8));
    const top = anchor.top - height - 8 >= 8 ? anchor.top - height - 8 : anchor.bottom + 8;
    tooltip.style.left = left + 'px';
    tooltip.style.top = Math.max(8,Math.min(top,win.innerHeight - height - 8)) + 'px';
  };
  const canShow = element => Boolean(element?.dataset.tooltip) &&
    (settings.showAllTooltips === true || element.hasAttribute('data-tooltip-default'));
  const update = () => {
    if (!trigger.isConnected || trigger.ownerDocument !== owner ||
        !trigger.getClientRects().length || !canShow(trigger)) return dismiss();
    fillTooltip(tooltip,trigger.dataset.tooltip,trigger.dataset.tooltipHeading,tooltipRows.get(trigger));
    position();
  };
  const show = event => {
    if (event.pointerType === 'touch' || event.buttons) return dismiss();
    const candidate = event.target.closest?.('[data-tooltip]');
    if (candidate === trigger) return;
    dismiss();
    if (!canShow(candidate)) return;
    trigger = candidate;
    if (trigger.hasAttribute('data-tooltip-at-pointer')) setPointer(event);
    tooltip = owner.createElement('div');
    tooltip.className = 'explanation-tooltip';
    tooltip.popover = 'manual';
    tooltip.setAttribute('aria-hidden','true');
    owner.body.append(tooltip);
    tooltip.showPopover();
    update();
    if (!trigger) return;
    observer = new win.MutationObserver(records => {
      if (records.some(record => record.target === trigger && record.attributeName?.startsWith('data-tooltip'))) update();
      else if (!trigger.isConnected || trigger.ownerDocument !== owner || !trigger.getClientRects().length ||
               trigger.closest('dialog:not([open])')) dismiss();
    });
    observer.observe(owner.body,{subtree:true,childList:true,attributes:true,
      attributeFilter:['hidden','open','data-tooltip','data-tooltip-heading','data-tooltip-default']});
  };
  function setPointer({clientX,clientY}) {
    pointer = {left:clientX,top:clientY,bottom:clientY,width:0};
  }
  owner.addEventListener('pointerover',show,true);
  owner.addEventListener('pointermove',event => {
    if (!pointer || event.buttons) return;
    setPointer(event);
    position();
  },true);
  owner.addEventListener('pointerdown',dismiss,true);
  owner.addEventListener('scroll',dismiss,true);
  owner.addEventListener('visibilitychange',dismiss);
  owner.documentElement.addEventListener('pointerleave',dismiss);
  win.addEventListener('blur',dismiss);
  win.addEventListener('resize',dismiss);
}
observeTooltips(document);

function bindExplanation(trigger, heading, detail) {
  trigger.dataset.tooltip = detail;
  trigger.dataset.tooltipHeading = heading;
  trigger.dataset.tooltipDefault = '';
}

function referenceControl(button, reason) {
  if (!reason) return button;
  button.disabled = true;
  const trigger = node('span',undefined,'reference-explanation-trigger');
  trigger.append(button);
  trigger.onclick = event => event.stopPropagation();
  bindExplanation(trigger,'Reference unavailable',reason);
  return trigger;
}

function matchesReferenceSession(session) {
  return compatibleReferenceSessions(selected,session);
}

function restoreTableFocusAfterUpdate(body, fallback) {
  const active = document.activeElement;
  const row = active?.closest('tr[data-focus-key]');
  if (row?.parentElement !== body) return () => {};
  const key = row.dataset.focusKey;
  const column = active.closest('td')?.cellIndex;
  const action = active.dataset.focusAction ?? active.className;
  return () => {
    const replacement = [...body.rows].find(item => item.dataset.focusKey === key);
    const cell = replacement?.cells[column];
    const control = cell && [...cell.querySelectorAll('button:not([hidden]):not(:disabled)')]
      .find(button => (button.dataset.focusAction ?? button.className) === action);
    (control ?? (replacement?.hasAttribute('tabindex') ? replacement : fallback)).focus({preventScroll:true});
  };
}

function bindOpenableRow(row, open, title = 'Open in Telemetry Viewer') {
  row.classList.add('session-row');
  row.tabIndex = 0;
  row.dataset.tooltip = title;
  row.onclick = event => {
    if (!event.target.closest('button')) void open();
  };
  row.onkeydown = event => {
    if (event.target !== row || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat) void open();
  };
}

function importedLapRow(entry,open,referenceAction,remove,rowActionLabel) {
  const row = node('tr');
  row.dataset.focusKey = entry.path;
  bindOpenableRow(row,open,rowActionLabel);
  const cells = referenceLapCells(entry.driver,entry.trackName || entry.track,entry.trackLayout || entry.track,
    entry.car,entry.lap?.time,entry.gameVersion);
  if (entry.evoId) cells.pop();
  addLoadedLapLabel(cells[0],entry.path,entry.lap?.id);
  const actions = node('td');
  const controls = node('div',undefined,'imported-lap-actions');
  controls.append(referenceAction,remove);
  actions.append(controls);
  addLoadedReferenceLabel(actions,entry.path,entry.lap?.id);
  row.append(...cells,actions);
  return row;
}

function importedLapRemoveButton(entry,description,removeEntry,status) {
  const remove = node('button','Delete This Lap from My Database','button-secondary delete-imported-lap');
  addButtonIcon(remove,'trash');
  remove.type = 'button';
  remove.setAttribute('aria-label','Delete This Lap from My Database: ' + entry.car + ' at ' + entry.track);
  remove.onclick = async () => {
    const details = [entry.driver || 'Unknown Driver',entry.trackName || entry.track,lapTime(entry.lap?.time)].join(' · ');
    if (!await confirmInApp(document,{title:'Delete Imported Lap?',
      detail:description + '\n\n' + details,action:'Delete Lap'})) return;
    remove.disabled = true;
    try {
      setStatus(status,'');
      await removeEntry();
    } catch (error) {
      setStatus(status,requestErrorText(error),{error:true,temporary:false});
      remove.disabled = false;
    }
  };
  return remove;
}

function renderComparisonLaps() {
  const imported = [...(settings.comparisonLaps ?? [])].reverse();
  const entries = filterLibraryEntries('imported-lap-filters', imported).filter(entry =>
    !compatibleReferencesOnly || entry.path === selected.path || matchesReferenceSession(entry));
  updateListFilterState($('imported-lap-filters'),$('reset-imported-lap-filters'),compatibleReferencesOnly);
  $('imported-laps-empty').textContent = !imported.length ? 'No saved laps yet.' :
    compatibleReferencesOnly ? noCompatibleReferences : 'No saved laps match these filters.';
  $('imported-laps-table').hidden = !entries.length;
  const loadOnly = (settings.sessionRowAction ?? 'load') === 'load';
  $('imported-load-guide').hidden = !entries.length;
  $('imported-load-guide').firstChild.textContent = loadOnly
    ? 'Click a lap row to load it. ' : 'Click a lap row to open it. ';
  setListCount('imported-list-count',entries.length,imported.length,'Lap');
  $('imported-laps-empty').hidden = Boolean(entries.length);
  positionListActions('imported',!entries.length);
  $('comparison-lap-list').replaceChildren(...entries.map(entry => {
    const add = node('button', useAsReferenceLabel, 'reference-add');
    addButtonIcon(add, 'bookmark');
    const unavailable = referenceUnavailableReason(entry,entry.lap.kind === 'complete',selected?.path === entry.path);
    add.type = 'button';
    add.setAttribute('aria-pressed', String(referenceSessionPath === entry.path));
    add.onclick = () => selectReferenceSession(entry.path);
    const remove = importedLapRemoveButton(entry,'This deletes your saved copy.',async () => {
      settings.comparisonLaps = await lmu.removeComparisonLap(entry.path);
      if (referenceSessionPath === entry.path) selectReferenceSession(undefined);
      else renderLibrary();
    },$('comparison-import-status'));
    return importedLapRow(entry,() => openImportedLap(entry,loadOnly ? 'library' : 'viewer'),
      referenceControl(add,unavailable),remove,loadOnly ? 'Load Session' : undefined);
  }));
}

function showLapTransfer(progress, status, stage, received, total) {
  if (status.textContent !== stage) status.textContent = stage;
  progress.hidden = false;
  if (Number.isFinite(total) && total > 0) {
    progress.max = total;
    progress.value = received;
  } else {
    progress.removeAttribute('value');
  }
}
const communityPanel = $('community-laps-panel');
const communityPanelHome = communityPanel.parentElement;
const communityStatus = $('community-laps-status');
const communityProgressBar = $('community-laps-progress');
let communityOperation;
let communityListRequest;
lmu.onCommunityProgress?.(({operation, stage, received, total}) => {
  if (operation.startsWith('requested-lap:')) {
    const id = operation.slice('requested-lap:'.length);
    if (stage === 'done') requestedLapProgress.delete(id);
    else requestedLapProgress.set(id,{stage,received,total});
    const row = $('requested-upload-' + id);
    if (row) updateRequestedLapProgress(row,requestedLapProgress.get(id));
  } else if (operation === 'upload' && exportingBestLap) {
    showLapTransfer(bestLapExportProgress, bestLapExportStatus, stage, received, total);
  } else if (operation === communityOperation && operation !== 'list') {
    showLapTransfer(communityProgressBar, communityStatus, stage, received, total);
  }
});
const communityFilters = $('community-filter-form');
const communityList = $('community-laps-list');
const communityTable = $('community-laps-table');
const communityPager = $('community-page');
const communityScroll = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting) && (view === 'library' || isEvoWorkspace() && evoCurrentTab === 'sessions') && !communityPanel.hidden && communityPage < communityPageCount)
    void loadCommunityPage(communityPage + 1, '', true);
}, {root:communityTable});
let communityQuery = {};
let communityTarget;
let communityPage = 1;
let communityPageCount = 1;

function beginCommunityOperation(operation) {
  communityOperation = operation;
  for (const control of communityFilters.elements) control.disabled = true;
  for (const button of communityList.querySelectorAll('button')) button.disabled = true;
  if (operation === 'list') communityStatus.textContent = 'Loading Community Laps…';
  else showLapTransfer(communityProgressBar, communityStatus, 'Connecting to the community server…');
}
function endCommunityOperation() {
  communityOperation = undefined;
  for (const control of communityFilters.elements) control.disabled = false;
  updateListFilterState(communityFilters,$('clear-community-filters'));
  for (const button of communityList.querySelectorAll('button')) button.disabled = false;
  communityProgressBar.hidden = true;
}

function communityLapSource(id) {
  const server = settings.communityServer;
  return server ? new URL('/v1/laps/' + id,
    (server.https ? 'https://' : 'http://') + server.host + ':' + server.port).href : undefined;
}
const fastestSharedDetails = $('fastest-shared-lap-details');
const fastestSharedButton = $('use-fastest-shared-lap');
let fastestSharedLookup;

function sameSharedLapTiming(shared, session, lap = session) {
  const car = normaliseDriverName(shared.car);
  return normaliseDriverName(shared.driver) === normaliseDriverName(session.driver) &&
    [session.model,session.car].some(name => normaliseDriverName(name) === car) &&
    Math.round(shared.time * 1000) === Math.round(lap.time * 1000);
}

function importedSharedLap(candidate) {
  if (!candidate) return;
  const entries = settings.comparisonLaps ?? [];
  const path = communityLapSource(candidate.id);
  const exact = path && entries.find(item => item.path === path);
  if (exact) return exact;
  const archive = entries.find(item => URL.canParse(item.path) &&
    new URL(item.path).pathname === '/v1/laps/' + candidate.id);
  if (archive) return archive;
  const version = recordedGameVersion(candidate.gameVersion);
  return entries.find(item => item.path && item.lap?.kind === 'complete' &&
    matchesReferenceSession(item) && sameSharedLapTiming(candidate,item,item.lap) &&
    compatibleReferenceSessions(item,{...candidate,
      trackLayout:candidate.layout || item.trackLayout || item.track,
      carClass:candidate.carClass || item.carClass,lmp2Variant:candidate.lmp2Variant || item.lmp2Variant}) &&
    (!version || !recordedGameVersion(item.gameVersion) ||
      compareVersions(version,recordedGameVersion(item.gameVersion)) === 0));
}

function localSharedReference(lookup) {
  const imported = importedSharedLap(lookup.candidate) || (lookup.record && importedFriendRecordLap(lookup.record));
  if (imported && matchesReferenceSession(imported)) return {session:imported,lap:imported.lap,imported:true};
  if (!lookup.candidate) return;
  for (const session of sessions) {
    if (session.resultsOnly || !matchesReferenceSession(session)) continue;
    const localLap = session.laps.find(item => item.kind === 'complete' &&
      (session.path !== selected.path || item.id !== lap.id) &&
      sameSharedLapTiming(lookup.candidate,session,item));
    if (localLap) return {session,lap:localLap,imported:false};
  }
}

function renderFastestSharedLap(lookup) {
  if (!lookup) {
    fastestSharedButton.hidden = true;
    fastestSharedDetails.textContent = 'No reference suggestion';
    fastestSharedDetails.removeAttribute('data-tooltip');
    return;
  }
  const {candidate,loading,transferError,transferring} = lookup;
  const local = localSharedReference(lookup);
  const lookupError = local ? '' : lookup.lookupError;
  const active = local && secondary && reference?.session.path === local.session.path &&
    reference.lap.id === local.lap.id;
  const buttonLabel = transferring ? transferring : active ? 'Reference Loaded' :
    local ? 'Use as Reference Lap' : loading ? '' : lookupError ? 'Retry Lookup' :
    !candidate ? 'Check Again' : transferError ? 'Retry' : 'Download & Use as Reference Lap';
  fastestSharedButton.hidden = !buttonLabel;
  fastestSharedButton.disabled = Boolean(active || transferring || !ready);
  fastestSharedButton.textContent = buttonLabel;
  fastestSharedButton.dataset.tooltip = buttonLabel;
  const displayedLap = candidate;
  if (!displayedLap || lookupError || transferError) {
    const status = lookupError || transferError ||
      (loading ? 'Looking for a shared lap…' : 'No faster compatible shared telemetry');
    if (fastestSharedDetails.textContent !== status) fastestSharedDetails.textContent = status;
    fastestSharedDetails.dataset.tooltip = status;
    fastestSharedDetails.dataset.tooltipDefault = '';
    return;
  }
  const suggestion = local?.session ?? {...displayedLap,
    carClass:displayedLap.carClass || selected?.carClass,
    lmp2Variant:displayedLap.lmp2Variant || selected?.lmp2Variant,
    recorded:lookup.record?.recorded};
  renderSessionCard(fastestSharedDetails,suggestion,displayedLap,'',true);
  fastestSharedDetails.removeAttribute('data-tooltip');
}

function refreshFastestSharedLap(retry = false) {
  if (!selected || selected.evoId || lap?.kind !== 'complete' || !Number.isFinite(lap.time) || lap.time <= 0 ||
      !selected.carClass || !settings.communityConfigured || !lmu.listCommunityLaps) {
    fastestSharedLookup = undefined;
    renderFastestSharedLap();
    return;
  }
  const track = selected.trackName || selected.track;
  const layout = selected.trackLayout || selected.track;
  if (!track || !layout) {
    fastestSharedLookup = undefined;
    renderFastestSharedLap();
    return;
  }
  const context = selected;
  const connection = friendConnectionGeneration;
  const minimum = communityMinimumGameVersion;
  const contest = recordContestKey(recordDimensions(context));
  const key = JSON.stringify([connection,contest,minimum]);
  const previous = fastestSharedLookup;
  const sameLap = previous?.lap === lap && previous?.sessionPath === selected.path;
  if (!retry && previous?.key === key && sameLap &&
      (previous.loading || previous.transferring || Date.now() - previous.finishedAt < 60_000)) {
    renderFastestSharedLap(previous);
    return;
  }
  const lookup = {key,lap,sessionPath:selected.path,loading:true};
  fastestSharedLookup = lookup;
  renderFastestSharedLap(lookup);
  void (async () => {
    try {
      for (let page = 1; ; page++) {
        const result = await lmu.listCommunityLaps({track,sort:'fastest',background:true,page});
        if (fastestSharedLookup !== lookup || connection !== friendConnectionGeneration) return;
        lookup.candidate = result.laps.find(item => {
          const path = communityLapSource(item.id);
          const imported = importedSharedLap(item);
          const dimensions = imported ?? {...item,trackLayout:item.layout || item.track};
          return path !== context.path &&
            Math.round(item.time * 1000) < Math.round(lookup.lap.time * 1000) &&
            recordMeetsMinimum({gameVersion:item.gameVersion || imported?.gameVersion},minimum) &&
            (dimensions.carClass !== 'LMP2' || ['WEC','ELMS'].includes(dimensions.lmp2Variant)) &&
            compatibleReferenceSessions(context,dimensions);
        });
        if (lookup.candidate) {
          lookup.record = friendRecords.find(entry => friendContestKey(entry) === contest &&
            sameSharedLapTiming(lookup.candidate,entry));
          break;
        }
        if (result.page !== page || page >= result.pageCount ||
            Math.round(result.laps.at(-1)?.time * 1000) >= Math.round(lookup.lap.time * 1000)) break;
      }
    } catch (error) {
      lookup.lookupError = requestErrorText(error);
    } finally {
      lookup.loading = false;
      lookup.finishedAt = Date.now();
      if (fastestSharedLookup === lookup && connection === friendConnectionGeneration) renderFastestSharedLap(lookup);
    }
  })();
}

fastestSharedButton.onclick = async () => {
  const lookup = fastestSharedLookup;
  if (!lookup || lookup.transferring || !ready) return;
  let local = localSharedReference(lookup);
  if (!local && (lookup.lookupError || !lookup.candidate)) return refreshFastestSharedLap(true);
  const {candidate} = lookup;
  const path = local?.session.path ?? communityLapSource(candidate.id);
  if (!path) return;
  const connection = friendConnectionGeneration;
  const generation = loadGeneration;
  const stillCurrent = () => fastestSharedLookup === lookup && connection === friendConnectionGeneration &&
    generation === loadGeneration && view === 'library' && $('recent-sessions-title').getAttribute('aria-selected') === 'true';
  try {
    lookup.transferError = '';
    if (!local) {
      lookup.transferring = 'Downloading…';
      renderFastestSharedLap(lookup);
      const laps = await lmu.importCommunityLap(candidate.id,candidate.revision);
      if (connection !== friendConnectionGeneration) return;
      settings.comparisonLaps = laps;
      renderLibrary();
      const imported = laps.find(item => item.path === path);
      if (imported) local = {session:imported,lap:imported.lap,imported:true};
    }
    if (!stillCurrent()) return;
    if (!local || !matchesReferenceSession(local.session)) throw new Error('The reference lap is incompatible.');
    lookup.transferring = 'Loading Reference…';
    renderFastestSharedLap(lookup);
    const channels = await readLapTelemetry(local.session,local.lap,local.imported);
    if (!stillCurrent()) return;
    const telemetry = prepare(local.lap,channels);
    selectReferenceSession(path,local.lap.id,telemetry);
  } catch (error) {
    if (stillCurrent()) {
      const message = requestErrorText(error);
      if (message.includes('no longer available')) lookup.lookupError = message;
      else lookup.transferError = message;
    }
  } finally {
    lookup.transferring = '';
    if (fastestSharedLookup === lookup && connection === friendConnectionGeneration) renderFastestSharedLap(lookup);
  }
};

function communityLapRow(lap, ownerActions) {
  const row = node('tr');
  const action = node('td');
  const importAction = node('span', undefined, 'community-lap-import-action');
  action.append(importAction);
  const evo = isEvoWorkspace();
  const source = communityLapSource(lap.id);
  const origin = source && new URL(source).origin;
  const imported = evo ? evoEntries.find(entry => entry.communityId === lap.id &&
    entry.communityOrigin === origin) : (settings.comparisonLaps ?? []).find(entry => entry.path === source);
  const updateAvailable = !evo && imported && (imported.communityRevision ?? lap.id) !== (lap.revision ?? lap.id);
  if (imported && !updateAvailable) {
    importAction.append(node('span', 'Imported', 'telemetry-status'));
  } else {
    const add = node('button', updateAvailable ? 'Update Imported Lap' : 'Import Lap');
    addButtonIcon(add, 'importLap');
    add.type = 'button';
    add.onclick = async () => {
      if (communityOperation) return;
      beginCommunityOperation('download');
      try {
        if (evo) {
          evoEntries = await lmu.evoCommunityLap('download',lap.id);
          renderEvoLibrary();
        } else {
          settings.comparisonLaps = await lmu.importCommunityLap(lap.id,lap.revision);
        }
        if (updateAvailable && selected?.imported && selected.path === source) {
          selected.notes = settings.comparisonLaps.find(entry => entry.path === source)?.notes;
          renderTelemetryBookmarks();
        }
        renderLibrary();
        add.replaceWith(node('span', 'Imported', 'telemetry-status'));
        communityStatus.textContent = updateAvailable ? 'Imported lap updated.' : 'Lap saved to Imported Laps.';
      } catch (error) {
        communityStatus.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      } finally {
        endCommunityOperation();
      }
    };
    importAction.append(add);
  }
  if (ownerActions && settings.communityOwnerConfigured) {
    const remove = node('button', 'Remove from Server', 'community-remove');
    remove.type = 'button';
    remove.onclick = async () => {
      if (communityOperation || !await confirmInApp(document,{title:'Remove Community Lap?',
        detail:'This removes the lap from the Community Server for everyone. Anyone who already saved a copy keeps it.',
        action:'Remove Lap'}) || communityOperation) return;
      beginCommunityOperation('remove');
      showLapTransfer(communityProgressBar, communityStatus, 'Removing lap from the server…');
      try {
        await lmu.removeCommunityLap(lap.id,evo ? 'evo' : 'lmu');
      } catch (error) {
        communityStatus.textContent = error.message;
        return;
      } finally {
        endCommunityOperation();
      }
      if (view === 'records') void refreshSharedRecordLaps(true);
      await loadCommunityPage(1, 'Lap removed from the community server.');
    };
    action.append(remove);
  }
  if (!evo) addLoadedReferenceLabel(action, source);
  const cells = referenceLapCells(lap.driver, lap.track, lap.layout, lap.car, lap.time, lap.gameVersion);
  if (evo) cells.pop();
  for (const cell of cells.slice(0,4)) cell.dataset.tooltip = cell.textContent;
  row.append(...cells, action);
  return row;
}

function updateCommunityFilterChoices(choices) {
  const labels = {track:'All Tracks', layout:'All Layouts', driver:'All Drivers', gameVersion:'All Versions'};
  let reset = false;
  for (const [key, label] of Object.entries(labels)) {
    const select = communityFilters.elements.namedItem(key);
    const selected = communityQuery[key] ?? select.value;
    select.replaceChildren();
    option(select, label, '');
    for (const value of choices[key] ?? []) option(select, value, value);
    if ([...select.options].some(entry => entry.value === selected)) select.value = selected;
    if (communityQuery[key] && !choices[key]?.includes(communityQuery[key])) {
      delete communityQuery[key];
      reset = true;
    }
  }
  return reset;
}

async function loadCommunityPage(page, message = '', append = false) {
  if (communityOperation) return;
  const retry = $('retry-community-load');
  retry.hidden = true;
  communityScroll.disconnect();
  if (!append) {
    communityPage = communityPageCount = 1;
    communityList.replaceChildren();
    communityTable.scrollTo(0,0);
    communityPager.textContent = '';
  }
  beginCommunityOperation('list');
  const request = {finishLoading:beginLoad('community-laps','Loading Community Laps','library')};
  communityListRequest = request;
  let reset = false;
  try {
    const target = communityTarget;
    const game = isEvoWorkspace() ? 'evo' : 'lmu';
    let result = await lmu.listCommunityLaps({...communityQuery, page},game);
    if (communityListRequest !== request) return;
    if (target) {
      while (!result.laps.some(lap => lap.id === target) && result.page < result.pageCount) {
        const next = await lmu.listCommunityLaps({...communityQuery,page:result.page + 1},game);
        if (communityListRequest !== request) return;
        if (next.page <= result.page) break;
        result = next;
      }
      const laps = result.laps.filter(lap => lap.id === target);
      result = {...result,laps,total:laps.length,page:1,pageCount:1};
    }
    const {laps, page:current, pageCount, total, limited, ownerActions} = result;
    reset = updateCommunityFilterChoices(result.filterOptions);
    if (reset) return;
    communityPage = current;
    communityPageCount = pageCount;
    communityStatus.textContent = message || (!laps.length ? (target ? 'This alternate lap is no longer available on the server.' : 'No community laps match these filters.') :
      limited ? 'This server version shows up to 1,000 recent uploads. Update the server to search older laps.' : '');
    communityList.append(...laps.map(lap => communityLapRow(lap, ownerActions)));
    if (communityList.rows.length) {
      communityPager.textContent = communityList.rows.length + ' of ' + total + (total === 1 ? ' lap' : ' laps');
    }
    if (current < pageCount && laps.length) communityScroll.observe(communityList.lastElementChild);
  } catch (error) {
    if (communityListRequest !== request) return;
    communityStatus.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    retry.onclick = () => void loadCommunityPage(page, message, append);
    retry.hidden = false;
  } finally {
    if (communityListRequest === request) {
      finishCommunityList();
      if (reset) void loadCommunityPage(1, message);
    }
  }
}

function finishCommunityList() {
  if (!communityListRequest) return;
  communityListRequest.finishLoading();
  communityListRequest = undefined;
  endCommunityOperation();
}

bindTabs('library-tabs', () => {
  $('library').scrollTop = 0;
  if (!communityPanel.hidden) {
    void loadCommunityPage(1);
    return;
  }
  communityScroll.disconnect();
  finishCommunityList();
  if (communityTarget) {
    communityTarget = undefined;
    communityFilters.reset();
    updateListFilterState(communityFilters,$('clear-community-filters'));
    communityQuery = {};
  }
});

function browseCommunityLaps(target) {
  finishCommunityList();
  if (communityOperation) return;
  communityQuery = Object.fromEntries(['track','layout','driver'].filter(key => target[key]).map(key => [key,target[key]]));
  communityTarget = target.id;
  setView('library');
  const tab = $('browse-community-laps');
  if (communityPanel.hidden) tab.click();
  else void loadCommunityPage(1);
  tab.focus();
}
communityFilters.onsubmit = event => event.preventDefault();
communityFilters.onchange = event => {
  if (communityOperation) return;
  communityTarget = undefined;
  if (event.target.name === 'track') communityFilters.elements.namedItem('layout').value = '';
  communityQuery = Object.fromEntries(new FormData(communityFilters));
  updateListFilterState(communityFilters,$('clear-community-filters'));
  void loadCommunityPage(1);
};
$('clear-community-filters').onclick = () => {
  communityTarget = undefined;
  communityFilters.reset();
  communityQuery = {};
  updateListFilterState(communityFilters,$('clear-community-filters'));
  void loadCommunityPage(1);
};
$('community-server-form').onsubmit = async event => {
  event.preventDefault();
  const key = $('community-key');
  const owner = $('community-owner-password');
  const status = $('community-settings-status');
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const updated = await lmu.setCommunityServer({
      host:$('community-host').value, port:$('community-port').valueAsNumber,
      https:$('community-https').checked, key:key.value, ownerPassword:owner.value
    });
    Object.assign(settings, updated);
    friendConnectionGeneration++;
    recordUploadStates.clear();
    refreshFastestSharedLap();
    refreshRecordShareCount();
    friendSyncAfter = 0;
    friendRecords = [];
    sharedRecordLaps = new Set();
    sharedRecordCatalog = [];
    sharedRecordLookup++;
    sharedRecordLookupActive = false;
    if (view === 'records') void refreshSharedRecordLaps();
    communityMinimumGameVersion = updated.communityMinimumGameVersion ?? null;
    recordRequests = [];
    recordRequestErrors.clear();
    requestedLapFailures.clear();
    renderRecordNotifications();
    serverConnectionState = 'disconnected';
    serverConnectionFailed = false;
    serverSyncUntil = 0;
    lastServerSync = null;
    serverSyncError = false;
    communityServerVersion = '';
    serverEvents.length = 0;
    renderServerStatus();
    refreshRecordsFromScan();
    void refreshFriendRecords(true);
    settingsFields();
    key.value = owner.value = '';
    status.textContent = 'Community server settings saved.';
    void checkTprUpdate();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
$('folders').addEventListener('close', () => { $('community-key').value = $('community-owner-password').value = ''; });

const importComparisonButton = $('import-comparison-laps');
importComparisonButton.onclick = async () => {
  importComparisonButton.disabled = true;
  const status = $('comparison-import-status');
  try {
    const result = await lmu.importComparisonLaps();
    settings.comparisonLaps = result.laps;
    status.textContent = result.errors.join(' · ');
    renderLibrary();
    if (selected && referenceSessionPath) {
      fillReferences();
      void readReference();
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    importComparisonButton.disabled = false;
  }
};
const recordFields = [
  ['track', 'All Tracks', session => session.trackName || session.track],
  ['layout', 'All Layouts', session => session.trackLayout || session.track],
  ['class', 'All Classes', recordClassLabel],
  ['car', 'All Cars', session => session.model || session.car]
];

function recordDimensions(session) {
  return recordFields.map(([, , read]) => read(session) || 'Unknown');
}

function recordClassLabel({carClass,lmp2Variant}) {
  return carClass === 'LMP2' ? (lmp2Variant === 'ELMS' ? 'LMP2 ELMS' : 'LMP2 WEC') : carClass;
}

function recordClassBadge(session, label = recordClassLabel(session)) {
  if (session.evoId) return evoClassBadge(session.evoClass,session.car);
  if (!carClasses.includes(session.carClass)) return;
  return classBadge(label);
}

function classBadge(label) {
  const badge = node('span', label, 'record-class-badge');
  badge.dataset.class = label.toLowerCase();
  return badge;
}

function evoClassBadge(category, car) {
  const label = evoDisplayClass(category,car);
  if (label !== 'GT2' && label !== 'GT3' && label !== 'Single Make') return;
  const badge = classBadge(label);
  if (category && category !== label) badge.dataset.tooltip = category;
  return badge;
}

function recordClassCell(session) {
  const cell = node('td');
  const car = session.model || session.car;
  const badge = isEvoWorkspace() ? evoClassBadge(evoMetadataClass(car,session),car) : recordClassBadge(session);
  cell.append(badge ?? (recordClassLabel(session) || 'Unknown'));
  return cell;
}

function recordedGameVersion(raw) {
  const trimmed = (raw || '').trim();
  const packed = /^(\d+)\.(\d)(\d{3})$/.exec(trimmed);
  if (packed) {
    const [, major, minor, patch] = packed;
    return [major, minor, ...patch.replace(/0+$/, '')].join('.');
  }
  return /^\d+(\.\d+)*$/.test(trimmed) ? trimmed : '';
}

function compareVersions(actual, expected) {
  const actualParts = actual.split('.').map(Number);
  const expectedParts = expected.split('.').map(Number);
  for (let index = 0; index < Math.max(actualParts.length, expectedParts.length); index++) {
    const difference = (actualParts[index] ?? 0) - (expectedParts[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function eligibleRecordLap(item) {
  return item.kind === 'complete' && Number.isFinite(item.time) && item.time > 0 &&
    (item.validity === 'official' || item.validity === 'unconfirmed');
}

function fastestValidLap(session) {
  return session.laps.reduce((best, item) =>
    eligibleRecordLap(item) && item.validity === 'official' && (!best || item.time < best.time) ? item : best, null);
}

const recordsFilters = $('records-filters');
let recordsRefreshPending = false;
function updateRecordsLoading() {
  const initial = libraryLoading;
  recordsFilters.setAttribute('aria-busy', String(initial));
  for (const control of recordsFilters.querySelectorAll('select,button')) {
    control.disabled = initial || (control.id === 'record-version' && settings.shareTrackRecords === true && settings.communityConfigured);
  }
  $('record-clear').disabled = initial;
  $('records-status').hidden = initial;
}
function refreshRecordsFromScan() {
  if (view !== 'records' || windowFocus === 'background') return;
  if (recordsFilters.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') {
    recordsRefreshPending = true;
    return;
  }
  renderRecords();
}
recordsFilters.addEventListener('focusout', () => {
  queueMicrotask(() => {
    if (recordsRefreshPending) refreshRecordsFromScan();
  });
});

function setRecordOptions(select, label, values, current) {
  const existing = [...select.options];
  if (existing.length !== values.length + 1 || values.some((value, index) => existing[index + 1].value !== value)) {
    select.replaceChildren();
    option(select, label, '');
    for (const value of values) option(select, value, value);
  }
  const value = values.includes(current) ? current : '';
  if (select.value !== value) select.value = value;
}

const serverOperations = new Map();
const serverEvents = [];
let serverConnectionState = 'disconnected';
let serverConnectionFailed = false;
let serverSyncUntil = 0;
let serverStatusTimer;
let lastServerSync = null;
let serverSyncError = false;
let communityServerVersion = '';
const importantServerActions = new Map([
  ['Sending Request','Telemetry Request Sent'],['Sending Response','Request Response Sent'],
  ['Uploading Lap','Lap Uploaded'],['Downloading Lap','Lap Downloaded'],
  ['Uploading Requested Lap','Requested Lap Uploaded'],['Downloading Requested Lap','Requested Lap Downloaded'],
  ['Sharing Requested Lap','Requested Lap Shared in Community Laps']
]);
const backgroundSyncActions = new Set(['Syncing Track Records','Checking Requests']);
function isCommunityUnreachable(message) {
  return message?.startsWith('Could not reach the community server.');
}
function renderServerStatus() {
  clearTimeout(serverStatusTimer);
  const connection = $('server-connection');
  const summary = $('sharing-connection-status');
  const summaryText = serverConnectionState === 'connected' ? 'Community Server connected.' :
    serverConnectionFailed ? 'Community Server connection failed.' : 'Community Server disconnected.';
  if (summary.textContent !== summaryText) summary.textContent = summaryText;
  if (!automaticBackgroundWorkAllowed()) {
    connection.dataset.state = 'paused';
    connection.removeAttribute('data-syncing');
    $('server-connection-label').textContent = 'Paused';
    connection.dataset.tooltipDefault = '';
    connection.dataset.tooltipHeading = 'Community Server';
    connection.dataset.tooltip = simTelemetryDriving
      ? 'Automatic Community Server sync is paused while you drive.'
      : 'Automatic Community Server sync is paused while the app is in the background.';
    connection.setAttribute('aria-label','Community Server Paused. ' + connection.dataset.tooltip);
    tooltipRows.delete(connection);
    return;
  }
  const operations = [...serverOperations.values()];
  const foreground = operations.findLast(action => !backgroundSyncActions.has(action) && action !== 'Checking Community Laps');
  const syncActive = operations.some(action => backgroundSyncActions.has(action));
  const remaining = serverSyncUntil - performance.now();
  const showSync = syncActive || (remaining > 0 && serverConnectionState === 'connected');
  if (!syncActive && showSync) serverStatusTimer = setTimeout(renderServerStatus,remaining);
  const connecting = serverConnectionState === 'disconnected' && syncActive;
  const state = foreground || showSync ? 'busy' : serverConnectionState;
  connection.dataset.state = state;
  connection.toggleAttribute('data-syncing',Boolean(foreground || showSync));
  const shortStatus = {
    'Downloading Requested Lap':'Downloading Lap','Uploading Requested Lap':'Uploading Lap'
  };
  const label = shortStatus[foreground] || foreground ||
    (connecting ? 'Connecting' : showSync ? 'Syncing' : state === 'connected' ? 'Connected' : 'Disconnected');
  $('server-connection-label').textContent = label;
  const encrypted = settings.communityServer?.https;
  const protocol = encrypted ? 'HTTPS (encrypted)' : 'HTTP (unencrypted)';
  connection.dataset.tooltipDefault = '';
  connection.dataset.tooltip = state === 'disconnected' ? label : label + ' via ' + protocol;
  connection.setAttribute('aria-label',connection.dataset.tooltip);
  connection.dataset.tooltipHeading = 'Community Server';
  const rows = [{title:'Status',status:label,
    tone:state === 'connected' ? 'green' : state === 'disconnected' ? 'error' : undefined}];
  if (state !== 'disconnected') {
    rows.push({title:'Connection',status:protocol,tone:encrypted ? 'green' : 'orange'});
  }
  tooltipRows.set(connection,rows);
}
lmu.onCommunityActivity?.(({id,action,state,status,message,transferStep}) => {
  const unreachable = state === 'error' && isCommunityUnreachable(message);
  if (state === 'busy') {
    serverOperations.set(id,action);
    if (backgroundSyncActions.has(action)) serverSyncUntil = performance.now() + 900;
  } else {
    serverOperations.delete(id);
    if (state === 'connected' || status >= 200 && status < 300) {
      serverConnectionState = 'connected';
      serverConnectionFailed = false;
    } else if (unreachable || status === 401 || status === 403 || message?.includes('rejected the access key')) {
      serverConnectionState = 'disconnected';
      serverConnectionFailed = true;
    }
  }
  if (!transferStep && !unreachable) {
    if (state === 'error') logServerEvent(action + ' · ' + (message || 'Failed'),true);
    else if (state === 'connected' && (!status || (status >= 200 && status < 300)) && importantServerActions.has(action)) {
      logServerEvent(importantServerActions.get(action));
    }
  }
  renderServerStatus();
});
function logServerEvent(text, deduplicate = false) {
  if (deduplicate && serverEvents[0]?.text === text) return;
  serverEvents.unshift({time:new Date(),text});
  serverEvents.length = Math.min(100,serverEvents.length);
  if ($('server-events-dialog').open) renderServerEvents();
}
function renderServerEvents() {
  const lastSync = lastServerSync ? 'Last successful sync at ' + lastServerSync.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) + '.' : '';
  $('server-sync-health').textContent = !settings.communityConfigured ? 'Community Server is not configured.' :
    serverSyncError ? ('Sync failed. Retrying automatically. ' + lastSync).trimEnd() :
    lastSync || 'Waiting for the first sync.';
  $('server-version-row').hidden = !settings.communityConfigured;
  $('connected-server-version').textContent = communityServerVersion ?
    'v' + communityServerVersion : lastServerSync ? 'Not Reported' : 'Unavailable';
  $('server-events-empty').hidden = !!serverEvents.length;
  $('server-events').replaceChildren(...serverEvents.map(({time,text}) =>
    node('li',time.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) + ' · ' + text)));
}
$('server-connection').onclick = () => {
  renderServerEvents();
  $('server-events-dialog').showModal();
};

$('manage-track-records').onclick = () => {
  $('owner-records-dialog').showModal();
  void renderOwnerRecords('list');
};
async function renderOwnerRecords(action,id) {
  const list = $('owner-records-list');
  const status = $('owner-records-status');
  for (const button of list.querySelectorAll('button')) button.disabled = true;
  status.textContent = '';
  const finishLoading = beginLoad('owner-records','Loading shared Track Records');
  try {
    const {records,requests} = await lmu.manageTrackRecords(action,id);
    const rows = [];
    for (const [entries,operation,label] of [[records,'remove','Remove Record'],[requests,'revoke','Revoke Lap Access']]) {
      for (const item of entries) {
        const record = item.record ?? item;
        const row = node('li',[record.driver,record.track,record.layout,record.carClass,lapTime(record.time),
          item.requesterName ? 'Requested by ' + item.requesterName : ''].filter(Boolean).join(' · '));
        const button = node('button',label,'button-secondary');
        button.onclick = async () => {
          const detail = operation === 'remove'
            ? 'This removes the shared record from the Community Server.'
            : 'This revokes the requester’s access to download the lap.';
          if (await confirmInApp(document,{title:label + '?',detail,action:label})) {
            void renderOwnerRecords(operation,item.id);
          }
        };
        row.append(button);
        rows.push(row);
      }
    }
    list.replaceChildren(...rows);
    status.textContent = rows.length ? '' : 'No shared records or active lap downloads.';
    if (action !== 'list') void refreshFriendRecords(true);
  } catch (error) {
    status.textContent = error.message;
    for (const button of list.querySelectorAll('button')) button.disabled = false;
  } finally {
    finishLoading();
  }
}

let recordRequests = [];
const pendingRecordTransfers = new Set();
const requestedLapProgress = new Map();
const requestedLapFailures = new Map();
const recordRequestErrors = new Map();
const maxRequestedLapAttempts = 3;

function updateRequestedLapProgress(row, progress) {
  row.hidden = !progress;
  if (!progress) return;
  const {stage,received,total} = progress;
  const bar = row.querySelector('progress');
  const status = row.querySelector('span');
  if (stage === 'preparing' || stage === 'sharing') {
    bar.removeAttribute('value');
    status.textContent = stage === 'sharing' ? 'Sharing in Community Laps…' : 'Preparing Requested Lap…';
    return;
  }
  const percent = Math.floor(received * 100 / total);
  bar.value = percent;
  status.textContent = percent === 100 ? 'Waiting for Server Confirmation…' : 'Uploading Requested Lap · ' + percent + '%';
}

const pendingRecordRequests = new Set();
let recordNotifications = {};

function recordNotificationStorageKey() {
  return 'track-record-notifications:' + (settings.primaryDriverProfile ?? 'unconfirmed');
}

function loadRecordNotifications() {
  recordNotifications = {};
  try {
    const saved = JSON.parse(localStorage.getItem(recordNotificationStorageKey()) || '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      recordNotifications = Object.fromEntries(Object.entries(saved).filter(([,entry]) => typeof entry?.text === 'string'));
    }
  } catch { /* Notifications remain available for the current run. */ }
  for (const [key,entry] of Object.entries(recordNotifications)) {
    const request = /^request-([a-f0-9-]{36})-(.+)$/.exec(key);
    const publicShare = /^community-share-error-([a-f0-9-]{36})$/.exec(key);
    if (publicShare) entry.publicShareRequestId = publicShare[1];
    if (request?.[2] === 'downloaded') {
      if (settings.requestedLapReadyResetAt && !(entry.readyNoticeAt > settings.requestedLapReadyResetAt)) {
        delete recordNotifications[key];
        continue;
      }
      entry.readyRequestId = request[1];
    }
    if (['denied','revoked','expired'].includes(request?.[2])) {
      recordNotifications['request-' + request[1] + '-outcome'] = entry;
      delete recordNotifications[key];
    }
    if (['accepted','sent','uploaded','downloading','retry','download-error'].includes(request?.[2]) ||
        /^community-shared-|^request-error-[a-f0-9-]{36}-(?:accept|deny)$/.test(key) ||
        (key === 'system:track-record-sync' && entry.text === 'Friends’ records could not sync. Retrying automatically.') ||
        (key.startsWith('system:') && /^(Sent to Discord · |Uploaded to Community Server · |Lap saved to Imported Laps\.$)/.test(entry.text))) {
      delete recordNotifications[key];
    }
  }
  writeRecordNotifications();
}

function writeRecordNotifications() {
  try { localStorage.setItem(recordNotificationStorageKey(),JSON.stringify(recordNotifications)); } catch {}
  renderRecordNotifications();
}
let notificationArrival;
async function playNotificationChime({preview = false} = {}) {
  if (!preview && settings.notificationSound !== true) return;
  const chime = new Audio('notification-chime.wav');
  chime.volume = 0.35;
  await chime.play();
}
$('notification-sound').onchange = event => {
  save({notificationSound:event.target.checked});
  void playNotificationChime().catch(() => {});
};
$('notification-chime-test').onclick = async () => {
  const status = $('notification-chime-test-status');
  setStatus(status,'');
  try {
    await playNotificationChime({preview:true});
  } catch {
    setStatus(status,'Could not play the test chime.',{error:true});
  }
};

function addRecordNotification(key,text,options = {}) {
  if (Object.hasOwn(recordNotifications,key)) return;
  recordNotifications[key] = {text,...options};
  const keys = Object.keys(recordNotifications);
  if (keys.length > 400) {
    const dismissed = keys.find(id => recordNotifications[id].dismissed);
    if (dismissed) delete recordNotifications[dismissed];
  }
  writeRecordNotifications();
  if (options.quiet) return;
  if (windowFocus === 'main' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    notificationArrival?.cancel();
    const bell = $('notifications-button').querySelector('svg');
    notificationArrival = bell.animate(
      ['#ff8989', '#ffbf70', '#ffe675', '#a4ee8b', '#88dcff', '#dda6ff', 'inherit'].map(color => ({color})),
      {duration:1200, easing:'ease-in-out'});
  }
  void playNotificationChime().catch(() => {});
}
let systemNoticeSequence = 0;
function notifySystem(text, {error = false} = {}) {
  if (text) addRecordNotification('system:' + Date.now() + ':' + (++systemNoticeSequence),text,{systemWarning:error});
}
function setTrackRecordSyncNotice(text) {
  const key = 'system:track-record-sync';
  const current = recordNotifications[key];
  if (current?.text === text) return;
  delete recordNotifications[key];
  if (text) addRecordNotification(key,text,{systemWarning:true});
  else if (current) writeRecordNotifications();
}
function resolveRecordNotification(key) {
  if (!recordNotifications[key] || recordNotifications[key].dismissed) return;
  recordNotifications[key].dismissed = true;
  writeRecordNotifications();
}
function isOpenIncomingRequest(request) {
  return request.incoming && (request.status === 'pending' || request.status === 'accepted');
}
function renderRecordNotifications() {
  const incoming = new Map(recordRequests.filter(isOpenIncomingRequest).map(request => [request.id,request]));
  const entries = Object.entries(recordNotifications).reverse();
  const pending = entries.filter(([,entry]) =>
    !entry.dismissed && (!entry.requestId || incoming.has(entry.requestId)) &&
    (!entry.desktopUpdateVersion || (availableUpdate?.ready && availableUpdate.version === entry.desktopUpdateVersion)) &&
    (!entry.readyRequestId || importedRequestedLap({id:entry.readyRequestId})));
  const history = entries.filter(([,entry]) => entry.dismissed);
  const count = pending.length;
  $('notification-count').textContent = count === 0 ? 'No Notifications' :
    count.toLocaleString() + (count === 1 ? ' Notification' : ' Notifications');
  const notificationsButton = $('notifications-button');
  notificationsButton.dataset.pending = String(count > 0);
  notificationsButton.dataset.count = count > 99 ? '99+' : String(count);
  notificationsButton.title = $('notification-count').textContent;
  $('notifications-empty').hidden = !!pending.length;
  $('notification-list').hidden = !pending.length;
  $('notification-history-empty').hidden = !!history.length;
  $('notification-history').hidden = !history.length;
  $('notification-history').replaceChildren(...history.map(([,entry]) =>
    node('li',entry.text,entry.systemWarning ? 'system-warning' : undefined)));
  $('dismiss-all-notifications').disabled = !pending.some(([,entry]) => !entry.requestId);
  $('notification-list').replaceChildren(...pending.map(([key,entry]) => {
    const item = node('li',entry.text,entry.systemWarning ? 'system-warning' : undefined);
    const actions = node('div',undefined,'actions');
    item.append(actions);
    if (entry.requestId) {
      const row = node('div',undefined,'requested-upload-progress');
      row.id = 'requested-upload-' + entry.requestId;
      const bar = node('progress');
      bar.max = 100;
      bar.setAttribute('aria-label','Requested lap upload progress');
      row.append(node('span'),bar);
      item.insertBefore(row,actions);
      updateRequestedLapProgress(row,requestedLapProgress.get(entry.requestId));
      if (entry.transferError && !pendingRecordTransfers.has(entry.requestId)) {
        item.insertBefore(node('p',entry.transferError,'system-warning'),actions);
      }
      const share = node('input');
      share.type = 'checkbox';
      share.checked = entry.shareDraft ?? entry.shareWithCommunity ?? true;
      share.disabled = pendingRecordTransfers.has(entry.requestId);
      share.onchange = () => { entry.shareDraft = share.checked; };
      const shareLabel = node('label', undefined, 'request-community-share');
      shareLabel.append(share, 'Also Share This Lap in Community Laps');
      item.insertBefore(shareLabel,actions);
      const accepted = incoming.get(entry.requestId).status === 'accepted';
      for (const [action,label] of [['accept','Accept and Upload Lap'],['deny','Deny']]) {
        const button = node('button',action === 'accept' && accepted ? 'Retry Upload' : label,action === 'deny' ? 'button-secondary' : '');
        button.disabled = pendingRecordTransfers.has(entry.requestId);
        button.onclick = () => void respondToRecordRequest(action,entry.requestId,key,share.checked);
        actions.append(button);
      }
    } else {
      const readyLap = entry.readyRequestId && importedRequestedLap({id:entry.readyRequestId});
      if (readyLap) {
        const canReference = selected?.path !== readyLap.path && (!selected || (lap?.kind === 'complete' && matchesReferenceSession(readyLap)));
        const useLap = node('button',canReference ? 'Use as Reference Lap' : 'Open Lap');
        useLap.onclick = () => {
          resolveRecordNotification(key);
          $('notifications-dialog').close();
          if (canReference) selectReferenceSession(readyLap.path,readyLap.lap.id);
          else void openImportedLap(readyLap);
        };
        actions.append(useLap);
      }
      const download = entry.failedDownloadId && recordRequests.find(request =>
        request.id === entry.failedDownloadId && !request.incoming && request.status === 'uploaded');
      if (download) {
        const retry = node('button','Retry Download');
        retry.disabled = pendingRecordTransfers.has(download.id);
        retry.onclick = () => void downloadRequestedLap(download,true);
        actions.append(retry);
      }
      if (entry.publicShareRequestId && recordRequests.some(request =>
          request.id === entry.publicShareRequestId && request.incoming && request.status === 'uploaded')) {
        const retry = node('button','Retry Community Share');
        retry.disabled = pendingRecordTransfers.has(entry.publicShareRequestId);
        retry.onclick = () => void retryRequestedLapCommunityShare(entry.publicShareRequestId);
        actions.append(retry);
      }
      if (entry.record) {
        const viewRecord = node('button','View Track Record');
        viewRecord.onclick = () => {
          resolveRecordNotification(key);
          $('notifications-dialog').close();
          setCompatibleReferencesOnly(false);
          $('hide-friend-records').checked = false;
          setView('records');
          notifiedRecord = {...entry.record,key,scrollPending:true};
          renderRecords({...entry.record,trackName:entry.record.track,trackLayout:entry.record.layout});
        };
        actions.append(viewRecord);
      }
      if (entry.desktopUpdateVersion) {
        const review = node('button','View Update');
        review.onclick = () => {
          $('notifications-dialog').close();
          openDesktopUpdateDialog();
        };
        actions.append(review);
      }
      const dismiss = node('button','Dismiss','button-secondary');
      dismiss.onclick = () => resolveRecordNotification(key);
      actions.append(dismiss);
    }
    return item;
  }));
}
$('dismiss-all-notifications').onclick = () => {
  for (const entry of Object.values(recordNotifications)) {
    if (!entry.requestId) entry.dismissed = true;
  }
  writeRecordNotifications();
};
$('notifications-button').onclick = () => {
  renderRecordNotifications();
  $('notifications-dialog').showModal();
};

function latestTrackRecordRequest(friend) {
  return recordRequests.findLast(item => !item.incoming && item.recordId === friend.id && item.record.lapKey === friend.lapKey);
}

function importedRequestedLap(request) {
  if (!request) return undefined;
  const suffix = '/v1/track-records/requests/download/' + request.id;
  return settings.comparisonLaps?.find(lap => lap.path?.endsWith(suffix));
}

function requestErrorText(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
}

function requestedLapDescription(record) {
  return [record.driver,record.track,record.layout !== record.track ? record.layout : '',
    record.carClass,record.car,lapTime(record.time),dateLabel(record.recorded,australianDate)].filter(Boolean).join(' · ');
}

function setRequestTransferError(key,error) {
  if (!recordNotifications[key]) return;
  if (error) recordNotifications[key].transferError = requestErrorText(error);
  else delete recordNotifications[key].transferError;
  writeRecordNotifications();
}

function setPublicShareError(id,error) {
  const key = 'community-share-error-' + id;
  const message = 'Requested lap sent to your friend. Community sharing failed · ' + error;
  if (recordNotifications[key]) {
    Object.assign(recordNotifications[key],{text:message,publicShareRequestId:id,dismissed:false});
    writeRecordNotifications();
  } else addRecordNotification(key,message,{quiet:true,systemWarning:true,publicShareRequestId:id});
}

async function applyTelemetryRequestResponse(result, id, connection) {
  if (connection !== friendConnectionGeneration) return;
  if (result?.communityShared || result?.communityShareError) resolveRecordNotification('request-' + id);
  if (result?.communityShared) {
    if (result.communityLap) rememberSharedRecordLap(result.communityLap,result.communityLap);
    else if (view === 'records') void refreshSharedRecordLaps(true);
    resolveRecordNotification('community-share-error-' + id);
  } else if (result?.communityShareError) {
    setPublicShareError(id,result.communityShareError);
  }
  let requests = result?.requests ?? result;
  if (result?.requests === null) {
    // A completed upload stays resolved if the follow-up request list could not be loaded.
    requests = recordRequests.map(request => request.id === id && isOpenIncomingRequest(request)
      ? {...request,status:'uploaded'} : request);
  }
  await updateRecordRequests(requests);
}

async function retryRequestedLapCommunityShare(id) {
  if (pendingRecordTransfers.has(id)) return;
  const connection = friendConnectionGeneration;
  pendingRecordTransfers.add(id);
  renderRecordNotifications();
  try {
    const result = await lmu.trackRecordRequest('retry-community',id);
    await applyTelemetryRequestResponse(result,id,connection);
  } catch (error) {
    if (connection === friendConnectionGeneration) setPublicShareError(id,requestErrorText(error));
  } finally {
    pendingRecordTransfers.delete(id);
    renderRecordNotifications();
  }
}

async function respondToRecordRequest(action,id,key,shareWithCommunity) {
  if (pendingRecordTransfers.has(id)) return;
  const connection = friendConnectionGeneration;
  pendingRecordTransfers.add(id);
  if (action === 'accept') {
    recordNotifications[key].shareWithCommunity = shareWithCommunity === true;
    delete recordNotifications[key].shareDraft;
  }
  setRequestTransferError(key);
  try {
    const result = await lmu.trackRecordRequest(action,id,undefined,action === 'accept' && shareWithCommunity === true);
    await applyTelemetryRequestResponse(result,id,connection);
    if (connection === friendConnectionGeneration && recordNotifications[key] && !recordNotifications[key].dismissed) {
      resolveRecordNotification(key);
    }
  } catch (error) {
    if (connection === friendConnectionGeneration) {
      setRequestTransferError(key,error);
    }
  } finally {
    pendingRecordTransfers.delete(id);
    renderRecordNotifications();
  }
}

async function downloadRequestedLap(request,manual = false) {
  const {id} = request;
  const key = 'request-' + id;
  const failedKey = key + '-download-failed';
  if (pendingRecordTransfers.has(id) || importedRequestedLap(request) ||
      (!manual && (recordNotifications[failedKey] || recordNotifications[key + '-downloaded']))) return;
  const connection = friendConnectionGeneration;
  pendingRecordTransfers.add(id);
  renderRecordNotifications();
  refreshRecordsFromScan();
  try {
    const laps = await lmu.trackRecordRequest('download',id);
    if (connection !== friendConnectionGeneration) return;
    if (!Array.isArray(laps)) throw new Error('The Community Server did not return a downloaded lap.');
    settings.comparisonLaps = laps;
    if (!importedRequestedLap(request)) throw new Error('The downloaded lap could not be found in Imported Laps.');
    requestedLapFailures.delete(id);
    resolveRecordNotification(failedKey);
    if (!settings.requestedLapReadyResetAt || request.updatedAt > settings.requestedLapReadyResetAt) {
      addRecordNotification(key + '-downloaded','Requested lap ready in Imported Laps · ' + requestedLapDescription(request.record),
        {quiet:true,readyRequestId:id,readyNoticeAt:Date.now()});
    }
    renderLibrary();
  } catch (error) {
    if (connection !== friendConnectionGeneration) return;
    if (!manual && isCommunityUnreachable(requestErrorText(error))) return;
    const attempts = (requestedLapFailures.get(id) ?? 0) + 1;
    requestedLapFailures.set(id,attempts);
    if (attempts >= maxRequestedLapAttempts || recordNotifications[failedKey]) {
      const text = 'Requested lap could not download · ' + requestedLapDescription(request.record) + ' · ' + requestErrorText(error);
      if (recordNotifications[failedKey]) {
        Object.assign(recordNotifications[failedKey],{text,dismissed:false});
        writeRecordNotifications();
      } else addRecordNotification(failedKey,text,{quiet:true,systemWarning:true,failedDownloadId:id});
    }
  } finally {
    pendingRecordTransfers.delete(id);
    renderRecordNotifications();
    refreshRecordsFromScan();
  }
}

async function updateRecordRequests(requests) {
  if (!Array.isArray(requests)) return;
  const connection = friendConnectionGeneration;
  recordRequests = requests;
  for (const request of requests) {
    if (connection !== friendConnectionGeneration) break;
    const key = 'request-' + request.id;
    if (request.incoming) {
      if (isOpenIncomingRequest(request)) {
        // Restore requests dismissed by older versions when the server still lists them as open.
        if (recordNotifications[key]?.dismissed) {
          delete recordNotifications[key].dismissed;
          writeRecordNotifications();
        }
        addRecordNotification(key,(request.requesterName || 'A friend') + ' requested one lap of your telemetry · ' +
          requestedLapDescription(request.record),{requestId:request.id});
        if (request.status === 'accepted' && !recordNotifications[key].transferError) {
          void respondToRecordRequest('accept',request.id,key,recordNotifications[key].shareWithCommunity === true);
        }
      } else {
        resolveRecordNotification(key);
      }
      continue;
    }
    if (request.status === 'uploaded') await downloadRequestedLap(request);
    if (['denied','expired','revoked'].includes(request.status) && !importedRequestedLap(request)) {
      resolveRecordNotification(key + '-download-failed');
      const outcome = request.status === 'denied' ? (request.reason === 'telemetry-unavailable'
        ? 'Requested telemetry is no longer available' : 'Telemetry request denied') : 'Requested telemetry is ' + request.status;
      addRecordNotification(key + '-outcome',outcome + ' · ' + requestedLapDescription(request.record),{quiet:true});
    }
  }
  renderRecordNotifications();
  refreshRecordsFromScan();
}

let friendRecords = [];
let communityMinimumGameVersion = null;
const unlockedRecordVersions = {lmu:'',evo:''};
const gameRecordFilters = {lmu:{},evo:{}};
let notifiedRecord;
function friendRecordBaselineKey() {
  const server = settings.communityServer;
  return 'track-record-baseline:' + JSON.stringify([server?.https,server?.host,server?.port,settings.primaryDriverProfile]);
}
function rememberFriendRecordTimes(records) {
  try {
    localStorage.setItem(friendRecordBaselineKey(),JSON.stringify(Object.fromEntries(records.map(record => [friendDriverContestKey(record),record.time]))));
  } catch { /* The current session can still sync. */ }
}
let friendSyncBusy = false;
let friendSyncPending = false;
let privateRequestsAvailable = false;
let friendSyncAfter = 0;
let friendConnectionGeneration = 0;

async function refreshFriendRecords(changed = false) {
  if (!automaticBackgroundWorkAllowed() || !gameEnabled('lmu') || !settings.communityConfigured || !lmu.syncTrackRecords) return;
  if (friendSyncBusy) {
    friendSyncPending ||= changed;
    return;
  }
  if (!changed && Date.now() < friendSyncAfter) return;
  friendSyncBusy = true;
  friendSyncAfter = Date.now() + 30_000;
  const generation = friendConnectionGeneration;
  try {
    const result = await lmu.syncTrackRecords();
    const {records,minimumGameVersion} = Array.isArray(result) ? {records:result,minimumGameVersion:null} : result;
    if (!gameEnabled('lmu') || generation !== friendConnectionGeneration) return;
    communityServerVersion = result.serverVersion || '';
    const availabilityChanged = privateRequestsAvailable !== (result.privateRequestsAvailable === true);
    privateRequestsAvailable = result.privateRequestsAvailable === true;
    const policyChanged = typeof minimumGameVersion === 'string' && minimumGameVersion !== communityMinimumGameVersion;
    if (policyChanged) {
      communityMinimumGameVersion = minimumGameVersion;
      liveEngineerSnapshots.delete('lmu');
      prepareLiveEngineerRecords('lmu');
    }
    if (availabilityChanged || policyChanged || JSON.stringify(records) !== JSON.stringify(friendRecords)) {
      if (!policyChanged) notifyBeatenRecords(records);
      friendRecords = records;
      if (fastestSharedLookup) refreshFastestSharedLap();
      if (policyChanged && view === 'library') renderLibrary();
      else refreshRecordsFromScan();
    }
    rememberFriendRecordTimes(records);
    if (settings.backgroundActivityMode === 'driving-aware' || (view === 'records' || view === 'trophies') && windowFocus !== 'background') {
      void refreshTrophyStandings().catch(() => {});
    }
    let syncStatus = '';
    if (!privateRequestsAvailable) syncStatus = 'Update the Community Server to share Track Records and request telemetry.';
    else if (settings.shareTrackRecords && !settings.primaryDriver) syncStatus = 'Confirm your primary driver to share Track Records.';
    else if (result.eligibility?.elmsRequiresServerUpdate) syncStatus = 'Update the Community Server to share LMP2 ELMS records.';
    else if (settings.shareTrackRecords && result.eligibility?.eligibleRecords === 0) {
      syncStatus = result.eligibility.excludedSessions
        ? 'No eligible records to share. Your official laps are below the server minimum game version (' +
          minimumGameVersion + ') or have no recognised game version.'
        : 'No official laps for your primary driver are available to share. Check that the LMU Results folder is set.';
    }
    const requests = lmu.trackRecordRequest ? await lmu.trackRecordRequest('list') : null;
    if (!gameEnabled('lmu') || generation !== friendConnectionGeneration) return;
    setTrackRecordSyncNotice(syncStatus);
    lastServerSync = new Date();
    serverSyncError = false;
    void checkTprUpdate();
    if ($('server-events-dialog').open) renderServerEvents();
    if (requests) await updateRecordRequests(requests);
  } catch (error) {
    if (generation === friendConnectionGeneration) {
      const unreachable = isCommunityUnreachable(requestErrorText(error));
      serverSyncError = !unreachable;
      if ($('server-events-dialog').open) renderServerEvents();
      if (unreachable) return;
      setTrackRecordSyncNotice(error.message.includes('route is no longer available')
        ? 'Update the Community Server to sync Track Records.'
        : 'Friends’ records could not sync. Retrying automatically.');
    }
  } finally {
    friendSyncBusy = false;
    const refreshPending = friendSyncPending || generation !== friendConnectionGeneration;
    friendSyncPending = false;
    if (refreshPending) void refreshFriendRecords(true);
  }
}

$('share-track-records').onchange = event => {
  const {checked} = event.target;
  void lmu.save({shareTrackRecords:checked}).then(() => {
    settings.shareTrackRecords = checked;
    renderLibrary();
    refreshRecordsFromScan();
    if (checked) void refreshFriendRecords(true);
    if (checked && gameEnabled('evo')) {
      void Promise.resolve(evoRecordsRequest).then(() => refreshEvoRecords(true));
    }
  }).catch(error => {
    event.target.checked = settings.shareTrackRecords === true;
    setStatus($('community-settings-status'),error.message,{error:true});
  });
};
$('auto-upload-fastest-telemetry').onchange = async ({target}) => {
  target.disabled = true;
  try {
    await setAutomaticRecordShare(target.checked);
  } catch (error) {
    setStatus($('community-settings-status'),error.message,{error:true});
  } finally {
    target.checked = settings.autoUploadFastestTelemetry === true;
    target.disabled = false;
  }
};
$('hide-friend-records').onchange = () => {
  notifiedRecord = undefined;
  renderRecords();
};

function recordContestKey(dimensions) {
  return JSON.stringify(dimensions.slice(0,3).map(value => value.trim().toLowerCase()));
}
function localRecordCandidates() {
  const driver = normaliseDriverName(settings.primaryDriver);
  const available = [...sessions,...resultRecords];
  const recordings = driver ? available.filter(session => normaliseDriverName(session.driver) === driver) : available;
  return recordings.flatMap(session => {
    const bestLap = fastestValidLap(session);
    return bestLap ? [{session,bestLap,dimensions:recordDimensions(session)}] : [];
  });
}
function friendContestKey(record) {
  return recordContestKey([record.track,record.layout,recordClassLabel(record) || 'Unknown']);
}
function friendDriverContestKey(record) {
  return JSON.stringify([normaliseDriverName(record.driver),friendContestKey(record)]);
}
function recordMeetsMinimum(session, minimum) {
  const version = recordedGameVersion(session.gameVersion);
  return !minimum || Boolean(version && compareVersions(version, minimum) >= 0);
}
function notifyBeatenRecords(records) {
  let previous;
  try { previous = JSON.parse(localStorage.getItem(friendRecordBaselineKey())); } catch { return; }
  if (!previous || !settings.primaryDriver) return;
  const local = new Map();
  for (const {session,bestLap,dimensions} of localRecordCandidates()) {
    if (!recordMeetsMinimum(session, settings.shareTrackRecords && communityMinimumGameVersion)) continue;
    const key = recordContestKey(dimensions);
    local.set(key,Math.min(local.get(key) ?? Infinity,bestLap.time));
  }
  for (const record of records) {
    const time = local.get(friendContestKey(record));
    const oldKey = recordClassLabel(record) === 'LMP2 WEC'
      ? JSON.stringify([normaliseDriverName(record.driver),recordContestKey([record.track,record.layout,'LMP2'])]) : '';
    const priorTime = previous[friendDriverContestKey(record)] ?? previous[oldKey] ?? Infinity;
    if (normaliseDriverName(record.driver) === normaliseDriverName(settings.primaryDriver) ||
        time === undefined || !(record.time < time) || priorTime < time) continue;
    addRecordNotification('beaten-' + record.id + '-' + record.time,
      record.driver + ' beat your ' + (recordClassLabel(record) || 'class') + ' record at ' + record.track + ' · ' + lapTime(record.time),
      {record:{id:record.id,driver:record.driver,track:record.track,layout:record.layout,carClass:record.carClass,lmp2Variant:record.lmp2Variant}});
  }
}
function trophyIcon() {
  const cup = document.createElementNS('http://www.w3.org/2000/svg','svg');
  cup.setAttribute('viewBox','0 0 64 64');
  const silhouette = document.createElementNS(cup.namespaceURI,'path');
  silhouette.setAttribute('d','M17 8h30v6h9v9c0 9-6 15-14 16a15 15 0 0 1-7 5v7h9v6H20v-6h9v-7a15 15 0 0 1-7-5C14 38 8 32 8 23v-9h9V8Zm0 12h-3v3c0 4 2 7 5 9a24 24 0 0 1-2-12Zm30 0a24 24 0 0 1-2 12c3-2 5-5 5-9v-3h-3Z');
  cup.append(silhouette);
  cup.setAttribute('aria-hidden','true');
  return cup;
}
const trophyHeaderMedals = $('trophy-header-medals');
for (const medal of $('record-medals').children) {
  medal.prepend(trophyIcon());
  const copy = medal.cloneNode(true);
  copy.querySelector('strong').removeAttribute('id');
  trophyHeaderMedals.append(copy);
}

const trophySection = $('trophy-standings');
const trophyFriend = $('trophy-friend');
const trophyMedals = [
  {name:'Platinum',points:5}, {name:'Gold',points:3}, {name:'Silver',points:2}, {name:'Bronze',points:1}
];
const trophyButton = $('open-trophy-standings');
trophyButton.prepend(trophyIcon());
$('evo-tabs').querySelector('[data-evo-tab=trophies]').prepend(trophyIcon());

function calculateTrophyStandings(records, ownKey) {
  const contests = new Map();
  for (const record of records) {
    if (record.validity !== 'official' || !Number.isFinite(record.time) || record.time <= 0 ||
        ![record.track,record.layout,record.driver].every(value => typeof value === 'string' && value.trim())) continue;
    const key = friendContestKey(record);
    if (!contests.has(key)) contests.set(key,new Map());
    const entries = contests.get(key);
    const driver = normaliseDriverName(record.driver);
    if (!entries.has(driver) || entries.get(driver).time > record.time) entries.set(driver,record);
  }
  const drivers = new Map();
  const activityContests = new Map();
  const trackTrophies = [];
  let chance;
  for (const [contestKey,entries] of contests) {
    const ranked = [...entries.entries()].sort((a,b) => a[1].time - b[1].time);
    const winnerMedal = ranked.length >= 3 ? 0 : 1;
    const medalForRank = rank => rank === 0 ? winnerMedal : rank + 1;
    const {track,layout,carClass,lmp2Variant} = ranked[0][1];
    const medals = Object.create(null);
    let rank = 0, nextRank = 0, earnedMedal;
    for (const [index,[key,record]] of ranked.entries()) {
      if (!drivers.has(key)) drivers.set(key,{key,name:record.driver,medals:trophyMedals.map(() => 0),points:0});
      if (ranked.length < 2) continue;
      if (index > 0 && ranked[index-1][1].time !== record.time) {
        nextRank = rank;
        rank = index;
      }
      if (rank < 3) {
        const driver = drivers.get(key);
        const medal = medalForRank(rank);
        medals[key] = {name:record.driver,medal,time:record.time,car:record.car};
        driver.medals[medal]++;
        driver.points += trophyMedals[medal].points;
        if (key === ownKey) earnedMedal = medal;
      }
      if (key === ownKey && rank > 0) {
        const gap = record.time - ranked[nextRank][1].time;
        if (nextRank < 3 && (!chance || gap < chance.gap)) chance = {record,gap,medal:medalForRank(nextRank)};
      }
    }
    trackTrophies.push({record:ranked[0][1],medal:earnedMedal,eligible:ranked.length >= 2,
      driverCount:ranked.length,hasOwnRecord:entries.has(ownKey)});
    activityContests.set(contestKey,{record:{track,layout,carClass,lmp2Variant},
      participants:[...entries.keys()],medals});
  }
  const standing = [...drivers.values()].sort((a,b) => b.points - a.points ||
    b.medals[0] - a.medals[0] || b.medals[1] - a.medals[1] || b.medals[2] - a.medals[2] || a.name.localeCompare(b.name));
  trackTrophies.sort((a,b) => a.record.track.localeCompare(b.record.track) ||
    a.record.layout.localeCompare(b.record.layout) ||
    (recordClassLabel(a.record) || '').localeCompare(recordClassLabel(b.record) || ''));
  const unentered = ownKey ? trackTrophies.filter(contest => !contest.hasOwnRecord) : [];
  const easyPoints = unentered.find(contest => contest.driverCount === 1) ??
    unentered.find(contest => contest.driverCount === 2);
  return {standing,chance,trackTrophies,easyPoints,activityContests};
}

let trophyActivity;
function updateTrophyActivity(contests, game = 'lmu', policy = communityMinimumGameVersion ?? '') {
  const {https,host,port} = settings.communityServer ?? {};
  const storageKey = 'trophy-activity-v1:' + JSON.stringify(game === 'evo' ? [game,https,host,port] : [https,host,port]);
  let previous = trophyActivity?.storageKey === storageKey ? trophyActivity : null;
  if (!previous) {
    try { previous = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  }
  const events = [];
  const observed = new Date().toISOString();
  if (previous) for (const key of new Set([...contests.keys(),...Object.keys(previous.contests)])) {
    const before = Object.hasOwn(previous.contests,key) ? previous.contests[key] : undefined;
    const after = contests.get(key);
    const record = (after ?? before).record;
    const participants = after?.participants ?? [];
    const previousCount = before?.participants.length ?? 0;
    if (previousCount < 2 && participants.length >= 2) events.push({record,observed,participants,kind:'contest'});
    if (previousCount < 3 && participants.length >= 3) events.push({record,observed,participants,kind:'platinum'});
    for (const driver of new Set([...Object.keys(before?.medals ?? {}),...Object.keys(after?.medals ?? {})])) {
      const oldMedal = before && Object.hasOwn(before.medals,driver) ? before.medals[driver] : undefined;
      const newMedal = after && Object.hasOwn(after.medals,driver) ? after.medals[driver] : undefined;
      const fasterPlatinum = oldMedal?.medal === 0 && newMedal?.medal === 0 && newMedal.time < oldMedal.time;
      if (oldMedal?.medal === newMedal?.medal && !fasterPlatinum) continue;
      // A solo leader has no awarded medal, but can move down when trophies unlock.
      const from = oldMedal?.medal ?? (previousCount === 1 && before.participants[0] === driver &&
        newMedal?.medal > 1 ? 1 : undefined);
      events.push({record,observed,participants:[driver],kind:fasterPlatinum ? 'platinum-improved' : 'medal',
        name:(newMedal ?? oldMedal).name,car:(newMedal ?? oldMedal).car,from,to:newMedal?.medal,
        time:(newMedal ?? oldMedal).time});
    }
  }
  trophyActivity = {storageKey,observed,policy,contests:Object.fromEntries(contests),events:[...events,...(previous?.events ?? [])].slice(0,150)};
  try { localStorage.setItem(storageKey,JSON.stringify(trophyActivity)); } catch {}
  return trophyActivity.events;
}

function trophyActivityTitle({name,from,to,kind}) {
  const label = index => trophyMedals[index]?.name;
  if (kind === 'contest') return 'Trophies Unlocked';
  if (kind === 'platinum') return 'Platinum Unlocked';
  if (kind === 'platinum-improved') return name + ' Improved Their Platinum Lap';
  if (from === undefined) return name + ' Earned ' + label(to);
  if (to === undefined) return name + ' Lost ' + label(from);
  return name + ' Moved from ' + label(from) + ' to ' + label(to);
}

function trophyLocation(record, variantOnly = false) {
  const name = variantOnly ? record.layout || record.track :
    [record.track,record.layout !== record.track ? record.layout : ''].filter(Boolean).join(' · ');
  const label = trackLabel('span',name,record.track);
  const badge = isEvoWorkspace() ? evoClassBadge(evoMetadataClass(record.car,record),record.car) : recordClassBadge(record);
  if (badge) {
    badge.classList.add('trophy-location-class');
    label.append(' ',badge);
  } else if (record.carClass) label.append(' · ' + recordClassLabel(record));
  return label;
}

let trophyActivityTitleObserver;
const trophyActivityWeekday = new Intl.DateTimeFormat('en-AU',{weekday:'long'});
const trophyActivityDay = new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'long'});

function renderTrophyActivity(events, ownKey) {
  const filter = $('trophy-activity-filter');
  filter.options[1].disabled = !ownKey;
  if (!ownKey) filter.value = 'all';
  const mine = filter.value === 'mine';
  const visible = events.filter(event => !mine || event.participants.includes(ownKey));
  const status = $('trophy-activity-status');
  status.hidden = Boolean(visible.length);
  status.textContent = mine ? 'No activity for your driver yet.' : 'No trophy changes recorded yet.';
  $('trophy-activity-scroll').hidden = !visible.length;
  const label = index => trophyMedals[index]?.name;
  const list = $('trophy-activity-events');
  trophyActivityTitleObserver?.disconnect();
  const now = new Date();
  const today = australianDate.format(now);
  const recent = new Date(now.getFullYear(),now.getMonth(),now.getDate() - 6);
  let previousDay;
  list.replaceChildren(...visible.flatMap(event => {
    const {record,from,to,kind,car} = event;
    const message = trophyActivityTitle(event);
    const button = node('button',undefined,'trophy-activity-link');
    button.type = 'button';
    button.onclick = () => viewTrophyContest(record);
    const heading = node('strong',message);
    heading.prepend(trophyIcon());
    if (label(to) || kind === 'platinum') heading.classList.add('record-' + (label(to) ?? 'Platinum').toLowerCase());
    const location = trophyLocation(record,true);
    const unlocked = kind === 'contest' || kind === 'platinum';
    const metadata = node('span',undefined,'trophy-activity-meta');
    if (car) {
      const model = carLabel('span','',car);
      model.classList.add('trophy-activity-car');
      model.append(node('span',car,'trophy-activity-car-name'));
      metadata.append(model);
    }
    const change = unlocked ? 'unlock' :
      kind === 'platinum-improved' ? 'watch' : to === undefined || to > from ? 'arrowDown' : 'arrowUp';
    const icon = uiIcon(change);
    icon.classList.add('trophy-activity-change');
    icon.dataset.change = change;
    button.append(heading,location);
    if (metadata.hasChildNodes()) button.append(metadata);
    button.append(icon);
    const item = node('li');
    item.append(button);
    const date = recordingDate(event.observed);
    if (!Number.isFinite(+date)) return [item];
    const day = australianDate.format(date);
    if (day === previousDay) return [item];
    previousDay = day;
    const title = day === today ? 'Today' : date >= recent && date < now ? trophyActivityWeekday.format(date) :
      trophyActivityDay.format(date) + (date.getFullYear() === now.getFullYear() ? '' : ' ' + date.getFullYear());
    const divider = node('li',title,'trophy-activity-date');
    divider.prepend(uiIcon('calendar'));
    return [divider,item];
  }));
  if (visible.length) {
    const titles = [...list.querySelectorAll('.trophy-activity-link > strong')];
    let width, font;
    const fitTitles = () => {
      const nextWidth = list.clientWidth;
      const nextFont = getComputedStyle(titles[0].parentElement).fontSize;
      if (!nextWidth || (width === nextWidth && font === nextFont)) return;
      width = nextWidth;
      font = nextFont;
      for (const title of titles) title.style.removeProperty('font-size');
      const sizes = titles.map(title => {
        if (title.scrollWidth <= title.clientWidth) return '';
        return parseFloat(getComputedStyle(title).fontSize) * (title.clientWidth - 1) / title.scrollWidth + 'px';
      });
      titles.forEach((title,index) => { title.style.fontSize = sizes[index]; });
    };
    trophyActivityTitleObserver = new ResizeObserver(fitTitles);
    trophyActivityTitleObserver.observe(list);
  }
}
$('trophy-activity-filter').onchange = () => {
  if (trophySnapshot?.generation !== friendConnectionGeneration) return;
  renderTrophyActivity(trophySnapshot.activity,trophySnapshot.ownKey);
  $('trophy-activity-scroll').scrollTop = 0;
};

function viewTrophyContest(record) {
  notifiedRecord = undefined;
  setCompatibleReferencesOnly(false);
  $('hide-friend-records').checked = false;
  const {track,layout,carClass,lmp2Variant} = record;
  const scope = {trackName:track,trackLayout:layout,carClass,lmp2Variant};
  if (isEvoWorkspace()) showEvoTab('records');
  setView('records',scope);
  $('records-table').scrollTop = 0;
  $('record-track').focus({preventScroll:true});
}

function showTrophyStandings({ownKey,standing,chance,trackTrophies,easyPoints,activity = []}) {
  renderTrophyActivity(activity,ownKey);
  $('trophy-content').hidden = !standing.length;
  $('trophy-status').textContent = standing.length ? '' : 'No eligible shared lap times yet.';
  $('trophy-status').hidden = Boolean(standing.length);
  let rank = 0, previous;
  $('trophy-rows').replaceChildren(...standing.map((driver,index) => {
    if (!previous || driver.points !== previous.points ||
        driver.medals.some((count,medal) => count !== previous.medals[medal])) rank = index + 1;
    previous = driver;
    const you = driver.key === ownKey;
    const row = node('tr',undefined,you ? 'trophy-you' : undefined);
    row.append(...[rank,driver.name,...driver.medals,driver.points]
      .map(value => node('td',String(value))));
    return row;
  }));
  const own = standing.find(driver => driver.key === ownKey);
  const friends = standing.filter(driver => driver !== own);
  $('trophy-friend-card').hidden = !own || !friends.length;
  if (own && friends.length) {
    const lastFriend = trophyFriend.value;
    for (const entry of [...trophyFriend.options]) entry.remove();
    for (const friend of friends) option(trophyFriend,friend.name,friend.key);
    if (friends.some(driver => driver.key === lastFriend)) trophyFriend.value = lastFriend;
    trophyFriend.onchange = () => {
      const friend = friends.find(driver => driver.key === trophyFriend.value);
      const difference = own.points - friend.points;
      $('trophy-friend-name').textContent = friend.name;
      $('trophy-comparison').textContent = difference
        ? Math.abs(difference) + (Math.abs(difference) === 1 ? ' Point ' : ' Points ') +
          (difference > 0 ? 'Ahead of ' : 'Behind ') + friend.name
        : 'Tied on Points with ' + friend.name;
      $('trophy-comparison-rows').replaceChildren(...trophyMedals.map(({name},index) => {
        const row = node('tr');
        row.append(node('th',name,'record-' + name.toLowerCase()),node('td',String(own.medals[index])),
          node('td',String(friend.medals[index])));
        return row;
      }));
    };
    trophyFriend.onchange();
  }
  $('trophy-by-track-table').hidden = !ownKey;
  const trophyEmpty = $('trophy-by-track-empty');
  trophyEmpty.hidden = Boolean(ownKey);
  trophyEmpty.textContent = 'Confirm your driver name to see your trophies.';
  $('trophy-by-track-rows').replaceChildren(...trackTrophies.map(({record,medal:index,eligible,hasOwnRecord}) => {
    const medal = trophyMedals[index]?.name;
    const missing = !eligible ? 'Needs a Second Driver' : hasOwnRecord ? 'Not Earned' : 'No Shared Lap Yet';
    const trophy = node('span',medal ?? missing,
      'track-trophy ' + (medal ? 'record-' + medal.toLowerCase() : 'track-trophy-missing'));
    const icon = trophyIcon();
    icon.setAttribute('aria-hidden','true');
    trophy.prepend(icon);
    const cell = node('td');
    cell.append(trophy);
    if (!eligible) {
      const detail = normaliseDriverName(record.driver) === ownKey
        ? 'You’re the Only Driver with a Registered Lap'
        : 'Only ' + record.driver + ' Has Registered a Lap';
      cell.append(node('small',detail,'track-trophy-detail'));
    }
    const row = node('tr');
    row.append(trackLabel('td',record.track),node('td',record.layout),recordClassCell(record),cell);
    bindOpenableRow(row,() => viewTrophyContest(record),'View Track Records');
    return row;
  }));
  $('trophy-opportunities').hidden = !chance && !easyPoints;
  $('trophy-close-card').hidden = !chance;
  if (chance) {
    const {record,gap,medal} = chance;
    $('trophy-close-contest').replaceChildren(trophyLocation(record), ' · ',
      node('span',number(gap,3) + ' s off ' + trophyMedals[medal].name,timeDeltaClass(gap)));
    $('trophy-view-contest').onclick = () => viewTrophyContest(record);
  }
  $('trophy-easy-card').hidden = !easyPoints;
  if (easyPoints) {
    const {record,driverCount} = easyPoints;
    const description = driverCount === 1 ? '1 Friend Has Registered a Lap' : '2 Friends Have Registered Laps';
    $('trophy-easy-contest').replaceChildren(trophyLocation(record),' · ',description);
    $('trophy-view-easy-contest').onclick = () => viewTrophyContest(record);
  }
}

let trophySnapshot;
let trophyRequest;
async function refreshTrophyStandings() {
  const generation = friendConnectionGeneration;
  if (trophyRequest?.generation === generation) return trophyRequest.promise;
  if (!lmu.readTrophyStandings) return;
  const promise = lmu.readTrophyStandings().then(records => {
    if (generation !== friendConnectionGeneration) return;
    const ownKey = normaliseDriverName(settings.primaryDriver);
    const {activityContests,...standings} = calculateTrophyStandings(records,ownKey);
    const ownSharedRecords = ownKey ? records.filter(record =>
      normaliseDriverName(record.driver) === ownKey && record.validity === 'official' &&
      Number.isFinite(record.time) && record.time > 0) : [];
    const ownRecordsChanged = JSON.stringify(ownSharedRecords) !== JSON.stringify(trophySnapshot?.ownSharedRecords ?? []);
    trophySnapshot = {generation,ownKey,...standings,ownSharedRecords,activityContests,activity:updateTrophyActivity(activityContests)};
    if (ownRecordsChanged) refreshRecordsFromScan();
    renderRecordMedals();
    if (!isEvoWorkspace()) {
      for (const cell of $('record-rows').querySelectorAll('[data-trophy-contest]')) updateRecordTrophy(cell,activityContests);
    }
    if (view === 'trophies' && !isEvoWorkspace()) showTrophyStandings(trophySnapshot);
  });
  trophyRequest = {generation,promise};
  try { await promise; }
  finally { if (trophyRequest?.promise === promise) trophyRequest = undefined; }
}

let trophyLoad = 0;
trophyButton.onclick = () => setView('trophies');
async function loadTrophyStandings() {
  const load = ++trophyLoad;
  const connection = friendConnectionGeneration;
  $('trophy-status').hidden = true;
  const hasSnapshot = trophySnapshot?.generation === connection;
  const finishLoading = hasSnapshot ? undefined : beginLoad('trophies','Loading shared Track Records','trophies');
  if (hasSnapshot) showTrophyStandings(trophySnapshot);
  else {
    $('trophy-content').hidden = true;
    $('trophy-activity-scroll').hidden = true;
    $('trophy-activity-status').hidden = true;
  }
  try {
    await refreshTrophyStandings();
  } catch (error) {
    if (load === trophyLoad && connection === friendConnectionGeneration && view === 'trophies' && !isEvoWorkspace()) {
      $('trophy-status').hidden = false;
      $('trophy-status').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /,'');
      if (trophySnapshot?.generation !== connection) {
        $('trophy-activity-status').hidden = false;
        $('trophy-activity-status').textContent = 'Trophy activity is unavailable.';
      }
    }
  } finally {
    finishLoading?.();
  }
}

function updateRecordTrophy(cell, contests) {
  const {trophyContest, trophyDriver, trophyCar, trophyTime} = cell.dataset;
  const award = contests?.get(trophyContest)?.medals[trophyDriver];
  const badge = cell.querySelector('.record-driver-trophy');
  if (!award?.car || normaliseDriverName(award.car) !== trophyCar ||
      Math.round(award.time * 1000) !== Number(trophyTime)) {
    badge?.remove();
    return;
  }
  const name = trophyMedals[award.medal].name;
  const label = name + ' Trophy';
  if (badge?.dataset.tooltip === label) return;
  badge?.remove();
  const updated = node('span',undefined,'record-driver-trophy record-' + name.toLowerCase());
  updated.dataset.tooltip = label;
  updated.setAttribute('role','img');
  updated.setAttribute('aria-label',label);
  updated.append(trophyIcon());
  cell.prepend(updated);
}

function activeTrophySnapshot() {
  const snapshot = isEvoWorkspace() ? evoTrophySnapshot : trophySnapshot;
  return snapshot?.generation === friendConnectionGeneration ? snapshot : null;
}

function renderRecordMedals() {
  const current = activeTrophySnapshot();
  const own = current?.standing.find(driver => driver.key === current.ownKey);
  $('record-medals').hidden = !own;
  trophyHeaderMedals.hidden = !own;
  if (!own) return;
  trophyMedals.forEach(({name},index) => {
    $('record-' + name.toLowerCase()).textContent = own.medals[index];
    trophyHeaderMedals.children[index].querySelector('strong').textContent = own.medals[index];
  });
}

function importedFriendRecordLap(friend, request) {
  const requested = importedRequestedLap(request);
  if (requested) return requested;
  const recorded = +recordingDate(friend.recorded);
  if (!Number.isFinite(recorded)) return undefined;
  const {driver,car,time} = friend;
  return settings.comparisonLaps?.find(entry => entry.path && entry.lap?.kind === 'complete' &&
    normaliseDriverName(entry.driver) === normaliseDriverName(driver) &&
    [entry.model,entry.car].some(name => normaliseDriverName(name) === normaliseDriverName(car)) &&
    recordContestKey(recordDimensions(entry)) === friendContestKey(friend) &&
    +recordingDate(entry.recorded) === recorded && Math.round(entry.lap.time * 1000) === Math.round(time * 1000));
}

let sharedRecordLaps = new Set();
const recordUploadStates = new Map();
const recordUploadKey = (path,id) => JSON.stringify([path,id]);
let sharedRecordCatalog = [];
const recordLapDownloads = new Set();
let sharedRecordLookup = 0;
let sharedRecordLookupActive = false;

function sharedRecordLapKey(session, lap) {
  const fields = [session.trackName || session.track, session.trackLayout || session.layout || session.track,
    session.driver, session.model || session.car, recordedGameVersion(session.gameVersion) || session.gameVersion];
  return JSON.stringify([...fields.map(value => normaliseDriverName(String(value ?? '').slice(0,160))),
    Math.round(lap.time * 1000)]);
}

async function refreshSharedRecordLaps(force = false) {
  if (windowFocus === 'background' || !settings.communityConfigured || !lmu.listCommunityLaps ||
      (sharedRecordLookupActive && !force)) return;
  const lookup = ++sharedRecordLookup;
  sharedRecordLookupActive = true;
  const shared = new Set();
  const catalog = [];
  try {
    let pageCount = 1;
    for (let page = 1; page <= pageCount; page++) {
      const result = await lmu.listCommunityLaps({page, background:true});
      if (windowFocus === 'background' || lookup !== sharedRecordLookup || result.page !== page) return;
      for (const lap of result.laps) shared.add(sharedRecordLapKey(lap,lap));
      catalog.push(...result.laps);
      pageCount = result.pageCount;
    }
  } catch {
    return;
  } finally {
    if (lookup === sharedRecordLookup) sharedRecordLookupActive = false;
  }
  sharedRecordLaps = shared;
  sharedRecordCatalog = catalog;
  refreshRecordsFromScan();
}

function rememberSharedRecordLap(session, lap) {
  sharedRecordLookup++;
  sharedRecordLookupActive = false;
  sharedRecordLaps.add(sharedRecordLapKey(session,lap));
  refreshRecordsFromScan();
  if (view === 'records') void refreshSharedRecordLaps();
}

function recordTelemetryAlternative(row, standings, localTelemetry, minimum) {
  const contest = recordContestKey(row.dimensions);
  const driver = normaliseDriverName(row.session.driver);
  const recordTime = Math.round(row.bestLap.time * 1000);
  const otherTimes = standings.get(contest);
  let nextTime = Infinity;
  for (const [other,time] of otherTimes ?? []) {
    if (other !== driver && time >= recordTime) nextTime = Math.min(nextTime,time);
  }
  const matchesTime = time => {
    const ms = Math.round(time * 1000);
    return ms === recordTime || (ms > recordTime && Number.isFinite(nextTime) && ms < nextTime);
  };
  const matchesDriver = entry => normaliseDriverName(entry.driver) === driver && recordMeetsMinimum(entry,minimum);
  const available = [];
  for (const local of localTelemetry.get(contest) ?? []) {
    if (matchesDriver(local.session) && matchesTime(local.bestLap.time)) {
      available.push({time:local.bestLap.time,open:() => openSession(local.session,local.bestLap)});
    }
  }
  for (const entry of settings.comparisonLaps ?? []) {
    if (entry.path && matchesDriver(entry) && recordContestKey(recordDimensions(entry)) === contest &&
        entry.lap?.kind === 'complete' && entry.lap.validity === 'official' && matchesTime(entry.lap.time)) {
      available.push({time:entry.lap.time,open:() => openImportedLap(entry)});
    }
  }
  if (lmu.importCommunityLap) {
    const normalize = value => String(value ?? '').trim().toLowerCase();
    const [track,layout] = row.dimensions.map(normalize);
    const cars = [row.session.car,row.session.model].map(normalize).filter(Boolean);
    for (const entry of sharedRecordCatalog) {
      const sameClass = entry.carClass
        ? (entry.carClass !== 'LMP2' || ['WEC','ELMS'].includes(entry.lmp2Variant)) &&
          normalize(recordClassLabel(entry)) === normalize(row.dimensions[2])
        : row.session.carClass !== 'LMP2' && cars.includes(normalize(entry.car));
      if (!matchesDriver(entry) || !matchesTime(entry.time) || normalize(entry.track) !== track ||
          normalize(entry.layout || entry.track) !== layout || !sameClass) continue;
      const path = communityLapSource(entry.id);
      if ((settings.comparisonLaps ?? []).some(item => item.path === path)) continue;
      if (Math.round(entry.time * 1000) !== recordTime) {
        available.push({time:entry.time,communityLap:entry});
        continue;
      }
      available.push({time:entry.time,id:entry.id,open:async () => {
        const connection = friendConnectionGeneration;
        const imports = await lmu.importCommunityLap(entry.id);
        if (connection !== friendConnectionGeneration) return;
        settings.comparisonLaps = imports;
        const imported = imports.find(item => item.path === path);
        if (!imported || !matchesDriver(imported) || recordContestKey(recordDimensions(imported)) !== contest ||
            imported.lap?.validity !== 'official' || Math.round(imported.lap.time * 1000) !== Math.round(entry.time * 1000)) {
          throw new Error('This lap does not match the shared Track Records entry.');
        }
        await openImportedLap(imported);
      }});
    }
  }
  return available.sort((a,b) => a.time - b.time)[0];
}

const recordTimingLabels = ['Lap','Sector 1','Sector 2','Sector 3'];

function recordTimingCell(milliseconds, benchmark, index) {
  const cell = node('td',undefined,'numeric-cell record-timing');
  const reading = node('span',undefined,'record-reading');
  cell.append(reading);
  if (milliseconds === undefined) {
    reading.append(node('span','—','record-time'));
    return cell;
  }
  const seconds = milliseconds / 1000;
  const time = node('span',index === 0 ? lapTime(seconds) : number(seconds,3),'record-time');
  reading.append(time);
  const label = recordTimingLabels[index];
  if (milliseconds === benchmark) {
    time.classList.add('record-fastest');
    time.dataset.tooltip = 'Fastest ' + label;
    if (index === 0) time.prepend(uiIcon('watch'));
  }
  if (milliseconds > benchmark) {
    const delta = node('span',timeGapLabel((milliseconds - benchmark) / 1000,index === 0),'record-time-gap corner-loss');
    delta.dataset.tooltip = 'Gap to Fastest ' + label;
    reading.append(delta);
  }
  return cell;
}

function renderRecords(lastSession) {
  recordsRefreshPending = false;
  const restoreNotifiedFocus = document.activeElement?.classList.contains('record-notification-target');
  const lastDimensions = lastSession && recordDimensions(lastSession);
  const evo = isEvoWorkspace();
  const game = evo ? 'evo' : 'lmu';
  const primaryDriver = evo ? settings.evoDriver : settings.primaryDriver;
  const snapshot = activeTrophySnapshot();
  const candidates = evo ? evoLocalRecords.map(record => evoRecordCandidate(record)) : localRecordCandidates();
  let evoTelemetryIndex;
  function matchedEvoTelemetry(session,bestLap) {
    evoTelemetryIndex ??= indexEvoRecordTelemetry();
    const key = evoTelemetryRecordKey(session.trackName,session.trackLayout,session.model || session.car,session.driver,bestLap.time);
    const matching = evoTelemetryIndex.exact.get(key) ?? evoTelemetryIndex.linked.get(key);
    if (!matching || (compatibleReferencesOnly && !matchesReferenceSession(evoViewerSession(matching.recording)))) return;
    return matching;
  }
  if (snapshot?.ownKey === normaliseDriverName(primaryDriver) && snapshot) {
    for (const record of snapshot.ownSharedRecords) {
      const session = {...record,trackName:record.track,trackLayout:record.layout,trackLayoutVersion:record.layoutVersion};
      const bestLap = {time:record.time,sectors:record.sectors,validity:record.validity};
      candidates.push({session,bestLap,dimensions:recordDimensions(session),ownShared:true});
    }
  }
  const localBest = new Map();
  const recordedDrivers = new Set((evo ? candidates.map(row => row.session) : sessions).map(session => normaliseDriverName(session.driver)));
  const activeFriends = evo ? (snapshot ? evoSharedRecords : []) : friendRecords;
  if (!$('hide-friend-records').checked) {
    const primary = normaliseDriverName(primaryDriver);
    const verified = new Set(activeFriends.filter(record => record.requestable).map(friendDriverContestKey));
    for (const friend of activeFriends) {
      if ((primary && normaliseDriverName(friend.driver) === primary) ||
          (!friend.requestable && !friend.resultOnly && verified.has(friendDriverContestKey(friend)))) continue;
      const session = {...friend,trackName:friend.track,trackLayout:friend.layout,trackLayoutVersion:friend.layoutVersion};
      const bestLap = {time:friend.time,sectors:friend.sectors,validity:friend.validity};
      candidates.push({session,bestLap,dimensions:recordDimensions(session),friend});
    }
  }
  const filters = recordFields.map(([key, label], index) => {
    const select = $('record-' + key);
    const current = lastDimensions ? (key === 'car' ? '' : lastDimensions[index]) : select.value;
    const selectedTrack = $('record-track').value;
    const available = key === 'layout' && selectedTrack
      ? candidates.filter(row => row.dimensions[0] === selectedTrack) : candidates;
    const values = new Set(available.map(row => row.dimensions[index]));
    if (lastDimensions && current) values.add(current);
    setRecordOptions(select, label, [...values].sort((a, b) => a.localeCompare(b)), current);
    return select.value;
  });

  const driverSelect = $('record-driver');
  const drivers = new Map();
  for (const {session} of candidates) {
    const key = normaliseDriverName(session.driver);
    if (key && !drivers.has(key)) drivers.set(key,session.driver.trim());
  }
  const currentDriver = lastSession ? '' : driverSelect.value;
  driverSelect.replaceChildren(new Option('All Drivers',''));
  for (const [key,label] of [...drivers].sort((a,b) => a[1].localeCompare(b[1]))) {
    option(driverSelect,label,key);
  }
  if (drivers.has(currentDriver)) driverSelect.value = currentDriver;

  const versionSelect = $('record-version');
  const locked = settings.shareTrackRecords === true && settings.communityConfigured;
  const serverMinimum = evo ? '' : communityMinimumGameVersion;
  const cutoff = evo && snapshot?.minimumRecordedDate;
  const datePolicy = $('evo-record-date-policy');
  datePolicy.hidden = !cutoff;
  datePolicy.textContent = cutoff ? 'From ' + dateLabel(cutoff, recordCutoffDate).replace(/\bSept\b/, 'Sep') : '';
  versionSelect.disabled = locked;
  const versionLock = $('record-version-lock');
  versionLock.hidden = !locked;
  if (locked) {
    versionSelect.replaceChildren(new Option(serverMinimum ||
      (serverMinimum === null ? 'Waiting for Server' : 'No Minimum Set'), serverMinimum ?? ''));
  } else {
    const currentVersion = lastSession ? recordedGameVersion(lastSession.gameVersion) : unlockedRecordVersions[game];
    const versions = new Set([...(evo ? [] : resultGameVersions), ...candidates.map(({session}) => session.gameVersion)]
      .map(recordedGameVersion).filter(Boolean));
    setRecordOptions(versionSelect, 'All Versions', [...versions].sort((a, b) => compareVersions(b, a)), currentVersion);
    unlockedRecordVersions[game] = versionSelect.value;
  }

  const minimum = evo ? '' : versionSelect.value;
  updateListFilterState(recordsFilters,$('record-clear'),$('hide-friend-records').checked || compatibleReferencesOnly);
  if (locked && serverMinimum === null) candidates.length = 0;
  renderRecordMedals();
  $('record-last-session').disabled = !(evo ? evoLocalRecords.length : sessions.length);
  const fastest = new Map();
  const standings = new Map();
  const localTelemetry = new Map();
  const unfilteredRecords = new Set();
  const showEachCar = $('record-each-car').checked;
  for (const row of candidates) {
    const contest = recordContestKey(row.dimensions);
    const driverKey = normaliseDriverName(row.session.driver);
    if (recordMeetsMinimum(row.session,minimum)) {
      if (!standings.has(contest)) standings.set(contest,new Map());
      const drivers = standings.get(contest);
      const ms = Math.round(row.bestLap.time * 1000);
      drivers.set(driverKey,Math.min(drivers.get(driverKey) ?? Infinity,ms));
      if (!row.friend && row.session.path) {
        if (!localTelemetry.has(contest)) localTelemetry.set(contest,[]);
        localTelemetry.get(contest).push(row);
      }
    }
    if (!row.friend && !row.ownShared && (!row.session.resultOnly || primaryDriver || recordedDrivers.has(driverKey)) &&
        recordMeetsMinimum(row.session,minimum) &&
        (!locked || serverMinimum !== null) &&
        (!localBest.has(contest) || row.bestLap.time < localBest.get(contest).bestLap.time)) {
      localBest.set(contest,row);
    }
    const distinguishDriver = row.friend || !primaryDriver;
    const key = showEachCar
      ? JSON.stringify([contest,driverKey,row.dimensions[3].trim().toLowerCase()])
      : JSON.stringify([contest,distinguishDriver ? driverKey : null]);
    if (!locked || recordMeetsMinimum(row.session, minimum)) unfilteredRecords.add(key);
    if ((driverSelect.value && driverSelect.value !== normaliseDriverName(row.session.driver)) ||
        filters.some((value, index) => value && value !== row.dimensions[index]) ||
        !recordMeetsMinimum(row.session, minimum)) continue;
    if (compatibleReferencesOnly && evo && !matchedEvoTelemetry(row.session,row.bestLap)) continue;
    if (compatibleReferencesOnly && !evo) {
      const candidate = row.friend ? importedFriendRecordLap(row.friend,latestTrackRecordRequest(row.friend)) : row.session;
      if (!candidate?.path || (candidate.path !== selected?.path && !matchesReferenceSession(candidate))) continue;
    }
    const previous = fastest.get(key);
    const hasTelemetry = row.session.path || row.friend?.requestable;
    if (!previous || row.bestLap.time < previous.bestLap.time ||
        (row.bestLap.time === previous.bestLap.time && hasTelemetry && !previous.session.path && !previous.friend?.requestable)) {
      fastest.set(key, {...row, focusKey:key, version:recordedGameVersion(row.session.gameVersion)});
    }
  }

  const records = [...fastest.values()].sort((a, b) => {
    for (let index = 0; index < 2; index++) {
      const order = a.dimensions[index].localeCompare(b.dimensions[index], undefined, {sensitivity:'accent'});
      if (order) return order;
    }
    return a.bestLap.time - b.bestLap.time || a.session.driver.localeCompare(b.session.driver);
  });
  const fastestTimes = new Map();
  for (const record of records) {
    const {dimensions,bestLap} = record;
    const key = recordContestKey(dimensions);
    const times = [bestLap.time,bestLap.sectors?.[0],bestLap.sectors?.[1],bestLap.sectors?.[2]]
      .map(value => Number.isFinite(value) && value > 0 ? Math.round(value * 1000) : undefined);
    const benchmarks = fastestTimes.get(key) ?? Array(recordTimingLabels.length).fill(Infinity);
    times.forEach((value,index) => {
      if (value === undefined) return;
      benchmarks[index] = Math.min(benchmarks[index],value);
    });
    fastestTimes.set(key,benchmarks);
    record.times = times;
    record.benchmarks = benchmarks;
  }
  const rows = [];
  let notifiedRow;
  let previousTrack;
  const trophyContests = snapshot?.activityContests;
  for (const record of records) {
    const {session,bestLap,dimensions,version,friend,times,benchmarks} = record;
    const [track, layout, , car] = dimensions;
    const trackKey = JSON.stringify([track, layout]);
    if (previousTrack !== trackKey) {
      const group = node('tr', undefined, 'records-track-group');
      const title = trackLabel('th',layout !== track ? track + ' · ' + layout : track,track);
      title.colSpan = evo ? 10 : 11;
      group.append(title);
      rows.push(group);
      previousTrack = trackKey;
    }

    const row = node('tr', undefined, 'record-result');
    row.dataset.focusKey = record.focusKey;
    const [time,...sectors] = times.map((value,index) =>
      recordTimingCell(value,benchmarks[index],index));
    const referenceCell = node('td', undefined, 'session-comparison');
    const telemetryCell = node('td', undefined, 'record-telemetry');
    let missingTelemetry = !friend && !session.path;
    if (evo) {
      const matching = matchedEvoTelemetry(session,bestLap);
      if (matching) {
        telemetryCell.textContent = matching.recordedTime ? 'MoTeC · ' + lapTime(matching.recordedTime) : 'Ready to Open';
        bindOpenableRow(row,() => openEvoRecording(matching.recording,undefined,matching.lapId));
        referenceCell.append(evoReferenceButton(matching.recording,matching.lapId));
      } else telemetryCell.textContent = 'No Telemetry';
    } else if (friend) {
      if (notifiedRecord && (friend.id === notifiedRecord.id ||
          notifiedRecord.key.startsWith('beaten-' + friend.id + '-') ||
          (notifiedRecord.driver && friendDriverContestKey(friend) === friendDriverContestKey(notifiedRecord)))) {
        notifiedRow = row;
        row.classList.add('record-notification-target');
      }
      const request = latestTrackRecordRequest(friend);
      const imported = importedFriendRecordLap(friend,request);
      const ownRecord = localBest.get(recordContestKey(dimensions));
      const canCompare = ownRecord?.session.path && compatibleReferenceSessions(ownRecord.session,imported);
      const canRequest = friend.requestable && privateRequestsAvailable && primaryDriver && lmu.trackRecordRequest;
      const canDownload = request?.status === 'uploaded';
      missingTelemetry = !imported && !friend.requestable && !canDownload;
      const transferring = pendingRecordRequests.has(friend.id) || pendingRecordTransfers.has(request?.id);
      const downloadFailed = canDownload && Object.hasOwn(recordNotifications,'request-' + request.id + '-download-failed');
      const requestError = recordRequestErrors.get(friend.id);
      const requestStatus = request?.status === 'denied' && request.reason === 'telemetry-unavailable'
        ? (friend.requestable ? undefined : 'Telemetry Unavailable')
        : {pending:'Request Sent',accepted:'Request Accepted',denied:'Request Denied',revoked:'Access Revoked',expired:'Request Expired'}[request?.status];
      const downloadStatus = downloadFailed ? 'Download Failed' : requestedLapFailures.has(request?.id) ?
        'Download Failed · Retrying Automatically' : 'Ready to Download';
      const status = imported ? 'Ready to Open' : transferring ? (canDownload ? 'Downloading Lap…' : 'Sending Request…') :
        requestStatus ?? (canDownload ? downloadStatus : friend.requestable ? 'Request Required' :
          friend.resultOnly ? 'No Telemetry' : 'Unavailable');
      telemetryCell.append(node('span',status,'telemetry-status'));
      if (requestError) {
        const problem = node('p',requestError,'system-warning');
        problem.setAttribute('role','status');
        telemetryCell.append(problem);
      }
      if (imported) {
        bindOpenableRow(row,() => openImportedLap(imported));
        addLoadedLapLabel(time,imported.path,imported.lap.id);
        const action = node('button',useAsReferenceLabel,'reference-add');
        action.type = 'button';
        addButtonIcon(action,'bookmark');
        const unavailable = referenceUnavailableReason(imported,imported.lap.kind === 'complete',
          selected?.path === imported.path);
        action.setAttribute('aria-pressed',String(referenceSessionPath === imported.path));
        action.onclick = event => {
          event.stopPropagation();
          selectReferenceSession(imported.path);
        };
        if (!canCompare) referenceCell.append(referenceControl(action,unavailable));
        addLoadedReferenceLabel(referenceCell,imported.path);
      } else if ((canDownload || (canRequest && (!requestStatus || request.status === 'expired'))) && !transferring) {
        const action = node('button',canDownload ? (downloadFailed ? 'Retry Download' : 'Download Lap') : 'Request Telemetry','record-request');
        action.type = 'button';
        addButtonIcon(action,canDownload ? 'download' : 'request');
        action.setAttribute('aria-label',action.textContent + ' · ' + friend.driver);
        action.onclick = async () => {
          if (pendingRecordRequests.has(friend.id) || pendingRecordTransfers.has(request?.id)) return;
          if (canDownload) return downloadRequestedLap(request,true);
          const connection = friendConnectionGeneration;
          recordRequestErrors.delete(friend.id);
          pendingRecordRequests.add(friend.id);
          refreshRecordsFromScan();
          try {
            const requests = await lmu.trackRecordRequest('request',friend.id,friend.lapKey);
            if (connection === friendConnectionGeneration) await updateRecordRequests(requests);
          } catch (error) {
            if (connection === friendConnectionGeneration) recordRequestErrors.set(friend.id,requestErrorText(error));
          } finally {
            pendingRecordRequests.delete(friend.id);
            refreshRecordsFromScan();
          }
        };
        referenceCell.append(action);
      } else if (friend.requestable && !primaryDriver) {
        referenceCell.textContent = 'Confirm Your Driver Name';
      }
      if (canCompare) {
        const compare = node('button','Compare Best Laps','reference-add');
        compare.type = 'button';
        compare.dataset.focusAction = 'compare';
        addButtonIcon(compare,'wave');
        compare.dataset.tooltipDefault = '';
        compare.dataset.tooltip = 'Compare your best lap with ' + friend.driver + ' at ' + track;
        compare.onclick = event => {
          event.stopPropagation();
          void openSession(ownRecord.session,ownRecord.bestLap,undefined,{path:imported.path,lapId:imported.lap.id});
        };
        referenceCell.prepend(compare);
      } else if (imported && ownRecord?.session.resultOnly) {
        referenceCell.prepend(node('small','Your Best Lap Has No Telemetry'));
      }
    } else {
      if (session.path) {
        bindOpenableRow(row,() => openSession(session,bestLap));
        addLoadedLapLabel(time,session.path,bestLap.id);
        const shared = settings.communityConfigured && sharedRecordLaps.has(sharedRecordLapKey(session,bestLap));
        const uploadState = settings.communityConfigured && recordUploadStates.get(recordUploadKey(session.path,bestLap.id));
        if (shared) telemetryCell.append(node('span','Shared on Server','telemetry-status'));
        else if (uploadState?.state === 'uploading') {
          const status = node('span','Uploading…','telemetry-status');
          status.setAttribute('role','status');
          telemetryCell.append(status);
        } else {
          telemetryCell.append(node('span','Ready to Open','telemetry-status'));
          if (settings.communityConfigured && lmu.exportBestLap) {
            const failed = uploadState?.state === 'failed';
            const upload = node('button',failed ? 'Retry Upload' : 'Export to Server','button-secondary');
            upload.type = 'button';
            if (failed && uploadState.error) {
              upload.dataset.tooltip = requestErrorText({message:uploadState.error});
              upload.dataset.tooltipDefault = '';
            }
            upload.onclick = event => {
              event.stopPropagation();
              openBestLapExport(session,bestLap);
            };
            telemetryCell.append(upload);
          }
        }
      } else telemetryCell.textContent = 'No Telemetry';
      const addReference = node('button', useAsReferenceLabel, 'reference-add');
      addButtonIcon(addReference, 'bookmark');
      const unavailable = referenceUnavailableReason(session,Boolean(session.path),
        selected?.path === session.path && lap?.id === bestLap.id);
      addReference.type = 'button';
      addReference.setAttribute('aria-label', addReference.textContent + ': ' + car + ' at ' + track + ' · ' + lapTime(bestLap.time));
      addReference.setAttribute('aria-pressed', String(referenceSessionPath === session.path && referenceSessionLapId === bestLap.id));
      addReference.onclick = event => {
        event.stopPropagation();
        selectReferenceSession(session.path, bestLap.id);
      };
      referenceCell.append(referenceControl(addReference,unavailable));
      addLoadedReferenceLabel(referenceCell, session.path, bestLap.id);
    }
    if (missingTelemetry && !evo) {
      const fallback = recordTelemetryAlternative(record,standings,localTelemetry,minimum);
      if (fallback) {
        const alternate = Math.round(fallback.time * 1000) !== Math.round(bestLap.time * 1000);
        if (!alternate) telemetryCell.replaceChildren(node('span',fallback.id ? 'Ready to Download' : 'Ready to Open','telemetry-status'));
        const label = fallback.communityLap ? 'Alternate Lap Available on Server' :
          alternate ? 'Open Alternate Lap' : 'Open Record Telemetry';
        const busy = fallback.id && recordLapDownloads.has(fallback.id);
        const action = node('button',busy ? 'Downloading Lap…' : label + ' · ' + lapTime(fallback.time),'button-secondary');
        action.type = 'button';
        action.disabled = Boolean(busy);
        action.onclick = async () => {
          if (fallback.communityLap) {
            browseCommunityLaps(fallback.communityLap);
            return;
          }
          if (action.disabled || (fallback.id && recordLapDownloads.has(fallback.id))) return;
          action.disabled = true;
          if (fallback.id) {
            recordLapDownloads.add(fallback.id);
            action.textContent = 'Downloading Lap…';
          }
          try { await fallback.open(); }
          catch (error) { notifySystem(error.message,{error:true}); }
          finally {
            recordLapDownloads.delete(fallback.id);
            refreshRecordsFromScan();
          }
        };
        telemetryCell.append(action);
      }
    }
    if (bestLap.validity === 'unconfirmed') time.append(node('small', 'Validity Unconfirmed'));
    const driverCell = node('td');
    driverCell.append(node('strong',session.driver || 'Unknown Driver'));
    driverCell.dataset.trophyContest = recordContestKey(dimensions);
    driverCell.dataset.trophyDriver = normaliseDriverName(session.driver);
    driverCell.dataset.trophyCar = normaliseDriverName(car);
    driverCell.dataset.trophyTime = String(Math.round(bestLap.time * 1000));
    updateRecordTrophy(driverCell,trophyContests);
    row.append(recordClassCell(session), driverCell, carLabel('td',car,session.car), time,...sectors,
      node('td', dateLabel(session.recorded, australianDate), 'record-date'),
      ...(evo ? [] : [node('td',version || 'Unknown')]), telemetryCell, referenceCell);
    rows.push(row);
  }
  const recordRows = $('record-rows');
  const restoreFocus = restoreTableFocusAfterUpdate(recordRows,$('records-tab'));
  recordRows.replaceChildren(...rows);
  $('records-table').hidden = !rows.length;
  restoreFocus();
  if (notifiedRow) {
    if (!notifiedRow.hasAttribute('tabindex')) notifiedRow.tabIndex = -1;
    if (notifiedRecord.scrollPending || restoreNotifiedFocus) notifiedRow.focus({preventScroll:true});
    if (notifiedRecord.scrollPending) {
      notifiedRow.scrollIntoView({block:'center',inline:'nearest'});
      notifiedRecord.scrollPending = false;
    }
  }
  setListCount('records-list-count',records.length,unfilteredRecords.size,'Record');
  $('records-load-guide').hidden = !rows.some(row => row.classList.contains('session-row'));
  positionListActions('records',!records.length);
  $('records-status').textContent = evo && !records.length && evoRecordsError ? evoRecordsError : locked && serverMinimum === null ? 'Waiting for the Community Server minimum game version.'
    : notifiedRecord && !notifiedRow ? 'That record is currently unavailable.'
    : records.length ? ''
    : compatibleReferencesOnly ? noCompatibleReferences : 'No matching records.';
}

recordsFilters.addEventListener('change', () => { notifiedRecord = undefined; }, true);
$('record-each-car').onchange = ({target}) => {
  gameRecordFilters[isEvoWorkspace() ? 'evo' : 'lmu'].eachCar = target.checked;
  renderRecords();
};
$('record-driver').onchange = () => renderRecords();
for (const [key] of recordFields) {
  $('record-' + key).onchange = () => {
    if (key === 'track') $('record-layout').value = '';
    renderRecords();
  };
}
$('record-version').onchange = event => {
  unlockedRecordVersions[isEvoWorkspace() ? 'evo' : 'lmu'] = event.target.value;
  renderRecords();
};
$('record-last-session').onclick = () => {
  const lastSession = isEvoWorkspace() ? evoLocalRecords.length && evoRecordCandidate(evoLocalRecords[0]).session : sessions[0];
  if (!lastSession) return;
  notifiedRecord = undefined;
  renderRecords(lastSession);
};
$('record-clear').onclick = () => {
  notifiedRecord = undefined;
  setCompatibleReferencesOnly(false);
  $('hide-friend-records').checked = false;
  $('record-each-car').checked = false;
  gameRecordFilters[isEvoWorkspace() ? 'evo' : 'lmu'].eachCar = false;
  for (const [key] of recordFields) $('record-' + key).value = '';
  $('record-driver').value = '';
  unlockedRecordVersions[isEvoWorkspace() ? 'evo' : 'lmu'] = '';
  renderRecords();
};

const recentSessionBatchSize = 50;
const recentSessionTable = $('session-wrap');
const recentSessionRows = $('sessions');
let recentSessionMatches = [];

function appendRecentSessionRows(count = recentSessionBatchSize) {
  const start = recentSessionRows.rows.length;
  recentSessionRows.append(...recentSessionMatches.slice(start, start + count).map(recentSessionRow));
  setListCount('recent-list-count', recentSessionRows.rows.length, recentSessionMatches.length, 'Session');
}
recentSessionTable.addEventListener('scroll', () => {
  if (recentSessionRows.rows.length < recentSessionMatches.length &&
      recentSessionTable.scrollHeight - recentSessionTable.scrollTop - recentSessionTable.clientHeight < 200) {
    appendRecentSessionRows();
  }
}, {passive:true});

const favouriteSessionsFilter = $('show-favourite-sessions');
const showFavouriteSessions = () => favouriteSessionsFilter.getAttribute('aria-pressed') === 'true';
function favouriteSessionKey(session) {
  return JSON.stringify([session.filename || session.path,session.recorded,session.session,session.driver]);
}

function renderLibrary({resetRecentSessions = false} = {}) {
  if (fastestSharedLookup) refreshFastestSharedLap();
  refreshRecordsFromScan();
  renderResultsDistance();
  renderComparisonLaps();
  const favouritesOnly = showFavouriteSessions();
  const compatibleOnly = !favouritesOnly && compatibleReferencesOnly;
  const recentEntries = [...sessions];
  if (!compatibleOnly) {
    recentEntries.push(...resultEvents.filter(event => !event.telemetryPath));
    recentEntries.sort((a,b) => (recordingDate(b.recorded) - recordingDate(a.recorded)) || 0);
  }
  const sessionType = $('recent-session-type').value;
  const ignoreZeroLapSessions = !favouritesOnly && settings.ignoreZeroLapSessions !== false;
  const compatibleFilter = $('recent-session-filters').querySelector('.compatible-reference-filter input');
  compatibleFilter.checked = compatibleOnly;
  compatibleFilter.disabled = favouritesOnly;
  const favouriteKeys = favouritesOnly ? new Set(settings.favouriteSessions ?? []) : null;
  const matches = filterLibraryEntries('recent-session-filters', recentEntries).filter(session =>
    (!ignoreZeroLapSessions || session.timed !== 0) &&
    (!favouriteKeys || favouriteKeys.has(favouriteSessionKey(session))) &&
    (!sessionType || session.session?.trim().toLowerCase().startsWith(sessionType)) &&
    (!compatibleOnly || session.path === selected.path || matchesReferenceSession(session)));
  updateListFilterState($('recent-session-filters'),$('reset-library-filters'),favouritesOnly);
  const previousScroll = resetRecentSessions ? 0 : recentSessionTable.scrollTop;
  const rowCount = resetRecentSessions ? recentSessionBatchSize :
    Math.max(recentSessionBatchSize, recentSessionRows.rows.length);
  recentSessionMatches = matches;
  const noMatches = $('recent-sessions-no-matches');
  noMatches.hidden = !recentEntries.length || !!matches.length;
  noMatches.textContent = favouriteKeys && !favouriteKeys.size ? 'No favourite sessions yet.' :
    compatibleOnly ? 'No compatible reference sessions match your filters. Uncheck Show Compatible Reference Sessions Only to include other sessions.'
      : 'No recent sessions match these filters.';
  positionListActions('recent',!noMatches.hidden);
  $('empty').hidden = recentEntries.length > 0;
  const telemetryPaths = [settings.telemetry,settings.secondaryTelemetry].filter(Boolean);
  $('empty-recording-guide').hidden = scanKey === undefined || !telemetryPaths.length || recentEntries.length > 0;
  recentSessionTable.hidden = !matches.length;
  $('recent-row-action-guide').textContent = settings.sessionRowAction === 'results'
    ? 'Click a session to open its results when available.'
    : settings.sessionRowAction === 'load' ? 'Click a session to load it and stay in My Recent Sessions.'
    : 'Click a session to open its telemetry when available.';
  $('recent-load-guide').hidden = !matches.length;
  $('empty-title').textContent = telemetryPaths.length ? 'Waiting for telemetry recordings' : 'Choose your telemetry folder';
  const emptyText = $('empty-text');
  emptyText.classList.toggle('explanatory-text', !telemetryPaths.length);
  emptyText.textContent = telemetryPaths.length ? telemetryPaths.join(' · ')
    : 'Choose the LMU installation or set the telemetry and results folders separately.';
  const restoreFocus = restoreTableFocusAfterUpdate(recentSessionRows,$('library-tab'));
  recentSessionRows.replaceChildren();
  appendRecentSessionRows(rowCount);
  recentSessionTable.scrollTop = previousScroll;
  restoreFocus();
  if (sessionDataDialog.open && !evoSessionData) {
    sessionDataSession = recentEntries.find(session => recentSessionKey(session) === sessionDataRowKey);
    renderSessionData();
  }
}
function resultForSession(session,events = resultEvents) {
  if (session.resultsOnly) return session;
  if (session.imported) return undefined;
  return events.find(item => item.telemetryPath === session.path) ??
    events.find(item => item.path === session.results && item.session === session.resultsStage &&
      isRaceDriver({...item,driver:item.resultsDriver ?? item.driver},session));
}
function updateViewerResultsShortcut() {
  const linked = selected?.evoId ? evoResultsForLoadedRecording() : selected && resultForSession(selected);
  $('viewer-open-results').hidden = !linked;
}

const sessionDataDialog = $('session-data-dialog');
let sessionDataSession, sessionDataRowKey, evoSessionData;
function recentSessionKey(session) {
  return JSON.stringify([session.path,session.resultsOnly ? session.session : null]);
}

function sessionDataChecks(session, event) {
  const found = (title,status,detail) => ({title,status,detail,available:true});
  const missing = (title,status,detail) => ({title,status,detail,available:false});
  const unreadable = (type,label) => unreadableSessionFiles[type]
    ? ` ${unreadableSessionFiles[type]} ${label} ${unreadableSessionFiles[type] === 1 ? 'file was' : 'files were'} unreadable during the last scan. A match could not be verified.` : '';
  const telemetry = session.resultsOnly
    ? missing('Telemetry',settings.telemetry || settings.secondaryTelemetry ? 'No match found' : 'Folder not set',
      (settings.telemetry || settings.secondaryTelemetry
        ? 'No matching DuckDB recording was found in the configured telemetry folders.'
        : 'Choose the LMU Telemetry folder in Settings → LMU Folders.') + unreadable('telemetry','telemetry'))
    : session.timed > 0
      ? found('Telemetry','Available',`${session.timed} timed ${session.timed === 1 ? 'lap' : 'laps'} in the DuckDB recording.`)
      : missing('Telemetry','No timed laps',session.laps.length
        ? 'The recording can be opened in Telemetry. It has no timed laps.' : 'The recording contains no laps to open in Telemetry.');
  const results = event
    ? found('Results','Available','The LMU result file provides session classification and driver lap times.')
    : missing('Results',settings.results ? 'No match found' : 'Folder not set', (settings.results
      ? 'No matching XML result was found in the configured Session Results folder.'
      : 'Choose the LMU Session Results folder in Settings → LMU Folders.') + unreadable('results','result'));
  const official = session.resultsOnly ? session.hasOfficialTimedLap :
    session.laps.some(item => item.kind === 'complete' && item.validity === 'official' && item.time > 0);
  const minimum = settings.shareTrackRecords === true && settings.communityConfigured && communityMinimumGameVersion;
  const gameVersion = recordedGameVersion(session.gameVersion || event?.gameVersion);
  let records;
  if (!official) {
    records = missing('Track Records','No official timed lap',session.timed > 0
      ? 'The session has timed laps, but the results did not confirm an official lap for this recording.'
      : 'This session has no official timed laps to contribute to Track Records.');
  } else if (minimum && !gameVersion) {
    records = missing('Track Records','Game version unknown',`The Community Server requires game version ${minimum} or newer.`);
  } else if (minimum && !recordMeetsMinimum({gameVersion},minimum)) {
    records = missing('Track Records','Below server minimum',`Recorded in ${gameVersion}. The Community Server requires ${minimum} or newer.`);
  } else {
    records = found('Track Records','Official timing available',session.resultsOnly
      ? 'An eligible lap can appear as a timing record. A telemetry trace requires a matching recording.'
      : 'The recording has an official timed lap. Track Records shows the best qualifying lap for each group.');
  }
  return [telemetry,results,records];
}

function sessionDataButton(trackTitle, recorded, checks, open) {
  const info = node('button',undefined,'button-secondary session-data-button');
  addButtonIcon(info,'info');
  info.type = 'button';
  info.setAttribute('aria-label','Session Data for ' + trackTitle + ' · ' + dateLabel(recorded));
  info.setAttribute('aria-haspopup','dialog');
  info.dataset.tooltipDefault = '';
  info.dataset.tooltip = info.dataset.tooltipHeading = 'Session Data';
  tooltipRows.set(info,checks);
  info.dataset.attention = String(checks.some(check => !check.available));
  info.onclick = () => {
    open();
    setStatus($('session-data-status'),'');
    renderSessionData();
    sessionDataDialog.showModal();
  };
  return info;
}

function renderSessionData() {
  const session = sessionDataSession;
  const event = !evoSessionData && session && resultForSession(session);
  const checks = evoSessionData?.checks ?? (session ? sessionDataChecks(session,event) : []);
  $('session-data-details').textContent = evoSessionData?.details ?? (session
    ? [...new Set([session.trackName || session.track,session.trackLayout || session.track])].filter(Boolean)
      .concat([session.session,session.driver,dateLabel(session.recorded)].filter(Boolean)).join(' · ')
    : 'This session is no longer in My Recent Sessions.');
  $('session-data-summary').replaceChildren(...checks.map(({title,status,detail,available}) => {
    const section = node('div',undefined,'session-data-check');
    const badge = node('strong',status,'session-data-badge');
    badge.dataset.available = String(available);
    const explanation = node('dd');
    explanation.append(badge,node('p',detail,'explanatory-text'));
    section.append(node('dt',title),explanation);
    return section;
  }));
  $('session-data-open-results').hidden = evoSessionData ? !evoSessionData.openResults : !event;
  $('session-data-open-telemetry').hidden = evoSessionData ? !evoSessionData.openTelemetry : !session || session.resultsOnly || !session.laps.length;
  $('session-data-open-folder').hidden = !lmu.openGameFolder || (evoSessionData
    ? !evoSessionData.openFolder : !session?.resultsOnly || !settings.telemetry);
  $('session-data-add-note').hidden = !session;
  const notes = session ? telemetryNotesFor(session).filter(note => note.scope === 'session') : [];
  $('session-data-notes').hidden = !notes.length;
  $('session-data-note-list').replaceChildren(...notes.map(note => {
    const item = node('li',undefined,'telemetry-note-editable');
    item.append(node('span',note.note),telemetryNoteActions(note,undefined,true));
    return item;
  }));
}

for (const [button,view] of [['session-data-open-results','event-results'],['session-data-open-telemetry','viewer']]) {
  $(button).onclick = () => {
    const session = sessionDataSession;
    if (!session) return;
    const open = view === 'viewer' ? evoSessionData?.openTelemetry : evoSessionData?.openResults;
    sessionDataDialog.close();
    if (evoSessionData) open?.();
    else void openRecentSession(session,view);
  };
}
$('session-data-open-folder').onclick = async () => {
  setStatus($('session-data-status'),'');
  try {
    await (evoSessionData ? lmu.openGameFolder('evo','motec') : lmu.openGameFolder('lmu','telemetry'));
  } catch (error) {
    setStatus($('session-data-status'),requestErrorText(error),{error:true,temporary:false});
  }
};
sessionDataDialog.addEventListener('close',() => {
  if (sessionDataDialog.open) return;
  if (evoSessionData) {
    evoSessionData = undefined;
    if (!isEvoWorkspace() || evoCurrentTab !== 'sessions') return;
    const replacement = [...$('evo-session-rows').rows].find(row => row.dataset.focusKey === sessionDataRowKey);
    (replacement?.querySelector('.session-data-button') ?? $('evo-sessions-title')).focus({preventScroll:true});
    return;
  }
  if (view !== 'library') return;
  const replacement = [...recentSessionRows.rows].find(row => row.dataset.focusKey === sessionDataRowKey);
  (replacement?.querySelector('.session-data-button') ?? $('library-tab')).focus({preventScroll:true});
});

function sessionDateCell(recorded) {
  const timestamp = node('td', undefined, 'session-date');
  const date = recordingDate(recorded);
  if (Number.isNaN(+date)) {
    timestamp.textContent = recorded || '—';
  } else {
    const dateAndTime = australianDateTime.format(date);
    const oneWeek = 7 * 24 * 60 * 60 * 1000;
    if (Date.now() - date > oneWeek) timestamp.textContent = dateAndTime;
    else timestamp.append(node('strong', weekdayPeriod(date)), node('small', dateAndTime));
  }
  return timestamp;
}

function sessionFavouriteButton(setting,key,isFiltered,refresh,filterButton) {
  const button = node('button',undefined,'button-secondary favourite-toggle session-favourite');
  addButtonIcon(button,'star');
  button.type = 'button';
  button.setAttribute('aria-label','Favourite Session');
  const update = active => {
    button.setAttribute('aria-pressed',String(active));
    button.dataset.tooltip = active ? 'Remove from Favourites' : 'Add to Favourites';
  };
  update((settings[setting] ?? []).includes(key));
  button.onclick = () => {
    const keys = new Set(settings[setting] ?? []);
    if (keys.has(key)) keys.delete(key);
    else keys.add(key);
    save({[setting]:[...keys]});
    if (isFiltered()) {
      refresh();
      filterButton.focus();
    } else update(keys.has(key));
  };
  return button;
}

function recentSessionRow(session) {
  const row = node('tr');
  row.dataset.focusKey = recentSessionKey(session);
  const timestamp = sessionDateCell(session.recorded);
  const track = node('td',undefined,'recent-session-track');
  const venue = session.trackName || session.track || session.filename;
  const layout = session.trackLayout || session.track;
  const trackTitle = trackLayoutTitle(venue,layout);
  const trackName = trackLabel('strong',trackTitle,venue);
  const addReference = node('button', useAsReferenceLabel, 'reference-add');
  addButtonIcon(addReference, 'bookmark');
  const hasReferenceTelemetry = !session.resultsOnly && session.laps.some(item =>
    item.kind === 'complete' && (selected?.path !== session.path || item.id !== lap?.id));
  const unavailable = referenceUnavailableReason(session,hasReferenceTelemetry);
  addReference.type = 'button';
  addReference.setAttribute('aria-label', addReference.textContent + ': ' + trackTitle + ' · ' + dateLabel(session.recorded));
  addReference.setAttribute('aria-pressed', String(referenceSessionPath === session.path));
  addReference.onclick = event => {
    event.stopPropagation();
    selectReferenceSession(session.path);
  };
  const event = resultForSession(session);
  const openResults = () => openRecentSession(session,'event-results');
  const openTelemetry = () => openRecentSession(session,'viewer');
  const loadHere = () => openRecentSession(session,'library');
  const rowAction = settings.sessionRowAction ?? 'load';
  const telemetryLoadsHere = rowAction === 'telemetry';
  const hasTelemetry = !session.resultsOnly && session.laps.length > 0;
  if (rowAction === 'load' && (hasTelemetry || event)) {
    bindOpenableRow(row,loadHere,'Load Session');
  } else if (event && (!hasTelemetry || rowAction === 'results')) {
    bindOpenableRow(row,openResults,'Show Detailed Results');
  } else if (hasTelemetry) bindOpenableRow(row,openTelemetry);
  const details = node('small');
  const carModel = session.model || session.car;
  const parts = [recordClassBadge(session) ?? recordClassLabel(session),
    carModel && carLabel('span',carModel,session.model,session.car)].filter(Boolean);
  for (const [index, part] of parts.entries()) {
    if (index) details.append(' · ');
    details.append(part);
  }
  if (session.resultsOnly) details.append(' · ',node('span','Results Only','results-only-label'));
  track.append(trackName,details);
  addLoadedLapLabel(track,session.path,undefined,session.resultsOnly ? session.session : undefined);
  const comparison = node('td', undefined, 'session-comparison');
  comparison.append(referenceControl(addReference,unavailable));
  addLoadedReferenceLabel(comparison, session.path);
  const player = session.raceGaps?.find(entry => isRaceDriver(entry,session));
  const finish = player?.result?.classPosition ?? session.classFinish ?? event?.classFinish ?? Number(event?.qualifyingPosition ?? session.qualifyingPosition);
  const result = node('td',undefined,'numeric-cell');
  if (Number.isInteger(finish) && finish > 0) result.append(node('strong',racePositionLabel(finish)));
  else result.textContent = '—';
  const distance = Number.isFinite(session.distanceKm) ? measurement(session.distanceKm,'km',0) : '—';
  const actionCell = node('td',undefined,'session-actions');
  const actions = node('div',undefined,'session-action-buttons');
  actionCell.append(actions);
  if (!session.resultsOnly) {
    const telemetry = node('button',undefined,'button-secondary session-open-telemetry');
    addButtonIcon(telemetry,'wave');
    telemetry.type = 'button';
    telemetry.disabled = !hasTelemetry;
    telemetry.dataset.tooltip = !hasTelemetry ? 'No Telemetry Laps Available' : telemetryLoadsHere ? 'Load Session' : 'Open Telemetry';
    telemetry.setAttribute('aria-label',telemetry.dataset.tooltip);
    telemetry.onclick = telemetryLoadsHere ? loadHere : openTelemetry;
    actions.append(telemetry);
  }
  if (event) {
    const results = node('button',undefined,'button-secondary session-open-results');
    addButtonIcon(results,'summary');
    results.type = 'button';
    results.dataset.tooltip = 'Show Detailed Results';
    results.setAttribute('aria-label',results.dataset.tooltip);
    results.onclick = openResults;
    actions.append(results);
  }
  if (lmu.trashTelemetryRecording && session.recordingStamp) {
    actions.append(deleteSessionTelemetryButton(session,trackTitle));
  }
  actions.append(sessionFavouriteButton('favouriteSessions',favouriteSessionKey(session),
    showFavouriteSessions,renderLibrary,favouriteSessionsFilter));
  actions.append(sessionDataButton(trackTitle,session.recorded,sessionDataChecks(session,event),() => {
    evoSessionData = undefined;
    sessionDataSession = session;
    sessionDataRowKey = row.dataset.focusKey;
  }));
  row.append(
    timestamp,
    track,
    recentSessionTypeCell(session.session),
    result,
    node('td', lapTime(session.best), 'session-metric session-best numeric-cell'),
    node('td', session.timed, 'session-metric numeric-cell'),
    node('td', distance, 'session-metric numeric-cell'),
    comparison,
    actionCell
  );
  return row;
}
const recentSessionTypes = [
  ['practice', 'wheel'],
  ['qual', 'watch'],
  ['race', 'checkeredFlag']
];
function recentSessionTypeCell(value) {
  const label = value?.trim() || '—';
  const cell = node('td');
  const type = recentSessionTypes.find(([prefix]) => label.toLowerCase().startsWith(prefix));
  if (!type) {
    cell.textContent = label;
    return cell;
  }
  const [prefix, icon] = type;
  const badge = node('span', label, 'recent-session-type');
  badge.dataset.type = prefix;
  badge.prepend(uiIcon(icon));
  cell.append(badge);
  return cell;
}
let libraryLoading = false;
let lmuSessionScanStarted = false;
function beginSessionListLoading(panel, indicator, table, initial) {
  if (!initial || $(table).querySelector('tbody').rows.length) return () => {};
  $(panel).toggleAttribute('data-sessions-loading',true);
  $(indicator).hidden = false;
  $(table).setAttribute('aria-busy','true');
  return () => {
    $(panel).removeAttribute('data-sessions-loading');
    $(indicator).hidden = true;
    $(table).removeAttribute('aria-busy');
  };
}
let scannedTelemetryFolder;
function telemetryFolderKey() {
  const folders = [settings.telemetry, settings.secondaryTelemetry].filter(Boolean);
  return folders.length ? JSON.stringify(folders) : '';
}
const seenTelemetry = new Set();
const pendingTelemetry = new Map();
const telemetryAutoLoadRetryDelay = 30_000;

function cancelPendingTelemetryRetries() {
  for (const [path,attempt] of pendingTelemetry) {
    if (attempt) pendingTelemetry.delete(path);
  }
}

function syncNewTelemetryOptions() {
  const select = $('new-telemetry-action');
  const windowOption = select.querySelector('[value="window"]');
  const supported = settings.simTelemetryBetaAvailable === true;
  const watching = settings.backgroundActivityMode === 'driving-aware';
  const bringUpWindow = supported && settings.simTelemetryOpenWindow === true;
  const action = settings.autoLoadTelemetry === false ? 'off' : bringUpWindow ? 'window' : 'viewer';
  windowOption.hidden = !supported;
  windowOption.disabled = !watching;
  select.value = action;
  $('new-telemetry-game-detection').hidden = !supported || watching;
  $('sim-telemetry-focus-option').hidden = action !== 'window';
  $('sim-telemetry-focus-window').disabled = !watching || action !== 'window';
  $('new-telemetry-description').textContent = action === 'window' && watching
    ? 'Restores a minimised window or opens it from the system tray. Taking focus is optional.'
    : 'Applies to new sessions with recorded laps.';
}

function openLiveMonitoringSettings() {
  $('settings-tab-live').click();
  $('live-monitoring-enabled').focus();
}
$('new-telemetry-performance').onclick = openLiveMonitoringSettings;

$('new-telemetry-action').onchange = ({target}) => {
  const enabled = target.value !== 'off';
  if (enabled !== (settings.autoLoadTelemetry !== false)) {
    pendingTelemetry.clear();
    pendingEvoTelemetry.clear();
  }
  save({autoLoadTelemetry:enabled,simTelemetryOpenWindow:target.value === 'window'});
  syncNewTelemetryOptions();
};

async function autoLoadNewTelemetry(recordings, folder) {
  if (!gameEnabled('lmu')) return false;
  const baseline = scannedTelemetryFolder !== folder;
  if (baseline) {
    scannedTelemetryFolder = folder;
    seenTelemetry.clear();
    pendingTelemetry.clear();
  }
  for (const recording of recordings) {
    if (folder && !baseline && settings.autoLoadTelemetry !== false && !seenTelemetry.has(recording.path)) {
      pendingTelemetry.set(recording.path,null);
    }
    seenTelemetry.add(recording.path);
  }
  if (windowFocus === 'background' || simTelemetryManagedGames.includes('lmu') ||
      settings.autoLoadTelemetry === false || !folder) return false;

  // The scanner returns newest recordings first. Open one if a batch arrives together.
  const available = recordings.filter(recording => pendingTelemetry.has(recording.path) && recording.laps.length);
  const [latest,...older] = available;
  if (!latest) return false;
  for (const recording of older) pendingTelemetry.delete(recording.path);
  const revision = latest.recordingRevision ?? latest.recordingStamp;
  const previous = pendingTelemetry.get(latest.path);
  if (previous && previous.revision === revision && Date.now() < previous.retryAfter) return false;
  const attempt = {revision,retryAfter:Infinity};
  pendingTelemetry.set(latest.path,attempt);
  selectSummaryCategory('vehicle');
  try {
    if (document.documentElement.hasAttribute('data-active-evo')) selectGame(false,{restore:false});
    await openSession(latest,undefined,undefined,undefined,{initialView:view,automatic:true});
    if (ready && selected === latest) {
      if (view !== 'viewer') setView('viewer');
    }
  } finally {
    if (pendingTelemetry.get(latest.path) === attempt) {
      if (ready || selected?.path !== latest.path) pendingTelemetry.delete(latest.path);
      else attempt.retryAfter = Date.now() + telemetryAutoLoadRetryDelay;
    }
  }
  return true;
}

async function scan() {
  if (!gameEnabled('lmu')) return;
  if (movingTelemetry) {
    scheduleLmuSafetyScan();
    return;
  }
  const initialScan = scanKey === undefined;
  const allowBackgroundScan = initialScan && !scanFailed;
  if (windowFocus === 'background' && !allowBackgroundScan) return;
  if (scanBusy) { runningScanAgain = true; return; }
  if (!telemetryFolderKey() && !settings.results && scanKey === undefined) { renderLibrary(); return; }
  scanBusy = true;
  clearTimeout(lmuScanTimer);
  const telemetryFolder = telemetryFolderKey();
  const resultsFolder = settings.results;
  libraryLoading = initialScan;
  const finishSessionList = beginSessionListLoading('recent-sessions-panel','recent-sessions-loading',
    'session-wrap',!lmuSessionScanStarted);
  lmuSessionScanStarted = true;
  updateRecordsLoading();
  const finishLoading = initialScan ? beginLoad('session-index','Loading session recordings','records') : undefined;
  try {
    const response = await lmu.scan(scanFailed ? undefined : scanRevision);
    if (!gameEnabled('lmu')) return;
    if (windowFocus === 'background' && !allowBackgroundScan) return;
    if (response.moving || movingTelemetry) return;
    if (response.stale || telemetryFolder !== telemetryFolderKey() || resultsFolder !== settings.results) {
      runningScanAgain = true;
      return;
    }
    const {indexRevision,watchingLocalFolders,...snapshot} = response;
    lmuFoldersWatched = watchingLocalFolders === true;
    if (response.unchanged) {
      finishSessionList();
      if (!distanceReport?.data) refreshResultsDistance();
      void refreshFriendRecords();
      await autoLoadNewTelemetry(sessions,telemetryFolder);
      return;
    }
    const recovered = scanFailed;
    scanFailed = false;
    libraryLoading = false;
    lmuScanHasErrors = Boolean(response.errors?.length);
    scanRevision = indexRevision;
    refreshResultsDistance();
    const nextKey = JSON.stringify(snapshot);
    if (!recovered && scanKey === nextKey) {
      finishSessionList();
      void refreshFriendRecords();
      await autoLoadNewTelemetry(response.sessions,telemetryFolder);
      return;
    }
    scanKey = nextKey;
    sessions = response.sessions;
    refreshRecordShareCount();
    unreadableSessionFiles = response.unreadable ?? {};
    const missingTelemetry = new Set(response.missingTelemetryPaths ?? []);
    primaryDriverChoices = response.recordedDrivers ?? [];
    const driverDialog = $('confirm-primary-driver');
    if (driverDialog.open) fillDriverChoices($('primary-driver-choice').value);
    else if (primaryDriverChoices.length && !settings.primaryDriver && lmu.confirmPrimaryDriver && !deferredDriverConfirmation) openDriverPicker();
    $('settings-confirm-driver').hidden = !lmu.confirmPrimaryDriver || (!settings.primaryDriver && !primaryDriverChoices.length);
    renderResultsDistance();
    if (automaticBackgroundWorkAllowed()) void refreshFriendRecords(true);
    resultGameVersions = response.resultGameVersions || [];
    resultRecords = response.resultRecords || [];
    const previousResultEvents = resultEvents;
    resultEvents = response.resultEvents || [];
    if (eventRace.event) {
      const current = resultEvents.find(event => event.path === eventRace.event.path && event.session === eventRace.event.session);
      if (current) {
        if (sameEventRevision(eventRace.event,current)) eventRace.event = current;
        else void loadEventResults(current,{refresh:true});
      } else {
        clearEventResults();
        if (view === 'event-results') setView('event-results');
      }
    }
    if (clearMissingTelemetry(missingTelemetry)) notifySystem('A loaded telemetry recording was removed from its folder.');
    if (deleteSessionDialog.open && missingTelemetry.has(sessionToDelete?.path)) {
      clearTimeout(sessionDeletionTimer);
      deleteSessionButton.disabled = true;
      setStatus(deleteSessionStatus,'This recording has already been removed.',{temporary:false});
    }
    $('issues').hidden = !response.errors.length;
    $('trash-failed-imports').hidden = !response.failedImports?.length;
    syncTelemetryMaintenanceButtons();
    $('issue-list').replaceChildren(...response.errors.map(error => node('li', error)));
    renderLibrary();
    finishSessionList();
    if (await autoLoadNewTelemetry(sessions,telemetryFolder)) return;
    if (!gameEnabled('lmu') || windowFocus === 'background' || isEvoWorkspace()) return;
    if (!selected && eventRace.event?.telemetryPath) {
      const recording = sessions.find(item => item.path === eventRace.event.telemetryPath);
      if (recording?.laps.length) {
        void openSession(recording,undefined,undefined,undefined,{initialView:view,automatic:true});
        return;
      }
    }
    if (selected) {
      const updated = sessions.find(item => item.path === selected.path);
      if (updated) {
        const oldKey = referenceKey(reference);
        const oldLabels = chartDriverLabels();
        const previousResult = resultForSession(selected,previousResultEvents);
        const linkedResult = resultForSession(updated);
        selected = updated;
        updateViewerResultsShortcut();
        if (!pendingSessionResults && !sameEventResult(linkedResult,previousResult)) {
          if (linkedResult) loadResultsForOpenedSession();
          else if (eventRace.event) {
            clearEventResults();
            if (view === 'event-results') setView(view);
          }
        }
        lap = updated.laps.find(item => item.id === lap.id) || lap;
        renderSessionSummary();
        fillLaps();
        fillReferences();
        if (oldKey !== referenceKey(reference)) await readReference();
        else if (ready && chartDriverLabels().some((label, index) => label !== oldLabels[index])) buildCharts();
        updateContext();
      }
    }
  } catch (error) {
    if (initialScan) {
      libraryLoading = false;
      renderLibrary();
    }
    if (!scanFailed) notifySystem('Folder scan failed', {error:true});
    scanFailed = true;
    $('issues').hidden = false;
    $('trash-failed-imports').hidden = true;
    syncTelemetryMaintenanceButtons();
    $('issue-list').replaceChildren(node('li', error.message));
  } finally {
    scanBusy = false;
    libraryLoading = false;
    finishSessionList();
    updateRecordsLoading();
    finishLoading?.();
    if (runningScanAgain) { runningScanAgain = false; void scan(); }
    scheduleLmuSafetyScan();
  }
}
const gameChannelKeys = new Set([
  'enabled','presets','tyres','heights','hiddenGraphs','extraGraphChannels','graphOrder','graphPresets',
  'chartOverlays','deltaChannels','hiddenSummary','extraSummaryChannels','summaryChannelOrder','summaryChartHeights',
  'mergeSummaryBrakes','mergeSummaryEngineTemperatures','colors','speedActivations','cornerTimeLossOpen'
]);
function viewChannelSetting(key, evo = isEvoWorkspace()) {
  return evo && gameChannelKeys.has(key) ? settings.evoChannelView?.[key] : settings[key];
}
function save(change, {evo = isEvoWorkspace()} = {}) {
  if (evo) {
    const scoped = Object.entries(change).filter(([key]) => gameChannelKeys.has(key));
    if (scoped.length) {
      change = {...change, evoChannelView:{...settings.evoChannelView,...Object.fromEntries(scoped)}};
      for (const [key] of scoped) delete change[key];
    }
  }
  Object.assign(settings, change);
  void lmu.save(change).catch(error => { notifySystem(error.message, {error:true}); });
}
function emphasizeLapTime(element, item) {
  if (!item?.time) return;
  const text = element.textContent;
  const time = lapTime(item.time);
  const offset = text.indexOf(time);
  if (offset < 0) return;
  element.replaceChildren(text.slice(0,offset),node('strong',time,'selected-lap-time'),text.slice(offset + time.length));
}
const lapHistoryPlot = $('lap-history-plot');
let lapHistoryPoints = [];
let lapHistoryFocus = -1;
let lapHistoryPointer;
const lapHistoryInset = 9;
function lapHistoryLabel(item) {
  return item?.time ? (item.number == null ? '' : 'Lap ' + item.number + ' · ') + lapTime(item.time) : 'No timed laps';
}
function paintLapHistory() {
  const display = canvasContext(lapHistoryPlot);
  if (!display) return;
  const {ctx, width, height} = display;
  const active = lapHistoryPoints[lapHistoryFocus];
  const reading = $('lap-history-reading');
  reading.hidden = !active;
  if (active) reading.textContent = lapHistoryLabel(active);
  ctx.clearRect(0, 0, width, height);
  if (!lapHistoryPoints.length) return;

  const times = lapHistoryPoints.map(point => point.time);
  const lo = Math.min(...times), span = Math.max(...times) - lo;
  const fastestIndex = times.indexOf(lo);
  const x = index => lapHistoryPoints.length === 1 ? width / 2
    : lapHistoryInset + index * Math.max(1, width - 2 * lapHistoryInset) / (lapHistoryPoints.length - 1);
  const y = time => span ? height - lapHistoryInset - (time - lo) / span * (height - 2 * lapHistoryInset) : height / 2;
  if (active) {
    const half = reading.offsetWidth / 2;
    const anchorX = lapHistoryPointer?.x ?? x(lapHistoryFocus);
    reading.style.left = Math.max(half,Math.min(width - half,anchorX)) + 'px';
    reading.style.top = Math.max(lapHistoryPointer?.y ?? 0,y(active.time)) + 12 + 'px';
  }
  ctx.strokeStyle = palette[0];
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  lapHistoryPoints.forEach((point, index) => {
    if (index === 0) ctx.moveTo(x(index), y(point.time));
    else ctx.lineTo(x(index), y(point.time));
  });
  ctx.stroke();
  ctx.strokeStyle = '#c6a4ff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x(fastestIndex), y(lo), 7.5, 0, Math.PI * 2);
  ctx.stroke();
  lapHistoryPoints.forEach((point, index) => {
    const selectedPoint = point.id === lap?.id;
    ctx.fillStyle = selectedPoint ? activeInterfaceColour() : palette[0];
    ctx.beginPath();
    ctx.arc(x(index), y(point.time), selectedPoint || index === lapHistoryFocus ? 4 : 2, 0, Math.PI * 2);
    ctx.fill();
  });
}
function lapHistoryIndex(event) {
  if (!lapHistoryPoints.length) return -1;
  const fraction = (event.offsetX - lapHistoryInset) / Math.max(1, lapHistoryPlot.clientWidth - 2 * lapHistoryInset);
  return Math.max(0, Math.min(lapHistoryPoints.length - 1, Math.round(fraction * (lapHistoryPoints.length - 1))));
}
new ResizeObserver(paintLapHistory).observe(lapHistoryPlot);
lapHistoryPlot.onpointermove = event => {
  lapHistoryPointer = {x:event.offsetX,y:event.offsetY};
  lapHistoryFocus = lapHistoryIndex(event);
  paintLapHistory();
};
lapHistoryPlot.onpointerleave = lapHistoryPlot.onblur = () => {
  lapHistoryPointer = undefined;
  lapHistoryFocus = -1;
  paintLapHistory();
};
lapHistoryPlot.onclick = event => {
  lapHistoryFocus = lapHistoryIndex(event);
  selectLap(lapHistoryPoints[lapHistoryFocus]);
};
lapHistoryPlot.onkeydown = event => {
  if (!lapHistoryPoints.length || !['ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  lapHistoryPointer = undefined;
  if (lapHistoryFocus < 0) lapHistoryFocus = Math.max(0, lapHistoryPoints.findIndex(point => point.id === lap?.id));
  if (event.key === 'Enter' || event.key === ' ') {
    selectLap(lapHistoryPoints[lapHistoryFocus]);
  } else {
    lapHistoryFocus = Math.max(0, Math.min(lapHistoryPoints.length - 1,
      lapHistoryFocus + (event.key === 'ArrowLeft' ? -1 : 1)));
    paintLapHistory();
  }
};
function selectLap(nextLap) {
  if (!nextLap || nextLap.id === lap?.id) return;
  clearThirdLap();
  lap = nextLap;
  $('lap-select').value = lap.id;
  paintLapHistory();
  fillReferences();
  return readPrimary();
}
function fillLaps() {
  const select = $('lap-select');
  select.replaceChildren(select.firstElementChild,select.options[0]);
  for (const item of selected.laps) {
    option(select, lapLabel(item), item.id);
    emphasizeLapTime(select.lastElementChild,item);
  }
  select.value = lap.id;
  lapHistoryPoints = selected.laps.filter(item => Number.isFinite(item.time) && item.time > 0);
  lapHistoryFocus = -1;
  paintLapHistory();
}
function referenceKey(value) { return value ? JSON.stringify([value.session.path, value.lap.id]) : ''; }
function savedReferenceLapKey() {
  return referenceSessionLapId == null ? undefined : JSON.stringify([referenceSessionPath, referenceSessionLapId]);
}
function selectReferenceSession(path, lapId, prepared) {
  if (path && selected && path !== selected.path) {
    const target = selected.evoId ? evoReferenceSession(path) :
      (settings.comparisonLaps ?? []).find(session => session.path === path) ?? sessions.find(session => session.path === path);
    if (!matchesReferenceSession(target)) return;
  }
  referenceSessionPath = path;
  referenceSessionLapId = lapId;
  manualReference = path ? savedReferenceLapKey() : '';
  if (selected?.evoId) renderEvoLibrary();
  else renderLibrary();
  if (!selected) {
    renderLoadedSessions();
    return;
  }
  fillReferences();
  if (prepared && reference?.session.path === path && reference.lap.id === lapId) {
    ++loadGeneration;
    if (activeLoads.delete('reference-lap')) renderLoadingScreen();
    applyReferenceTelemetry(prepared);
  } else void readReference();
}
function compatibleLapPool() {
  const eligibleSessions = selected.evoId ? [selected,...evoEntries.filter(entry =>
    entry.kind === 'recording' && entry.id !== selected.evoId).map(evoViewerSession)] : sessions;
  return (lap.kind === 'complete' ? eligibleSessions : []).filter(s =>
    s.path === selected.path || matchesReferenceSession(s))
    .flatMap(session => session.laps.filter(item => item.kind === 'complete' &&
      (session.path !== selected.path || item.id !== lap.id)).map(lap => ({session, lap})))
    .concat(lap.kind === 'complete' && !selected.evoId ? (settings.comparisonLaps ?? [])
      .filter(session => session.path !== selected.path && matchesReferenceSession(session))
      .map(session => ({session,lap:session.lap,imported:true})) : [])
    .sort((a,b) => Number(b.lap.validity === 'official') - Number(a.lap.validity === 'official') ||
      (a.lap.time ?? Infinity) - (b.lap.time ?? Infinity));
}
function fillReferences() {
  const carSelect = $('car-select'), refSelect = $('reference-select');
  const currentCar = carSelect.value;
  const pool = compatibleLapPool();
  const imported = (settings.comparisonLaps ?? []).find(entry => entry.path === referenceSessionPath);
  const target = selected.evoId ? evoReferenceSession(referenceSessionPath) :
    imported ?? sessions.find(session => session.path === referenceSessionPath);
  const singleCarClass = selected.carClass === 'LMP2';
  $('reference-car-control').hidden = Boolean(referenceSessionPath || singleCarClass);
  const ownModel = selected.model || selected.car;
  carSelect.replaceChildren(carSelect.firstElementChild);
  option(carSelect, '', '');
  const prompt = node('span','Compare Against Another ','car-comparison-prompt');
  prompt.append(recordClassBadge(selected) ?? (recordClassLabel(selected) || 'Car'));
  carSelect.options[0].append(node('span','No Car Comparison','car-comparison-reset'),prompt);
  const timedLapOrder = ({lap}) => Number.isFinite(lap.time) && lap.time > 0 ? lap.time : Infinity;
  const otherCarLaps = singleCarClass ? [] : pool.filter(entry => !entry.imported && Number.isFinite(timedLapOrder(entry)) &&
    (entry.session.model || entry.session.car) !== ownModel);
  const bestByCar = new Map();
  for (const entry of otherCarLaps) {
    const car = entry.session.model || entry.session.car;
    if (!car) continue;
    const best = bestByCar.get(car);
    if (!best || timedLapOrder(entry) < timedLapOrder(best)) bestByCar.set(car,entry);
  }
  for (const car of [...bestByCar.keys()].sort()) {
    const {session,lap} = bestByCar.get(car);
    const label = [car,session.driver || 'Unknown Driver',lapTime(lap.time)].join(' · ');
    const choice = carLabel('option',label,car);
    choice.value = car;
    carSelect.append(choice);
  }
  if ([...carSelect.options].some(x => x.value === currentCar)) carSelect.value = currentCar;
  carSelect.dataset.tooltip = carSelect.value ? carSelect.selectedOptions[0].text : prompt.textContent;
  const candidates = pool.filter(x => referenceSessionPath
    ? x.session.path === referenceSessionPath
    : !carSelect.value || (x.session.model || x.session.car) === carSelect.value);
  $('reference-session-control').hidden = !referenceSessionPath || !!candidates.length;
  $('reference-session-name').textContent = target ? 'No compatible laps' : 'Reference session unavailable';
  const lapsInOrder = [...candidates].sort((a, b) => timedLapOrder(a) - timedLapOrder(b));
  const quickCar = carSelect.value || ownModel;
  const fastest = lapsInOrder.filter(({session,lap}) => (session.model || session.car) === quickCar &&
    lap.validity === 'official' && Number.isFinite(timedLapOrder({lap}))).slice(0,5);
  const visibleLaps = referenceSessionPath ? lapsInOrder :
    lapsInOrder.filter(value => fastest.includes(value) || referenceKey(value) === manualReference);
  const automatic = (carSelect.value && !referenceSessionPath
    ? lapsInOrder.find(entry => !entry.imported && Number.isFinite(timedLapOrder(entry)))
    : candidates.find(x => x.lap.time && (referenceSessionPath ||
      (!x.imported && (x.session.model || x.session.car) === ownModel)))) || null;
  refSelect.replaceChildren(refSelect.firstElementChild);
  const automaticScope = referenceSessionPath ? 'Reference Session' : carSelect.value ? 'Selected Car' : 'Same Car';
  const automaticTime = automatic && lapTimingLabel(automatic.lap);
  const automaticLabel = 'Automatic · ' + automaticScope + ' · ' + (automaticTime || 'No Timed Lap') +
    (automatic?.lap.validity === 'unconfirmed' ? ' · validity unconfirmed' : '');
  option(refSelect, automaticLabel, 'auto');
  option(refSelect, 'No Reference Lap', '');
  for (const [item,picked] of [[refSelect.options[0],automaticTime],[refSelect.options[1],null]]) {
    item.replaceChildren(node('span',item.text,'reference-option-detail'),
      node('span',picked || 'Select a Reference Lap','reference-selected-text'));
  }
  emphasizeLapTime(refSelect.options[0].lastElementChild,automatic?.lap);
  for (const value of visibleLaps) {
    option(refSelect, lapTimingLabel(value.lap), referenceKey(value));
    emphasizeLapTime(refSelect.lastElementChild,value.lap);
    const detail = referenceSessionPath ? '' :
      ' · ' + [value.session.driver || 'Unknown Driver',dateLabel(value.session.recorded,australianDate)].filter(Boolean).join(' · ');
    const validity = value.lap.time && value.lap.validity === 'unconfirmed' ? ' · validity unconfirmed' : '';
    if (validity || detail) refSelect.lastElementChild.append(node('span',validity + detail,'reference-option-detail'));
  }
  if (manualReference !== undefined && [...refSelect.options].some(x => x.value === manualReference)) {
    refSelect.value = manualReference;
    reference = candidates.find(x => referenceKey(x) === manualReference) || null;
  } else if (manualReference !== undefined && manualReference === savedReferenceLapKey()) {
    refSelect.value = '';
    reference = null;
  } else {
    refSelect.value = 'auto';
    reference = automatic;
  }
}
function openImportedLap(entry, initialView = 'viewer') {
  return openSession({...entry, imported:true, laps:[entry.lap], best:entry.lap.time},
    entry.lap,undefined,undefined,{initialView});
}
let pendingSessionResults = false;
function openRecentSession(session, initialView) {
  if (session.resultsOnly || !session.laps.length) {
    const event = resultForSession(session);
    if (!event) return;
    cancelPendingTelemetryRetries();
    resetLoadedTelemetry();
    if (!sameEventRevision(eventRace.event,event) || eventRace.failed) void loadEventResults(event);
    $('event-open-telemetry').hidden = true;
  } else if (selected?.path !== session.path || (!ready && !activeLoads.has('primary-lap'))) {
    return openSession(session,undefined,undefined,undefined,{initialView});
  } else {
    cancelPendingTelemetryRetries();
    if (initialView === 'event-results') loadResultsForOpenedSession();
  }
  setView(initialView);
  if (initialView === 'event-results' && eventRace.event) $('event-results-title').focus();
}

async function openSession(value, initialLap, comparison, bookmarkReference, {initialView = 'viewer', automatic = false} = {}) {
  if (!value.laps.length) return;
  clearThirdLap();
  if (!automatic) cancelPendingTelemetryRetries();
  selected = value;
  if (eventRace.event && !sameEventResult(eventRace.event,resultForSession(value))) clearEventResults();
  pendingSessionResults = !eventRace.event || eventRace.failed;
  practiceComparison = comparison;
  restoreTrackCamera();
  trackCameraOverride = undefined;
  fitTrack();
  lap = initialLap || fastestValidLap(value) ||
    value.laps.find(item => item.time === value.best && item.time) || value.laps[0];
  referenceSessionPath = bookmarkReference?.path;
  referenceSessionLapId = bookmarkReference?.lapId;
  if (referenceSessionPath) {
    const target = selected.evoId ? evoReferenceSession(referenceSessionPath) :
      (settings.comparisonLaps ?? []).find(session => session.path === referenceSessionPath)
      ?? sessions.find(session => session.path === referenceSessionPath);
    if (!target || (target.path === selected.path &&
        (selected.imported || referenceSessionLapId === lap.id))) {
      referenceSessionPath = referenceSessionLapId = undefined;
    }
  }
  manualReference = savedReferenceLapKey() ?? '';
  $('car-select').value = '';
  fillLaps();
  fillReferences();
  const trackFlag = trackCountryFlag(value.trackName,value.track);
  const classBadge = recordClassBadge(value);
  $('track').replaceChildren(...[trackFlag,value.track,classBadge].filter(Boolean));
  if (initialView === 'event-results') loadResultsForOpenedSession();
  $('event-open-telemetry').hidden = !eventRace.event;
  if (!automatic || ['viewer','event-results'].includes(initialView)) setView(initialView);
  if (!automatic && initialView === 'event-results' && eventRace.event) $('event-results-title').focus();
  return readPrimary();
}
function resetLoadedTelemetry() {
  clearThirdLap();
  pendingSessionResults = false;
  ++loadGeneration;
  activeLoads.delete('primary-lap');
  activeLoads.delete('reference-lap');
  renderLoadingScreen();
  compatibleReferencesOnly = false;
  ready = referenceLoading = pinned = false;
  renderReferenceLoading();
  selected = lap = reference = primary = secondary = undefined;
  renderSavedSegments();
  readoutRows = [];
  $('channel-list').replaceChildren(node('p','No lap loaded.'));
  if (channelDialog.open) showChannelMode(!$('channel-order-pane').hidden);
  renderTelemetryBookmarks();
  updatePin();
  if (graphsFullscreen.open) graphsFullscreen.close();
  refreshSessionComparison();
  if (popoutWindows.has('graphs')) closePanelPopout('graphs');
  renderVisualiserLaps();
  manualReference = practiceComparison = undefined;
}
function clearLoadedSession() {
  clearEventResults();
  referenceSessionPath = referenceSessionLapId = undefined;
  resetLoadedTelemetry();
  setView(view);
  if (view === 'viewer') $('viewer-open-recent').focus();
  if (view === 'event-results') $('results-open-recent').focus();
}
$('open-loaded-telemetry').onclick = () => {
  if (ready && lap) setView('viewer');
};
$('clear-loaded-session').onclick = $('clear-viewer-session').onclick = () => {
  cancelPendingTelemetryRetries();
  if (selected?.evoId) clearEvoLoadedRecording();
  else clearLoadedSession();
};

function clearMissingTelemetry(paths) {
  if (paths.has(selected?.path)) {
    clearLoadedSession();
    return true;
  }
  if (paths.has(reference?.session.path) || paths.has(referenceSessionPath)) {
    selectReferenceSession(undefined);
    return true;
  }
  return false;
}
function message(text = '') {
  $('viewer-message').textContent = text;
  $('viewer-message').hidden = !text;
}
const exportBestLapButton = $('export-best-lap');
let exportingBestLap = false;
function updateBestLapExport() {
  const evo = selected?.evoId;
  const label = evo ? 'Share Best Lap with Community Server' : 'Share Your Best Lap from This Session';
  if (exportBestLapButton.dataset.shareLabel !== label) {
    exportBestLapButton.dataset.shareLabel = label;
    const text = [...exportBestLapButton.childNodes].find(child => child.nodeType === Node.TEXT_NODE);
    if (text) text.nodeValue = label;
  }
  exportBestLapButton.disabled = evo
    ? exportingBestLap || !settings.communityConfigured || Boolean(selected.communityId) || !evoPreferredSegment(selected)
    : exportingBestLap || selected?.imported || !(selected?.best > 0);
}
const discordWebhookInput = $('discord-webhook');
const discordWebhookStatus = $('discord-webhook-status');
const saveDiscordWebhook = $('save-discord-webhook');
const removeDiscordWebhook = $('remove-discord-webhook');
function updateDiscordSettings() {
  removeDiscordWebhook.disabled = !settings.discordWebhookConfigured;
  discordWebhookInput.placeholder = settings.discordWebhookConfigured ? 'Webhook saved' : 'No webhook saved';
  discordWebhookStatus.textContent = '';
}
async function changeDiscordWebhook(value) {
  saveDiscordWebhook.disabled = removeDiscordWebhook.disabled = discordWebhookInput.disabled = true;
  try {
    settings.discordWebhookConfigured = await lmu.setDiscordWebhook(value);
    discordWebhookInput.value = '';
    updateDiscordSettings();
  } catch (error) {
    discordWebhookStatus.textContent = error.message;
  } finally {
    saveDiscordWebhook.disabled = discordWebhookInput.disabled = false;
    removeDiscordWebhook.disabled = !settings.discordWebhookConfigured;
  }
}
$('discord-webhook-form').onsubmit = event => {
  event.preventDefault();
  if (!saveDiscordWebhook.disabled) void changeDiscordWebhook(discordWebhookInput.value.trim());
};
removeDiscordWebhook.onclick = () => changeDiscordWebhook(null);
$('folders').addEventListener('close', () => { discordWebhookInput.value = ''; });

const recordShareButton = $('share-record-laps');
const recordShareDialog = $('record-share-dialog');
const recordShareSummary = $('record-share-summary');
const recordShareTransfer = $('record-share-transfer');
const recordShareTransferStatus = $('record-share-transfer-status');
let recordShareBatch, recordShareReviewing = false;

function showRecordShareMode() {
  const automatic = settings.autoUploadFastestTelemetry === true;
  const evo = isEvoWorkspace();
  recordShareButton.hidden = evo || automatic;
  $('automatic-record-share-note').hidden = evo || !automatic;
  $('evo-record-share-note').hidden = !evo;
}

async function setAutomaticRecordShare(enabled) {
  const updated = await lmu.save({autoUploadFastestTelemetry:enabled});
  settings.autoUploadFastestTelemetry = updated.autoUploadFastestTelemetry === true;
  showRecordShareMode();
  refreshRecordsFromScan();
  refreshRecordShareCount();
}

async function askForAutomaticRecordShare() {
  const dialog = $('automatic-record-share-prompt');
  dialog.returnValue = '';
  await new Promise(resolve => {
    dialog.addEventListener('close',resolve,{once:true});
    dialog.showModal();
  });
  return dialog.returnValue;
}

async function promptForAutomaticRecordShare() {
  if (typeof settings.autoUploadFastestTelemetry === 'boolean') return;
  try {
    await setAutomaticRecordShare(await askForAutomaticRecordShare() === 'automatic');
  } catch (error) {
    notifySystem(error.message,{error:true});
  }
}

function renderRecordShare() {
  const batch = recordShareBatch;
  const rows = batch?.rows ?? [];
  const counts = state => rows.filter(lap => lap.state === state).length;
  const queued = counts('queued'), failed = counts('failed'), uploaded = counts('uploaded');
  const buttonLabel = recordShareReviewing ? 'Checking Fastest Laps…' : batch?.running || failed ? 'Record Lap Uploads' :
    queued ? `Upload the Telemetry for my ${queued} Fastest ${queued === 1 ? 'Lap' : 'Laps'} to the Community Server` :
    batch ? 'No Fastest Laps to Upload' : 'Upload the Telemetry for my Fastest Laps to the Community Server';
  recordShareButton.querySelector('.icon-button-label').textContent = buttonLabel;
  recordShareButton.disabled = Boolean(batch && !batch.running && !queued && !failed);
  const versionExcluded = (batch?.versionExcluded ?? 0) + counts('version');
  const parts = [queued && queued + ' ready',uploaded && uploaded + ' uploaded',
    counts('faster') && counts('faster') + ' skipped · equal or faster telemetry on server',
    versionExcluded && versionExcluded + ' groups below the minimum game version',failed && failed + ' failed'].filter(Boolean);
  const progress = batch?.running ? (batch.stopping ? 'Stopping after the current lap…' :
    batch.index ? 'Uploading ' + batch.index + ' of ' + batch.total + ' laps…' : 'Preparing record laps…') : '';
  $('record-share-progress').textContent = progress;
  recordShareSummary.textContent = recordShareReviewing ? 'Checking your record laps…' :
    [progress,...parts].filter(Boolean).join(' · ') || 'No eligible laps with telemetry to share.';
  $('record-share-policy').textContent = batch ? 'Minimum game version: ' + (batch.minimumGameVersion || 'Any version') : '';
  $('record-share-rows').replaceChildren(...rows.map(lap => {
    const row = node('li');
    const name = [lap.track,lap.layout !== lap.track && lap.layout,recordClassLabel(lap),lapTime(lap.time)].filter(Boolean).join(' · ');
    const state = {queued:'Ready',uploaded:'Uploaded',uploading:'Uploading…',faster:'Skipped',version:'Skipped',failed:'Failed'}[lap.state];
    row.append(node('span',name),node('small',state,'record-share-row-state'));
    if (lap.error) row.append(node('small',requestErrorText({message:lap.error})));
    return row;
  }));
  $('record-share-notes').hidden = !queued && !failed;
  $('record-share-lap-notes').disabled = $('record-share-session-notes').disabled = Boolean(batch?.running);
  $('record-share-start').hidden = !queued || batch.running;
  $('record-share-retry').hidden = !failed || batch.running;
  $('record-share-stop').hidden = !batch?.running;
  $('record-share-stop').disabled = Boolean(batch?.stopping);
  $('record-share-review').hidden = recordShareReviewing || Boolean(batch?.running);
  if (!batch?.running) {
    recordShareTransfer.hidden = true;
    recordShareTransferStatus.textContent = '';
  }
}

function refreshRecordShareCount() {
  if (isEvoWorkspace()) return;
  const unfinishedBatch = recordShareBatch?.total && recordShareBatch.rows.some(lap => lap.state === 'queued' || lap.state === 'failed');
  if (view === 'records' && settings.autoUploadFastestTelemetry !== true && settings.communityConfigured && settings.primaryDriver &&
      !recordShareDialog.open && !recordShareBatch?.running && !unfinishedBatch) {
    void reviewRecordShare();
  }
}

async function reviewRecordShare() {
  if (isEvoWorkspace()) return;
  if (recordShareReviewing || recordShareBatch?.running) return;
  recordShareReviewing = true;
  recordShareBatch = undefined;
  $('record-share-lap-notes').checked = $('record-share-session-notes').checked = false;
  renderRecordShare();
  try {
    recordShareBatch = await lmu.reviewRecordShare();
    recordShareReviewing = false;
    renderRecordShare();
  } catch (error) {
    recordShareReviewing = false;
    renderRecordShare();
    recordShareSummary.textContent = requestErrorText(error);
  }
}

recordShareButton.onclick = async () => {
  if (isEvoWorkspace()) return;
  if (recordShareBatch && !recordShareBatch.running &&
      recordShareBatch.rows.some(lap => lap.state === 'queued') &&
      !recordShareBatch.rows.some(lap => lap.state === 'failed')) {
    const choice = await askForAutomaticRecordShare();
    if (!choice) return;
    if (choice === 'automatic') {
      try {
        await setAutomaticRecordShare(true);
        return;
      } catch (error) {
        notifySystem(error.message,{error:true});
      }
    }
  }
  recordShareDialog.showModal();
  if (!recordShareBatch) void reviewRecordShare();
  else renderRecordShare();
};
$('record-share-review').onclick = reviewRecordShare;
async function sendRecordShare(retry) {
  if (!recordShareBatch || recordShareBatch.running) return;
  try {
    recordShareBatch = await lmu.uploadRecordShare(recordShareBatch.id,{
      retry,includeLapNotes:$('record-share-lap-notes').checked,includeSessionNotes:$('record-share-session-notes').checked
    });
    renderRecordShare();
    if (view === 'records') void refreshSharedRecordLaps(true);
  } catch (error) {
    recordShareSummary.textContent = requestErrorText(error);
  }
}
$('record-share-start').onclick = () => void sendRecordShare(false);
$('record-share-retry').onclick = () => void sendRecordShare(true);
$('record-share-stop').onclick = () => void lmu.stopRecordShare(recordShareBatch.id);
lmu.onRecordShareStatus?.(state => {
  recordShareBatch = state;
  renderRecordShare();
});
lmu.onAutomaticRecordShareStatus?.(({sessionPath,lapId,details,state,error}) => {
  const key = recordUploadKey(sessionPath,lapId);
  if (state === 'uploading' || state === 'failed') recordUploadStates.set(key,{state,error});
  else recordUploadStates.delete(key);
  if (state === 'uploaded') {
    sharedRecordLookup++;
    sharedRecordLookupActive = false;
    sharedRecordLaps.add(sharedRecordLapKey(details,details));
  }
  refreshRecordsFromScan();
});
lmu.onAutomaticRecordShareComplete?.(() => {
  refreshRecordShareCount();
  if (view === 'records') void refreshSharedRecordLaps(true);
});
lmu.onCommunityProgress?.(({operation,stage,received,total}) => {
  if (operation === 'record-share' && recordShareBatch?.running) {
    showLapTransfer(recordShareTransfer,recordShareTransferStatus,stage,received,total);
  }
});

const bestLapExportDialog = $('best-lap-export-dialog');
const bestLapExportStatus = $('best-lap-export-status');
const bestLapExportProgress = $('best-lap-export-progress');
const bestLapExportLocal = $('best-lap-export-local');
const bestLapExportDiscord = $('best-lap-export-discord');
const bestLapExportCommunity = $('best-lap-export-community');
const bestLapExportCancel = $('best-lap-export-cancel');
const bestLapReplace = $('best-lap-replace');
const bestLapReplacement = $('best-lap-replacement');
const bestLapReplacementLabel = $('best-lap-replacement-label');
const exportLapNotes = $('export-lap-notes');
const exportSessionNotes = $('export-session-notes');
let exportSessionPath, exportRecordLapId, replacementLookup;
let sharedLapReplacements = [];
let choosingLapReplacement = false;
function resetBestLapReplacement() {
  replacementLookup = undefined;
  sharedLapReplacements = [];
  choosingLapReplacement = false;
  bestLapReplacement.replaceChildren();
  bestLapReplacementLabel.hidden = true;
  bestLapReplace.textContent = 'Replace Shared Lap';
  bestLapReplace.classList.add('button-secondary');
}
function updateBestLapShareActions(session) {
  const primary = normaliseDriverName(settings.primaryDriver);
  const canShare = Boolean(primary && primary === normaliseDriverName(session?.driver));
  bestLapExportLocal.hidden = bestLapExportDiscord.hidden = exportRecordLapId !== undefined || choosingLapReplacement;
  bestLapExportCommunity.hidden = choosingLapReplacement;
  bestLapExportDiscord.disabled = !canShare || !settings.discordWebhookConfigured;
  bestLapExportCommunity.disabled = !canShare || !settings.communityConfigured;
  bestLapReplace.hidden = !canShare || !settings.communityConfigured || !sharedLapReplacements.length;
  bestLapReplace.disabled = exportingBestLap || Boolean(replacementLookup) ||
    (choosingLapReplacement && !bestLapReplacement.value);
  return canShare;
}
function openBestLapExport(session, recordLap) {
  if (exportingBestLap) return;
  resetBestLapReplacement();
  exportSessionPath = session.path;
  exportRecordLapId = recordLap?.id;
  bestLapExportCancel.textContent = 'Cancel';
  $('best-lap-export-lap').textContent = [session.driver, session.track, lapTime(recordLap?.time ?? session.best)].filter(Boolean).join(' · ');
  const exportLap = recordLap ?? session.laps.find(item => item.time > 0 && item.time === session.best);
  const notes = telemetryNotesFor(session);
  $('export-lap-notes-label').hidden = !exportLap || !notes.some(note => note.scope !== 'session' && note.lapId === exportLap.id);
  $('export-session-notes-label').hidden = !notes.some(note => note.scope === 'session');
  exportLapNotes.checked = exportSessionNotes.checked = false;
  const canShare = updateBestLapShareActions(session);
  setStatus(bestLapExportStatus,
    !settings.primaryDriver ? 'Confirm your primary driver to share telemetry.' :
      !canShare ? 'Only laps recorded under your primary driver can be shared.' :
      recordLap ? 'This shares the selected record lap with the community.' :
      settings.discordWebhookConfigured ? '' : 'Add a Discord webhook in Settings to export to Discord.',
    {temporary:false});
  bestLapExportDialog.showModal();
  if (canShare && settings.communityConfigured) void refreshBestLapReplacements(session);
}
exportBestLapButton.onclick = async () => {
  if (exportBestLapButton.disabled) return;
  if (!selected?.evoId) return openBestLapExport(selected);
  const {evoId} = selected;
  const segment = evoPreferredSegment(selected);
  if (!segment) return;
  const best = selected.laps.find(item => item.id === segment);
  if (!await confirmInApp(document,{title:'Share Best Lap?',
    detail:'Share ' + lapTime(best.time) + ' from this EVO session with your Community Server.',action:'Share Best Lap'})) return;
  if (exportingBestLap) return;
  exportingBestLap = true;
  updateBestLapExport();
  try {
    await lmu.evoCommunityLap('upload',evoId,segment);
    if (isEvoWorkspace()) refreshEvoReferenceSuggestion(true);
    await confirmInApp(document,{title:'Lap Shared',
      detail:'Your lap was shared with the Community Server.'});
  } catch (error) {
    await confirmInApp(document,{title:'Could Not Share Lap',detail:requestErrorText(error)});
  } finally {
    exportingBestLap = false;
    updateBestLapExport();
  }
};
bestLapExportCancel.onclick = () => bestLapExportDialog.close();
bestLapExportDialog.oncancel = event => {
  if (exportingBestLap) event.preventDefault();
};
async function exportBestLap(target,replacement) {
  exportingBestLap = true;
  updateBestLapExport();
  bestLapExportLocal.disabled = bestLapExportDiscord.disabled = bestLapExportCommunity.disabled = bestLapExportCancel.disabled = true;
  bestLapReplace.disabled = bestLapReplacement.disabled = exportLapNotes.disabled = exportSessionNotes.disabled = true;
  bestLapExportCancel.textContent = 'Cancel';
  setStatus(bestLapExportStatus, '', {temporary:false});
  if (target !== 'local') showLapTransfer(bestLapExportProgress, bestLapExportStatus,
    replacement ? 'Preparing replacement…' : target === 'community' ? 'Preparing best lap…' : 'Uploading best lap…');
  const connection = friendConnectionGeneration;
  const session = sessions.find(entry => entry.path === exportSessionPath);
  const exportedLap = session?.laps.find(lap => exportRecordLapId === undefined
    ? lap.time > 0 && lap.time === session.best : lap.id === exportRecordLapId);
  const uploadKey = target === 'community' && session && exportedLap
    ? recordUploadKey(session.path,exportedLap.id) : undefined;
  const tracksUpload = uploadKey && recordUploadStates.get(uploadKey)?.state !== 'uploading';
  if (tracksUpload) {
    recordUploadStates.set(uploadKey,{state:'uploading'});
    refreshRecordsFromScan();
  }
  try {
    const filename = await lmu.exportBestLap(exportSessionPath,target,exportRecordLapId,{
      includeLapNotes:exportLapNotes.checked,includeSessionNotes:exportSessionNotes.checked,replacement
    });
    if (tracksUpload && connection === friendConnectionGeneration) recordUploadStates.delete(uploadKey);
    if (!filename) return;
    if (target === 'community' && connection === friendConnectionGeneration && session && exportedLap) {
      rememberSharedRecordLap(session,exportedLap);
    }
    if (replacement) resetBestLapReplacement();
    setStatus(bestLapExportStatus,(replacement ? 'Shared lap replaced · ' : target === 'discord' ? 'Sent to Discord · ' : target === 'community' ?
      'Uploaded to Community Server · ' : 'Exported ') + filename,{temporary:false});
    bestLapExportCancel.textContent = 'Close';
  } catch (error) {
    if (tracksUpload && connection === friendConnectionGeneration) {
      recordUploadStates.set(uploadKey,{state:'failed',error:error.message});
    }
    if (replacement) resetBestLapReplacement();
    setStatus(bestLapExportStatus, error.message, {error:true});
  } finally {
    if (tracksUpload) refreshRecordsFromScan();
    bestLapExportProgress.hidden = true;
    exportingBestLap = false;
    updateBestLapExport();
    bestLapExportLocal.disabled = bestLapExportCancel.disabled = false;
    bestLapReplacement.disabled = exportLapNotes.disabled = exportSessionNotes.disabled = false;
    updateBestLapShareActions(session);
    if (bestLapExportCancel.textContent === 'Close') bestLapExportCancel.focus();
    if (target === 'community' && connection === friendConnectionGeneration) void refreshBestLapReplacements(session);
  }
}
bestLapExportLocal.onclick = () => exportBestLap('local');
bestLapExportDiscord.onclick = () => exportBestLap('discord');
bestLapExportCommunity.onclick = () => exportBestLap('community');
bestLapReplacement.onchange = () => updateBestLapShareActions(sessions.find(entry => entry.path === exportSessionPath));
async function refreshBestLapReplacements(session) {
  const lookup = {};
  replacementLookup = lookup;
  updateBestLapShareActions(session);
  const connection = friendConnectionGeneration;
  let matches;
  try {
    matches = await lmu.findSharedLapReplacements(exportSessionPath,exportRecordLapId);
  } catch {
    // Export destinations remain usable when lookup is unavailable.
    matches = [];
  }
  if (replacementLookup !== lookup || connection !== friendConnectionGeneration || !bestLapExportDialog.open) return;
  replacementLookup = undefined;
  sharedLapReplacements = matches;
  if (!exportingBestLap) updateBestLapShareActions(session);
}

bestLapReplace.onclick = () => {
  if (exportingBestLap || bestLapReplace.hidden) return;
  if (choosingLapReplacement) {
    const replacement = sharedLapReplacements.find(lap => lap.id === bestLapReplacement.value);
    if (replacement) void exportBestLap('community',replacement);
    return;
  }
  choosingLapReplacement = true;
  bestLapReplacement.replaceChildren();
  if (sharedLapReplacements.length > 1) option(bestLapReplacement,'Choose a shared upload','');
  sharedLapReplacements.forEach(({id,uploadedAt},index) =>
    option(bestLapReplacement,'Shared ' + dateLabel(uploadedAt) +
      (sharedLapReplacements.length > 1 ? ' · Upload ' + (index + 1) : ''),id));
  bestLapReplacementLabel.hidden = false;
  bestLapReplace.textContent = 'Confirm Replacement';
  bestLapReplace.classList.remove('button-secondary');
  setStatus(bestLapExportStatus,'Only the notes checked above will be included in the replacement.',{temporary:false});
  updateBestLapShareActions(sessions.find(entry => entry.path === exportSessionPath));
  bestLapReplacement.focus();
};

function readLapTelemetry(session, lap, imported = session.imported) {
  if (session.evoId) {
    const read = result => {
      if (!session.evoChannelNames?.length) session.evoChannelNames = result.charts.map(chart => chart.name);
      session.evoRecordingRates = result.charts.flatMap(({name,sourceRate}) =>
        Number.isFinite(sourceRate) && sourceRate > 0 ? [[name,sourceRate]] : []);
      return evoViewerChannels(result);
    };
    const cached = evoPreloadedTelemetry;
    if (cached?.id === session.evoId && cached.segment === lap.id) {
      evoPreloadedTelemetry = undefined;
      return Promise.resolve(read(cached.result));
    }
    return lmu.evoOpen(session.evoId,lap.id,true).then(read);
  }
  return imported ? lmu.comparisonLap(session.path) : lmu.lap(session.path, lap.id);
}
async function readReferenceTelemetry({session, lap, imported}) {
  try {
    return {channels:await readLapTelemetry(session, lap, imported)};
  } catch (error) {
    return {error};
  }
}
let trackCornerCatalogue;
async function readPrimary() {
  const token = ++loadGeneration;
  const currentLap = lap;
  const refreshEvoSummary = selected?.evoId && !selected.evoChannelNames?.length;
  ready = false;
  stop();
  primary = secondary = null;
  referenceLoading = false;
  updateActiveLapComparison();
  renderSessionSummary();
  renderLoadedSessions();
  updateSectorZoom();
  trackProjection = undefined;
  pinned = false;
  updatePin();
  $('third-lap-controls-home').append($('third-lap-controls'));
  $('charts').replaceChildren();
  $('channel-list').replaceChildren();
  $('position').hidden = true;
  $('map-status').textContent = '';
  for (const canvas of [$('map'), racingMap]) {
    const map = canvasContext(canvas);
    map?.ctx.clearRect(0, 0, map.width, map.height);
  }
  message();
  activeLoads.delete('reference-lap');
  const finishLoading = beginLoad('primary-lap','Loading lap telemetry','viewer');
  try {
    const reading = readLapTelemetry(selected, currentLap);
    const preloaded = reference && {chosen:reference, reading:readReferenceTelemetry(reference)};
    const channels = await reading;
    if (token !== loadGeneration) return;
    const data = prepare(currentLap, channels);
    if (selected?.evoId) {
      data.evoSectorTiming = evoSectorTiming(selected,data);
      data.trackMap = await loadEvoTrackMap(selected,data);
      if (token !== loadGeneration) return;
    } else if (currentLap.kind === 'complete' && data.useDistance) {
      data.cornerCatalogue = await (trackCornerCatalogue ??= lmu.trackCornerCatalogue().catch(() => null));
      if (token !== loadGeneration) return;
    }
    primary = data;
    renderInCarSettings();
    updateSectorZoom(primary);
    playTime = currentLap.start;
    cursor = graphPosition(primary, playTime);
    ready = true;
    if (refreshEvoSummary) renderSessionSummary();
    updatePin();
    if (pendingSessionResults) loadResultsForOpenedSession();
    resetZoom();
    renderSavedSegments();
    const readingReference = readReference(preloaded);
    finishLoading();
    const referenceGeneration = loadGeneration;
    await readingReference;
    return ready && loadGeneration === referenceGeneration;
  } catch (error) {
    if (token === loadGeneration) {
      message(error.message);
      if (pendingSessionResults) loadResultsForOpenedSession();
    }
  } finally {
    finishLoading();
  }
}
async function readReference(preloaded) {
  if (!ready) return;
  const token = ++loadGeneration;
  const chosen = reference;
  const reading = chosen && (preloaded?.chosen === chosen ? preloaded.reading : readReferenceTelemetry(chosen));
  const finishLoading = reading ? beginLoad('reference-lap','Loading reference telemetry','viewer') : undefined;
  if (!reading && activeLoads.delete('reference-lap')) renderLoadingScreen();
  const redrawPrimary = Boolean(secondary) || !$('charts').childElementCount;
  referenceLoading = Boolean(chosen);
  secondary = null;
  renderLoadedSessions();
  if (redrawPrimary) {
    buildCharts();
    buildChannels();
  } else {
    updateActiveLapComparison();
  }
  updateContext();
  message();
  if (!reading) return;
  try {
    const {channels, error} = await reading;
    if (token !== loadGeneration) return;
    if (error) throw error;
    applyReferenceTelemetry(prepare(chosen.lap, channels));
  } catch (error) {
    if (token === loadGeneration) message(error.message);
  } finally {
    finishLoading?.();
    if (token === loadGeneration && referenceLoading) {
      referenceLoading = false;
      updateActiveLapComparison();
    }
  }
}

function applyReferenceTelemetry(prepared) {
  secondary = prepared;
  referenceLoading = false;
  renderLoadedSessions();
  buildCharts();
  buildChannels();
  message(referenceAlignmentMessage());
}

function lowerBound(values, x) {
  let low = 0, high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid] < x) low = mid + 1; else high = mid;
  }
  return low;
}
function interpolate(xs, ys, x) {
  const i = lowerBound(xs, x);
  if (!xs.length) return NaN;
  if (i === 0) return ys[0];
  if (i === xs.length) return ys.at(-1);
  const fraction = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return ys[i - 1] + fraction * (ys[i] - ys[i - 1]);
}
function prepare(l, channels) {
  for (const channel of Object.values(channels)) {
    channel.times = channel.rate
      ? channel.rows.map((_, i) => channel.origin + i / channel.rate)
      : channel.rows.map(row => row[0]);
  }
  const distanceChannel = channels['Lap Dist'];
  const boundaryWrapped = l.kind === 'complete' || l.kind === 'in-lap';
  const times = [], distances = [];
  for (let i = 0; i < (distanceChannel?.rows.length || 0); i++) {
    const t = distanceChannel.times[i], value = distanceChannel.rows[i][distanceChannel.rate ? 0 : 1];
    if (t < l.start - 1e-6 || t >= l.end - 1e-6 || value === null) continue;
    if (boundaryWrapped && t - l.start < .4 && value > 1000) continue;
    if (boundaryWrapped && l.end - t < .4 && value < 100 && distances.at(-1) > 1000) continue;
    times.push(t);
    distances.push(Math.max(value, distances.at(-1) ?? value));
  }
  const useDistance = distances.length > 1 && distances.at(-1) - distances[0] > 10;
  if (useDistance && l.kind === 'complete') {
    if (times[0] > l.start + 1e-6) { times.unshift(l.start); distances.unshift(0); }
    else distances[0] = 0;
    const length = distances.at(-1) + Math.max(0, l.end - times.at(-1)) * Math.max(0, (sample(channels['Ground Speed'], l.end)?.[0] || 0) / 3.6);
    times.push(l.end);
    distances.push(length);
  }
  const distanceAt = t => useDistance ? interpolate(times, distances, t) : t - l.start;
  const timeAt = x => useDistance ? interpolate(distances, times, x) : l.start + x;
  const extent = useDistance ? [distances[0], distances.at(-1)] : [0, l.end - l.start];
  return {lap:l, channels, extent, distanceAt, timeAt, useDistance};
}
function sample(channel, time) {
  if (!channel?.times.length || !Number.isFinite(time)) return null;
  const i = lowerBound(channel.times, time);
  if (!channel.rate) return (channel.rows[i]?.[0] === time ? channel.rows[i] : channel.rows[i - 1])?.slice(1) || null;
  const index = i === 0 ? i : i === channel.times.length || time - channel.times[i-1] <= channel.times[i] - time ? i-1 : i;
  return channel.rows[index];
}
function inExtent(data, x) { return x >= data.extent[0] && x <= data.extent[1]; }
function usesDistanceAxis() { return graphAxis === 'distance' && primary?.useDistance !== false; }
function graphPosition(data, time) { return usesDistanceAxis() ? data.distanceAt(time) : time - data.lap.start; }
function graphTime(data, position) { return usesDistanceAxis() ? data.timeAt(position) : data.lap.start + position; }
function graphExtent(data) { return usesDistanceAxis() ? data.extent : [0, data.lap.end - data.lap.start]; }
function inGraphExtent(data, position) {
  return usesDistanceAxis() ? data.useDistance && inExtent(data, position)
    : position >= 0 && position <= data.lap.end - data.lap.start;
}
function referenceAlignmentMessage() {
  if (!secondary || !$('show-track-reference').checked || secondary.useDistance && primary?.useDistance) return '';
  return usesDistanceAxis() ? 'Reference distance is unavailable. Choose Time to compare the traces.'
    : 'Distance Delta requires lap-distance data for both laps.';
}
function tyreTemperatureOptions() {
  const options = Object.entries(tyreChannels);
  if (!isEvoWorkspace() || !primary) return options;
  const comparison = visibleReferenceLap();
  return options.filter(([name]) => graphHasLapData(primary,name) || graphHasLapData(comparison,name));
}
function tyreName() {
  const preferred = viewChannelSetting('tyres') || 'TyresTempCentre';
  if (!isEvoWorkspace() || !primary) return preferred;
  const options = tyreTemperatureOptions();
  return options.some(([name]) => name === preferred) ? preferred : options[0]?.[0] ?? 'TyresTempCentre';
}
const metricUnits = {speed:'metric',distance:'metric',temperature:'metric',pressure:'metric',fuel:'metric'};
const imperialUnits = Object.fromEntries(Object.keys(metricUnits).map(key => [key,'imperial']));
const unitPresets = {metricPsi:{...metricUnits,pressure:'imperial'},metric:metricUnits,imperial:imperialUnits};
const unitOptions = [...document.querySelectorAll('[data-measurement-unit]')];
const usingImperial = key => (settings.measurementUnits?.[key] ?? unitPresets.metricPsi[key]) === 'imperial';

function turboPressureReference() {
  return settings.turboPressureReference ?? 'gauge';
}

function unitConversion(name, unit) {
  const normalized = unit?.trim().toLowerCase();
  if (/ride[\s_-]*heights?/i.test(name) && (normalized === 'm' || normalized === 'mm')) {
    return ['mm', normalized === 'm' ? 1000 : 1];
  }
  if (['km/h','kph','kmh','mph'].includes(normalized)) {
    const mph = usingImperial('speed');
    return [mph ? 'mph' : 'km/h', normalized === 'mph' ? (mph ? 1 : 1.609344) : (mph ? 1 / 1.609344 : 1)];
  }
  if (['m','km','ft','mi'].includes(normalized)) {
    const imperial = usingImperial('distance');
    const long = normalized === 'km' || normalized === 'mi';
    const factor = long ? 1.609344 : .3048;
    const sourceImperial = normalized === 'ft' || normalized === 'mi';
    return [imperial ? (long ? 'mi' : 'ft') : (long ? 'km' : 'm'),
      sourceImperial === imperial ? 1 : imperial ? 1 / factor : factor];
  }
  if (['c','°c','degc','f','°f','degf'].includes(normalized)) {
    const fahrenheit = usingImperial('temperature');
    const sourceFahrenheit = ['f','°f','degf'].includes(normalized);
    return fahrenheit === sourceFahrenheit ? [fahrenheit ? '°F' : '°C',1] :
      fahrenheit ? ['°F',1.8,32] : ['°C',1 / 1.8,-32 / 1.8];
  }
  if (['TyresPressure','Turbo Boost Pressure'].includes(name) && ['pa','kpa','psi'].includes(normalized)) {
    const psi = usingImperial('pressure');
    const toKpa = normalized === 'pa' ? .001 : normalized === 'psi' ? 6.894757293168 : 1;
    const gauge = name === 'Turbo Boost Pressure' && turboPressureReference() === 'gauge';
    const unit = (psi ? 'psi' : 'kPa') + (gauge ? ' gauge' : '');
    return [unit,psi ? toKpa / 6.894757293168 : toKpa,
      gauge ? -101.325 / (psi ? 6.894757293168 : 1) : 0];
  }
  if (['l','litre','litres','liter','liters','us gal','gal'].includes(normalized)) {
    const gallons = usingImperial('fuel');
    const sourceGallons = normalized.endsWith('gal');
    return [gallons ? 'US gal' : 'L',sourceGallons === gallons ? 1 : gallons ? 1 / 3.785411784 : 3.785411784];
  }
  return [unit || '',1];
}
function displayUnit(name, unit) {
  return unitConversion(name,unit)[0];
}
function convert(name, value, unit) {
  if (!Number.isFinite(value)) return value;
  const [,factor,offset = 0] = unitConversion(name,unit);
  return value * factor + offset;
}
function measurement(value, unit, digits) {
  return number(convert('',value,unit),digits) + ' ' + displayUnit('',unit);
}
function temperatureInputValue(celsius) {
  return Number.isFinite(celsius) ? Number(convert('',celsius,'°C').toFixed(6)) : '';
}
function temperatureSettingValue(value) {
  return usingImperial('temperature') ? (value - 32) / 1.8 : value;
}
function refreshUnitFields() {
  $('turbo-pressure-reference').value = turboPressureReference();
  for (const input of unitOptions) input.value = usingImperial(input.dataset.measurementUnit) ? 'imperial' : 'metric';
  $('unit-preset').value = Object.keys(unitPresets).find(preset =>
    unitOptions.every(input => unitPresets[preset][input.dataset.measurementUnit] === input.value)) ?? 'custom';
  const unit = displayUnit('','°C');
  for (const text of document.querySelectorAll('[data-temperature-unit]')) text.textContent = unit;
  renderTemperatureThresholdRows(isEvoSettingsPanel());
  for (const input of document.querySelectorAll('[data-hot-temperature]')) {
    input.value = temperatureInputValue(hotTemperature(input.dataset.carClass,input.dataset.hotTemperature,isEvoSettingsPanel()));
    input.setAttribute('aria-label',input.dataset.temperatureLabel + ' (' + unit + ')');
  }
}
function applyMeasurementUnits(units) {
  save({measurementUnits:units});
  refreshMeasurementDisplays();
}
function refreshMeasurementDisplays() {
  refreshUnitFields();
  popoutWindows.get('events')?.document.querySelector('.live-event-catalogue')?.refreshTemperatureUnit?.();
  renderLibrary();
  renderSessionSummary();
  if (ready) {
    const column = graphScrollContainer();
    const scrollTop = column.scrollTop;
    buildCharts();
    column.scrollTop = scrollTop;
    buildChannels();
  }
}
$('turbo-pressure-reference').onchange = event => {
  save({turboPressureReference:event.target.value});
  refreshMeasurementDisplays();
};
$('unit-preset').onchange = event => applyMeasurementUnits(unitPresets[event.target.value]);
for (const input of unitOptions) input.onchange = () => applyMeasurementUnits(
  Object.fromEntries(unitOptions.map(field => [field.dataset.measurementUnit,field.value])));

const wholeNumberTelemetry = new Set([
  'Brakes Temp', 'frontBrakes', 'rearBrakes', 'tyres', ...Object.keys(tyreChannels),
  'Steering Pos', 'Throttle Pos', 'Brake Pos', 'Clutch RPM', 'Engine Max RPM'
]);
function isEvoSettingsPanel() {
  return $('settings-tab-evo').getAttribute('aria-selected') === 'true';
}
function telemetryDisplaySetting(key, evo = Boolean(selected?.evoId)) {
  return settings[evo ? 'evo'+key[0].toUpperCase()+key.slice(1) : key] ?? {};
}

function telemetryDecimalPlaces(key, fallback = 1, overrides = telemetryDisplaySetting('telemetryDecimals')) {
  if (key === 'Engine RPM' || key === 'Gear') return 0;
  const places = overrides?.[key] ??
    (Object.hasOwn(tyreChannels, key) ? overrides?.tyres : undefined);
  if (Number.isInteger(places) && places >= 0 && places <= 6) return places;
  if (['FrontRideHeight','FrontWingHeight','RearRideHeight','RideHeights'].includes(key)) return 2;
  if (/height/i.test(key)) return 5;
  if (key === 'Fuel Level' || key === 'Brake Thickness' || /^G Force\b/i.test(key)) return 2;
  return wholeNumberTelemetry.has(key) ? 0 : fallback;
}
function summaryDecimalDefault(key) {
  return ['virtualEnergy', 'Fuel Level', 'absActiveTime', 'tcActiveTime'].includes(key) ? 2 : 1;
}
function valueLabel(name, value, sourceUnit, conversion, places) {
  if (value === null || value === undefined) return '—';
  if (name === 'Gear') return value === 0 ? 'N' : value === -1 ? 'R' : String(value);
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  const [unit, factor, offset = 0] = conversion ?? unitConversion(name, sourceUnit);
  const converted = Number.isFinite(value) ? value * factor + offset : value;
  const formatted = typeof value === 'number' ? number(converted, places ?? telemetryDecimalPlaces(name)) : String(value);
  return formatted + (unit ? ' ' + unit : '');
}
function readings(data, name, stacked = false, widths, hiddenWheels) {
  const channel = data?.channels[name];
  const values = data && inGraphExtent(data, cursor) ?
    sample(channel,data === primary ? playTime : graphTime(data,cursor)) : null;
  if (!values && !widths) return '—';
  const components = widths ?? values;
  const formatted = components.flatMap((_, index) => {
    if (hiddenWheels?.has(index)) return [];
    const label = valueLabel(name, values?.[index], channel?.unit);
    const reading = widths ? label.padStart(widths[index], '\u00a0') : label;
    return components.length === 4 ? wheels[index] + ' ' + reading : reading;
  });
  return formatted.join(stacked ? '\n' : widths ? ' / ' : '  /  ') || '—';
}
function chartReadingLayout(data, name) {
  const channel = data?.channels[name];
  const offset = channel?.rate ? 0 : 1;
  const count = Math.max(1, (channel?.rows[0]?.length ?? offset) - offset);
  const widths = Array(count).fill(1);
  const conversion = unitConversion(name, channel?.unit);
  const places = telemetryDecimalPlaces(name);
  for (const row of channel?.rows ?? []) {
    for (let index = 0; index < count; index++) {
      widths[index] = Math.max(widths[index], valueLabel(name, row[index + offset], channel.unit, conversion, places).length);
    }
  }
  return {widths, length:widths.reduce((total, width) => total + width, 0)
    + (count === 4 ? 4 * 3 : 0) + (count - 1) * 3};
}
function delta(x) {
  if (!primary?.useDistance || !secondary?.useDistance || !inExtent(primary,x) || !inExtent(secondary,x)) return NaN;
  return primary.timeAt(x) - primary.lap.start - (secondary.timeAt(x) - secondary.lap.start);
}
function deltaTitle() { return usesDistanceAxis() ? 'Time Delta' : 'Distance Delta'; }
function canPlotDelta() { return Boolean(primary?.useDistance && secondary?.useDistance); }
function graphDelta(position) {
  if (usesDistanceAxis()) return delta(position);
  if (!canPlotDelta() || !inGraphExtent(primary, position) || !inGraphExtent(secondary, position)) return NaN;
  const loadedDistance = primary.distanceAt(graphTime(primary, position));
  const referenceDistance = secondary.distanceAt(graphTime(secondary, position));
  return convert('', referenceDistance - loadedDistance, 'm');
}
function graphDeltaLabel(value) {
  if (usesDistanceAxis()) return timeGapLabel(value);
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return (rounded > 0 ? '+' : '') + number(rounded, 1) + ' ' + displayUnit('', 'm');
}
const inCarSettings = [
  ['TCLevel', 'TC 1 · Level'], ['TCCut', 'TC 2 · Cut'], ['TCSlipAngle', 'TC 3 · Slip Angle'],
  ['ABSLevel', 'ABS Level'], ['Brake Bias Rear', 'Brake Bias (F:R)'],
  ['Brake Migration', 'Brake Migration'], ['FuelMixtureMap', 'Fuel Mixture Map']
];
const hypercarSetupOptions = [
  ['VM_REGEN_LEVEL', 'Regen Level'],
  ['VM_ELECTRIC_MOTOR_MAP', 'Electric Motor Map'],
  ['VM_ENGINE_BRAKEMAP', 'Engine Braking Map']
];
const defaultTelemetryNames = new Map([
  ...chartSpecs.map(([label, key]) => [key, label]),
  ...Object.entries(tyreChannels),
  ...inCarSettings, ...hypercarSetupOptions,
  ['G Force Lat', 'G Force Lateral (Side-to-Side)'],
  ['G Force Long', 'G Force Longitudinal (Acceleration and Braking)'],
  ['G Force Vert', 'G Force Vertical (Bumps, Kerbs, etc)'],
  ['SoC', 'State of Charge'],
  ['Susp Pos', 'Suspension Position'],
  ['Front3rdDeflection', 'Front Third-Element Deflection'],
  ['Rear3rdDeflection', 'Rear Third-Element Deflection'],
  ['virtualEnergy', 'Virtual Energy Usage per Lap']
]);
const evoAeroHeightNames = new Map(Array.from({length:4},(_, index) =>
  ['AERO_HEIGHT' + index,'Aero Height ' + index]));
function telemetryName(key, fallback = defaultTelemetryNames.get(key) ?? key, evo = Boolean(selected?.evoId)) {
  const names = telemetryDisplaySetting('telemetryNames',evo);
  return Object.hasOwn(names,key) ? names[key] : (evo ? evoAeroHeightNames.get(key) : undefined) ?? fallback;
}
function telemetryGraphName(key, fallback, evo = isEvoWorkspace()) {
  if (key !== 'tyres') return telemetryName(key, fallback, evo);
  const channel = evo === isEvoWorkspace() ? tyreName() : viewChannelSetting('tyres',evo) || 'TyresTempCentre';
  const defaultTitle = ['TyresRubberTemp', 'TyresRimTemp'].includes(channel) ? tyreChannels[channel] : fallback;
  return telemetryName(channel, telemetryName(key, defaultTitle, evo), evo);
}
const summaryChannelKeys = {
  oil:'Engine Oil Temp', water:'Engine Water Temp',
  air:'Ambient Temperature', track:'Track Temperature'
};
const evoConditionSources = {air:'AIR_TEMP', track:'ROAD_TEMP'};
const defaultHiddenSummary = ['air', 'track'];
function hiddenSummaryChannels(evo = isEvoWorkspace()) {
  const hidden = new Set(viewChannelSetting('hiddenSummary',evo) ?? defaultHiddenSummary);
  if (hidden.delete('brakes')) {
    hidden.add('frontBrakes');
    hidden.add('rearBrakes');
  }
  return hidden;
}
function orderSummaryOptions(options, keyOf, evo = isEvoWorkspace()) {
  const ranks = new Map((viewChannelSetting('summaryChannelOrder',evo) ?? []).map((key, index) => [key, index]));
  return options.sort((a, b) => (ranks.get(keyOf(a)) ?? Infinity) - (ranks.get(keyOf(b)) ?? Infinity));
}
const summaryTemperaturePairs = [
  {setting:'mergeSummaryBrakes', key:'mergedBrakes', channels:['frontBrakes','rearBrakes'],
    label:'Front and Rear Brake Temperatures', names:['Front','Rear']},
  {setting:'mergeSummaryEngineTemperatures', key:'mergedEngineTemperatures', channels:['oil','water'],
    label:'Engine Oil and Water Temperatures', names:['Oil','Water']}
];
const summaryTemperatureOptions = [
  ['tyres', 'Hottest Tyre Temperature'], ['frontBrakes', 'Front Brake Temperature'],
  ['rearBrakes', 'Rear Brake Temperature'], ['oil', 'Engine Oil Temperature'],
  ['water', 'Engine Water Temperature'], ['air', 'Air temperature'], ['track', 'Track temperature']
];
const defaultSummaryChannels = new Set([
  'TyresTempCentre', 'Brakes Temp', 'Engine Oil Temp', 'Engine Water Temp',
  'Ambient Temperature', 'Track Temperature', 'Virtual Energy'
]);
const derivedSummaryChannels = new Map([
  ['finishSpeed', ['Ground Speed', 'Speed at the Finish Line']],
  ...wheels.map((wheel, index) => ['finishPressure' + wheel, ['TyresPressure', wheel + ' Peak Tyre Pressure', index]]),
  ['absActiveTime', ['ABS', 'ABS Time Active']],
  ['tcActiveTime', ['TC', 'TC Time Active']]
]);
function availableSummaryChannels(names) {
  const channels = new Set(names);
  for (const [key, [source]] of derivedSummaryChannels) {
    if (channels.has(source)) channels.add(key);
  }
  return [...channels];
}
let extraSummary = {};

function extraSummaryOptions(session) {
  const chosen = new Set(viewChannelSetting('extraSummaryChannels'));
  const names = availableSummaryChannels(session?.summaryChannels ?? []).filter(name => chosen.has(name) && !defaultSummaryChannels.has(name));
  const fetched = [...new Set(names.filter(name => name !== 'Ground Speed')
    .map(name => derivedSummaryChannels.get(name)?.[0] ?? name))];
  const key = fetched.length ? JSON.stringify([session.path, session.laps.at(-1)?.end, fetched]) : '';
  if (!key) extraSummary = {};
  else if (extraSummary.key !== key) {
    const request = {key};
    extraSummary = request;
    lmu.summaryChannels(session.path, fetched).then(data => {
      if (extraSummary !== request) return;
      request.data = data;
      renderSessionSummary();
    }).catch(error => {
      if (extraSummary !== request) return;
      notifySystem(error.message, {error:true});
    });
  }
  return names.map(name => {
    if (name === 'Ground Speed') {
      const values = Object.fromEntries(session.laps.map(lap => [lap.id, convert('Ground Speed',lap.topSpeed,'km/h')]));
      return [name, extraSummaryName(name), displayUnit('Ground Speed','km/h'), values];
    }
    const derived = derivedSummaryChannels.get(name);
    if (derived) {
      const [source, label, wheel] = derived;
      const channel = extraSummary.data?.[source];
      const isActivation = source === 'ABS' || source === 'TC';
      const readings = isActivation ? channel?.activeSeconds : wheel === undefined ? channel?.values : channel?.wheelValues?.[wheel];
      const unit = isActivation ? 's' : displayUnit(source, channel?.unit);
      const values = Object.fromEntries(Object.entries(readings ?? {}).map(([id, value]) =>
        [id, convert(source, value, channel.unit)]));
      return [name, label, unit, values];
    }
    const channel = extraSummary.data?.[name];
    const values = Object.fromEntries(Object.entries(channel?.values ?? {}).map(([id, value]) =>
      [id, convert(name, value, channel.unit)]));
    return [name, extraSummaryName(name), displayUnit(name, channel?.unit), values];
  });
}

function extraSummaryName(name, evo = Boolean(selected?.evoId)) {
  if (name === 'TyresPressure') return telemetryName(name, 'Peak Tyre Pressure', evo);
  if (name === 'Engine RPM') return telemetryName(name, 'PRM peak', evo);
  if (name === 'Ground Speed') return telemetryName(name, 'Top Speed', evo);
  if (derivedSummaryChannels.has(name)) {
    const [source, label, wheel] = derivedSummaryChannels.get(name);
    const channel = telemetryName(source, '', evo);
    if (!channel) return label;
    if (wheel !== undefined) return wheels[wheel] + ' ' + channel + ' Peak';
    return channel + (name === 'finishSpeed' ? ' at the Finish Line' : ' Time Active');
  }
  return name === 'Fuel Level' ? telemetryName(name, 'Fuel Used per Lap', evo) : telemetryName(name,undefined,evo);
}

const evoStandardSummary = [
  ['tyres','Hottest Tyre Temperature',['C_SURF_TEMP_LF','C_SURF_TEMP_RF','C_SURF_TEMP_LR','C_SURF_TEMP_RR'],'peak'],
  ['frontBrakes','Front Brake Temperature',['BRAKE_TEMP_LF','BRAKE_TEMP_RF'],'peak'],
  ['rearBrakes','Rear Brake Temperature',['BRAKE_TEMP_LR','BRAKE_TEMP_RR'],'peak'],
  ['air','Air temperature',['AIR_TEMP'],'finish'],
  ['track','Track temperature',['ROAD_TEMP'],'finish'],
  ['Ground Speed','Top Speed',['SPEED','Speed'],'peak'],
  ['Fuel Level','Fuel Used per Lap',['FUEL'],'used']
];
let evoSummaryRead;

function evoSummaryOptions(session) {
  const names = new Set(session?.evoChannelNames ?? (session
    ? [] : evoEntries.filter(entry => entry.kind === 'recording').flatMap(entry => entry.channelNames ?? [])));
  const options = evoStandardSummary.map(([key,label,sources,metric]) =>
    [key,label,sources.filter(name => names.has(name)),metric]).filter(([, ,sources]) => sources.length);
  const represented = new Set(options.flatMap(([, ,sources]) => sources));
  const chosen = new Set(viewChannelSetting('extraSummaryChannels',true));
  for (const source of [...names].sort((a,b) => a.localeCompare(b))) {
    if (represented.has(source) || source === 'LAP_BEACON') continue;
    const key = evoChannelKey(source);
    const label = telemetryName(key,key,true);
    options.push([key,label,[source],undefined,chosen.has(key)]);
  }
  return options;
}

function evoSummaryCharts(session,hidden) {
  if (!session?.evoId) return [];
  const options = evoSummaryOptions(session).filter(([key, , , ,enabled]) => enabled ?? !hidden.has(key));
  const sources = [...new Set([...options.flatMap(([, ,channels]) => channels), ...Object.values(evoConditionSources)])].sort();
  const key = JSON.stringify([session.evoId,sources]);
  if (evoSummaryRead?.key !== key) {
    const request = {key, id:session.evoId};
    evoSummaryRead = request;
    lmu.evoSummary(session.evoId,sources).then(data => {
      if (evoSummaryRead !== request) return;
      request.data = data;
      if (selected?.evoId === session.evoId && isEvoWorkspace()) renderSessionSummary();
    }).catch(error => {
      if (evoSummaryRead === request && selected === session && isEvoWorkspace()) {
        notifySystem(error.message,{error:true});
      }
    });
  }
  const data = evoSummaryRead.data ?? {};
  return options.map(([key,label,channels,metric]) => {
    const readings = channels.map(name => data[name]).filter(item => item?.laps);
    const channelUnit = readings[0]?.unit;
    const heat = /^(c|°c|f|°f|k)$/i.test(channelUnit?.trim());
    const speed = key === 'Ground Speed' && channelUnit === 'm/s';
    const unit = speed ? 'km/h' : heat && /^c$/i.test(channelUnit) ? '°C' : channelUnit;
    const field = metric ?? (heat || key === 'Engine RPM' || key.startsWith('TYRE_PRESS_') ? 'peak' : 'finish');
    const values = {};
    for (const {laps} of readings) {
      for (const [id,lap] of Object.entries(laps)) {
        if (!Number.isFinite(lap?.[field])) continue;
        const value = convert(key,lap[field] * (speed ? 3.6 : 1),unit);
        if (!(id in values) || value > values[id]) values[id] = value;
      }
    }
    return [key,label,displayUnit(key,unit),values];
  });
}

const summaryChartColours = {
  tyres: '#f7d27a',
  frontBrakes: '#ffac76',
  rearBrakes: '#67d8ed',
  oil: '#eaa8ed',
  water: '#8dbdff',
  air: '#9adac9',
  track: '#c6b7ff',
  virtualEnergy: '#c6f36c'
};
const lightSummaryChartColours = {
  tyres:'#8a600b', frontBrakes:'#a74620', rearBrakes:'#1c7182', oil:'#873c8d',
  water:'#245dab', air:'#227867', track:'#6553a5', virtualEnergy:'#4b6f0c'
};
function summaryChannelColour(channel, evo = isEvoWorkspace()) {
  const colours = lightGraphBackground ? lightSummaryChartColours : summaryChartColours;
  return graphColor('summary:' + channel, colours[channel] ?? graphColor(channel,undefined,evo),evo);
}
function attachChartResize(handle, getSize, setSize, persist, reset, axis = 'y') {
  const horizontal = axis === 'x';
  const pointerPosition = event => horizontal ? event.clientX : event.clientY;
  const decrease = horizontal ? 'ArrowLeft' : 'ArrowUp';
  const increase = horizontal ? 'ArrowRight' : 'ArrowDown';
  handle.dataset.tooltipDefault = '';
  handle.dataset.tooltipAtPointer = '';
  handle.dataset.tooltip = handle.matches('#event-results-resize,#viewer-divider,#telemetry-divider')
    ? 'Double-click to reset split' : 'Double-click to restore default size';
  handle.addEventListener('dblclick', reset);
  let drag;
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = {pointerId:event.pointerId, position:pointerPosition(event), size:getSize()};
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.pointerId === event.pointerId) setSize(drag.size + pointerPosition(event) - drag.position);
  });
  handle.addEventListener('lostpointercapture', event => {
    if (drag?.pointerId !== event.pointerId) return;
    if (getSize() !== drag.size) persist?.();
    drag = null;
  });
  handle.addEventListener('keydown', event => {
    if (event.key !== decrease && event.key !== increase) return;
    event.preventDefault();
    setSize(getSize() + (event.key === increase ? 15 : -15));
    persist?.();
  });
}

const summaryPlots = new Map();
let summaryPlotObserver;
function observeSummaryPlots() {
  summaryPlotObserver?.disconnect();
  const owner = $('session-charts').ownerDocument.defaultView;
  summaryPlotObserver = new owner.ResizeObserver(entries => {
    for (const {target} of entries) summaryPlots.get(target)?.();
  });
  for (const canvas of summaryPlots.keys()) summaryPlotObserver.observe(canvas);
}
function redrawSummaryPlots() {
  for (const redraw of summaryPlots.values()) redraw();
}

let summaryJumpRequest = 0;
function summaryPointSample(key, point, value, data, lastLap) {
  const derived = derivedSummaryChannels.get(key);
  const name = derived?.[0] ?? ({
    tyres:'TyresTempCentre', frontBrakes:'Brakes Temp', rearBrakes:'Brakes Temp',
    virtualEnergy:'Virtual Energy', ...summaryChannelKeys
  })[key] ?? key;
  const channel = data.channels[name];
  if (!channel?.times.length) return {name};
  const {start,end} = point;
  if (key === 'virtualEnergy' || key === 'Fuel Level') return {name,time:end};
  const activation = key === 'absActiveTime' || key === 'tcActiveTime';
  if (activation && value === 0) return {name,time:end};
  const speedPeak = key === 'Ground Speed';
  const temperature = summaryTemperatureOptions.some(([channelKey]) => channelKey === key);
  const peak = temperature || speedPeak || name === 'Engine RPM' || name === 'TyresPressure' ||
    /^(c|°c|f|°f|k)$/i.test(channel.unit?.trim());
  const columns = derived?.[2] !== undefined ? [derived[2]] :
    key === 'frontBrakes' ? [0,1] : key === 'rearBrakes' ? [2,3] : undefined;
  const unit = temperature ? '°C' : speedPeak ? 'km/h' : channel.unit;
  const {times,rows,rate} = channel;
  const components = columns ?? Array.from({length:rows[0].length - (rate ? 0 : 1)}, (_,index) => index);
  const first = lowerBound(times,start - 1e-6);
  const from = rate || times[first] === start ? first : Math.max(0,first - 1);
  const until = lowerBound(times,rate && lastLap && !speedPeak ? end + 1e-6 : end - (rate ? 1e-6 : 0));
  let match;
  for (let i = from; i < until; i++) {
    const readings = rate ? rows[i] : rows[i].slice(1);
    const time = Math.max(start,Math.min(end,times[i]));
    if (activation) {
      if (Number(readings[0]) === 1) return {name,time};
      continue;
    }
    const component = components.reduce((best,index) => {
      const reading = readings[index];
      return (Number.isFinite(reading) || typeof reading === 'boolean') &&
        (best === undefined || reading > readings[best]) ? index : best;
    }, undefined);
    if (component === undefined) continue;
    const shown = convert(name,Number(readings[component]),unit);
    if (Math.abs(shown - value) > 1e-7 * Math.max(1,Math.abs(value))) continue;
    match = {name,time,component};
    if (peak) return match;
  }
  return match ?? {name};
}

async function openSummaryPoint(session, point, key, value, fromComparison = false) {
  if (selected !== session && !fromComparison) return;
  const request = ++summaryJumpRequest;
  if (selected?.path !== session.path) {
    const previous = selected && lap ? {path:selected.path,lapId:lap.id} : null;
    if (session.imported) session = {...session,laps:[point],best:point.time};
    await openSession(session,point,undefined,previous);
  } else {
    session = selected;
    point = session.laps.find(item => item.id === point.id);
    if (!point) return;
    if (lap?.id !== point.id) await selectLap(point);
    else if (!ready) await readPrimary();
  }
  if (request !== summaryJumpRequest || selected !== session || lap !== point || !ready || view !== 'viewer') return;
  const {name,time,component} = summaryPointSample(key,point,value,primary,session.laps.at(-1) === point);
  if (!Number.isFinite(time)) {
    if (summaryDialog.open) summaryDialog.close();
    message('The recorded sample for this point could not be found.');
    return;
  }
  const graph = name === tyreName() ? 'tyres' : name;
  revealTelemetryGraph(graph);
  let row = chartRows.find(item => item.key === graph);
  if (row?.hiddenWheels?.delete(component)) {
    buildCharts();
    row = chartRows.find(item => item.key === graph);
  }
  if (summaryDialog.open) summaryDialog.close();
  const popup = popoutWindows.get('graphs');
  if (popup) focusPanelPopout('graphs',popup);
  else if (summaryPanel.ownerDocument !== document) focusPanelPopout('main',window);
  if (row) scrollToTelemetryGraph(row);
  stop();
  selection = null;
  const position = graphPosition(primary,time);
  if (position < range[0] || position > range[1]) resetZoom();
  setTime(time);
  pinned = true;
  pinnedGraph = graph;
  updatePin();
  flashSummaryCursor();
}

function revealTelemetryGraph(graph) {
  const hiddenGraphs = new Set(viewChannelSetting('hiddenGraphs') ?? defaultHiddenGraphs);
  const extraGraphChannels = new Set(viewChannelSetting('extraGraphChannels'));
  const changedVisibility = hiddenGraphs.delete(graph);
  const added = !builtInGraphKeys.has(graph) && !extraGraphChannels.has(graph);
  if (added) extraGraphChannels.add(graph);
  if (added || changedVisibility) {
    save({hiddenGraphs:[...hiddenGraphs],extraGraphChannels:[...extraGraphChannels]});
    buildCharts();
  }
}

function scrollToTelemetryGraph(row) {
  const scroller = graphScrollContainer();
  scroller.scrollTop += row.canvas.closest('.chart').getBoundingClientRect().top -
    scroller.getBoundingClientRect().top - scroller.clientTop;
}

function summaryChart(key, label, unit, readings, endpoints, secondReadings) {
  const section = node('div', null, 'summary-chart');
  const pair = summaryTemperaturePairs.find(pair => pair.key === key);
  const [firstKey,secondKey] = pair?.channels ?? [key];
  const isUsage = key === 'virtualEnergy' || key === 'Fuel Level';
  const colour = summaryChannelColour(firstKey);
  section.style.setProperty('--summary-chart-colour', colour);
  const format = (value, channel = firstKey) => Number.isFinite(value)
    ? number(value, telemetryDecimalPlaces(summaryChannelKeys[channel] ?? channel, summaryDecimalDefault(channel))) + (unit ? ' ' + unit : '')
    : '—';
  const heading = node('strong', label);
  const plot = node('div', null, 'summary-chart-body');
  section.append(node('div', null, 'summary-chart-header'), plot);
  section.firstElementChild.append(heading);
  const secondColour = pair && summaryChannelColour(secondKey);
  if (pair) {
    const legend = node('span', undefined, 'summary-pair-legend');
    pair.names.forEach((name,index) => {
      const item = node('span',name);
      item.style.color = index === 0 ? colour : secondColour;
      legend.append(item);
    });
    section.firstElementChild.append(legend);
  }


  const session = selected;
  let points = (session?.laps ?? [])
    .filter(lap => session.evoId ? lap.kind === 'complete' : lap.kind !== 'partial')
    .map(lap => ({
      lap,
      lapNumber: lap.number,
      label: lap.number == null ? 'Opening segment' : 'Lap ' + lap.number,
      value: readings?.[lap.id],
      second: secondReadings?.[lap.id]
    }));
  if (isUsage && !session?.evoId) {
    points = points.filter(point => Number.isFinite(point.value)).sort((a, b) => a.lapNumber - b.lapNumber);
  }
  const temperatureClass = selected?.evoId
    ? evoTemperatureClassKey(evoDisplayClass(selected.evoClass,selected.car)) : selected?.carClass;
  const thresholdFor = channel => convert('',hotTemperature(temperatureClass,
    ['frontBrakes','rearBrakes'].includes(channel) ? 'brakes' : channel),'°C');
  const threshold = thresholdFor(firstKey);
  const secondThreshold = pair ? thresholdFor(secondKey) : undefined;
  const isHot = (value, limit) => Number.isFinite(limit) && Number.isFinite(value) && value >= limit;
  const series = (pair
    ? [['value',firstKey,colour,threshold],['second',secondKey,secondColour,secondThreshold]]
    : [['value',firstKey,colour,threshold]]).map(([field,channel,traceColour,limit],index) => {
    const badge = node('span', '', 'summary-chart-readout');
    badge.style.setProperty('--summary-chart-colour', traceColour);
    const name = pair ? pair.names[index] + ' ' : '';
    const describe = point => point.label + ' · ' + name + format(point[field],channel);
    const characters = points.reduce((width, point) => Math.max(width, describe(point).length), 0);
    badge.style.width = 'calc(' + characters + 'ch + 12px)';
    return {field,channel,traceColour,limit,badge,describe};
  });
  const firstValues = points.map(point => point.value).filter(Number.isFinite);
  const secondValues = points.map(point => point.second).filter(Number.isFinite);
  const values = firstValues.concat(secondValues);

  if (values.length) {
    const canvas = node('canvas', null, 'summary-chart-plot');
    canvas.tabIndex = 0;
    canvas.dataset.tooltip = 'Click a dot to lock the telemetry cursor.';
    canvas.setAttribute('aria-label', label + ' by lap. Use Left and Right to select a lap' +
      (pair ? ', Up and Down to select a trace' : '') + '. Press Enter to lock the telemetry cursor.');
    plot.append(canvas);
    const ctx = canvas.getContext('2d');
    const min = Math.min(...values);
    const max = Math.max(...values);
    const peakIndex = points.findIndex(point => point.value === max || point.second === max);
    const span = max - min;
    const warningRadius = 4;
    const peakRingRadius = warningRadius + 2;
    const inset = peakRingRadius + 2;
    let width = 0, height = 0, cornerInset = 0, traceInset = inset;
    const x = index => points.length === 1 ? width / 2 :
      traceInset + index * (width - 2 * traceInset) / (points.length - 1);
    const y = value => span ? height - inset - (value - min) * (height - 2 * inset) / span
      : Math.max(inset, (height - 20 * textScale()) / 2);
    let active = -1;
    let activeTrace = 0;
    function draw(index) {
      active = index;
      const point = points[index];
      for (const [trace,{field,limit,badge,describe}] of series.entries()) {
        const value = point?.[field];
        badge.textContent = point && (!pair || Number.isFinite(value)) ? describe(point) : '';
        badge.classList.toggle('temperature-hot', isHot(value,limit));
        badge.classList.toggle('summary-point-selected', Boolean(pair && point && trace === activeTrace && canvas.matches(':focus-visible')));
      }
      const ratio = canvas.ownerDocument.defaultView.devicePixelRatio || 1;
      const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (point) {
        const px = x(index);
        const labels = series.filter(({badge}) => badge.textContent).map(({field,badge}) => {
          const py = Number.isFinite(point[field]) ? y(point[field]) : height / 2;
          const w = badge.offsetWidth, h = badge.offsetHeight;
          const left = px + w + 8 <= width - cornerInset ? px + 8 : px - w - 8;
          return {badge,w,h,py,left:Math.max(cornerInset, Math.min(width - cornerInset - w,left)),
            top:Math.max(0, Math.min(height - h,py - h / 2))};
        });
        const [first,second] = labels;
        if (second && first.top < second.top + second.h && second.top < first.top + first.h) {
          const otherSide = first.left >= px ? px - second.w - 8 : px + 8;
          if (otherSide >= cornerInset && otherSide + second.w <= width - cornerInset &&
              (otherSide + second.w <= first.left || otherSide >= first.left + first.w)) {
            second.left = otherSide;
          } else if (first.h + second.h + 2 <= height) {
            const [upper,lower] = first.py <= second.py ? labels : [second,first];
            const divider = Math.max(upper.h + 1, Math.min(height - lower.h - 1,(upper.py + lower.py) / 2));
            upper.top = Math.min(upper.top,divider - upper.h - 1);
            lower.top = Math.max(lower.top,divider + 1);
          }
        }
        for (const {badge,left,top} of labels) {
          badge.style.left = left + 'px';
          badge.style.top = top + 'px';
        }
        ctx.strokeStyle = '#a4b3a766';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
        ctx.stroke();
      }
      for (const {field,traceColour,limit} of series) {
        ctx.strokeStyle = traceColour;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let connected = false;
        points.forEach((point, i) => {
          const value = point[field];
          if (!Number.isFinite(value)) {
            connected = false;
            return;
          }
          if (connected) ctx.lineTo(x(i), y(value));
          else ctx.moveTo(x(i), y(value));
          connected = true;
        });
        ctx.stroke();
        points.forEach((point, i) => {
          const value = point[field];
          if (!Number.isFinite(value)) return;
          const hot = isHot(value,limit);
          ctx.fillStyle = hot ? elementColour('warning','#ff8787') : traceColour;
          ctx.beginPath();
          ctx.arc(x(i), y(value), hot ? warningRadius : i === index ? 3.5 : 1.75, 0, Math.PI * 2);
          ctx.fill();
          if (hot && i === index) {
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        });
      }
      const lowestIndex = isUsage ? points.findIndex(point => point.value === min) : -1;
      ctx.lineWidth = 1.5;
      if (peakIndex !== lowestIndex) {
        ctx.strokeStyle = '#ff4545';
        ctx.beginPath();
        ctx.arc(x(peakIndex), y(max), peakRingRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
      const minimumColour = lightGraphBackground ? '#7425a3' : '#c084fc';
      if (lowestIndex >= 0) {
        ctx.strokeStyle = minimumColour;
        ctx.beginPath();
        ctx.arc(x(lowestIndex), y(min), peakRingRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

      const bounds = canvas.getBoundingClientRect();
      const occupied = [...plot.querySelectorAll('.summary-chart-endpoints span')]
        .map(label => label.getBoundingClientRect())
        .map(rect => ({left:rect.left - bounds.left, right:rect.right - bounds.left,
          top:rect.top - bounds.top, bottom:rect.bottom - bounds.top}));
      function drawValueLabel(pointIndex, value, color) {
        const label = format(value);
        const below = y(value) + peakRingRadius + 2;
        const above = y(value) - peakRingRadius - 2;
        const preferredSize = 12 * textScale();
        const drawBelow = height - below - 1 >= preferredSize || height - below >= above;
        const labelSize = Math.min(preferredSize, drawBelow ? height - below - 1 : above - 1);
        const labelWidth = width - 2 * cornerInset - 4;
        if (labelSize <= 0 || labelWidth <= 0) return;
        const labelTop = drawBelow ? below : above - labelSize;
        ctx.font = '700 ' + labelSize + 'px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const halfWidth = Math.min(ctx.measureText(label).width, labelWidth) / 2;
        const minX = cornerInset + halfWidth + 2;
        const maxX = width - cornerInset - halfWidth - 2;
        const centre = Math.max(minX, Math.min(maxX, x(pointIndex)));
        const blocked = occupied
          .filter(rect => rect.top < labelTop + labelSize && rect.bottom > labelTop)
          .map(rect => [rect.left - halfWidth - 3, rect.right + halfWidth + 3]);
        const candidates = [centre, ...blocked.flat()]
          .filter(px => px >= minX && px <= maxX && blocked.every(([left, right]) => px <= left || px >= right))
          .sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre));
        const labelX = candidates[0] ?? centre;
        ctx.strokeStyle = backgroundColour(settings.graphBackgroundColour, '#1d2721');
        ctx.lineWidth = 3;
        ctx.strokeText(label, labelX, labelTop, labelWidth);
        ctx.fillStyle = color;
        ctx.fillText(label, labelX, labelTop, labelWidth);
        occupied.push({left:labelX - halfWidth, right:labelX + halfWidth, top:labelTop, bottom:labelTop + labelSize});
      }
      if (peakIndex !== lowestIndex) drawValueLabel(peakIndex, max, lightGraphBackground ? '#ad1919' : '#ff6565');
      if (lowestIndex >= 0) drawValueLabel(lowestIndex, min, minimumColour);
    }
    function hitPoint(event) {
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left, py = event.clientY - rect.top;
      const radius = 9;
      let hit, bestDistance = radius;
      points.forEach((point,index) => {
        if (Math.abs(x(index) - px) > radius) return;
        series.forEach(({field},trace) => {
          if (!Number.isFinite(point[field])) return;
          const distance = Math.hypot(x(index) - px,y(point[field]) - py);
          if (distance <= bestDistance) { hit = {index,trace}; bestDistance = distance; }
        });
      });
      return hit;
    }
    function activate(index, trace) {
      const point = points[index];
      const target = series[trace];
      if (point && target && Number.isFinite(point[target.field])) {
        void openSummaryPoint(session,point.lap,target.channel,point[target.field]);
      }
    }
    canvas.addEventListener('pointermove', event => {
      const rect = canvas.getBoundingClientRect();
      const fraction = (event.clientX - rect.left - traceInset) / Math.max(1, width - 2 * traceInset);
      const hit = hitPoint(event);
      canvas.classList.toggle('summary-point-target', Boolean(hit));
      if (hit) activeTrace = hit.trace;
      draw(hit?.index ?? Math.min(points.length - 1, Math.max(0, Math.round(fraction * (points.length - 1)))));
    });
    canvas.addEventListener('pointerleave', () => {
      canvas.classList.remove('summary-point-target');
      draw(-1);
    });
    canvas.addEventListener('click', event => {
      const hit = hitPoint(event);
      if (hit) activate(hit.index,hit.trace);
    });
    canvas.addEventListener('focus', () => draw(0));
    canvas.addEventListener('blur', () => draw(-1));
    canvas.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const point = points[active];
        const trace = point && Number.isFinite(point[series[activeTrace].field]) ? activeTrace :
          series.findIndex(({field}) => Number.isFinite(point?.[field]));
        activate(active,trace);
        return;
      }
      if (pair && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        activeTrace = event.key === 'ArrowUp' ? 0 : 1;
        draw(active);
        return;
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      draw(Math.min(points.length - 1, Math.max(0, active + (event.key === 'ArrowRight' ? 1 : -1))));
    });
    const handle = node('button', null, 'resize');
    handle.type = 'button';
    handle.setAttribute('aria-label', 'Resize ' + label + ' chart. Use arrow keys.');
    const getHeight = () => canvas.getBoundingClientRect().height;
    const setHeight = value => { canvas.style.height = Math.round(Math.min(650, Math.max(24, value))) + 'px'; };
    const savedHeight = viewChannelSetting('summaryChartHeights')?.[key];
    if (Number.isFinite(savedHeight)) setHeight(savedHeight);
    attachChartResize(handle, getHeight, setHeight,
      () => save({summaryChartHeights:{...viewChannelSetting('summaryChartHeights'), [key]:getHeight()}}),
      () => {
        canvas.style.removeProperty('height');
        const heights = {...viewChannelSetting('summaryChartHeights')};
        delete heights[key];
        save({summaryChartHeights:heights});
      });
    section.append(handle);
    summaryPlots.set(canvas, () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      if (!width || !height) return;
      const style = canvas.ownerDocument.defaultView.getComputedStyle(plot);
      // The browser scales the rounded corners down on short or narrow plots.
      cornerInset = Math.min(parseFloat(style.borderTopLeftRadius), width / 2, height / 2);
      traceInset = Math.min(width / 2, Math.max(inset,cornerInset));
      plot.style.setProperty('--summary-plot-inset', cornerInset + 'px');
      draw(active);
    });
  } else {
    plot.append(node('div', 'No recorded data', 'summary-chart-empty'));
  }
  const labels = isUsage ? ['Least', 'Most'] : ['Start', 'Finish'];
  const edgeValues = isUsage ? [Math.min(...values), Math.max(...values)] : endpoints;
  if (edgeValues) {
    const ends = node('div', null, 'summary-chart-endpoints');
    ends.append(...edgeValues.map((value, index) => node('span',
      labels[index] + ' ' + format(value), isHot(value,threshold) ? 'temperature-hot' : undefined)));
    plot.append(ends);
  }
  plot.append(...series.map(({badge}) => badge));
  return section;
}
const learnedEvoSectorTiming = new Map();
function reportedSectorBoundaries(lap) {
  const splits = lap?.sectors;
  if (lap?.kind !== 'complete' || splits?.length !== 3 || !splits.every(value => value > 0) ||
      Math.abs(splits[0] + splits[1] + splits[2] - (lap.end - lap.start)) > .01) return [];
  return [lap.start,lap.start + splits[0],lap.start + splits[0] + splits[1],lap.end];
}
function evoSectorTiming(session,data) {
  const track = segmentTrack(session);
  if (!track || !data.useDistance || data.lap.kind !== 'complete') return;
  const key = JSON.stringify([trackCountryKey(track.track),trackCountryKey(track.layout)]);
  const [start,end] = data.extent;
  const length = end - start;
  if (!(length > 0)) return;
  const reported = reportedSectorBoundaries(data.lap);
  if (reported.length) {
    const [first,last] = reported.slice(1,-1).map(time => (data.distanceAt(time) - start) / length);
    if (first > 0 && last > first && last < 1) {
      learnedEvoSectorTiming.set(key,{length,fractions:[first,last],
        source:'Estimated from an AC EVO lap with matching game-reported sector times.'});
    }
  }
  const known = learnedEvoSectorTiming.get(key);
  return known && Math.abs(known.length / length - 1) < .15 ? known : undefined;
}
function mappedSectorBoundaries(data, map = data?.trackMap) {
  if (!data?.useDistance || data.lap.kind !== 'complete') return [];
  const fractions = data.evoSectorTiming?.fractions ??
    (map?.sectorFractions?.length && canLocateOnCentreline(data,map.length) ? map.sectorFractions : []);
  if (!fractions.length) return [];
  const [start,end] = data.extent;
  const times = fractions.map(part => data.timeAt(start + (end - start) * part));
  return [data.lap.start,...times,data.lap.end];
}
function mappedSectorTimes(data, map) {
  const boundaries = mappedSectorBoundaries(data,map);
  return boundaries.slice(1).map((end,index) => end - boundaries[index]);
}
function renderMapSectorTimes() {
  const timed = (selected?.laps ?? []).filter(lap => lap.time > 0);
  const fastest = timed.find(lap => lap.time === selected.best);
  const comparison = visibleReferenceLap();
  const referenceLap = comparison ? reference?.lap : null;
  const currentEstimate = mappedSectorTimes(primary);
  const referenceEstimate = comparison && segmentMatchesTrack(segmentTrack(selected) ?? {},reference?.session)
    ? mappedSectorTimes(comparison,primary?.trackMap) : [];
  const currentSectors = lap?.sectors?.some(time => time > 0) ? lap.sectors : currentEstimate;
  const referenceSectors = referenceLap?.sectors?.some(time => time > 0) ? referenceLap.sectors : referenceEstimate;
  const estimateNote = $('map-sector-estimate');
  estimateNote.hidden = (!currentEstimate.length || currentSectors !== currentEstimate) &&
    (!referenceEstimate.length || referenceSectors !== referenceEstimate);
  estimateNote.title = estimateNote.hidden ? '' : primary.evoSectorTiming?.source ?? primary.trackMap?.sectorSource ?? '';
  const referenceHeading = $('map-reference-gap');
  referenceHeading.hidden = !referenceLap;
  referenceHeading.dataset.tooltip = referenceLap
    ? 'Current lap minus reference · ' + lapLabel(referenceLap) : '';
  $('map-content').classList.toggle('has-reference-sectors', Boolean(referenceLap));
  $('map-current-lap').textContent = lap?.number == null ? 'Current Lap' : 'Current · Lap ' + lap.number;
  $('map-fastest-lap').textContent = fastest?.number == null ? 'Fastest Lap' : 'Fastest · Lap ' + fastest.number;

  const bestSectors = [0, 1, 2].map(index => {
    const candidates = timed.filter(lap => lap.sectors?.[index] > 0);
    return candidates.reduce((best, lap) => !best || lap.sectors[index] < best.sectors[index] ? lap : best, null);
  });
  const optimal = bestSectors.every(Boolean)
    ? bestSectors.reduce((total, lap, index) => total + lap.sectors[index], 0) : null;
  $('map-sector-note').hidden = ![lap, fastest, referenceLap, ...bestSectors].some(item => item?.validity === 'unconfirmed');
  const gapCell = (current, baseline) => {
    const gap = current > 0 && baseline > 0 ? Math.round((current - baseline) * 1000) / 1000 : NaN;
    return node('td', timeGapLabel(gap), timeDeltaClass(gap));
  };
  const rows = bestSectors.map((best, index) => {
    const value = node('td', number(best?.sectors[index], 3));
    if (best?.number != null) value.dataset.tooltip = 'Lap ' + best.number;
    const current = currentSectors[index];
    const fastestTime = fastest?.sectors?.[index] ?? (fastest && fastest === lap ? current : undefined);
    return ['S' + (index + 1), node('td', number(current, 3)), node('td', number(fastestTime, 3)), value,
      ...(referenceLap ? [gapCell(current, referenceSectors[index])] : [])];
  });
  rows.push(['Total', node('td', lapTime(lap?.time)), node('td', lapTime(fastest?.time)), node('td', lapTime(optimal)),
    ...(referenceLap ? [gapCell(lap?.time, referenceLap.time)] : [])]);
  $('map-sector-rows').replaceChildren(...rows.map(([label, ...values]) => {
    const row = node('tr');
    const heading = node('th', label);
    heading.scope = 'row';
    row.append(heading, ...values);
    return row;
  }));
}
function sessionLength(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const remainder = String(total % 60).padStart(2, '0');
  return hours ? `${hours}h:${String(minutes).padStart(2, '0')}m:${remainder}s` : `${minutes}m:${remainder}s`;
}
let summaryCategory = 'vehicle';
const summaryViews = {
  driver:['driver-performance', 'Driver Performance'],
  vehicle:['session-highlights', 'Vehicle Performance']
};
let practiceRequest;
let practiceComparison;

function selectSummaryCategory(category) {
  summaryCategory = category;
  const driver = category === 'driver';
  $('show-driver-performance').setAttribute('aria-pressed', String(driver));
  $('show-vehicle-performance').setAttribute('aria-pressed', String(!driver));
  $('driver-performance').hidden = !driver;
  $('session-highlights').inert = driver;
  $('choose-summary-channels').hidden = driver;
  const exportImage = $('export-summary-image');
  exportImage.dataset.tooltip = 'Export Image for ' + summaryViews[category][1];
  exportImage.setAttribute('aria-label',exportImage.dataset.tooltip);
  $('driver-performance').parentElement.scrollTop = 0;
  if (driver) {
    renderSavedSegments();
    void updatePracticeReview();
  } else redrawSummaryPlots();
}
$('show-driver-performance').onclick = () => selectSummaryCategory('driver');
$('show-vehicle-performance').onclick = () => selectSummaryCategory('vehicle');

const eventRace = {highlights:new Map()};
const resultsPage = $('event-results-page');
const resultsResize = $('event-results-resize');
attachChartResize(resultsResize,
  () => resultsResize.getBoundingClientRect().top - resultsPage.getBoundingClientRect().top,
  height => {
    const available = resultsPage.clientHeight - resultsResize.offsetHeight;
    if (available <= 0) return;
    const share = Math.max(.25, Math.min(.75, height / available));
    resultsPage.style.setProperty('--results-table-share', share + 'fr');
    resultsPage.style.setProperty('--race-summary-share', (1 - share) + 'fr');
  }, undefined, () => {
    resultsPage.style.removeProperty('--results-table-share');
    resultsPage.style.removeProperty('--race-summary-share');
  });
const raceHighlightColours = ['var(--accent)','var(--reference)','#78cfff','#d1a3ff','#f5d477'];

function renderResultsHeading(event) {
  const track = event.trackName || event.track || 'Results';
  $('event-results-title').replaceChildren(trackLabel('span',track,event.track));
  const date = node('time',dateLabel(event.recorded));
  date.dateTime = event.recorded;
  const type = event.session.replace(/(\D)(\d+)$/,'$1 $2');
  const session = recentSessionTypeCell(type).firstChild;
  const car = event.model || event.car;
  $('event-results-badges').replaceChildren(...[
    date,session,car && carLabel('span',car,event.car),
    recordClassBadge(event) ?? (event.carClass && node('span',recordClassLabel(event)))
  ].filter(Boolean));
}

function classificationTime(entry, leader) {
  const {FinishTime,Laps} = entry.fields;
  const leaderTime = Number(leader?.fields.FinishTime);
  if (entry !== leader && Number(leader?.fields.Laps) > Number(Laps) && Laps?.trim()) {
    const deficit = Number(leader.fields.Laps) - Number(Laps);
    return ['+' + deficit + (deficit === 1 ? ' lap' : ' laps'),'corner-loss'];
  }
  if (!(Number(FinishTime) > 0)) return ['—'];
  const gap = Number(FinishTime) - leaderTime;
  return entry !== leader && leaderTime > 0 && Number(Laps) === Number(leader.fields.Laps) && gap >= 0
    ? [timeGapLabel(gap),timeDeltaClass(gap)]
    : [lapTime(Number(FinishTime))];
}

function resultsClassLabel(entry) {
  return recordClassLabel({carClass:entry.category || entry.carClass,lmp2Variant:entry.lmp2Variant});
}

const wideDriverLapView = matchMedia('(min-width: 1500px)');
let lapTimesTrigger;

function presentDriverLapTimes() {
  const dialog = $('driver-lap-times');
  const sidebar = $('driver-lap-times-sidebar');
  const content = $('driver-lap-times-content');
  if (wideDriverLapView.matches) {
    if (dialog.open) dialog.close();
    if (content.parentElement !== sidebar) sidebar.append(content);
    sidebar.hidden = false;
  } else {
    sidebar.hidden = true;
    if (content.parentElement !== dialog) dialog.append(content);
    if (!dialog.open) dialog.showModal();
  }
}

function closeDriverLapTimes() {
  const dialog = $('driver-lap-times');
  if (dialog.open) dialog.close();
  $('driver-lap-times-sidebar').hidden = true;
}

wideDriverLapView.addEventListener('change', () => {
  if ($('driver-lap-times').open || !$('driver-lap-times-sidebar').hidden) {
    if (view === 'event-results') presentDriverLapTimes();
    else closeDriverLapTimes();
  }
});
$('close-driver-lap-times').onclick = () => {
  closeDriverLapTimes();
  lapTimesTrigger?.focus();
};

function showDriverLapTimes(entry, trigger, driverChoice) {
  lapTimesTrigger = trigger;
  $('driver-lap-times-title').textContent = entry.fields?.TeamName?.trim() || 'Lap Times';
  eventRace.selectedDriver = entry;
  const picker = $('driver-lap-picker');
  const drivers = new Map([[raceIdentity(entry.driver),entry.driver]]);
  for (const [driver] of entry.swaps ?? []) drivers.set(raceIdentity(driver),driver);
  picker.replaceChildren();
  for (const [key,label] of drivers) option(picker,label,key);
  if (drivers.has(driverChoice)) picker.value = driverChoice;
  $('driver-lap-picker-label').hidden = false;
  picker.disabled = drivers.size < 2;
  const table = $('driver-lap-times-table');
  picker.onchange = () => {
    const stints = (entry.swaps ?? []).filter(([driver]) => raceIdentity(driver) === picker.value);
    const laps = stints.length
      ? entry.laps.filter(lap => stints.some(([,first,last]) => lap.number >= first && lap.number <= last))
      : entry.laps;
    $('driver-lap-times-rows').replaceChildren(...laps.map(lap => {
      const row = node('tr');
      row.append(node('td',lap.number),node('td',lap.time > 0 ? lapTime(lap.time) : '—'));
      return row;
    }));
    table.hidden = !laps.length;
    $('driver-lap-times-empty').hidden = Boolean(laps.length);
    table.scrollTop = 0;
  };
  picker.onchange();
  presentDriverLapTimes();
}

function renderEventClassification(entries, event, raceGaps = [], selectedClass) {
  const evo = event.evo === true;
  const table = $(evo ? 'evo-results-table' : 'event-classification');
  const showRaceTime = !evo || event.race;
  if (evo) $('evo-results-race-time').hidden = !showRaceTime;
  const place = value => Number(value) > 0 ? Number(value) : Infinity;
  const bestLap = entry => {
    const official = Number(entry.fields.BestLapTime);
    if (official > 0) return official;
    return entry.laps.reduce((best,lap) => lap.time > 0 && !lap.pit ? Math.min(best,lap.time) : best,Infinity);
  };
  const rows = entries.map(entry => ({
    entry, classLabel:evo ? entry.category : resultsClassLabel(entry), position:place(entry.fields.Position), best:bestLap(entry)
  }));
  rows.sort((a,b) => a.position - b.position || a.best - b.best);
  const classes = new Map();
  for (const row of rows) {
    if (!row.classLabel) continue;
    const key = raceIdentity(row.classLabel);
    if (!classes.has(key)) classes.set(key,{label:row.classLabel,rows:[]});
    classes.get(key).rows.push(row);
  }
  for (const {rows:group} of classes.values()) {
    const grid = group.filter(({entry}) => Number(entry.fields.GridPos) > 0)
      .sort((a,b) => Number(a.entry.fields.GridPos) - Number(b.entry.fields.GridPos));
    const gridPlaces = new Map(grid.map((row,index) => [row,index + 1]));
    for (const [index,row] of group.entries()) {
      const {fields} = row.entry;
      const classPlace = place(fields.ClassPosition);
      const classGrid = place(fields.ClassGridPos);
      row.classPlace = Number.isFinite(classPlace) ? classPlace : Number.isFinite(row.position) ? index + 1 : Infinity;
      row.classGrid = Number.isFinite(classGrid) ? classGrid : gridPlaces.get(row) ?? Infinity;
    }
    if (event.race) group.sort((a,b) => a.classPlace - b.classPlace || a.position - b.position || a.best - b.best);
  }
  const tbody = $(evo ? 'evo-results-rows' : 'event-classification-rows');
  for (const model of rows) {
    const {entry,classLabel} = model;
    const {fields,laps} = entry;
    const row = node('tr',undefined,isRaceDriver(entry,event) ? 'classification-player' : undefined);
    const positionLabel = node('span',undefined,'classification-position');
    const positionCell = node('td');
    const positionDisplay = node('span',undefined,'classification-place');
    const placesChanged = node('span',undefined,'classification-place-change');
    positionDisplay.append(positionLabel,placesChanged);
    positionCell.append(positionDisplay);
    const carClass = {carClass:entry.category || entry.carClass,lmp2Variant:entry.lmp2Variant};
    const podium = model.classPlace ?? place(fields.ClassPosition || fields.Position);
    if (event.race && Number.isInteger(podium) && podium >= 1 && podium <= 3) {
      const cup = trophyIcon();
      cup.classList.add(['record-gold','record-silver','record-bronze'][podium - 1]);
      positionCell.dataset.tooltip = 'Class Position ' + podium;
      positionDisplay.prepend(cup);
    }
    const category = node('td');
    const badge = evo ? evoClassBadge(classLabel,entry.car) : recordClassBadge(carClass);
    category.append(badge ?? (classLabel || '—'));
    const driver = node('td',undefined,'classification-name');
    if (fields.CarNumber) driver.append(node('span','#' + fields.CarNumber,'classification-number'));
    if (entry.driver) {
      const trace = raceGaps.find(trace => isRaceDriver(trace,entry) &&
        (trace.gaps?.length || trace.positions?.length || trace.classPositions?.length));
      if (event.race && trace) {
        const key = raceTraceKey(trace);
        const button = node('button',entry.driver,'race-driver-highlight');
        button.type = 'button';
        button.dataset.raceTrace = key;
        button.onclick = () => {
          if (!eventRace.highlights.delete(key)) {
            const colour = raceHighlightColours.find(colour => ![...eventRace.highlights.values()].includes(colour));
            if (!colour) return;
            eventRace.highlights.set(key,colour);
          }
          updateRaceHighlightButtons();
          eventRace.render?.();
        };
        driver.append(button);
      } else driver.append(node('strong',entry.driver));
      if (!evo) {
        row.setAttribute('aria-controls','driver-lap-times-content');
        bindOpenableRow(row,() => showDriverLapTimes(entry,row),'Show Lap Times');
      } else {
        row.setAttribute('aria-controls','evo-driver-lap-times');
        bindOpenableRow(row,() => entry.openLapTimes(),'Show Lap Times');
      }
    } else driver.append('—');
    const car = node('td',undefined,'classification-name');
    car.append(carLabel('span',entry.model || entry.car || '—',entry.car));
    const timedPositions = laps.filter(lap => lap.number > 0 && lap.position > 0 && lap.et != null);
    const classPositions = raceGaps.find(trace => isRaceDriver(trace,entry))?.classPositions;
    const speed = laps.reduce((fastest,lap) => Math.max(fastest,Number(lap.topSpeed) || 0),0);
    const ledCell = node('td');
    const timeCell = node('td');
    const lapCell = node('td');
    row.append(positionCell,category,driver,car,node('td',fields.Laps ?? '—'));
    if (!evo) row.append(ledCell);
    if (showRaceTime) row.append(timeCell);
    row.append(lapCell);
    if (evo) {
      for (let index = 0; index < 3; index++) {
        const split = evoResultSeconds(entry.bestSplits?.[index]);
        row.append(node('td',split > 0 && split < model.best ? number(split,3) : '—'));
      }
    }
    if (!evo) row.append(node('td',speed > 0 ? measurement(speed,'km/h',1) : '—'));
    Object.assign(model,{row,positionLabel,placesChanged,ledCell,timeCell,lapCell,
      overallLed:timedPositions.length ? new Set(timedPositions.filter(lap => lap.position === 1).map(lap => lap.number)).size : '—',
      classLed:classPositions?.length ? classPositions.filter(([,position]) => position === 1).length : '—'});
  }
  const filter = $(evo ? 'evo-class-filter' : 'event-class-filter');
  const playerClass = raceIdentity(rows.find(({entry}) => isRaceDriver(entry,event))?.classLabel || recordClassLabel(event));
  if (!evo) eventRace.playerClass = playerClass;
  const filterClasses = evo ? new Map() : classes;
  if (evo) {
    for (const row of rows) {
      const label = evoDisplayClass(row.classLabel,row.entry.car);
      if (!label) continue;
      const key = raceIdentity(label);
      if (!filterClasses.has(key)) filterClasses.set(key,{label,rows:[]});
      filterClasses.get(key).rows.push(row);
    }
  }
  filter.replaceChildren();
  option(filter,'Overall','');
  for (const [key,{label}] of [...filterClasses].sort((a,b) => a[1].label.localeCompare(b[1].label))) option(filter,label,key);
  filter.hidden = filterClasses.size < 2;
  filter.onchange = () => {
    const group = filterClasses.get(filter.value);
    const scoped = group?.rows ?? rows;
    const classRace = event.race && Boolean(group) && !(evo && filter.value === 'single make');
    const leader = event.race ? scoped.find(row => (classRace ? row.classPlace : row.position) === 1)?.entry : undefined;
    const fastest = Math.min(...scoped.map(row => row.best));
    for (const model of scoped) {
      const {entry,positionLabel,placesChanged,ledCell,timeCell,lapCell,best} = model;
      const position = classRace ? model.classPlace : model.position;
      const grid = classRace ? model.classGrid : place(entry.fields.GridPos);
      const progress = Number.isFinite(grid) && Number.isFinite(position) ? grid - position : undefined;
      positionLabel.textContent = Number.isFinite(position) ? position : '—';
      placesChanged.replaceChildren();
      placesChanged.dataset.tooltip = '';
      placesChanged.className = 'classification-place-change';
      if (progress) {
        const gained = progress > 0;
        const count = Math.abs(progress);
        placesChanged.classList.add(timeDeltaClass(-progress));
        placesChanged.append(uiIcon(gained ? 'chevronUp' : 'chevronDown'),String(count));
        placesChanged.dataset.tooltip = (gained ? 'Gained ' : 'Lost ') + count + (count === 1 ? ' Place' : ' Places');
      } else if (progress === 0) {
        placesChanged.textContent = '=';
        placesChanged.dataset.tooltip = 'No Change in Position';
      }
      ledCell.textContent = event.race ? (classRace ? model.classLed : model.overallLed) : '—';
      const [total,timeColour] = evo ? [entry.finishTime || '—'] : event.race ? classificationTime(entry,leader) : ['—'];
      timeCell.textContent = total;
      timeCell.className = timeColour ?? '';
      const timedLap = Number.isFinite(best);
      const fastestLap = timedLap && best === fastest;
      lapCell.textContent = lapTime(best);
      lapCell.classList.toggle('classification-fastest',fastestLap);
      lapCell.dataset.tooltip = entry.bestSplits?.length ? entry.bestSplits.map((value,index) =>
        'S'+(index+1)+' '+value).join(' · ') : fastestLap ? 'Fastest Lap' : '';
      if (fastestLap) lapCell.prepend(uiIcon('watch'));
      else if (timedLap) {
        const gap = best - fastest;
        const delta = node('span',timeGapLabel(gap),'classification-lap-gap');
        const colour = timeDeltaClass(gap);
        if (colour) delta.classList.add(colour);
        delta.dataset.tooltip = 'Gap to Fastest Lap';
        lapCell.append(' ',delta);
      }
    }
    const visible = new Set(scoped);
    const outside = rows.filter(row => !visible.has(row));
    for (const {row} of scoped) row.hidden = false;
    for (const {row} of outside) row.hidden = true;
    tbody.replaceChildren(...scoped.map(({row}) => row),...outside.map(({row}) => row));
    if (!evo && filter.value && eventRace.selectedDriver && raceIdentity(resultsClassLabel(eventRace.selectedDriver)) !== filter.value) {
      eventRace.selectedDriver = undefined;
      closeDriverLapTimes();
    }
    table.scrollTop = 0;
    if (!evo) eventRace.render?.();
  };
  if (selectedClass === '' || (!filter.hidden && filterClasses.has(selectedClass))) filter.value = selectedClass;
  else filter.value = event.race && !filter.hidden && filterClasses.has(playerClass) ? playerClass : '';
  filter.onchange();
  if (!evo) updateRaceHighlightButtons();
  table.hidden = !rows.length;
  const status = $(evo ? 'evo-classification-status' : 'event-classification-status');
  status.hidden = Boolean(rows.length);
  status.textContent = rows.length ? '' : 'No classification was recorded for this session.';
  return rows;
}

function renderRaceLength(entries, raceGaps) {
  const winner = raceGaps.find(entry => entry.result?.position === 1);
  const winnerFields = entries.find(entry => Number(entry.fields.Position) === 1)?.fields;
  const finishTime = winner?.result.finishTime ?? Number(winnerFields?.FinishTime);
  const [lastLap,lastTime] = winner?.lastCrossing ?? [];
  const completed = winnerFields?.FinishStatus === 'Finished Normally' && lastLap === winner?.result.laps;
  const seconds = finishTime > 0 ? finishTime : completed ? lastTime : undefined;
  const duration = $('event-race-length');
  duration.hidden = !(seconds > 0);
  if (duration.hidden) return;
  const minutes = Math.floor(seconds / 300) * 5;
  duration.textContent = minutes ? minutes + ' min' : '< 5 min';
  duration.dataset.tooltip = 'Race Length · ' + sessionLength(seconds);
}

function renderRaceLog(name,messages) {
  const button = $('event-show-' + name);
  const list = $('event-' + name + '-messages');
  const scroll = list.scrollTop;
  button.hidden = !messages.length;
  if (button.hidden) $('event-' + name).hidePopover();
  list.replaceChildren(...messages.map(({elapsed,sender,message}) => {
    const row = node('li');
    const content = node('span');
    if (sender) content.append(node('strong',sender),': ');
    content.append(message);
    row.append(node('span',sessionLength(elapsed),'race-chat-time'),content);
    return row;
  }));
  list.scrollTop = scroll;
}

function clearEventResults() {
  renderRaceLog('race-chat',[]);
  renderRaceLog('vehicle-contact',[]);
  closeDriverLapTimes();
  lapTimesTrigger = undefined;
  $('driver-lap-picker').onchange = null;
  $('driver-lap-times-rows').replaceChildren();
  eventRace.observer?.disconnect();
  eventRace.chart = eventRace.request = undefined;
  if (activeLoads.delete('event-results')) renderLoadingScreen();
  eventRace.failed = false;
  eventRace.playerClass = eventRace.selectedDriver = eventRace.render = undefined;
  eventRace.highlights.clear();
  const mode = $('event-race-chart-mode');
  mode.onchange = null;
  eventRace.chartMode = 'positions';
  const filter = $('event-class-filter');
  filter.replaceChildren();
  option(filter,'Overall','');
  filter.hidden = true;
  filter.onchange = null;
  $('event-classification').hidden = true;
  $('event-classification-status').hidden = true;
  $('event-classification-status').textContent = '';
  $('event-classification-rows').replaceChildren();
  $('event-race-length').hidden = true;
  $('event-race-summary').hidden = true;
  $('event-race-chart-controls').hidden = true;
  $('export-race-chart-image').hidden = true;
  $('event-race-gaps-title').hidden = true;
  $('event-race-trace-legend').hidden = true;
  $('event-race-trace-legend').replaceChildren();
  $('event-race-gaps').replaceChildren();
  $('event-race-stints').hidePopover();
  $('event-race-stints').replaceChildren();
  $('event-show-race-stints').hidden = true;
  eventRace.event = undefined;
}

function sameEventResult(a,b) {
  return a?.path === b?.path && a?.session === b?.session;
}

function sameEventRevision(a,b) {
  return sameEventResult(a,b) && a?.resultsRevision === b?.resultsRevision;
}

function loadResultsForOpenedSession() {
  pendingSessionResults = false;
  const event = selected && resultForSession(selected);
  if (event && (!sameEventRevision(eventRace.event,event) || eventRace.failed)) void loadEventResults(event);
}

async function loadEventResults(event,{refresh = false} = {}) {
  if (!refresh) clearEventResults();
  eventRace.event = event;
  eventRace.failed = false;
  if (!refresh && view === 'event-results') setView(view);
  renderResultsHeading(event);
  $('event-open-telemetry').hidden = !selected;
  if (!refresh) {
    $('event-results').scrollTop = 0;
    $('event-race-summary').hidden = !event.race;
    $('event-race-summary').scrollTop = 0;
  }
  const request = {};
  eventRace.request = request;
  const finishLoading = refresh ? undefined : beginLoad('event-results','Loading session results','event-results');
  try {
    const {entries,raceGaps,chat = [],contacts = []} = await lmu.eventResultsDetails(event.path,event.session);
    if (eventRace.request !== request) return;
    renderRaceLog('race-chat',event.race ? chat : []);
    renderRaceLog('vehicle-contact',event.race ? contacts : []);
    const table = $('event-classification');
    const selectedClass = refresh ? $('event-class-filter').value : undefined;
    const scrollTop = table.scrollTop;
    const selectedDriver = eventRace.selectedDriver;
    const driverPanelOpen = $('driver-lap-times').open || !$('driver-lap-times-sidebar').hidden;
    eventRace.render = undefined;
    if (!refresh && event.race) {
      const player = raceGaps.find(entry => isRaceDriver(entry,event));
      if (player) eventRace.highlights.set(raceTraceKey(player),raceHighlightColours[0]);
    }
    const rows = renderEventClassification(entries,event,raceGaps,selectedClass);
    const driver = selectedDriver && rows.find(({entry,row}) => !row.hidden && isRaceDriver(entry,selectedDriver));
    eventRace.selectedDriver = driver?.entry;
    $('event-race-summary').hidden = !event.race;
    if (event.race) {
      renderRaceLength(entries,raceGaps);
      const stints = $('event-race-stints');
      stints.replaceChildren();
      renderRaceStints(stints,raceGaps.find(entry => isRaceDriver(entry,event)));
      $('event-show-race-stints').hidden = !stints.childElementCount;
      const render = eventRace.render = () => renderRaceGaps({...eventRace.event,raceGaps});
      $('event-race-gaps-title').hidden = false;
      $('event-race-chart-mode').onchange = ({target}) => {
        eventRace.chartMode = target.value;
        render();
      };
      render();
    }
    if (driverPanelOpen) {
      if (driver) showDriverLapTimes(driver.entry,driver.row,$('driver-lap-picker').value);
      else closeDriverLapTimes();
    }
    if (refresh) table.scrollTop = scrollTop;
  } catch {
    if (eventRace.request === request) {
      eventRace.failed = true;
      $('event-classification-status').textContent = 'The XML results could not be loaded.';
      $('event-classification-status').hidden = false;
      $('event-race-summary').hidden = true;
    }
  } finally {
    finishLoading?.();
  }
}
$('event-open-telemetry').onclick = () => {
  if (selected) void openRecentSession(selected,'viewer');
};
$('viewer-open-results').onclick = () => {
  if (selected?.evoId) {
    const linked = evoResultsForLoadedRecording();
    if (linked) {
      evoResultId = linked.id;
      renderEvoLibrary();
      showEvoTab('results');
    }
    return;
  }
  if (selected && resultForSession(selected)) void openRecentSession(selected,'event-results');
};

function observeRaceChart() {
  const state = eventRace;
  if (!state.chart) return;
  const {chart,field,positions} = state.chart;
  let lastWidth, lastHeight;
  const redraw = ({width, height}) => {
    if (width <= 75 || height <= 45 || (width === lastWidth && height === lastHeight)) return;
    lastWidth = width;
    lastHeight = height;
    drawRaceChart(chart, field, positions, width, height);
  };
  const owner = chart.ownerDocument.defaultView;
  state.observer = new owner.ResizeObserver(([{contentRect}]) => redraw(contentRect));
  state.observer.observe(chart);
}
const raceIdentity = value => (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

function racePositionLabel(position) {
  return position == null ? '—' : 'P' + position;
}

function renderRaceStints(container,player) {
  const completed = player?.result?.laps ?? player?.lastCrossing?.[0];
  if (!(completed > 0) || !player.lapTimes?.length) return;
  const pits = [...new Set(player.pitLaps ?? [])].filter(n => n >= 1 && n <= completed).sort((a, b) => a - b);
  const ends = [...new Set([...pits, completed])];
  const table = node('table');
  const head = table.createTHead().insertRow();
  for (const title of ['Stint', 'Driver', 'Laps', 'Lap Count', 'Best Lap', 'Median Pace']) {
    const cell = node('th', title);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  let start = 1;
  for (const [index, end] of ends.entries()) {
    const laps = player.lapTimes.filter(([n]) => n >= start && n <= end && !pits.includes(n - 1)).map(([,time]) => time);
    const times = timingStats(laps);
    const row = body.insertRow();
    // The XML can credit the first lap after a stop to the outgoing driver.
    const driverLap = index > 0 ? Math.min(start + 1,end) : start;
    const swap = player.swaps?.find(([,first,last]) => first <= driverLap && last >= driverLap);
    const driver = swap?.[0] || (player.swaps?.length ? '—' : player.driver || '—');
    for (const value of [index + 1, driver, start === end ? 'L' + start : 'L' + start + '–L' + end,
      end - start + 1, lapTime(laps.length ? Math.min(...laps) : null), lapTime(times.median)]) row.insertCell().textContent = value;
    start = end + 1;
  }
  const header = node('div',undefined,'pit-stints-heading');
  const close = node('button',undefined,'button-secondary');
  close.type = 'button';
  close.setAttribute('aria-label','Close Stint Summary');
  close.dataset.tooltip = 'Close Stint Summary';
  close.setAttribute('popovertarget',container.id);
  close.setAttribute('popovertargetaction','hide');
  addButtonIcon(close,'close');
  header.append(node('h3','Stint Summary'),close);
  container.append(header,table,node('p','Pace excludes recorded pit laps and the lap immediately after.','explanatory-text'));
}


function isRaceDriver(entry,session) {
  return raceIdentity(entry.driver) === raceIdentity(session.resultsDriver ?? session.driver) &&
    raceIdentity(entry.car) === raceIdentity(session.car);
}

function raceTraceKey(entry) {
  return JSON.stringify([raceIdentity(entry.driver),raceIdentity(entry.car)]);
}

function updateRaceHighlightButtons() {
  const full = eventRace.highlights.size >= raceHighlightColours.length;
  for (const button of $('event-classification-rows').querySelectorAll('.race-driver-highlight')) {
    const colour = eventRace.highlights.get(button.dataset.raceTrace);
    button.setAttribute('aria-pressed',String(Boolean(colour)));
    button.setAttribute('aria-disabled',String(full && !colour));
    button.style.color = colour || '';
    button.dataset.tooltip = colour ? 'Remove graph highlight' : full ? 'Clear a highlight to select another driver (maximum 5)' : 'Highlight in both race graphs';
  }
}

function raceDriverRuns(entry, usedColours) {
  const swaps = [...(entry.swaps ?? [])].sort((a,b) => a[1] - b[1]);
  const defaultName = entry.driver || entry.car || 'Unknown Driver';
  const driverAt = lap => {
    if (lap === 0) return swaps[0]?.[0] || defaultName;
    // Give the out-lap to the incoming driver, as in Stint Summary.
    const incoming = entry.pitLaps?.includes(lap - 1) && swaps.find(([,first]) => first === lap + 1);
    return incoming?.[0] || swaps.find(([,first,last]) => first <= lap && lap <= last)?.[0] || defaultName;
  };
  const runs = [];
  for (const point of entry.points) {
    const driver = driverAt(point[0]);
    if (raceIdentity(runs.at(-1)?.driver) !== raceIdentity(driver)) runs.push({driver,points:[]});
    runs.at(-1).points.push(point);
  }

  const alternateColours = ['#50dfb3','#ff91bc','#ffae70','#9aafff','#e8ef80','#87d9f5'];
  const colours = new Map();
  for (const driver of [...swaps.map(([name]) => name),defaultName]) {
    const key = raceIdentity(driver);
    if (!colours.has(key)) {
      const colour = colours.size === 0 ? entry.colour :
        alternateColours.find(candidate => !usedColours.has(candidate)) ??
        `hsl(${(usedColours.size * 137.508) % 360} 85% 74%)`;
      colours.set(key,colour);
      usedColours.add(colour);
    }
  }
  for (const run of runs) run.colour = colours.get(raceIdentity(run.driver));
  return runs;
}

function renderRaceGaps(session) {
  const state = eventRace;
  const control = id => $('event-' + id);
  const container = control('race-gaps');
  state.observer?.disconnect();
  state.chart = undefined;
  $('export-race-chart-image').hidden = true;
  const all = (session?.raceGaps ?? []).map(entry => ({...entry,
    player: isRaceDriver(entry,session),
    colour:state.highlights.get(raceTraceKey(entry))}));
  const modeSelect = control('race-chart-mode');
  const category = $('event-class-filter').value;
  const candidates = category ? all.filter(entry => raceIdentity(resultsClassLabel(entry)) === category) : all;
  const positionKey = category ? 'classPositions' : 'positions';
  const hasStartGaps = candidates.filter(entry => entry.gaps.some(([number]) => number === 0)).length > 1;
  const positionAvailable = candidates.some(entry => entry[positionKey]?.length > 1);
  modeSelect.options[1].disabled = !positionAvailable;
  const positions = positionAvailable && state.chartMode === 'positions';
  modeSelect.value = positions ? 'positions' : 'gaps';
  const chartTitle = positions ? (category ? 'Class Position by Lap' : 'Overall Position by Lap') :
    category ? 'Race Gaps to the Class Leader' : 'Race Gaps to the Leader';
  control('race-gaps-title').textContent = chartTitle;
  control('race-chart-controls').hidden = all.length < 2;
  const field = candidates
    .map(entry => ({...entry, finishPosition:entry.result?.[category ? 'classPosition' : 'position'],
      points: positions ? entry[positionKey] ?? [] :
      entry.gaps.filter(([lapNumber]) => lapNumber > 0 || hasStartGaps)
        .map(([lapNumber, overall, inClass]) => [lapNumber, category ? inClass : overall])}))
    .filter(entry => entry.points.length);
  const usedColours = new Set(all.map(entry => entry.colour).filter(Boolean));
  const plotEntries = new Map(field.map(entry => [raceTraceKey(entry),entry]));
  for (const entry of all.filter(entry => entry.colour)) {
    const plotted = plotEntries.get(raceTraceKey(entry));
    const runs = raceDriverRuns(plotted ?? {...entry,points:[]},usedColours);
    if (plotted) plotted.runs = runs;
  }
  const highlights = field.filter(entry => entry.colour);
  const legendRuns = highlights.flatMap(({runs}) =>
    [...new Map(runs.map(run => [raceIdentity(run.driver),run])).values()]);
  const legend = $('event-race-trace-legend');
  legend.hidden = !highlights.length;
  legend.replaceChildren(...legendRuns.map(({driver,colour}) => {
    const label = node('span',driver);
    label.style.color = colour;
    return label;
  }));
  if (!field.length || field.length < 2 && !positions) {
    container.replaceChildren(node('p', 'Race gaps require lap timing for at least two cars in the selected field.', 'explanatory-text'));
    return;
  }
  const chart = container.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label',[chartTitle,...legendRuns.map(run => run.driver + ' highlighted')].join(' · '));
  container.replaceChildren(chart);
  state.chart = {chart,field,positions};
  $('export-race-chart-image').hidden = false;
  observeRaceChart();
}

function drawRaceChart(chart, field, positions, width, height) {
  chart.replaceChildren();
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const labelWidth = field.some(entry => entry.colour) ? Math.min(180,width * .28) : 0;
  const left = 49, right = Math.max(left + 1,width - 24 - labelWidth), top = 14, bottom = height - 26;
  let firstLap = 1, lastLap = 1, largestGap = 0;
  for (const {points} of field) {
    for (const [lapNumber, gap] of points) {
      firstLap = Math.min(firstLap, lapNumber);
      lastLap = Math.max(lastLap, lapNumber);
      largestGap = Math.max(largestGap, gap);
    }
  }
  const roughStep = Math.max(1, largestGap / 5);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const gapStep = [1, 2, 5, 10].find(step => step * magnitude >= roughStep) * magnitude;
  const gapTicks = Math.max(1, Math.ceil(largestGap / gapStep));
  const x = value => left + (value - firstLap) / Math.max(1, lastLap - firstLap) * (right - left);
  const y = value => top + (positions ? (value - 1) / Math.max(1, largestGap - 1) : value / (gapTicks * gapStep)) * (bottom - top);
  const svg = (parent, tag, attributes, text) => {
    const element = parent.ownerDocument.createElementNS(chart.namespaceURI, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  };
  const tickStep = positions ? Math.max(1, Math.ceil((largestGap - 1) / 5)) : gapStep;
  const tickMax = positions ? largestGap : gapTicks * gapStep;
  for (let gap = positions ? 1 : 0; gap <= tickMax; gap += tickStep) {
    svg(chart, 'line', {x1:left, x2:right, y1:y(gap), y2:y(gap), class:'race-gap-grid'});
    svg(chart, 'text', {x:left - 6, y:y(gap) + 4, 'text-anchor':'end'}, (positions ? 'P' + gap : gap + ' s'));
  }
  const lapStep = Math.max(1, Math.ceil((lastLap - firstLap) / 8));
  const laps = [];
  for (let n = firstLap; n < lastLap - lapStep / 2; n += lapStep) laps.push(n);
  laps.push(lastLap);
  for (const n of laps) {
    svg(chart, 'line', {x1:x(n), x2:x(n), y1:top, y2:bottom, class:'race-gap-grid'});
    svg(chart, 'text', {x:x(n), y:bottom + 18, 'text-anchor':'middle'}, n === 0 ? 'Start' : 'L' + n);
  }
  const playerTrace = chart.ownerDocument.createElementNS(chart.namespaceURI, 'g');
  const selectedTrace = chart.ownerDocument.createElementNS(chart.namespaceURI, 'g');
  const labels = [];
  const stintLabels = [];
  field.forEach(({driver, car, points, player, colour, pitLaps, finishPosition, runs}) => {
    const trace = colour ? (player ? playerTrace : selectedTrace) : chart;
    const traceClass = player ? 'race-trace-player' : 'race-trace-selected';
    const label = driver || car || 'Unknown Driver';
    const pathFor = tracePoints => {
      let previousLap;
      return tracePoints.map(([n, gap]) => {
        const command = n === previousLap + 1 ? 'L' : 'M';
        previousLap = n;
        return command + x(n) + ',' + y(gap);
      }).join(' ');
    };
    if (!colour) {
      const rival = svg(trace, 'path', {d:pathFor(points), fill:'none', class:'race-rival-trace'});
      rival.dataset.tooltip = label;
      return;
    }
    svg(trace, 'path', {d:pathFor(points), fill:'none', stroke:'var(--panel)', 'stroke-width':5});
    const lastRun = runs.at(-1);
    const [endLap, endValue] = points.at(-1);
    const result = Number.isInteger(finishPosition) && finishPosition > 0
      ? ' · ' + racePositionLabel(finishPosition) : '';
    labels.push({label:lastRun.driver,result,colour:lastRun.colour,x:x(endLap),y:y(endValue)});
    for (const [index, run] of runs.entries()) {
      const previous = runs[index - 1]?.points.at(-1);
      const tracePoints = previous ? [previous,...run.points] : run.points;
      const line = svg(trace, 'path', {d:pathFor(tracePoints), fill:'none', stroke:run.colour,
        'stroke-width':3, class:traceClass});
      if (!player) line.setAttribute('stroke-dasharray','6 4');
      line.dataset.tooltip = run.driver;
      if (run !== lastRun) {
        const [lap, value] = run.points[Math.floor((run.points.length - 1) / 2)];
        stintLabels.push({lap,value,driver:run.driver,colour:run.colour});
      }
    }
    for (const run of runs) for (const [n, gap] of run.points) {
      const radius = lastLap > 80 ? 2.7 : 3.7;
      const dot = svg(trace, 'circle', {cx:x(n), cy:y(gap), r:radius, fill:run.colour});
      const reading = run.driver + (n === 0 ? ' · Start' : ' · Lap ' + n) + ' · ' + (positions ? 'P' + gap : number(gap, 3) + ' s');
      dot.dataset.tooltip = reading;
      if (pitLaps?.includes(n)) {
        const marker = svg(trace, 'circle', {cx:x(n), cy:y(gap), r:radius + 3, fill:'none',
          stroke:'var(--warning,#ffd078)', 'stroke-width':2});
        marker.dataset.tooltip = reading + ' · Pit Stop';
        const atRight = x(n) > right - 55;
        const below = y(gap) < top + 14 || (!player && y(gap) < bottom - 14);
        svg(trace, 'text', {x:x(n) + (atRight ? -8 : 8), y:y(gap) + (below ? 14 : -9),
          'text-anchor':atRight ? 'end' : 'start', class:'race-pit-label'}, 'Pit Stop');
      }
    }
  });
  chart.append(selectedTrace,playerTrace);
  const occupied = [...chart.querySelectorAll('.race-pit-label')].map(label => label.getBBox());
  for (const {lap,value,driver,colour} of stintLabels.sort((a,b) => a.lap - b.lap || a.value - b.value)) {
    const traceX = x(lap), traceY = y(value);
    const alignRight = traceX > (left + right) / 2;
    const text = svg(chart,'text',{x:0,y:0,'text-anchor':alignRight ? 'end' : 'start',
      class:'race-pit-label race-stint-label',style:`fill:${colour};font-weight:650`},driver);
    const box = text.getBBox();
    const pad = 4;
    if (box.width + pad * 2 > right - left || box.height + pad * 2 > bottom - top) {
      text.remove();
      continue;
    }
    const textX = Math.max(left + pad - box.x,
      Math.min(right - pad - box.x - box.width,traceX + (alignRight ? -10 : 10)));
    const baseline = value => Math.max(top + pad - box.y,
      Math.min(bottom - pad - box.y - box.height,value));
    const preferred = baseline(traceY + (traceY < top + 18 ? 16 : -10));
    const boxLeft = textX + box.x;
    const candidates = [preferred];
    const step = Math.ceil(box.height) + pad;
    for (let offset = step; offset < bottom - top; offset += step) {
      candidates.push(baseline(preferred + offset),baseline(preferred - offset));
    }
    const textY = candidates.find(candidate => {
      const boxTop = candidate + box.y;
      return !occupied.some(other =>
        boxLeft < other.x + other.width + pad && boxLeft + box.width + pad > other.x &&
        boxTop < other.y + other.height + pad && boxTop + box.height + pad > other.y);
    });
    if (textY === undefined) {
      text.remove();
      continue;
    }
    occupied.push({x:boxLeft,y:textY + box.y,width:box.width,height:box.height});
    text.setAttribute('x',textX);
    text.setAttribute('y',textY);
    if (textY !== preferred) {
      const nearEdge = alignRight ? boxLeft + box.width + 3 : boxLeft - 3;
      const leader = svg(chart,'path',{d:`M${traceX},${traceY} L${nearEdge},${textY + box.y + box.height / 2}`,
        fill:'none',stroke:colour,'stroke-width':1,opacity:.8,class:'race-stint-leader','pointer-events':'none'});
      chart.insertBefore(leader,text);
    }
  }
  const ordered = labels.sort((a,b) => a.y - b.y);
  const step = Math.min(15,Math.max(0,(bottom - top) / Math.max(1,ordered.length - 1)));
  let next = top;
  ordered.forEach(({label,result,colour,x,y},index) => {
    const labelY = Math.min(bottom - (ordered.length - index - 1) * step,Math.max(next,y));
    next = labelY + step;
    svg(chart,'path',{d:`M${x},${y} L${right + 5},${labelY}`,fill:'none',stroke:colour,opacity:.65});
    const limit = Math.max(1,Math.floor((width - right - 12) / 6.5) - result.length);
    const shortLabel = label.length > limit ? label.slice(0,limit - 1) + '…' : label;
    const text = svg(chart,'text',{x:right + 9,y:labelY + 4,style:`fill:${colour};font-weight:650`},
      shortLabel + result);
    text.dataset.tooltip = label + result;
  });
}

const practiceTabs = bindTabs('practice-tabs', () => {
  $('practice-content').scrollTop = 0;
  $('practice-status').hidden = !$('practice-segments').hidden;
  if (!$('practice-segments').hidden) renderSavedSegments();
});
function clearPracticePanels() {
  practiceLapLabels.disconnect();
  for (const tab of practiceTabs) {
    if (tab.id !== 'practice-tab-segments') $(tab.getAttribute('aria-controls')).replaceChildren();
  }
}


function timingStats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return {count:0};
  return {
    count:sorted.length,
    median:sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    spread:sorted.at(-1) - sorted[0]
  };
}

function slowPaceLimit(times) {
  const {count, median} = timingStats(times);
  return count >= 5 ? median * 1.30 + 1e-9 : Infinity;
}

const practiceLapLabels = new ResizeObserver(([{target:plot, contentRect}]) => {
  if (!contentRect.width) return;
  const labels = [...plot.querySelectorAll('.practice-lap-label')];
  const labelWidth = labels.reduce((widest, label) => Math.max(widest, label.getBoundingClientRect().width), 0);
  const step = Math.max(1, Math.ceil((labelWidth + 4) * labels.length / contentRect.width));
  const intervals = Math.floor((labels.length - 1) / step);
  const visible = new Set([0]);
  for (let i = 1; i <= intervals; i++) visible.add(Math.round(i * (labels.length - 1) / intervals));
  labels.forEach((label, index) => label.classList.toggle('visible', visible.has(index)));
});

function practiceInterfaceTips(...tips) {
  const list = node('ul', undefined, 'practice-interface-tips');
  list.append(...tips.map(tip => node('li', tip)));
  return list;
}

function renderLapConsistency(laps, measured, stats, slowLaps) {
  const section = node('section', undefined, 'practice-lap-consistency');
  section.append(node('h4', 'Lap Consistency'));
  const deviations = new Map(measured.map(({lap}) => [lap.id,lap.time - stats.median]));
  if (stats.count < 2) section.append(node('p', 'Two laps are needed to compare lap times.', 'explanatory-text'));
  else {
    const tolerance = stats.median * .005;
    const close = [...deviations.values()].filter(delta => Math.abs(delta) <= tolerance).length;
    const metrics = node('div', undefined, 'practice-overview-metrics');
    const range = node('div', undefined, 'practice-spread-card');
    range.append(node('strong', number(stats.spread, 3) + ' s'),
      node('p', 'Fastest to slowest lap'));
    const consistency = node('div', undefined, 'practice-spread-card');
    const bar = node('progress');
    bar.max = stats.count;
    bar.value = close;
    bar.setAttribute('aria-label', 'Laps within 0.5% of the median');
    consistency.append(node('strong', close + ' of ' + stats.count + ' laps'),
      node('p', 'Within 0.5% of the median'), bar);
    metrics.append(range, consistency);
    section.append(metrics);
  }
  const scale = Math.max(.001, ...Array.from(deviations.values(),Math.abs));
  const plot = node('ol', undefined, 'practice-lap-plot');
  plot.setAttribute('aria-label', 'Lap times in order, compared with the median');
  for (const lap of laps) {
    const delta = deviations.get(lap.id);
    const label = lap.number == null ? 'Recording' : 'Lap ' + lap.number;
    const difference = Math.round(delta * 1000) / 1000;
    const excluded = delta === undefined;
    const reason = slowLaps.has(lap.id) ? lapTime(lap.time) + ' · Over 130% of the median lap time' :
      Number.isFinite(lap.time) && lap.time > 0 ? 'Cold opening lap' : 'No recorded lap time';
    const reading = excluded ? label + ' excluded: ' + reason + '.' :
      label + ' in ' + lapTime(lap.time) + '. ' + (difference === 0 ? 'Matches the median.' :
        number(Math.abs(difference), 3) + ' s ' + (difference < 0 ? 'faster' : 'slower') + ' than the median.');
    const column = node('li');
    if (!excluded) {
      column.dataset.tooltip = reading;
      column.dataset.tooltipDefault = '';
      column.dataset.tooltipHeading = label;
      tooltipRows.set(column,[
        {title:'Lap Time',status:lapTime(lap.time)},
        {title:'vs. Median',status:difference === 0 ? 'Matches median' :
          number(Math.abs(difference), 3) + ' s ' + (difference < 0 ? 'faster' : 'slower'),
          available:difference === 0 ? undefined : difference < 0}
      ]);
    }
    column.setAttribute('aria-label', reading);
    const track = node('span', undefined, 'practice-lap-track');
    const bar = node('span', undefined, 'practice-lap-bar');
    if (excluded) {
      bar.classList.add('excluded');
      bindExplanation(bar,label + ' excluded',reason + '.');
    }
    else {
      bar.style.setProperty('--magnitude', (50 * Math.abs(delta) / scale) + '%');
      bar.classList.toggle('faster', delta < 0);
      bar.classList.toggle('median', delta === 0);
    }
    track.append(bar);
    column.append(track, node('span', lap.number == null ? 'Rec.' : String(lap.number), 'practice-lap-label'));
    plot.append(column);
  }
  practiceLapLabels.observe(plot);
  section.append(plot);
  if (laps.length > deviations.size) {
    section.append(node('p', '× Excluded lap. Hover for the reason.', 'muted explanatory-text'));
  }
  return section;
}

function renderConsistencySpreads(measured) {
  const section = node('section', undefined, 'practice-section practice-spreads');
  section.append(node('h3', 'Lap and Sector Consistency'));
  const timings = [
    ['Lap', measured.map(({lap}) => lap.time), lapTime],
    ...[0, 1, 2].map(index => ['Sector ' + (index + 1),
      measured.map(({lap}) => lap.sectors?.[index]).filter(time => time > 0),
      time => number(time, 3) + ' s'])
  ].map(([label, values, format]) => {
    const valid = values.filter(Number.isFinite);
    return {label, format, shortest:Math.min(...valid), longest:Math.max(...valid), ...timingStats(valid)};
  });
  const scale = Math.max(.001, ...timings.filter(item => item.count > 1)
    .map(({shortest, longest, median}) => Math.max(median - shortest, longest - median)));
  const cards = node('div', undefined, 'practice-spread-grid');
  for (const {label, format, shortest, longest, count, spread, median} of timings) {
    const card = node('div', undefined, 'practice-spread-card');
    card.append(node('h4', label));
    if (count < 2) {
      card.append(node('p', count ? 'Only one recorded time (' + format(median) + '). Two are needed to show a spread.' : 'No times available.',
        count ? 'explanatory-text' : undefined));
    } else {
      const track = node('div', undefined, 'practice-spread-track');
      track.setAttribute('aria-hidden', 'true');
      const faster = node('span', undefined, 'practice-spread-faster');
      faster.style.width = (50 * (median - shortest) / scale) + '%';
      const slower = node('span', undefined, 'practice-spread-slower');
      slower.style.width = (50 * (longest - median) / scale) + '%';
      const marker = node('span', undefined, 'practice-spread-marker');
      track.append(faster, slower, marker);
      const directions = node('div', undefined, 'practice-spread-directions');
      directions.append(node('span', '← Faster'), node('span', 'Slower →'));
      card.append(node('strong', number(spread, 3) + ' s spread'), track, directions,
        node('p', 'Fastest ' + format(shortest) + ' · Slowest ' + format(longest)),
        node('p', 'Median ' + format(median) + ' across ' + count + ' laps'));
    }
    cards.append(card);
  }
  section.append(cards);
  return section;
}

function practiceStints(laps) {
  const stints = new Map();
  let stint = 0, needsStart = true;
  for (const lap of laps) {
    if (lap.kind === 'in-lap' || lap.kind === 'out-lap') needsStart = true;
    if (lap.kind !== 'complete') continue;
    if (needsStart) stint++;
    needsStart = false;
    stints.set(lap.id, stint);
  }
  return stints;
}
let practiceColdThreshold = '60';

function practiceComparisonLaps(rows, temperatures, threshold) {
  if (threshold === '') return rows;
  const started = new Set();
  return rows.filter(({lap,stint}) => {
    const temperature = temperatures?.[lap.id];
    if (!started.has(stint) && Number.isFinite(temperature) && temperature <= Number(threshold)) return false;
    started.add(stint);
    return true;
  });
}

const practiceColdTemperatures = [76,74,72,70,68,66,64,62,60,58,56,54,52,50,40,30,20,10,0];

function renderPracticeReview(request) {
  const {session, laps, corners, samples} = request;
  const status = $('practice-status');
  clearPracticePanels();
  const lapStints = practiceStints(session.laps);
  const allRows = laps.map(lap => {
    const sample = samples.get(lap.id);
    return {lap, stint:lapStints.get(lap.id),
      times:sample?.times ?? [], postCornerSpeeds:sample?.postCornerSpeeds ?? []};
  });
  const tyreTemperatures = request.tyreTemperatures ?? session.sessionSummary?.peakTemperaturesByLap?.tyres;
  const warmed = practiceComparisonLaps(allRows,tyreTemperatures,practiceColdThreshold);
  const paceLimit = slowPaceLimit(warmed.map(({lap}) => lap.time));
  const slowLaps = new Set(warmed.filter(({lap}) => lap.time > paceLimit).map(({lap}) => lap.id));
  const measured = warmed.filter(({lap}) => !slowLaps.has(lap.id));
  status.textContent = '';

  const lapStats = timingStats(measured.map(({lap}) => lap.time));
  const mostInconsistent = corners.map(({index}, offset) => {
    const runs = measured.filter(row => Number.isFinite(row.times[offset]))
      .map(row => ({lap:row.lap, time:row.times[offset]}))
      .sort((a, b) => a.time - b.time);
    return {index, runs, ...timingStats(runs.map(run => run.time))};
  }).filter(row => row.count > 1)
    .sort((a, b) => b.spread - a.spread || b.count - a.count || a.index - b.index).slice(0, 3);

  const overview = node('section', undefined, 'practice-section practice-overview');
  const coldControl = node('label',undefined,'practice-cold-control');
  coldControl.hidden = Boolean(session.evoId && !Object.keys(tyreTemperatures ?? {}).length);
  const cutoff = node('select');
  option(cutoff,'All Laps','');
  for (const celsius of practiceColdTemperatures) {
    option(cutoff,temperatureInputValue(celsius) + ' ' + displayUnit('','°C'),celsius);
  }
  cutoff.value = practiceColdThreshold;
  cutoff.onchange = () => {
    practiceColdThreshold = cutoff.value;
    renderPracticeReview(request);
    $('practice-overview').querySelector('.practice-cold-control select')?.focus({preventScroll:true});
  };
  coldControl.append('Consider Tyres Cold When at or Below',cutoff);
  const heading = node('div',undefined,'practice-overview-heading');
  heading.append(node('h3','Driver Overview'),coldControl);
  const lapConsistency = renderLapConsistency(session.laps.filter(lap => lap.kind === 'complete'),measured,lapStats,slowLaps);
  if (warmed.length < allRows.length) {
    lapConsistency.append(node('p', warmed.length + ' of ' + allRows.length +
      ' timed laps after excluding cold opening laps.', 'muted'));
  }
  overview.append(heading,lapConsistency);
  if (session.evoId && request.evoMap) {
    overview.append(node('p','Corner boundaries are estimated from the track map and lap distance.', 'muted explanatory-text'));
  }
  const evoCornerUnavailable = laps.length > 1 && !request.evoTimingLine
    ? 'This EVO layout needs a mapped start/finish line.'
    : 'Corner comparisons need at least two complete laps with usable lap distance.';
  const cornersHeading = node('h4', 'Most Inconsistent Corners');
  overview.append(cornersHeading);
  if (mostInconsistent.length) {
    const list = node('ol', undefined, 'practice-consistent-corners');
    list.setAttribute('aria-label', cornersHeading.textContent);
    const scale = Math.max(.001, mostInconsistent[0].spread);
    for (const {index, spread, count} of mostInconsistent) {
      const action = node('button', 'Corner ' + (index + 1));
      action.type = 'button';
      action.onclick = () => zoomToPracticeCorner(request,index);
      const item = node('li');
      const reading = node('span', number(spread, 3) + ' s · ' + count + ' laps', 'practice-corner-reading');
      const track = node('span', undefined, 'practice-spread-track');
      const band = node('span');
      band.style.width = (100 * spread / scale) + '%';
      track.setAttribute('aria-hidden', 'true');
      track.append(band);
      item.append(action, reading, track);
      list.append(item);
    }
    overview.append(list, practiceInterfaceTips('Select a corner to zoom in on the current lap.'));
  } else {
    overview.append(node('p',session.evoId ? evoCornerUnavailable :
      'Corner comparisons need at least two laps with recorded corner times.', 'explanatory-text'));
  }

  const speedHeading = node('h4', 'Largest Post-Corner Top Speed Spread');
  overview.append(speedHeading);
  const speedSpreads = corners.map(({index}, offset) => {
    const runs = measured.map(row => ({lap:row.lap, speed:row.postCornerSpeeds[offset]}))
      .filter(run => Number.isFinite(run.speed)).sort((a, b) => a.speed - b.speed);
    return {index, runs, ...timingStats(runs.map(run => run.speed))};
  }).filter(row => row.count > 1)
    .sort((a, b) => b.spread - a.spread || b.count - a.count || a.index - b.index).slice(0, 3);
  if (speedSpreads.length) {
    const list = node('ol', undefined, 'practice-consistent-corners');
    list.setAttribute('aria-label', speedHeading.textContent);
    const scale = Math.max(.001, speedSpreads[0].spread);
    const digits = telemetryDecimalPlaces('Ground Speed');
    for (const {index, runs, spread, count} of speedSpreads) {
      const [low, high] = [runs[0], runs.at(-1)];
      const action = node('button', 'Corner ' + (index + 1));
      action.type = 'button';
      action.onclick = () => zoomToPracticeCorner(request,index);
      const item = node('li');
      const track = node('span', undefined, 'practice-spread-track');
      track.setAttribute('aria-hidden', 'true');
      const band = node('span');
      band.style.width = (100 * spread / scale) + '%';
      track.append(band);
      const reading = measurement(spread,'km/h',digits) + ' spread (' + number(convert('',low.speed,'km/h'),digits) + '–' +
        measurement(high.speed,'km/h',digits) + ') · ' + count + ' laps';
      item.append(action, track, node('span', reading, 'practice-corner-reading'));
      list.append(item);
    }
    overview.append(list);
  } else {
    overview.append(node('p',session.evoId && (!request.evoTimingLine || !request.evoMap) ? evoCornerUnavailable :
      'Speed spreads need at least two laps with recorded speeds through the next braking point.', 'explanatory-text'));
  }

  const consistency = renderConsistencySpreads(measured);
  $('practice-overview').append(overview);
  $('practice-consistency').append(consistency);
}

async function updatePracticeReview() {
  if (summaryCategory !== 'driver') return;
  const session = selected;
  const status = $('practice-status');
  status.removeAttribute('data-tooltip');
  const laps = session?.laps.filter(item => item.kind === 'complete' && Number.isFinite(item.time) && item.time > 0)
    .sort((a, b) => a.start - b.start) ?? [];
  if (!session || !laps.length) {
    practiceRequest = undefined;
    clearPracticePanels();
    status.textContent = 'Open a session with timed laps to see your driving feedback.';
    return;
  }
  const key = JSON.stringify([session.path, laps.map(lap => [lap.id, lap.start, lap.end, lap.time, lap.validity, lap.sectors])]);
  if (practiceRequest?.key === key) {
    if (practiceRequest.samples) renderPracticeReview(practiceRequest);
    return;
  }
  const request = {key, session, laps};
  practiceRequest = request;
  clearPracticePanels();
  status.textContent = '';
  const finishLoading = beginLoad('driver-feedback','Analysing lap consistency','viewer');
  const anchor = laps.reduce((best, lap) => lap.time < best.time ? lap : best);
  try {
    if (session.evoId) {
      const sources = evoStandardSummary[0][2];
      const [data, geometry] = await Promise.all([
        lmu.evoSummary(session.evoId,sources).catch(() => ({})),
        laps.length > 1 ? lmu.evoTrackMap(session.track,session.layout).catch(() => null) : null
      ]);
      if (practiceRequest !== request || selected?.path !== session.path) return;
      const tyreTemperatures = {};
      for (const source of sources) {
        for (const [id,readings] of Object.entries(data[source]?.laps ?? {})) {
          if (Number.isFinite(readings?.peak)) tyreTemperatures[id] = Math.max(tyreTemperatures[id] ?? -Infinity,readings.peak);
        }
      }
      const evoTimingLine = hasEvoTimingLine(geometry);
      let evoMap;
      const samples = new Map();
      if (evoTimingLine) {
        for (const lap of laps) {
          let lapData;
          try {
            // The standard EVO channels include speed and brake, without the full viewer payload.
            lapData = prepare(lap, evoViewerChannels(await lmu.evoOpen(session.evoId,lap.id,false)));
          } catch {
            // A missing or unreadable lap should not hide feedback for the rest of the session.
          }
          if (practiceRequest !== request || selected?.path !== session.path) return;
          if (!lapData?.useDistance) continue;
          const map = evoMap ?? createCentrelineMap(geometry,lapData);
          if (!map?.corners.length || !canLocateOnCentreline(lapData,map.length)) continue;
          evoMap = map;
          samples.set(lap.id, evoPracticeCornerSample(evoMap,lapData));
        }
      }
      const corners = evoMap?.corners.map((_,index) => ({index})) ?? [];
      Object.assign(request,{corners,samples,tyreTemperatures,evoMap,evoTimingLine});
      if (summaryCategory === 'driver') renderPracticeReview(request);
      return;
    }
    let geometry;
    try {
      geometry = prepare(anchor, await lmu.lap(session.path, anchor.id));
    } catch {
      // Timings and tyre readiness can still be reviewed without a GPS route.
    }
    const gps = geometry?.useDistance ? route(geometry) : [];
    const corners = gps.length ? routeCorners(geometry, Math.cos(gps[0][1] * Math.PI / 180))
      .map((corner, index) => ({index, from:geometry.distanceAt(corner.start), to:geometry.distanceAt(corner.end)}))
      .filter(({from, to}) => from >= 0 && to > from).slice(0, 200) : [];
    if (practiceRequest !== request || selected?.path !== session.path) return;
    const samples = await lmu.practiceReview(session.path, laps.map(lap => lap.id),
      corners.map(({from, to}) => [from, to]));
    if (practiceRequest !== request || selected?.path !== session.path) return;
    Object.assign(request, {corners, samples:new Map(samples.map(sample => [sample.id, sample]))});
    if (summaryCategory === 'driver') renderPracticeReview(request);
  } catch (error) {
    if (practiceRequest !== request) return;
    practiceRequest = undefined;
    status.textContent = 'Could not load driver feedback for this session.';
    status.dataset.tooltipDefault = '';
    status.dataset.tooltip = error.message;
  } finally {
    finishLoading();
  }
}

function zoomToPracticeCorner(request,index) {
  if (practiceRequest !== request || selected?.path !== request.session.path || !ready) return;
  const corners = request.evoMap && canLocateOnCentreline(primary,request.evoMap.length)
    ? centrelineCornersForLap(request.evoMap,primary) : request.corners;
  const corner = corners.find(item => item.index === index);
  if (!primary?.useDistance || !corner || !inExtent(primary,corner.from) || !inExtent(primary,corner.to)) {
    message('This corner is outside the distance recorded for the selected lap.');
    return;
  }
  const entry = primary.timeAt(corner.from);
  const exit = primary.timeAt(corner.to);
  const bounds = [graphPosition(primary,entry),graphPosition(primary,exit)];
  if (!bounds.every(Number.isFinite) || bounds[1] <= bounds[0]) return;
  if (summaryDialog.open) summaryDialog.close();
  stop();
  selection = null;
  zoomToTelemetryRange(bounds);
  seek(bounds[0],false);
  pinned = true;
  pinnedGraph = undefined;
  updatePin();
  const popup = popoutWindows.get('graphs');
  focusPanelPopout(popup ? 'graphs' : 'main',popup ?? window);
}

async function openPracticeCorner(request, representative, benchmark, index, best, includePostCorner = false) {
  if (practiceRequest !== request || selected?.path !== request.session.path) return;
  await openCornerComparison(selected, request, representative, benchmark, index, best, includePostCorner);
}

async function openCornerComparison(session, request, representative, benchmark, index, best, includePostCorner = false) {
  const overview = reviewingPracticeCorner() && practiceComparison.request === request
    ? practiceComparison.overview : {
      fullScreen:summaryDialog.open,
      scrollTop:$('practice-content').scrollTop
    };
  const comparison = {request, path:session.path, lapId:representative.id, benchmarkId:benchmark.id,
    corners:request.corners, index, best, includePostCorner, overview};
  referenceSessionPath = session.path;
  referenceSessionLapId = benchmark.id;
  graphAxis = 'distance';
  if (summaryDialog.open) summaryDialog.close();
  await openSession(session, representative, comparison);
  if (practiceComparison !== comparison || !reviewingPracticeCorner() || !ready) return;
  const corner = $('corner-time-loss')?.querySelector('[data-corner-index="' + index + '"]');
  if (corner && secondary) {
    if ($('corner-time-loss').hidden) chartRows.find(row => row.key === 'delta')?.cornerAnalysis?.toggle.click();
    corner.click();
    corner.scrollIntoView({block:'nearest'});
  }
  const entry = comparison.corners.find(corner => corner.index === index)?.from;
  if (Number.isFinite(entry) && entry >= primary.extent[0] && entry <= primary.extent[1]) {
    stop();
    if (entry < range[0] || entry > range[1]) resetZoom();
    setTime(primary.timeAt(entry));
    pinned = true;
    pinnedGraph = undefined;
    updatePin();
  }
  window.focus();
}

function returnToDriverOverview({fullScreen, scrollTop}) {
  selectSummaryCategory('driver');
  $('practice-tab-overview').click();
  if (fullScreen && !summaryDialog.open && !summaryToggle.hidden) summaryToggle.click();
  const panel = $('practice-overview');
  panel.scrollIntoView({block:'nearest'});
  $('practice-content').scrollTop = scrollTop;
  $('practice-tab-overview').focus({preventScroll:true});
}

function additionalConditionLabels(conditions = {}) {
  const wetness = (conditions.wetness ?? []).map(value =>
    Number.isFinite(value) && value >= 0 && value <= 1 ? number(value * 100, 0) + '%' : '');
  const wind = (conditions.windSpeed ?? []).map((speed, index) => {
    if (!Number.isFinite(speed) || speed < 0) return '';
    const heading = conditions.windHeading?.[index];
    // LMU recordings store wind heading in radians despite labelling the channel degrees.
    const compass = Number.isFinite(heading) && speed > 0
      ? ['N','NE','E','SE','S','SW','W','NW'][((Math.round(heading * 4 / Math.PI) % 8) + 8) % 8] : '';
    return [measurement(speed * 3.6, 'km/h', 0), compass].filter(Boolean).join(' ');
  });
  return {wetness:conditionRange(wetness), wind:conditionRange(wind)};
}

function conditionRange(values, separator = ' → ') {
  const [start, finish] = values ?? [];
  return start && finish && start !== finish ? start + separator + finish : start || finish || '';
}

function temperatureConditionLabel(value, channel) {
  return Number.isFinite(value) ? measurement(value,'°C',telemetryDecimalPlaces(summaryChannelKeys[channel])) : '';
}

function renderAdditionalConditions(conditions) {
  for (const [key, value] of Object.entries(additionalConditionLabels(conditions))) {
    $('map-' + key + '-row').hidden = !value;
    $('map-' + key).textContent = value;
  }
}

function appendComparisonValue(cell, content, value, opposingValue, temperature = false) {
  if (Number.isFinite(value) && Number.isFinite(opposingValue) && value !== opposingValue) {
    const higher = value > opposingValue;
    const colour = higher ? 'corner-loss' : temperature ? 'temperature-cooler' : 'corner-gain';
    const arrow = node('span',higher ? '↑' : '↓','comparison-direction ' + colour);
    arrow.setAttribute('role','img');
    arrow.setAttribute('aria-label',temperature ? (higher ? 'Hotter' : 'Cooler') : (higher ? 'Higher' : 'Lower'));
    cell.append(arrow);
  }
  cell.append(content);
}

function renderComparedConditions() {
  const summaries = [stintComparison.current?.session,stintComparison.comparison?.session].map((session,index) => {
    const summary = session?.evoId ? stintComparison.evoTelemetry?.[index] : session?.sessionSummary;
    const temperature = channel => conditionRange(summary?.temperatureEndpoints?.[channel]
      ?.map(value => temperatureConditionLabel(value,channel)));
    const conditions = summary?.conditionEndpoints;
    const {wetness,wind} = additionalConditionLabels(conditions);
    const average = (values, format) => {
      const readings = (values ?? []).filter(Number.isFinite).map(format).filter(Number.isFinite);
      return readings.length ? readings.reduce((sum,value) => sum + value,0) / readings.length : undefined;
    };
    const temperatureAverage = channel => average(summary?.temperatureEndpoints?.[channel],value =>
      Number(number(convert('',value,'°C'),telemetryDecimalPlaces(summaryChannelKeys[channel]))));
    return [
      [sessionLength(session?.durationSeconds), Math.round(session?.durationSeconds)],
      [conditionRange(summary?.weatherEndpoints, ' through to ')],
      [temperature('track'),temperatureAverage('track')],
      [temperature('air'),temperatureAverage('air')],
      [wetness,average(conditions?.wetness,value => value >= 0 && value <= 1 ? Math.round(value * 100) : NaN)],
      [wind,average(conditions?.windSpeed,value => value >= 0 ? Math.round(convert('',value * 3.6,'km/h')) : NaN)]
    ];
  });
  const labels = ['Session Length','Weather',telemetryName(summaryChannelKeys.track,'Track Temp'),
    telemetryName(summaryChannelKeys.air,'Air Temp'),'Track Wetness','Wind'];
  const visibleConditions = isEvoWorkspace() ? [0,2,3] : labels.map((_,index) => index);
  $('session-compare-conditions').replaceChildren(...visibleConditions.map(index => {
    const row = node('tr');
    const heading = node('th',labels[index]);
    heading.scope = 'row';
    row.append(heading);
    const [[current,currentValue],[comparison,comparisonValue]] = summaries.map(values => values[index]);
    const temperature = index === 2 || index === 3;
    appendComparisonValue(row.insertCell(),current || '—',currentValue,comparisonValue,temperature);
    appendComparisonValue(row.insertCell(),comparison || '—',comparisonValue,currentValue,temperature);
    return row;
  }));
}

function comparisonStints(session) {
  const laps = session.laps ?? (session.lap ? [session.lap] : []);
  const numbers = practiceStints(laps);
  const groups = new Map();
  for (const item of laps) {
    const number = numbers.get(item.id);
    if (!number) continue;
    if (!groups.has(number)) groups.set(number, {session, number, laps:[]});
    groups.get(number).laps.push(item);
  }
  return [...groups.values()];
}

function stintForSelectedLap(stints, session, selectedLap) {
  if (!selectedLap) return undefined;
  const candidates = stints.filter(stint => stint.session.path === session.path);
  const exact = candidates.find(stint => stint.laps.some(item => item.id === selectedLap.id));
  if (exact) return exact;
  if (selectedLap.kind === 'out-lap') return candidates.find(stint => stint.laps[0].start >= selectedLap.end);
  return candidates.findLast(stint => stint.laps.at(-1).end <= selectedLap.start);
}

function stintTimedLaps(stint) {
  return stint.laps.filter(item => eligibleRecordLap(item) && !item.pitLaneAtBoundary);
}

const sessionSummaryTab = $('session-summary-title');
const compareSessionsTab = $('compare-sessions');
const compareSessionsPanel = $('compare-sessions-panel');

function selectSessionTab(tab) {
  const comparing = tab === compareSessionsTab;
  for (const button of [sessionSummaryTab,compareSessionsTab]) {
    button.setAttribute('aria-selected',String(button === tab));
    button.tabIndex = button === tab ? 0 : -1;
  }
  $('session-summary-panel').hidden = comparing;
  compareSessionsPanel.hidden = !comparing;
  if (comparing) refreshSessionComparison();
  else {
    stintComparison = undefined;
    redrawSummaryPlots();
  }
}

for (const tab of [sessionSummaryTab,compareSessionsTab]) {
  tab.onclick = () => selectSessionTab(tab);
  tab.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? sessionSummaryTab : event.key === 'End' ? compareSessionsTab :
      tab === sessionSummaryTab ? compareSessionsTab : sessionSummaryTab;
    if (next.disabled) return;
    selectSessionTab(next);
    next.focus();
  };
}
let stintComparison;

function refreshSessionComparison() {
  compareSessionsTab.disabled = !selected?.laps.some(item => item.kind === 'complete');
  if (compareSessionsPanel.hidden) return;
  if (compareSessionsTab.disabled) {
    selectSessionTab(sessionSummaryTab);
    return;
  }
  const selection = JSON.stringify([selected.path,lap?.id,reference?.session.path,reference?.lap.id]);
  if (stintComparison?.selection === selection && stintComparison.session === selected) {
    renderComparedConditions();
    return;
  }
  const stints = comparisonStints(selected);
  const referenceSession = reference?.imported ? {...reference.session, imported:true} : reference?.session;
  const current = stintForSelectedLap(stints,selected,lap) ?? stints.at(-1);
  const comparison = referenceSession && stintForSelectedLap(comparisonStints(referenceSession),referenceSession,reference.lap);
  stintComparison = {selection,session:selected,current,comparison,reads:new Map()};
  void renderStintComparison();
}

function renderStintTelemetryComparison(groups) {
  const temperatures = summaryTemperatureOptions.slice(0,5).map(([key,label]) =>
    [telemetryName(summaryChannelKeys[key] ?? key,label), '°C', key,
      (summary,lap) => summary?.peakTemperaturesByLap?.[key]?.[lap.id]]);
  const energy = (summary,lap) => summary?.energyUsedByLap?.[lap.id];
  const evo = Boolean(stintComparison?.session.evoId);
  const speed = ['Top Speed','km/h','Ground Speed',(summary,lap) =>
    evo ? summary?.topSpeedByLap?.[lap.id] : lap.topSpeed];
  const metrics = evo ? [...temperatures.slice(0,3),speed] : [...temperatures,
    speed,
    ['Most Virtual Energy Used','%','virtualEnergy',energy],
    ['Least Virtual Energy Used','%','virtualEnergy',energy,true]
  ];
  $('stint-telemetry-comparison').replaceChildren(...metrics.map(([label,unit,key,read,lowest]) => {
    const channel = summaryChannelKeys[key] ?? key;
    const readings = groups.map(({stint,timed},index) => {
      const summary = evo ? stintComparison.evoTelemetry?.[index] : stint?.session.sessionSummary;
      let best;
      for (const lap of timed) {
        const value = read(summary,lap);
        if (Number.isFinite(value) && (!best || (lowest ? value < best.value : value > best.value))) {
          best = {value,lap,session:stint.session};
        }
      }
      return best;
    });
    const row = node('tr');
    const heading = node('th',label);
    heading.scope = 'row';
    row.append(heading);
    const places = telemetryDecimalPlaces(channel,channel === 'Ground Speed' ? 1 : summaryDecimalDefault(channel));
    const shownValues = readings.map(reading => reading ? convert(channel,reading.value,unit) : undefined);
    for (const [index,reading] of readings.entries()) {
      const cell = row.insertCell();
      if (!reading) {
        cell.textContent = '—';
        continue;
      }
      const {lap,session} = reading;
      const shown = shownValues[index];
      const amount = number(shown,places) + (unit === '%' ? '%' : ' ' + displayUnit(channel,unit));
      const button = node('button',amount,'stint-telemetry-jump');
      button.type = 'button';
      if (lap.number != null) button.append(node('small',' · Lap ' + lap.number));
      button.dataset.tooltip = 'Show ' + label + ' in Telemetry';
      button.setAttribute('aria-label',button.dataset.tooltip + ' · ' + button.textContent);
      button.onclick = () => void openSummaryPoint(session,lap,key,shown,true);
      appendComparisonValue(cell,button,Number(number(shown,places)),Number(number(shownValues[1-index],places)),unit === '°C');
    }
    return row;
  }));
}

function evoStintTelemetry(data,timed) {
  const peakTemperaturesByLap = {}, topSpeedByLap = {}, temperatureEndpoints = {};
  const fuel = [], tyres = [];
  for (const [key, ,sources,metric] of evoStandardSummary) {
    if (key === 'air' || key === 'track') {
      const laps = Object.values(data[sources[0]]?.laps ?? {});
      temperatureEndpoints[key] = [laps[0]?.start,laps.at(-1)?.finish];
      continue;
    }
    const values = {};
    for (const lap of timed) {
      const samples = sources.flatMap(source => {
        const channel = data[source];
        const value = channel?.laps[lap.id]?.[metric];
        return Number.isFinite(value) ? [value * (key === 'Ground Speed' && channel.unit === 'm/s' ? 3.6 : 1)] : [];
      });
      if (!samples.length) continue;
      values[lap.id] = Math.max(...samples);
      if (key === 'Fuel Level' && values[lap.id] >= 0) fuel.push(values[lap.id]);
      if (key === 'tyres') {
        const means = sources.map(source => data[source]?.laps[lap.id]?.average).filter(Number.isFinite);
        if (means.length) tyres.push(means.reduce((sum,value) => sum + value,0) / means.length);
      }
    }
    if (key === 'Ground Speed') Object.assign(topSpeedByLap,values);
    else if (key !== 'Fuel Level') peakTemperaturesByLap[key] = values;
  }
  const mean = values => values.length ? values.reduce((sum,value) => sum + value,0) / values.length : undefined;
  return {peakTemperaturesByLap,topSpeedByLap,temperatureEndpoints,averages:
    [convert('Fuel Level',mean(fuel),'L'),convert('TyresTempCentre',mean(tyres),'°C')]};
}

async function renderStintComparison() {
  const state = stintComparison;
  if (!state) return;
  renderComparedConditions();
  const render = {};
  state.render = render;
  const {current,comparison} = state;
  const details = id => compareSessionsPanel.querySelector('#stint-compare-' + id);
  const groups = [current,comparison].map(stint => {
    const timed = stint ? stintTimedLaps(stint) : [];
    const times = timed.map(item => item.time);
    const limit = slowPaceLimit(times);
    return {stint,timed,stats:timingStats(times.filter(time => time <= limit))};
  });
  renderStintTelemetryComparison(groups);
  const body = details('metrics');
  const status = details('status');
  let failed = false;
  function paint(telemetry = []) {
    const values = groups.map(({stint,timed,stats},index) => [
      stint ? timed.length : undefined, stats.median, stats.spread, ...(telemetry[index] ?? [undefined,undefined])
    ]);
    const delta = (a,b) => Number.isFinite(a) && Number.isFinite(b) ? a - b : undefined;
    const rows = [
      ['Timed Laps',0,''],['Median Lap Time',3,'s'],['Pace Spread',3,'s'],
      ['Avg Fuel per Lap',2,displayUnit('Fuel Level','L'),'fuel'],
      ['Avg Tyres Temp',1,displayUnit('TyresTempCentre','°C'),'temperature']
    ];
    body.replaceChildren(...rows.map(([label,digits,unit,metric],index) => {
      const row = node('tr');
      const title = node('th',label);
      title.scope = 'row';
      if (label === 'Pace Spread') {
        title.dataset.tooltip = 'Slowest minus fastest timed lap. With five or more timed laps, laps over 130% of the median are excluded.';
        title.dataset.tooltipDefault = '';
      }
      row.append(title);
      const [a,b] = values.map(group => group[index]);
      const format = value => index === 1 ? lapTime(value,digits) :
        Number.isFinite(value) ? number(value,digits) + (unit ? ' ' + unit : '') : '—';
      const change = delta(a,b);
      const roundedA = Number(number(a,digits)), roundedB = Number(number(b,digits));
      const temperature = metric === 'temperature';
      appendComparisonValue(row.insertCell(),format(a),roundedA,roundedB,temperature);
      appendComparisonValue(row.insertCell(),format(b),roundedB,roundedA,temperature);
      const deltaCell = row.insertCell();
      const deltaClass = unit === 's' ? timeDeltaClass(change) : undefined;
      if (deltaClass) deltaCell.classList.add(deltaClass);
      const roundedChange = Number(number(change,digits));
      const deltaText = unit === 's' ? timeGapLabel(change) : Number.isFinite(roundedChange)
        ? (roundedChange > 0 ? '+' : roundedChange < 0 ? '−' : '') + number(Math.abs(roundedChange),digits) + (unit ? ' ' + unit : '') : '—';
      if (metric) appendComparisonValue(deltaCell,deltaText,roundedChange,0,temperature);
      else deltaCell.textContent = deltaText;
      return row;
    }));
  }
  paint();
  const canRead = ({stint,timed}) => timed.length && (stint.session.evoId || !stint.session.imported);
  const pending = groups.some(canRead);
  status.hidden = !pending;
  status.textContent = pending ? 'Loading stint telemetry…' : '';
  const telemetry = await Promise.all(groups.map(async ({stint,timed}) => {
    if (!canRead({stint,timed})) return;
    const {session} = stint;
    const key = JSON.stringify([session.path,session.evoId ? null : stint.number]);
    if (!state.reads.has(key)) state.reads.set(key,(session.evoId
      ? lmu.evoSummary(session.evoId,evoStandardSummary.flatMap(([, ,sources]) => sources))
      : lmu.summaryChannels(session.path,['Fuel Level','TyresTempCentre'],timed.map(item => item.id))).catch(error => {
        state.reads.delete(key);
        throw error;
      }));
    try {
      const readings = await state.reads.get(key);
      if (session.evoId) return evoStintTelemetry(readings,timed);
      const fuel = readings['Fuel Level'];
      const samples = Object.values(fuel?.values ?? {}).filter(Number.isFinite);
      const average = samples.length ? samples.reduce((total,value) => total + value,0) / samples.length : undefined;
      const tyres = readings.TyresTempCentre;
      return {averages:[
        convert('Fuel Level',average,fuel?.unit || 'L'),
        convert('TyresTempCentre',tyres?.average,tyres?.unit || '°C')
      ]};
    } catch {
      failed = true;
    }
  }));
  if (stintComparison !== state || state.render !== render || compareSessionsPanel.hidden) return;
  if (state.session.evoId) {
    state.evoTelemetry = telemetry;
    renderStintTelemetryComparison(groups);
    renderComparedConditions();
  }
  paint(telemetry.map(reading => reading?.averages));
  status.hidden = !failed;
  status.textContent = failed ? 'Some stint telemetry could not be loaded. Lap timing is still available.' : '';
}

function renderSessionSummary() {
  refreshSessionComparison();
  void updatePracticeReview();
  updateBestLapExport();
  renderMapSectorTimes();
  const flag = trackCountryFlag(selected?.trackName,selected?.track);
  $('map-track-flag').replaceChildren(...(flag ? [flag] : []));
  const summary = selected?.sessionSummary;
  const evo = isEvoWorkspace();
  const hidden = hiddenSummaryChannels();
  const evoCharts = evo ? evoSummaryCharts(selected,hidden) : null;
  const evoConditions = evo && selected?.evoId && evoSummaryRead?.id === selected.evoId ? evoSummaryRead.data : undefined;
  renderAdditionalConditions(evo ? undefined : summary?.conditionEndpoints);
  $('map-session-length').textContent = sessionLength(selected?.durationSeconds);
  $('map-weather').parentElement.hidden = evo;
  $('map-weather').textContent = conditionRange(summary?.weatherEndpoints, ' through to ') || '—';
  for (const channel of ['track','air']) {
    $('map-' + channel + '-label').textContent = telemetryName(summaryChannelKeys[channel], channel === 'track' ? 'Track Temp' : 'Air Temp') + ':';
    const source = evoConditions?.[evoConditionSources[channel]];
    const archiveLap = source?.laps?.[0];
    const readings = evo ? source?.recording ?? [archiveLap?.start, archiveLap?.finish] : summary?.temperatureEndpoints?.[channel];
    for (const [index, bound] of ['start','finish'].entries()) {
      const value = readings?.[index];
      $('map-' + channel + '-' + bound).textContent = temperatureConditionLabel(value,channel) || '—';
    }
  }
  const chartOptions = evoCharts ?? [
    ...summaryTemperatureOptions.map(([key, label]) => [key, telemetryName(summaryChannelKeys[key] ?? key, label), displayUnit('','°C'),
      Object.fromEntries(Object.entries(summary?.peakTemperaturesByLap?.[key] ?? {}).map(([id,value]) => [id,convert('',value,'°C')])),
      (summary?.chartEndpoints?.[key] ?? summary?.temperatureEndpoints?.[key])?.map(value => convert('',value,'°C'))]),
    ['virtualEnergy', telemetryName('virtualEnergy'), '%', summary?.energyUsedByLap]
  ].filter(([key]) => !hidden.has(key));
  if (!evo) chartOptions.push(...extraSummaryOptions(selected));
  orderSummaryOptions(chartOptions, ([key]) => key);
  for (const {setting,key,channels,label} of summaryTemperaturePairs) {
    if (!viewChannelSetting(setting) || channels.some(channel => !chartOptions.some(([key]) => key === channel))) continue;
    const [first,second] = channels.map(channel => chartOptions.findIndex(([key]) => key === channel));
    const [, , unit, firstValues] = chartOptions[first];
    const [, , , secondValues] = chartOptions[second];
    chartOptions.splice(Math.max(first,second),1);
    chartOptions.splice(Math.min(first,second),1,[key,label,unit,firstValues,undefined,secondValues]);
  }
  $('session-highlights').hidden = !chartOptions.length;
  summaryPlots.clear();
  const charts = $('session-charts');
  charts.replaceChildren(...chartOptions.map(option => summaryChart(...option)));
  observeSummaryPlots();

  renderInCarSettings();
}
function lapSetting(channel, currentLap) {
  if (!channel || !currentLap) return {};
  let initial, current;
  let changes = 0;
  for (let index = 0; index < channel.times.length; index++) {
    const time = channel.times[index];
    if (time >= currentLap.end) break;
    const value = channel.rows[index][channel.rate ? 0 : 1];
    if (!Number.isFinite(value)) continue;
    if (time <= currentLap.start) initial = value;
    else if (current !== undefined && current !== value) changes++;
    current = value;
  }
  return {initial, final:current, changes};
}
function renderInCarSettings() {
  const summary = selected?.sessionSummary;
  const hidden = hiddenSummaryChannels();
  const isHypercar = selected?.carClass === 'Hypercar';
  const visibleSettings = inCarSettings.filter(([key]) =>
    key !== 'FuelMixtureMap' && !(selected?.evoId && key === 'TCSlipAngle') &&
    !hidden.has(key) && (key !== 'Brake Migration' || isHypercar));
  const visibleHypercarSettings = isHypercar
    ? hypercarSetupOptions.filter(([key]) => !hidden.has(key) && summary?.hypercarSetup?.[key])
    : [];
  $('session-settings-group').hidden = !(visibleSettings.length || visibleHypercarSettings.length);
  const settingsList = $('session-settings');
  const evoLabels = {TCLevel:'TC', TCCut:'TC2'};
  const settingRow = (key, label, value) => {
    const row = node('div');
    row.append(node('dt', telemetryName(key, selected?.evoId ? evoLabels[key] ?? label : label)), value);
    return row;
  };
  settingsList.replaceChildren(...visibleSettings.map(([channel, label]) => {
    const event = lapSetting(primary?.channels[channel], primary?.lap);
    function format(value) {
      if (channel !== 'Brake Bias Rear') {
        const places = telemetryDecimalPlaces(channel, null);
        return places === null ? Number(value.toFixed(2)).toString() : number(value, places);
      }
      // Observed LMU recordings store rear brake bias as a fraction.
      const rear = value >= 0 && value <= 1 ? value * 100 : value;
      const places = telemetryDecimalPlaces(channel);
      return number(100 - rear, places) + ':' + number(rear, places);
    }
    const value = node('dd', event.initial === undefined ? '—' : format(event.initial));
    if (event?.changes) {
      value.dataset.tooltip = 'Start ' + (event.initial === undefined ? '—' : format(event.initial)) + ' · Finish ' + format(event.final);
      value.append(' ', node('small', '(' + event.changes + (event.changes === 1 ? ' change)' : ' changes)')));
    }
    return settingRow(channel, label, value);
  }));
  for (const [key, label] of visibleHypercarSettings) {
    const value = node('dd', summary.hypercarSetup[key] + ' (setup)');
    value.dataset.tooltip = 'Value from the recorded car setup.';
    settingsList.append(settingRow(key, label, value));
  }
}
function updateContext() {
  if (!ready) return;
  $('map-status').textContent = lap.validity === 'official' ? ''
    : lap.time ? '' : lap.kind === 'complete'
      ? lap.validity === 'no official time' ? 'No official time' : 'No recorded time' : lap.kind;
}
const sectorZoomButtons = [...document.querySelectorAll('[data-zoom-sector]')];
const graphAxisButtons = [...$('telemetry-graphs-toolbar').querySelectorAll('[data-graph-axis]')];
function updateGraphAxisButtons() {
  for (const button of graphAxisButtons) {
    const distance = button.dataset.graphAxis === 'distance';
    button.disabled = !ready || distance && !primary?.useDistance;
    button.setAttribute('aria-pressed', String(distance === usesDistanceAxis()));
  }
}
for (const button of graphAxisButtons) button.onclick = () => setGraphAxis(button.dataset.graphAxis);

function setGraphAxis(axis) {
  const distance = axis === 'distance';
  if (!ready || distance === usesDistanceAxis() || distance && !primary.useDistance) return;
  const wholeLap = isWholeLapRange(range);
  const times = range.map(position => graphTime(primary, position));
  const scroller = graphScrollContainer();
  const scrollTop = scroller.scrollTop;
  graphAxis = axis;
  cursor = graphPosition(primary, playTime);
  const next = times.map(time => graphPosition(primary, time));
  if (wholeLap || next[1] - next[0] <= .01) resetZoom();
  else range = next;
  trackCameraOverride = undefined;
  if (previousTrackCamera) previousTrackCamera.override = undefined;
  updateSectorZoom(primary);
  buildCharts();
  buildChannels();
  scroller.scrollTop = scrollTop;
  if (secondary) message(referenceAlignmentMessage());
}
function updateSectorZoom(data) {
  const bounds = new Map();
  const channel = data?.channels['Current Sector'];
  if (channel) {
    const {start, end} = data.lap;
    const firstSample = Math.min(start + .03, end);
    let from = start;
    let state = sample(channel, firstSample)?.[0];
    const addInterval = until => {
      // LMU uses 0 for the third sector.
      const sector = state === 0 ? 3 : state;
      if (![1, 2, 3].includes(sector) || until - from < .1) return;
      const left = graphPosition(data, from), right = graphPosition(data, until);
      if (right - left <= .01) return;
      const previous = bounds.get(sector);
      if (!previous || right - left > previous[1] - previous[0]) bounds.set(sector, [left, right]);
    };
    for (const [time, next] of channel.rows) {
      if (time <= firstSample || time >= end || next === state) continue;
      addInterval(time);
      from = time;
      state = next;
    }
    addInterval(end);
  }
  if (!bounds.size) {
    const reported = selected?.evoId ? reportedSectorBoundaries(data?.lap) : [];
    const times = reported.length ? reported : mappedSectorBoundaries(data);
    times.slice(1).forEach((end,index) => {
      bounds.set(index + 1,[graphPosition(data,times[index]),graphPosition(data,end)]);
    });
  }
  for (const button of sectorZoomButtons) {
    const sectorRange = bounds.get(Number(button.dataset.zoomSector));
    button.disabled = !sectorRange;
    button.onclick = sectorRange ? () => {
      stop();
      selection = null;
      zoomToTelemetryRange([...sectorRange]);
    } : null;
  }
}
function resetZoom() {
  if (!primary) return;
  const [from, to] = graphExtent(primary);
  range = [from, Math.max(to, from + .01)];
  restoreTrackCamera();
  scheduleRender();
}
function isWholeLapRange([start, end]) {
  const [from, to] = graphExtent(primary);
  return start <= from + .01 && end >= to - .01;
}
function setTelemetryZoom(next) {
  range = next;
  if (isWholeLapRange(next)) {
    restoreTrackCamera();
    return;
  }
  previousTrackCamera ??= {mode:trackCameraMode.value, camera:{...trackCamera}, override:trackCameraOverride};
  trackCameraMode.value = 'section';
  updateTrackZoomButtons();
  trackCameraOverride = undefined;
}
function zoomToTelemetryRange(next, start = next[0]) {
  const keepPin = pinned && cursor >= next[0] && cursor <= next[1];
  setTelemetryZoom(next);
  if (keepPin) {
    scheduleRender();
    return;
  }
  pinned = false;
  updatePin();
  seek(start,false);
}
function availableChannels() {
  if (!ready) return [];
  return [...new Set([...Object.keys(primary.channels), ...Object.keys(secondary?.channels || {})])]
    .sort((a, b) => a.localeCompare(b));
}
function orderedChannels() {
  const available = new Set(availableChannels());
  return [...enabled].filter(name => available.has(name));
}
function buildChannels(updateSelector = true) {
  if (!ready) return;
  readoutRows = [];
  const rows = orderedChannels().map(name => {
    const row = node('div', undefined, 'channel');
    const read = node('div', undefined, 'reading');
    const a = node('span', '—', 'selected-color');
    const b = node('span', '—', 'reference-color');
    read.append(a);
    if (visibleReferenceLap()) read.append(b);
    row.append(node('h3', telemetryName(name), 'channel-title'), read);
    readoutRows.push({name, a, b});
    return row;
  });
  $('channel-list').replaceChildren(...rows);
  if (!rows.length) $('channel-list').append(node('p', 'Use Select Telemetry Channels to show their values here.', 'explanatory-text'));
  if (updateSelector && channelDialog.open && channelPicker.evo === isEvoWorkspace()) {
    channelPicker.channels = availableChannels();
    channelPicker.selection = new Set(enabled);
    if ($('channel-order-pane').hidden) buildChannelSelector(); else buildChannelOrder();
  }
  scheduleRender();
}
let channelPicker;
function shownChannels() {
  const {evo,channels} = channelPicker;
  const filter = $('channel-search').value.trim().toLowerCase();
  return channels.filter(name => name.toLowerCase().includes(filter) || telemetryName(name,undefined,evo).toLowerCase().includes(filter));
}
function updateChannelCount() {
  const {channels,selection} = channelPicker;
  $('channel-count').textContent = channels.filter(name => selection.has(name)).length + ' of ' + channels.length + ' enabled';
}
function saveChannelPicker() {
  const {evo,selection} = channelPicker;
  save({enabled:[...selection]},{evo});
  if (evo === isEvoWorkspace()) {
    enabled = new Set(selection);
    buildChannels(false);
  }
}
function buildChannelSelector() {
  const options = shownChannels().map(name => {
    const label = node('label');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = channelPicker.selection.has(name);
    box.addEventListener('change', () => {
      if (box.checked) channelPicker.selection.add(name); else channelPicker.selection.delete(name);
      saveChannelPicker();
      updateChannelCount();
    });
    label.append(box, telemetryName(name,undefined,channelPicker.evo));
    return label;
  });
  $('channel-options').replaceChildren(...options);
  if (!options.length) $('channel-options').append(node('p', 'No channels found.'));
  updateChannelCount();
}

function buildChannelOrder(movedName, direction) {
  const {evo,channels,selection} = channelPicker;
  const names = [...selection].filter(name => channels.includes(name));
  let focusButton;
  const rows = names.map((name, index) => {
    const row = node('li');
    const label = telemetryName(name,undefined,evo);
    row.append(node('span', label));
    for (const [offset, symbol, action] of [[-1, '↑', 'up'], [1, '↓', 'down']]) {
      const button = node('button', symbol);
      button.setAttribute('aria-label', 'Move ' + label + ' ' + action);
      const neighbor = names[index+offset];
      button.disabled = neighbor === undefined;
      button.onclick=()=>{
        const order = [...channelPicker.selection];
        const from = order.indexOf(name);
        const to = order.indexOf(neighbor);
        [order[from], order[to]] = [order[to], order[from]];
        channelPicker.selection = new Set(order);
        saveChannelPicker();
        buildChannelOrder(name, offset);
      };
      if (name === movedName && !button.disabled && (!focusButton || offset === direction)) focusButton = button;
      row.append(button);
    }
    return row;
  });
  $('channel-order-options').replaceChildren(...rows);
  $('channel-order-empty').hidden = names.length > 0;
  focusButton?.focus();
}
function showChannelMode(order) {
  $('channel-select-tab').setAttribute('aria-pressed', String(!order));
  $('channel-order-tab').setAttribute('aria-pressed', String(order));
  $('channel-select-pane').hidden = order;
  $('channel-order-pane').hidden = !order;
  if (order) buildChannelOrder(); else buildChannelSelector();
}

function updateMergePicker() {
  const filter = $('merge-search').value.trim().toLowerCase();
  const names = [...new Set([...availableChannels(), ...mergeChoices])].filter(name => name !== mergeChart.channelName && (name.toLowerCase().includes(filter) || telemetryName(name).toLowerCase().includes(filter)) &&
    (mergeChoices.has(name) || [primary, secondary].some(data => data?.channels[name]?.rows.some(row => {
      const channel = data.channels[name];
      return (channel.rate ? row : row.slice(1)).some(Number.isFinite);
    }))));
  $('merge-options').replaceChildren(...names.map(name => {
    const label = node('label');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = mergeChoices.has(name);
    box.addEventListener('change', () => {
      if (box.checked && mergeChoices.size < maxChartOverlays) mergeChoices.add(name);
      else if (!box.checked) mergeChoices.delete(name);
      box.checked = mergeChoices.has(name);
      updateMergeCount();
    });
    const unit = displayUnit(name,(primary.channels[name] || secondary?.channels[name])?.unit);
    label.append(box, telemetryName(name) + (unit ? ' · ' + unit : ''));
    return label;
  }));
  if (!names.length) $('merge-options').append(node('p','No numeric channels found.'));
  updateMergeCount();
}
function updateMergeCount() {
  $('merge-count').textContent = mergeChoices.size + ' of ' + maxChartOverlays + ' selected';
  for (const box of $('merge-options').querySelectorAll('input')) {
    box.disabled = !box.checked && mergeChoices.size >= maxChartOverlays;
  }
}
function chartOverlayChannels(key) {
  const saved = viewChannelSetting('chartOverlays')?.[key] ?? (key === 'delta' ? viewChannelSetting('deltaChannels') : []);
  return Array.isArray(saved) ? [...new Set(saved)].slice(0,maxChartOverlays) : [];
}
function openMerge(key, title, channelName, mergeButton) {
  if (!ready) return;
  mergeChart = {key,channelName};
  mergeChoices = new Set(chartOverlayChannels(key).filter(name => name !== channelName));
  $('merge-title').textContent = title + ' Overlays';
  $('merge-search').value = '';
  const dialog = $('merge-dialog');
  mergeButton.ownerDocument.body.append(dialog);
  dialog.showModal();
  updateMergePicker();
  $('merge-search').focus();
}
$('merge-search').oninput = updateMergePicker;
$('cancel-merge').onclick = () => $('merge-dialog').close();
$('merge-form').onsubmit = event => {
  event.preventDefault();
  const column = graphScrollContainer();
  const scrollTop = column.scrollTop;
  const {key} = mergeChart;
  save({chartOverlays:{...viewChannelSetting('chartOverlays'),[key]:[...mergeChoices]}});
  $('merge-dialog').close();
  buildCharts();
  column.scrollTop = scrollTop;
  chartRows.find(row => row.key === key)?.edit.focus({preventScroll:true});
};
function colorControl(label, key, fallback, onChange) {
  const input = node('input',undefined,'chart-color');
  input.type = 'color';
  input.value = graphColor(key,fallback);
  input.dataset.tooltip = label + ' colour';
  input.setAttribute('aria-label', input.dataset.tooltip);
  input.addEventListener('input', () => {
    const colors = {...viewChannelSetting('colors'),[key]:input.value};
    if (isEvoWorkspace()) settings.evoChannelView = {...settings.evoChannelView,colors};
    else settings.colors = colors;
    onChange();
  });
  input.addEventListener('change', () => save({colors:viewChannelSetting('colors')}));
  return input;
}

function canvasFont() { return 14 * textScale() + 'px Consolas, monospace'; }
function xBounds(width) {
  const left = 72 * textScale();
  return [left, Math.max(left + 3, width - 30 * textScale())];
}
function orderTelemetryGraphs(items, key, order = viewChannelSetting('graphOrder') ?? []) {
  const rank = new Map(order.map((name, index) => [name,index]));
  const position = name => name === 'delta' ? -1 : rank.get(name) ?? Infinity;
  return [...items].sort((a,b) => position(key(a)) - position(key(b)));
}

function showGraphOrder(show, movedKey, direction) {
  $('graph-select-tab').setAttribute('aria-pressed', String(!show));
  $('graph-order-tab').setAttribute('aria-pressed', String(show));
  $('graph-select-pane').hidden = show;
  $('graph-order-pane').hidden = !show;
  if (!show) return;
  const active = orderTelemetryGraphs(
    [...$('graph-options').querySelectorAll('input:checked:not(:disabled)')],
    input => input.value, displayPicker.graphOrder);
  let focus;
  $('graph-order-options').replaceChildren(...active.map((input, index) => {
    const key = input.value;
    const label = displayPicker.graphLabels.get(key);
    const row = node('li');
    row.append(node('span', label));
    for (const [offset, symbol, action] of [[-1,'↑','up'],[1,'↓','down']]) {
      const button = node('button', symbol);
      button.type = 'button';
      button.setAttribute('aria-label', 'Move ' + label + ' ' + action);
      const neighbor = active[index + offset];
      button.disabled = !neighbor;
      button.onclick = () => {
        const order = displayPicker.graphOrder;
        const from = order.indexOf(key), to = order.indexOf(neighbor.value);
        [order[from], order[to]] = [order[to], order[from]];
        displayPicker.reordered = true;
        showGraphOrder(true, key, offset);
      };
      if (key === movedKey && !button.disabled && (!focus || offset === direction)) focus = button;
      row.append(button);
    }
    return row;
  }));
  $('graph-order-empty').hidden = active.length > 0;
  focus?.focus();
}
$('graph-select-tab').onclick = () => showGraphOrder(false);
$('graph-order-tab').onclick = () => showGraphOrder(true);

let displayPicker;
function openDisplayPicker(title, key, options, apply, evo) {
  if ($('graph-dialog').open) return;
  displayPicker = {key, apply, evo};
  const isSummary = key === 'hiddenSummary';
  $('graph-picker-tabs').hidden = isSummary;
  showGraphOrder(false);
  if (!isSummary) {
    displayPicker.graphLabels = new Map(options.map(([label,name]) => [name,label]));
    const savedOrder = viewChannelSetting('graphOrder',evo) ?? [];
    const order = orderTelemetryGraphs(options, ([,name]) => name, savedOrder).map(([,name]) => name);
    const listed = new Set(order);
    displayPicker.graphOrder = [...order,...savedOrder.filter(name => !listed.has(name))];
  }
  const list = $('graph-options');
  list.classList.toggle('summary-channel-options', isSummary);
  $('graph-dialog-title').textContent = title;
  const summaryNote = $('summary-channel-note');
  summaryNote.hidden = !isSummary;
  if (isSummary) {
    summaryNote.textContent = evo
      ? 'Top speed, peak RPM, peak temperatures and peak tyre pressures show the highest reading per lap. Fuel shows usage per lap. Finish-line channels show the last recorded reading for each lap.'
      : 'Top Speed, RPM peak, temperatures, and tyre pressures show the highest reading per lap. Virtual Energy and Fuel show usage per lap. Finish-line channels show the last reading before the crossing. ABS and TC time active is measured in seconds.';
  }
  for (const {setting,channels} of summaryTemperaturePairs) {
    const input = $(setting);
    input.parentElement.hidden = !isSummary || (evo &&
      !channels.every(channel => options.some(([,key]) => key === channel)));
    input.checked = viewChannelSetting(setting,evo) === true;
  }
  $('graph-options-search').value = '';
  $('graph-options-empty').hidden = true;
  const hidden = isSummary ? hiddenSummaryChannels(evo) : new Set(viewChannelSetting(key,evo) ?? defaultHiddenGraphs);
  list.replaceChildren(...options.map(([title, value, checked, noData]) => {
    const label = node('label');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.value = value;
    checkbox.checked = !isSummary && value === 'delta' ? true : (checked ?? !hidden.has(value));
    checkbox.disabled = !isSummary && value === 'delta';
    if (checked !== undefined) checkbox.dataset.extraChannel = '';
    label.append(checkbox, title);
    if (noData) label.append(node('small','No Data','graph-option-no-data'));
    if (!isSummary) return label;
    const row = node('div', undefined, 'summary-channel-option');
    const swatch = node('input', undefined, 'chart-color');
    swatch.type = 'color';
    swatch.dataset.summaryChannel = value;
    swatch.defaultValue = summaryChannelColour(value,evo);
    swatch.setAttribute('aria-label', title + ' Colour');
    row.append(label,swatch);
    for (const [direction, symbol] of [['up', '↑'], ['down', '↓']]) {
      const button = node('button', symbol);
      button.type = 'button';
      button.dataset.move = direction;
      button.setAttribute('aria-label', 'Move ' + title + ' ' + direction);
      button.onclick = () => {
        const visible = [...list.children].filter(item => !item.hidden);
        const target = visible[visible.indexOf(row) + (direction === 'up' ? -1 : 1)];
        if (!target) return;
        list.insertBefore(row, direction === 'up' ? target : target.nextElementSibling);
        displayPicker.reordered = true;
        updateSummaryMoveButtons();
        (button.disabled ? checkbox : button).focus();
      };
      row.append(button);
    }
    return row;
  }));
  if (isSummary) updateSummaryMoveButtons();
  $('graph-dialog').showModal();
  $('graph-options-search').focus();
}
function updateSummaryMoveButtons() {
  const visible = [...$('graph-options').children].filter(row => !row.hidden);
  visible.forEach((row, index) => {
    row.querySelector('[data-move="up"]').disabled = index === 0;
    row.querySelector('[data-move="down"]').disabled = index === visible.length - 1;
  });
}
$('graph-options-search').oninput = event => {
  const query = event.target.value.trim().toLowerCase();
  let matches = 0;
  for (const row of $('graph-options').children) {
    const input = row.querySelector('input');
    row.hidden = !input.closest('label').textContent.toLowerCase().includes(query) && !input.value.toLowerCase().includes(query);
    if (!row.hidden) matches++;
  }
  if (displayPicker.key === 'hiddenSummary') updateSummaryMoveButtons();
  $('graph-options-empty').hidden = matches > 0;
};
function graphHasLapData(data, name) {
  const channel = data?.channels[name];
  if (!channel?.times.length) return false;
  const hasValue = (row,offset) => row?.some((value,index) =>
    index >= offset && (Number.isFinite(value) || typeof value === 'boolean'));
  const {start,end} = data.lap;
  const offset = channel.rate ? 0 : 1;
  const first = lowerBound(channel.times,start - 1e-6);
  if (!channel.rate && hasValue(sample(channel,start),0)) return true;
  for (let i = first; i < channel.times.length && channel.times[i] < end; i++) {
    if (hasValue(channel.rows[i],offset)) return true;
  }
  return false;
}

function openGraphPicker(event, evo = isEvoWorkspace()) {
  const dialog = $('graph-dialog');
  if (dialog.open) return;
  const owner = event.currentTarget.ownerDocument;
  if (owner !== document) owner.body.append(dialog);
  const active = evo === isEvoWorkspace();
  const chosen = new Set(viewChannelSetting('extraGraphChannels',evo));
  const hidden = new Set(viewChannelSetting('hiddenGraphs',evo) ?? defaultHiddenGraphs);
  const recorded = evo ? evoSettingsChannels() : [
    ...(active ? availableChannels() : []), ...sessions.flatMap(session => session.summaryChannels ?? [])
  ];
  const names = new Set([...chosen, ...(viewChannelSetting('graphOrder',evo) ?? []).filter(name => name !== 'delta'), ...recorded]);
  const extra = [...names].filter(name => !builtInGraphKeys.has(name)).sort((a, b) => a.localeCompare(b))
    .map(name => [telemetryName(name,undefined,evo), name, chosen.has(name) && !hidden.has(name)]);
  const supported = evo ? chartSpecs.filter(([,key]) =>
    key === 'tyres' ? Object.keys(tyreChannels).some(name => recorded.has(name)) : recorded.has(key)) : chartSpecs;
  const options = [[deltaTitle(),'delta'], ...supported.map(([label,key]) => [telemetryGraphName(key,label,evo),key]), ...extra];
  const annotated = active && ready ? options.map(([label,key,checked]) => {
    const name = key === 'tyres' ? tyreName() : key;
    const hasData = key === 'delta' ? canPlotDelta() :
      graphHasLapData(primary,name) || graphHasLapData(secondary,name);
    return [label,key,checked,!hasData];
  }) : options;
  openDisplayPicker('Select Active Telemetry Graphs', 'hiddenGraphs', annotated, () => {
    if (ready) buildCharts();
  },evo);
}
$('choose-graphs').onclick=openGraphPicker;
$('settings-graphs').onclick=event => openGraphPicker(event,isEvoSettingsPanel());
const telemetryNameFields = $('telemetry-name-fields');
function telemetryDecimalDefaultLabel(key) {
  const inherited = key === 'tyres' ? null : {tyres:telemetryDisplaySetting('telemetryDecimals',isEvoSettingsPanel()).tyres};
  return 'Default (' + telemetryDecimalPlaces(key, summaryDecimalDefault(key), inherited) + ')';
}

function renderTelemetryData() {
  const evo = isEvoSettingsPanel();
  const names = evo ? evoSettingsChannels() : new Set([
    ...defaultTelemetryNames.keys(), ...Object.keys(settings.telemetryNames ?? {}),
    ...Object.keys(settings.telemetryDecimals ?? {}), ...Object.values(builtIn).flat(),
    ...summaryTemperatureOptions.map(([key]) => summaryChannelKeys[key] ?? key),
    ...derivedSummaryChannels.keys(),
    ...(selected?.evoId ? [] : availableChannels()), ...sessions.flatMap(session => session.summaryChannels ?? [])
  ]);
  const channels = [...names].map(key => ({
    key,
    source:summaryTemperatureOptions.find(([name]) => name === key)?.[1] ??
      derivedSummaryChannels.get(key)?.[1] ?? (key === 'virtualEnergy' ? 'Virtual Energy summary' : key)
  })).sort((a,b) => a.source.localeCompare(b.source));
  telemetryNameFields.replaceChildren(...channels.map(({key,source}) => {
    const row = node('div', undefined, 'telemetry-display-row');
    const input = node('input');
    input.type = 'text';
    input.dataset.channel = key;
    input.maxLength = 80;
    input.placeholder = defaultTelemetryNames.get(key) ?? key;
    input.value = telemetryName(key,undefined,evo);
    input.setAttribute('aria-label', source + ' display name');
    const decimals = node('select');
    decimals.dataset.channel = key;
    decimals.setAttribute('aria-label', source + ' decimal places');
    decimals.disabled = key === 'Engine RPM' || key === 'Gear';
    option(decimals,telemetryDecimalDefaultLabel(key),'');
    for (let places = 0; places <= 6; places++) option(decimals,String(places),String(places));
    decimals.value = decimals.disabled ? '0' : String(telemetryDisplaySetting('telemetryDecimals',evo)[key] ?? '');
    row.append(node('span', source), input, decimals);
    return row;
  }));
  $('telemetry-names-search').value = '';
  telemetryNameFields.scrollTop = 0;
  $('telemetry-data-status').textContent = evo && !channels.length ? 'Import an EVO recording to list its telemetry channels.' : '';
}
$('telemetry-names-search').oninput = event => {
  const query = event.target.value.trim().toLowerCase();
  for (const input of telemetryNameFields.querySelectorAll('input[type=text]')) {
    input.parentElement.hidden = ![input.dataset.channel, input.value, input.placeholder, input.parentElement.firstElementChild.textContent]
      .some(text => text.toLowerCase().includes(query));
  }
};
$('cancel-telemetry-names').onclick = renderTelemetryData;
$('telemetry-names-form').onsubmit = event => {
  event.preventDefault();
  const evo = isEvoSettingsPanel();
  const names = new Map(Object.entries(telemetryDisplaySetting('telemetryNames',evo)));
  for (const input of telemetryNameFields.querySelectorAll('input[type=text]')) {
    const key = input.dataset.channel;
    const value = input.value.trim();
    if (value && value !== (defaultTelemetryNames.get(key) ?? key)) names.set(key,value);
    else names.delete(key);
  }
  const telemetryDecimals = {...telemetryDisplaySetting('telemetryDecimals',evo)};
  const decimalSelects = telemetryNameFields.querySelectorAll('select');
  for (const decimals of decimalSelects) {
    const key = decimals.dataset.channel;
    if (decimals.disabled || decimals.value === '') delete telemetryDecimals[key];
    else telemetryDecimals[key] = Number(decimals.value);
  }
  save(evo ? {evoTelemetryNames:Object.fromEntries(names),evoTelemetryDecimals:telemetryDecimals} :
    {telemetryNames:Object.fromEntries(names),telemetryDecimals});
  for (const decimals of decimalSelects) {
    decimals.options[0].textContent = telemetryDecimalDefaultLabel(decimals.dataset.channel);
  }
  if (view === 'records') renderRecords();
  for (const input of telemetryNameFields.querySelectorAll('input')) input.defaultValue = input.value;
  $('telemetry-data-status').textContent = 'Telemetry data settings saved.';
  renderSessionSummary();
  if (ready) {
    buildChannels();
    buildCharts();
  }
};
function openSummaryChannelPicker(event, evo = isEvoWorkspace()) {
  const dialog = $('graph-dialog');
  const owner = event?.currentTarget?.ownerDocument;
  if (dialog.open) return;
  if (owner && owner !== document) owner.body.append(dialog);
  let options;
  if (evo) {
    options = evoSummaryOptions(selected?.evoId ? selected : undefined).map(([key,label, , ,enabled]) => [label,key,enabled]);
  } else {
    options = [
      ...summaryTemperatureOptions, ['virtualEnergy', 'Virtual Energy Usage per Lap']
    ].map(([key, label]) => [telemetryName(summaryChannelKeys[key] ?? key, label, false), key]);
    const chosen = new Set(viewChannelSetting('extraSummaryChannels',false));
    const session = isEvoWorkspace() ? lmuViewerSelection?.session : selected;
    const names = availableSummaryChannels(session?.summaryChannels ?? sessions.flatMap(item => item.summaryChannels ?? []));
    for (const name of [...names].filter(name => !defaultSummaryChannels.has(name)).sort((a, b) => a.localeCompare(b))) {
      options.push([extraSummaryName(name,false), name, chosen.has(name)]);
    }
  }
  const ordered = orderSummaryOptions(options,([,key]) => key,evo);
  openDisplayPicker('Select Summary Channels','hiddenSummary',ordered,renderSessionSummary,evo);
}
$('settings-summary').onclick = event => openSummaryChannelPicker(event,isEvoSettingsPanel());
$('choose-summary-channels').onclick = openSummaryChannelPicker;
$('cancel-graphs').onclick=()=>$('graph-dialog').close();
$('graph-form').onsubmit=event=>{
  event.preventDefault();
  const {key,evo,apply} = displayPicker;
  const isSummary = key === 'hiddenSummary';
  const hidden = isSummary ? hiddenSummaryChannels(evo) :
    new Set(evo ? viewChannelSetting('hiddenGraphs',evo) ?? defaultHiddenGraphs : []);
  const selectionKey = isSummary ? 'extraSummaryChannels' : 'extraGraphChannels';
  const chosen = new Set(isSummary ? viewChannelSetting(selectionKey,evo) : []);
  const options = $('graph-options');
  for (const input of options.querySelectorAll('input[type="checkbox"]')) {
    const list = input.hasAttribute('data-extra-channel') ? chosen : hidden;
    const include = list === chosen ? input.checked : !input.checked;
    if (include) list.add(input.value);
    else list.delete(input.value);
  }
  const changes = {[key]:[...hidden], [selectionKey]:[...chosen]};
  if (isSummary) {
    for (const {setting} of summaryTemperaturePairs) changes[setting] = $(setting).checked;
    const colours = [...options.querySelectorAll('[data-summary-channel]')].filter(input => input.value !== input.defaultValue);
    if (colours.length) {
      changes.colors = {...viewChannelSetting('colors',evo)};
      for (const input of colours) changes.colors['summary:' + input.dataset.summaryChannel] = input.value;
    }
  }
  if (isSummary && displayPicker.reordered) {
    const shown = [...options.querySelectorAll('input[type="checkbox"]')].map(input => input.value);
    const shownKeys = new Set(shown);
    changes.summaryChannelOrder = [...shown, ...(viewChannelSetting('summaryChannelOrder',evo) ?? []).filter(key => !shownKeys.has(key))];
  }
  if (!isSummary && displayPicker.reordered) changes.graphOrder = displayPicker.graphOrder;
  save(changes,{evo});
  $('graph-dialog').close();
  if (evo === isEvoWorkspace()) apply();
};

function hasActivationData(channel) {
  return [primary, secondary].some(data => data?.channels[channel]?.rows.length);
}

function speedActivationControls(controls, track = false) {
  return speedActivations.map(([channel, colour]) => {
    const label = node('label', undefined, 'speed-activation');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!viewChannelSetting('speedActivations')?.[channel];
    checkbox.disabled = !hasActivationData(channel);
    controls.get(channel).push(checkbox);
    label.dataset.tooltip = checkbox.disabled ? channel + ' activation was not recorded'
      : track ? channel + ' activation on each lap’s racing line.'
      : channel + ' activation on each lap’s speed trace.';
    const swatch = node('span', undefined, 'speed-activation-swatch');
    swatch.style.backgroundColor = elementColour(channel.toLowerCase(),colour);
    label.append(checkbox, swatch, channel);
    checkbox.onchange = () => {
      save({speedActivations: {...viewChannelSetting('speedActivations'), [channel]: checkbox.checked}});
      for (const control of controls.get(channel)) control.checked = checkbox.checked;
      for (const chartRow of chartRows) if (chartRow.hasSpeedTrace) chartRow.cache = null;
      scheduleRender();
    };
    return label;
  });
}

let cornerTimeLossOpen = true;
let segmentTimeLossOpen = false;
let cornerTimeLossHeight;

function timeLossComparisonLabel(currentLap, comparison, loadedLabel, referenceLabel) {
  const current = currentLap.number == null ? loadedLabel : loadedLabel + ' · Lap ' + currentLap.number;
  const referenceLap = comparison.lap;
  const lapNumber = referenceLap.number == null ? '' : 'Lap ' + referenceLap.number;
  if (!comparison.imported && comparison.session.path === referenceSessionPath) {
    return current + ' vs ' + [referenceLabel, lapNumber, 'Reference Session'].filter(Boolean).join(' · ');
  }
  const time = referenceLap.time > 0 ? lapTime(referenceLap.time) : '';
  const target = [referenceLabel, time || lapNumber].filter(Boolean).join(' · ');
  return current + ' vs ' + target;
}

let cornerEventMarkers = [];
let selectedCorner;
const cornerHighlightColour = '#f5cc68';

function cornerPedalCrossings(data, channelName, from, to, threshold, rising) {
  const channel = data.channels[channelName];
  if (!channel?.times.length) return [];
  const offset = channel.rate ? 0 : 1;
  const first = Math.max(1, lowerBound(channel.times, data.timeAt(from)));
  const end = Math.min(channel.times.length - 1, lowerBound(channel.times, data.timeAt(to)));
  const crossings = [];
  for (let i = first; i <= end; i++) {
    const before = channel.rows[i - 1][offset], after = channel.rows[i][offset];
    const span = channel.times[i] - channel.times[i - 1];
    if (!Number.isFinite(before) || !Number.isFinite(after) || span <= 0 || span > .5) continue;
    if (!(rising ? before < threshold && after >= threshold : before >= threshold && after < threshold)) continue;
    const time = channel.times[i - 1] + span * (threshold - before) / (after - before);
    const distance = data.distanceAt(time);
    if (distance >= from && distance <= to) crossings.push({channelName, distance, value:threshold});
  }
  return crossings;
}

function mainCornerBraking(data, approach, apex, exit) {
  const channelName = 'Brake Pos';
  const threshold = 5;
  const onsets = cornerPedalCrossings(data, channelName, approach, exit, threshold, true);
  const releases = cornerPedalCrossings(data, channelName, approach, exit, threshold, false);
  const approachTime = data.timeAt(approach);
  const channel = data.channels[channelName];
  const alreadyBraking = approachTime >= channel?.times[0] && approachTime <= channel.times.at(-1) &&
    sample(channel, approachTime)?.[0] >= threshold;
  if (alreadyBraking) onsets.unshift(null);

  // Compare applications by duration so a late tap cannot replace the main braking zone.
  let longest = 0;
  let main = {};
  for (const [index, on] of onsets.entries()) {
    const start = on?.distance ?? approach;
    if (start > apex) break;
    const nextStart = onsets[index + 1]?.distance ?? Infinity;
    const off = releases.find(event => event.distance > start && event.distance < nextStart);
    if (!off && nextStart !== Infinity) continue;
    const duration = data.timeAt(off?.distance ?? exit) - data.timeAt(start);
    if (duration > longest) {
      longest = duration;
      main = {brakeOn:on, brakeOff:off};
    }
  }
  return main;
}

function nextBrakeAfterCorner(data, exit, finish = data.extent[1]) {
  return cornerPedalCrossings(data, 'Brake Pos', exit, finish, 5, true)
    .find(event => event.distance > exit);
}

function postCornerMaxSpeed(data, points, exit, finish) {
  const braking = nextBrakeAfterCorner(data, exit, finish);
  const speed = data.channels['Ground Speed'];
  if (!braking || !speed?.times.length) return undefined;
  const from = data.timeAt(exit), to = data.timeAt(braking.distance);
  if (from < speed.times[0] || to > speed.times.at(-1)) return undefined;
  let max = -Infinity;
  for (const time of [from, to]) {
    const value = convert('Ground Speed', sample(speed, time)?.[0], speed.unit);
    if (Number.isFinite(value)) max = Math.max(max, value);
  }
  for (const [distance, [value]] of points) {
    if (distance > exit && distance < braking.distance && Number.isFinite(value)) max = Math.max(max, value);
  }
  return max;
}

function cornerStraightComparison(laps, exit, nextCorner, gapAt) {
  if (!nextCorner) return null;
  const onsets = laps.map(data => mainCornerBraking(data, exit, nextCorner.apex, nextCorner.to).brakeOn?.distance);
  if (!onsets.every(Number.isFinite)) return null;
  const point = Math.min(...onsets);
  if (point <= exit) return null;
  const atExit = gapAt(exit), atBraking = gapAt(point);
  if (!Number.isFinite(atExit) || !Number.isFinite(atBraking)) return null;
  return {atExit, atBraking, straight:atBraking - atExit};
}

function expandedCorner(from, apex, to, approach, selectedDriver, referenceDriver, nextCorner, minimums, maxima,
    laps = [primary,secondary], gapAt = delta) {
  const detail = node('div', undefined, 'corner-detail');
  const heading = node('div', undefined, 'corner-detail-heading');
  heading.append(node('h3', 'Where the Gap Changed'), node('span', 'Positive = time lost'));
  detail.append(heading);
  // Use the same phase boundaries for both laps, centred on the estimated apex.
  const startGap = gapAt(from);
  const boundaries = [from, (from + apex) / 2, (apex + to) / 2, to]
    .map(distance => Math.round((gapAt(distance) - startGap) * 1000));
  const phases = ['Entry', 'Mid-corner', 'Exit'].map((label, index) =>
    [label, (boundaries[index + 1] - boundaries[index]) / 1000]);
  const largestLoss = phases.reduce((largest, [label, gap]) =>
    gap > largest[1] ? [label, gap] : largest, ['', 0]);
  const phaseBar = node('div', undefined, 'corner-detail-phases');
  for (const [label, gap] of phases) {
    const phase = node('div');
    if (label === largestLoss[0]) phase.classList.add('largest-loss');
    phase.append(node('span', label), node('strong', (gap > 0 ? '+' : '') + number(gap, 3) + ' s',
      timeDeltaClass(gap)));
    phaseBar.append(phase);
  }
  detail.append(phaseBar);

  const events = laps.map(data => {
    const throttle = 'Throttle Pos';
    const {brakeOn, brakeOff} = mainCornerBraking(data, approach, apex, to);
    const throttleStart = Math.max((from + apex) / 2, brakeOff?.distance ?? apex);
    const throttleOn = cornerPedalCrossings(data, throttle, throttleStart, to, 20, true)[0];
    const fullThrottle = cornerPedalCrossings(data, throttle, throttleOn?.distance ?? throttleStart, to, 95, true)[0];
    const speed = data.channels['Ground Speed'];
    const time = data.timeAt(to);
    const exitSpeed = time >= speed?.times[0] && time <= speed.times.at(-1)
      ? convert('Ground Speed',sample(speed,time)?.[0],speed.unit) : undefined;
    return {pedals:[brakeOn, brakeOff, throttleOn, fullThrottle], exitSpeed};
  });

  const table = node('table');
  const head = node('thead');
  const header = node('tr');
  header.append(node('th', 'Telemetry Event'), node('th', selectedDriver, 'corner-selected-speed'),
    node('th', referenceDriver, 'reference-color'), node('th', 'Difference'));
  header.children[1].style.color = graphColor('Ground Speed');
  head.append(header);
  const body = node('tbody');
  table.append(head, body);
  const addRow = (label, readings, difference) => {
    const row = node('tr');
    const title = node('th', label);
    title.scope = 'row';
    row.append(title, ...readings.map(value => node('td', value)), node('td', difference));
    body.append(row);
  };
  for (const [index, label] of ['Brake On', 'Brake Off', 'Throttle On', 'Full Throttle'].entries()) {
    const [own, other] = events.map(event => event.pedals[index]?.distance);
    const readings = [own, other].map(distance => {
      if (!Number.isFinite(distance)) return '—';
      const offset = Math.round(convert('',distance - apex,'m'));
      return offset ? Math.abs(offset) + ' ' + displayUnit('','m') + ' ' + (offset < 0 ? 'before apex' : 'after apex') : 'At apex';
    });
    const difference = Math.round(convert('',own - apex,'m')) - Math.round(convert('',other - apex,'m'));
    addRow(label, readings, !Number.isFinite(difference) ? '—' : difference === 0 ? 'Within 1 ' + displayUnit('','m')
      : selectedDriver + ' ' + Math.abs(difference) + ' ' + displayUnit('','m') + ' ' + (difference < 0 ? 'earlier' : 'later'));
  }
  const speeds = events.map(event => event.exitSpeed);
  const digits = telemetryDecimalPlaces('Ground Speed');
  for (const [label, values] of [
    ['Minimum Speed', minimums], ['Speed at Corner Exit', speeds], ['Post Corner Max Speed', maxima]
  ]) {
    const difference = values[0] - values[1];
    addRow(label, values.map(value => Number.isFinite(value) ? number(value, digits) + ' ' + displayUnit('','km/h') : '—'),
      !Number.isFinite(difference) ? '—' : Number(number(difference, digits)) === 0 ? 'Same speed'
        : selectedDriver + ' ' + number(Math.abs(difference), digits) + ' ' + displayUnit('','km/h') + ' ' + (difference < 0 ? 'slower' : 'faster'));
  }
  const scroll = node('div', undefined, 'corner-detail-table');
  scroll.append(table);
  const trace = {Entry:'the brake trace', 'Mid-corner':'the speed and brake traces', Exit:'the throttle trace'}[largestLoss[0]];
  detail.append(scroll);
  const straight = cornerStraightComparison(laps, to, nextCorner, distance => gapAt(distance) - startGap);
  const straightSection = node('section', undefined, 'corner-straight');
  straightSection.append(node('h3', 'Exit to Next Braking Point'));
  if (straight) {
    const metrics = node('div', undefined, 'corner-detail-phases');
    for (const [label, value] of [['At Corner Exit', straight.atExit], ['At Next Braking', straight.atBraking], ['Change on Straight', straight.straight]]) {
      const gap = Math.round(value * 1000) / 1000;
      const cell = node('div');
      cell.append(node('span', label), node('strong', (gap > 0 ? '+' : '') + number(gap, 3) + ' s',
        timeDeltaClass(gap)));
      metrics.append(cell);
    }
    straightSection.append(metrics, node('p', 'Both laps are compared at the same point, where the first driver starts braking for Corner ' + (nextCorner.index + 1) + '.', 'explanatory-text'));
  } else {
    straightSection.append(node('p', 'No comparable next braking point in the recorded section.'));
  }
  detail.append(straightSection);
  if (trace) detail.append(node('p', largestLoss[0] + ' has the largest time loss. Compare ' + trace + '.', 'explanatory-text'));
  detail.append(node('p', 'Estimated apex · Brake 5% · Throttle 20% · Full throttle 95%', 'explanatory-text'));
  return {detail, markers:events.flatMap(({pedals}, index) => pedals.filter(Boolean).map(event => ({...event, reference:index === 1})))};
}

function reviewingPracticeCorner() {
  return practiceComparison && selected?.path === practiceComparison.path && lap?.id === practiceComparison.lapId &&
    reference?.session.path === practiceComparison.path && reference.lap.id === practiceComparison.benchmarkId;
}

function mappedEvoCornerComparison() {
  const loaded = primary, compared = secondary;
  const map = loaded.trackMap;
  if (!map?.corners.length || !reference?.session.evoId ||
      (selected.path !== reference.session.path && !matchesReferenceSession(reference.session)) ||
      !canLocateOnCentreline(compared,map.length)) return;
  const [start,end] = loaded.extent;
  const [referenceStart,referenceEnd] = compared.extent;
  const scale = (referenceEnd - referenceStart) / (end - start);
  const referenceLap = {
    ...compared, extent:loaded.extent,
    distanceAt:time => start + (compared.distanceAt(time) - referenceStart) / scale,
    timeAt:distance => compared.timeAt(referenceStart + (distance - start) * scale)
  };
  return {
    laps:[loaded,referenceLap],
    corners:centrelineCornersForLap(map,loaded),
    gapAt:distance => (loaded.timeAt(distance) - loaded.lap.start) -
      (referenceLap.timeAt(distance) - referenceLap.lap.start)
  };
}

function centrelineCornersForLap(map,data) {
  const [start,end] = data.extent;
  const toLapDistance = metres => start + metres / map.length * (end - start);
  return map.corners.map(([entry,exit],index) => ({index,from:toLapDistance(entry),to:toLapDistance(exit)}));
}

function evoPracticeCornerSample(map,data) {
  const corners = centrelineCornersForLap(map,data);
  const speeds = trace(data,'Ground Speed');
  // The practice summary stores km/h and converts only for display.
  const [,displayFactor] = unitConversion('Ground Speed','km/h');
  return {
    times:corners.map(({from,to}) => data.timeAt(to) - data.timeAt(from)),
    postCornerSpeeds:corners.map(({to},index) => {
      const speed = postCornerMaxSpeed(data,speeds,to,corners[index + 1]?.to);
      return Number.isFinite(speed) ? speed / displayFactor : undefined;
    })
  };
}

function cornerTimeLossPanel(loadedLabel, referenceLabel) {
  const selectedDriver = loadedLabel === loadedTraceLabel ? loadedLabel : loadedLabel.split(' ', 1)[0];
  const comparedDriver = referenceLabel === referenceTraceLabel ? referenceLabel : referenceLabel.split(' ', 1)[0];
  const panel = node('section', undefined, 'corner-time-loss');
  panel.id = 'corner-time-loss';
  panel.setAttribute('aria-label', 'Corner Time Loss');
  const comparisonLabel = timeLossComparisonLabel(lap, reference, selectedDriver, comparedDriver);
  panel.append(node('p', comparisonLabel));

  const evo = Boolean(selected?.evoId);
  const mapped = evo ? mappedEvoCornerComparison() : undefined;
  const comparedLaps = mapped?.laps ?? [primary,secondary];
  const gapAt = mapped?.gapAt ?? delta;
  const gps = evo ? [] : route(primary);
  const correction = gps.length ? Math.cos(gps[0][1] * Math.PI / 180) : 1;
  const start = Math.max(...comparedLaps.map(data => data.extent[0]));
  const finish = Math.min(...comparedLaps.map(data => data.extent[1]));
  const speeds = comparedLaps.map(data => trace(data, 'Ground Speed'));
  const geometry = evo ? mapped?.corners ?? [] : reviewingPracticeCorner() ? practiceComparison.corners : routeCorners(primary, correction)
    .map((corner, index) => ({index, from:primary.distanceAt(corner.start), to:primary.distanceAt(corner.end)}));
  const corners = geometry.map(({index, from, to}) => {
    if (from < start || to > finish || to <= from) return null;
    const change = gapAt(to) - gapAt(from);
    if (!Number.isFinite(change)) return null;
    const minimums = speeds.map(points => points.reduce((minimum, point) =>
      point[0] >= from && point[0] <= to && Number.isFinite(point[1][0]) && point[1][0] < (minimum?.[1][0] ?? Infinity)
        ? point : minimum, null));
    const minimumAt = minimums[0]?.[0];
    const apex = minimumAt > from && minimumAt < to ? minimumAt : (from + to) / 2;
    return {index, from, apex, to, change, minimums:minimums.map(point => point?.[1][0])};
  }).filter(Boolean).sort((a, b) => b.change - a.change);

  const cornersByDistance = [...corners].sort((a, b) => a.from - b.from);
  let expandedButton, expandedDetail;
  let expandedMarkers = [];
  const {toggle, setExpanded} = timeLossDisclosure('Corner Time Loss',panel);
  const updateVisibility = () => {
    const open = cornerTimeLossOpen && !segmentTimeLossOpen;
    setExpanded(open);
    sortControl.hidden = segmentTimeLossOpen;
    cornerEventMarkers = open ? expandedMarkers : [];
  };
  toggle.onclick = () => {
    cornerTimeLossOpen = panel.hidden;
    segmentTimeLossOpen = false;
    if (cornerTimeLossOpen) resetHeight();
    updateVisibility();
    scheduleRender();
  };

  const speedDigits = telemetryDecimalPlaces('Ground Speed');
  const note = node('p',undefined,'explanatory-text');
  panel.append(note);
  const speedText = value => Number.isFinite(value) ? number(value, speedDigits) + ' ' + displayUnit('','km/h') : '—';
  const cornerRows = corners.map(({index, from, apex, to, change, minimums}) => {
    const displayed = Math.round(change * 1000) / 1000;
    const maxima = comparedLaps.map((data, i) => postCornerMaxSpeed(data, speeds[i], to));
    return {index, from, apex, to, change:displayed, minimums, maxima, labels:[
      'Corner ' + (index + 1),
      selectedDriver + ' ' + number(minimums[0], speedDigits) + ' ' + displayUnit('','km/h'),
      comparedDriver + ' ' + number(minimums[1], speedDigits) + ' ' + displayUnit('','km/h'),
      timeGapLabel(displayed),
      selectedDriver + ' ' + speedText(maxima[0]),
      comparedDriver + ' ' + speedText(maxima[1])
    ]};
  });
  const list = node('ol');
  const items = [];
  const sortByNumber = node('input');
  sortByNumber.type = 'checkbox';
  sortByNumber.checked = settings.sortCornersByNumber === true;
  sortByNumber.disabled = cornerRows.length < 2;
  const sortControl = node('label', undefined, 'corner-sort check');
  sortControl.append(sortByNumber, 'Sort by Corner Number');
  function orderCorners() {
    const ordered = sortByNumber.checked ? [...items].sort((a,b) => a.index - b.index) : items;
    list.replaceChildren(...ordered.map(({item}) => item));
    note.textContent = !items.length ? (evo
      ? 'Corner comparisons need two complete laps on the same mapped layout.'
      : 'No comparable corners were detected in the recorded GPS route.')
      : (evo ? 'Estimated from map and lap distance' : 'Estimated corners') +
        (sortByNumber.checked ? ' · Corner number order' : ' · Largest time loss first');
  }
  sortByNumber.onchange = () => {
    save({sortCornersByNumber:sortByNumber.checked});
    orderCorners();
  };
  const resetHeight = () => {
    cornerTimeLossHeight = undefined;
    list.style.removeProperty('max-height');
  };
  if (cornerRows.length) panel.append(list);
  for (const {index, from, apex, to, change, minimums, maxima, labels} of cornerRows) {
    const button = node('button');
    button.type = 'button';
    const selectedSpeed = node('span', labels[1], 'corner-selected-speed');
    selectedSpeed.style.color = graphColor('Ground Speed');
    const referenceSpeed = node('span', labels[2], 'reference-color');
    const speedComparison = node('span', undefined, 'corner-speed-comparison');
    speedComparison.append(selectedSpeed, ' ', node('span', 'Minimum Speed vs'), ' ', referenceSpeed);
    const selectedMax = node('span', labels[4], 'corner-selected-speed');
    selectedMax.style.color = selectedSpeed.style.color;
    const maxComparison = node('span', undefined, 'corner-max-comparison');
    maxComparison.append(node('span', 'Post Corner Max Speed '), selectedMax, ' ', node('span', 'vs'), ' ',
      node('span', labels[5], 'reference-color'));
    const separator = node('span', '|', 'corner-speed-separator');
    separator.setAttribute('aria-hidden', 'true');
    button.append(node('strong', labels[0]), speedComparison, separator, maxComparison,
      node('strong', labels[3], timeDeltaClass(change)));
    const item = node('li');
    button.setAttribute('aria-expanded', 'false');
    button.dataset.cornerIndex = index;
    button.onclick = () => {
      const wasExpanded = expandedButton === button;
      expandedButton?.setAttribute('aria-expanded', 'false');
      expandedDetail?.remove();
      expandedButton = expandedDetail = undefined;
      cornerEventMarkers = expandedMarkers = [];
      selectedCorner = undefined;
      if (wasExpanded) {
        scheduleRender();
        return;
      }
      const approach = Math.max(start, from - 150);
      const nextCorner = cornersByDistance.find(corner => corner.from >= to);
      const {detail, markers} = expandedCorner(from, apex, to, approach, selectedDriver, comparedDriver,
        nextCorner, minimums, maxima,comparedLaps,gapAt);
      if (reviewingPracticeCorner() && practiceComparison.index === index && practiceComparison.best) {
        const {request, best} = practiceComparison;
        const actions = node('div', undefined, 'corner-best');
        const label = 'Best Through This Corner · ' + lapLabel(best.lap) + ' · ' + number(best.time, 3) + ' s';
        actions.append(node('strong', label));
        if (best.lap.id === reference.lap.id) {
          actions.append(node('span', 'Comparing With Best'));
        } else if (best.lap.id === lap.id) {
          actions.append(node('span', 'Loaded Lap Is Best'));
        } else {
          const representative = lap;
          const compare = node('button', 'Compare With Best');
          compare.type = 'button';
          compare.onclick = () => void openPracticeCorner(request, representative, best.lap, index, best);
          actions.append(compare);
        }
        detail.prepend(actions);
      }
      const navigation = node('div', undefined, 'corner-navigation');
      navigation.append(node('strong', labels[0]));
      const position = cornersByDistance.findIndex(corner => corner.index === index);
      for (const [label, offset] of [['‹ Previous Corner', -1], ['Next Corner ›', 1]]) {
        const destination = cornersByDistance[position + offset];
        const action = node('button', label, 'button-secondary');
        action.type = 'button';
        action.disabled = !destination;
        action.onclick = () => {
          const target = list.querySelector('[data-corner-index="' + destination.index + '"]');
          target?.click();
          target?.focus({preventScroll:true});
          target?.scrollIntoView({block:'nearest', inline:'nearest'});
        };
        navigation.append(action);
      }
      if (reviewingPracticeCorner()) {
        const back = node('button', '← Return to Driver Overview', 'corner-return button-secondary');
        back.type = 'button';
        const {overview} = practiceComparison;
        back.onclick = () => returnToDriverOverview(overview);
        navigation.append(back);
      }
      detail.prepend(navigation);
      item.append(detail);
      expandedButton = button;
      expandedDetail = detail;
      cornerEventMarkers = expandedMarkers = evo ? [] : markers;
      button.setAttribute('aria-expanded', 'true');
      stop();
      selection = null;
      const showPostCorner = reviewingPracticeCorner() &&
        practiceComparison.index === index && practiceComparison.includePostCorner;
      const zoomEnd = showPostCorner
        ? Math.max(to, ...[primary, secondary].map(data => nextBrakeAfterCorner(data, to)?.distance ?? to))
        : to;
      const zoom = [Math.min(from, ...markers.map(event => event.distance)), zoomEnd];
      selectedCorner = {from,to,zoom,route:evo ? [] : routeSection(primary,primary.timeAt(from),primary.timeAt(to))};
      zoomToTelemetryRange(zoom,from);
    };
    item.append(button);
    items.push({index,item});
  }
  orderCorners();
  if (cornerRows.length) {
    const handle = node('button', undefined, 'resize corner-time-loss-resize');
    handle.type = 'button';
    handle.setAttribute('aria-label', 'Resize Corner Time Loss. Use arrow keys.');
    const setHeight = value => {
      cornerTimeLossHeight = Math.round(Math.max(50, value));
      list.style.maxHeight = cornerTimeLossHeight + 'px';
    };
    if (cornerTimeLossHeight !== undefined) setHeight(cornerTimeLossHeight);
    attachChartResize(handle, () => list.getBoundingClientRect().height, setHeight, undefined, resetHeight);
    panel.append(handle);
  }
  updateVisibility();
  return {toggle, sortControl, panel, updateVisibility};
}

function timeLossDisclosure(label, panel) {
  const toggle = node('button', undefined, 'chart-edit');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls',panel.id);
  const chevron = node('span','›','corner-toggle-chevron');
  chevron.setAttribute('aria-hidden','true');
  const text = node('span');
  toggle.append(chevron,text);
  const setExpanded = open => {
    panel.hidden = !open;
    text.textContent = (open ? 'Hide ' : 'Show ') + label;
    toggle.setAttribute('aria-expanded',String(open));
  };
  return {toggle,setExpanded};
}

function segmentTimeLossPanel(loadedLabel, referenceLabel) {
  const panel = node('section',undefined,'segment-time-loss');
  panel.id = 'segment-time-loss';
  panel.setAttribute('aria-label','Segment Time Loss');
  const {toggle,setExpanded} = timeLossDisclosure('Segment Time Loss',panel);
  const updateVisibility = () => setExpanded(segmentTimeLossOpen);
  const comparison = node('p',timeLossComparisonLabel(lap,reference,loadedLabel,referenceLabel));
  const status = node('p');
  status.setAttribute('role','status');
  const list = node('ol');
  panel.append(comparison,status,list);
  const refresh = () => {
    const segments = visibleSegments();
    const rows = segments.flatMap(segment => {
      const loaded = measureSegmentTime(segment,primary);
      const compared = measureSegmentTime(segment,secondary);
      return loaded === undefined || compared === undefined ? [] :
        [{segment,loaded,compared,gap:loaded - compared}];
    }).sort((a,b) => b.gap - a.gap);
    status.textContent = rows.length ? 'Largest time loss first.' : segments.length
      ? 'The loaded and reference laps need usable distance data for these segments.'
      : 'Save a segment or show track corners in the Segments tab to compare it here.';
    list.hidden = !rows.length;
    list.replaceChildren(...rows.map(({segment,loaded,compared,gap}) => {
      const row = node('li');
      const button = node('button');
      button.type = 'button';
      const times = node('span',undefined,'segment-time-loss-values');
      times.append(node('span',number(loaded,3) + ' s','selected-color'),' vs ',
        node('span',number(compared,3) + ' s','reference-color'));
      button.append(node('strong',segment.name),times,node('strong',timeGapLabel(gap),timeDeltaClass(gap)));
      button.onclick = () => {
        stop();
        selection = null;
        selectedCorner = undefined;
        viewSavedSegment(segment);
      };
      row.append(button);
      return row;
    }));
  };
  updateVisibility();
  refresh();
  return {toggle,panel,updateVisibility,refresh};
}

function viewerCarDetails(session) {
  return [session.model || session.car, recordClassLabel(session)].filter(Boolean).join(' · ');
}
const viewerRecordingDateTime = new Intl.DateTimeFormat('en-AU', {
  day:'numeric', month:'numeric', year:'numeric', hour:'numeric', minute:'2-digit'
});
function viewerSessionDetails(label, session) {
  return [label, session.driver, viewerCarDetails(session), dateLabel(session.recorded, viewerRecordingDateTime)]
    .filter(Boolean).join(' · ');
}
function viewerLapDetails(labels, session, currentLap) {
  return [...labels, viewerCarDetails(session), dateLabel(session.recorded), lapLabel(currentLap)]
    .filter(Boolean).join(' · ');
}
function renderReferenceLoading() {
  referenceTraceStatus.hidden = !referenceLoading;
  const label = referenceLoading ? 'Loading reference telemetry' : '';
  if (referenceTraceAnnouncement.textContent !== label) referenceTraceAnnouncement.textContent = label;
}
function renderHeaderLapGap(current, baseline) {
  const panel = $('header-lap-gap');
  const showComparison = Boolean(current && baseline);
  if (!showComparison && panel.hidden) return;
  panel.hidden = !showComparison;
  lapHistoryPlot.parentElement.hidden = showComparison;
  $('lap-history-title').parentElement.hidden = showComparison;
  if (!showComparison) {
    if (current) paintLapHistory();
    return;
  }
  const gap = (a,b) => Number.isFinite(a) && a > 0 && Number.isFinite(b) && b > 0
    ? Math.round((a - b) * 1000) / 1000 : NaN;
  const total = gap(current.time,baseline.time);
  const overall = $('header-total-gap');
  overall.className = timeDeltaClass(total) ?? '';
  overall.textContent = !Number.isFinite(total) ? 'Lap Gap Unavailable' : total === 0 ? 'Same Lap Time' :
    number(Math.abs(total),3) + ' s ' + (total < 0 ? 'Faster' : 'Slower');
  const sectors = [0,1,2].map(index => gap(current.sectors?.[index],baseline.sectors?.[index]));
  $('header-sector-gaps').replaceChildren(...(sectors.every(Number.isFinite) ? sectors.map((value,index) => {
    const split = node('span','S' + (index + 1));
    split.append(node('strong',timeGapLabel(value),timeDeltaClass(value)));
    return split;
  }) : []));
}
function updateActiveLapComparison() {
  renderReferenceLoading();
  updateGraphAxisButtons();
  const [loadedLabel, referenceLabel] = chartDriverLabels();
  $('track-selected-key').textContent = loadedLabel;
  $('track-reference-key').textContent = referenceLabel;
  const graphReferenceToggle = $('show-graph-reference');
  const dockedReferenceToggle = $('show-track-reference');
  if (graphReferenceToggle) {
    graphReferenceToggle.disabled = !secondary;
    graphReferenceToggle.checked = dockedReferenceToggle.checked;
  }
  dockedReferenceToggle.disabled = !secondary;
  renderVisualiserLaps();
  const comparing = !!(reference && secondary);
  renderHeaderLapGap(lap,comparing ? reference.lap : null);
  if (!lap) return;
  renderMapSectorTimes();
  $('viewer-loaded-session').textContent = viewerSessionDetails(comparing ? '' : 'Loaded Session', selected);
  const loadedReference = $('viewer-loaded-reference');
  loadedReference.classList.toggle('reference-color', comparing);
  loadedReference.textContent = comparing
    ? viewerSessionDetails('', reference.session)
    : referenceLoading ? '' : 'No Reference Lap Loaded';
}

const suspensionCorners = ['Front Left', 'Front Right', 'Rear Left', 'Rear Right'];
const suspensionColours = [
  'var(--suspension-front-left)', 'var(--suspension-front-right)', 'var(--suspension-rear-left)', 'var(--suspension-rear-right)'
];

// Atlas order follows the 2026, 2023 and 2024 Le Mans and 2025 Road to Le Mans profiles in style.css.
const carProfileModels = [
  /^(astonmartin)?valkyrie/, /^(toyota)?tr010/, /^(cadillac)?vseriesr/,
  /^(bmw)?mhybridv8/, /^(genesis)?gmr001/, /^(alpine)?a424/, /^(ferrari)?499p/,
  /^(peugeot)?9x8.*(evo|202[4-9])/, /^(porsche)?963/, /^(toyota)?gr010/,
  /^(vanwall(vandervell)?|vandervell)680/, /^(glickenhaus(scg)?|scg)007/,
  /^(peugeot)?9x8/, /^(isotta(fraschini)?|fraschini)?tipo6/, /^(lamborghini)?sc63/,
  /^(oreca)?07(gibson|lmp2|elms|wec|$)/, /^(adess|ad25)/,
  /^(duqueine)?d09/, /^(ginetta)?g61/, /^(ligier)?jsp325/,
  /^(chevrolet)?(corvette)?z06/, /^(mclaren)?720s/, /^(ferrari)?296/,
  /^(astonmartin)?vantage.*gt3/, /^(bmw)?m4/, /^(mercedes(benz)?)?amg.*gt3/,
  /^(ford)?mustang/, /^(lexus)?rcf/, /^(porsche)?911.*gt3/,
  /^(lamborghini)?hurac[a]?n/, /^(astonmartin)?(v8)?vantage.*gte/,
  /^(chevrolet)?(corvette)?c8r/, /^(ferrari)?488/, /^(porsche)?911.*rsr/,
  /garage(?:no)?56|camarozl1|nascar.*camaro|camaro.*nascar/
];
function carProfileRow(session) {
  const names = [session?.model,session?.car].map(carNameKey);
  const category = carNameKey(session?.carClass);
  if ((category === 'gte' || category === 'lmgte') && names.some(name => /^(astonmartin)?(v8)?vantage/.test(name)))
    return 30;
  for (const name of names) {
    const index = carProfileModels.findIndex(pattern => pattern.test(name));
    if (index !== -1) return index;
  }
  return -1;
}

const carProfileSessions = new WeakMap();
function setVisualiserCarProfile(profile,session,placeholderNote,evo = false) {
  const previous = carProfileSessions.get(profile);
  if (previous?.evo === evo && previous.session === session) return;
  carProfileSessions.set(profile,{session,evo});
  const row = evo ? -1 : carProfileRow(session);
  const placeholder = row < 0 && !evo;
  const label = session?.model || session?.car || 'Unknown car';
  profile.setAttribute('aria-label',evo ? 'Generic sports car side profile' :
    label + (placeholder ? ' · placeholder artwork' : ' · side profile'));
  if (placeholderNote) placeholderNote.hidden = !placeholder;
  profile.toggleAttribute('data-generic-car-profile',row < 0);
  if (row < 0) profile.style.removeProperty('--car-profile-row');
  // The full atlas includes two legacy placeholder rows after the model artwork.
  else profile.style.setProperty('--car-profile-row',(row / (carProfileModels.length + 1)) * 100 + '%');
}

const suspensionProfileCards = ['Loaded','Reference'].map((label,index) => {
  const card = node('div',undefined,'suspension-profile-card');
  card.classList.add(index ? 'reference-color' : 'selected-color');
  card.hidden = true;
  const profile = node('div',undefined,'visualiser-car-profile');
  profile.setAttribute('role','img');
  const caption = node('span',label,'suspension-profile-label');
  const readings = [];
  const axle = start => {
    const side = node('dl',undefined,'suspension-profile-axle');
    for (let i = start; i < start+2; i++) {
      const name = node('dt',wheels[i]);
      name.dataset.tooltip = suspensionCorners[i];
      name.setAttribute('aria-label',suspensionCorners[i]);
      name.style.color = suspensionColours[i];
      const value = node('dd','—');
      readings[i] = value;
      side.append(name,value);
    }
    return side;
  };
  const front = axle(0);
  const rear = axle(2);
  const art = node('div',undefined,'suspension-profile-art');
  const placeholderNote = node('small','Placeholder artwork','explanatory-text');
  placeholderNote.hidden = true;
  caption.append(' ',placeholderNote);
  art.append(profile,caption);
  card.append(rear,art,front);
  $('suspension-profiles').append(card);
  return {card,profile,readings,placeholderNote};
});

function suspensionAtCursor(data) {
  const channel = data?.channels['Susp Pos'];
  const scale = suspensionUnitScale(channel);
  if (!scale || !inGraphExtent(data,cursor)) return [];
  const time = graphTime(data,cursor);
  if (time < channel.times[0] || time > channel.times.at(-1)) return [];
  return sample(channel,time)?.slice(0,4).map(value => Number.isFinite(value) ? value*scale : NaN) ?? [];
}

function updateSuspensionProfiles(comparison,baselines) {
  const evo = isEvoWorkspace();
  $('suspension-profiles').hidden = !primary;
  if (!primary) {
    $('suspension-set-zero').disabled = true;
    return;
  }
  for (const [index,data] of [primary,comparison].entries()) {
    const {card,profile,readings,placeholderNote} = suspensionProfileCards[index];
    card.hidden = !data;
    if (!data) continue;
    setVisualiserCarProfile(profile,index ? reference?.session : selected,placeholderNote,evo);
    const values = suspensionAtCursor(data);
    if (!index) $('suspension-set-zero').disabled = !values.some(Number.isFinite);
    for (const [corner,reading] of readings.entries()) {
      const value = values[corner] - (baselines ? baselines[index]?.values[corner] : 0);
      const rounded = Math.round(value*10)/10;
      const text = Number.isFinite(value)
        ? (baselines ? (rounded > 0 ? '+' : '') + rounded.toFixed(1) : value.toFixed(1)) : '—';
      if (reading.textContent !== text) reading.textContent = text;
    }
  }
}

const automaticSuspensionZero = new WeakMap();
const cursorSuspensionZero = new WeakMap();
function suspensionBaseline(data) {
  if (!data) return;
  if (cursorSuspensionZero.has(data)) return cursorSuspensionZero.get(data);
  if (automaticSuspensionZero.has(data)) return automaticSuspensionZero.get(data);

  const channel = data.channels['Susp Pos'];
  const speed = data.channels['Ground Speed'];
  const scale = suspensionUnitScale(channel);
  const speedScale = {'km/h':1,'kph':1,'m/s':3.6,'mph':1.609344}[speed?.unit?.trim().toLowerCase()];
  const first = Array(4).fill(NaN);
  let stationary;
  let baseline;
  if (scale) {
    for (let i=lowerBound(channel.times,data.lap.start); i<channel.times.length && channel.times[i]<data.lap.end; i++) {
      const time = channel.times[i];
      const values = suspensionCorners.map((_,corner) => {
        const value = channel.rows[i][corner + (channel.rate ? 0 : 1)];
        return Number.isFinite(value) ? value*scale : NaN;
      });
      values.forEach((value,corner) => {
        if (!Number.isFinite(first[corner])) first[corner] = value;
      });
      const kph = speedScale && time >= speed.times[0] && time <= speed.times.at(-1)
        ? Math.abs(sample(speed,time)?.[0])*speedScale : NaN;
      if (!(kph <= 1) || !values.every(Number.isFinite)) {
        stationary = undefined;
        if (!speedScale && first.every(Number.isFinite)) break;
        continue;
      }
      if (!stationary || time-stationary.last > .12 ||
          values.some((value,corner) => Math.abs(value-stationary.values[corner]) > 1)) {
        stationary = {start:time,last:time,values};
      } else {
        stationary.last = time;
        if (time-stationary.start >= .5) {
          baseline = {values:stationary.values,label:'Stationary Sample'};
          break;
        }
      }
    }
  }
  baseline ??= {values:first,label:first.some(Number.isFinite) ? 'First Recorded Position' : 'Unavailable'};
  automaticSuspensionZero.set(data,baseline);
  return baseline;
}

function updateSuspensionZeroControls(comparison,baselines) {
  const relative = Boolean(baselines);
  $('suspension-reference-zero-control').hidden = !relative || !comparison;
  $('suspension-set-zero').hidden = !relative;
  const reset = $('suspension-reset-zero');
  reset.hidden = !relative;
  reset.disabled = !baselines?.some(baseline => baseline?.label === 'Cursor');
  const status = $('suspension-zero-status');
  status.hidden = !relative;
  const text = !relative || !primary ? '' : comparison
    ? 'Loaded zero: ' + baselines[0].label + ' · Reference zero: ' + (baselines[1] === baselines[0] ? 'Same as Loaded' : baselines[1].label)
    : 'Zero: ' + baselines[0].label;
  if (status.textContent !== text) status.textContent = text;
  const title = relative ? 'Relative Travel at Cursor (mm)' : 'Suspension Travel at Cursor (mm)';
  if ($('suspension-profile-title').textContent !== title) $('suspension-profile-title').textContent = title;
}

function suspensionUnitScale(channel) {
  return {m:1000,cm:10,mm:1}[channel?.unit?.trim().toLowerCase()];
}

const suspensionLimits = [
  ...suspensionCorners.map(name => name + ' compression limit'),
  'Front floor clearance', 'Rear floor clearance'
];
const suspensionCache = new WeakMap();
let suspensionRenderKey = [];
let suspensionCar;

function suspensionSamples(data, name, component = 0, unitScale) {
  const channel = data.channels[name];
  const scale = unitScale ?? suspensionUnitScale(channel);
  if (!channel || !scale) return [];
  return channel.rows.flatMap((row, index) => {
    const time = channel.times[index];
    if (time < data.lap.start || time >= data.lap.end) return [];
    const raw = row[component + (channel.rate ? 0 : 1)];
    return [[graphPosition(data,time), Number.isFinite(raw) ? raw * scale : NaN, time]];
  });
}
function suspensionData(data) {
  const distanceAxis = usesDistanceAxis();
  const cached = suspensionCache.get(data);
  if (cached?.distanceAxis === distanceAxis) return cached;
  const travel = suspensionCorners.map((_, i) => suspensionSamples(data, 'Susp Pos', i));
  const velocity = travel.map(points => points.map(([position, value, time], index) => {
    const previous = points[index - 1], next = points[index + 1];
    const duration = previous && next ? next[2] - previous[2] : 0;
    return [position, Number.isFinite(value) && duration > 0 && duration <= .12
      ? (next[1] - previous[1]) / duration : NaN, time];
  }));
  const heights = ['FrontRideHeight','RearRideHeight'].map(name => suspensionSamples(data, name));
  const bumpStops = suspensionCorners.map((_,i) => suspensionSamples(data,'Upper Bump Stop Travel',i));
  const result = {distanceAxis, travel, velocity, heights, bumpStops};
  suspensionCache.set(data, result);
  return result;
}
function suspensionEvents(points, limit, floor) {
  const finite = points.filter(point => Number.isFinite(point[1]));
  if (!finite.length || (floor && limit == null)) return [];
  const [min, max] = finite.reduce(([low, high], [,value]) =>
    [Math.min(low,value), Math.max(high,value)], [Infinity,-Infinity]);
  if (limit == null && max - min < 2) return [];
  const threshold = limit ?? max - .15;
  const runs = [];
  let run;
  for (const point of points) {
    const [,value,time] = point;
    const hit = Number.isFinite(value) && (floor ? value <= threshold : value >= threshold);
    if (!hit || (run && time - run.last[2] > .08)) {
      if (run && run.last[2] - run.first[2] >= (limit == null ? .035 : .015)) runs.push(run);
      run = undefined;
    }
    if (hit) {
      run ??= {first:point,last:point,peak:point,value};
      run.last = point;
      if (floor ? value < run.value : value > run.value) {
        run.value = value;
        run.peak = point;
      }
    }
  }
  if (run && run.last[2] - run.first[2] >= (limit == null ? .035 : .015)) runs.push(run);
  if (limit == null && runs.length < 2) return [];
  return runs;
}
function suspensionSvg(parent, tag, attrs = {}, text) {
  const element = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key,value] of Object.entries(attrs)) element.setAttribute(key,value);
  if (text != null) element.textContent = text;
  parent.append(element);
  return element;
}
const visualiserPlotObservers = new WeakMap();
const visualiserPlotDrawers = new WeakMap();
const visualiserTraceSmoothing = new WeakMap();
function visualiserPlotObserver(owner) {
  let observer = visualiserPlotObservers.get(owner);
  if (!observer) {
    observer = new owner.ResizeObserver(entries => {
      for (const {target,contentRect} of entries) {
        if (contentRect.width > 0 && contentRect.height > 0) {
          visualiserPlotDrawers.get(target)(contentRect.width,contentRect.height);
        }
      }
    });
    visualiserPlotObservers.set(owner,observer);
  }
  return observer;
}
function clearVisualiserPlots(container) {
  const observer = visualiserPlotObservers.get(container.ownerDocument.defaultView);
  if (observer) for (const svg of container.querySelectorAll('svg')) observer.unobserve(svg);
  container.replaceChildren();
}
function suspensionPlot(parent, title, defaultWidth, defaultHeight, axis, domain, bounds, draw,
    {formatTick = Math.round, centerAxis = false} = {}) {
  const graph = node('section', undefined, 'suspension-plot');
  graph.append(node('h3',title));
  parent.append(graph);
  const svg = suspensionSvg(graph,'svg',{role:'img','aria-label':title});
  svg.style.setProperty('--visualiser-plot-ratio',defaultWidth+' / '+defaultHeight);
  let lastWidth, lastHeight;
  function redraw(width,height) {
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
    svg.replaceChildren();
    const left = 56, right = width - 28, top = 23, bottom = height - 38;
    const x = value => left + (right-left)*(value-domain[0])/(domain[1]-domain[0]);
    const y = value => bottom - (bottom-top)*(value-bounds[0])/(bounds[1]-bounds[0]);
    const yIntervals = bottom - top >= 72 ? 4 : 2;
    for (let i=0;i<=yIntervals;i++) {
      const value = bounds[0] + (bounds[1]-bounds[0])*i/yIntervals;
      const py = y(value);
      suspensionSvg(svg,'line',{x1:left,x2:right,y1:py,y2:py,class:'suspension-grid'});
      suspensionSvg(svg,'text',{x:left-6,y:py+4,'text-anchor':'end'},Number(value.toFixed(1)));
    }
    for (let i=0;i<=4;i++) {
      const px = left + (right-left)*i/4;
      suspensionSvg(svg,'line',{x1:px,x2:px,y1:top,y2:bottom,class:'suspension-grid'});
      suspensionSvg(svg,'text',{x:px,y:bottom+16,'text-anchor':'middle'},formatTick(domain[0]+(domain[1]-domain[0])*i/4));
    }
    suspensionSvg(svg,'text',{x:centerAxis ? (left+right)/2 : right,y:height-4,
      'text-anchor':centerAxis ? 'middle' : 'end'},axis);
    draw({svg,x,y,left,right,top,bottom});
  }
  visualiserPlotDrawers.set(svg,redraw);
  visualiserPlotObserver(svg.ownerDocument.defaultView).observe(svg);
  redraw(defaultWidth,defaultHeight);
  return svg;
}
function smoothSuspensionTrace(points) {
  const halfWindow = .05 + 1e-6; // Include samples on the 50 ms boundary despite rounding.
  let first = 0, next = 0, total = 0;
  return points.map(([position,value,time], index) => {
    if (!Number.isFinite(value) || !Number.isFinite(time)) {
      first = next = index + 1;
      total = 0;
      return points[index];
    }
    while (next < points.length && points[next][2] <= time + halfWindow && Number.isFinite(points[next][1])) {
      total += points[next++][1];
    }
    while (first < index && points[first][2] < time - halfWindow) {
      total -= points[first++][1];
    }
    return [position,total/(next-first),time];
  });
}
function suspensionAlignedPlot(parent, title, sources, events, domain, {showZero = false, smooth} = {}) {
  const bounds = sources.reduce(([min,max], source) => source.points.reduce(([low,high],[position,value]) =>
    position >= domain[0] && position <= domain[1] && Number.isFinite(value)
      ? [Math.min(low,value),Math.max(high,value)] : [low,high], [min,max]), [Infinity,-Infinity]);
  if (!Number.isFinite(bounds[0])) {
    parent.append(node('p', title + ' is unavailable in this section of the recording.'));
    return;
  }
  if (showZero) {
    bounds[0] = Math.min(0,bounds[0]);
    bounds[1] = Math.max(0,bounds[1]);
  }
  const pad = Math.max(1,(bounds[1]-bounds[0])*.08);
  const distanceAxis = usesDistanceAxis();
  const formatTick = distanceAxis ? Math.round : value => lapTime(Math.max(0,value),domain[1]-domain[0] < 4 ? 2 : 1);
  const plottedTraces = () => smooth
    ? sources.map(source => ({...source,points:smoothSuspensionTrace(source.points)})) : sources;
  let traces = plottedTraces();
  suspensionPlot(parent,title,560,155,distanceAxis ? 'Distance (m)' : 'Elapsed Time',
    domain,[bounds[0]-pad,bounds[1]+pad],plot => {
      const paths = drawSuspensionAlignedPlot(plot,traces,events,domain,showZero);
      if (smooth === undefined) return;
      visualiserTraceSmoothing.set(plot.svg,enabled => {
        if (enabled === smooth) return;
        smooth = enabled;
        traces = plottedTraces();
        paths.forEach((path,index) => path.setAttribute('d',suspensionTracePath(plot,traces[index].points,domain)));
      });
    },{formatTick});
}
function suspensionTracePath({x,y}, points, domain) {
  let path = '', connected = false;
  for (const [position,value] of points) {
    if (position < domain[0] || position > domain[1] || !Number.isFinite(value)) { connected = false; continue; }
    path += (connected ? 'L' : 'M') + x(position).toFixed(1) + ' ' + y(value).toFixed(1);
    connected = true;
  }
  return path;
}
function drawSuspensionAlignedPlot(plot, sources, events, domain, showZero) {
  const {svg,x,y,left,right,top,bottom} = plot;
  if (showZero) suspensionSvg(svg,'line',{x1:left,x2:right,y1:y(0),y2:y(0),class:'suspension-zero-line'});
  for (const event of events) {
    if (event.last[0] < domain[0] || event.first[0] > domain[1]) continue;
    const start = Math.max(left, Math.min(right-3,x(event.first[0])));
    const [primaryStart,primaryEnd] = graphExtent(primary);
    const visibleStart = Math.max(domain[0],event.first[0],primaryStart);
    const visibleEnd = Math.min(domain[1],event.last[0],primaryEnd);
    const band = suspensionSvg(svg,'rect',{x:start,y:top,width:Math.max(3,Math.min(right,x(event.last[0]))-start),
      height:bottom-top,class:event.floor ? 'suspension-floor' : 'suspension-bottoming'});
    const {heading,driver,location,position:peakPosition,measurement} = event;
    const label = [driver,heading,location,peakPosition,measurement].join(' · ');
    band.dataset.tooltip = label;
    band.dataset.tooltipHeading = heading;
    tooltipRows.set(band,[
      {title:'Driver',status:driver},
      {title:'Location',status:location},
      {title:'Position',status:peakPosition},
      {title:event.floor ? 'Ride Height' : 'Travel',status:measurement,available:false}
    ]);
    if (event.floor) band.dataset.tooltipDefault = '';
    if (visibleStart > visibleEnd) continue;
    const position = Math.max(visibleStart,Math.min(visibleEnd,event.peak[0]));
    svg.setAttribute('role','group');
    band.setAttribute('role','button');
    band.setAttribute('tabindex','0');
    band.setAttribute('aria-label','Jump to ' + label);
    const jumpToEvent = () => {
      if (!primary) return;
      stop();
      seek(position,false);
      pinned = true;
      pinnedGraph = undefined;
      updatePin();
    };
    band.addEventListener('click',jumpToEvent);
    band.addEventListener('keydown',key => {
      if (key.key !== 'Enter' && key.key !== ' ') return;
      key.preventDefault();
      if (!key.repeat) jumpToEvent();
    });
  }
  const paths = sources.map(({points,colour,reference}) => suspensionSvg(svg,'path',{
    d:suspensionTracePath(plot,points,domain),stroke:colour,'stroke-dasharray':reference ? '5 4' : 'none',class:'suspension-trace'
  }));
  suspensionSvg(svg,'line',{y1:top,y2:bottom,class:'suspension-cursor','data-left':left,'data-right':right});
  paintVisualiserCursor(svg);
  svg.onpointermove = event => {
    if (pinned) return;
    const transform = svg.getScreenCTM();
    if (!transform) return;
    const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse());
    const fraction = (point.x-left)/(right-left);
    if (fraction >= 0 && fraction <= 1) {
      seek(domain[0]+fraction*(domain[1]-domain[0]),false,svg.ownerDocument.defaultView);
    }
  };
  return paths;
}
const suspensionHistogramLimits = [50,100,200,400,800,1600];
let suspensionHistogramRange = 'auto';
function suspensionHistograms(parent, sources, domain) {
  const histograms = node('section',undefined,'suspension-histograms');
  const header = node('div',undefined,'suspension-histogram-header');
  const control = node('label','Velocity Range');
  const rangeSelect = node('select');
  rangeSelect.dataset.tooltip = 'Auto Fit covers at least 95% of measured time per trace. Full Range shows every sample. Percent of time always uses the full selected lap section.';
  option(rangeSelect,'Auto Fit','auto');
  option(rangeSelect,'Full Range','full');
  for (const limit of suspensionHistogramLimits) option(rangeSelect,'±' + limit + ' mm/s',String(limit));
  rangeSelect.value = suspensionHistogramRange;
  control.append(rangeSelect);
  header.append(node('h3','Calculated Suspension Velocity Histograms (% of time)'),control);
  const grid = node('div',undefined,'suspension-histogram-grid');
  histograms.append(header,grid);
  parent.append(histograms);
  const visible = sources.map(({points,...source}) => {
    const samples = [];
    let total = 0;
    for (let i=0;i<points.length-1;i++) {
      const [position,value,time] = points[i];
      const [nextPosition,,nextTime] = points[i+1];
      const duration = nextTime-time;
      if (!(position >= domain[0] && nextPosition <= domain[1]) ||
          !Number.isFinite(value) || duration <= 0 || duration > .08) continue;
      samples.push({value,duration});
      total += duration;
    }
    return {...source,samples,total};
  });
  const roundedLimit = extent => 16*Math.max(10,Math.ceil(extent/160)*10);
  let autoLimit;
  const draw = () => {
    clearVisualiserPlots(grid);
    let limit = Number(suspensionHistogramRange);
    if (suspensionHistogramRange === 'auto') {
      autoLimit ??= suspensionHistogramAutoLimit(visible,roundedLimit);
      limit = autoLimit;
    } else if (suspensionHistogramRange === 'full') {
      const extent = visible.reduce((max,{samples}) =>
        samples.reduce((peak,{value}) => Math.max(peak,Math.abs(value)),max),0);
      limit = roundedLimit(extent);
    }
    const step = limit/16;
    const series = visible.map(({samples,total,...source}) => {
      const bins = Array(32).fill(0);
      for (const {value,duration} of samples) {
        if (Math.abs(value) <= limit) bins[Math.min(31,Math.floor((value+limit)/step))] += duration;
      }
      return {...source,bins:bins.map(value => total ? 100*value/total : 0)};
    });
    const peak = Math.max(4,...series.flatMap(source => source.bins));
    for (const [corner,name] of suspensionCorners.entries()) {
      const cornerSeries = series.filter(source => source.index === corner);
      suspensionPlot(grid,name,220,130,'Rebound ← mm/s → Bump',[-limit,limit],[0,Math.ceil(peak/4)*4],
        ({svg,x,y}) => {
          for (const {bins,colour,reference} of cornerSeries) {
            bins.forEach((value,index) => {
              if (!value) return;
              suspensionSvg(svg,'rect',{x:x(index*step-limit),y:y(value),width:x(step)-x(0),height:y(0)-y(value),
                fill:reference ? 'none' : colour,stroke:colour,'stroke-dasharray':reference ? '3 2' : 'none',opacity:reference ? 1 : .55});
            });
          }
        },{centerAxis:true});
    }
  };
  rangeSelect.onchange = () => {
    suspensionHistogramRange = rangeSelect.value;
    draw();
  };
  draw();
}
function suspensionHistogramAutoLimit(series,roundedLimit) {
  const extent = series.reduce((max,{samples,total}) => {
    const ordered = samples.map(({value,duration}) => ({speed:Math.abs(value),duration})).sort((a,b) => a.speed-b.speed);
    let duration = 0;
    const percentile = ordered.find(sample => (duration += sample.duration) >= total*.95);
    return Math.max(max,percentile?.speed ?? 0);
  },0);
  return suspensionHistogramLimits.find(limit => limit >= extent) ?? roundedLimit(extent);
}

const aeroCache = new WeakMap();
let aeroRenderKey = [];

function aeroRideHeight(data,name,time) {
  const channel = data.channels[name];
  const value = channel && sample(channel,time)?.[0];
  const scale = suspensionUnitScale(channel);
  return Number.isFinite(value) && scale ? value*scale : NaN;
}
function aeroPhaseMatches(data,time,phase) {
  if (phase === 'all') return true;
  const active = name => {
    const channel = data.channels[name];
    const value = channel && sample(channel,time)?.[0];
    return Number.isFinite(value) ? value > (channel.unit === '%' ? 5 : .05) : null;
  };
  const brake = active('Brake Pos');
  const throttle = active('Throttle Pos');
  if (phase === 'braking') return brake === true;
  if (phase === 'throttle') return throttle === true && brake === false;
  return throttle === false && brake === false;
}

function aeroData(data) {
  const distanceAxis = usesDistanceAxis();
  const cached = aeroCache.get(data);
  if (cached?.distanceAxis === distanceAxis && cached.units === settings.measurementUnits) return cached;
  const heights = suspensionData(data).heights;
  const speed = trace(data,'Ground Speed',!distanceAxis).map(([position,[value]]) => [position,value]);
  const rake = heights[0].map(([position,front,time]) => [
    position,aeroRideHeight(data,'RearRideHeight',time)-front,time
  ]);
  const result = {distanceAxis,heights,speed,rake,units:settings.measurementUnits};
  aeroCache.set(data,result);
  return result;
}

function aeroRakeTrendExplanation(trend, comparing) {
  if (!trend.length) return 'The loaded lap needs samples at more speeds to estimate a balance change.';
  const [[lowSpeed,lowRake],[highSpeed,highRake]] = trend;
  const changePer100Kmh = 100 * (highRake-lowRake) / (highSpeed-lowSpeed);
  const magnitude = Math.abs(changePer100Kmh);
  const balance = comparing ? 'The loaded lap’s aero balance' : 'Aero balance';
  if (magnitude < 1) return balance + ' may stay roughly the same as speed increases.';
  const axle = changePer100Kmh < 0 ? 'rear' : 'front';
  const shift = magnitude >= 5 ? 'noticeably' : 'slightly';
  return `${balance} may shift ${shift} toward the ${axle} as speed increases.`;
}

function renderAeroRakeSpeed(laps, speedUnit) {
  const host = $('aero-rake-speed');
  clearVisualiserPlots(host);
  const evo = isEvoWorkspace();
  const title = evo ? 'Front Downforce Share vs Speed' : 'Dynamic Rake vs Speed';
  const series = laps.map(data => {
    const speed = data.channels['Ground Speed'];
    const lateral = data.channels['G Force Lat'];
    const brake = data.channels['Brake Pos'];
    const bands = new Map();
    if (!speed || !lateral || !brake) return bands;
    const samples = evo ? suspensionSamples(data,'Aero Balance',0,1) : aeroData(data).heights[0];
    for (const [position, value, time] of samples) {
      if (position < range[0] || position > range[1]) continue;
      const lateralG = sample(lateral,time)?.[0];
      const brakePosition = sample(brake,time)?.[0];
      if (!Number.isFinite(lateralG) || !Number.isFinite(brakePosition)) continue;
      if (!(Math.abs(lateralG) <= .2) || !(brakePosition <= (brake.unit === '%' ? 5 : .05))) continue;
      const kmh = sample(speed,time)?.[0];
      const reading = evo ? value : aeroRideHeight(data,'RearRideHeight',time) - value;
      if (evo && (reading < 0 || reading > 100)) continue;
      if (!Number.isFinite(kmh) || kmh < 0 || !Number.isFinite(reading)) continue;
      const band = Math.floor(kmh / 20);
      if (!bands.has(band)) bands.set(band,[]);
      bands.get(band).push(reading);
    }
    return new Map([...bands].filter(([,values]) => values.length >= 15).map(([band,values]) => {
      values.sort((a,b) => a-b);
      const quantile = fraction => {
        const offset = (values.length-1)*fraction;
        const lower = Math.floor(offset);
        return values[lower] + (values[Math.ceil(offset)]-values[lower])*(offset-lower);
      };
      return [band,[.1,.5,.9].map(quantile)];
    }));
  });
  const bands = [...new Set(series.flatMap(points => [...points.keys()]))].sort((a,b) => a-b);
  if (!bands.length) {
    const card = node('section',undefined,'suspension-plot');
    card.append(node('h3',title),node('small','No qualifying straight-line samples.'));
    host.append(card);
    return;
  }
  const first = bands[0], last = bands.at(-1);
  const trends = series.map(points => {
    if (points.size < 2) return [];
    const entries = [...points];
    const meanBand = entries.reduce((sum,[band]) => sum+band,0)/entries.length;
    const meanRake = entries.reduce((sum,[,[,median]]) => sum+median,0)/entries.length;
    const variance = entries.reduce((sum,[band]) => sum+(band-meanBand)**2,0);
    const covariance = entries.reduce((sum,[band,[,median]]) => sum+(band-meanBand)*(median-meanRake),0);
    const slope = covariance/variance;
    const speeds = entries.map(([band]) => band);
    return [Math.min(...speeds),Math.max(...speeds)].map(band =>
      [band*20+10,meanRake+slope*(band-meanBand)]);
  });
  const values = series.flatMap(points => [...points.values()].flat());
  values.push(...trends.flatMap(line => line.map(([,rake]) => rake)));
  const speedAt = kmh => convert('Ground Speed',kmh,'km/h');
  const bounds = evo ? [Math.min(...values)-1,Math.max(...values)+1] : [Math.min(0,...values)-1,Math.max(0,...values)+1];
  const svg = suspensionPlot(host,title,480,185,'Ground speed ('+speedUnit+')',
    [speedAt(first*20),speedAt((last+1)*20)],evo ? [bounds[1],bounds[0]] : bounds,draw);
  if (evo) {
    svg.after(node('small','Band medians · Middle 80% · Linear fits · Brake ≤ 5% · Lateral ≤ 0.20 g',
      'aero-balance-note explanatory-text'));
  } else {
    svg.before(node('small',aeroRakeTrendExplanation(trends[0],laps.length > 1),'explanatory-text'));
  }

  function draw({svg,x,y,left,right,top,bottom}) {
    if (!evo) suspensionSvg(svg,'line',{x1:left,x2:right,y1:y(0),y2:y(0),class:'suspension-grid'});
    suspensionSvg(svg,'text',{x:left,y:top-5},evo ? 'Front axle (% of total downforce)' : 'Rear − front (mm)');
    series.forEach((points,index) => {
      const colour = index ? 'var(--reference)' : 'var(--accent)';
      let segment = [];
      const draw = () => {
        if (!segment.length) return;
        const coords = (point, percentile) => point[0]+','+y(point[1][percentile]);
        if (segment.length > 1) {
          const band = segment.map(point => coords(point,0)).concat([...segment].reverse().map(point => coords(point,2)));
          suspensionSvg(svg,'polygon',{points:band.join(' '),fill:colour,opacity:.18});
        }
        for (const [px, [,median]] of segment) suspensionSvg(svg,'circle',{cx:px,cy:y(median),r:2.5,fill:colour});
        segment = [];
      };
      for (let band = first; band <= last; band++) {
        if (points.has(band)) segment.push([x(speedAt(band*20+10)),points.get(band)]);
        else draw();
      }
      draw();
    });
    trends.forEach((line,index) => {
      if (!line.length) return;
      const [[lowSpeed,lowRake],[highSpeed,highRake]] = line;
      suspensionSvg(svg,'line',{class:'aero-rake-trend',x1:x(speedAt(lowSpeed)),x2:x(speedAt(highSpeed)),
        y1:y(lowRake),y2:y(highRake),stroke:index ? 'var(--reference)' : 'var(--accent)',
        'stroke-width':2,'stroke-dasharray':index ? '5 4' : 'none'});
    });
    if (evo) {
      const labelStyle = {x:right-8,'text-anchor':'end',stroke:'var(--graph-bg,var(--raised))',
        'stroke-width':3,'paint-order':'stroke'};
      suspensionSvg(svg,'text',{...labelStyle,y:top+12},'↑ More rear share');
      suspensionSvg(svg,'text',{...labelStyle,y:bottom-7},'↓ More front share');
    }
  }
}

function renderAeroVisualiser() {
  const charts = $('aero-plots');
  const checkbox = $('aero-show-reference');
  checkbox.disabled = !visibleReferenceLap();
  const comparison = checkbox.checked ? visibleReferenceLap() : null;
  const limits = isEvoWorkspace() ? settings.evoSuspensionLimits : settings.suspensionLimits;
  const phase = $('aero-phase').value;
  const distanceAxis = usesDistanceAxis();
  const drivers = chartDriverLabels();
  const key = [isEvoWorkspace(),primary,comparison,range[0],range[1],distanceAxis,limits,settings.measurementUnits,phase,...drivers];
  if (key.some((value,index) => value !== aeroRenderKey[index])) {
    aeroRenderKey = key;
    clearVisualiserPlots(charts);
    if (!primary) {
      clearVisualiserPlots($('aero-rake-speed'));
      charts.append(node('p','Load a lap in Telemetry Viewer to show aero data.','explanatory-text'));
    } else {
      const smooth = $('aero-smooth-traces').checked;
      const laps = [primary,...(comparison ? [comparison] : [])];
      const heights = laps.flatMap((data,index) => aeroData(data).heights.map((points,axle) =>
        ({points,reference:index===1,colour:suspensionColours[axle*2],axle,index})));
      const events = heights.flatMap(({points,axle,index}) => {
        const session = index ? reference.session : selected;
        const car = session.model || session.car;
        const threshold = Object.hasOwn(limits ?? {},car) ? limits[car][axle+4] : null;
        return suspensionEvents(points,threshold,true).map(run => ({...run,floor:true,
          heading:'Possible Floor Contact',driver:drivers[index],location:axle ? 'Rear' : 'Front',
          position:run.peak[0].toFixed(1)+(distanceAxis ? ' m' : ' s'),measurement:run.value.toFixed(2)+' mm'}));
      });
      const speedUnit = displayUnit('Ground Speed', 'km/h');
      renderAeroRakeSpeed(laps,speedUnit);
      suspensionAlignedPlot(charts,'Front and Rear Ride Height (mm)',heights,events,range,{smooth});
      suspensionAlignedPlot(charts,'Ground Speed ('+speedUnit+')',laps.map((data,index) =>
        ({points:aeroData(data).speed,reference:index===1,colour:index ? 'var(--reference)' : 'var(--accent)'})),[],range);
      suspensionAlignedPlot(charts,'Dynamic Rake · Rear − Front (mm)',laps.map((data,index) =>
        ({points:aeroData(data).rake,reference:index===1,colour:index ? 'var(--reference)' : 'var(--accent)'})),[],range,{smooth});
      const scatter = heights.map(source => {
        const speeds = aeroData(laps[source.index]).speed;
        const points = speeds.length ? source.points.flatMap(([position,height,time]) => {
          const data = laps[source.index];
          if (position < range[0] || position > range[1] || !Number.isFinite(height) || !aeroPhaseMatches(data,time,phase)) return [];
          const channel = data.channels['Ground Speed'];
          const speed = convert('Ground Speed',sample(channel,time)?.[0],channel.unit);
          return Number.isFinite(speed) ? [[speed,height]] : [];
        }) : [];
        return {...source,points};
      });
      const points = scatter.flatMap(source => source.points);
      if (points.length) {
        const [minSpeed,maxSpeed,minHeight,maxHeight] = points.reduce(([lo,hi,low,high],[speed,height]) =>
          [Math.min(lo,speed),Math.max(hi,speed),Math.min(low,height),Math.max(high,height)], [Infinity,-Infinity,Infinity,-Infinity]);
        suspensionPlot(charts,'Ride Height (mm) vs Ground Speed',480,185,'Ground speed ('+speedUnit+')',
          [Math.floor(minSpeed),Math.max(Math.floor(minSpeed)+1,Math.ceil(maxSpeed))],[minHeight-1,maxHeight+1],
          ({svg,x,y}) => {
            for (const {points,colour,reference} of scatter) {
              const stride = Math.max(1,Math.ceil(points.length/650));
              for (let i=0;i<points.length;i+=stride) {
                const [speed,height] = points[i];
                suspensionSvg(svg,'circle',{cx:x(speed),cy:y(height),r:1.8,fill:reference ? 'none' : colour,
                  stroke:colour,opacity:reference ? .65 : .45});
              }
            }
          });
      } else charts.append(node('p','No ride height and speed samples match this driving phase and zoom range.'));
    }
  }
  paintVisualiserCursor(charts);
  updateAeroPlatform(comparison);
}

const aeroPlatformLaps = [...$('aero-platform').children].map((lane,index) => {
  const output = $(index ? 'aero-reference-reading' : 'aero-loaded-reading');
  const placeholderNote = node('small','Placeholder artwork','explanatory-text');
  placeholderNote.hidden = true;
  lane.firstElementChild.append(' ',placeholderNote);
  return {
    lane,profile:lane.querySelector('.aero-platform-car'),body:lane.querySelector('.aero-car-body'),
    output,placeholderNote,readings:[...output.querySelectorAll('.fixed-reading')]
  };
});

function updateAeroPlatform(comparison) {
  const evo = isEvoWorkspace();
  const visualHeight = value => Math.max(-10,Math.min(140,value));
  for (const [index,data] of [primary,comparison].entries()) {
    const state = aeroPlatformLaps[index];
    const {lane,profile,body,output,readings,placeholderNote} = state;
    lane.hidden = !data;
    output.hidden = index === 1 && !data;
    if (data) setVisualiserCarProfile(profile,index ? reference?.session : selected,placeholderNote,evo);
    const time = data && inGraphExtent(data,cursor) ? graphTime(data,cursor) : NaN;
    const front = Number.isFinite(time) ? aeroRideHeight(data,'FrontRideHeight',time) : NaN;
    const rear = Number.isFinite(time) ? aeroRideHeight(data,'RearRideHeight',time) : NaN;
    const valid = Number.isFinite(front) && Number.isFinite(rear);
    output.dataset.tooltipDefault = '';
    output.dataset.tooltip = valid ? '' : 'Ride height unavailable at cursor';
    for (const [i,value] of [front,rear,rear-front].entries()) {
      const text = Number.isFinite(value) ? value.toFixed(1) : '—';
      if (readings[i].textContent !== text) readings[i].textContent = text;
    }
    // At 55 mm the body sits at the sprite's original position. Offsets are schematic.
    const frontOffset = valid ? (55-visualHeight(front)) * .12 : 0;
    const rearOffset = valid ? (55-visualHeight(rear)) * .12 : 0;
    const lift = (frontOffset+rearOffset)/2;
    // The nose is on the right. A lower front offset rotates it upward.
    const pitch = Math.atan2((frontOffset-rearOffset)*.42,65) * 180/Math.PI;
    const transform = `translateY(${lift.toFixed(2)}%) rotate(${pitch.toFixed(2)}deg)`;
    if (state.transform !== transform) {
      state.transform = transform;
      body.style.transform = transform;
    }
  }
}

$('aero-show-reference').onchange = $('aero-phase').onchange = renderAeroVisualiser;

for (const name of visualiserNames) {
  $(name + '-smooth-traces').onchange = ({currentTarget}) => {
    for (const svg of $(name + '-plots').querySelectorAll('svg')) {
      visualiserTraceSmoothing.get(svg)?.(currentTarget.checked);
    }
  };
}

function renderVisualiserLaps() {
  if (!popoutWindows.has('aero') && !popoutWindows.has('suspension')) return;
  const drivers = chartDriverLabels();
  for (const name of visualiserNames) {
    if (!popoutWindows.has(name)) continue;
    const loadedLabel = selected && lap ? viewerLapDetails([drivers[0]],selected,lap) : 'No lap loaded';
    const referenceLabel = secondary && reference
      ? viewerLapDetails([drivers[1]],reference.session,reference.lap) : 'No reference lap loaded';
    const loadedOutput = $(name + '-loaded');
    const referenceOutput = $(name + '-reference');
    if (loadedOutput.textContent !== loadedLabel) loadedOutput.textContent = loadedLabel;
    if (referenceOutput.textContent !== referenceLabel) referenceOutput.textContent = referenceLabel;
  }
  if (popoutWindows.has('aero')) renderAeroVisualiser();
  if (!popoutWindows.has('suspension')) return;
  const checkbox = $('suspension-show-reference');
  checkbox.disabled = !visibleReferenceLap();
  const car = selected?.model || selected?.car;
  const limits = (isEvoWorkspace() ? settings.evoSuspensionLimits : settings.suspensionLimits) ?? {};
  const carLimits = Object.hasOwn(limits,car) ? limits[car] : undefined;
  if (car !== suspensionCar) {
    suspensionCar = car;
    $('suspension-limits').querySelectorAll('input').forEach((input,index) => { input.value = carLimits?.[index] ?? ''; });
  }
  const useReference = checkbox.checked ? visibleReferenceLap() : null;
  const relative = $('suspension-travel-display').value === 'relative';
  const separate = $('suspension-reference-zero').value === 'separate';
  const loadedZero = relative ? suspensionBaseline(primary) : undefined;
  const referenceZero = relative && separate ? suspensionBaseline(useReference) : loadedZero;
  const baselines = relative ? [loadedZero,referenceZero] : undefined;
  updateSuspensionZeroControls(useReference,baselines);
  updateSuspensionProfiles(useReference,baselines);
  const distanceAxis = usesDistanceAxis();
  const referenceCar = reference?.session.model || reference?.session.car;
  const referenceLimits = Object.hasOwn(limits,referenceCar) ? limits[referenceCar] : undefined;
  const key = [primary,useReference,range[0],range[1],distanceAxis,car,carLimits,referenceLimits,relative,loadedZero,referenceZero,...drivers];
  if (key.some((value,index) => value !== suspensionRenderKey[index])) {
    suspensionRenderKey = key;
    const content = $('suspension-plots');
    clearVisualiserPlots(content);
    if (!primary) {
      content.append(node('p','Load a lap in Telemetry Viewer to show suspension data.','explanatory-text'));
      return;
    }
    const smooth = $('suspension-smooth-traces').checked;
    const laps = [primary,...(useReference ? [secondary] : [])];
    const sources = field => laps.flatMap((data,lapIndex) => suspensionData(data)[field].map((points,index) =>
      ({points,index,reference:lapIndex===1,colour:suspensionColours[field === 'heights' ? index * 2 : index]})));
    const events = floor => laps.flatMap((data,lapIndex) => {
      const thresholds = lapIndex ? referenceLimits : carLimits;
      const series = suspensionData(data)[floor ? 'heights' : 'travel'];
      return series.flatMap((points,index) => {
        const limit = thresholds?.[index + (floor ? 4 : 0)];
        return suspensionEvents(points,limit,floor).map(run => ({...run,floor,
          heading:floor ? 'Possible Floor Contact' : limit == null ? 'Possible Bottoming' : 'Suspension Travel Limit',
          driver:drivers[lapIndex],location:floor ? ['Front','Rear'][index] : suspensionCorners[index],
          position:run.peak[0].toFixed(1) + (distanceAxis ? ' m' : ' s'),
          measurement:run.value.toFixed(2) + (relative && !floor ? ' mm recorded' : ' mm')}));
      });
    });
    const travel = sources('travel');
    if (relative) {
      for (const source of travel) {
        const zero = baselines[Number(source.reference)]?.values[source.index];
        source.points = source.points.map(([position,value,time]) => [position,value-zero,time]);
      }
    }
    suspensionAlignedPlot(content,relative ? 'Relative Suspension Travel (mm)' : 'Suspension Travel (mm)',
      travel,events(false),range,{showZero:relative,smooth});
    const velocity = sources('velocity');
    if (velocity.some(source => source.points.some(([,value]) => Number.isFinite(value)))) suspensionHistograms(content,velocity,range);
    suspensionAlignedPlot(content,'Calculated Suspension Velocity (mm/s)',velocity,[],range);
    suspensionAlignedPlot(content,'Front and Rear Ride Height (mm)',sources('heights'),events(true),range,{smooth});
    if (isEvoWorkspace()) {
      const bumpStops = sources('bumpStops');
      if (bumpStops.some(({points}) => points.some(([,value]) => Number.isFinite(value)))) {
        suspensionAlignedPlot(content,'Upper Bump Stop Travel (mm)',bumpStops,[],range,{showZero:true});
        content.lastElementChild.classList.add('suspension-bump-stop-plot');
      }
    }
  }
  paintVisualiserCursor($('suspension-plots'));
}
function paintVisualiserCursor(charts) {
  const fraction = (cursor-range[0])/(range[1]-range[0]);
  charts.querySelectorAll('.suspension-cursor').forEach(line => {
    const {left,right} = line.dataset;
    const x = Number(left) + (Number(right)-Number(left))*fraction;
    line.style.visibility = fraction >= 0 && fraction <= 1 ? 'visible' : 'hidden';
    line.setAttribute('x1',x);
    line.setAttribute('x2',x);
  });
}

const suspensionLimitPanel = $('suspension-limits');
suspensionLimits.forEach((label,index) => {
  const field = node('label',label + ' (mm)');
  const input = node('input');
  input.type = 'number';
  input.step = 'any';
  input.onchange = () => {
    if (!suspensionCar) return;
    const key = isEvoWorkspace() ? 'evoSuspensionLimits' : 'suspensionLimits';
    const limits = settings[key] ?? {};
    const thresholds = Object.hasOwn(limits,suspensionCar) ? [...limits[suspensionCar]] : Array(6).fill(null);
    thresholds[index] = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
    save({[key]:{...limits,[suspensionCar]:thresholds}});
    renderVisualiserLaps();
  };
  field.append(input);
  suspensionLimitPanel.append(field);
});
$('suspension-show-reference').onchange =
  $('suspension-travel-display').onchange = $('suspension-reference-zero').onchange = renderVisualiserLaps;
$('suspension-set-zero').onclick = () => {
  const comparison = $('suspension-show-reference').checked && $('suspension-reference-zero').value === 'separate'
    ? visibleReferenceLap() : null;
  for (const data of [primary,comparison]) {
    const values = suspensionAtCursor(data);
    if (values.some(Number.isFinite)) cursorSuspensionZero.set(data,{values,label:'Cursor'});
  }
  renderVisualiserLaps();
};
$('suspension-reset-zero').onclick = () => {
  cursorSuspensionZero.delete(primary);
  if ($('suspension-show-reference').checked && $('suspension-reference-zero').value === 'separate')
    cursorSuspensionZero.delete(visibleReferenceLap());
  renderVisualiserLaps();
};

const chartHiddenWheels = new Map();
let smoothTyrePressure = true;

function wheelTraceControls(chartKey, channelName, colour, redraw) {
  const sources = [primary.channels[channelName], secondary?.channels[channelName]];
  const hasWheelTraces = sources.some(channel =>
    channel?.rows[0]?.length === (channel?.rate ? 4 : 5) &&
    (channelName === 'TyresPressure' || /temp/i.test(channelName) || /^(?:°?[cfk]|deg[cf])$/i.test(channel.unit?.trim() ?? '')));
  if (!hasWheelTraces) return {};

  const key = chartKey === 'delta' ? chartKey + '|' + channelName : chartKey;
  if (!chartHiddenWheels.has(key)) chartHiddenWheels.set(key, new Set());
  const hiddenWheels = chartHiddenWheels.get(key);
  const controls = node('span', undefined, 'wheel-trace-controls');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', telemetryName(channelName) + ' wheel traces');
  const swatches = wheels.map((wheel, index) => {
    const label = node('label', undefined, 'speed-activation');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !hiddenWheels.has(index);
    const swatch = node('span', undefined, 'speed-activation-swatch');
    swatch.style.backgroundColor = colour(index);
    checkbox.onchange = () => {
      if (checkbox.checked) hiddenWheels.delete(index);
      else hiddenWheels.add(index);
      redraw();
    };
    label.append(checkbox, swatch, wheel);
    controls.append(label);
    return swatch;
  });
  const updateSwatches = () => swatches.forEach((swatch, index) => { swatch.style.backgroundColor = colour(index); });
  return {controls, hiddenWheels, updateSwatches};
}

const thirdLapChannels = new Set(['Ground Speed','Brake Pos','Throttle Pos','Steering Pos']);
const thirdLapColour = '#68cfc0';
const thirdLapDashes = [9,4];
let thirdLap, thirdLapHidden = false, thirdLapRead = 0;
function clearThirdLap() {
  thirdLap = undefined;
  thirdLapRead++;
  $('add-third-lap').disabled = false;
  if (thirdLapDialog.open) thirdLapDialog.close();
}
function renderThirdLapControls() {
  const enabled = ready && Boolean(secondary) && lap?.kind === 'complete';
  if (thirdLap?.key === referenceKey(reference)) clearThirdLap();
  $('third-lap-controls').hidden = !enabled;
  $('add-third-lap').hidden = Boolean(thirdLap);
  $('third-lap-chip').hidden = !thirdLap;
  $('toggle-third-lap').textContent = thirdLap?.label ?? '';
  $('toggle-third-lap').setAttribute('aria-pressed',String(!thirdLapHidden));
}
function redrawThirdLap() {
  for (const row of chartRows) if (thirdLapChannels.has(row.key)) row.cache = null;
  renderThirdLapControls();
  scheduleRender();
}
const thirdLapDialog = $('third-lap-dialog');
const thirdLapPicker = $('third-lap-picker');
let thirdLapChoices = [];
$('add-third-lap').onclick = ({currentTarget}) => {
  const owner = currentTarget.ownerDocument;
  if (thirdLapDialog.ownerDocument !== owner) owner.body.append(thirdLapDialog);
  if (!ready || !secondary || thirdLapDialog.open) return;
  const mainKey = referenceKey(reference);
  thirdLapChoices = compatibleLapPool().filter(item => referenceKey(item) !== mainKey);
  thirdLapPicker.replaceChildren(...thirdLapChoices.map(({session,lap},index) =>
    new Option([lapTimingLabel(lap),session.driver,session.car].filter(Boolean).join(' · '),String(index))));
  $('third-lap-picker-empty').hidden = Boolean(thirdLapChoices.length);
  thirdLapPicker.hidden = !thirdLapChoices.length;
  $('confirm-third-lap').disabled = !thirdLapChoices.length;
  thirdLapDialog.returnValue = '';
  thirdLapDialog.showModal();
};
thirdLapDialog.addEventListener('close',async () => {
  const choice = thirdLapChoices[Number(thirdLapPicker.value)];
  if (thirdLapDialog.returnValue !== 'add' || !choice || !ready || !secondary || !selected || !lap) return;
  const path = selected.path, current = lap.id;
  const request = ++thirdLapRead;
  $('add-third-lap').disabled = true;
  try {
    const data = prepare(choice.lap,await readLapTelemetry(choice.session,choice.lap,choice.imported));
    if (request !== thirdLapRead || selected?.path !== path || lap?.id !== current ||
        !secondary || referenceKey(choice) === referenceKey(reference)) return;
    if (usesDistanceAxis() && !data.useDistance) throw new Error('This lap has no usable distance trace.');
    if (![...thirdLapChannels].some(name => data.channels[name]?.rows.length)) {
      throw new Error('This lap has no driving traces to display.');
    }
    thirdLap = {data,key:referenceKey(choice),
      label:[choice.lap.number == null ? 'Third lap' : 'Lap ' + choice.lap.number,lapTimingLabel(choice.lap)].join(' · ')};
    thirdLapHidden = false;
    redrawThirdLap();
    $('toggle-third-lap').focus();
  } catch (error) {
    if (request === thirdLapRead && selected?.path === path && lap?.id === current) message(error.message);
  } finally {
    if (request === thirdLapRead) $('add-third-lap').disabled = false;
  }
});
$('toggle-third-lap').onclick = () => { thirdLapHidden = !thirdLapHidden; redrawThirdLap(); };
$('remove-third-lap').onclick = () => { clearThirdLap(); redrawThirdLap(); $('add-third-lap').focus(); };

function visibleReferenceLap() {
  return $('show-track-reference').checked && secondary && (!usesDistanceAxis() || secondary.useDistance) ? secondary : null;
}

function changeReferenceTrace(event) {
  $('show-track-reference').checked = event.currentTarget.checked;
  if (!ready) return;
  const scroll = graphScrollContainer();
  const scrollTop = scroll.scrollTop;
  buildCharts();
  buildChannels(false);
  scroll.scrollTop = scrollTop;
  if (secondary) message(referenceAlignmentMessage());
}
function lapReadingPrefix(label, separator = ' ') {
  return label ? label + separator : '';
}

function chartTraceReading(prefix, value, width, reference, peak, unit) {
  const trace = node('span', prefix, reference ? 'reference-color' : 'selected-color');
  const suffix = unit ? ' ' + unit : '';
  const live = suffix && value.endsWith(suffix) ? value.slice(0, -suffix.length) : value;
  const reading = node('span', live.trimStart(), 'fixed-reading');
  reading.style.inlineSize = Math.max(1, width - suffix.length) + 'ch';
  trace.append(reading);
  if (peak) trace.append(' (top ' + peak + ')');
  if (unit) trace.append('\u00a0' + unit);
  return trace;
}

const telemetryGraphColumn = $('plot-column');
const telemetryGraphsPanel = $('telemetry-graphs-panel');
function graphScrollContainer() {
  return graphsFullscreen.open || popoutWindows.has('graphs') || telemetryGraphColumn.classList.contains('session-details-pinned')
    ? telemetryGraphsPanel : telemetryGraphColumn;
}

let wheelScrollContainer, wheelScrollPercent, wheelRemainder = 0;
telemetryGraphsPanel.addEventListener('wheel', event => {
  const percent = settings.telemetryGraphScrollPercent ?? defaultTelemetryGraphScrollPercent;
  if (percent === 100 || event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey ||
      event.shiftKey || event.altKey || event.target.closest?.('select,input[type="number"],input[type="range"]')) return;
  const mode = event.deltaMode;
  if (!event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const scroller = graphScrollContainer();
  if (scroller.scrollHeight <= scroller.clientHeight) return;
  let pixels = event.deltaY;
  if (mode === WheelEvent.DOM_DELTA_LINE) {
    const lineHeight = scroller.ownerDocument.defaultView.getComputedStyle(scroller).lineHeight;
    pixels *= parseFloat(lineHeight) || 16;
  } else if (mode === WheelEvent.DOM_DELTA_PAGE) {
    pixels *= scroller.clientHeight;
  }
  if (wheelScrollContainer !== scroller || wheelScrollPercent !== percent || wheelRemainder * pixels < 0) {
    wheelScrollContainer = scroller;
    wheelScrollPercent = percent;
    wheelRemainder = 0;
  }
  const amount = pixels * percent / 100 + wheelRemainder;
  const wholePixels = Math.trunc(amount);
  wheelRemainder = amount - wholePixels;
  event.preventDefault();
  if (wholePixels) scroller.scrollBy({top:wholePixels,behavior:'instant'});
}, {passive:false});

function buildCharts() {
  renderThirdLapControls();
  updateActiveLapComparison();
  cornerEventMarkers = [];
  selectedCorner = undefined;
  selection = null;
  chartRows = [];
  const visibleReference = visibleReferenceLap();
  const [loadedDriver, referenceLabel] = chartDriverLabels();
  const loadedLabel = visibleReference ? loadedDriver : '';
  const loadedPrefix = lapReadingPrefix(loadedLabel);
  const referencePrefix = lapReadingPrefix(referenceLabel);
  const hidden = new Set(viewChannelSetting('hiddenGraphs') ?? defaultHiddenGraphs);
  const chosen = new Set(viewChannelSetting('extraGraphChannels'));
  const extra = [...chosen].filter(name => !builtInGraphKeys.has(name))
    .sort((a,b) => a.localeCompare(b)).map(name => [defaultTelemetryNames.get(name) ?? name,name]);
  const evo = isEvoWorkspace();
  const specs = orderTelemetryGraphs([...(canPlotDelta()
    ? [[deltaTitle(),'delta']] : []), ...chartSpecs, ...extra]
    .filter(([,key]) => {
      if (key === 'delta') return true;
      if (hidden.has(key)) return false;
      const channel = key === 'tyres' ? tyreName() : key;
      return !evo || graphHasLapData(primary,channel) || graphHasLapData(visibleReference,channel);
    }), ([,key]) => key);
  const thirdLapControls = $('third-lap-controls');
  $('third-lap-controls-home').append(thirdLapControls);
  const thirdLapHost = specs.some(([,key]) => key === 'Ground Speed') ? 'Ground Speed' :
    specs.find(([,key]) => thirdLapChannels.has(key))?.[1];
  const activationControls = new Map(speedActivations.map(([channel]) => [channel, []]));
  const widestDelta = usesDistanceAxis() ? Math.max(lap.end - lap.start, secondary ? secondary.lap.end - secondary.lap.start : 0)
    : convert('', Math.max(primary.extent[1], secondary?.extent[1] ?? 0), 'm');
  const deltaWidth = graphDeltaLabel(widestDelta).length;
  const fragments = specs.map(([label, key], index) => {
    const title = key === 'delta' ? label : telemetryGraphName(key, label);
    const chart = node('section', undefined, 'chart');
    const head = node('div', undefined, 'card-head');
    const output = node('output', undefined, 'chart-reading');
    const channelName = key === 'tyres' ? tyreName() : key;
    const configured = chartOverlayChannels(key).filter(name => name !== channelName);
    const channels = configured.filter(name => primary.channels[name] || secondary?.channels[name]);
    const group = channels.length ? {channels} : null;
    const mainLayout = key === 'delta' ? null : chartReadingLayout(primary, channelName);
    const referenceLayout = key !== 'delta' && visibleReference ? chartReadingLayout(visibleReference, channelName) : null;
    const speed = key === 'Ground Speed' ? speedReadingDetails(visibleReference) : null;
    const readingWidth = mainLayout
      ? loadedPrefix.length + mainLayout.length + (referenceLayout ? referencePrefix.length + 4 + referenceLayout.length : 0)
      : deltaWidth;
    if (speed) head.classList.add('speed-chart-head');
    else output.style.inlineSize = readingWidth + 'ch';
    head.append(node('h2', title));
    head.append(colorControl(title,key,palette[0],()=>{
      wheelOptions.updateSwatches?.();
      row.cache = null;
      if (key === 'Ground Speed') {
        for (const speed of document.querySelectorAll('.corner-selected-speed')) speed.style.color = graphColor(key);
      }
      scheduleRender();
    }));
    const cornerAnalysis = key === 'delta' && usesDistanceAxis() ? cornerTimeLossPanel(loadedDriver, referenceLabel) : null;
    const segmentAnalysis = cornerAnalysis ? segmentTimeLossPanel(loadedDriver,referenceLabel) : null;
    const edit = node('button', configured.length ? 'Edit Overlays' : 'Add Channels', 'chart-edit button-secondary');
    edit.type = 'button';
    edit.setAttribute('aria-label', edit.textContent + ' for ' + title);
    edit.onclick = () => openMerge(key, title, channelName, edit);
    head.append(edit);
    if (key === thirdLapHost) head.append(thirdLapControls);
    const exportImage = node('button', undefined, 'chart-edit chart-export button-secondary');
    addButtonIcon(exportImage, 'camera');
    exportImage.type = 'button';
    exportImage.dataset.tooltip = 'Export Image for ' + title;
    exportImage.setAttribute('aria-label',exportImage.dataset.tooltip);
    exportImage.onclick = async () => {
      exportImage.disabled = true;
      try {
        await exportChartImage(row, title, exportImage);
      } catch (error) {
        notifySystem(error.message, {error:true});
      } finally {
        exportImage.disabled = false;
      }
    };
    if (key === 'tyres') {
      const select = node('select');
      select.setAttribute('aria-label', 'Tyre temperature measurement');
      tyreTemperatureOptions().forEach(([channel, label]) => option(select, telemetryName(channel, label), channel));
      select.value = tyreName();
      select.addEventListener('change', () => {
        const column = graphScrollContainer();
        const scrollTop = column.scrollTop;
        const chartTop = chart.getBoundingClientRect().top;
        const hadFocus = select.ownerDocument.activeElement === select;
        save({tyres:select.value});
        buildCharts();
        const replacement = column.querySelector('select[aria-label="Tyre temperature measurement"]');
        if (replacement) {
          const newTop = replacement.closest('.chart').getBoundingClientRect().top;
          column.scrollTop += newTop - chartTop;
          if (hadFocus) replacement.focus({preventScroll:true});
        } else {
          column.scrollTop = scrollTop;
        }
      });
      head.append(select);
    }
    const source = primary.channels[key] || secondary?.channels[key];
    const isWheelChannel = source?.rows[0]?.length === (source?.rate ? 4 : 5) && /tyres|brakes|wheels/i.test(key);
    const redrawWheels = () => { row.cache = null; scheduleRender(); };
    const wheelOptions = wheelTraceControls(key, channelName,
      index => index === 0 ? graphColor(key) : palette[index], redrawWheels);
    if (wheelOptions.controls) head.append(wheelOptions.controls);
    else if (key === 'tyres' || isWheelChannel) head.append(node('span','FL / FR / RL / RR'));
    if (key === 'TyresPressure') {
      const label = node('label', undefined, 'speed-activation');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = smoothTyrePressure;
      label.dataset.tooltip = 'Average each wheel’s pressure over one second.';
      checkbox.onchange = () => {
        smoothTyrePressure = checkbox.checked;
        redrawWheels();
      };
      label.append(checkbox, 'Smooth Traces');
      head.append(label);
    }
    const hasSpeedTrace = key === 'Ground Speed' || group?.channels.includes('Ground Speed');
    if (hasSpeedTrace) {
      head.append(...speedActivationControls(activationControls));
    }
    const headerEnd = node('div', undefined, 'chart-header-end');
    headerEnd.append(output);
    const exportActions = node('span', undefined, 'chart-export-actions');
    exportActions.append(exportImage);
    if (key !== 'delta') {
      const close = node('button', undefined, 'chart-close');
      addButtonIcon(close, 'close');
      close.type = 'button';
      close.dataset.tooltip = 'Hide ' + title;
      close.setAttribute('aria-label', close.dataset.tooltip);
      close.onclick = () => {
        const column = graphScrollContainer();
        const scrollTop = column.scrollTop;
        const nextIndex = chartRows.indexOf(row);
        save({hiddenGraphs:[...new Set([...(viewChannelSetting('hiddenGraphs') ?? defaultHiddenGraphs), key])]});
        buildCharts();
        column.scrollTop = scrollTop;
        const nextClose = chartRows[nextIndex]?.canvas.closest('.chart').querySelector('.chart-close');
        (nextClose ?? (popoutWindows.has('graphs') ? $('dock-graphs') : $('choose-graphs'))).focus({preventScroll:true});
      };
      exportActions.append(close);
    }
    headerEnd.append(exportActions);
    head.append(headerEnd);
    const canvas = node('canvas');
    canvas.setAttribute('aria-label', title);
    const resizer = node('button', undefined, 'resize');
    resizer.setAttribute('aria-label', 'Resize ' + title + ' chart. Use arrow keys.');
    const row = {key, edit, canvas, output, cache:null, group, hasSpeedTrace, cornerAnalysis, segmentAnalysis, deltaWidth, speed,
      loadedLabel, referenceLabel, mainLayout, referenceLayout, hiddenWheels:wheelOptions.hiddenWheels, readings:[]};
    const legend = node('div',undefined,'merge legend');
    if (group) {
        group.channels.forEach((name,index) => {
        const channel = primary.channels[name] || secondary?.channels[name];
        const unit = displayUnit(name,channel?.unit) || name;
        const item = node('span');
        const text = node('span', telemetryName(name) + (channel?.unit ? ' (' + unit + ')' : ''));
        const axisLabel = node('span');
        const read = node('span', undefined, 'chart-reading');
        const main = chartReadingLayout(primary, name);
        const ref = visibleReference ? chartReadingLayout(visibleReference, name) : null;
        read.style.inlineSize = (loadedPrefix.length + main.length + (ref ? referencePrefix.length + 4 + ref.length : 0)) + 'ch';
        const fallback = mergeColors[(index + 1) % mergeColors.length], colorKey = key+'|'+name;
        text.style.color = graphColor(colorKey,fallback);
        const wheelOptions = wheelTraceControls(key, name, () => graphColor(colorKey,fallback), redrawWheels);
        const button = colorControl(telemetryName(name),colorKey,fallback,()=>{
          text.style.color = graphColor(colorKey,fallback);
          wheelOptions.updateSwatches?.();
          row.cache = null;
          scheduleRender();
        });
        item.append(button,' ',text,' ',axisLabel,' ',read);
        if (wheelOptions.controls) item.append(' ',wheelOptions.controls);
        row.readings.push({name,read,axisLabel,main,ref,hiddenWheels:wheelOptions.hiddenWheels});
        legend.append(item);
      });
      if (visibleReference) legend.prepend(node('span',loadedLabel + ' · Solid  |  ' + referenceLabel + ' · Dashed'));
    }
    chartRows.push(row);
    const setHeight = height => {
      row.height = Math.min(650, Math.max(75, height));
      canvas.style.height = row.height + 'px';
      row.cache = null;
      scheduleRender();
    };
    const persist = () => save({heights:{...viewChannelSetting('heights'),[key]:row.height}});
    const defaultHeight = key === 'delta' ? 285 : key === 'Ground Speed' ? 175 : 135;
    setHeight(viewChannelSetting('heights')?.[key] || defaultHeight);
    attachChartResize(resizer, () => row.height, setHeight, persist, () => {
      setHeight(defaultHeight);
      const heights = {...viewChannelSetting('heights')};
      delete heights[key];
      save({heights});
    });
    function position(event) {
      const rect = canvas.getBoundingClientRect(), [left,right] = xBounds(rect.width);
      const f = Math.max(0,Math.min(1,(event.clientX - rect.left - left)/(right-left)));
      return range[0] + f*(range[1]-range[0]);
    }
    canvas.addEventListener('pointerenter', () => {
      row.hovering = true;
      scheduleRender();
    });
    canvas.addEventListener('pointerleave', () => {
      row.hovering = false;
      scheduleRender();
    });
    canvas.addEventListener('pointermove', e => {
      const x = position(e);
      const sourceWindow = canvas.ownerDocument.defaultView;
      if (selection?.row === row) {
        selection.x = x;
        scheduleRender(sourceWindow);
      } else if (!pinned && !playing) seek(x, false, sourceWindow);
    });
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const x = position(e);
      selection = {row, initial:x, x, screen:e.clientX};
      canvas.setPointerCapture(e.pointerId);
      scheduleRender(canvas.ownerDocument.defaultView);
    });
    canvas.addEventListener('pointerup', e => {
      if (selection?.row !== row) return;
      const x = position(e);
      if (Math.abs(e.clientX - selection.screen) > 7 && Math.abs(x-selection.initial) > .01) {
        stop();
        zoomToTelemetryRange([Math.min(selection.initial,x), Math.max(selection.initial,x)]);
      } else {
        stop();
        pinned = !pinned;
        if (pinned) pinnedGraph = row.key;
        seek(x, false);
        updatePin();
      }
      selection = null;
      scheduleRender(canvas.ownerDocument.defaultView);
    });
    for (const event of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => {
      if (selection?.row !== row) return;
      selection = null;
      scheduleRender(canvas.ownerDocument.defaultView);
    });
    chart.append(head);
    if (group) chart.append(legend);
    const plot = node('div',undefined,'chart-plot');
    plot.append(canvas);
    if (index === 0) plot.append(referenceTraceStatus);
    chart.append(plot,resizer);
    if (cornerAnalysis) {
      const cornerBar = node('div', undefined, 'corner-toggle-bar');
      cornerBar.append(cornerAnalysis.toggle, segmentAnalysis.toggle, cornerAnalysis.sortControl);
      cornerAnalysis.toggle.addEventListener('click',segmentAnalysis.updateVisibility);
      segmentAnalysis.toggle.onclick = () => {
        segmentTimeLossOpen = !segmentTimeLossOpen;
        segmentAnalysis.updateVisibility();
        cornerAnalysis.updateVisibility();
        scheduleRender();
      };
      chart.append(cornerBar, cornerAnalysis.panel, segmentAnalysis.panel);
    }
    return chart;
  });
  $('track-activations').replaceChildren(...speedActivationControls(activationControls, true));
  $('charts').replaceChildren(...fragments);
  if (!fragments.length) $('charts').append(node('p', evo
    ? 'No active graphs for this lap. Use Active Graphs to choose a recorded channel.'
    : 'Use Active Graphs to show a chart.', 'explanatory-text'));
  scheduleRender();
}
function canvasContext(canvas) {
  const width = canvas.clientWidth, height = canvas.clientHeight, ratio = canvas.ownerDocument.defaultView.devicePixelRatio || 1;
  if (!width || !height) return null;
  if (canvas.width !== Math.round(width*ratio) || canvas.height !== Math.round(height*ratio)) {
    canvas.width = Math.round(width*ratio);
    canvas.height = Math.round(height*ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio,0,0,ratio,0,0);
  return {ctx,width,height,ratio};
}
function trace(data, name, elapsed = false) {
  const channel = data.channels[name];
  if (!channel?.rows.length) return [];
  const [, factor, offset = 0] = unitConversion(name, channel.unit);
  const plotValues = values => values.map(value => {
    if (typeof value === 'boolean') return Number(value);
    return Number.isFinite(value) ? value * factor + offset : value;
  });
  let points;
  if (!channel.rate) {
    points = [[data.lap.start, sample(channel,data.lap.start) || []]];
    for (const [time,...values] of channel.rows) {
      if (time > data.lap.start && time < data.lap.end) points.push([time,values]);
    }
    points.push([data.lap.end, sample(channel,data.lap.end-1e-6) || []]);
  } else {
    const recordingEnd = data === primary && selected?.laps.at(-1) === data.lap;
    points = channel.rows.map((values,index) => [channel.times[index],values])
      .filter(([time]) => time >= data.lap.start - 1e-6 &&
        (time < data.lap.end || recordingEnd && time <= data.lap.end + 1e-6));
  }
  const positionAt = elapsed ? time => time - data.lap.start : data.distanceAt;
  const extent = elapsed ? [0,data.lap.end - data.lap.start] : data.extent;
  return points.map(([time,values], index) => [
    channel.rate || (index > 0 && index < points.length - 1) ? positionAt(time) :
      extent[index === 0 ? 0 : 1],
    plotValues(values)
  ]);
}

function paintGearSegments(ctx, points, x, y) {
  let previous;
  for (const [distance,[gear]] of points) {
    const px = x(distance);
    if (Number.isFinite(previous)) ctx.lineTo(px,y(previous));
    if (gear !== previous && Number.isFinite(gear)) ctx.moveTo(px,y(gear));
    previous = gear;
  }
}
function smoothPressureTrace(data, points) {
  const times = points.map(([position]) => graphTime(data, position));
  const result = points.map(([distance, values]) => [distance, [...values]]);
  const count = points.find(([,values]) => values.length)?.[1].length ?? 0;
  for (let wheel = 0; wheel < count; wheel++) {
    const pressure = index => points[index][1][wheel];
    let start = 0;
    while (start < points.length) {
      if (!Number.isFinite(pressure(start))) { start++; continue; }
      let end = start + 1;
      while (end < points.length && Number.isFinite(pressure(end))) end++;
      let left = start, right = start, sum = 0;
      for (let index = start; index < end; index++) {
        while (right < end && times[right] <= times[index] + .5) sum += pressure(right++);
        while (times[left] < times[index] - .5) sum -= pressure(left++);
        result[index][1][wheel] = sum / (right - left);
      }
      start = end;
    }
  }
  return result;
}
function paintHorizontalTick(ctx, label, centre, baseline, width) {
  const half = ctx.measureText(label).width / 2;
  ctx.textAlign = 'center';
  ctx.fillText(label,Math.max(half + 2,Math.min(centre,width - half - 2)),baseline);
}
function deltaHeadingLimits(low, high, plotHeight) {
  // Leave space on both sides of zero even when every sample has the same sign.
  const share = Math.min(0.4, 28 * textScale() / Math.max(1, plotHeight));
  const opposite = share / (1 - share);
  return [Math.min(low, -high * opposite), Math.max(high, -low * opposite)];
}
function paintDeltaHeadings(ctx, left, right, top, bottom, referenceLabel) {
  const inset = 9 * textScale();
  const maxWidth = Math.max(1, right - left - 2 * inset);
  const opponent = referenceLabel === referenceTraceLabel ? 'the reference lap' : referenceLabel;
  ctx.globalAlpha = 1;
  ctx.font = '600 ' + 13 * textScale() + 'px "Segoe UI", sans-serif';
  ctx.fillStyle = (lightGraphBackground ? '#253329' : '#b5c2b4');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText((usesDistanceAxis() ? 'Losing time compared to ' : 'Behind ') + opponent,
    left + inset, top + inset, maxWidth);
  ctx.textBaseline = 'bottom';
  ctx.fillText((usesDistanceAxis() ? 'Gaining time compared to ' : 'Ahead of ') + opponent,
    left + inset, bottom - inset, maxWidth);
}
function* activationIntervals(data, name, enabled = viewChannelSetting('speedActivations')?.[name]) {
  const channel = data.channels[name];
  if (!enabled || !channel?.rows.length) return;
  for (let i = 0; i < channel.rows.length; i++) {
    const value = channel.rows[i][channel.rate ? 0 : 1];
    if (value !== true && value !== 1) continue;
    const start = Math.max(channel.times[i], data.lap.start);
    const end = Math.min(channel.times[i + 1] ?? data.lap.end, data.lap.end);
    if (end > start) yield [start, end];
  }
}
function paintSpeedActivations(ctx, x, y) {
  for (const data of [primary, visibleReferenceLap()]) {
    const speed = data?.channels['Ground Speed'];
    if (!speed?.rows.length) continue;
    for (const [name, colour, lightColour] of speedActivations) {
      ctx.strokeStyle = elementColour(name.toLowerCase(),lightGraphBackground ? lightColour : colour);
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.setLineDash([]);
      for (const [start, end] of activationIntervals(data, name)) {
        const from = graphPosition(data, start), to = graphPosition(data, end);
        if (to < range[0] || from > range[1]) continue;
        const first = sample(speed, start)?.[0], last = sample(speed, end)?.[0];
        if (!Number.isFinite(first) || !Number.isFinite(last)) continue;
        const startX = x(from), endX = x(to);
        ctx.beginPath();
        ctx.moveTo(startX, y(first));
        for (let j = lowerBound(speed.times, start); j < speed.times.length && speed.times[j] < end; j++) {
          const point = speed.rows[j][speed.rate ? 0 : 1];
          if (Number.isFinite(point)) ctx.lineTo(x(graphPosition(data, speed.times[j])), y(point));
        }
        ctx.lineTo(endX, y(last));
        ctx.stroke();
      }
    }
  }
}
function baseChart(row, width, height, ratio) {
  const image = document.createElement('canvas');
  image.width = Math.round(width*ratio); image.height = Math.round(height*ratio);
  const ctx = image.getContext('2d');
  ctx.scale(ratio,ratio);
  const [left,right] = xBounds(width), top = 12 * textScale(), bottom = height - 30 * textScale();
  const x = value => left + (value - range[0]) / (range[1] - range[0]) * (right-left);
  const name = row.key === 'tyres' ? tyreName() : row.key;
  const elapsed = !usesDistanceAxis();
  const a = name === 'delta'
    ? Array.from({length:Math.max(150, Math.ceil(right-left))}, (_,i) => i)
    : trace(primary,name,elapsed);
  let first = a;
  if (name === 'delta') first = a.map(i => {
    const at = range[0] + i/(a.length-1)*(range[1]-range[0]);
    return [at,[graphDelta(at)]];
  });
  const visibleReference = visibleReferenceLap();
  const second = visibleReference && name !== 'delta' ? trace(visibleReference,name,elapsed) : [];
  const extra = secondary && thirdLap && !thirdLapHidden && thirdLapChannels.has(name) &&
    (elapsed || thirdLap.data.useDistance) ? trace(thirdLap.data,name,elapsed) : [];
  let low = Infinity, high = -Infinity;
  for (const points of [first,second,extra]) for (const [at,values] of points) {
    if (at < range[0] || at > range[1]) continue;
    for (const value of values) if (Number.isFinite(value)) { low = Math.min(low,value); high = Math.max(high,value); }
  }
  const source = primary.channels[name] || secondary?.channels[name];
  const baseAxis = name === 'delta' ? deltaTitle() : displayUnit(name,source?.unit) || name;
  const scales = new Map();
  const overlays = row.readings.map(entry => {
    const channel = primary.channels[entry.name] || secondary?.channels[entry.name];
    const axis = displayUnit(entry.name,channel.unit) || entry.name;
    const traces = [primary,visibleReference].map(data => {
      if (!data) return [];
      const points = trace(data,entry.name,elapsed);
      return entry.name === 'TyresPressure' && smoothTyrePressure ? smoothPressureTrace(data,points) : points;
    });
    if (!scales.has(axis)) scales.set(axis,[Infinity,-Infinity]);
    const limits = scales.get(axis);
    for (const points of traces) for (const [at,values] of points) {
      if (at < range[0] || at > range[1]) continue;
      values.forEach((value,index) => {
        if (!Number.isFinite(value) || entry.hiddenWheels?.has(index)) return;
        limits[0] = Math.min(limits[0],value);
        limits[1] = Math.max(limits[1],value);
      });
    }
    return {entry,axis,traces};
  });
  if (scales.has(baseAxis)) {
    const [lo,hi] = scales.get(baseAxis);
    low = Math.min(low,lo);
    high = Math.max(high,hi);
  }
  for (const [axis,limits] of scales) {
    const [lo,hi] = limits;
    if (!Number.isFinite(lo)) { scales.set(axis,[0,1]); continue; }
    const pad = (hi-lo)*.06 || .5;
    scales.set(axis,[lo-pad,hi+pad]);
  }
  const smooth = name === 'TyresPressure' && smoothTyrePressure;
  const drawnFirst = smooth ? smoothPressureTrace(primary,first) : first;
  const drawnSecond = smooth && secondary ? smoothPressureTrace(secondary,second) : second;
  if (['Throttle Pos','Brake Pos'].includes(name)) {
    low = scales.has(baseAxis) ? Math.min(0,low) : 0;
    high = scales.has(baseAxis) ? Math.max(100,high) : 100;
  }
  else if (name === 'Gear') { low = Math.floor(Math.min(-1,low)); high = Math.ceil(Math.max(1,high)); }
  else if (name === 'delta') { low = Math.min(0,low); high = Math.max(0,high); }
  if (!Number.isFinite(low) || !Number.isFinite(high)) { low = 0; high = 1; }
  const splitGear = name === 'Gear' && [first,second].every(points => points.some(([,values]) => Number.isFinite(values[0])));
  const gearOffset = splitGear ? .18 : 0;
  const padding = (high-low)*.07 || 1;
  if (!['Throttle Pos','Brake Pos','Gear'].includes(name)) { low -= padding; high += padding; }
  if (name === 'delta') [low, high] = deltaHeadingLimits(low, high, bottom - top);
  const gearPadding = splitGear ? gearOffset + .12 : 0;
  const y = value => bottom - (value-low+gearPadding)/(high-low+2*gearPadding)*(bottom-top);
  scales.set(baseAxis,[low-gearPadding,high+gearPadding]);
  ctx.font = canvasFont();
  ctx.strokeStyle = elementColour('graph-grid',lightGraphBackground ? '#59645d55' : '#2a382e');
  ctx.fillStyle = elementColour('graph-axis',lightGraphBackground ? '#253329' : '#a4b3a7');
  ctx.textAlign = 'center';
  for (let i = 0; i <= 4; i++) {
    const xx = left + (right-left)*i/4;
    ctx.beginPath();
    ctx.moveTo(xx, top); ctx.lineTo(xx,bottom); ctx.stroke();
    const tick = range[0] + (range[1]-range[0])*i/4;
    const label = elapsed ? lapTime(Math.max(0,tick),range[1]-range[0] < 4 ? 2 : 1)
      : number(convert('',tick,'m'),range[1]-range[0] < 10 ? 1 : 0) + (i === 4 ? ' ' + displayUnit('','m') : '');
    paintHorizontalTick(ctx,label,xx,bottom+18*textScale(),width);
  }
  ctx.textAlign = 'right';
  const distanceDelta = elapsed && name === 'delta';
  const digits = telemetryDecimalPlaces(name,
    !distanceDelta && ['delta','TyresPressure'].includes(name) ? 2 : high-low < 12 ? 1 : 0);
  const tickCount = name === 'Gear' ? high - low : 4;
  for (let i = 0; i <= tickCount; i++) {
    const tick = high - (name === 'Gear' ? i : (high-low)*i/tickCount);
    const yy = y(tick);
    ctx.beginPath();
    ctx.moveTo(left,yy); ctx.lineTo(right,yy); ctx.stroke();
    const label = name === 'Gear' ? valueLabel('Gear',tick) : number(tick,digits);
    ctx.fillText(label + (distanceDelta && i === 0 ? ' ' + displayUnit('','m') : ''), left-8,yy+4*textScale());
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(left,top,right-left,bottom-top); ctx.clip();
  const sectors = primary.channels['Current Sector']?.rows || [];
  for (const [t] of sectors) {
    if (t <= lap.start+.1 || t >= lap.end-.1) continue;
    const px = x(graphPosition(primary,t));
    ctx.strokeStyle=elementColour('graph-axis',lightGraphBackground ? '#59645d' : '#60715e'); ctx.setLineDash([3,4]); ctx.beginPath();
    ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();
  }
  ctx.setLineDash([]);
  overlays.forEach(({entry,axis,traces},index) => {
    const [lo,hi] = scales.get(axis);
    const scale = axis === baseAxis ? y : value => bottom-(value-lo)/(hi-lo)*(bottom-top);
    const colour = graphColor(row.key+'|'+entry.name,mergeColors[(index+1)%mergeColors.length]);
    traces.forEach((points,lapIndex) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.35;
      ctx.setLineDash(lapIndex ? [5,3] : []);
      const count = points.find(([,values]) => values.length)?.[1].length || 0;
      for (let component = 0; component < count; component++) {
        if (entry.hiddenWheels?.has(component)) continue;
        ctx.globalAlpha = Math.max(.4,1-component*.2);
        ctx.beginPath();
        if (entry.name === 'Gear') {
          paintGearSegments(ctx,points,x,scale);
        } else {
          const data = lapIndex ? secondary : primary;
          const stepped = !data.channels[entry.name]?.rate && entry.name !== 'TyresPressure';
          let previous;
          for (const [at,values] of points) {
            const value = values[component];
            if (!Number.isFinite(value)) { previous = undefined; continue; }
            const px = x(at), py = scale(value);
            if (previous === undefined) ctx.moveTo(px,py);
            else {
              if (stepped) ctx.lineTo(px,previous);
              ctx.lineTo(px,py);
            }
            previous = py;
          }
        }
        ctx.stroke();
      }
    });
    entry.axisLabel.textContent = number(lo,2) + ' to ' + number(hi,2) +
      (axis === baseAxis ? ' · Shared Axis' : '');
  });
  ctx.globalAlpha = 1;
  const step = source => source?.channels[name] && !source.channels[name].rate;
  const loadedColours = [graphColor(row.key), ...palette.slice(1)];
  const sharedTraceColours = overlays.length > 0 ||
    [drawnFirst,drawnSecond].some(points => points.some(([,values]) => values.length > 1));
  const referenceColours = sharedTraceColours ? loadedColours : comparison;
  for (const [points,colors,dashed,stepped] of [[drawnFirst,loadedColours,false,!smooth && step(primary)],[drawnSecond,referenceColours,true,!smooth && step(secondary)]]) {
    const count = points.find(([,values])=>values.length)?.[1].length || 0;
    for (let i=0;i<count;i++) {
      if (row.hiddenWheels?.has(i)) continue;
      ctx.strokeStyle=colors[i%4];ctx.lineWidth=1.35;ctx.setLineDash(dashed?[5,3]:[]);
      ctx.beginPath();
      if (name === 'Gear') {
        paintGearSegments(ctx,points,x,gear => y(gear + (dashed ? -gearOffset : gearOffset)));
        ctx.stroke();
        break;
      }
      let previous;
      for (const [at,values] of points) {
        if (!Number.isFinite(values[i])) { previous=undefined; continue; }
        const px=x(at), py=y(values[i]);
        if (previous) { if(stepped)ctx.lineTo(px,previous);ctx.lineTo(px,py); }
        else ctx.moveTo(px,py);
        previous = py || Number.EPSILON;
      }
      ctx.stroke();
    }
  }
  if (extra.length) {
    ctx.strokeStyle = thirdLapColour;
    ctx.lineWidth = 1.25;
    ctx.setLineDash(thirdLapDashes);
    ctx.beginPath();
    let started = false;
    for (const [at,[value]] of extra) {
      if (!Number.isFinite(value)) { started = false; continue; }
      if (started) ctx.lineTo(x(at),y(value));
      else ctx.moveTo(x(at),y(value));
      started = true;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (name === 'Ground Speed') paintSpeedActivations(ctx, x, y);
  else if (row.hasSpeedTrace) {
    const speed = primary.channels['Ground Speed'] || secondary?.channels['Ground Speed'];
    const limits = scales.get(displayUnit('Ground Speed',speed?.unit) || 'Ground Speed');
    if (limits) paintSpeedActivations(ctx,x,value => bottom-(value-limits[0])/(limits[1]-limits[0])*(bottom-top));
  }
  if (name === 'delta') {
    ctx.setLineDash([3,3]);ctx.strokeStyle=(elementColour('graph-axis',lightGraphBackground ? '#253329' : '#a4b3a7'));ctx.beginPath();
    ctx.moveTo(left,y(0));ctx.lineTo(right,y(0));ctx.stroke();
    paintDeltaHeadings(ctx, left, right, top, bottom, row.referenceLabel);
  }
  ctx.restore();
  if (name !== 'delta' && ![first,second].some(points => points.some(([,values]) => values.some(Number.isFinite)))) {
    ctx.textAlign = 'center';
    ctx.fillText('No Recorded Data for the Loaded Laps',(left + right) / 2,(top + bottom) / 2,right - left);
  }
  return {image,x,y,left,right,top,bottom,width,height,ratio,scales,gearOffset,sharedTraceColours,loadedColours,referenceColours,from:range[0],to:range[1]};
}
function paintCursorValues(ctx, row, name) {
  const {x, y, left, right, top, bottom, scales} = row.cache;
  const at = x(cursor);
  const badges = [];
  const add = (label, value, scale, colour, characters, referenceLap = false, textColour) => {
    if (!Number.isFinite(value)) return;
    const py = scale(value);
    if (py < top || py > bottom) return;
    badges.push({label, py, colour, characters, referenceLap,textColour});
  };
  const scaleFor = axis => {
    const [lo, hi] = scales.get(axis);
    return value => bottom - (value - lo) / (hi - lo) * (bottom - top);
  };
  if (name === 'delta') {
    const gap = graphDelta(cursor);
    const deltaClass = usesDistanceAxis() ? timeDeltaClass(gap) : undefined;
    const colour = timeDeltaColours[deltaClass];
    add(graphDeltaLabel(gap), gap, scales ? scaleFor(deltaTitle()) : y, colour ?? graphColor('delta'), row.deltaWidth,false,colour);
  }
  const channels = [...(name === 'delta' ? [] : [name]), ...(row.group?.channels ?? [])];
  channels.forEach((channelName, index) => {
    const source = primary.channels[channelName] || secondary?.channels[channelName];
    if (!source) return;
    const overlayIndex = index - (name === 'delta' ? 0 : 1);
    const overlay = overlayIndex >= 0 ? row.readings[overlayIndex] : undefined;
    const scale = overlay ? scaleFor(displayUnit(channelName,source.unit) || channelName) : y;
    for (const [data, referenceLap] of [[primary, false], [visibleReferenceLap(), true]]) {
      if (!data || !inGraphExtent(data, cursor)) continue;
      const channel = data.channels[channelName];
      const values = sample(channel, referenceLap ? graphTime(data,cursor) : playTime);
      const hiddenWheels = overlay ? overlay.hiddenWheels : row.hiddenWheels;
      values?.forEach((value, component) => {
        if (hiddenWheels?.has(component)) return;
        const shown = typeof value === 'boolean' ? Number(value) : convert(channelName, value, channel.unit);
        const wheel = values.length === 4 ? wheels[component] + ' ' : '';
        const lapPrefix = lapReadingPrefix(referenceLap ? row.referenceLabel : row.loadedLabel, ' · ');
        const prefix = lapPrefix + (row.group ? telemetryName(channelName) + ' · ' : '');
        const normalColours = referenceLap ? row.cache.referenceColours : row.cache.loadedColours;
        const colour = overlay ? graphColor(row.key + '|' + channelName, mergeColors[(overlayIndex + 1) % mergeColors.length])
          : normalColours[component % normalColours.length];
        const layout = overlay ? (referenceLap ? overlay.ref : overlay.main)
          : referenceLap ? row.referenceLayout : row.mainLayout;
        const label = valueLabel(channelName, value, channel.unit);
        const traceScale = !overlay && channelName === 'Gear' && row.cache.gearOffset
          ? gear => scale(gear + (referenceLap ? -row.cache.gearOffset : row.cache.gearOffset)) : scale;
        add(prefix + wheel + label, shown, traceScale, colour, prefix.length + wheel.length + (layout?.widths[component] ?? label.length), referenceLap);
      });
    }
  });

  ctx.save();
  const maxLabels = Math.max(1, Math.floor((bottom - top) / (14 * textScale())));
  const ordered = badges.slice(0, maxLabels).sort((a, b) => a.py - b.py);
  const step = Math.min(22 * textScale(), (bottom - top) / Math.max(1, ordered.length));
  const height = Math.max(1, step - 2);
  const font = Math.min(13 * textScale(), height - 2);
  badges.forEach(({py, colour}) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(at, py, 3, 0, Math.PI * 2);
    ctx.fill();
  });
  if (font >= 8) {
    ctx.font = '600 ' + font + 'px Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let next = top;
    ordered.forEach(({label, py, colour, characters, referenceLap,textColour}, index) => {
      const ribbonWidth = Math.min(ctx.measureText('0').width * characters + 12, right - left);
      const px = at + ribbonWidth + 7 <= right ? at + 7 : Math.max(left, at - ribbonWidth - 7);
      const pyLabel = Math.min(bottom - (ordered.length - index) * step, Math.max(next, py - height / 2));
      next = pyLabel + step;
      ctx.fillStyle = elementColour('panel','#171e1a');
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(px, pyLabel, ribbonWidth, height, 4);
      ctx.fill();
      ctx.setLineDash(referenceLap ? [1, 2] : []);
      ctx.stroke();
      ctx.fillStyle = textColour ?? elementColour('fg','#ecf2e9');
      ctx.fillText(label, px + 6, pyLabel + height / 2, Math.max(1, ribbonWidth - 12));
    });
  }
  ctx.restore();
}
function captureChartElement(element, exportButton, expanded = new Set()) {
  const owner = element.ownerDocument.defaultView;
  const isCanvas = element.localName === 'canvas';
  const copy = isCanvas ? node('img') : element.cloneNode(false);
  const style = owner.getComputedStyle(element);
  copy.style.cssText = '';
  for (const property of style) copy.style.setProperty(property, style.getPropertyValue(property));
  if (element === exportButton) {
    copy.style.visibility = 'hidden';
    return copy;
  }
  if (style.display === 'none') return copy;
  if (isCanvas) {
    copy.src = element.toDataURL();
    return copy;
  }
  if (element.localName === 'input') {
    copy.setAttribute('value', element.value);
    copy.toggleAttribute('checked', element.checked);
  }
  for (const child of element.childNodes) {
    const rendered = child.nodeType === 1 ? captureChartElement(child, exportButton, expanded) : child.cloneNode(true);
    if (rendered.style && !expanded.has(element) && (element.scrollTop || element.scrollLeft)) {
      rendered.style.translate = -element.scrollLeft + 'px ' + -element.scrollTop + 'px';
    }
    if (element.localName === 'select' && child.localName === 'option') {
      rendered.toggleAttribute('selected', child.selected);
    }
    copy.append(rendered);
  }
  const after = owner.getComputedStyle(element, '::after');
  if (after.content === '"▸"' || after.content === '"▾"') {
    const arrow = node('span', after.content.slice(1, -1));
    arrow.style.marginInlineStart = after.marginInlineStart;
    arrow.style.color = after.color;
    copy.append(arrow);
  }
  if (expanded.has(element)) Object.assign(copy.style, {position:'static', height:'auto', maxHeight:'none', overflow:'visible', flex:'none'});
  return copy;
}

async function exportChartImage(row, title, exportImage) {
  const card = row.canvas.closest('.chart');
  const rect = card.getBoundingClientRect();
  if (!ready || !rect.width || !rect.height) throw new Error('Open a lap before exporting a graph.');
  const width = Math.ceil(rect.width), height = Math.ceil(rect.height);
  const copy = captureChartElement(card, exportImage);
  copy.style.margin = '0';
  copy.style.boxSizing = 'border-box';
  copy.style.width = rect.width + 'px';
  copy.style.height = rect.height + 'px';
  const filename = [selected?.track, lap?.number == null ? '' : 'Lap ' + lap.number, title].filter(Boolean).join(' - ');
  return saveMarkupImage(copy, width, height, filename);
}

async function saveMarkupImage(copy, width, height, filename) {
  const font = await lmu.graphExportFont();
  const markup = new XMLSerializer().serializeToString(copy);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '"><style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,' + font +
    ');font-weight:400 800}</style><foreignObject width="100%" height="100%">' + markup + '</foreignObject></svg>';
  const snapshot = new Image();
  snapshot.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await snapshot.decode();

  const ratio = Math.min(2, window.devicePixelRatio || 1, 16384 / Math.max(width, height));
  const png = node('canvas');
  png.width = Math.ceil(width * ratio);
  png.height = Math.ceil(height * ratio);
  png.getContext('2d').drawImage(snapshot, 0, 0, png.width, png.height);
  const blob = await new Promise(resolve => png.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not export the graph as a PNG.');
  return lmu.exportGraphImage(filename, await blob.arrayBuffer());
}

const exportRaceChartButton = $('export-race-chart-image');
exportRaceChartButton.onclick = async () => {
  const card = $('event-race-summary');
  const {width,height} = card.getBoundingClientRect();
  if (!width || !height || !eventRace.chart?.chart.hasAttribute('viewBox')) return;
  exportRaceChartButton.disabled = true;
  try {
    const copy = captureChartElement(card, exportRaceChartButton);
    Object.assign(copy.style, {margin:'0', boxSizing:'border-box', width:width + 'px', height:height + 'px'});
    copy.querySelector('#event-race-stints')?.remove();
    const title = $('event-race-gaps-title').textContent;
    const filename = [eventRace.event?.trackName || eventRace.event?.track, title].filter(Boolean).join(' - ');
    await saveMarkupImage(copy, Math.ceil(width), Math.ceil(height), filename);
  } catch (error) {
    notifySystem(error.message,{error:true});
  } finally {
    exportRaceChartButton.disabled = false;
  }
};

const exportSummaryButton = $('export-summary-image');
exportSummaryButton.onclick = async () => {
  exportSummaryButton.disabled = true;
  try {
    const [id, title] = summaryViews[summaryCategory];
    const section = $(id);
    const sectionWidth = Math.ceil(section.getBoundingClientRect().width);
    if (!selected || !sectionWidth) throw new Error('Open a session before exporting its summary.');
    const width = sectionWidth + 24;
    const owner = section.ownerDocument;
    const theme = owner.defaultView.getComputedStyle($('session-summary'));
    const copy = captureChartElement(section, null, new Set([section, $('practice-content')]));
    Object.assign(copy.style, {width:'100%', margin:'0', boxSizing:'border-box'});
    const image = owner.createElement('div');
    Object.assign(image.style, {width:width + 'px', boxSizing:'border-box', padding:'12px',
      background:theme.backgroundColor, color:theme.color, font:theme.font});
    const heading = owner.createElement('h2');
    heading.textContent = title;
    heading.style.margin = '0 0 10px';
    image.append(heading, copy);
    const measure = owner.createElement('div');
    Object.assign(measure.style, {position:'fixed', left:'-100000px', top:'0', visibility:'hidden'});
    measure.append(image);
    owner.body.append(measure);
    let height;
    try { height = Math.ceil(image.getBoundingClientRect().height); }
    finally { measure.remove(); }
    await saveMarkupImage(image, width, height, [selected.track, title].filter(Boolean).join(' - '));
  } catch (error) {
    notifySystem(error.message, {error:true});
  } finally {
    exportSummaryButton.disabled = false;
  }
};
function speedReadingDetails(visibleReference) {
  const name = 'Ground Speed';
  const peak = data => {
    const max = trace(data, name).reduce((best, [, [speed]]) =>
      Number.isFinite(speed) ? Math.max(best, speed) : best, -Infinity);
    return Number.isFinite(max) ? number(max, telemetryDecimalPlaces(name)) : '—';
  };
  const unit = data => displayUnit(name, data.channels[name]?.unit);
  return {
    loadedPeak:peak(primary),
    referencePeak:visibleReference ? peak(visibleReference) : '',
    loadedUnit:unit(primary),
    referenceUnit:visibleReference ? unit(visibleReference) : ''
  };
}
function paintChart(row) {
  const display=canvasContext(row.canvas);
  if(!display)return;
  const {ctx,width,height,ratio}=display;
  const cache=row.cache;
  if(!cache || cache.width!==width || cache.height!==height || cache.ratio!==ratio ||
    cache.from!==range[0] || cache.to!==range[1]) row.cache=baseChart(row,width,height,ratio);
  const {image,x,left,right,top,bottom}=row.cache;
  ctx.clearRect(0,0,width,height);
  ctx.drawImage(image,0,0,width,height);
  if (selectedCorner) {
    const start = Math.max(selectedCorner.from, range[0]);
    const finish = Math.min(selectedCorner.to, range[1]);
    if (finish > start) {
      ctx.save();
      ctx.fillStyle = lightGraphBackground ? '#8e5800' : cornerHighlightColour;
      ctx.globalAlpha = .16;
      ctx.fillRect(x(start), top, x(finish) - x(start), bottom - top);
      ctx.restore();
    }
  }
  if (row.cache.y) {
    for (const {channelName, distance, value, reference} of cornerEventMarkers) {
      if ((reference && !visibleReferenceLap()) || row.key !== channelName || distance < range[0] || distance > range[1]) continue;
      ctx.fillStyle = reference && !row.cache.sharedTraceColours ? comparison[0] : graphColor(channelName);
      ctx.beginPath();
      ctx.arc(x(distance), row.cache.y(value), 4 * textScale(), 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  if(cursor>=range[0] && cursor<=range[1]) {
    ctx.save();
    ctx.strokeStyle = '#fff';
    const flashElapsed = summaryCursorFlash && performance.now() - summaryCursorFlash.started;
    if (pinned && pinnedGraph === row.key && summaryCursorFlash && flashElapsed < summaryCursorFlashDuration &&
        (summaryCursorFlash.steady || Math.floor(flashElapsed / summaryCursorFlashInterval) % 2 === 0)) {
      ctx.lineWidth = 3;
      ctx.shadowBlur = 8;
      ctx.shadowColor = lightGraphBackground ? '#7441ad' : '#ffcf40';
    }
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(x(cursor), top);
    ctx.lineTo(x(cursor), bottom);
    ctx.stroke();
    ctx.restore();
  }
  if(selection?.row===row) {
    const a=Math.max(left,Math.min(right,x(selection.initial))),b=Math.max(left,Math.min(right,x(selection.x)));
    ctx.save();
    ctx.fillStyle = palette[0];
    ctx.globalAlpha = .19;
    ctx.fillRect(Math.min(a,b),top,Math.abs(b-a),bottom-top);
    ctx.restore();
  }
  const name=row.key==='tyres'?tyreName():row.key;
  const showValues = row.hovering || (pinned && pinnedGraph === row.key);
  if (showValues && !selection && cursor >= range[0] && cursor <= range[1]) paintCursorValues(ctx, row, name);
  const loadedPrefix = lapReadingPrefix(row.loadedLabel);
  const referencePrefix = lapReadingPrefix(row.referenceLabel);
  if(row.group) {
    for(const entry of row.readings){
      entry.read.replaceChildren(chartTraceReading(loadedPrefix,
        readings(primary, entry.name, false, entry.main.widths, entry.hiddenWheels), entry.main.length, false));
      if (entry.ref) entry.read.append(' | ',chartTraceReading(referencePrefix,
        readings(secondary, entry.name, false, entry.ref.widths, entry.hiddenWheels), entry.ref.length, true));
      const channel=primary.channels[entry.name] || secondary?.channels[entry.name];
      const unit=displayUnit(entry.name,channel?.unit) || entry.name;
      const limits=row.cache.scales.get(unit);
      entry.read.dataset.tooltip=limits?'Axis '+number(limits[0],2)+' to '+number(limits[1],2)+' '+unit:'';
    }
  }
  if(name==='delta') {
    const gap = graphDelta(cursor);
    const deltaClass = usesDistanceAxis() ? timeDeltaClass(gap) : undefined;
    row.output.classList.toggle('corner-loss',deltaClass === 'corner-loss');
    row.output.classList.toggle('corner-gain',deltaClass === 'corner-gain');
    row.output.textContent=graphDeltaLabel(gap);
  } else {
    const loadedValue = readings(primary, name, false, row.mainLayout.widths, row.hiddenWheels);
    row.output.replaceChildren(chartTraceReading(loadedPrefix, loadedValue, row.mainLayout.length, false,
      row.speed?.loadedPeak, row.speed?.loadedUnit));
    if (row.referenceLayout) {
      const referenceValue = readings(secondary, name, false, row.referenceLayout.widths, row.hiddenWheels);
      row.output.append(' | ', chartTraceReading(referencePrefix, referenceValue, row.referenceLayout.length, true,
        row.speed?.referencePeak, row.speed?.referenceUnit));
    }
  }
}
function route(data) {
  if (data.route) return data.route;
  const lat = data.channels['GPS Latitude'], lon = data.channels['GPS Longitude'];
  if (!lat || !lon) return [];
  const points = [];
  for (let i=0;i<lat.rows.length;i++) {
    const t=lat.times[i], north=lat.rows[i][0], east=sample(lon,t)?.[0];
    if(t>=data.lap.start && t<=data.lap.end && Number.isFinite(north) && Number.isFinite(east))points.push([east,north,t]);
  }
  data.route=points;
  return points;
}
function routeSection(data, start, end) {
  const points = route(data);
  const section = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i], previous = points[i - 1];
    if (previous && point[2] > previous[2]) {
      for (const boundary of [start, end]) {
        if (previous[2] < boundary && boundary < point[2]) {
          const fraction = (boundary - previous[2]) / (point[2] - previous[2]);
          section.push([previous[0] + (point[0] - previous[0]) * fraction,
            previous[1] + (point[1] - previous[1]) * fraction, boundary]);
        }
      }
    }
    if (point[2] > end) break;
    if (point[2] >= start) section.push(point);
  }
  return section;
}
function trackRoutes(selectedSection) {
  return [primary, visibleReferenceLap()].map(data => data
    ? (selectedSection ? routeSection(data, graphTime(data,range[0]), graphTime(data,range[1])) : route(data)) : []);
}
const racingMap = $('racing-map');
const trackPanel = $('track-location');
const trackCameraMode = $('track-camera-mode');
let previousTrackCamera;
let trackCameraOverride;
let evoTrackManualRange;
new ResizeObserver(scheduleRender).observe(racingMap);
const trackCamera = {zoom:1, x:0, y:0};
const trackColours = {brake:'#ff4545', throttle:'#32e260'};
let trackProjection;
let trackDrag;
function restoreTrackCamera() {
  if (!previousTrackCamera) return;
  trackCameraMode.value = previousTrackCamera.mode;
  updateTrackZoomButtons();
  Object.assign(trackCamera, previousTrackCamera.camera);
  trackCameraOverride = previousTrackCamera.override;
  previousTrackCamera = undefined;
}
function fitTrack() {
  Object.assign(trackCamera, {zoom:1, x:0, y:0});
  scheduleRender();
}
function zoomTrack(factor, x = racingMap.clientWidth / 2, y = racingMap.clientHeight / 2) {
  if (selected?.evoId) evoTrackManualRange = range;
  if (trackCameraMode.value !== 'follow') trackCameraOverride = cursor;
  const zoom = Math.max(1, Math.min(80, trackCamera.zoom * factor));
  const ratio = zoom / trackCamera.zoom;
  const dx = x - racingMap.clientWidth / 2, dy = y - racingMap.clientHeight / 2;
  trackCamera.x = dx + (trackCamera.x - dx) * ratio;
  trackCamera.y = dy + (trackCamera.y - dy) * ratio;
  trackCamera.zoom = zoom;
  if (zoom === 1) fitTrack();
  scheduleRender();
}
function inspectTrackLocation(x, y) {
  if (!trackProjection) return;
  const [a, b] = trackRoutes(trackCameraMode.value === 'section');
  const data = a.length > 1 ? primary : visibleReferenceLap();
  if (!data) return;
  const points = data === primary ? a : b;
  let best = 30 ** 2, time;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = trackProjection(points[i - 1]);
    const [bx, by] = trackProjection(points[i]);
    const dx = bx - ax, dy = by - ay;
    const length = dx * dx + dy * dy;
    if (!length) continue;
    const fraction = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length));
    const error = (x - ax - fraction * dx) ** 2 + (y - ay - fraction * dy) ** 2;
    if (error >= best) continue;
    best = error;
    time = points[i - 1][2] + fraction * (points[i][2] - points[i - 1][2]);
  }
  if (time === undefined) return;
  seek(graphPosition(data, time), false);
  return true;
}
const telemetrySidebarViews = {
  track:{button:$('show-track-view'), panel:trackPanel, title:'Track View'},
  channels:{button:$('show-telemetry-channels'), panel:$('telemetry-channels-panel'), title:'Telemetry Channels'},
  bookmarks:{button:$('show-telemetry-bookmarks'), panel:$('telemetry-bookmarks'), title:'Notes'},
  segments:{button:$('show-telemetry-segments'), panel:$('telemetry-segments'), title:'Segments'}
};
function showTelemetrySidebar(panel) {
  const views = Object.entries(telemetrySidebarViews);
  const docked = views.filter(([key]) => !popoutWindows.has(key));
  const activePanel = docked.find(([key]) => key === panel)?.[0] ??
    docked.find(([,item]) => item.button.getAttribute('aria-pressed') === 'true')?.[0] ?? docked[0]?.[0];
  for (const [key, item] of views) {
    const detached = popoutWindows.has(key);
    const active = key === activePanel;
    item.button.hidden = detached;
    item.button.setAttribute('aria-pressed',String(active));
    item.panel.hidden = !active && !detached;
  }
  const summaryDetached = popoutWindows.has('summary');
  const sidebar = $('telemetry-sidebar');
  sidebar.querySelector('.telemetry-head').hidden = !docked.length;
  sidebar.hidden = !docked.length && summaryDetached;
  $('viewer-divider').hidden = sidebar.hidden;
  $('telemetry-divider').hidden = !docked.length || summaryDetached;
  if (!telemetrySidebarViews.bookmarks.panel.hidden) renderTelemetryBookmarks();
  if (!telemetrySidebarViews.segments.panel.hidden) renderSavedSegments();
  scheduleRender();
}
for (const [key, {button,panel,title}] of Object.entries(telemetrySidebarViews)) {
  button.onclick = () => showTelemetrySidebar(key);
  $('pop-out-' + key).onclick = () => togglePanelPopout(key,panel,title);
}

function segmentTrack(session) {
  if (!session) return null;
  const track = (session.trackName || session.track || '').trim();
  const layout = (session.trackLayout || session.track || '').trim();
  return track && layout ? {game:session.evoId ? 'evo' : 'lmu',track,layout} : null;
}
function segmentMatchesTrack(segment, session) {
  const track = segmentTrack(session);
  return track && segment.game === track.game &&
    trackCountryKey(segment.track) === trackCountryKey(track.track) &&
    trackCountryKey(segment.layout) === trackCountryKey(track.layout);
}
function savedSegments() {
  return (settings.telemetrySegments ?? []).filter(segment => segmentMatchesTrack(segment,selected))
    .sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}));
}
function visibleSegments() {
  return [...savedSegments(),...(settings.showTrackCorners ? trackCornerSegments() : [])];
}
function distanceNearGpsPoint(data, points, [x,y]) {
  // Snap the map point to a recorded GPS segment, interpolating the lap time at the projection.
  let nearestSquared = 45 ** 2;
  let time;
  for (let index = 1; index < points.length; index++) {
    const [ax,ay,start] = points[index - 1];
    const [bx,by,end] = points[index];
    const dx = bx - ax, dy = by - ay;
    const sizeSquared = dx * dx + dy * dy;
    if (!sizeSquared) continue;
    const fraction = Math.max(0,Math.min(1,((x - ax) * dx + (y - ay) * dy) / sizeSquared));
    const error = (x - ax - fraction * dx) ** 2 + (y - ay - fraction * dy) ** 2;
    if (error < nearestSquared) {
      nearestSquared = error;
      time = start + fraction * (end - start);
    }
  }
  return time === undefined ? undefined : data.distanceAt(time);
}
function namedGpsCorners(data, points, correction) {
  if (!points.length || !data.cornerCatalogue?.places?.length) return [];
  const [lon,lat] = points[0];
  const places = data.cornerCatalogue.places.filter(({bounds:[west,south,east,north]}) =>
    lon >= west - .06 && lon <= east + .06 && lat >= south - .05 && lat <= north + .05);
  if (!places.length) return [];
  const project = ([x,y,time]) => [(x - lon) * correction * 111195,(y - lat) * 111195,time];
  const path = points.map(project);
  const matched = places.flatMap(({corners}) => corners.flatMap(({name,points:anchors,length}) => {
    const [first,middle,last] = anchors.map(point => distanceNearGpsPoint(data,path,project(point)));
    const from = Math.min(first,last), to = Math.max(first,last);
    // Reject shortcuts, different layouts and ranges spanning the timing line.
    if (!(middle >= from - 5 && middle <= to + 5 && to - from >= .45 * length && to - from <= 1.8 * length + 20)) return [];
    return [{name,from,to}];
  })).sort((a,b) => a.from - b.from);
  const merged = [];
  for (const corner of matched) {
    const previous = merged.findLast(entry => entry.name === corner.name);
    if (previous && corner.from <= previous.to + 25) previous.to = Math.max(previous.to,corner.to);
    else merged.push(corner);
  }
  return merged;
}
// LMU can encode GPS relative to a simulated origin. Match the complete lap's
// shape to a mapped circuit with a free start position, rotation and direction.
function namedCircuitCorners(data, points, correction, track) {
  const [start,end] = data.extent;
  const length = end - start;
  if (points.length < 30) return [];
  const name = trackCountryKey(track);
  const venues = [
    [/bahrain|sakhir/,'bahrain'], [/barcelona|catalunya/,'barcelona'], [/fuji/,'fuji'],
    [/long beach/,'long-beach'], [/lusail|losail|qatar/,'lusail'],
    [/indianapolis|indy road course|ims road course/,'indianapolis']
  ];
  const venue = venues.find(([pattern]) => pattern.test(name))?.[1];
  const known = data.cornerCatalogue?.circuits ?? [];
  const circuits = known.filter(circuit => (venue ? circuit.venue === venue : !circuit.venue) &&
    Math.abs(circuit.length - length) <= length * .12);
  if (!circuits.length) return [];
  const [lon,lat] = points[0];
  const recording = points.map(([x,y,time]) => [(x - lon) * 111195 * correction,(y - lat) * 111195,time]);
  const samples = circuits[0].points.length;
  let edge = 1;
  const sampled = Array.from({length:samples}, (_,index) => {
    const time = data.timeAt(start + length * index / samples);
    while (edge < recording.length - 1 && recording[edge][2] < time) edge++;
    const [ax,ay,t0] = recording[edge - 1], [bx,by,t1] = recording[edge];
    const part = t1 > t0 ? Math.max(0,Math.min(1,(time - t0) / (t1 - t0))) : 0;
    return [ax + (bx - ax) * part,ay + (by - ay) * part];
  });
  function centred(path) {
    const x = path.reduce((sum,point) => sum + point[0],0) / samples;
    const y = path.reduce((sum,point) => sum + point[1],0) / samples;
    return path.map(point => [point[0] - x,point[1] - y]);
  }
  const observed = centred(sampled);
  const power = path => path.reduce((sum,[x,y]) => sum + x * x + y * y,0);
  const observedPower = power(observed);
  const loop = index => ((index % samples) + samples) % samples;
  let best;
  for (const circuit of circuits) {
    const shape = centred(circuit.points);
    function score(phase,direction) {
      let dot = 0, cross = 0, norm = 0;
      const offset = Math.floor(phase), fraction = phase - offset;
      for (let index = 0; index < samples; index++) {
        const [ax,ay] = observed[index];
        const [x0,y0] = shape[loop(offset + index * direction)];
        const [x1,y1] = shape[loop(offset + index * direction + 1)];
        const bx = x0 + (x1 - x0) * fraction, by = y0 + (y1 - y0) * fraction;
        dot += ax * bx + ay * by;
        cross += ax * by - ay * bx;
        norm += bx * bx + by * by;
      }
      const scale = Math.hypot(dot,cross) / norm;
      return scale >= .85 && scale <= 1.15 ? Math.max(0,(observedPower - scale * scale * norm) / samples) : Infinity;
    }
    for (const direction of [1,-1]) {
      let phase = 0, error = Infinity;
      for (let shift = 0; shift < samples; shift++) {
        const candidate = score(shift,direction);
        if (candidate < error) {
          phase = shift;
          error = candidate;
        }
      }
      const coarse = phase;
      for (let step = -7; step <= 7; step++) {
        const shift = coarse + step / 8;
        const candidate = score(shift,direction);
        if (candidate < error) {
          phase = shift;
          error = candidate;
        }
      }
      if (error <= 32 ** 2 && (!best || error < best.error)) best = {circuit,phase,direction,error};
    }
  }
  if (!best) return [];
  const lapFraction = part => loop((part * samples - best.phase) * best.direction) / samples;
  return best.circuit.corners.flatMap(({name,from,to}) => {
    const first = lapFraction(best.direction === 1 ? from : to);
    const last = first + to - from;
    if (last <= 1.000001) return [{name,from:first,to:Math.min(last,1)}];
    return [{name,from:0,to:last - 1},{name,from:first,to:1}];
  });
}
function trackCornerSegments() {
  const track = segmentTrack(selected);
  if (!ready || !track || !primary?.useDistance || lap?.kind !== 'complete') return [];
  if (primary.trackCornerSegments) return primary.trackCornerSegments;
  const [start,end] = primary.extent;
  if (!(end > start)) return [];
  const lapFraction = distance => Math.max(0,Math.min(1,(distance - start) / (end - start)));
  const map = primary.trackMap;
  let named, bends;
  if (map?.corners?.length || map?.namedCorners?.length) {
    named = map.namedCorners ?? [];
    bends = (map.corners ?? []).map(([from,to]) => ({from:from / map.length,to:to / map.length}));
  } else {
    const points = route(primary);
    const correction = points.length ? Math.cos(points[0][1] * Math.PI / 180) : 1;
    const fractions = (from,to) => ({from:lapFraction(from),to:lapFraction(to)});
    named = namedCircuitCorners(primary,points,correction,track.track);
    if (!named.length) {
      named = namedGpsCorners(primary,points,correction).map(({name,from,to}) => ({name,...fractions(from,to)}));
    }
    bends = routeCorners(primary,correction).map(({start,end}) => fractions(primary.distanceAt(start),primary.distanceAt(end)));
  }
  const corners = named.map(range => ({...range,source:'map'}));
  for (const [index,{from,to}] of bends.entries()) {
    const centre = (from + to) / 2;
    if (named.some(corner => corner.from <= centre && centre <= corner.to)) continue;
    corners.push({name:'Estimated Bend ' + (index + 1),from,to,source:'estimated'});
  }
  const sections = corners.filter(({from,to}) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .sort((a,b) => a.from - b.from);
  const first = sections[0], last = sections.at(-1);
  const crossesTimingLine = first !== last && first?.from === 0 && last?.to === 1 && first.name === last.name;
  primary.trackCornerSegments = sections.map((section,index) => {
    const suffix = crossesTimingLine && section === first ? ' (After Timing Line)' :
      crossesTimingLine && section === last ? ' (Before Timing Line)' : '';
    return {...track,...section,name:section.name + suffix,id:'track-corner:' + index};
  });
  return primary.trackCornerSegments;
}
function segmentDistanceRange(segment,data) {
  const [start,end] = data.extent;
  return [segment.from,segment.to].map(part => start + part * (end - start));
}
function segmentTimeRange(segment,data) {
  return segmentDistanceRange(segment,data).map(data.timeAt);
}
function measureSegmentTime(segment,data) {
  if (!data?.useDistance || data.lap.kind !== 'complete') return;
  const [start,end] = segmentTimeRange(segment,data);
  const time = end - start;
  return Number.isFinite(time) && time > 0 ? time : undefined;
}
function viewSavedSegment(segment) {
  if (!segment || !ready || !primary?.useDistance) return;
  const next = segmentTimeRange(segment,primary).map(time => graphPosition(primary,time));
  zoomToTelemetryRange(next);
}
const segmentDialog = $('telemetry-segment-dialog');
$('cancel-telemetry-segment').onclick = () => segmentDialog.close('cancel');
const segmentPicker = $('segment-timing-picker');
const exportSegmentsButton = $('export-telemetry-segments');
const segmentStatus = $('telemetry-segment-status');
const showTrackCorners = $('show-track-corners');
let exportingSegments = false;
let segmentDraft, segmentTimingContext, segmentTimingRequest = 0;
function renderSavedSegments() {
  const all = visibleSegments();
  const hasCorners = all.some(segment => segment.source);
  const active = segmentPicker.value;
  showTrackCorners.checked = settings.showTrackCorners === true;
  $('track-corner-credit').hidden = !all.some(segment => segment.source === 'map');
  $('save-telemetry-segment').disabled = !ready || !primary?.useDistance || lap?.kind !== 'complete' || !segmentTrack(selected);
  exportSegmentsButton.disabled = exportingSegments || !all.length;
  setStatus(segmentStatus, hasCorners ? 'Select a segment to zoom. Track-section ranges are approximate.'
    : showTrackCorners.checked ? 'Track sections require a complete lap with usable track geometry and distance.'
    : all.length ? 'Select a saved segment to zoom to it.'
    : 'Select a range on a complete lap to save a segment for this layout.', {temporary:false});
  $('telemetry-segment-list').replaceChildren(...all.map(segment => {
    const row = node('li');
    const open = node('button',segment.name,'button-secondary telemetry-segment-open');
    open.type = 'button';
    open.title = segment.name;
    open.disabled = !ready || !primary?.useDistance;
    open.onclick = () => viewSavedSegment(segment);
    row.append(open);
    if (segment.source) return row;
    const remove = node('button',undefined,'button-secondary telemetry-segment-remove');
    remove.type = 'button';
    remove.dataset.tooltip = 'Remove segment';
    remove.setAttribute('aria-label','Remove segment ' + segment.name);
    addButtonIcon(remove,'trash');
    remove.onclick = async () => {
      if (!await confirmInApp(remove.ownerDocument,{title:'Remove Segment?',detail:segment.name,action:'Remove Segment'})) return;
      save({telemetrySegments:(settings.telemetrySegments ?? []).filter(item => item.id !== segment.id)});
      renderSavedSegments();
      chartRows.find(row => row.key === 'delta')?.segmentAnalysis?.refresh();
    };
    row.append(remove);
    return row;
  }));
  segmentPicker.replaceChildren(...all.map(segment => new Option(segment.name,segment.id)));
  if (all.some(segment => segment.id === active)) segmentPicker.value = active;
  const segment = all.find(item => item.id === segmentPicker.value);
  const context = JSON.stringify([selected?.path,segment?.id,segment?.from,segment?.to]);
  if (context !== segmentTimingContext) {
    segmentTimingContext = context;
    resetSegmentTiming();
  }
  $('show-segment-range').disabled = !segmentPicker.value || !ready || !primary?.useDistance;
}
showTrackCorners.onchange = () => {
  save({showTrackCorners:showTrackCorners.checked});
  renderSavedSegments();
  chartRows.find(row => row.key === 'delta')?.segmentAnalysis?.refresh();
};
exportSegmentsButton.onclick = async () => {
  const segments = visibleSegments();
  if (exportingSegments || !segments.length) return;
  exportingSegments = exportSegmentsButton.disabled = true;
  try {
    const filename = await lmu.exportTelemetrySegments(segments.map(segment => segment.source ? segment : segment.id));
    if (filename) {
      const count = segments.length === 1 ? '1 segment' : segments.length + ' segments';
      setStatus(segmentStatus,'Exported ' + count + ' to ' + filename + '.',{temporary:false});
    }
  } catch (error) {
    setStatus(segmentStatus,error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''),
      {error:true,temporary:false});
  } finally {
    exportingSegments = false;
    exportSegmentsButton.disabled = !visibleSegments().length;
  }
};
function resetSegmentTiming() {
  segmentTimingRequest++;
  $('measure-segment').disabled = !segmentPicker.value;
  $('segment-timing-results').replaceChildren();
  $('segment-timing-status').textContent = segmentPicker.value
    ? 'Compare eligible laps from this session and up to five recent sessions on this layout.'
    : 'Save a segment or show track corners in the Segments sidebar to compare lap times.';
}
$('save-telemetry-segment').onclick = ({currentTarget}) => {
  if (!ready || !primary?.useDistance || lap?.kind !== 'complete' || segmentDialog.open) return;
  const track = segmentTrack(selected);
  if (!track || isWholeLapRange(range)) {
    setStatus(segmentStatus,'Drag across a graph to select the range first.',{temporary:false});
    return;
  }
  const [start,end] = primary.extent;
  const [from,to] = range.map(pos => Math.max(0,Math.min(1,
    (primary.distanceAt(graphTime(primary,pos)) - start) / (end - start))));
  if (!(to > from)) return;
  segmentDraft = {...track,from,to};
  $('telemetry-segment-name').value = '';
  segmentDialog.returnValue = '';
  $('telemetry-segment-range').textContent = trackLayoutTitle(track.track,track.layout);
  const owner = currentTarget.ownerDocument;
  if (segmentDialog.ownerDocument !== owner) owner.body.append(segmentDialog);
  segmentDialog.showModal();
};
segmentDialog.addEventListener('close',() => {
  const name = $('telemetry-segment-name').value.trim();
  const draft = segmentDraft;
  segmentDraft = undefined;
  if (segmentDialog.ownerDocument !== document) document.body.append(segmentDialog);
  if (segmentDialog.returnValue !== 'save' || !draft || !name) return;
  const entry = {...draft,name,id:crypto.randomUUID()};
  save({telemetrySegments:[...(settings.telemetrySegments ?? []),entry]});
  renderSavedSegments();
  segmentPicker.value = entry.id;
  renderSavedSegments();
  chartRows.find(row => row.key === 'delta')?.segmentAnalysis?.refresh();
});
segmentDialog.querySelector('form').addEventListener('submit',event => {
  if (event.submitter?.value === 'save' && !$('telemetry-segment-name').value.trim()) event.preventDefault();
});
segmentPicker.onchange = renderSavedSegments;
$('show-segment-range').onclick = () => viewSavedSegment(visibleSegments().find(segment => segment.id === segmentPicker.value));

$('measure-segment').onclick = async () => {
  const segment = visibleSegments().find(item => item.id === segmentPicker.value);
  const current = selected;
  if (!segment || !current) return;
  const request = ++segmentTimingRequest;
  const status = $('segment-timing-status');
  const output = $('segment-timing-results');
  $('measure-segment').disabled = true;
  output.replaceChildren();
  status.textContent = 'Measuring segment times…';
  const pool = current.evoId
    ? evoEntries.filter(entry => entry.kind === 'recording').map(evoViewerSession)
    : sessions;
  const recent = pool.filter(session => session.path !== current.path && segmentMatchesTrack(segment,session) &&
    session.laps.some(eligibleRecordLap)).sort((a,b) => (b.recorded ?? '').localeCompare(a.recorded ?? '')).slice(0,5);
  const jobs = [current,...recent].flatMap(session => session.laps.filter(eligibleRecordLap)
    .map(item => ({session,item})));
  const results = [];
  let skipped = 0;
  for (const {session,item} of jobs) {
    if (request !== segmentTimingRequest || selected?.path !== current.path) return;
    try {
      const data = session.path === current.path && primary?.lap === item
        ? primary : prepare(item,await readLapTelemetry(session,item));
      const time = measureSegmentTime(segment,data);
      if (time !== undefined) results.push({session,item,time});
      else skipped++;
    } catch { skipped++; }
  }
  if (request !== segmentTimingRequest || selected?.path !== current.path) return;
  $('measure-segment').disabled = false;
  status.textContent = results.length + ' of ' + jobs.length + ' eligible laps measured' +
    (skipped ? ' · ' + skipped + ' lacked readable distance data' : '') +
    (results.some(row => row.item.validity === 'unconfirmed') ? ' · Includes unconfirmed laps' : '') + '.';
  if (!results.length) return;
  const best = Math.min(...results.map(row => row.time));
  const table = node('table');
  table.setAttribute('aria-label','Saved segment times');
  const heading = table.createTHead().insertRow();
  for (const label of ['Session','Lap','Time','vs best']) {
    const cell = node('th',label);
    cell.scope = 'col';
    heading.append(cell);
  }
  const body = table.createTBody();
  for (const {session,item,time} of results) {
    const row = body.insertRow();
    const gap = time - best;
    row.append(node('td',session.path === current.path ? 'Current session' : dateLabel(session.recorded)),
      node('td',String(item.number ?? item.id)),node('td',time.toFixed(3) + ' s'),
      node('td',gap < .0005 ? 'Best' : '+' + gap.toFixed(3) + ' s'));
  }
  output.append(table);
};

function telemetryNotesFor(session) {
  if (!session) return [];
  const event = resultForSession(session);
  return (settings.telemetryBookmarks ?? []).filter(entry => entry.scope === 'session' && entry.resultStage !== undefined
    ? entry.path === event?.path && entry.resultStage === event?.session
    : entry.path === session.path);
}

function bookmarkPosition(bookmark, savedLap) {
  if (bookmark.scope === 'session') return 'Whole Session';
  const label = savedLap?.number == null ? 'Recording' : 'Lap ' + savedLap.number;
  if (bookmark.scope === 'zone') return label + ' · ' + lapTime(bookmark.from) + ' – ' + lapTime(bookmark.to);
  return bookmark.scope === 'lap' ? label + ' · Whole Lap' : label + ' · ' + lapTime(bookmark.elapsed);
}

function telemetryNoteActions(bookmark, savedLap, fromSessions = false) {
  const position = bookmarkPosition(bookmark,savedLap);
  const button = node('button',undefined,'button-secondary telemetry-note-edit');
  button.type = 'button';
  button.dataset.tooltip = 'Edit note';
  button.setAttribute('aria-label','Edit note · ' + position);
  addButtonIcon(button,'edit');
  button.onclick = () => {
    if (bookmarkDialog.open) return;
    bookmarkDraft = {editing:bookmark,editButton:button,currentLap:savedLap,fromSessions};
    openTelemetryNoteEditor(bookmark.note,button.ownerDocument);
  };

  const remove = node('button',undefined,'button-secondary telemetry-note-delete');
  remove.type = 'button';
  remove.dataset.tooltip = 'Delete note';
  remove.setAttribute('aria-label','Delete note · ' + position);
  addButtonIcon(remove,'trash');
  remove.onclick = async () => {
    if (deleteTelemetryNoteDialog.open) return;
    const owner = remove.ownerDocument;
    const list = remove.closest('ul');
    const index = [...list.querySelectorAll('.telemetry-note-delete')].indexOf(remove);
    if (deleteTelemetryNoteDialog.ownerDocument !== owner) owner.body.append(deleteTelemetryNoteDialog);
    deleteTelemetryNoteDialog.returnValue = '';
    await new Promise(resolve => {
      deleteTelemetryNoteDialog.addEventListener('close',resolve,{once:true});
      deleteTelemetryNoteDialog.showModal();
    });
    if (deleteTelemetryNoteDialog.returnValue !== 'delete') return;
    const bookmarks = settings.telemetryBookmarks ?? [];
    if (!bookmarks.includes(bookmark)) return;
    save({telemetryBookmarks:bookmarks.filter(entry => entry !== bookmark)});
    if (fromSessions) renderSessionData();
    else renderTelemetryBookmarks();
    const remaining = list.querySelectorAll('.telemetry-note-delete');
    (remaining[Math.min(index,remaining.length - 1)] ??
      $(fromSessions ? 'session-data-add-note' : 'add-telemetry-bookmark')).focus();
  };

  const actions = node('div',undefined,'telemetry-note-actions');
  actions.append(button,remove);
  return actions;
}

function renderTelemetryBookmarks() {
  const personal = telemetryNotesFor(selected);
  const shared = (selected?.notes ?? []).map(note => ({...note,path:selected.path,lapId:selected.laps[0]?.id,shared:true}));
  $('telemetry-bookmarks-empty').hidden = personal.length + shared.length > 0;
  $('telemetry-bookmark-list').replaceChildren(...[...personal,...shared].map(bookmark => {
    const item = node('li');
    const savedLap = selected.laps.find(entry => entry.id === bookmark.lapId);
    const caption = (bookmark.shared ? 'Shared · ' : '') + bookmarkPosition(bookmark,savedLap);
    const body = node('span',bookmark.note);
    if (bookmark.scope === 'session' || (bookmark.scope === 'lap' && bookmark.shared)) {
      const card = node('div',undefined,'telemetry-note-card');
      card.append(node('strong',caption),body);
      item.append(card);
    } else {
      const button = node('button',undefined,'button-secondary telemetry-note-open');
      button.type = 'button';
      button.disabled = !savedLap;
      button.append(node('strong',caption),body);
      button.onclick = () => void openTelemetryBookmark(bookmark);
      item.append(button);
    }
    if (!bookmark.shared) {
      item.classList.add('telemetry-note-editable');
      item.append(telemetryNoteActions(bookmark,savedLap));
    }
    return item;
  }));
}

async function openTelemetryBookmark(bookmark) {
  if (selected?.path !== bookmark.path) return;
  const savedLap = selected.laps.find(item => item.id === bookmark.lapId);
  if (!savedLap || !await openSession(selected,savedLap,undefined,bookmark.reference)) return;
  if (bookmark.scope === 'lap') return;
  if (bookmark.scope === 'zone') {
    const start = Math.min(lap.end,lap.start + bookmark.from);
    const end = Math.min(lap.end,lap.start + bookmark.to);
    const left = graphPosition(primary,start), right = graphPosition(primary,end);
    if (right > left) setTelemetryZoom([left,right]);
    setTime(start);
    return;
  }
  if (bookmark.axis) setGraphAxis(bookmark.axis);
  const time = Math.min(lap.end,lap.start + bookmark.elapsed);
  const position = graphPosition(primary,time);
  const [from,to] = graphExtent(primary);
  const [left,right] = bookmark.range
    ? [Math.max(from,bookmark.range[0]),Math.min(to,bookmark.range[1])] : [from,to];
  if (bookmark.axis === (usesDistanceAxis() ? 'distance' : 'time') && right - left > .01 &&
      position >= left && position <= right) setTelemetryZoom([left,right]);
  else resetZoom();
  const chart = chartRows.find(row => row.key === bookmark.graph);
  if (chart) chart.canvas.closest('.chart')?.scrollIntoView({block:'nearest'});
  setTime(time);
  pinned = true;
  pinnedGraph = chart?.key;
  updatePin();
  if (bookmark.reference && !secondary) message('The saved reference lap is unavailable.');
}

const bookmarkDialog = $('telemetry-bookmark-dialog');
const deleteTelemetryNoteDialog = $('delete-telemetry-note-dialog');
const bookmarkNote = $('telemetry-bookmark-note');
const noteScope = $('telemetry-note-scope');
let bookmarkDraft;

function showTelemetryNoteDialog(session, currentLap, point, zone, owner = document) {
  if (bookmarkDialog.open) return;
  const fromSessions = !currentLap;
  const path = session.path;
  const sessionNote = session.resultsOnly ? {scope:'session',path,resultStage:session.session} : {scope:'session',path};
  bookmarkDraft = {
    session:session.imported ? undefined : sessionNote,
    lap:currentLap && {scope:'lap',path,lapId:currentLap.id},
    point:point && {scope:'point',path,lapId:currentLap.id,...point},
    zone:zone && {scope:'zone',path,lapId:currentLap.id,...zone},
    currentLap,fromSessions
  };
  for (const option of noteScope.options) option.disabled = !bookmarkDraft[option.value];
  noteScope.value = point ? 'point' : zone ? 'zone' : currentLap ? 'lap' : 'session';
  openTelemetryNoteEditor('',owner);
}

function openTelemetryNoteEditor(text,owner) {
  const {editing,fromSessions} = bookmarkDraft;
  $('telemetry-note-scope-label').hidden = Boolean(editing || fromSessions);
  $('telemetry-bookmark-title').textContent = editing ? 'Edit Telemetry Note' : 'Add Telemetry Note';
  updateTelemetryNotePosition();
  bookmarkNote.value = text;
  bookmarkNote.setCustomValidity('');
  if (bookmarkDialog.ownerDocument !== owner) owner.body.append(bookmarkDialog);
  bookmarkDialog.showModal();
}

function updateTelemetryNotePosition() {
  const note = bookmarkDraft?.editing ?? bookmarkDraft?.[noteScope.value];
  if (note) $('telemetry-bookmark-position').textContent = bookmarkPosition(note,bookmarkDraft.currentLap);
}
noteScope.onchange = updateTelemetryNotePosition;
$('session-data-add-note').onclick = () => {
  if (sessionDataSession) showTelemetryNoteDialog(sessionDataSession);
};
$('add-telemetry-bookmark').onclick = ({currentTarget}) => {
  if (!ready || !selected || !lap || bookmarkDialog.open) return;
  const point = pinned ? {
    elapsed:Math.max(0,playTime - lap.start),
    axis:usesDistanceAxis() ? 'distance' : 'time',range:[...range],graph:pinnedGraph,
    reference:reference ? {path:reference.session.path,lapId:reference.lap.id} : null
  } : undefined;
  let zone;
  if (!isWholeLapRange(range)) {
    const elapsed = position => graphTime(primary,position) - lap.start;
    const from = Math.max(0,elapsed(range[0]));
    const to = Math.min(lap.end - lap.start,elapsed(range[1]));
    if (to > from) zone = {from,to};
  }
  showTelemetryNoteDialog(selected,lap,point,zone,currentTarget.ownerDocument);
};
bookmarkNote.oninput = () => bookmarkNote.setCustomValidity('');
const bookmarkForm = $('telemetry-bookmark-form');
const saveBookmark = $('save-telemetry-bookmark');
$('cancel-telemetry-bookmark').onclick = () => bookmarkDialog.close('cancel');
bookmarkNote.addEventListener('keydown',event => {
  if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
      event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  bookmarkForm.requestSubmit(saveBookmark);
});
bookmarkForm.onsubmit = event => {
  const editing = bookmarkDraft?.editing;
  const entry = editing ?? bookmarkDraft?.[noteScope.value];
  if (event.submitter?.value !== 'save' || !entry) return;
  const note = bookmarkNote.value.trim();
  if (!note) {
    event.preventDefault();
    bookmarkNote.setCustomValidity('Enter a note.');
    bookmarkNote.reportValidity();
    return;
  }
  const bookmarks = settings.telemetryBookmarks ?? [];
  if (editing && !bookmarks.includes(editing)) {
    event.preventDefault();
    bookmarkNote.setCustomValidity('This note has changed. Close the editor and reopen it.');
    bookmarkNote.reportValidity();
    return;
  }
  const updated = {...entry,note};
  save({telemetryBookmarks:editing
    ? bookmarks.map(bookmark => bookmark === editing ? updated : bookmark)
    : [updated,...bookmarks]});
  if (editing) {
    const list = bookmarkDraft.editButton.closest('ul');
    const index = [...(list?.querySelectorAll('.telemetry-note-edit') ?? [])].indexOf(bookmarkDraft.editButton);
    bookmarkDialog.addEventListener('close',() => list?.querySelectorAll('.telemetry-note-edit')[index]?.focus(),{once:true});
  }
  if (bookmarkDraft.fromSessions) renderSessionData();
  else if (bookmarkDialog.ownerDocument !== document) renderTelemetryBookmarks();
  else showTelemetrySidebar('bookmarks');
};
bookmarkDialog.addEventListener('close',() => { bookmarkDraft = undefined; });
function resetTrackView() {
  if (selected?.evoId) {
    evoTrackManualRange = range;
    fitTrack();
    return;
  }
  if (trackCameraMode.value === 'section') {
    trackCameraOverride = undefined;
    scheduleRender();
    return;
  }
  trackCameraOverride = cursor;
  fitTrack();
}
$('track-fit').onclick = resetTrackView;
racingMap.addEventListener('contextmenu', event => {
  event.preventDefault();
  resetTrackView();
});
function updateTrackZoomButtons() {
  const section = trackCameraMode.value === 'section';
  $('track-zoom-in').disabled = $('track-zoom-out').disabled = section;
}
trackCameraMode.onchange = () => {
  updateTrackZoomButtons();
  trackCameraOverride = undefined;
  scheduleRender();
};
$('track-zoom-in').onclick = () => zoomTrack(1.5);
$('track-zoom-out').onclick = () => zoomTrack(1 / 1.5);
$('track-pedals').onchange = scheduleRender;
$('show-track-reference').onchange = changeReferenceTrace;
racingMap.addEventListener('wheel', event => {
  event.preventDefault();
  zoomTrack(Math.exp(Math.max(-1, Math.min(1, -event.deltaY * .002))), event.offsetX, event.offsetY);
}, {passive:false});
racingMap.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  trackDrag = {id:event.pointerId, x:event.clientX, y:event.clientY, panX:trackCamera.x, panY:trackCamera.y, moved:false};
  racingMap.setPointerCapture(event.pointerId);
});
racingMap.addEventListener('pointermove', event => {
  if (trackDrag?.id === event.pointerId) {
    const dx = event.clientX - trackDrag.x, dy = event.clientY - trackDrag.y;
    if (!trackDrag.moved && Math.hypot(dx, dy) < 4) return;
    trackDrag.moved = true;
    if (selected?.evoId) evoTrackManualRange = range;
    trackCameraOverride = cursor;
    trackCamera.x = trackDrag.panX + dx;
    trackCamera.y = trackDrag.panY + dy;
    scheduleRender();
  } else if (ready && !pinned && !playing) {
    inspectTrackLocation(event.offsetX, event.offsetY);
  }
});
racingMap.addEventListener('pointerup', event => {
  if (trackDrag?.id !== event.pointerId || trackDrag.moved || !ready) return;
  if (inspectTrackLocation(event.offsetX, event.offsetY)) {
    stop();
    pinned = true;
    pinnedGraph = undefined;
    updatePin();
  }
});
racingMap.addEventListener('lostpointercapture', () => { trackDrag = null; });

function routeCorners(data, correction) {
  if (data.corners) return data.corners;
  const points = route(data);
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    distances.push(distances[i - 1] + Math.hypot((bx - ax) * correction, by - ay) * 111195);
  }

  // Measure heading changes across two 30 m chords to suppress GPS jitter.
  const corners = [];
  let bend;
  const finishBend = () => {
    if (!bend) return;
    const start = lowerBound(distances, Math.max(0, bend.start - 30));
    const end = Math.min(points.length - 1, lowerBound(distances, bend.end + 30));
    corners.push({points:points.slice(start, end + 1), start:points[start][2], end:points[end][2]});
    bend = undefined;
  };
  const length = distances.at(-1);
  for (let metres = 30; metres <= length - 30; metres += 10) {
    const a = points[lowerBound(distances, metres - 30)];
    const b = points[lowerBound(distances, metres)];
    const c = points[lowerBound(distances, metres + 30)];
    const heading = (from, to) => Math.atan2(to[1] - from[1], (to[0] - from[0]) * correction);
    const turn = heading(b, c) - heading(a, b);
    const angle = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (Math.abs(angle) < Math.PI / 15) continue;
    if (bend && (metres - bend.end > 35 || Math.sign(angle) !== bend.direction)) finishBend();
    if (!bend) bend = {start:metres, end:metres, direction:Math.sign(angle)};
    else bend.end = metres;
  }
  finishBend();
  data.corners = corners;
  return corners;
}
function frameCurrentCorner(camera, data, referenceData, position, correction, width, height, baseScale, centreX, centreY) {
  const corners = routeCorners(data, correction);
  if (!corners.length) return;
  const time = graphTime(data, position);
  const corner = corners.findLast(item => item.start <= time) ?? corners[0];
  const points = [...corner.points];
  if (referenceData && data.useDistance && referenceData.useDistance) {
    const from = data.distanceAt(corner.start), to = data.distanceAt(corner.end);
    for (const point of route(referenceData)) {
      const distance = referenceData.distanceAt(point[2]);
      if (distance >= from && distance <= to) points.push(point);
    }
  }
  frameTrackPoints(camera, points, correction, width, height, baseScale, centreX, centreY);
}
function frameTrackPoints(camera, points, correction, width, height, baseScale, centreX, centreY) {
  if (!points.length) return;
  const east = points.map(point => point[0] * correction);
  const north = points.map(point => point[1]);
  const left = Math.min(...east), right = Math.max(...east), top = Math.max(...north), bottom = Math.min(...north);
  const cornerScale = Math.min(Math.max(1,width-28)/(right-left||1), Math.max(1,height-28)/(top-bottom||1));
  camera.zoom = Math.max(1, Math.min(80, cornerScale / baseScale));
  const scale = baseScale * camera.zoom;
  camera.x = (centreX - (left + right) / 2) * scale;
  camera.y = ((top + bottom) / 2 - centreY) * scale;
}
function gpsPointAt(data, position) {
  if (!inGraphExtent(data, position)) return null;
  const time = graphTime(data, position);
  const point = [sample(data.channels['GPS Longitude'], time)?.[0], sample(data.channels['GPS Latitude'], time)?.[0]];
  return point.every(Number.isFinite) ? [...point, time] : null;
}

function racingLineSpread() {
  return [1, 2, 3].includes(settings.racingLineSpread) ? settings.racingLineSpread : 2;
}
function hasLateralOffset(data) {
  const channel = data?.channels['Path Lateral'];
  return channel?.unit === 'm' && channel.times.length > 0;
}
const racingLineSpreadCache = new WeakMap();
function racingLineOffsets(data, correction, comparedLap) {
  const cached = racingLineSpreadCache.get(data);
  if (cached?.correction === correction && cached.comparedLap === comparedLap) return cached;
  const points = route(data);
  const times = points.map(point => point[2]);
  const east = points.map(point => point[0] * correction);
  const north = points.map(point => point[1]);
  const distances = points.map((_, i) => i ? Math.hypot(east[i]-east[i-1],north[i]-north[i-1])*111195 : 0);
  for (let i=1;i<distances.length;i++) distances[i] += distances[i-1];

  // A short, distance-based chord keeps the lateral axis stable through a change of direction.
  const lateral = data.channels['Path Lateral'];
  const offsets = distances.map((distance,i) => {
    const offset = sample(lateral,times[i])?.[0];
    const distanceIntoLap = comparedLap ? data.distanceAt(times[i]) : undefined;
    const pairedOffset = comparedLap && inExtent(comparedLap,distanceIntoLap)
      ? sample(comparedLap.channels['Path Lateral'],comparedLap.timeAt(distanceIntoLap))?.[0]
      : undefined;
    // Exaggerate differences between laps around their shared line when comparing.
    const spreadOffset = comparedLap ? Number.isFinite(pairedOffset) ? (offset-pairedOffset)/2 : 0 : offset;
    const from = distance - 18, to = distance + 18;
    const dx = interpolate(distances,east,to) - interpolate(distances,east,from);
    const dy = interpolate(distances,north,to) - interpolate(distances,north,from);
    const length = Math.hypot(dx,dy);
    if (!Number.isFinite(spreadOffset) || !(length > 1e-7)) return [0,0];
    // Positive LMU lateral offsets are to the right of the track.
    const extra = spreadOffset / (length * 111195);
    return [dy * extra / correction,-dx * extra];
  });
  // Smooth only the extra displacement, leaving the original GPS trace intact.
  const smooth = component => {
    const values = offsets.map(offset => offset[component]);
    const integral = [0];
    for (let i=1;i<distances.length;i++) {
      integral.push(integral[i-1] + (values[i-1]+values[i]) * (distances[i]-distances[i-1])/2);
    }
    const areaAt = distance => {
      const i = lowerBound(distances,distance);
      if (!i) return distance * values[0];
      if (i === distances.length) return integral.at(-1) + (distance-distances.at(-1))*values.at(-1);
      const end = interpolate(distances,values,distance);
      return integral[i-1] + (end+values[i-1])*(distance-distances[i-1])/2;
    };
    return distances.map(distance => (areaAt(distance+16)-areaAt(distance-16))/32);
  };
  const result = {correction,comparedLap,times,east:smooth(0),north:smooth(1)};
  racingLineSpreadCache.set(data,result);
  return result;
}
function racingLineProjection(data, correction, spread, project, comparedLap) {
  if (spread === 1 || !hasLateralOffset(data) || Math.abs(correction) < 1e-6) return project;
  const {times,east,north} = racingLineOffsets(data,correction,comparedLap);
  if (times.length < 2) return project;
  const extra = spread - 1;
  return point => {
    const [longitude,latitude,time] = point;
    if (time < times[0] || time > times.at(-1)) return project(point);
    return project([longitude + extra*interpolate(times,east,time),
      latitude + extra*interpolate(times,north,time),time]);
  };
}
function compactTrackGeometry(points, correction) {
  const [eastOrigin, northOrigin] = points[0];
  const local = ([east, north]) => [(east - eastOrigin) * correction, north - northOrigin];
  const sorted = points.map(local).sort(([ax, ay], [bx, by]) => ax - bx || ay - by);
  function hullSide(ordered) {
    const side = [];
    for (const point of ordered) {
      while (side.length >= 2) {
        const [ax, ay] = side.at(-2), [bx, by] = side.at(-1);
        if ((bx - ax) * (point[1] - ay) > (by - ay) * (point[0] - ax)) break;
        side.pop();
      }
      side.push(point);
    }
    return side.slice(0, -1);
  }
  const hull = [...hullSide(sorted), ...hullSide(sorted.reverse())];
  let best;
  for (let index = 0; index < hull.length; index++) {
    const [ax, ay] = hull[index], [bx, by] = hull[(index + 1) % hull.length];
    const dx = bx - ax, dy = by - ay;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const direction = dx < 0 || (dx === 0 && dy < 0) ? -1 : 1;
    const cos = direction * dx / length, sin = direction * dy / length;
    const rotate = ([x, y]) => [x * cos + y * sin, y * cos - x * sin];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const point of hull) {
      const [x, y] = rotate(point);
      minX = Math.min(x, minX); maxX = Math.max(x, maxX);
      minY = Math.min(y, minY); maxY = Math.max(y, maxY);
    }
    const span = maxY - minY;
    if (!best || span < best.maxY - best.minY) {
      best = {project:point => rotate(local(point)), minX, maxX, minY, maxY};
    }
  }
  return best;
}
let compactMapCache;
function paintTrackActivations(ctx, data, points, xy) {
  if (points.length < 2 || !speedActivations.some(([name]) => viewChannelSetting('speedActivations')?.[name])) return;
  const times = points.map(point => point[2]);
  ctx.save();
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  for (const [name, colour] of speedActivations) {
    ctx.strokeStyle = elementColour(name.toLowerCase(),colour);
    for (const [start, end] of activationIntervals(data, name)) {
      if (end <= times[0] || start >= times.at(-1)) continue;
      ctx.beginPath();
      for (let index = Math.max(1, lowerBound(times, start)); index < times.length && times[index - 1] < end; index++) {
        const before = times[index - 1], after = times[index];
        if (after <= before) continue;
        const [x, y] = xy(points[index - 1]);
        const [nextX, nextY] = xy(points[index]);
        const dx = nextX - x, dy = nextY - y;
        const from = (Math.max(start, before) - before) / (after - before);
        const to = (Math.min(end, after) - before) / (after - before);
        ctx.moveTo(x + dx * from, y + dy * from);
        ctx.lineTo(x + dx * to, y + dy * to);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function windIndicatorPosition(width, height, paths, labelWidth) {
  const centreX = width / 2, centreY = height / 2;
  const halfWidth = Math.max(28, (labelWidth + 30) / 2);
  const halfHeight = 37;
  if (centreX < halfWidth + 4 || centreY < halfHeight + 3) return [centreX, centreY];
  let best = [centreX, centreY], bestScore = -Infinity;
  for (const dy of [0, -.08, .08, -.16, .16, -.24, .24, -.32, .32, -.4, .4]) {
    for (const dx of [0, -.08, .08, -.16, .16, -.24, .24, -.32, .32, -.4, .4]) {
      const x = Math.max(halfWidth + 4, Math.min(width - halfWidth - 4, centreX + dx * width));
      const y = Math.max(halfHeight + 3, Math.min(height - halfHeight - 3, centreY + dy * height));
      let clearance = 1.6;
      let withinLoop = false;
      for (const path of paths) {
        let inside = false;
        const first = path[0], last = path.at(-1);
        const closed = first && Math.hypot(first[0] - last[0], first[1] - last[1]) < 20;
        for (let i = 0; i < path.length; i++) {
          const [px, py] = path[i];
          const [qx, qy] = path[i + 1] ?? (closed ? first : path[i]);
          const ax = (px - x) / halfWidth, ay = (py - y) / halfHeight;
          const vx = (qx - px) / halfWidth, vy = (qy - py) / halfHeight;
          const lengthSquared = vx * vx + vy * vy;
          const t = lengthSquared ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / lengthSquared)) : 0;
          clearance = Math.min(clearance, Math.hypot(ax + t * vx, ay + t * vy));
          if (closed && (py > y) !== (qy > y) && x < px + (qx - px) * (y - py) / (qy - py)) inside = !inside;
        }
        withinLoop ||= inside;
      }
      // The clearance ellipse encloses the indicator's full bounding rectangle.
      const clear = clearance >= Math.SQRT2;
      const score = clearance - Math.hypot(dx, dy) * .5 + (clear ? 2 + (withinLoop ? .35 : 0) : 0);
      if (score > bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
  }
  return best;
}
let windPlacement;
function paintMapWind(ctx, width, height, project, origin, correction, routes = [], xy = project) {
  if (!primary || width < 90 || height < 55 || Math.abs(correction) < 1e-6) return;
  const time = graphTime(primary, cursor);
  const speed = sample(primary.channels['Wind Speed'], time)?.[0];
  const heading = sample(primary.channels['Wind Heading'], time)?.[0];
  if (!(Number.isFinite(speed) && speed >= 0)) return;

  const label = measurement(speed * 3.6, 'km/h', 0);
  const colour = elementColour('graph-axis', '#a4b3a7');
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  ctx.font = canvasFont();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labelWidth = ctx.measureText(label).width;
  if (windPlacement?.primary !== primary || windPlacement.secondary !== secondary || windPlacement.corner !== selectedCorner ||
      windPlacement.width !== width || windPlacement.height !== height || windPlacement.labelWidth !== labelWidth) {
    const paths = routes.map(route => route.map(xy));
    windPlacement = {primary, secondary, corner:selectedCorner, width, height, labelWidth,
      point:windIndicatorPosition(width, height, paths, labelWidth)};
  }
  const [x, y] = windPlacement.point;
  if (speed > 0 && Number.isFinite(heading)) {
    const [east, north] = origin;
    const [ax, ay] = project(origin);
    const [bx, by] = project([east + Math.sin(heading) * .0001 / correction, north + Math.cos(heading) * .0001]);
    const angle = Math.atan2(ay - by, bx - ax);
    ctx.save();
    ctx.translate(x, y - 11);
    ctx.rotate(angle);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-22, 0);
    ctx.lineTo(22, 0);
    ctx.moveTo(15, -6);
    ctx.lineTo(22, 0);
    ctx.lineTo(15, 6);
    ctx.stroke();
    ctx.restore();
  }
  const labelY = y + 21;
  const iconX = x - labelWidth / 2 - 10;
  ctx.save();
  ctx.translate(iconX, labelY);
  ctx.lineWidth = 1.35;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -4);
  ctx.lineTo(8, -4);
  ctx.bezierCurveTo(12, -4, 12, -8, 9, -8);
  ctx.moveTo(0, 0);
  ctx.lineTo(13, 0);
  ctx.bezierCurveTo(17, 0, 17, -4, 14, -4);
  ctx.moveTo(0, 4);
  ctx.lineTo(8, 4);
  ctx.bezierCurveTo(12, 4, 12, 8, 9, 8);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = elementColour('map-surface', '#111915');
  ctx.lineWidth = 4;
  ctx.strokeText(label, x + 10, labelY);
  ctx.fillText(label, x + 10, labelY);
  ctx.restore();
}

function paintTrackBoundaries(ctx, data, points, project, width, height) {
  if (!data || points.length < 2) return;
  const {start,end,kind} = data.lap;
  const boundaries = kind === 'complete' ? [[start,'']] : [];
  for (const [time,sector] of data.channels['Current Sector']?.rows ?? []) {
    if (time > start && time < end && (sector === 2 || sector === 0)) {
      boundaries.push([time,sector === 2 ? 'S2' : 'S3']);
    }
  }
  ctx.save();
  ctx.font = canvasFont();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const timestamps = points.map(point => point[2]);
  for (const [time,label] of boundaries) {
    if (label && (time < points[0][2] || time > points.at(-1)[2])) continue;
    if (!label && points[0][2] - time > .25) continue;
    const index = lowerBound(timestamps,time);
    const before = points[Math.max(0,index-1)], after = points[Math.min(points.length-1,Math.max(1,index))];
    const [ax,ay] = project(before), [bx,by] = project(after);
    const ratio = Math.max(0,Math.min(1,(time-before[2])/(after[2]-before[2] || 1)));
    const x = ax + (bx-ax)*ratio, y = ay + (by-ay)*ratio;
    if (x < 0 || x > width || y < 0 || y > height) continue;
    const angle = Math.atan2(by-ay,bx-ax);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.fillStyle = '#171717';
    ctx.fillRect(-3,-8,6,16);
    ctx.fillStyle = '#fff';
    if (label) ctx.fillRect(-1,-6,2,12);
    else {
      for (let row=0;row<4;row++) ctx.fillRect(row%2 ? 0 : -3,-8+row*4,3,4);
    }
    ctx.restore();
    if (!label) continue;
    let nx = -Math.sin(angle), ny = Math.cos(angle);
    if (nx*(width/2-x)+ny*(height/2-y) < 0) { nx=-nx; ny=-ny; }
    const tx = Math.max(12,Math.min(width-12,x+nx*14));
    const ty = Math.max(8,Math.min(height-8,y+ny*14));
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#171717';
    ctx.strokeText(label,tx,ty);
    ctx.fillStyle = '#fff';
    ctx.fillText(label,tx,ty);
  }
  ctx.restore();
}

function sessionMapRange(data) {
  if (selection && Math.abs(selection.initial - selection.x) > .01) {
    return [Math.min(selection.initial,selection.x), Math.max(selection.initial,selection.x)]
      .map(position => graphTime(data,position));
  }
  if (isWholeLapRange(range)) return;
  const bounds = selectedCorner?.zoom === range
    ? [selectedCorner.from,selectedCorner.to].map(distance => graphPosition(primary,primary.timeAt(distance)))
    : range;
  return bounds.map(position => graphTime(data,position));
}

function paintSessionMapRange(ctx, points, project) {
  if (!points || points.length < 2) return;
  const projected = points.map(project);
  const surface = elementColour('map-surface','#111915');
  const light = isLightBackground(surface);
  const colour = light ? '#8e5800' : cornerHighlightColour;
  const highlight = [palette[0],comparison[0]].includes(colour) ?
    (light ? '#7425a3' : '#d8a4ff') : colour;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  projected.forEach(([x,y],index) => index ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
  ctx.strokeStyle = surface;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.strokeStyle = highlight;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.beginPath();
  for (const [index,direction] of [[0,1],[projected.length - 1,-1]]) {
    const [x,y] = projected[index];
    for (let next = index + direction; projected[next]; next += direction) {
      const [nextX,nextY] = projected[next];
      const span = Math.hypot(nextX - x,nextY - y);
      if (span < .5) continue;
      const dx = 7 * (nextY - y) / span, dy = 7 * (x - nextX) / span;
      ctx.moveTo(x - dx,y - dy);
      ctx.lineTo(x + dx,y + dy);
      break;
    }
  }
  ctx.strokeStyle = light ? '#fff' : '#171717';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = highlight;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

async function loadEvoTrackMap(session,data) {
  const geometry = await lmu.evoTrackMap(session.track,session.layout).catch(() => null);
  return createCentrelineMap(geometry,data);
}

function canLocateOnCentreline(data,length) {
  if (!data?.useDistance || data.lap.kind !== 'complete') return false;
  const [start,end] = data.extent;
  return Math.abs((end - start) / length - 1) < .15;
}

function hasEvoTimingLine(geometry) {
  return Boolean(geometry?.source?.startFinishNode || geometry?.source?.timingLine);
}

function centrelineCorners(positionAtDistance,length) {
  const corners = [];
  const chord = 24;
  const heading = ([x,y],[nextX,nextY]) => Math.atan2(nextY - y,nextX - x);
  let bend;
  for (let distance = chord; distance <= length - chord; distance += 8) {
    const a = positionAtDistance(distance - chord), b = positionAtDistance(distance);
    const c = positionAtDistance(distance + chord);
    const turn = heading(b,c) - heading(a,b);
    const angle = Math.atan2(Math.sin(turn),Math.cos(turn));
    if (Math.abs(angle) < Math.PI / 14) continue;
    if (!bend || distance - bend.end > 24 || Math.sign(angle) !== bend.direction) {
      if (bend) corners.push([bend.start,bend.end]);
      bend = {start:distance,end:distance,direction:Math.sign(angle)};
    } else bend.end = distance;
  }
  if (bend) corners.push([bend.start,bend.end]);
  return corners.map(([start,end],index) => [
    Math.max(0,start - 16,index ? (corners[index - 1][1] + start) / 2 : 0),
    Math.min(length,end + 16,index + 1 < corners.length ? (end + corners[index + 1][0]) / 2 : length)
  ]);
}

function centrelineMapOrientations(points) {
  const angles = [0];
  for (let degrees = 5; degrees < 90; degrees += 5) angles.push(degrees,-degrees);
  angles.push(90);
  // Measure the outline once per map. Each panel can choose a fit as it resizes.
  return angles.map(degrees => {
    const radians = degrees * Math.PI / 180;
    const cos = Math.cos(radians), sin = Math.sin(radians);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x,y] of points) {
      const rotatedX = x * cos - y * sin;
      const rotatedY = x * sin + y * cos;
      minX = Math.min(minX,rotatedX);
      maxX = Math.max(maxX,rotatedX);
      minY = Math.min(minY,rotatedY);
      maxY = Math.max(maxY,rotatedY);
    }
    return {cos,sin,centreX:(minX + maxX) / 2,centreY:(minY + maxY) / 2,
      width:maxX - minX,height:maxY - minY};
  });
}

function createCentrelineMap(geometry,data) {
  const points = geometry?.points;
  if (!Array.isArray(points) || points.length < 3 ||
      points.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) return;
  const distances = [0];
  for (let index = 1; index < points.length; index++) {
    const [x,y] = points[index], [previousX,previousY] = points[index - 1];
    distances.push(distances.at(-1) + Math.hypot(x - previousX,y - previousY));
  }
  const length = distances.at(-1);
  if (!(length > 0)) return;
  const [start,end] = data.extent;
  const anchored = hasEvoTimingLine(geometry);
  const canLocate = anchored && canLocateOnCentreline(data,length);
  function positionAtDistance(distance) {
    const index = Math.max(1,lowerBound(distances,distance));
    const ratio = (distance - distances[index - 1]) / (distances[index] - distances[index - 1] || 1);
    return points[index - 1].map((value,axis) => value + (points[index][axis] - value) * ratio);
  }
  const distanceAtTime = time => {
    const progress = Math.max(0,Math.min(1,(data.distanceAt(time) - start) / (end - start)));
    return progress * length;
  };
  const positionAt = time => canLocate ? positionAtDistance(distanceAtTime(time)) : undefined;
  const sectionAt = (from, to) => {
    if (!canLocate) return;
    const first = distanceAtTime(from), last = distanceAtTime(to);
    if (!(last > first)) return;
    return [positionAtDistance(first), ...points.slice(lowerBound(distances,first),lowerBound(distances,last)),
      positionAtDistance(last)];
  };
  const corners = canLocate ? centrelineCorners(positionAtDistance,length) : [];
  const sectorTiming = geometry.sectorTiming;
  const [first,last] = sectorTiming?.splitMetres ?? [];
  const lapLength = sectorTiming?.lapLengthMetres;
  const sectorFractions = data.evoSectorTiming?.fractions ??
    (anchored && first > 0 && last > first && last < lapLength ? [first / lapLength,last / lapLength] : []);
  const sectorMarkers = sectorFractions.map(part => {
    const distance = length * part;
    return [positionAtDistance(distance),positionAtDistance(Math.min(length,distance + 5))];
  });
  return {points,length,anchored,hasSeparateFinish:Boolean(geometry.source?.timingLine?.finish),
    corners,namedCorners:canLocate ? geometry.namedCorners ?? [] : [],positionAt,sectionAt,
    sectorFractions,sectorMarkers,sectorSource:sectorTiming?.source,
    attribution:geometry.attribution,orientations:centrelineMapOrientations(points),
    outlineNote:geometry.outlineNote ?? (anchored ? '' : 'Circuit outline. Lap timing alignment is unavailable for this layout.')};
}

function paintEvoTrackMap({ctx,width,height}, map, time, interactive) {
  const {points,orientations} = map;
  const camera = interactive ? trackCamera : {zoom:1,x:0,y:0};
  const innerWidth = Math.max(1,width - 28), innerHeight = Math.max(1,height - 28);
  const fitScale = bounds => Math.min(innerWidth / (bounds.width || 1),innerHeight / (bounds.height || 1));
  const northUp = orientations[0];
  const northUpScale = fitScale(northUp);
  let orientation = northUp;
  let bestScale = northUpScale;
  for (const candidate of orientations) {
    const scale = fitScale(candidate);
    if (scale <= bestScale) continue;
    orientation = candidate;
    bestScale = scale;
  }
  // Keep the geographic orientation when turning the map would gain little space.
  if (bestScale < northUpScale * 1.05) {
    orientation = northUp;
    bestScale = northUpScale;
  }
  const {cos,sin,centreX,centreY} = orientation;
  if (interactive && evoTrackManualRange !== range) {
    const section = !isWholeLapRange(range) && map.sectionAt(...range.map(value => graphTime(primary,value)));
    if (section) {
      const xs = section.map(([x,y]) => x * cos - y * sin);
      const ys = section.map(([x,y]) => x * sin + y * cos);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const sectionScale = Math.max(bestScale, Math.min(bestScale * 80,
        (innerWidth * .8) / Math.max(1,maxX - minX), (innerHeight * .8) / Math.max(1,maxY - minY)));
      Object.assign(camera,{zoom:sectionScale / bestScale,
        x:(centreX - (minX + maxX) / 2) * sectionScale, y:((minY + maxY) / 2 - centreY) * sectionScale});
    } else {
      Object.assign(camera,{zoom:1,x:0,y:0});
    }
  }
  const scale = bestScale * camera.zoom;
  const project = ([x,y]) => [
    width / 2 + camera.x + (x * cos - y * sin - centreX) * scale,
    height / 2 + camera.y - (x * sin + y * cos - centreY) * scale
  ];
  ctx.save();
  ctx.beginPath();
  points.forEach((point,index) => index ? ctx.lineTo(...project(point)) : ctx.moveTo(...project(point)));
  ctx.strokeStyle = elementColour('map-road','#7e93a6');
  ctx.lineWidth = interactive ? 5 : 3;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke();

  if (map.anchored) {
    const drawTimingGate = (gate,adjacent) => {
      const [x,y] = project(gate), [nextX,nextY] = project(adjacent);
      const angle = Math.atan2(nextY - y,nextX - x) + Math.PI / 2;
      const dx = 7 * Math.cos(angle), dy = 7 * Math.sin(angle);
      ctx.moveTo(x - dx,y - dy);
      ctx.lineTo(x + dx,y + dy);
    };
    ctx.beginPath();
    drawTimingGate(points[0],points[1]);
    if (map.hasSeparateFinish) drawTimingGate(points.at(-1),points.at(-2));
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.beginPath();
    for (const [i,[gate,adjacent]] of (map.sectorMarkers ?? []).entries()) {
      drawTimingGate(gate,adjacent);
      const [x,y] = project(gate);
      ctx.font = canvasFont();
      ctx.fillStyle = elementColour('graph-axis','#aebbc8');
      ctx.fillText('S' + (i + 2),x + 8,y - 6);
    }
    ctx.strokeStyle = elementColour('graph-axis','#aebbc8');
    ctx.stroke();
  }

  const highlightedRange = !interactive && sessionMapRange(primary);
  if (highlightedRange) paintSessionMapRange(ctx,map.sectionAt(...highlightedRange),project);
  const position = map.positionAt(time);
  if (position) {
    ctx.beginPath();
    ctx.arc(...project(position),5,0,Math.PI * 2);
    ctx.fillStyle = palette[0];
    ctx.fill();
    ctx.strokeStyle = '#171717';
    ctx.stroke();
  }
  ctx.restore();
}

function paintMap(canvas, interactive = false) {
  if (interactive) {
    trackProjection = undefined;
    $('track-line-spread-key').hidden = true;
    $('track-reference-key').hidden = true;
  }
  const display=canvasContext(canvas);
  if(!display)return;
  const {ctx,width}=display;
  let {height}=display;
  ctx.clearRect(0,0,width,height);
  const evo = Boolean(selected?.evoId);
  const trackMap = evo ? primary?.trackMap : undefined;
  const credit = interactive ? trackPanel.querySelector('[data-evo-map-credit]') : $('map-sector-credit');
  credit.hidden = trackMap?.attribution !== '© OpenStreetMap contributors';
  canvas.title = trackMap?.outlineNote ?? '';
  if (interactive) trackPanel.toggleAttribute('data-evo-track-view',evo);
  const position = selection?.x ?? cursor;
  if (trackMap) {
    paintEvoTrackMap(display,trackMap,graphTime(primary,position),interactive);
    return;
  }
  const visibleReference = evo ? undefined : visibleReferenceLap();
  const sectionMode = !evo && interactive && trackCameraMode.value === 'section';
  const [a, b] = evo ? [[],[]] : trackRoutes(sectionMode);
  const all = sectionMode ? [...route(primary), ...(visibleReference ? route(visibleReference) : [])] : [...a, ...b];
  if (all.length < 2 || (sectionMode && a.length + b.length < 2)) {
    ctx.font = canvasFont();ctx.fillStyle='#a4b3a7';ctx.textAlign='center';ctx.fillText(evo ? 'No map available for this layout' : sectionMode ? 'No GPS route in the selected section' : 'No GPS route available',width/2,height/2);
    return;
  }
  const meanLat=all[0][1]*Math.PI/180, correction=Math.cos(meanLat);
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const [longitude,latitude] of all){
    const x=longitude*correction;
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);
    minY=Math.min(minY,latitude);maxY=Math.max(maxY,latitude);
  }
  if(Math.max(maxX-minX,maxY-minY)<.00005) {
    ctx.font = canvasFont();ctx.fillStyle='#a4b3a7';ctx.textAlign='center';ctx.fillText('No on-track route in this segment',width/2,height/2);return;
  }
  let project = ([east, north]) => [east * correction, north];
  if (!interactive) {
    if (compactMapCache?.primary !== primary || compactMapCache?.secondary !== visibleReference) {
      compactMapCache = {primary, secondary:visibleReference, geometry:compactTrackGeometry(all, correction)};
    }
    const geometry = compactMapCache.geometry;
    if (geometry) {
      ({project, minX, maxX, minY, maxY} = geometry);
      const target = Math.ceil(Math.max(72, Math.min(225, 32 + Math.max(1, width - 36) * (maxY - minY) / (maxX - minX || 1))));
      if (height !== target) {
        canvas.style.height = target + 'px';
        height = canvasContext(canvas).height;
        ctx.clearRect(0, 0, width, height);
      }
    }
  }
  const camera = interactive ? trackCamera : {zoom:1, x:0, y:0};
  const baseScale = Math.min(Math.max(1,width-36)/(maxX-minX||1),Math.max(1,height-32)/(maxY-minY||1));
  const centreX = (minX + maxX) / 2, centreY = (minY + maxY) / 2;
  const automatic = interactive && trackCameraOverride !== cursor;
  if (automatic && trackCameraMode.value === 'corner') {
    frameCurrentCorner(camera, a.length ? primary : visibleReference, a.length ? visibleReference : null,
      position, correction, width, height, baseScale, centreX, centreY);
  }
  if (automatic && sectionMode) {
    frameTrackPoints(camera, [...a, ...b], correction, width, height, baseScale, centreX, centreY);
  }
  const scale = baseScale * camera.zoom;
  const followPoint = automatic && trackCameraMode.value === 'follow' && camera.zoom > 1
    ? gpsPointAt(a.length ? primary : visibleReference,position) : null;
  if (followPoint) {
    camera.x = (centreX - followPoint[0] * correction) * scale;
    camera.y = (followPoint[1] - centreY) * scale;
  }
  const xy = point => {
    const [x, y] = project(point);
    return [
      width / 2 + camera.x + (x - centreX) * scale,
      height / 2 + camera.y - (y - centreY) * scale
    ];
  };
  const spread = interactive ? racingLineSpread() : 1;
  const pairedSpread = a.length > 1 && b.length > 1 && primary.useDistance && visibleReference.useDistance &&
    hasLateralOffset(primary) && hasLateralOffset(visibleReference);
  const selectedLine = racingLineProjection(primary, correction, spread, xy, pairedSpread ? visibleReference : undefined);
  const referenceLine = racingLineProjection(visibleReference, correction, spread, xy, pairedSpread ? primary : undefined);
  if (interactive) {
    trackProjection = a.length > 1 ? selectedLine : b.length ? referenceLine : undefined;
    const spreadKey = $('track-line-spread-key');
    spreadKey.hidden = spread === 1 || !(a.length && hasLateralOffset(primary) || b.length && hasLateralOffset(visibleReference));
    if (!spreadKey.hidden) spreadKey.textContent = spread + '× Spread';
    $('track-reference-key').hidden = !b.length;
    $('track-pedals-key').hidden = !$('track-pedals').checked;
    const road = b.length > 1 && (visibleReference.lap.kind === 'complete' || a.length < 2) ? b : a;
    const roadWidth = Math.max(6, 12 * scale / 111195);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let previous;
    for (const point of road) {
      const [x, y] = xy(point);
      if (previous && Math.hypot(x - previous[0], y - previous[1]) < 100 * scale / 111195) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      previous = [x, y];
    }
    ctx.strokeStyle = '#67746d';
    ctx.lineWidth = roadWidth + 2;
    ctx.stroke();
    ctx.strokeStyle = '#333d38';
    ctx.lineWidth = roadWidth;
    ctx.stroke();
    ctx.restore();
  }
  const mapData = a.length > 1 ? primary : visibleReference;
  let highlightedRoute;
  for (const [points,color,data,xy] of [[b,comparison[0],visibleReference,referenceLine],[a,palette[0],primary,selectedLine]]) {
    if(!points.length)continue;
    ctx.beginPath();points.forEach((p,i)=>{const [x,y]=xy(p);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
    ctx.strokeStyle = color;
    ctx.globalAlpha = .72;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (interactive && data === primary && $('track-pedals').checked) {
      ctx.lineWidth = 3.5;
      const brakes = data.channels['Brake Pos'], throttle = data.channels['Throttle Pos'];
      for (let i = 1; i < points.length; i++) {
        const time = points[i][2];
        const pedal = sample(brakes, time)?.[0] > 5 ? 'brake' : sample(throttle, time)?.[0] > 5 ? 'throttle' : null;
        if (!pedal) continue;
        ctx.strokeStyle = elementColour('map-' + pedal,trackColours[pedal]);
        ctx.beginPath();
        ctx.moveTo(...xy(points[i - 1]));
        ctx.lineTo(...xy(points[i]));
        ctx.stroke();
      }
    }
    if (interactive) paintTrackActivations(ctx, data, points, xy);
    if (data === mapData) {
      paintTrackBoundaries(ctx,data,points,xy,width,height);
      const highlightedRange = !interactive && sessionMapRange(data);
      if (highlightedRange) {
        highlightedRoute = routeSection(data,...highlightedRange);
        paintSessionMapRange(ctx,highlightedRoute,xy);
      }
    }
    const point = !sectionMode || (position >= range[0] && position <= range[1]) ? gpsPointAt(data,position) : null;
    if (point) {
      const [x,y] = xy(point);
      ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
    }
  }
  if (interactive && selectedCorner?.route.length > 1) {
    ctx.save();
    ctx.strokeStyle = cornerHighlightColour;
    ctx.lineWidth = 5;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    selectedCorner.route.forEach((point, index) => {
      if (index) ctx.lineTo(...selectedLine(point));
      else ctx.moveTo(...selectedLine(point));
    });
    ctx.stroke();
    ctx.restore();
  }
  if (!interactive) paintMapWind(ctx,width,height,project,all[0],correction,[a,b,highlightedRoute ?? []],xy);
}
function renderPlaybackPosition() {
  const duration = lapTime(lap.end - lap.start, 2);
  const elapsed = $('position-elapsed');
  elapsed.style.inlineSize = duration.length + 'ch';
  elapsed.textContent = lapTime(playTime - lap.start, 2);
  $('position-duration').textContent = duration;
  $('position').hidden = false;
  $('position-distance').hidden = !primary.useDistance;
  $('position-section').hidden = true;
  if (!primary.useDistance) return;

  const [startDistance, finishDistance] = primary.extent;
  const distance = $('position-distance-value');
  distance.style.inlineSize = Math.max(measurement(startDistance, 'm', 0).length,
    measurement(finishDistance, 'm', 0).length) + 'ch';
  distance.textContent = measurement(primary.distanceAt(playTime), 'm', 0);
  const section = selection && Math.abs(selection.initial - selection.x) > .01
    ? [selection.initial, selection.x]
    : isWholeLapRange(range) ? null : range;
  if (!section) return;
  const [start, end] = section.map(position => usesDistanceAxis()
    ? position
    : primary.distanceAt(graphTime(primary, position)));
  const sectionLength = $('position-section-length');
  sectionLength.style.inlineSize = measurement(finishDistance - startDistance, 'm', 0).length + 'ch';
  sectionLength.textContent = measurement(Math.abs(end - start), 'm', 0);
  $('position-section').hidden = false;
}
function telemetryAnimationWindow() {
  if (windowFocus === 'main' && document.hasFocus()) return window;
  let visiblePopup;
  for (const popup of popoutWindows.values()) {
    if (popup.closed || popup.document.hidden) continue;
    if (popup.document.hasFocus()) return popup;
    visiblePopup ??= popup;
  }
  return (windowFocus === 'popout' || document.hidden) && visiblePopup ? visiblePopup : window;
}

function scheduleRender(sourceWindow) {
  const owner = sourceWindow && sourceWindow.window === sourceWindow && !sourceWindow.closed &&
    !sourceWindow.document.hidden ? sourceWindow : telemetryAnimationWindow();
  if (renderRequest && (renderRequest.owner !== owner || windowFocus === 'background')) {
    // The opener may stop receiving frames when a pop-out covers it.
    renderRequest.owner.cancelAnimationFrame(renderRequest.id);
    renderRequest = undefined;
  }
  if (renderRequest || windowFocus === 'background') return;
  const id = owner.requestAnimationFrame(() => {
    renderRequest = undefined;
    if (windowFocus === 'background') return;
    if (playing) advancePlayback();
    renderVisualiserLaps();
    if (!ready) return;
    if (view === 'viewer' || popoutWindows.has('graphs')) {
      for (const row of chartRows) paintChart(row);
    }
    if (view !== 'viewer') return;
    for(const row of readoutRows) {
      row.a.textContent=readings(primary,row.name,true);
      row.b.textContent=readings(secondary,row.name,true);
    }
    paintMap($('map'));
    if (!trackPanel.hidden) paintMap(racingMap, true);
    renderPlaybackPosition();
    $('scrub').value=Math.round(1000*(playTime-lap.start)/Math.max(.01,lap.end-lap.start));
  });
  renderRequest = {owner,id};
}
function seek(x, clampRange, sourceWindow) {
  if(!primary)return;
  if(clampRange && (x<range[0] || x>range[1]))resetZoom();
  cursor = usesDistanceAxis() ? x : Math.max(0, Math.min(x, primary.lap.end - primary.lap.start));
  playTime = graphTime(primary, cursor);
  scheduleRender(sourceWindow);
}
function setTime(t) {
  playTime=t;
  cursor=graphPosition(primary,t);
  scheduleRender();
}
function flashSummaryCursor() {
  clearTimeout(summaryCursorFlashTimer);
  summaryCursorFlash = {started:performance.now(),steady:matchMedia('(prefers-reduced-motion: reduce)').matches};
  const refresh = () => {
    const elapsed = performance.now() - summaryCursorFlash.started;
    const remaining = summaryCursorFlashDuration - elapsed;
    if (remaining <= 0) summaryCursorFlash = summaryCursorFlashTimer = undefined;
    else {
      const untilNextPhase = summaryCursorFlashInterval - elapsed % summaryCursorFlashInterval;
      const delay = summaryCursorFlash.steady ? remaining : Math.min(untilNextPhase,remaining);
      summaryCursorFlashTimer = setTimeout(refresh,Math.ceil(delay));
    }
    scheduleRender();
  };
  refresh();
}
function updatePin(){
  if (!pinned) {
    pinnedGraph = summaryCursorFlash = undefined;
    clearTimeout(summaryCursorFlashTimer);
    summaryCursorFlashTimer = undefined;
  }
  $('unpin').disabled = !pinned;
  const addBookmark = $('add-telemetry-bookmark');
  addBookmark.disabled = !ready;
  scheduleRender();
}
function updatePlaybackButton(playing) {
  const button = $('play');
  button.querySelector('.icon-button-label').textContent = playing ? 'Pause' : 'Play';
  button.querySelector('svg path').setAttribute('d', playing ? uiIconPaths.pause : uiIconPaths.play);
}
function stop() {
  playing=false;
  updatePlaybackButton(false);
}
function advancePlayback() {
  const now = performance.now();
  const time = Math.min(lap.end,playTime + (now - playbackUpdatedAt) / 1000 * Number($('play-rate').value));
  playbackUpdatedAt = now;
  playTime = time;
  cursor = graphPosition(primary,time);
  if (time >= lap.end) stop();
  else scheduleRender();
}
function play() {
  if(!ready || windowFocus === 'background')return;
  if(playing){stop();return;}
  pinned=false;updatePin();
  if(playTime>=lap.end-.01)setTime(lap.start);
  playing=true;
  updatePlaybackButton(true);
  playbackUpdatedAt = performance.now();
  scheduleRender();
}
const builtInGraphPresets = {
  'Lap Comparison': {
    graphOrder:['Ground Speed','Brake Pos','Throttle Pos','Steering Pos','Gear'],
    heights:{'Ground Speed':235}
  },
  'Braking & Corner Entry': {
    graphOrder:['Brake Pos','Ground Speed','Steering Pos','Gear'],
    heights:{'Brake Pos':235},
    activations:['ABS']
  },
  'Corner Exit & Traction': {
    graphOrder:['Throttle Pos','Ground Speed','Steering Pos','Gear'],
    heights:{'Throttle Pos':235},
    activations:['TC']
  },
  'Tyres & Brakes': {
    graphOrder:['TyresPressure','tyres','Brakes Temp','Ground Speed'],
    heights:{TyresPressure:195,tyres:195,'Brakes Temp':195}
  },
  'G Forces': {
    graphOrder:builtIn['G Forces'],
    heights:{}
  },
  'Fuel & Energy': {
    graphOrder:['Fuel Level','Virtual Energy','SoC','Regen Rate'],
    heights:{}
  },
  'Wheel Slip': {
    graphOrder:['Ground Speed','Wheel Speed'],
    heights:{},
    activations:['ABS','TC']
  },
  Suspension: {
    graphOrder:builtIn.Suspension,
    heights:{}
  }
};
const evoGraphPresets = {
  'Lap Comparison': builtInGraphPresets['Lap Comparison'],
  'Braking & Corner Entry': builtInGraphPresets['Braking & Corner Entry'],
  'Corner Exit & Traction': builtInGraphPresets['Corner Exit & Traction'],
  'Tyres & Brakes': {
    graphOrder:['TyresPressure','tyres','Brakes Temp','Brake Torque','Ground Speed'],
    heights:{TyresPressure:195,tyres:195,'Brakes Temp':195}
  },
  'G Forces': {graphOrder:evoChannelPresets['G Forces'],heights:{}},
  Fuel: {graphOrder:evoChannelPresets.Fuel,heights:{}},
  'Wheel Slip': {
    graphOrder:['Ground Speed','Wheel Speed','Wheel Slip Ratio'],
    heights:{},activations:['ABS','TC']
  },
  Suspension: {graphOrder:evoChannelPresets.Suspension,heights:{}}
};

function activeChannelPresets() {
  return isEvoWorkspace() ? evoChannelPresets : builtIn;
}

function activeGraphPresets() {
  return isEvoWorkspace() ? evoGraphPresets : builtInGraphPresets;
}

const builtInColourPresets = new Map([
  ['Classic Green', {interfaceColourMode:'green'}],
  ['Classic Orange', {interfaceColourMode:'orange'}],
  ['Slate & Amber', {
    interfaceColour:'#a45412', interfaceBackgroundColour:'#171a20', graphBackgroundColour:'#1e232d',
    elementColours:{header:'#1b1f28',panel:'#222733',raised:'#2b3240',control:'#323a4b',
      fg:'#f3f0e8',muted:'#b4bdcc',accent:'#ffcb79',reference:'#77c8ff','graph-grid':'#364152','map-surface':'#181e29'}
  }],
  ['Ocean & Coral', {
    interfaceColour:'#0e6776', interfaceBackgroundColour:'#0a141a', graphBackgroundColour:'#0f202a',
    elementColours:{header:'#132630',panel:'#1c3340',raised:'#2d4857',control:'#385463',
      fg:'#f4fbff',muted:'#c0d8e2',accent:'#79eee7',reference:'#ffbfa9','graph-grid':'#436472',
      'graph-axis':'#adc8d4','map-surface':'#142833'}
  }],
  ['Midnight & Electric Blue', {
    interfaceColour:'#294bd4', interfaceBackgroundColour:'#080b16', graphBackgroundColour:'#0d1425',
    elementColours:{header:'#11182b',panel:'#1b2540',raised:'#2b3a59',control:'#34456a',
      fg:'#f5f7ff',muted:'#c7d2ec',accent:'#9abcff',reference:'#ffc891','graph-grid':'#40557b',
      'graph-axis':'#b8c7e5','map-surface':'#111b30'}
  }],
  ['555', {
    interfaceColour:'#906419', interfaceBackgroundColour:'#090e17', graphBackgroundColour:'#0d1522',
    elementColours:{header:'#101726',panel:'#142036',raised:'#1e2b44',control:'#263550',
      fg:'#ffffff',muted:'#bfcbdf',accent:'#f9d279',reference:'#80c8fa',focus:'#ffe09b',
      'button-ink':'#ffffff','graph-grid':'#344662','graph-axis':'#b9c6df','map-surface':'#101a2a'}
  }],
  ['TuRD', {
    interfaceColour:'#9c1c20', interfaceBackgroundColour:'#080808', graphBackgroundColour:'#0b0b0b',
    elementColours:{header:'#050505',panel:'#121212',raised:'#1a1a1a',control:'#202020',
      fg:'#f7f7f7',muted:'#bdbdbd',accent:'#ffcf00',reference:'#ff7800',warning:'#ff6266',
      focus:'#ffcf00','graph-grid':'#292929','graph-axis':'#bdbdbd','map-surface':'#0b0b0b',trophy:'#ffcf00'}
  }],
  ['Special Player', {
    interfaceColour:'#845925', interfaceBackgroundColour:'#070808', graphBackgroundColour:'#0b0c0a',
    linkBorderColours:false,
    elementColours:{header:'#0c0d0b',panel:'#111210',raised:'#1e1f1a',control:'#272720',rule:'#6a512c',
      fg:'#ffffff',muted:'#c7c5b7',accent:'#f0cc7a',reference:'#a9cbe5',focus:'#f0cc7a',
      'button-ink':'#ffffff','graph-grid':'#3d3526','graph-axis':'#c7c5b7','map-surface':'#0f100d'}
  }],
  ["Oils ain't Oils", {
    interfaceColour:'#096340', interfaceBackgroundColour:'#dceee4', graphBackgroundColour:'#fdfffd',
    linkBorderColours:false,
    elementColours:{header:'#12392b',panel:'#f5fcf7',raised:'#e0f0e5',control:'#cee6d7',rule:'#a2bfad',
      fg:'#102820',muted:'#3d594b',accent:'#b22730',reference:'#097046',focus:'#096340',warning:'#a6252c',
      'button-ink':'#ffffff','graph-grid':'#c8dccf','graph-axis':'#3d594b','map-surface':'#f1faf4',
      'map-brake':'#ba252b','map-throttle':'#0a7850'}
  }],
  ['The Wolf', {
    interfaceColour:'#0f6254', interfaceBackgroundColour:'#0c1112', graphBackgroundColour:'#121b1d',
    linkBorderColours:true,
    elementColours:{header:'#172123',panel:'#101314',raised:'#21292b',control:'#3b4e53',
      fg:'#f0fcf7',muted:'#bdd5d0',accent:'#8cf5c8',reference:'#ffc8a6',focus:'#e8f0dd',
      'button-ink':'#ffffff','graph-grid':'#455b60','graph-axis':'#b4cdca','map-surface':'#172123'}
  }],
  ['Golf', {
    interfaceColour:'#1b527a', interfaceBackgroundColour:'#c9e1f0', graphBackgroundColour:'#e8f4fc',
    linkBorderColours:false,
    elementColours:{header:'#cae2f2',panel:'#e9f4fa',raised:'#c5deee',control:'#bdd5e5',rule:'#c18d69',
      fg:'#162c40',muted:'#38536a',accent:'#b14b21',reference:'#275d87',focus:'#9c4016',warning:'#a6252c',
      'button-ink':'#ffffff','graph-grid':'#bdd3e3','graph-axis':'#405973','map-surface':'#e8f4fc',
      'map-brake':'#ba252b','map-throttle':'#0a7850'}
  }],
  ['Blue Cow', {
    interfaceColour:'#ca3348', interfaceBackgroundColour:'#080f23', graphBackgroundColour:'#0c1839',
    elementColours:{header:'#0d1940',panel:'#10204f',raised:'#1a2e64',control:'#294185',
      fg:'#ffffff',muted:'#bdcbe4',accent:'#ffda45',reference:'#ff909d',focus:'#ffda45',
      'button-ink':'#ffffff','graph-grid':'#354b79','graph-axis':'#aebfdb','map-surface':'#101e43'}
  }],
]);

function colourPresetSettings() {
  return {
    interfaceColourMode:interfaceColourMode(),
    interfaceColour:backgroundColour(settings.interfaceColour,greenInterfaceColour),
    interfaceBackgroundColour:backgroundColour(settings.interfaceBackgroundColour,defaultInterfaceBackgroundColour),
    ...(settings.graphBackgroundColour ? {graphBackgroundColour:settings.graphBackgroundColour} : {}),
    linkBorderColours:borderColoursLinked(),
    elementColours:{...settings.elementColours}
  };
}

let presetTarget = 'presets';
const allTelemetryChannelsPreset = 'builtin:All Telemetry Channels';
const presetControls = {
  presets:{select:$('preset'), save:$('save-preset'), remove:$('remove-preset'), title:'Save Telemetry Channel Preset'},
  graphPresets:{select:$('graph-preset'), save:$('save-graph-preset'), remove:$('remove-graph-preset'), title:'Save Telemetry Graph Preset'},
  colourPresets:{select:$('colour-preset'), save:$('save-colour-preset'), remove:$('remove-colour-preset'), title:'Save Colour Preset'}
};
function populatePresets(target, selection = presetControls[target].select.value){
  const {select, remove} = presetControls[target];
  for (const entry of [...select.options]) entry.remove();
  option(select,'Choose Preset','');
  if (target === 'presets') option(select,'All Telemetry Channels',allTelemetryChannelsPreset);
  const labels = target === 'colourPresets' ? builtInColourPresets.keys() :
    Object.keys(target === 'presets' ? activeChannelPresets() : activeGraphPresets());
  for (const label of labels) option(select,label,'builtin:'+label);
  for(const label of Object.keys(viewChannelSetting(target) || {}))option(select,label,'saved:'+label);
  select.value = [...select.options].some(entry => entry.value === selection) ? selection : '';
  remove.disabled = !select.value.startsWith('saved:');
}
function setupPresets(){
  restoreActiveColourProfile();
  for (const target of Object.keys(presetControls)) {
    if (target === 'colourPresets') {
      populatePresets(target,typeof settings.activeColourProfile === 'string' ? settings.activeColourProfile : '');
    } else populatePresets(target);
  }
}
$('preset').addEventListener('change',()=>{
  const key=$('preset').value;
  $('remove-preset').disabled = !key.startsWith('saved:');
  if(!key)return;
  if(key.startsWith('builtin:')){
    enabled=new Set(key === allTelemetryChannelsPreset ? availableChannels() : activeChannelPresets()[key.slice(8)]);
    save({enabled:[...enabled]});
  }else{
    const preset=viewChannelSetting('presets')[key.slice(6)];
    enabled=new Set(preset.enabled);
    save({enabled:[...enabled],heights:preset.heights,tyres:preset.tyres || 'TyresTempCentre',
      ...(preset.colors ? {colors:preset.colors} : {}),
      ...(preset.chartOverlays || preset.deltaChannels ? {chartOverlays:preset.chartOverlays ?? {delta:preset.deltaChannels}} : {}),
      ...(preset.hiddenGraphs ? {hiddenGraphs:preset.hiddenGraphs} : {}),
      ...(preset.graphOrder ? {graphOrder:preset.graphOrder} : {}),
      ...(preset.extraGraphChannels ? {extraGraphChannels:preset.extraGraphChannels} : {}),
      ...(preset.hiddenSummary ? {hiddenSummary:preset.hiddenSummary} : {})});
    renderSessionSummary();
    if(ready)buildCharts();
  }
  buildChannels();
});
$('graph-preset').onchange=()=>{
  const key = $('graph-preset').value;
  $('remove-graph-preset').disabled = !key.startsWith('saved:');
  if(!key)return;
  cornerTimeLossOpen = key === 'builtin:Lap Comparison';
  if (key.startsWith('builtin:')) {
    const {graphOrder, heights, activations = []} = activeGraphPresets()[key.slice(8)];
    save({
      graphOrder, heights, cornerTimeLossOpen, chartOverlays:{delta:[]},
      extraGraphChannels:graphOrder.filter(name => name !== 'delta' && !builtInGraphKeys.has(name)),
      hiddenGraphs:chartSpecs.map(([,name]) => name).filter(name => !graphOrder.includes(name)),
      ...(isEvoWorkspace() && graphOrder.includes('tyres') ? {tyres:'TyresTempCentre'} : {}),
      ...(activations.length ? {speedActivations:{...viewChannelSetting('speedActivations'),
        ...Object.fromEntries(activations.map(channel => [channel,true]))}} : {})
    });
  } else {
    const {hiddenGraphs, extraGraphChannels, heights, graphOrder = [], chartOverlays = {delta:[]}} = viewChannelSetting('graphPresets')[key.slice(6)];
    save({hiddenGraphs, extraGraphChannels, heights, graphOrder, chartOverlays, cornerTimeLossOpen});
  }
  if(ready)buildCharts();
};
function colourPresetPatch(key) {
  const name = key.slice(key.indexOf(':') + 1);
  const saved = settings.colourPresets;
  const preset = key.startsWith('saved:')
    ? saved && Object.hasOwn(saved,name) && saved[name]
    : builtInColourPresets.get(name);
  return preset ? colourSettingsPatch(preset) : null;
}
function colourSettingsPatch(preset) {
  return {
    interfaceColourMode:preset.interfaceColourMode ?? 'custom',
    interfaceColour:preset.interfaceColour ?? null,
    interfaceBackgroundColour:preset.interfaceBackgroundColour ?? null,
    graphBackgroundColour:preset.graphBackgroundColour ?? null,
    linkBorderColours:preset.linkBorderColours !== false,
    elementColours:preset.elementColours ?? {}
  };
}
function colourProfileSignature(preset) {
  const colour = preset.interfaceColourMode === 'orange' ? orangeInterfaceColour :
    preset.interfaceColourMode === 'green' ? greenInterfaceColour :
      backgroundColour(preset.interfaceColour,greenInterfaceColour);
  const linkedBorders = preset.linkBorderColours !== false;
  const elements = Object.entries(preset.elementColours ?? {})
    .filter(([key]) => !linkedBorders || key !== 'rule').sort(([a],[b]) => a.localeCompare(b));
  return JSON.stringify([
    colour, backgroundColour(preset.interfaceBackgroundColour,defaultInterfaceBackgroundColour),
    backgroundColour(preset.graphBackgroundColour,''), linkedBorders, elements
  ]).toLowerCase();
}
function restoreActiveColourProfile() {
  const profile = settings.activeColourProfile;
  if (profile === 'builtin:TRD IMSA') {
    save({activeColourProfile:'builtin:TuRD'});
    return;
  }
  if (typeof profile === 'string' ? colourPresetPatch(profile) : profile) return;
  const colours = colourPresetSettings();
  const signature = colourProfileSignature(colours);
  const keys = [
    ...Object.keys(settings.colourPresets ?? {}).map(name => 'saved:' + name),
    ...Array.from(builtInColourPresets.keys(),name => 'builtin:' + name)
  ];
  const matching = keys.find(key => {
    const colours = colourPresetPatch(key);
    return colours && colourProfileSignature(colours) === signature;
  });
  save({activeColourProfile:matching ?? colours});
}
$('colour-preset').onchange = () => {
  const key = $('colour-preset').value;
  const patch = colourPresetPatch(key);
  if (!patch) {
    populatePresets('colourPresets',typeof settings.activeColourProfile === 'string' ? settings.activeColourProfile : '');
    return;
  }
  save({...patch,activeColourProfile:key});
  $('remove-colour-preset').disabled = !key.startsWith('saved:');
  refreshTheme();
};

async function promptForWelcomeV13() {
  if (!settings.appVersion || settings.welcomeV13Seen === true) return;
  const dialog = $('welcome-v13');
  const sessionView = dialog.querySelector('form').elements.namedItem('sessionView');
  const background = $('welcome-background-activity');
  sessionView.value = settings.sessionRowAction ?? 'load';
  setBackgroundActivitySelect(background);
  dialog.returnValue = '';
  await new Promise(resolve => {
    dialog.addEventListener('close',resolve,{once:true});
    dialog.showModal();
  });
  const patch = {welcomeV13Seen:true};
  if (dialog.returnValue === 'save') {
    patch.sessionRowAction = sessionView.value;
    patch.backgroundActivityMode = background.value;
  }
  try {
    await lmu.save(patch);
    Object.assign(settings,patch);
  } catch (error) {
    notifySystem(error.message,{error:true});
  }
}

async function promptForLiveEngineerIntro() {
  if (settings.simTelemetryBetaAvailable !== true || settings.liveEngineerIntroSeen === true) return;
  if (document.hidden) {
    document.addEventListener('visibilitychange',promptForLiveEngineerIntro,{once:true});
    return;
  }
  const intro = $('live-engineer-intro');
  $('live-engineer-intro-updates').hidden = settings.liveMonitoringIntroSeen === true || !settings.desktopUpdatesSupported;
  intro.returnValue = '';
  await new Promise(resolve => {
    intro.addEventListener('close',resolve,{once:true});
    intro.showModal();
  });
  try {
    const seen = {liveEngineerIntroSeen:true,liveMonitoringIntroSeen:true};
    await lmu.save(seen);
    Object.assign(settings,seen);
  } catch (error) {
    notifySystem(error.message,{error:true});
  }
  if (intro.returnValue === 'settings') {
    $('settings-button').click();
    if ($('folders').open) {
      $('settings-tab-live').click();
      if (settings.backgroundActivityMode === 'driving-aware') $('open-live-event-catalogue').focus();
      else $('live-monitoring-enabled').focus();
    }
  }
}

async function promptForTelemetryRecording(lmuNeedsSetup) {
  const guides = {
    lmu:lmuNeedsSetup && !settings.telemetryReminderSeen,
    evo:gameEnabled('evo') && (!settings.evoTelemetryReminderSeen ||
      lmuNeedsSetup && !settings.telemetryReminderSeen)
  };
  if (!guides.lmu && !guides.evo) return;
  $('recording-guide-lmu').hidden = !guides.lmu;
  $('recording-guide-evo').hidden = !guides.evo;
  const reminder = $('first-run-telemetry');
  await new Promise(resolve => {
    reminder.addEventListener('close',resolve,{once:true});
    reminder.showModal();
  });
  const seen = {};
  if (guides.lmu) seen.telemetryReminderSeen = true;
  if (guides.evo) seen.evoTelemetryReminderSeen = true;
  await lmu.save(seen);
  Object.assign(settings,seen);
}

for(const [target, controls] of Object.entries(presetControls)){
  controls.save.onclick=()=>{
    const dialog = $('preset-dialog');
    if (dialog.open) return;
    const owner = controls.save.ownerDocument;
    if (dialog.ownerDocument !== owner) owner.body.append(dialog);
    presetTarget = target;
    $('preset-dialog-title').textContent = controls.title;
    $('preset-name').value='';
    dialog.showModal();
  };
  controls.remove.onclick=async()=>{
    if(!controls.select.value.startsWith('saved:'))return;
    const name = controls.select.value.slice(6);
    if (!await confirmInApp(controls.remove.ownerDocument,{title:'Remove Preset?',
      detail:'This removes the saved preset “' + name + '”.',action:'Remove Preset'})) return;
    const presets = {...viewChannelSetting(target)};
    delete presets[name];
    const change = {[target]:presets};
    if (target === 'colourPresets' && settings.activeColourProfile === 'saved:' + name) {
      change.activeColourProfile = colourPresetSettings();
    }
    save(change);
    populatePresets(target, '');
  };
}
$('cancel-preset').onclick=()=>$('preset-dialog').close();
$('preset-form').addEventListener('submit',e=>{
  e.preventDefault();
  const name=$('preset-name').value.trim();
  if(!name)return;
  if (presetTarget === 'colourPresets') {
    const activeColourProfile = 'saved:' + name;
    save({colourPresets:{...settings.colourPresets,[name]:colourPresetSettings()},activeColourProfile});
    populatePresets(presetTarget,activeColourProfile);
    $('preset-dialog').close();
    return;
  }
  const graphLayout = {
    hiddenGraphs:[...(viewChannelSetting('hiddenGraphs') ?? defaultHiddenGraphs)],
    extraGraphChannels:[...(viewChannelSetting('extraGraphChannels') || [])],
    heights:{...viewChannelSetting('heights')},
    graphOrder:[...(viewChannelSetting('graphOrder') ?? [])],
    chartOverlays:{delta:chartOverlayChannels('delta'),...viewChannelSetting('chartOverlays')}
  };
  const preset = presetTarget === 'graphPresets' ? graphLayout : {
    ...graphLayout, enabled:[...enabled], tyres:tyreName(), colors:{...viewChannelSetting('colors')},
    deltaChannels:viewChannelSetting('deltaChannels') || [], hiddenSummary:viewChannelSetting('hiddenSummary') ?? defaultHiddenSummary
  };
  const savingGraphPreset = presetTarget === 'graphPresets';
  if (savingGraphPreset) cornerTimeLossOpen = false;
  save({[presetTarget]:{...viewChannelSetting(presetTarget),[name]:preset},
    ...(savingGraphPreset ? {cornerTimeLossOpen} : {})});
  if (savingGraphPreset && ready) buildCharts();
  populatePresets(presetTarget, 'saved:'+name);
  $('preset-dialog').close();
});
const channelDialog = $('channel-dialog');
const recordingRatesDialog = $('recording-rates-dialog');
const recordingRateTabs = {loaded:$('recording-rates-loaded'),config:$('recording-rates-config')};
let recordingRatesRequest = 0;
let recordingRatesConfig;
function renderRecordingRates(rates, description, emptyMessage) {
  const rows = [...rates].sort(([a],[b]) => a.localeCompare(b));
  const status = $('recording-rates-status');
  status.classList.toggle('explanatory-text', rows.length > 0);
  status.textContent = rows.length ? description : emptyMessage;
  const table = $('recording-rates-table');
  table.hidden = !rows.length;
  $('recording-rates-rows').replaceChildren(...rows.map(([name,rate]) => {
    const row = node('tr');
    row.append(node('td',name),node('td',rate.toLocaleString(undefined,{maximumFractionDigits:6}) + ' Hz'));
    return row;
  }));
  table.scrollTop = 0;
  hideScrollThumbs(recordingRatesDialog);
}
async function showRecordingRates(source) {
  const request = ++recordingRatesRequest;
  for (const [key,button] of Object.entries(recordingRateTabs)) {
    button.setAttribute('aria-pressed',String(key === source));
  }
  if (source === 'loaded') {
    if (isEvoWorkspace()) {
      const rates = primary ? selected?.evoRecordingRates ?? [] : [];
      renderRecordingRates(rates,'Sample rates stored in the loaded MoTeC recording.',
        'No original sample rates are available for this file. Open a native MoTeC .ld recording to see its rates.');
      return;
    }
    const rates = Object.entries(primary?.channels ?? {}).flatMap(([name,{rate}]) =>
      Number.isFinite(rate) && rate > 0 ? [[name,rate]] : []);
    renderRecordingRates(rates,'Sample rates stored in the loaded recording.','No sampled channel rates are available for this recording.');
    return;
  }
  renderRecordingRates([],'','Reading LMU telemetry configuration…');
  const result = await (recordingRatesConfig ??= lmu.lmuRecordingRates().catch(() => ({error:'The LMU telemetry configuration could not be read.'})));
  if (!recordingRatesDialog.open || request !== recordingRatesRequest) return;
  renderRecordingRates(result?.rates ?? [],'Sample rates configured for new LMU recordings.',
    result?.error ?? 'No channel rates were found in the LMU configuration.');
}
for (const [source,button] of Object.entries(recordingRateTabs)) button.onclick = () => showRecordingRates(source);
$('view-recording-rates').onclick = () => {
  void showRecordingRates('loaded');
  recordingRatesDialog.showModal();
};
recordingRatesDialog.addEventListener('close',() => {
  recordingRatesRequest++;
  recordingRatesConfig = undefined;
  $('view-recording-rates').focus();
});
function openChannelPicker({currentTarget}) {
  if (channelDialog.open || !ready) return;
  channelPicker = {evo:isEvoWorkspace(), channels:availableChannels(), selection:new Set(enabled)};
  const owner = currentTarget.ownerDocument;
  if (channelDialog.ownerDocument !== owner) owner.body.append(channelDialog);
  $('channel-search').value='';
  channelDialog.showModal();
  showChannelMode(false);
  $('channel-search').focus();
}
$('choose-channels').onclick=openChannelPicker;
$('channel-search').oninput=buildChannelSelector;
$('channel-select-tab').onclick=()=>showChannelMode(false);
$('channel-order-tab').onclick=()=>showChannelMode(true);
for (const id of ['enable-shown', 'disable-shown']) $(id).onclick=()=>{
  for (const name of shownChannels()) {
    if (id === 'enable-shown') channelPicker.selection.add(name); else channelPicker.selection.delete(name);
  }
  saveChannelPicker();
  buildChannelSelector();
};
function applySessionDetailsPin(locked) {
  const button = $('pin-session-details');
  button.setAttribute('aria-pressed', String(locked));
  button.dataset.tooltip = locked ? 'Unpin Session Details' : 'Pin Session Details';
  const scrollTop = graphScrollContainer().scrollTop;
  hideScrollThumbs(document.body);
  $('plot-column').classList.toggle('session-details-pinned', locked);
  graphScrollContainer().scrollTop = scrollTop;
}
$('pin-session-details').onclick = () => {
  const locked = settings.sessionDetailsPinned !== true;
  save({sessionDetailsPinned:locked});
  applySessionDetailsPin(locked);
};
$('toggle-map').onclick=event=>{
  const map = $('map-content');
  map.hidden = !map.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!map.hidden));
  event.currentTarget.setAttribute('aria-label', map.hidden ? 'Expand Session Details' : 'Collapse Session Details');
  if (!map.hidden) scheduleRender();
};
$('play').onclick=play;
$('reset-zoom').onclick=()=>{
  stop();
  selection=null;
  resetZoom();
};
$('unpin').onclick=()=>{pinned=false;updatePin();};
$('scrub').oninput=()=>{
  if(!ready)return;
  stop();pinned=false;updatePin();
  setTime(lap.start+Number($('scrub').value)/1000*(lap.end-lap.start));
};
$('lap-select').onchange = () => {
  lapHistoryFocus = -1;
  selectLap(selected.laps.find(item => String(item.id) === $('lap-select').value));
};
$('remove-reference-session').onclick = $('clear-loaded-reference').onclick = () => selectReferenceSession(undefined);
$('car-select').onchange=()=>{manualReference=undefined;fillReferences();void readReference();};
$('reference-select').onchange=()=>{
  const select = $('reference-select');
  manualReference=select.value==='auto'?undefined:select.value;
  fillReferences();
  void readReference();
};
function showMySessions() {
  if (isEvoWorkspace()) {
    showEvoTab('sessions');
    $('evo-sessions-title').click();
    return $('evo-sessions-title');
  }
  setView('library');
  $('recent-sessions-title').click();
  return $('recent-sessions-title');
}
$('library-tab').onclick = showMySessions;
$('results-tab').onclick=()=>setView('event-results');
$('viewer-tab').onclick=()=>setView('viewer');
$('viewer-open-recent').onclick = $('results-open-recent').onclick = () => showMySessions().focus();
$('records-tab').onclick=()=>setView('records');

function initHeaderCarAnimation() {
  const lane = $('header-car-lane');
  const header = lane.parentElement;
  const brand = header.querySelector('.brand');
  const lmuNav = trophyButton.parentElement;
  const evoNav = $('evo-tabs');
  const zoom = $('schedule-zoom');
  const car = $('header-race-car');
  const statusControls = $('server-connection').parentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const minimumDelay = 10_000;
  const maximumDelay = 60_000;
  const carCount = 62;
  const wheelFrames = 8;
  const minimumGridWidth = 144;
  // Atlas row ranges for Hypercar, LMP2 and LMGT3, in race-start order.
  const groups = [[0,18],[18,37],[37,carCount]];
  const activePasses = new Set();
  let timer, introPending = false;

  const canAnimate = () => windowFocus === 'main' && !document.hidden && !reducedMotion.matches &&
    (view !== 'viewer' || isEvoWorkspace());
  const headerAvailable = () => !document.querySelector('dialog:modal,.brand[data-loading]');
  const randomBetween = (min,max) => min + Math.floor(Math.random() * (max - min + 1));

  function positionLane() {
    const nav = isEvoWorkspace() ? evoNav : lmuNav;
    const navEnd = nav.lastElementChild.getBoundingClientRect();
    const zoomBounds = zoom.hidden ? null : zoom.getBoundingClientRect();
    const statusBounds = statusControls.querySelector('button:not([hidden])').getBoundingClientRect();
    const headerBounds = header.getBoundingClientRect();
    const middle = (statusBounds.top + statusBounds.bottom) / 2;
    const end = statusBounds.left - 10;
    let start = Math.max(navEnd.right,zoomBounds?.right ?? 0) + 10;
    if (!zoomBounds && (middle <= navEnd.top || middle >= navEnd.bottom)) {
      const brandBounds = brand.getBoundingClientRect();
      const aboveStatus = Math.max(nav.getBoundingClientRect().bottom,brandBounds.bottom);
      // When the header wraps, use the empty space to the left of the status buttons.
      start = aboveStatus <= statusBounds.top ? Math.max(brandBounds.left,end - 510) : end;
    }
    const width = end - start;
    if (width <= 0) {
      lane.style.width = '0px';
      return 0;
    }

    lane.style.left = `${start - headerBounds.left}px`;
    lane.style.top = `${middle - headerBounds.top}px`;
    lane.style.width = `${width}px`;
    return width;
  }

  function animateCar(sprite, row, width, duration, wheelRate, easing = 'linear') {
    sprite.style.backgroundSize = `${wheelFrames * 100}% ${carCount * 100}%`;
    sprite.style.backgroundPositionY = `${row / (carCount - 1) * 100}%`;
    const movement = sprite.animate([
      {transform:'translate(-100%, -50%)', opacity:1},
      {transform:`translate(${width}px, -50%)`, opacity:1}
    ],{duration,easing});
    const wheels = sprite.animate([{backgroundPositionX:'0%'},{backgroundPositionX:'100%'}],
      {duration:wheelFrames / wheelRate * 1000,iterations:Infinity,easing:`steps(${wheelFrames}, jump-none)`});
    activePasses.add(movement);
    const finish = () => {
      activePasses.delete(movement);
      wheels.cancel();
      if (sprite !== car) sprite.remove();
    };
    void movement.finished.then(finish,finish);
  }

  function driveAcrossHeader() {
    if (!headerAvailable()) return;
    const width = positionLane();
    const carWidth = car.offsetWidth;
    if (width < carWidth + 24) return;
    animateCar(car,randomBetween(0,carCount - 1),width,Math.max(850,Math.min(1900,(width + carWidth) * 2.8)),28);
  }

  function clearStartLights() {
    delete lane.dataset.raceStart;
  }

  function releaseGrid(width) {
    lane.dataset.raceStart = 'grid';
    const entries = [];
    let time = 0;
    for (const [first,end] of groups) {
      for (let row = first; row < end; row++) {
        if (row + 1 < end && (row === first || Math.random() < .82)) {
          const farFirst = Math.random() < .5;
          entries.push({row,time,side:farFirst ? 'far' : 'near'});
          entries.push({row:++row,time:time + randomBetween(9,32),side:farFirst ? 'near' : 'far'});
        } else {
          entries.push({row,time,side:Math.random() < .5 ? 'near' : 'far'});
        }
        time += randomBetween(88,148);
      }
      time += 90;
    }

    const baseDuration = Math.max(450,Math.min(960,(width + 80) * .95));
    const lastLaunch = entries.at(-1).time;
    const start = performance.now();
    let next = 0;
    function launchCar() {
      if (!canAnimate() || !headerAvailable()) return resetSchedule();
      const {row,side,time:launchTime} = entries[next++];
      const progress = launchTime / lastLaunch;
      // Cars farther back are already rolling faster when they enter the visible gap.
      const duration = baseDuration * (1.12 - .24 * progress);
      const easing = `cubic-bezier(.36,${.14 + .12 * progress},.72,${.55 + .07 * progress})`;
      const sprite = document.createElement('span');
      sprite.className = 'header-grid-car';
      sprite.dataset.gridLane = side;
      lane.append(sprite);
      animateCar(sprite,row,width,duration,48,easing);
      if (next < entries.length) {
        timer = window.setTimeout(launchCar,entries[next].time - (performance.now() - start));
      } else {
        void Promise.allSettled([...activePasses].map(movement => movement.finished)).then(() => {
          if (lane.dataset.raceStart !== 'grid') return;
          clearStartLights();
          schedulePass();
        });
      }
    }
    launchCar();
  }

  function countDown() {
    if (!canAnimate() || document.querySelector('dialog:modal')) return;
    introPending = false;
    const width = positionLane();
    if (!headerAvailable() || width < minimumGridWidth) return schedulePass();
    lane.dataset.raceStart = 'all-red';
    function bottomRow() {
      if (!canAnimate() || !headerAvailable()) return resetSchedule();
      lane.dataset.raceStart = 'bottom-red';
      timer = window.setTimeout(lightsOut,320);
    }
    function lightsOut() {
      if (!canAnimate() || !headerAvailable()) return resetSchedule();
      lane.dataset.raceStart = 'lights-out';
      // Let the lead drivers react to the signal before entering the visible lane.
      timer = window.setTimeout(() => {
        if (!canAnimate() || !headerAvailable()) return resetSchedule();
        releaseGrid(lane.clientWidth);
      },200);
    }
    timer = window.setTimeout(bottomRow,550);
  }

  function schedulePass() {
    if (!canAnimate()) return;
    if (introPending) {
      timer = window.setTimeout(countDown,7000);
      return;
    }
    timer = window.setTimeout(() => {
      if (!canAnimate()) return;
      driveAcrossHeader();
      schedulePass();
    },randomBetween(minimumDelay,maximumDelay));
  }

  function resetSchedule() {
    window.clearTimeout(timer);
    for (const movement of activePasses) movement.cancel();
    clearStartLights();
    schedulePass();
  }

  document.addEventListener('visibilitychange',resetSchedule);
  document.addEventListener('close',() => {
    if (introPending && headerAvailable()) resetSchedule();
  },true);
  reducedMotion.addEventListener('change',resetSchedule);
  const layoutObserver = new ResizeObserver(() => {
    const stage = lane.dataset.raceStart;
    if (!stage && !activePasses.size) return;
    const previousWidth = lane.style.width;
    const width = positionLane();
    const awaitingGrid = stage && stage !== 'grid';
    if (awaitingGrid ? width < minimumGridWidth : lane.style.width !== previousWidth) resetSchedule();
  });
  for (const control of [header,brand,lmuNav,evoNav,zoom,...statusControls.children]) layoutObserver.observe(control);
  schedulePass();
  return {
    reset:resetSchedule,
    start() {
      introPending = !reducedMotion.matches;
      resetSchedule();
    }
  };
}
const headerCarAnimation = initHeaderCarAnimation();

favouriteSessionsFilter.onclick = () => {
  const enabled = !showFavouriteSessions();
  favouriteSessionsFilter.setAttribute('aria-pressed',String(enabled));
  if (enabled) setCompatibleReferencesOnly(false);
  for (const select of $('recent-session-filters').querySelectorAll('select')) {
    if (enabled) select.value = '';
    select.disabled = enabled;
  }
  renderLibrary({resetRecentSessions:true});
};
$('recent-session-filters').addEventListener('change', event => {
  if (event.target instanceof HTMLSelectElement) renderLibrary({resetRecentSessions:true});
});
$('ignore-zero-lap-sessions').onchange = ({target}) => {
  save({ignoreZeroLapSessions:target.checked});
  renderLibrary({resetRecentSessions:true});
  if (isEvoWorkspace()) renderEvoLibrary();
};
$('imported-lap-filters').addEventListener('change', renderComparisonLaps);
$('reset-imported-lap-filters').onclick = () => {
  setCompatibleReferencesOnly(false);
  for (const select of $('imported-lap-filters').querySelectorAll('select')) select.value = '';
  renderLibrary();
};
$('reset-library-filters').onclick = () => {
  favouriteSessionsFilter.setAttribute('aria-pressed','false');
  setCompatibleReferencesOnly(false);
  for (const select of $('recent-session-filters').querySelectorAll('select')) {
    select.disabled = false;
    select.value = '';
  }
  renderLibrary({resetRecentSessions:true});
};
$('interface-colour').addEventListener('input', event => {
  settings.interfaceColourMode = 'custom';
  settings.interfaceColour = event.target.value;
  applyAppearance();
});
$('interface-colour').addEventListener('change', event => {
  save({interfaceColourMode:'custom',interfaceColour:event.target.value});
  applyAppearance();
});
$('interface-background-colour').addEventListener('input', event => {
  settings.interfaceBackgroundColour = event.target.value;
  applyAppearance();
});
$('interface-background-colour').addEventListener('change', event => {
  save({interfaceBackgroundColour:event.target.value});
  applyAppearance();
});
$('graph-background-colour').addEventListener('input', event => {
  settings.graphBackgroundColour = event.target.value;
  applyAppearance();
});
$('graph-background-colour').addEventListener('change', event => {
  save({graphBackgroundColour:event.target.value});
  applyAppearance();
});
function refreshTheme() {
  applyAppearance();
  interfaceColourFields();
  $('interface-background-colour').value = backgroundColour(settings.interfaceBackgroundColour,defaultInterfaceBackgroundColour);
  $('graph-background-colour').value = backgroundColour(settings.graphBackgroundColour,defaultGraphBackgroundColour);
  renderSessionSummary();
  if (ready) {
    const column = graphScrollContainer();
    const scrollTop = column.scrollTop;
    buildCharts();
    column.scrollTop = scrollTop;
  }
}
$('reset-interface-colours').onclick = () => {
  const profile = settings.activeColourProfile;
  const patch = typeof profile === 'string' ? colourPresetPatch(profile) : profile && colourSettingsPatch(profile);
  if (!patch) return;
  save(patch);
  refreshTheme();
};
$('text-scale').addEventListener('input', event => {
  $('text-scale-value').value = event.target.valueAsNumber + '%';
});
$('text-scale').addEventListener('change', event => {
  save({textScalePercent:event.target.valueAsNumber});
  applyAppearance();
});
$('telemetry-graph-scroll-speed').onchange = event => {
  save({telemetryGraphScrollPercent:Number(event.target.value)});
};
$('session-row-action').onchange = event => {
  save({sessionRowAction:event.target.value});
  if (view === 'library') renderLibrary();
  if (document.documentElement.hasAttribute('data-active-evo')) renderEvoLibrary();
};
const backgroundActivityDescriptions = {
  off:'Syncs and checks for updates while Total Telemetry is in focus. Live announcements and controller reports are off.',
  'driving-aware':'With Live Monitoring on, Total Telemetry pauses automatic syncing and update checks while you drive.'
};

function showBackgroundActivityDescription(select) {
  $(select.getAttribute('aria-describedby')).textContent = backgroundActivityDescriptions[select.value];
}

function setBackgroundActivitySelect(select) {
  select.querySelector('[value="driving-aware"]').hidden = settings.simTelemetryBetaAvailable !== true;
  select.value = settings.simTelemetryBetaAvailable ? settings.backgroundActivityMode ?? 'off' : 'off';
  showBackgroundActivityDescription(select);
}

$('welcome-background-activity').onchange = ({target}) => showBackgroundActivityDescription(target);
$('live-monitoring-enabled').onchange = ({target}) =>
  setBackgroundActivityMode(target.checked ? 'driving-aware' : 'off');
$('performance-live-monitoring').onclick = openLiveMonitoringSettings;

function setBackgroundActivityMode(mode) {
  save({backgroundActivityMode:mode});
  syncSimTelemetryOptions();
  if (mode === 'driving-aware') {
    void refreshSimTelemetryOutputs();
    if (liveEngineerEnabled() || announcementVoice() !== 'scottish') void prepareAnnouncementVoice();
  } else {
    liveEngineerSnapshots.clear();
    liveEngineerLastLaps.clear();
    liveEngineerLastSpokenLaps.clear();
    liveEngineerSessionTimes.clear();
    simTelemetrySpeechRequest++;
    simTelemetrySpeechPending = false;
    simTelemetryVoice?.pause();
    simTelemetryVoice = undefined;
  }
  renderServerStatus();
  if (workTimersStarted) scheduleWorkTimers();
}
const communityRecordOptionsPanel = $('live-lap-options');
const communityRecordOption = id => communityRecordOptionsPanel.querySelector('#' + id);
for (const [id,key] of [
  ['sim-telemetry-close-to-tray','simTelemetryCloseToTray'],
  ['live-engineer-full-names','liveEngineerFullNames'],
  ['mute-community-records-during-races','muteCommunityRecordsDuringRaces'],
  ['sim-telemetry-focus-window','simTelemetryFocusWindow']
]) {
  const control = communityRecordOption(id) ?? $(id);
  control.onchange = event => {
    save({[key]:event.target.checked});
    if (key === 'muteCommunityRecordsDuringRaces') applyCommunityRecordRaceMute();
    syncSimTelemetryOptions();
  };
}
let liveMonitoringState;
function updateLiveMonitoringStatus(watching = settings.backgroundActivityMode === 'driving-aware') {
  const monitoring = $('announcements-monitoring-status');
  const games = ['lmu','evo'].filter(gameEnabled);
  const gameStates = games.map(game => $('sim-telemetry-'+game+'-row').dataset.state);
  const gameRunning = gameStates.some(state => state && state !== 'closed');
  const canReadGame = gameStates.some(state => ['garage','pits','driving','finished'].includes(state));
  const waitingFor = games.map(game => game === 'lmu' ? 'LMU' : 'AC EVO').join(' or ') || 'a game';
  const activity = {
    unavailable:['unavailable','Live Monitoring is unavailable.'],
    driving:['enabled','Driving. Automatic syncing and update checks are paused.'],
    checking:['enabled','Checking for a finished recording.']
  }[liveMonitoringState];
  const [state,message] = !watching ? ['off','Turn on Live Monitoring to hear announcements.'] : activity ??
    (canReadGame ? ['enabled','Receiving live game data.'] :
      ['waiting',gameRunning ? 'Waiting for live game data.' : 'Waiting for ' + waitingFor + '.']);
  monitoring.dataset.state = state;
  if (monitoring.textContent !== message) monitoring.textContent = message;
  popoutWindows.get('events')?.document.querySelector('.live-event-catalogue')?.refreshSetupStatus?.();
  $('live-monitoring-enabled').checked = watching;
  $('background-activity-help').textContent = backgroundActivityDescriptions[watching ? 'driving-aware' : 'off'];
  $('performance-live-monitoring').hidden = settings.simTelemetryBetaAvailable !== true;
}

$('live-lap-options-button').onclick = () => {
  syncSimTelemetryOptions();
  if (!communityRecordOptionsPanel.open) communityRecordOptionsPanel.showModal();
};
communityRecordOption('close-community-record-options').onclick = () => communityRecordOptionsPanel.close();
communityRecordOption('record-options-community-sharing').onclick = () => {
  communityRecordOptionsPanel.close();
  $('settings-tab-sharing').click();
  $('share-track-records').focus();
};

function syncSimTelemetryOptions() {
  const watching = settings.backgroundActivityMode === 'driving-aware';
  syncNewTelemetryOptions();
  const announcementsEnabled = settings.communityRecordAnnouncements !== false;
  const engineerEnabled = settings.liveEngineerFeedbackEnabled === true;
  $('live-announcements-enabled').checked = announcementsEnabled;
  $('sim-telemetry-announcement').checked = settings.simTelemetryAnnouncement === true;
  $('live-engineer-feedback-enabled').checked = engineerEnabled;
  communityRecordOption('live-engineer-options').disabled = !watching || !announcementsEnabled;
  communityRecordOption('mute-community-records-during-races').checked = settings.muteCommunityRecordsDuringRaces === true;
  const disabledRecords = communityRecordOption('community-record-options-disabled');
  disabledRecords.hidden = watching && announcementsEnabled;
  disabledRecords.textContent = !watching ? 'Turn on Live Monitoring to use record announcements.' :
    'Enable Live Community Record Announcements in Live Information to change these options.';
  $('sim-telemetry-audio').disabled = !watching || (!announcementsEnabled && !engineerEnabled && settings.simTelemetryAnnouncement !== true);
  updateLiveMonitoringStatus(watching);
  const evoLiveSharingAvailable = gameEnabled('evo') && settings.simTelemetryBetaAvailable === true;
  communityRecordOption('community-record-sharing-link').hidden = !evoLiveSharingAvailable;
  $('sim-telemetry-status-panel').hidden = !watching;
  $('settings-system-window').hidden = settings.simTelemetryBetaAvailable !== true;
  $('sim-telemetry-close-to-tray').disabled = !watching;
  $('sim-telemetry-tray-help').textContent = watching
    ? 'Close the window and keep Total Telemetry running in the system tray.'
    : 'Enable Live Monitoring in Live Information to use this setting.';
}

const engineerControllerActions = [
  ['range','Fuel or VE Range'],
  ['gaps','Race Gaps'],
  ['laps-left','Estimated Laps Left'],
  ['usage-leader','Compare Usage to Class Leader (LMU)'],
  ['usage-ahead','Gap and Usage to Car Ahead in Class (LMU)'],
  ['usage-behind','Gap and Usage to Car Behind in Class (LMU)'],
  ['damage','Damage Report'],
  ['engine-temperatures','Engine Temperatures'],
  ['braking-temperatures','Last Heavy Braking Temperatures'],
  ['session-clock','Session Time and Local Clock'],['last-usage','Last-Lap Usage'],
  ['sector-toggle','Toggle Sector Reporting'],['lap-toggle','Toggle Lap Reporting'],['tyre-wear','Tyre Wear'],['tyre-temperatures','Tyre Temperatures']
];
const engineerControllerPanel = $('engineer-controller-section');
const controllerBindingElement = id => engineerControllerPanel.querySelector('#' + id);
let engineerControllerCapturing = false;
let engineerControllerCaptureRequest = 0;

function engineerControllerInputName({name,button,label}) {
  const directions = ['Up','Up Right','Right','Down Right','Down','Down Left','Left','Up Left'];
  const physical = name + ' · ' + (button <= 32 ? 'Button ' + button : 'POV ' + directions[button - 33]);
  return label ? label + ' · ' + physical : physical;
}

function saveEngineerControllerBindings(bindings) {
  settings.engineerControllerButtonNames = rememberControllerButtonNames(settings.engineerControllerButtonNames,
    [...(settings.engineerControllerBindings ?? []),...bindings]);
  save({engineerControllerBindings:bindings});
}

function renderEngineerControllerBindings() {
  const bindings = settings.engineerControllerBindings ?? [];
  const table = controllerBindingElement('engineer-controller-table');
  table.hidden = bindings.length === 0;
  const rows = controllerBindingElement('engineer-controller-rows');
  rows.replaceChildren(...bindings.map(binding => {
    const name = engineerControllerInputName(binding);
    const row = node('tr');
    row.dataset.input = controllerButtonKey(binding);
    const inputCell = node('td');
    const nickname = node('input');
    nickname.type = 'text';
    nickname.maxLength = 40;
    nickname.placeholder = 'Optional button name';
    nickname.value = binding.label ?? '';
    nickname.setAttribute('aria-label','Name for ' + name);
    nickname.onchange = () => {
      nickname.value = nickname.value.trim();
      saveEngineerControllerBindings((settings.engineerControllerBindings ?? []).map(item =>
        item.device === binding.device && item.button === binding.button ? {...item,label:nickname.value} : item));
    };
    nickname.onkeydown = event => { if (event.key === 'Enter') nickname.blur(); };
    inputCell.append(node('div',engineerControllerInputName({...binding,label:''})),nickname);
    row.append(inputCell);
    for (const [field,label] of [['single','Single Press'],['double','Double Tap']]) {
      const cell = node('td');
      const select = node('select');
      select.setAttribute('aria-label',label + ' for ' + name);
      if (field === 'double' || !binding.single) {
        option(select,'None','');
        select.options[0].disabled = !binding.single;
      }
      for (const [value,title] of engineerControllerActions) option(select,title,value);
      select.value = binding[field];
      select.onchange = () => {
        saveEngineerControllerBindings((settings.engineerControllerBindings ?? []).map(item =>
          item.device === binding.device && item.button === binding.button
            ? {...item,[field]:select.value} : item));
        if (field === 'single' && !binding.single) {
          row.querySelector('select[aria-label^="Double Tap"]').options[0].disabled = false;
        }
      };
      cell.append(select);
      row.append(cell);
    }
    const cell = node('td');
    const remove = node('button','Remove','button-secondary');
    remove.type = 'button';
    remove.setAttribute('aria-label','Remove ' + name);
    remove.onclick = () => {
      saveEngineerControllerBindings((settings.engineerControllerBindings ?? []).filter(item =>
        item.device !== binding.device || item.button !== binding.button));
      renderEngineerControllerBindings();
      controllerBindingElement('engineer-controller-add').focus();
    };
    cell.append(remove);
    row.append(cell);
    return row;
  }));
}

let engineerControllerCaptureAction = 'range';
async function setEngineerControllerCapture(armed, action = 'range') {
  const request = ++engineerControllerCaptureRequest;
  engineerControllerCapturing = armed;
  engineerControllerCaptureAction = action;
  controllerBindingElement('engineer-controller-add').textContent = armed ? 'Cancel Capture' : 'Add Binding';
  const title = engineerControllerActions.find(([value]) => value === action)?.[1];
  controllerBindingElement('engineer-controller-status').textContent = armed
    ? 'Binding ' + title + '. Press a button or move a POV hat on your wheel or controller.'
    : '';
  try {
    if (await lmu.captureEngineerController(armed) || request !== engineerControllerCaptureRequest) return;
  } catch {
    if (request !== engineerControllerCaptureRequest) return;
  }
  engineerControllerCapturing = false;
  controllerBindingElement('engineer-controller-add').textContent = 'Add Binding';
  controllerBindingElement('engineer-controller-status').textContent = 'Could not start controller capture.';
}

controllerBindingElement('engineer-controller-add').onclick = () => void setEngineerControllerCapture(!engineerControllerCapturing);
lmu.onEngineerControllerCapture?.(result => {
  if (!engineerControllerCapturing) return;
  engineerControllerCaptureRequest++;
  engineerControllerCapturing = false;
  controllerBindingElement('engineer-controller-add').textContent = 'Add Binding';
  const status = controllerBindingElement('engineer-controller-status');
  if (result.error) {
    status.textContent = result.error;
    return;
  }
  const bindings = settings.engineerControllerBindings ?? [];
  if (bindings.some(item => item.device === result.device && item.button === result.button)) {
    status.textContent = engineerControllerInputName(result) + ' is already bound.';
    return;
  }
  if (bindings.length >= 64) {
    status.textContent = 'Remove a binding before adding another.';
    return;
  }
  const label = settings.engineerControllerButtonNames?.[controllerButtonKey(result)];
  const binding = {device:result.device,name:result.name,button:result.button,label,
    single:engineerControllerCaptureAction,double:''};
  saveEngineerControllerBindings([...bindings,binding]);
  status.textContent = engineerControllerInputName(binding) + ' added.';
  renderEngineerControllerBindings();
  controllerBindingElement('engineer-controller-rows').lastElementChild?.querySelector('select')?.focus();
});

function engineerTemperatureSpeech(value) {
  if (!Number.isFinite(value)) return '';
  const imperial = usingImperial('temperature');
  return Math.round(imperial ? value * 1.8 + 32 : value) + ' degrees ' + (imperial ? 'Fahrenheit' : 'Celsius');
}

function engineerInformationSpeech(action,info) {
  const unavailable = 'I cannot give you that now.';
  info ??= {};
  const quantity = n => String(Math.round(n * 10) / 10);
  const laps = info.lapsLeft;
  const range = info.rangeLaps;
  switch (action) {
    case 'time-left': {
      if (!Number.isFinite(info.seconds)) return unavailable;
      if (info.seconds <= 0) return 'No time remaining.';
      if (info.seconds < 60) return 'Less than one minute remaining.';
      const totalMinutes = Math.floor(info.seconds / 60);
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      const duration = [];
      if (hours) duration.push(hours + (hours === 1 ? ' hour' : ' hours'));
      if (minutes) duration.push(minutes + (minutes === 1 ? ' minute' : ' minutes'));
      return duration.join(' and ') + ' remaining.';
    }
    case 'session-clock': {
      const now = new Date();
      const hour = now.getHours() % 12 || 12;
      const minute = now.getMinutes();
      const time = minute === 0 ? ' o clock' : (minute < 10 ? ' oh ' : ' ') + minute;
      const local = 'Local time, ' + hour + time + '.';
      return (Number.isFinite(info.seconds) ? engineerInformationSpeech('time-left',info) + ' ' : '') + local;
    }
    case 'lap-toggle':
      return info.lapReporting ? "I will report your lap times." : 'No more lap times.';
    case 'sector-toggle':
      return info.sectorReporting ? "I will report your sector times." : 'No more sector times.';
    case 'laps-left': {
      const whole = Math.ceil(laps);
      return Number.isFinite(whole) ? whole + (whole === 1 ? ' lap remaining.' : ' laps remaining.') : unavailable;
    }
    case 'range': {
      const whole = Math.floor(range);
      return Number.isFinite(whole) ? 'About ' + whole + (whole === 1 ? ' lap of ' : ' laps of ') + info.resource + ' left.' : unavailable;
    }
    case 'last-usage':
      return engineerUsageSpeech(info.lastUsage,info.resource) ? 'Last lap, ' + engineerUsageSpeech(info.lastUsage,info.resource) + '.' : unavailable;
    case 'tyre-temperatures':
      return engineerWorstTyre(info.tyreTemperatures,true,'hottest') || unavailable;
    case 'tyre-wear':
      return engineerWorstTyre(info.tyreLife,false) || unavailable;
    case 'gaps': {
      const gaps = [
        Number.isFinite(info.gapAhead) && 'Ahead, ' + quantity(info.gapAhead) + ' seconds.',
        Number.isFinite(info.gapBehind) && 'Behind, ' + quantity(info.gapBehind) + ' seconds.'
      ].filter(Boolean);
      return gaps.join(' ') || unavailable;
    }
    case 'engine-temperatures': {
      const {coolant,oil,overheating} = info.temperatures ?? {};
      const readings = [
        overheating && 'Engine overheating.',
        engineerTemperatureSpeech(coolant) && 'Coolant, ' + engineerTemperatureSpeech(coolant) + '.',
        engineerTemperatureSpeech(oil) && 'Oil, ' + engineerTemperatureSpeech(oil) + '.'
      ].filter(Boolean);
      return readings.join(' ') || unavailable;
    }
    case 'braking-temperatures': {
      const {front,rear} = info.brakingTemperatures ?? {};
      if (!Number.isFinite(front) || !Number.isFinite(rear)) return unavailable;
      return 'Last heavy braking zone. Front peak, ' + engineerTemperatureSpeech(front) +
        '. Rear peak, ' + engineerTemperatureSpeech(rear) + '.';
    }
    case 'damage': {
      const damage = info.damage;
      if (!damage) return unavailable;
      const parts = [];
      if (damage.overheating) parts.push('Engine overheating.');
      for (const corner of damage.detachedWheels ?? []) parts.push(corner + ' wheel detached.');
      for (const corner of damage.flatTyres ?? []) parts.push(corner + ' tyre is flat.');
      if (damage.rearWingDetached) parts.push('Rear wing detached.');
      for (const zone of damage.zones) {
        if (zone.percent !== undefined) parts.push(zone.location + ' damage, ' + zone.percent + ' percent.');
        else parts.push((zone.level === 2 ? 'Heavier' : 'Light') + ' damage, ' + zone.location + '.');
      }
      return parts.join(' ') || 'No damage reported.';
    }
    case 'usage-leader':
    case 'usage-ahead':
    case 'usage-behind': {
      const side = action.slice('usage-'.length);
      const target = side === 'leader' ? 'The class leader' : 'The car ' + side + ' in class';
      const comparison = info.usageComparison?.[side];
      if (comparison === 'leading') return 'You are leading your class.';
      if (comparison === 'last') return 'No car behind you in class.';
      const {gapSeconds,gapLaps,ownUsage,rivalUsage,resource} = comparison ?? {};
      const seconds = Number.isFinite(gapSeconds) ? Math.max(0.1,Number(quantity(gapSeconds))) : undefined;
      const gap = gapLaps ? gapLaps + (gapLaps === 1 ? ' lap' : ' laps') :
        seconds ? seconds + (seconds === 1 ? ' second' : ' seconds') : '';
      const report = gap ? 'Car ' + side + ' in class, ' + gap + '.' : '';
      const own = engineerUsageSpeech(ownUsage,resource);
      const rival = engineerUsageSpeech(rivalUsage,resource);
      const usage = own && rival ? 'Last lap, you used ' + own + '. ' + target + ' used ' + rival + '.' : '';
      return [report,usage || (report ? 'Usage unavailable.' : '')].filter(Boolean).join(' ') || unavailable;
    }
    default:
      return unavailable;
  }
}

for (const [id,key] of [
  ['live-announcements-enabled','communityRecordAnnouncements'],
  ['sim-telemetry-announcement','simTelemetryAnnouncement'],
  ['live-engineer-feedback-enabled','liveEngineerFeedbackEnabled']
]) {
  const control = $(id);
  control.onchange = ({target}) => {
    save({[key]:target.checked});
    if (target.checked && ['simTelemetryAnnouncement','communityRecordAnnouncements','liveEngineerFeedbackEnabled'].includes(key)) {
      void prepareAnnouncementVoice();
      if (key === 'communityRecordAnnouncements') {
        for (const game of liveEngineerStates.keys()) prepareLiveEngineerRecords(game);
      }
    }
    if (!target.checked && liveSpeechGroup === key) {
      simTelemetrySpeechRequest++;
      simTelemetrySpeechPending = false;
      simTelemetryVoice?.pause();
    }
    if (!target.checked && key === 'liveEngineerFeedbackEnabled') {
      clearTimeout(engineerAdjustmentTimer);
      pendingEngineerAdjustments.clear();
    }
    syncSimTelemetryOptions();
  };
}

const engineerTyreCorners = ['Left front','Right front','Left rear','Right rear'];
function engineerUsageSpeech(value,resource) {
  if (!Number.isFinite(value)) return '';
  const energy = resource === 'virtual energy';
  const amount = Math.round(value * (energy ? 1000 : 10)) / 10;
  return amount + (energy ? ' percent Virtual Energy' : amount === 1 ? ' litre of fuel' : ' litres of fuel');
}
function engineerWorstTyre(values,heat,label = 'hot') {
  if (values?.length !== 4 || !values.every(Number.isFinite)) return '';
  const value = heat ? Math.max(...values) : Math.min(...values);
  const corner = engineerTyreCorners[values.indexOf(value)];
  return heat ? corner + ' tyre ' + label + ', ' + engineerTemperatureSpeech(value) + '.' :
    corner + ' tyre, ' + Math.round(value * 100) + ' percent remaining.';
}
function engineerStintSpeech(kind,info) {
  const remaining = engineerInformationSpeech('time-left',info);
  const session = /^qualif/i.test(info.sessionType) ? 'Qualifying' : info.sessionType;
  return {
    'pit-exit-greeting':"Radio check. Ive got you.",
    'invalid-lap':"Lap invalidated.",
    'fuel-threshold':(info.resource === 'virtual energy' ? 'Virtual Energy' : 'Fuel') + ' critical. You might not reach the pits.',
    'race-laps':engineerInformationSpeech('laps-left',info),
    'race-range':engineerInformationSpeech('range',info),
    'overheat':'Engine overheating.',
    'tyre-flat':engineerInformationSpeech('damage',info),
    'battery-low':'State of charge below ten percent.',
    'engine-temp-warning':(info.key === 'oil' ? 'Oil' : 'Coolant') + ' temperature high, ' + engineerTemperatureSpeech(info.value) + '.',
    'brake-temp-warning':info.hot?.map(axle => (axle === 'front' ? 'Front' : 'Rear') + ' brake temperatures high.').join(' '),
    'brake-warmup':'Brakes up to temperature.',
    'tyre-warmup':'Tyres up to temperature.',
    'tyre-temp-warning':engineerWorstTyre(info.tyreTemperatures,true),
    'sector-time':'Sector ' + info.sector + ', ' + spokenLapTime(info.seconds * 1000) + '.',
    startup:session + '. ' + remaining,
    time:(info.halfway ? 'Halfway through the session. ' : '') + remaining,
    final:'This is your final lap.',
    fuel:'Pit this lap. You are almost out of fuel.',
    box:'Box, box, box.'
  }[kind];
}

lmu.onEngineerStintAnnouncement?.(({kind,info}) => {
  if (settings.backgroundActivityMode !== 'driving-aware' || settings.liveEngineerFeedbackEnabled !== true) return;
  const received = Date.now();
  const speech = kind === 'time' || kind === 'startup' ? () => engineerStintSpeech(kind,{
    ...info,seconds:Math.max(0,info.seconds - (Date.now() - received) / 1000)
  }) : engineerStintSpeech(kind,info);
  const id = ({startup:'startup-time',time:'time-reminders',final:'final-lap',fuel:'fuel-pit',box:'box-box'})[kind] ?? kind;
  if (speech) playLiveEvent(id,null,speech,true,'liveEngineerFeedbackEnabled');
});

lmu.onEngineerDamageAnnouncement?.(({damage}) => {
  if (settings.backgroundActivityMode !== 'driving-aware' || settings.liveEngineerFeedbackEnabled === false ||
      (settings.engineerDamageAnnouncements !== true && !damage.overheating)) return;
  playLiveEvent('damage-new',null,engineerInformationSpeech('damage',{damage}),true,'liveEngineerFeedbackEnabled');
});

const pendingEngineerAdjustments = new Map();
const engineerSpokenControls = new Map([
  ['T C one','T C'], ['T C two, cut','T C cut'], ['T C three, slip','T C slip'],
  ['Front brake bias','Brake bias']
]);
const engineerClickControls = new Set([
  'T C one','T C two, cut','T C three, slip','A B S','Motor map',
  'Front anti-roll bar','Rear anti-roll bar','Traction control','Traction control cut','Stability control',
  'Engine map','Energy deployment map','Differential power','Differential coast',
  'Front bump damping','Front rebound damping','Rear bump damping','Rear rebound damping','Performance mode'
]);

const engineerBrakeControls = new Set(['Front brake bias','Electronic brake balance','Brake migration']);
const brakeBiasPrecision = 10_000;
const brakeBiasReading = value => Math.round(Number.parseFloat(value) * brakeBiasPrecision);
let lastBrakeBiasStep, brakeBiasClickSize;

function countBrakeBiasClicks(delta,step) {
  if (!Number.isSafeInteger(step) || step <= 0) return;
  const clicks = Math.round(Math.abs(delta) / step);
  // Both the current setting and the learned step are rounded in the telemetry.
  const tolerance = Math.min(step / 4,clicks + 1);
  if (clicks > 0 && Math.abs(Math.abs(delta) - clicks * step) <= tolerance) return clicks;
}

function observeBrakeBiasChange(value,previous) {
  const magnitude = Math.abs(brakeBiasReading(value) - brakeBiasReading(previous));
  if (!Number.isSafeInteger(magnitude) || magnitude === 0) return;
  if (brakeBiasClickSize && !countBrakeBiasClicks(magnitude,brakeBiasClickSize)) brakeBiasClickSize = undefined;
  if (Math.abs(magnitude - lastBrakeBiasStep) <= 1 && (!brakeBiasClickSize || magnitude < brakeBiasClickSize - 1)) {
    brakeBiasClickSize = Math.round((magnitude + lastBrakeBiasStep) / 2);
  }
  lastBrakeBiasStep = magnitude;
}

function engineerAdjustmentSpeech(control,{value,starting,previous,step},mode) {
  const label = engineerSpokenControls.get(control) ?? control;
  if (control === 'Motor map' && (value === 'Race' || value === 'Safety Car')) return label + ', ' + value + '.';
  if (engineerBrakeControls.has(control)) {
    const baseline = mode === 'relative' ? starting ?? previous : previous;
    const bias = control === 'Front brake bias';
    const current = bias ? brakeBiasReading(value) : Number(value);
    if (bias && current === brakeBiasReading(starting)) return label + ', back at the starting position.';
    const delta = current - (bias ? brakeBiasReading(baseline) : Number(baseline));
    if (!Number.isFinite(delta)) return;
    if (delta === 0) return label + (bias ? ', back at the starting position.' : ', default setting.');
    const front = control === 'Brake migration' ? delta < 0 : delta > 0;
    const direction = front ? 'front' : 'rear';
    const clicks = bias ? countBrakeBiasClicks(delta,step) : Math.abs(delta);
    const amount = clicks === 1 ? ' one click' : Number.isSafeInteger(clicks) ? ' ' + clicks + ' clicks' : '';
    return label + ', ' + direction + amount + '.';
  }
  if (mode === 'relative' && starting !== undefined) {
    if (value === starting) return label + ', default setting.';
    const reading = /^(-?\d+(?:\.\d+)?)( percent)?$/;
    const current = reading.exec(value);
    const initial = reading.exec(starting);
    if (current && initial && current[2] === initial[2]) {
      const offset = Number(current[1]) - Number(initial[1]);
      const distance = Math.round(Math.abs(offset) * 100) / 100;
      if (distance) {
        const unit = current[2] ? ' percentage points' : engineerClickControls.has(control) ? ' clicks' : '';
        return label + ', ' + (offset > 0 ? 'up ' : 'down ') +
          (unit === ' clicks' && distance === 1 ? 'one click' : distance + unit) + '.';
      }
    }
  }
  return label + ', ' + value + '.';
}

let engineerAdjustmentTimer, engineerAdjustmentGame, engineerAdjustmentExpires;

function flushEngineerAdjustments() {
  if (settings.backgroundActivityMode !== 'driving-aware' || settings.liveEngineerFeedbackEnabled === false ||
      settings.engineerAdjustmentAnnouncements !== true || liveEngineerStates.get(engineerAdjustmentGame) !== 'driving' ||
      Date.now() >= engineerAdjustmentExpires) {
    pendingEngineerAdjustments.clear();
    return;
  }
  const grouped = new Map();
  for (const [control,change] of pendingEngineerAdjustments) {
    const speech = engineerAdjustmentSpeech(control,{...change,step:brakeBiasClickSize},settings.engineerAdjustmentMode);
    if (!speech) continue;
    const id = liveAdjustmentEvent(control);
    grouped.set(id,(grouped.get(id) ?? '') + ' ' + speech);
  }
  pendingEngineerAdjustments.clear();
  const enabled = [...grouped].filter(([id]) => liveEventEnabled(id) && liveEventPriority(id) !== 'Silent');
  enabled.sort(([a],[b]) => liveEventRanks.indexOf(liveEventPriority(a)) - liveEventRanks.indexOf(liveEventPriority(b)));
  if (enabled.length) playLiveEvent(enabled[0][0],null,enabled.map(([,text]) => text.trim()).join(' '),true,'liveEngineerFeedbackEnabled');
}

lmu.onEngineerAdjustmentAnnouncement?.(({game,changes,reset}) => {
  if (settings.backgroundActivityMode !== 'driving-aware' || settings.liveEngineerFeedbackEnabled === false ||
      settings.engineerAdjustmentAnnouncements !== true) return;
  if (reset || engineerAdjustmentGame !== game) {
    pendingEngineerAdjustments.clear();
    lastBrakeBiasStep = brakeBiasClickSize = undefined;
  }
  engineerAdjustmentGame = game;
  for (const {control,value,previous,starting} of changes) {
    if (control === 'Front brake bias') observeBrakeBiasChange(value,previous);
    const baseline = pendingEngineerAdjustments.get(control)?.previous ?? previous;
    if (value === baseline) pendingEngineerAdjustments.delete(control);
    else pendingEngineerAdjustments.set(control,{value,previous:baseline,starting});
  }
  clearTimeout(engineerAdjustmentTimer);
  engineerAdjustmentExpires = Date.now() + 6000;
  if (pendingEngineerAdjustments.size) engineerAdjustmentTimer = setTimeout(flushEngineerAdjustments,1100);
});

const engineerReadings = new Map();
lmu.onEngineerReading?.(({game,info}) => {
  if (info) engineerReadings.set(game,{info,at:Date.now()});
  else engineerReadings.delete(game);
});
let lapReportingOverride, controllerAudioAllowed = false;
lmu.onEngineerControllerContext?.(allowed => {
  controllerAudioAllowed = allowed === true;
  if (controllerAudioAllowed) return;
  if (playingLiveEvent?.controllerRequest) {
    simTelemetrySpeechRequest++;
    simTelemetrySpeechPending = false;
    simTelemetryVoice?.pause();
    playingLiveEvent = undefined;
  }
  flushLiveEventSpeech();
});
lmu.onEngineerControllerAction?.(({action,games,sectorReporting,lapReportingOverride:override}) => {
  lapReportingOverride = override;
  if (!action) return;
  if (action === 'lap-toggle' && override === false) liveEventSpeechQueue.delete('last-lap');
  if (action === 'sector-toggle' && !sectorReporting) liveEventSpeechQueue.delete('sector-time');
  if (settings.backgroundActivityMode !== 'driving-aware' || settings.liveEngineerFeedbackEnabled !== true) return;
  const requested = Date.now();
  playLiveEvent(liveEventRequests[action],null,() => {
    if (action === 'sector-toggle' || action === 'lap-toggle') {
      return engineerInformationSpeech(action,{sectorReporting,lapReporting:override});
    }
    const available = new Map(Date.now() - requested < 3500 ? games.map(({game,info}) => [game,info]) : []);
    for (const [game,reading] of engineerReadings) {
      if (Date.now() - reading.at < 3500 && liveEngineerStates.get(game) !== 'closed') available.set(game,reading.info);
    }
    const comparison = action.startsWith('usage-');
    if (comparison) return engineerInformationSpeech(action,available.get('lmu')?.state === 'driving' ? available.get('lmu') : undefined);
    const preferred = isEvoWorkspace() ? 'evo' : 'lmu';
    const other = preferred === 'evo' ? 'lmu' : 'evo';
    const info = [available.get(preferred),available.get(other)].find(entry => entry?.state === 'driving') ??
      available.get(preferred) ?? available.get(other);
    return engineerInformationSpeech(action,info);
  },true,'liveEngineerFeedbackEnabled',true);
});

async function refreshWindowsStartup(enabled) {
  const option = $('start-with-windows');
  if (settings.windowsStartupAvailable !== true || option.disabled) return;
  const status = $('windows-startup-status');
  option.disabled = true;
  setStatus(status,'');
  try {
    const checked = await lmu.windowsStartup(enabled);
    option.checked = checked === true;
    if (typeof enabled === 'boolean' && checked !== enabled) {
      setStatus(status,'Windows did not apply the startup setting.',{error:true});
    }
  } catch {
    if (typeof enabled === 'boolean') option.checked = !enabled;
    setStatus(status,'Could not read or change the Windows startup setting.',{error:true});
  } finally {
    option.disabled = false;
  }
}
$('start-with-windows').onchange = event => void refreshWindowsStartup(event.target.checked);

function isEvoWorkspace() {
  return document.documentElement.hasAttribute('data-active-evo');
}
function gameEnabled(game) {
  return (settings.enabledGames ?? ['lmu']).includes(game);
}
const lastUsedGameKey = 'last-used-game';
function rememberGame(game) {
  try { localStorage.setItem(lastUsedGameKey,game); } catch {}
}
function launchDestination() {
  if (settings.launchGame === 'last-used') {
    let game;
    try { game = localStorage.getItem(lastUsedGameKey); } catch {}
    if (gameEnabled(game)) return {game,page:'sessions'};
  }
  if (gameEnabled(settings.launchGame)) {
    return {game:settings.launchGame,page:settings.launchPage === 'schedule' ? 'schedule' : 'sessions'};
  }
  return {game:gameEnabled('lmu') ? 'lmu' : 'evo',page:'sessions'};
}
const sharedEvoViews = new Set(['records','trophies','setups']);
const gameCornerTimeLossOpen = {};
let evoLocalRecords = [];
let evoSharedRecords = [];
let evoTrophySnapshot;
let evoRecordsRequest;
let evoRecordsError = '';
let evoRecordsAfter = 0;

function evoTelemetryRecordKey(track,layout,car,driver,time) {
  const dimensions = [track,layout,car,driver].map(value => String(value ?? '').trim().toLowerCase());
  return JSON.stringify([...dimensions,Math.round(time*1000)]);
}

function indexEvoRecordTelemetry() {
  const results = evoEntries.filter(entry => entry.kind === 'results');
  const exact = new Map(), linked = new Map();
  for (const recording of evoEntries) {
    if (recording.kind !== 'recording') continue;
    const archive = recording.communityId || recording.singleLapArchive;
    const result = archive ? null : evoMatchingResult(recording,results);
    const entrants = result ? evoRecordingEntrants(recording,result) : [];
    const entrant = entrants.length === 1 ? entrants[0] : undefined;
    const driver = archive ? recording.driver : evoDriverName(entrant);
    if (!driver) continue;
    recording.intervals.forEach(([start,end],lapId) => {
      if (!lapId && !archive) return;
      const key = evoTelemetryRecordKey(recording.track,recording.layout || recording.track,recording.car,driver,end-start);
      exact.set(key,{recording,lapId});
    });
    const officialTime = evoResultSeconds(entrant?.best_lap);
    if (!(officialTime > 0)) continue;
    const session = evoViewerSession(recording);
    const lapId = evoPreferredSegment(session);
    if (!lapId) continue;
    const key = evoTelemetryRecordKey(result.track,result.layout || result.track,recording.car,driver,officialTime);
    linked.set(key,linked.has(key) ? null : {recording,lapId,recordedTime:session.laps[lapId].time});
  }
  return {exact,linked};
}

function evoRecordCandidate(record) {
  const session = {...record,model:record.car,trackName:record.track,trackLayout:record.layout};
  return {session,dimensions:recordDimensions(session),
    bestLap:{time:record.time,sectors:record.sectors,validity:record.validity}};
}

async function refreshEvoRecords(force = false) {
  if (!gameEnabled('evo')) return;
  if (evoRecordsRequest) return evoRecordsRequest;
  const connection = friendConnectionGeneration;
  const driver = settings.evoDriver;
  const request = (async () => {
    try {
      const local = await lmu.evoLocalTrackRecords(evoTrophySnapshot?.generation === connection ? evoTrophySnapshot.minimumRecordedDate : undefined);
      if (!gameEnabled('evo') || connection !== friendConnectionGeneration || driver !== settings.evoDriver) return;
      evoLocalRecords = local.sort((a,b) => b.recorded.localeCompare(a.recorded));
      if (isEvoWorkspace()) refreshRecordsFromScan();
      if (!force && evoTrophySnapshot?.generation === connection && Date.now() < evoRecordsAfter) {
        if (isEvoWorkspace() && view === 'trophies') showTrophyStandings(evoTrophySnapshot);
        return;
      }
      if (!automaticBackgroundWorkAllowed()) return;
      const {records,minimumRecordedDate} = await lmu.syncEvoTrackRecords();
      const eligibleLocal = await lmu.evoLocalTrackRecords(minimumRecordedDate);
      if (!gameEnabled('evo') || connection !== friendConnectionGeneration || driver !== settings.evoDriver) return;
      evoLocalRecords = eligibleLocal.sort((a,b) => b.recorded.localeCompare(a.recorded));
      evoRecordsError = '';
      evoRecordsAfter = Date.now() + 30_000;
      evoSharedRecords = records;
      const ownKey = normaliseDriverName(settings.evoDriver);
      const {activityContests,...standings} = calculateTrophyStandings(records,ownKey);
      evoTrophySnapshot = {generation:connection,minimumRecordedDate,ownKey,...standings,activityContests,
        ownSharedRecords:records.filter(record => ownKey && normaliseDriverName(record.driver) === ownKey),
        activity:updateTrophyActivity(activityContests,'evo',minimumRecordedDate ?? '')};
      if (isEvoWorkspace() && view === 'trophies') {
        $('trophy-status').hidden = true;
        showTrophyStandings(evoTrophySnapshot);
      }
    } catch (error) {
      if (!gameEnabled('evo') || connection !== friendConnectionGeneration || driver !== settings.evoDriver) return;
      evoRecordsError = requestErrorText(error);
      if (isEvoWorkspace() && view === 'trophies' && !activeTrophySnapshot()) {
        $('trophy-content').hidden = true;
        $('trophy-activity-scroll').hidden = true;
        $('trophy-status').textContent = evoRecordsError;
        $('trophy-status').hidden = false;
      }
    }
    if (isEvoWorkspace()) refreshRecordsFromScan();
  })();
  evoRecordsRequest = request;
  try { await request; }
  finally {
    if (evoRecordsRequest === request) evoRecordsRequest = undefined;
    if (driver !== settings.evoDriver) void refreshEvoRecords(true);
  }
}

const gameControls = {lmu:$('enable-lmu'),evo:$('enable-evo')};
const launchGameControl = $('launch-game');
let savingGamePreferences = false;

function updateGameSettings() {
  for (const [game, control] of Object.entries(gameControls)) {
    control.checked = gameEnabled(game);
    control.disabled = savingGamePreferences || (control.checked && !gameEnabled(game === 'lmu' ? 'evo' : 'lmu'));
  }
  for (const option of launchGameControl.options) {
    const [game] = option.value.split(':');
    option.disabled = game !== 'last-used' && !gameEnabled(game);
  }
  const {game,page} = launchDestination();
  launchGameControl.disabled = savingGamePreferences;
  launchGameControl.value = settings.launchGame === 'last-used' ? 'last-used:sessions' : game + ':' + page;
}

function updateGameSelector({startup = false} = {}) {
  const lmuEnabled = gameEnabled('lmu');
  const evoEnabled = gameEnabled('evo');
  const both = lmuEnabled && evoEnabled;
  $('game-selector').hidden = !both;
  if (!both) $('game-selector').open = false;
  const logo = $('single-game-logo');
  logo.hidden = both;
  logo.src = lmuEnabled ? 'lmu-game-logo.png' : 'evo-game-logo.svg';
  logo.alt = lmuEnabled ? 'Le Mans Ultimate' : 'Assetto Corsa EVO';
  $('settings-games').hidden = settings.evoBetaBuild !== true;
  for (const [id, enabled] of [['settings-tab-folders',lmuEnabled],['settings-tab-evo',evoEnabled]]) {
    const tab = $(id);
    if (!enabled && tab.getAttribute('aria-selected') === 'true') $('settings-tab-system').click();
    tab.hidden = !enabled;
  }
  updateGameSettings();
  if (startup) {
    const {game,page} = launchDestination();
    rememberGame(game);
    if (game === 'evo') {
      selectGame(true);
      if (page === 'schedule') showEvoTab('schedule');
    } else if (page === 'schedule') openSchedule();
  } else if (!gameEnabled(isEvoWorkspace() ? 'evo' : 'lmu')) {
    selectGame(evoEnabled);
  }
}

async function saveGamePreferences(change) {
  if (savingGamePreferences) return;
  const lmuEnabled = gameEnabled('lmu');
  const evoEnabled = gameEnabled('evo');
  savingGamePreferences = true;
  updateGameSettings();
  try {
    const saved = await lmu.save(change);
    settings.enabledGames = saved.enabledGames;
    settings.launchGame = saved.launchGame;
    settings.launchPage = saved.launchPage;
    if (!gameEnabled('lmu')) {
      pendingTelemetry.clear();
      scannedTelemetryFolder = undefined;
    }
    if (!gameEnabled('evo')) {
      pendingEvoTelemetry.clear();
      evoScanFolder = undefined;
    }
    updateGameSelector();
    if (!lmuEnabled && gameEnabled('lmu')) void scan();
    if (!evoEnabled && gameEnabled('evo')) void refreshEvoFolder();
  } catch (error) {
    notifySystem(requestErrorText(error),{error:true});
  } finally {
    savingGamePreferences = false;
    updateGameSettings();
  }
}
for (const control of Object.values(gameControls)) {
  control.onchange = () => {
    const games = Object.keys(gameControls).filter(game => gameControls[game].checked);
    if (games.length) void saveGamePreferences({enabledGames:games});
    else updateGameSettings();
  };
}
launchGameControl.onchange = () => {
  const [launchGame,launchPage] = launchGameControl.value.split(':');
  void saveGamePreferences({launchGame,launchPage});
};

function selectGame(evo, {restore = true} = {}) {
  if (!gameEnabled(evo ? 'evo' : 'lmu')) return;
  const root = document.documentElement;
  const changed = root.hasAttribute('data-active-evo') !== evo;
  if (changed) {
    const from = evo ? 'lmu' : 'evo';
    const to = evo ? 'evo' : 'lmu';
    notifiedRecord = undefined;
    $('record-each-car').checked = gameRecordFilters[to].eachCar === true;
    for (const field of [...recordFields.map(([key]) => key),'driver']) {
      const picker = $('record-'+field);
      const value = gameRecordFilters[to][field] ?? '';
      gameRecordFilters[from][field] = picker.value;
      if (value && ![...picker.options].some(option => option.value === value)) {
        picker.replaceChildren(new Option(value,value));
      }
      picker.value = value;
    }
    gameCornerTimeLossOpen[evo ? 'lmu' : 'evo'] = cornerTimeLossOpen;
    segmentTimeLossOpen = false;
    setupGames[evo ? 'lmu' : 'evo'] = {setupLibrary,loadedSetup,comparisonSetup};
    ({setupLibrary,loadedSetup,comparisonSetup} = setupGames[evo ? 'evo' : 'lmu']);
    if (evo) {
      lmuViewerSelection = {session:selected,lap,view,event:eventRace.event,
        reference:{path:referenceSessionPath,lapId:referenceSessionLapId}};
    } else if (selected?.evoId) {
      evoLapId = lap?.id;
      evoViewerReference = {path:referenceSessionPath,lapId:referenceSessionLapId};
    }
    referenceSessionPath = referenceSessionLapId = undefined;
    resetLoadedTelemetry();
    clearEventResults();
  }
  root.toggleAttribute('data-active-evo',evo);
  rememberGame(evo ? 'evo' : 'lmu');
  showRecordShareMode();
  if (changed) {
    cornerTimeLossOpen = gameCornerTimeLossOpen[evo ? 'evo' : 'lmu'] ?? (viewChannelSetting('cornerTimeLossOpen') !== false);
    enabled = new Set(viewChannelSetting('enabled') || activeChannelPresets().Driving);
    populatePresets('presets','');
    populatePresets('graphPresets','');
  }
  root.toggleAttribute('data-evo-telemetry',evo && evoCurrentTab === 'telemetry');
  root.toggleAttribute('data-evo-shared-view',evo && sharedEvoViews.has(evoCurrentTab));
  if (!evo) root.removeAttribute('data-evo-results-empty');
  else syncResultsView();
  $('evo-workspace').hidden = !evo;
  $('evo-tabs').hidden = !evo;
  const image = $('active-game-logo');
  image.src = evo ? 'evo-game-logo.svg' : 'lmu-game-logo.png';
  image.alt = evo ? 'Assetto Corsa EVO' : 'Le Mans Ultimate';
  $('switch-lmu').setAttribute('aria-pressed',String(!evo));
  $('switch-evo').setAttribute('aria-pressed',String(evo));
  $('game-selector').open = false;
  if (changed) {
    finishCommunityList();
    communityScroll.disconnect();
    communityQuery = {};
    communityTarget = undefined;
    communityFilters.reset();
    const tab = $(evo ? 'browse-evo-community-laps' : 'browse-community-laps');
    (evo ? $('evo-sessions') : communityPanelHome).append(communityPanel);
    (evo ? $('evo-library-content') : $('library').querySelector('.library-content')).append($('results-distance'));
    renderResultsDistance();
    communityPanel.setAttribute('aria-labelledby',tab.id);
    communityPanel.hidden = tab.getAttribute('aria-selected') !== 'true';
    if (!communityPanel.hidden) void loadCommunityPage(1);
    renderSetups();
    renderSetupLibrary();
  }
  if (evo) {
    if (changed && ['sessions','results'].includes(evoCurrentTab)) showEvoTab(evoCurrentTab);
    if (changed && evoCurrentTab === 'telemetry') {
      if (restore && evoLoadedRecording) void restoreEvoRecording();
      else setView('viewer');
    }
    if (changed && sharedEvoViews.has(evoCurrentTab)) {
      showEvoTab(evoCurrentTab);
    }
    void refreshEvoFolder();
  } else if (changed) {
    const previous = lmuViewerSelection;
    lmuViewerSelection = undefined;
    if (restore && previous?.session) {
      void openSession(previous.session,previous.lap,undefined,previous.reference,{initialView:previous.view});
    } else {
      setView(previous?.view || 'library');
      if (restore && previous?.event) void loadEventResults(previous.event);
    }
  } else scheduleRender();
  syncScheduleView();
}
$('game-selector').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !$('game-selector').open) return;
  event.stopPropagation();
  $('game-selector').open = false;
  $('game-selector').querySelector('summary').focus();
});
document.addEventListener('pointerdown', event => {
  if (!$('game-selector').contains(event.target)) $('game-selector').open = false;
});
$('switch-lmu').onclick = () => selectGame(false);
$('switch-evo').onclick = () => selectGame(true);
let evoEntries = [];
let evoCurrentTab = 'sessions';
let evoLapId;
let evoViewerReference;
let evoPreloadedTelemetry;
let lmuViewerSelection;
let evoLoadedRecording = null;
let evoResultId = null;
let evoChartRequest = 0;
let evoScanFolder;
let detectedEvoFolders;
const seenEvoTelemetryPaths = new Set();
const seenEvoTelemetryIds = new Set();
const pendingEvoTelemetry = new Map();

function showEvoTab(tab, {focus = true} = {}) {
  evoCurrentTab = tab;
  if (tab !== 'telemetry') stop();
  document.documentElement.toggleAttribute('data-evo-telemetry',tab === 'telemetry');
  document.documentElement.toggleAttribute('data-evo-shared-view',sharedEvoViews.has(tab));
  const activePanel = document.activeElement?.closest('#evo-sessions,#evo-results,#evo-setups,#viewer,#viewer-empty');
  for (const button of $('evo-tabs').querySelectorAll('button')) {
    const selected = button.dataset.evoTab === tab;
    button.setAttribute('aria-pressed', String(selected));
    button.classList.toggle('active',selected);
    if (button.dataset.evoTab !== 'telemetry' && !sharedEvoViews.has(button.dataset.evoTab)) {
      $('evo-'+button.dataset.evoTab).hidden = !selected;
    }
    if (focus && selected && activePanel && activePanel.id !== 'evo-'+tab) button.focus();
  }
  if (tab === 'telemetry') {
    if (selected?.evoId || !evoLoadedRecording) setView('viewer');
    else void restoreEvoRecording();
  }
  if (tab === 'results') setView('event-results');
  if (sharedEvoViews.has(tab)) setView(tab);
  if (tab === 'trophies') {
    const snapshot = activeTrophySnapshot();
    if (snapshot) showTrophyStandings(snapshot);
    else {
      $('trophy-content').hidden = true;
      $('trophy-activity-scroll').hidden = true;
      $('trophy-status').hidden = true;
    }
  }
  syncResultsView();
  if (tab === 'setups' && view === 'setups') void setupFileAction('library');
  syncScheduleView();
}
for (const button of $('evo-tabs').querySelectorAll('button')) {
  button.onclick = button.dataset.evoTab === 'sessions' ? showMySessions : () => showEvoTab(button.dataset.evoTab);
}
function evoDate(value) {
  const time = new Date(value);
  return Number.isFinite(+time) ? time.toLocaleString([], {dateStyle:'medium',timeStyle:'short'}) : '';
}
function evoAction(label, handler) {
  const button = node('button', label);
  button.type = 'button';
  button.onclick = handler;
  return button;
}
function evoRecordingEntrants(recording, result) {
  const driver = normaliseDriverName(recording.driver || settings.evoDriver);
  return result.drivers.filter(row => carNameKey(row.car_name) === carNameKey(recording.car)
    && (!driver || normaliseDriverName(evoDriverName(row)) === driver));
}

function evoMatchingResultCandidate(recording, results) {
  const start = Date.parse(recording.recorded);
  if (recording.communityId || recording.singleLapArchive || !Number.isFinite(start) || !recording.track || !recording.car || !recording.layout) return null;
  const end = start + Math.max(0,recording.duration || 0) * 1000;
  const lapTimes = recording.intervals.slice(1).map(([from,to]) => to-from);
  const candidates = [];
  for (const result of results) {
    const time = Date.parse(result.recorded);
    if (!(time >= start - 60000 && time <= end + 300000)
      || trackCountryKey(result.track) !== trackCountryKey(recording.track)
      || trackCountryKey(result.layout) !== trackCountryKey(recording.layout)) continue;
    const entrants = evoRecordingEntrants(recording,result);
    if (!entrants.length) continue;
    const confirmed = entrants.filter(row => lapTimes.some(lap => Math.abs(lap - evoResultSeconds(row.best_lap)) <= 0.05));
    if (confirmed.length === 1 || Math.abs(time - start) <= 300000 || Math.abs(time - end) <= 300000) {
      candidates.push({result,confirmed:confirmed.length === 1});
    }
  }
  const confirmed = candidates.filter(candidate => candidate.confirmed);
  if (confirmed.length === 1) return confirmed[0];
  if (candidates.length === 1) return candidates[0];
  return null;
}
function evoMatchingResult(recording, results) {
  return evoMatchingResultCandidate(recording,results)?.result ?? null;
}
const evoSessionFilters = $('evo-session-filters');
function evoSessionFields(readCar = entry => entry.car, readClass = entry => evoDisplayClass(evoMetadataClass(entry.car,entry),entry.car)) {
  return [
    ['track','All Tracks', entry => entry.track],
    ['layout','All Layouts', entry => entry.layout],
    ['class','All Classes',readClass],
    ['car','All Cars', readCar]
  ];
}

function evoDriverName(entry) {
  return [entry?.driver_name,entry?.driver_surname].filter(value => typeof value === 'string').join(' ').trim();
}

function evoResultsDriver(result, driver) {
  const matching = result.drivers.filter(entry => driver
    ? normaliseDriverName(evoDriverName(entry)) === driver
    : entry.is_current_driver === true);
  if (matching.length === 1) return matching[0];
  if (!driver && result.drivers.length === 1) return result.drivers[0];
}

function evoSessionLabel(entry) {
  const session = entry?.session?.trim();
  const mode = entry?.sessionMode;
  return mode && session?.toLowerCase() !== mode.toLowerCase()
    ? [session,mode].filter(Boolean).join(' · ') : session;
}

function renderEvoLoadedSession() {
  const recording = evoLoadedRecording;
  const entry = recording ?? evoEntries.find(item => item.kind === 'results' && item.id === evoResultId);
  const details = $('evo-loaded-session');
  details.replaceChildren();
  $('evo-clear-loaded').hidden = !entry;
  $('evo-open-loaded').hidden = !recording;
  if (!entry) {
    details.textContent = 'No session loaded';
    return;
  }
  const title = [entry.track, entry.layout].filter(Boolean).join(' · ') || entry.name;
  const description = [entry.car,evoDate(entry.recorded)].filter(Boolean).join(' · ');
  details.append(trackLabel('strong',title,entry.track));
  const badge = evoClassBadge(evoMetadataClass(entry.car,entry),entry.car);
  if (badge) details.append(' ',badge);
  if (description) details.append(node('span',description,'loaded-session-line'));
}

const evoFavouritesOnly = $('evo-favourites-only');
const showEvoFavourites = () => evoFavouritesOnly.getAttribute('aria-pressed') === 'true';

function renderEvoReferenceCard() {
  const current = selected?.evoId ? reference : null;
  renderSessionCard($('evo-loaded-reference'),current?.session,current?.lap,'No reference lap loaded',true);
  $('evo-clear-reference').hidden = !current;
}
$('evo-clear-reference').onclick = () => selectReferenceSession(undefined);

let evoSuggestedReference;
const evoSuggestionDetails = $('evo-fastest-shared-lap-details');
const evoSuggestionButton = $('evo-use-fastest-shared-lap');
function refreshEvoReferenceSuggestion(force = false) {
  const session = selected;
  if (!session?.evoId || lap?.kind !== 'complete' || !settings.communityConfigured || !session.track || !session.trackLayout) {
    evoSuggestedReference = undefined;
    evoSuggestionDetails.textContent = 'No reference suggestion';
    evoSuggestionButton.hidden = true;
    return;
  }
  const key = JSON.stringify([friendConnectionGeneration,session.path,lap.id]);
  if (!force && evoSuggestedReference?.key === key) return;
  const lookup = {key};
  evoSuggestedReference = lookup;
  evoSuggestionButton.hidden = true;
  evoSuggestionDetails.textContent = 'Checking for a shared reference…';
  void (async () => {
    try {
      let page = 1;
      let candidate;
      do {
        const catalog = await lmu.listCommunityLaps({track:session.track,layout:session.trackLayout,
          sort:'fastest',background:true,page},'evo');
        if (evoSuggestedReference !== lookup) return;
        candidate = catalog.laps.find(entry => evoCarClass(entry.car)?.toLowerCase() === session.carClass?.toLowerCase());
        if (candidate || catalog.page >= catalog.pageCount) break;
        page = catalog.page + 1;
      } while (true);
      lookup.candidate = candidate;
      evoSuggestionDetails.textContent = candidate ? [candidate.driver,candidate.car,lapTime(candidate.time)].filter(Boolean).join(' · ') :
        'No compatible reference shared yet.';
      evoSuggestionButton.hidden = !candidate;
    } catch (error) {
      if (evoSuggestedReference === lookup) evoSuggestionDetails.textContent = requestErrorText(error);
    }
  })();
}

evoSuggestionButton.onclick = async () => {
  const lookup = evoSuggestedReference;
  if (!lookup?.candidate) return;
  evoSuggestionButton.disabled = true;
  try {
    evoEntries = await lmu.evoCommunityLap('download',lookup.candidate.id);
    if (evoSuggestedReference !== lookup || !isEvoWorkspace()) return;
    const imported = evoEntries.find(entry => entry.communityId === lookup.candidate.id);
    if (imported) selectReferenceSession('evo:'+imported.id,0);
  } catch (error) {
    if (evoSuggestedReference === lookup) evoSuggestionDetails.textContent = requestErrorText(error);
  } finally {
    evoSuggestionButton.disabled = false;
  }
};

function evoReferenceButton(recording,lapId) {
  const session = evoViewerSession(recording);
  const target = session.laps.filter(entry => entry.kind === 'complete' && (lapId === undefined || entry.id === lapId) &&
    (session.path !== selected?.path || entry.id !== lap?.id)).sort((a,b) => a.time-b.time)[0];
  const action = node('button',useAsReferenceLabel,'reference-add');
  action.type = 'button';
  addButtonIcon(action,'bookmark');
  action.setAttribute('aria-pressed',String(referenceSessionPath === session.path && referenceSessionLapId === target?.id));
  action.onclick = () => { if (target) selectReferenceSession(session.path,target.id); };
  return referenceControl(action,referenceUnavailableReason(session,Boolean(target)));
}

function evoSessionDataChecks(recording, result, driver, timedLaps) {
  const hasTelemetry = recording.kind === 'recording';
  const best = evoResultSeconds(driver?.best_lap);
  const official = Boolean(result?.track && Number.isFinite(Date.parse(result.recorded)) &&
    evoDriverName(driver) && driver?.car_name?.trim() && best > 0 && best <= 86400);
  const cutoff = settings.communityConfigured && evoTrophySnapshot?.minimumRecordedDate;
  const checks = [
    {title:'Telemetry',available:hasTelemetry && timedLaps > 0,
      status:hasTelemetry ? (timedLaps ? 'Available' : 'No timed laps') : 'No match found',
      detail:hasTelemetry ? `${timedLaps} timed ${timedLaps === 1 ? 'lap' : 'laps'} in the MoTeC recording.`
        : 'No matching MoTeC recording was found for this result.'},
    {title:'Results',available:Boolean(result),status:result ? 'Available' : 'No match found',
      detail:result ? 'The EVO results file provides session classification and lap times.'
        : 'No matching EVO session results file was found for this recording.'}
  ];
  let status = 'Official timing available';
  let detail = 'The results provide an official lap time that can qualify for Track Records.';
  let available = official;
  if (!official) {
    status = 'No official timed lap';
    detail = 'Track Records require a timed lap from the EVO results file.';
  } else if (cutoff && result.recorded.slice(0,10) < cutoff) {
    available = false;
    status = 'Before the record cutoff';
    detail = `The Community Server accepts EVO sessions recorded on or after ${cutoff}.`;
  }
  checks.push({title:'Track Records',status,detail,available});
  return checks;
}

function evoImportedLapRow(recording,result) {
  const session = evoViewerSession(recording);
  const chosen = session.laps.filter(lap => lap.kind === 'complete' && lap.time > 0)
    .reduce((best,lap) => !best || lap.time < best.time ? lap : best,undefined);
  const entry = {...session,lap:chosen,gameVersion:recording.gameVersion};
  const remove = importedLapRemoveButton(entry,'This removes the import from your database. Your original telemetry file stays on disk.',
    async () => {
      if (!evoFolderRequest?.manual) {
        evoFolderRequest?.finishSessionList();
        evoFolderRequest = undefined;
      }
      evoEntries = await lmu.removeEvoImportedLap(recording.id,recording.path);
      if (!evoEntries.some(item => item.id === recording.id)) {
        pendingEvoTelemetry.delete(recording.path);
        if (evoLoadedRecording?.id === recording.id) clearEvoLoadedRecording(evoResultId);
        if (referenceSessionPath === session.path || reference?.session.path === session.path) selectReferenceSession(undefined);
      }
      renderEvoLibrary();
      $('evo-imported-title').focus();
    },$('evo-imported-action-status'));
  const rowAction = settings.sessionRowAction ?? 'load';
  const showResults = rowAction === 'results' && Boolean(result);
  const open = () => {
    const opening = openEvoRecording(recording,undefined,chosen?.id,{showViewer:rowAction !== 'load' && !showResults});
    if (showResults) showEvoTab('results');
    return opening;
  };
  return importedLapRow(entry,open,evoReferenceButton(recording,chosen?.id),remove,
    rowAction === 'load' ? 'Load Session' : showResults ? 'Show Detailed Results' : undefined);
}

function evoRecordingRow(recording, result, driver) {
  const row = node('tr');
  row.dataset.focusKey = recording.id;
  const resultsOnly = recording.kind === 'results';
  const openTelemetry = () => openEvoRecording(recording);
  const loadTelemetry = () => openEvoRecording(recording,undefined,undefined,{showViewer:false});
  const loadResults = () => {
    if (resultsOnly) clearEvoLoadedRecording(result.id);
    else {
      evoResultId = result.id;
      renderEvoLibrary();
    }
  };
  const openResults = () => {
    loadResults();
    showEvoTab('results');
    $('evo-results-title').focus();
  };
  const rowAction = settings.sessionRowAction ?? 'load';
  const telemetryLoadsHere = rowAction === 'telemetry';
  if (rowAction === 'load') {
    bindOpenableRow(row,resultsOnly ? loadResults : loadTelemetry,'Load Session');
  } else if (resultsOnly || (result && rowAction === 'results')) {
    bindOpenableRow(row,openResults,'Show Detailed Results');
  } else bindOpenableRow(row,openTelemetry);
  const venue = [recording.track,recording.layout].filter(Boolean).join(' · ') || recording.name;
  const actions = node('td',undefined,'session-actions');
  const buttons = node('div',undefined,'session-action-buttons');
  actions.append(buttons);
  function action(label,icon,className,handler,tooltip = label) {
    const button = node('button',undefined,'button-secondary '+className);
    button.type = 'button';
    button.setAttribute('aria-label',label);
    button.dataset.tooltip = tooltip;
    addButtonIcon(button,icon);
    button.onclick = handler;
    buttons.append(button);
  }
  if (!resultsOnly) {
    action(telemetryLoadsHere ? 'Load Session' : 'Open Telemetry','wave','session-open-telemetry',
      telemetryLoadsHere ? loadTelemetry : openTelemetry);
  }
  if (result) {
    const label = 'Show Detailed Results';
    action(label,'summary','session-open-results',openResults,
      resultsOnly ? label : label + ' · Possible Telemetry Match');
  }
  const timed = resultsOnly ? [] : evoRecordingLaps(recording).filter(entry => entry.time);
  const reference = node('td',undefined,'session-comparison');
  reference.append(resultsOnly ? '—' : evoReferenceButton(recording));
  const car = recording.car || driver?.car_name;
  const carClass = resultsOnly ? evoMetadataClass(car,driver) : evoMetadataClass(car,recording);
  const track = node('td',undefined,'recent-session-track');
  track.append(trackLabel('strong',venue,recording.track));
  const parts = [evoClassBadge(carClass,car) ?? carClass,car && carLabel('span',car,car)].filter(Boolean);
  const details = node('small');
  for (const [index,part] of parts.entries()) {
    if (index) details.append(' · ');
    details.append(part);
  }
  if (parts.length) track.append(details);
  if (resultsOnly ? evoResultId === recording.id : evoLoadedRecording?.id === recording.id) {
    track.append(node('small','Loaded','loaded-lap-label'));
  }
  if (!resultsOnly && !recording.communityId && lmu.trashEvoRecording) {
    buttons.append(deleteSessionTelemetryButton({
      evoId:recording.id,path:'evo:'+recording.id,sourcePath:recording.path,recorded:recording.recorded,laps:timed,
      best:Math.min(...timed.map(lap => lap.time))
    },venue));
  }
  buttons.append(sessionFavouriteButton('evoFavouriteSessions',recording.id,showEvoFavourites,
    renderEvoLibrary,evoFavouritesOnly));
  const checks = evoSessionDataChecks(recording,result,driver,timed.length);
  buttons.append(sessionDataButton(venue,recording.recorded,checks,() => {
    sessionDataSession = {path:'evo:'+recording.id};
    sessionDataRowKey = row.dataset.focusKey;
    evoSessionData = {
      checks,
      details:[venue,evoSessionLabel(result) || recording.session,recording.driver || evoDriverName(driver),
        dateLabel(recording.recorded)].filter(Boolean).join(' · '),
      openResults:result && openResults,
      openTelemetry:!resultsOnly && recording.intervals.length && openTelemetry,
      openFolder:resultsOnly && detectedEvoFolders?.motec
    };
  }));
  const position = driver?.position;
  const finish = node('td',undefined,'numeric-cell');
  if (Number.isInteger(position) && position >= 0) finish.append(node('strong',racePositionLabel(position + 1)));
  else finish.textContent = '—';
  const officialBest = evoResultSeconds(driver?.best_lap);
  const best = timed.length ? Math.min(...timed.map(entry => entry.time)) : officialBest;
  const reportedLaps = driver?.laps;
  const laps = resultsOnly
    ? (Number.isInteger(reportedLaps) && reportedLaps >= 0 ? reportedLaps : undefined)
    : timed.length || undefined;
  const length = evoTrackLengthKm(recording.track,recording.layout);
  const distance = node('td','—','session-metric numeric-cell');
  if (length && laps !== undefined) {
    distance.textContent = measurement(length * laps,'km',0);
    distance.dataset.tooltip = 'Estimated from completed laps and circuit length';
  }
  row.append(sessionDateCell(recording.recorded),track,recentSessionTypeCell(evoSessionLabel(result) || recording.session),
    finish,node('td',best > 0 ? lapTime(best) : '—','session-metric session-best numeric-cell'),
    node('td',laps ?? '—','session-metric numeric-cell'),distance,reference,actions);
  return row;
}

function renderEvoSessions(recordings, results) {
  renderEvoLoadedSession();
  renderEvoReferenceCard();
  if (isEvoWorkspace()) refreshEvoReferenceSuggestion();
  const resultMatches = new Map(recordings.map(recording => [recording.id,evoMatchingResult(recording,results)]));
  const resultFor = entry => entry.kind === 'results' ? entry : resultMatches.get(entry.id);
  const primaryDriver = normaliseDriverName(settings.evoDriver);
  const resultDrivers = new Map(results.map(result => [result.id,evoResultsDriver(result,primaryDriver)]));
  const driverFor = entry => {
    const driver = resultDrivers.get(resultFor(entry)?.id);
    const sameCar = !entry.car || carNameKey(entry.car) === carNameKey(driver?.car_name);
    const sameDriver = !entry.driver || normaliseDriverName(entry.driver) === normaliseDriverName(evoDriverName(driver));
    return sameCar && sameDriver ? driver : undefined;
  };
  const hasTimedLap = entry => evoResultSeconds(driverFor(entry)?.best_lap) > 0 ||
    (entry.kind === 'recording' && evoRecordingLaps(entry).some(item => item.time > 0));
  const favourites = new Set(settings.evoFavouriteSessions ?? []);
  const favouritesOnly = showEvoFavourites();
  const ignoreZeroLapSessions = settings.ignoreZeroLapSessions !== false;
  const importedRecordings = recordings.filter(recording => recording.manualImport ?? !recording.sourceStamp);
  const linkedResults = new Set([...resultMatches.values()].map(result => result?.id));
  const recent = [...recordings.filter(recording => !recording.singleLapArchive),...results.filter(result => !linkedResults.has(result.id))]
    .sort((a,b) => (b.recorded || '').localeCompare(a.recorded || '') || a.name.localeCompare(b.name));
  const readCar = entry => entry.car || resultDrivers.get(entry.id)?.car_name;
  const readClass = entry => {
    const car = readCar(entry);
    return evoDisplayClass(evoMetadataClass(car,resultDrivers.get(entry.id) ?? entry),car);
  };
  const fields = [...evoSessionFields(readCar,readClass),
    ['session','All Session Types',entry => resultFor(entry)?.session || entry.session]];
  for (const select of evoSessionFilters.querySelectorAll('select[name]')) select.disabled = favouritesOnly;
  for (const [id,entries,controls,panelFields,imported] of [
    ['evo-session',recent,evoSessionFilters,fields,false],
    ['evo-imported',importedRecordings,$('evo-imported-filters'),
      [...evoSessionFields(),['driver','All Drivers',recording => recording.driver]],true]
  ]) {
    const filtered = filterLibraryEntries(controls.id,entries,panelFields);
    const referenceFilter = controls.querySelector('.compatible-reference-filter input');
    const useFavourites = !imported && favouritesOnly;
    referenceFilter.disabled = useFavourites;
    const compatibleOnly = !useFavourites && compatibleReferencesOnly && selected?.evoId;
    referenceFilter.checked = Boolean(compatibleOnly);
    referenceFilter.parentElement.hidden = !selected?.evoId;
    const matches = filtered.filter(entry => {
      if (useFavourites) return favourites.has(entry.id);
      if (!imported && ignoreZeroLapSessions && !hasTimedLap(entry)) return false;
      if (!compatibleOnly) return true;
      if (entry.kind !== 'recording') return false;
      const candidate = evoViewerSession(entry);
      return (candidate.path === selected.path || matchesReferenceSession(candidate)) &&
        candidate.laps.some(item => item.kind === 'complete' && (candidate.path !== selected.path || item.id !== lap?.id));
    });
    updateListFilterState(controls,$('reset-'+id+'-filters'),useFavourites || Boolean(compatibleOnly));
    const body = $(id+'-rows');
    const restoreFocus = restoreTableFocusAfterUpdate(body,$(imported ? 'evo-imported-title' : 'evo-sessions-title'));
    body.replaceChildren(...matches.map(entry => {
      const result = resultFor(entry);
      if (imported) return evoImportedLapRow(entry,result);
      return evoRecordingRow(entry,result,driverFor(entry));
    }));
    $(imported ? 'evo-imported-table' : 'evo-session-wrap').hidden = !matches.length;
    $(imported ? 'evo-imported-guide' : 'evo-load-guide').hidden = !matches.length;
    const rowVerb = (settings.sessionRowAction ?? 'load') === 'load' ? 'load' : 'open';
    if (imported) $('evo-imported-guide').firstChild.textContent = `Click a lap row to ${rowVerb} it. `;
    else $('evo-load-guide').textContent = `Click a session row to ${rowVerb} it.`;
    const empty = $(imported ? 'evo-imported-empty' : 'evo-sessions-empty');
    empty.hidden = Boolean(matches.length);
    (imported ? empty : empty.querySelector('p')).textContent = !imported && favouritesOnly && !favourites.size ? 'No favourite sessions yet.' :
      compatibleOnly ? noCompatibleReferences : entries.length ? (imported ? 'No saved laps match these filters.' : 'No recent sessions match these filters.') :
      imported ? 'No saved laps yet.' : 'No EVO sessions found. Check the game folder in Settings → AC EVO.';
    setListCount(id+'-count',matches.length,entries.length,imported ? 'Lap' : 'Session');
    if (imported) positionListActions('evo-imported',!matches.length);
    restoreFocus();
  }
}

function evoResultsForLoadedRecording() {
  return evoLoadedRecording && evoMatchingResult(evoLoadedRecording,evoEntries.filter(entry => entry.kind === 'results'));
}

function syncResultsView() {
  const evo = isEvoWorkspace();
  const active = evo ? evoCurrentTab === 'results' : view === 'event-results';
  const result = evo ? evoEntries.find(entry => entry.kind === 'results' && entry.id === evoResultId) : eventRace.event;
  const empty = active && !result;
  document.documentElement.toggleAttribute('data-evo-results-empty',evo && empty);
  $('event-results-empty').hidden = !empty;
  $('event-results').hidden = evo || !active || !result;
  $('evo-results').hidden = !evo || !active || !result;
  if (!empty) return;
  const session = evo ? evoLoadedRecording : selected;
  const loading = !evo && session && resultForSession(session);
  $('event-results-empty-title').textContent = loading ? 'Loading Results' :
    session ? 'No Results Available' : 'No Session Loaded';
  $('event-results-empty-description').textContent = loading ? 'Results will open after the session telemetry loads.' :
    session ? (evo ? 'This session has no linked results.' : 'This session has no linked XML results.') :
    'Open a session from My Sessions to view its results.';
}

function evoResultSeconds(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const parts = String(value).trim().split(':');
  if (!parts.every(part => /^\d+(?:\.\d+)?$/.test(part))) return;
  return parts.reduce((seconds,part) => seconds * 60 + Number(part),0);
}

function showEvoDriverLapTimes(driver, recording) {
  const best = evoResultSeconds(driver.best_lap);
  $('evo-driver-lap-times-title').textContent = evoDriverName(driver) + ' · Lap Times';
  $('evo-driver-official-timing').textContent =
    'Official result · ' + (driver.laps ?? '—') + ' laps · Best lap ' + (best > 0 ? lapTime(best) : '—');
  const laps = recording ? evoViewerSession(recording).laps.filter(lap => lap.time > 0) : [];
  $('evo-driver-recorded-laps').hidden = !laps.length;
  $('evo-driver-laps-unavailable').hidden = Boolean(laps.length);
  $('evo-driver-lap-rows').replaceChildren(...laps.map(lap => {
    const row = node('tr');
    row.append(node('td',String(lap.number)),node('td',lapTime(lap.time)));
    return row;
  }));
  $('evo-driver-lap-times').showModal();
}

$('close-evo-driver-lap-times').onclick = () => $('evo-driver-lap-times').close();

function renderEvoResults(recordings, results) {
  const result = results.find(entry => entry.id === evoResultId);
  syncResultsView();
  if (!result) return;
  $('evo-results-title').replaceChildren(trackLabel('span',result.track,result.track));
  const date = node('time',dateLabel(result.recorded));
  date.dateTime = result.recorded;
  $('evo-results-meta').replaceChildren(...[date,recentSessionTypeCell(evoSessionLabel(result)).firstChild,
    result.layout && node('span',result.layout)].filter(Boolean));
  const actions = $('evo-results-telemetry');
  actions.replaceChildren();
  const matches = recordings.map(recording => ({recording,match:evoMatchingResultCandidate(recording,results)}))
    .filter(({match}) => match?.result.id === result.id);
  const confirmed = matches.filter(({match}) => match.confirmed);
  const linked = matches.find(({recording}) => recording.id === evoLoadedRecording?.id) ??
    (confirmed.length === 1 ? confirmed[0] : matches.length === 1 ? matches[0] : undefined);
  actions.hidden = !linked;
  if (linked) {
    const button = evoAction('Open Telemetry', () => openEvoRecording(linked.recording));
    addButtonIcon(button,'wave');
    actions.append(button);
  }
  const player = evoResultsDriver(result,normaliseDriverName(settings.evoDriver));
  const entries = result.drivers.map(driver => ({
    driver:evoDriverName(driver),
    car:driver.car_name,
    category:evoMetadataClass(driver.car_name,driver),
    fields:{Position:Number.isInteger(driver.position) && driver.position >= 0 ? driver.position + 1 : undefined,
      CarNumber:driver.car_number,Laps:driver.laps,BestLapTime:evoResultSeconds(driver.best_lap)},
    finishTime:driver.diff_first || driver.total_time,
    bestSplits:Array.isArray(driver.splits) ? driver.splits.slice(0,3) : [],
    openLapTimes:() => {
      const driverMatches = matches.filter(({recording}) => {
        const entrants = evoRecordingEntrants(recording,result);
        return entrants.length === 1 && entrants[0] === driver;
      });
      const confirmed = driverMatches.filter(({match}) => match.confirmed);
      const linked = driverMatches.find(({recording}) => recording.id === evoLoadedRecording?.id)
        ?? (confirmed.length === 1 ? confirmed[0] : driverMatches.length === 1 ? driverMatches[0] : undefined);
      showEvoDriverLapTimes(driver,linked?.recording);
    },
    laps:[]
  }));
  const filter = $('evo-class-filter');
  const activeClass = filter.dataset.resultId === result.id ? filter.value : '';
  filter.dataset.resultId = result.id;
  renderEventClassification(entries,{
    evo:true,race:/^race/i.test(result.session),driver:evoDriverName(player),car:player?.car_name
  },[],activeClass);
}

function renderEvoLibrary() {
  const sorted = [...evoEntries].sort((a,b) => (b.recorded || '').localeCompare(a.recorded || '') || a.name.localeCompare(b.name));
  const recordings = sorted.filter(entry => entry.kind === 'recording');
  const results = sorted.filter(entry => entry.kind === 'results');
  if (evoLoadedRecording && !results.some(entry => entry.id === evoResultId)) {
    evoResultId = evoMatchingResult(evoLoadedRecording,results)?.id;
    if (selected?.evoId) updateViewerResultsShortcut();
  }
  renderEvoSessions(recordings,results);
  if (isEvoWorkspace()) renderResultsDistance();
  renderEvoResults(recordings,results);
}

async function autoLoadNewEvoTelemetry(recordings, folder) {
  if (!gameEnabled('evo')) return;
  const baseline = folder !== evoScanFolder;
  if (baseline) {
    evoScanFolder = folder;
    seenEvoTelemetryPaths.clear();
    seenEvoTelemetryIds.clear();
    pendingEvoTelemetry.clear();
  }
  for (const recording of recordings) {
    if (folder && !baseline && settings.autoLoadTelemetry !== false &&
        !seenEvoTelemetryPaths.has(recording.path) && !seenEvoTelemetryIds.has(recording.id)) {
      pendingEvoTelemetry.set(recording.path,0);
    }
    seenEvoTelemetryPaths.add(recording.path);
    seenEvoTelemetryIds.add(recording.id);
  }
  if (!folder || windowFocus === 'background' || simTelemetryManagedGames.includes('evo') ||
      settings.autoLoadTelemetry === false) return;
  const [latest,...older] = recordings.filter(recording =>
    recording.intervals.length && pendingEvoTelemetry.has(recording.path));
  if (!latest || Date.now() < pendingEvoTelemetry.get(latest.path)) return;
  for (const recording of older) pendingEvoTelemetry.delete(recording.path);
  const request = evoChartRequest;
  try {
    const segment = evoPreferredSegment(evoViewerSession(latest));
    const result = await lmu.evoOpen(latest.id,segment,true);
    if (!gameEnabled('evo') || !pendingEvoTelemetry.has(latest.path)) return;
    if (windowFocus === 'background' || simTelemetryManagedGames.includes('evo')) return;
    pendingEvoTelemetry.delete(latest.path);
    if (request !== evoChartRequest) return;
    if (!document.documentElement.hasAttribute('data-active-evo')) selectGame(true,{restore:false});
    void openEvoRecording(latest,result,segment);
  } catch {
    if (pendingEvoTelemetry.has(latest.path)) {
      pendingEvoTelemetry.set(latest.path,Date.now() + telemetryAutoLoadRetryDelay);
    }
  }
}
const evoViewerNames = {
  Speed:'Ground Speed', SPEED:'Ground Speed', Throttle:'Throttle Pos', THROTTLE:'Throttle Pos',
  Brake:'Brake Pos', BRAKE:'Brake Pos', Steering:'Steering Pos', STEERANGLE:'Steering Pos',
  RPMS:'Engine RPM', GEAR:'Gear', G_LAT:'G Force Lat', G_LON:'G Force Long', CLUTCH:'Clutch Pos',
  FUEL:'Fuel Level', AIR_TEMP:'Ambient Temperature', ROAD_TEMP:'Track Temperature', AERO_BALANCE:'Aero Balance'
};
const evoWheelChannels = {
  SUS_TRAVEL:'Susp Pos', BRAKE_TEMP:'Brakes Temp', TYRE_PRESS:'TyresPressure',
  L_SURF_TEMP:'TyresTempLeft', C_SURF_TEMP:'TyresTempCentre', R_SURF_TEMP:'TyresTempRight',
  WHEEL_SPEED:'Wheel Speed'
};
const evoAdditionalWheelChannels = {
  BRAKE_TORQUE:'Brake Torque', TYRE_TAIR:'Tyre Air Temp',
  BUMPSTOPUP_TRAVEL:'Upper Bump Stop Travel', WHEEL_SR:'Wheel Slip Ratio'
};
const evoWheelGroups = Object.entries({...evoWheelChannels,...evoAdditionalWheelChannels});

function evoChannelKey(name) {
  return Object.hasOwn(evoViewerNames,name) ? evoViewerNames[name] : name;
}

function evoSettingsChannels() {
  const channels = new Set(selected?.evoId ? availableChannels() : []);
  for (const entry of evoEntries) {
    if (entry.kind !== 'recording') continue;
    const names = new Set(entry.channelNames ?? []);
    for (const [prefix,key] of evoWheelGroups) {
      const corners = ['LF','RF','LR','RR'].map(corner => prefix+'_'+corner);
      if (corners.every(name => names.has(name))) {
        channels.add(key);
        if (Object.hasOwn(evoWheelChannels,prefix)) for (const name of corners) names.delete(name);
      }
    }
    for (const name of names) channels.add(evoChannelKey(name));
  }
  return channels;
}

function evoViewerChannels(result) {
  const channels = Object.create(null);
  const traces = new Map(result.charts.map(chart => [chart.name,chart]));
  function add(name,unit,points) {
    const origin = points[0][0];
    const step = (points.at(-1)[0] - origin) / (points.length - 1);
    channels[name] = step > 0 && points.every(([time],index) => Math.abs(time - origin - index * step) < 1e-6)
      ? {unit,origin,rate:1 / step,rows:points.map(point => point.slice(1))}
      : {unit,rows:points};
  }
  for (const [prefix,name] of evoWheelGroups) {
    const names = ['LF','RF','LR','RR'].map(corner => prefix+'_'+corner);
    const group = names.map(label => traces.get(label));
    const first = group[0];
    if (!first || !group.every(trace => trace?.unit === first.unit && trace.points.length === first.points.length &&
      trace.points.every(([time],index) => time === first.points[index][0]))) continue;
    const convert = name === 'Wheel Speed' && first.unit === 'm/s';
    add(name,convert ? 'km/h' : first.unit,first.points.map(([time],index) =>
      [time,...group.map(trace => trace.points[index][1] * (convert ? 3.6 : 1))]));
    if (Object.hasOwn(evoWheelChannels,prefix)) for (const label of names) traces.delete(label);
  }
  for (const {name,unit,points} of traces.values()) {
    const acceleration = /^G_(LAT|LON)$/.test(name) && unit === 'm/s2';
    const speed = evoViewerNames[name] === 'Ground Speed' && unit === 'm/s';
    const factor = acceleration ? 1 / 9.80665 : speed ? 3.6 : 1;
    add(evoChannelKey(name),acceleration ? 'g' : speed ? 'km/h' : unit,
      factor === 1 ? points : points.map(([time,value]) => [time,value * factor]));
  }
  const speed = traces.get('SPEED') ?? traces.get('Speed');
  if (speed && ['km/h','m/s'].includes(speed.unit)) {
    let distance = 0;
    const factor = speed.unit === 'km/h' ? 1 / 3.6 : 1;
    add('Lap Dist','m',speed.points.map(([time,value],index) => {
      if (index) {
        const [previousTime,previousSpeed] = speed.points[index-1];
        distance += (time - previousTime) * (Math.max(0,value) + Math.max(0,previousSpeed)) * factor / 2;
      }
      return [time,distance];
    }));
  }
  // On EVO recordings with aero heights, channels 0–1 track the front and 2–3 track the rear.
  for (const [name, index] of [['FrontRideHeight',0], ['RearRideHeight',2]]) {
    const first = traces.get('AERO_HEIGHT' + index);
    const second = traces.get('AERO_HEIGHT' + (index + 1));
    const firstScale = suspensionUnitScale(first);
    const secondScale = suspensionUnitScale(second);
    if (channels[name] || !firstScale || !secondScale || first.points.length !== second.points.length ||
        !first.points.every(([time],i) => time === second.points[i][0])) continue;
    add(name,'mm',first.points.map(([time,value],i) => [time,(value*firstScale + second.points[i][1]*secondScale)/2]));
  }
  return channels;
}

function evoPreferredSegment(session) {
  const official = fastestValidLap(session);
  if (official) return official.id;
  const fastest = session.laps.reduce((best,item) =>
    eligibleRecordLap(item) && (!best || item.time < best.time) ? item : best, null);
  return fastest?.id ?? 0;
}

// Model and variant categories from the EVO dedicated-server car catalogue.
// https://github.com/zino1337/acevo-server/blob/585d5a46fce3e6933c978debcb560ce0c9caabcb/scripts/mappings/cars.json
const evoClassesByModel = new Map(Object.entries({
  "Academy": [
    "Caterham Academy", "Caterham Academy - Academy",
  ],
  "F1 2004": [
    "Ferrari F2004", "Ferrari F2004 - Standard",
  ],
  "F1 2025": [
    "Ferrari SF-25", "Ferrari SF-25 - F1 2025",
  ],
  "Ferrari Challenge": [
    "Ferrari 488 Challenge Evo", "Ferrari 488 Challenge Evo - Ferrari Challenge",
  ],
  "GT2": [
    "Audi R8 LMS GT2", "Audi R8 LMS GT2 - GT2", "KTM X-Bow GT2",
    "KTM X-Bow GT2 - GT2", "Maserati GT2", "Maserati GT2 (2023)", "Maserati GT2 - GT2",
    "Mercedes-AMG GT2", "Mercedes-AMG GT2 (2023)", "Mercedes-AMG GT2 - GT2",
    "Porsche 911 GT2 RS Clubsport Evo (991II)", "Porsche 911 GT2 RS Clubsport Evo (991II) - GT2",
    "Porsche 991II GT2 RS Clubsport Evo", "Porsche 935", "Porsche 935 - GT2",
  ],
  "GT3": [
    "Audi R8 LMS GT3 Evo II", "Audi R8 LMS GT3 Evo II - GT3", "BMW M4 GT3 Evo",
    "BMW M4 GT3 Evo - GT3", "Ferrari 296 GT3", "Ferrari 296 GT3 - GT3",
    "Ford Mustang GT3", "Ford Mustang GT3 - GT3", "Porsche 911 GT3 R Rennsport (992) - GT3",
  ],
  "GT4": [
    "Audi R8 LMS GT4 Evo", "Audi R8 LMS GT4 Evo - GT4", "KTM X-Bow GT4",
    "KTM X-Bow GT4 - GT4", "Porsche 718 Cayman GT4 Clubsport", "Porsche 718 Cayman GT4 Clubsport - GT4",
  ],
  "Race car": [
    "Alfa Romeo Giulia Sprint GTA", "BMW M2 CS Racing",
    "Ferrari F40 LM", "Mazda MX-5 ND Cup", "Porsche 911 GT3 Cup (992)",
    "Porsche 911 GT3 R Rennsport (992)",
  ],
  "Road": [
    "Abarth 695 Biposto", "Alfa Romeo 75 Turbo Evoluzione", "Alfa Romeo Giulia GTAm",
    "Alfa Romeo Junior", "Alpine A110 S", "Alpine A290 Beta",
    "Audi R8 V10 performance quattro", "Audi RS 3 Sportback", "Audi RS 6 Avant",
    "Audi Sport quattro", "BMW M2 Coupe", "BMW M3 E30 Sport Evo (Evolution III)",
    "BMW M3 E46 CSL", "BMW M4 CSL", "BMW M8 Competition",
    "Caterham 485 CSR", "Chevrolet Camaro ZL1", "Dallara Stradale",
    "Datsun 240Z (S30)", "Ferrari 288 GTO", "Ferrari 296 GTB",
    "Ferrari Daytona SP3", "Ford Escort RS Cosworth", "Honda NSX-R 92R",
    "Honda S2000 AP1", "Hyundai i30 N Hatchback", "Lamborghini Countach LP5000 QV",
    "Lamborghini Huracán STO", "Lancia Delta HF integrale Evoluzione II", "Lotus Emira",
    "Lotus Exige V6 Cup", "Mazda MX-5 NA", "Mazda RX-7 FD Spirit R",
    "Mercedes-Benz 190E 2.5-16 Evo II", "Mini John Cooper S", "Peugeot 205 T16",
    "Porsche 718 Cayman GT4 RS", "Porsche 911 GT3 RS (992)", "Porsche 911 Turbo 3.6 (964)",
    "Renault 5 GT Turbo", "Toyota GR86", "Toyota Sprinter Trueno 1600GT-Apex (AE86)",
    "Toyota Supra MKIV", "Volkswagen Golf 8 GTI", "Volkswagen Golf 8 R",
    "Volkswagen Golf GTI Mk1",
  ],
  "Super Trofeo": [
    "Lamborghini Huracán ST EVO2", "Lamborghini Huracán ST EVO2 - Super Trofeo",
  ],
  "Track car": [
    "Dallara EXP",
  ],
}).flatMap(([label,models]) => models.map(model => [trackCountryKey(model),label])));
const evoClassesByPreset = new Map([
  ["preset_992ren_mech_1", "GT3"],
]);
const evoSingleMakeClasses = new Set([
  '', 'unknown','unclassified','other','road','road car','race','race car','track','track car',
  'single make','one make','academy','ferrari challenge','super trofeo'
]);
const evoSingleMakeModels = new Set([
  'BMW M2 CS Racing','BMW M2 CS Racing - 350','BMW M2 CS Racing - 450',
  'Mazda MX-5 ND Cup','Mazda MX-5 ND Cup - Global Cup ND1','Mazda MX-5 ND Cup - Global Cup ND2',
  'Porsche 911 GT3 Cup (992)','Porsche 911 GT3 Cup (992) - ABS',
  'Porsche 911 GT3 Cup (992) - ABS TC','Porsche 911 GT3 Cup (992) - No ABS No TC'
].map(trackCountryKey));

function evoDisplayClass(category, car) {
  const key = trackCountryKey(category);
  if (!key && !trackCountryKey(car)) return;
  if (evoSingleMakeClasses.has(key) || evoSingleMakeModels.has(trackCountryKey(car))) return 'Single Make';
  return /^gt[234]$/.test(key) ? key.toUpperCase() : category;
}

function evoMetadataClass(car, source) {
  const reported = source?.car_class ?? (source?.communityId ? undefined : source?.carClass);
  if (typeof reported === 'string' && reported.trim()) return reported.trim();
  const preset = /(?:^|_)(preset_[a-z0-9]+_mech_\d+)(?=_|$)/i.exec(source?.name ?? '')?.[1].toLowerCase();
  return evoClassesByPreset.get(preset) ?? evoClassesByModel.get(trackCountryKey(car));
}

function evoCarClass(car) {
  return /\b(GT[234]|GTE)\b/i.exec(car ?? '')?.[1].toUpperCase() || car;
}
function evoReferenceSession(path) {
  const entry = evoEntries.find(recording => recording.kind === 'recording' && 'evo:'+recording.id === path);
  return entry && evoViewerSession(entry);
}
function evoRecordingLaps(recording) {
  return recording.intervals.map(([start,end],id) => {
    const duration = end - start;
    const complete = id > 0 || Boolean(recording.communityId || recording.singleLapArchive);
    const time = complete && Number.isFinite(duration) && duration > 0 ? duration : null;
    return {id,number:id || (complete ? 1 : null),start:0,end:duration,kind:complete ? 'complete' : 'Recording',
      time,validity:time === null ? 'untimed' : 'unconfirmed',sectors:[null,null,null]};
  });
}
function evoViewerSession(recording) {
  const laps = evoRecordingLaps(recording);
  const result = recording.communityId || recording.singleLapArchive ? null : evoMatchingResult(recording,evoEntries.filter(entry => entry.kind === 'results'));
  const matching = result?.drivers.filter(row => carNameKey(row.car_name) === carNameKey(recording.car)
    && (!(recording.driver || settings.evoDriver) || normaliseDriverName(evoDriverName(row)) ===
      normaliseDriverName(recording.driver || settings.evoDriver)));
  const driver = matching?.length === 1 ? matching[0] : undefined;
  const best = evoResultSeconds(driver?.best_lap);
  const exact = laps.filter(item => item.time && Math.round(item.time * 1000) === Math.round(best * 1000));
  if (exact.length === 1) {
    exact[0].validity = 'official';
    const sectors = Array.isArray(driver.splits) ? driver.splits.slice(0,3).map(evoResultSeconds) : undefined;
    if (sectors?.length === 3 && sectors.every(value => value > 0)
        && Math.abs(sectors.reduce((sum,value) => sum + value,0) - best) <= 0.003) exact[0].sectors = sectors;
  }
  return {evoId:recording.id,path:'evo:'+recording.id,imported:true,
    durationSeconds:recording.duration,
    track:recording.track,trackName:recording.track,layout:recording.layout,trackLayout:recording.layout || recording.track,
    evoClass:evoMetadataClass(recording.car,recording),evoChannelNames:recording.channelNames,
    carClass:evoCarClass(recording.car),
    car:recording.car,driver:recording.driver,recorded:recording.recorded,communityId:recording.communityId,laps};
}

function restoreEvoRecording(options) {
  return openEvoRecording(evoLoadedRecording,undefined,evoLapId,{...options,bookmarkReference:evoViewerReference});
}

async function openEvoRecording(recording, loadedResult, segment, {showViewer = true, bookmarkReference, automatic = false} = {}) {
  ++evoChartRequest;
  const session = evoViewerSession(recording);
  const {laps} = session;
  const active = laps[segment] ?? laps[evoPreferredSegment(session)];
  if (!active) return;
  if (loadedResult) evoPreloadedTelemetry = {id:recording.id,segment:active.id,result:loadedResult};
  evoLoadedRecording = recording;
  evoLapId = active.id;
  evoResultId = evoResultsForLoadedRecording()?.id;
  evoViewerReference = undefined;
  const opening = openSession(session,active,undefined,bookmarkReference,{automatic});
  if (showViewer) showEvoTab('telemetry',{focus:!automatic});
  const loaded = await opening;
  renderEvoLibrary();
  return loaded;
}
$('evo-open-loaded').onclick = () => showEvoTab('telemetry');
function clearEvoLoadedRecording(resultId) {
  ++evoChartRequest;
  evoLoadedRecording = undefined;
  evoResultId = resultId;
  evoLapId = undefined;
  evoViewerReference = undefined;
  if (selected?.evoId) clearLoadedSession();
  renderEvoLibrary();
}
$('evo-clear-loaded').onclick = () => {
  clearEvoLoadedRecording();
  $('evo-tabs').querySelector('[data-evo-tab="sessions"]').focus();
};
evoFavouritesOnly.onclick = () => {
  const active = evoFavouritesOnly.getAttribute('aria-pressed') !== 'true';
  evoFavouritesOnly.setAttribute('aria-pressed',String(active));
  if (active) {
    setCompatibleReferencesOnly(false);
    for (const select of evoSessionFilters.querySelectorAll('select[name]')) select.value = '';
  }
  renderEvoLibrary();
};
for (const [controls,reset] of [
  [evoSessionFilters,$('reset-evo-session-filters')],
  [$('evo-imported-filters'),$('reset-evo-imported-filters')]
]) {
  controls.onchange = ({target}) => {
    if (target.name === 'track') controls.querySelector('[name="layout"]').value = '';
    renderEvoLibrary();
  };
  reset.onclick = () => {
    setCompatibleReferencesOnly(false);
    if (controls === evoSessionFilters) evoFavouritesOnly.setAttribute('aria-pressed','false');
    for (const select of controls.querySelectorAll('select[name]')) select.value = '';
    renderEvoLibrary();
    controls.querySelector('select[name]').focus();
  };
}
const evoFolderButtons = [$('evo-choose-folder'),$('evo-refresh-files'),
  ...document.querySelectorAll('[data-evo-folder],#settings-panel-evo .folder-change-trigger')];
function renderEvoDriverSettings() {
  const picker = $('evo-primary-driver');
  const current = settings.evoDriver || '';
  const names = new Map();
  for (const result of evoEntries) {
    if (result.kind !== 'results') continue;
    for (const driver of result.drivers) {
      const name = evoDriverName(driver);
      if (name) names.set(normaliseDriverName(name),name);
    }
  }
  if (current) names.set(normaliseDriverName(current),current);
  picker.replaceChildren(new Option('Choose Your Driver',''));
  for (const name of [...names.values()].sort((a,b) => a.localeCompare(b))) option(picker,name,name);
  picker.value = current;
}
$('evo-primary-driver').onchange = event => {
  save({evoDriver:event.target.value});
  renderEvoLibrary();
  evoTrophySnapshot = undefined;
  void refreshEvoRecords(true);
};
for (const button of document.querySelectorAll('[data-evo-folder]')) {
  button.onclick = async () => {
    const trigger = closeFolderChangeMenu(button);
    await refreshEvoFolder({kind:button.dataset.evoFolder,reset:button.hasAttribute('data-evo-reset')});
    if ($('folders').open && document.activeElement === document.body) trigger.focus();
  };
}
let evoFolderRequest, evoSessionScanStarted = false;
async function refreshEvoFolder({kind,reset = false,manual = Boolean(kind)} = {}) {
  if (!gameEnabled('evo') || (deletingSession && sessionToDelete?.evoId) ||
      evoFolderRequest?.manual || (!manual && evoFolderRequest)) return;
  const interruptedScan = Boolean(evoFolderRequest);
  evoFolderRequest?.finishSessionList();
  const finishSessionList = beginSessionListLoading('evo-my-sessions','evo-sessions-loading',
    'evo-session-wrap',!evoSessionScanStarted && !kind);
  evoSessionScanStarted = true;
  const request = {manual,finishSessionList};
  evoFolderRequest = request;
  let resumeScan = false;
  const status = $('evo-folder-status');
  const previous = status.textContent;
  if (manual) {
    for (const button of evoFolderButtons) button.disabled = true;
  }
  if (manual || !evoScanFolder) status.textContent = 'Looking for EVO recordings and results…';
  try {
    const result = await (kind ? lmu.evoChooseFolder(kind,reset) : lmu.evoDiscover());
    if (evoFolderRequest !== request || !gameEnabled('evo')) return;
    if (!result) {
      status.textContent = previous;
      resumeScan = interruptedScan;
      return;
    }
    const changed = JSON.stringify(evoEntries) !== JSON.stringify(result.entries);
    evoEntries = result.entries;
    detectedEvoFolders = result.detected;
    if (changed) {
      renderEvoLibrary();
      if ($('settings-tab-evo').getAttribute('aria-selected') === 'true' && !telemetryNameFields.childElementCount) renderTelemetryData();
      if ((settings.shareTrackRecords === true && automaticBackgroundWorkAllowed()) ||
          (isEvoWorkspace() && sharedEvoViews.has(evoCurrentTab))) void refreshEvoRecords(true);
    }
    finishSessionList();
    for (const key of ['motec','results','setups']) {
      $('evo-folder-'+key).textContent = result.detected?.[key] || 'Folder not set';
    }
    void refreshSettingsFolderStatus('evo');
    renderEvoDriverSettings();
    const folders = result.folders.join(' · ');
    status.title = [...result.folders,...result.errors].join('\n');
    status.textContent = folders ? (result.errors.length ? 'Some files could not be read.' : '') :
      'EVO folder not found. Choose your EVO folder or import files manually.';
    await autoLoadNewEvoTelemetry(result.recordings, folders);
  } catch (error) {
    if (evoFolderRequest === request) status.textContent = error.message;
  } finally {
    if (evoFolderRequest === request) {
      evoFolderRequest = undefined;
      finishSessionList();
      if (manual) {
        for (const button of evoFolderButtons) button.disabled = false;
      }
      if (resumeScan) void refreshEvoFolder();
    }
  }
}
$('evo-choose-folder').onclick = () => refreshEvoFolder({kind:'root'});
$('evo-refresh-files').onclick = () => refreshEvoFolder({manual:true});
const evoImportButtons = [$('import-evo-lap')];
async function importEvoFiles() {
  const status = $('evo-import-status');
  for (const button of evoImportButtons) button.disabled = true;
  try {
    const result = await lmu.importEvoLap();
    if (!result) return;
    evoEntries = result.entries;
    renderEvoDriverSettings();
    const importedResult = evoEntries.find(entry => entry.id === result.importedResultId);
    if (importedResult) {
      clearEvoLoadedRecording();
      evoResultId = importedResult.id;
      showEvoTab('results');
    }
    renderEvoLibrary();
    if (settings.shareTrackRecords === true) void refreshEvoRecords(true);
    status.textContent = [result.imported ? 'Imported '+result.imported+' source file'+(result.imported === 1 ? '.' : 's.') : '',
      ...result.errors].filter(Boolean).join('\n');
    status.hidden = !status.textContent;
  } catch (error) {
    status.textContent = error.message;
    status.hidden = false;
  } finally {
    for (const button of evoImportButtons) button.disabled = false;
  }
}
for (const button of evoImportButtons) button.onclick = importEvoFiles;
$('keep-popouts-above-main').onchange = event => save({keepPopoutsAboveMain:event.target.checked});
$('show-all-tooltips').onchange = ({target}) => save({showAllTooltips:target.checked});
$('remember-popout-placement').onchange = ({target}) => save({rememberPopoutPlacement:target.checked});
$('lock-window-1080p').onchange = ({target}) => {
  save({lockWindow1080p:target.checked});
};
$('racing-line-spread').onchange = event => {
  save({racingLineSpread:Number(event.target.value)});
  scheduleRender();
};
function evoTemperatureClassKey(label) {
  const key = trackCountryKey(label);
  return /^gt[234]$/.test(key) ? key.toUpperCase() : key || 'other';
}

function evoTemperatureClasses() {
  const labels = new Map();
  const add = (category,car) => {
    const label = evoDisplayClass(category,car);
    if (label) {
      const key = evoTemperatureClassKey(label);
      if (!labels.has(key)) labels.set(key,label);
    }
  };
  add('Single Make');
  for (const category of new Set([...evoClassesByModel.values(),...evoClassesByPreset.values()])) add(category);
  for (const entry of evoEntries) {
    if (entry.kind === 'results') {
      for (const driver of entry.drivers) add(evoMetadataClass(driver.car_name,driver),driver.car_name);
    } else add(evoMetadataClass(entry.car,entry),entry.car);
  }
  if (selected?.evoId) add(selected.evoClass,selected.car);
  return [...labels].sort(([,a],[,b]) => a.localeCompare(b,undefined,{numeric:true}));
}

function renderTemperatureThresholdRows(evo) {
  const classes = evo ? evoTemperatureClasses() : [...carClasses.map(label => [label,label]),['other','Unclassified']];
  const table = $('class-temperature-thresholds');
  const signature = JSON.stringify([evo,classes]);
  if (table.dataset.classes === signature) return;
  table.replaceChildren(...classes.map(([category,classLabel]) => {
    const row = node('tr');
    const heading = node('th',classLabel);
    heading.scope = 'row';
    row.append(heading);
    for (const [key,label] of temperatureThresholds) {
      const cell = node('td');
      const input = node('input');
      input.type = 'number';
      input.step = 'any';
      input.placeholder = 'Off';
      input.dataset.hotTemperature = key;
      input.dataset.carClass = category;
      input.dataset.temperatureLabel = classLabel + ' ' + label;
      input.addEventListener('change', () => {
        if (input.validity.badInput) return;
        const setting = evo ? 'evoHotTemperaturesByClass' : 'hotTemperaturesByClass';
        const byClass = settings[setting] ?? {};
        const threshold = Number.isFinite(input.valueAsNumber) ? temperatureSettingValue(input.valueAsNumber) : null;
        save({[setting]: {...byClass,[category]: {...byClass[category],[key]:threshold}}});
        renderSessionSummary();
      });
      cell.append(input);
      row.append(cell);
    }
    return row;
  }));
  table.dataset.classes = signature;
}
const settingsFileButtons = [...document.querySelectorAll('[data-settings-file]')];
for (const button of settingsFileButtons) {
  button.onclick = async () => {
    const {settingsFile:action, settingsCategory:category} = button.dataset;
    const status = $(category + '-settings-file-status');
    for (const control of settingsFileButtons) control.disabled = true;
    setStatus(status, '');
    try {
      const fileCategory = category === 'temperatures' && isEvoSettingsPanel() ? 'evo-temperatures' : category;
      const result = await lmu.transferSettingsFile(action,fileCategory);
      if (!result) return;
      if (action === 'import') {
        settings = result.settings;
        if (category === 'display') {
          cornerTimeLossOpen = viewChannelSetting('cornerTimeLossOpen') !== false;
          applySessionDetailsPin(settings.sessionDetailsPinned === true);
          enabled = new Set(viewChannelSetting('enabled') ?? activeChannelPresets().Driving);
          setupPresets();
          if (Number.isFinite(settings.summaryHeight)) setSummaryHeight(settings.summaryHeight);
          else {
            summaryHeight = null;
            telemetryPanels.style.removeProperty('--summary-panel-flex');
          }
          applySidebarWidth(settings.telemetrySidebarWidth);
          applyAppearance();
          if (ready) {
            buildCharts();
            buildChannels();
          }
        }
        settingsFields();
        renderSessionSummary();
      }
      notifySystem(action === 'import' ? 'Imported ' + result.filename : 'Exported ' + result);
    } catch (error) {
      setStatus(status, error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), {error:true});
    } finally {
      for (const control of settingsFileButtons) control.disabled = false;
    }
  };
}
$('reset-settings').onclick = async () => {
  const button = $('reset-settings');
  button.disabled = true;
  try {
    await lmu.resetSettings();
  } catch (error) {
    notifySystem(error.message, {error:true});
  } finally {
    button.disabled = false;
  }
};
let availableUpdate;
let lastAnnouncedUpdateVersion;
let updateInProgress = false;
let downloadingInBackground = false;
let resumeUpdateOnFocus = false;
let cancelledBackgroundUpdate;
const updateStatus = $('tpr-update-status');
const updateDialog = $('tpr-update-dialog');
const installUpdateButton = $('install-tpr-update');
const cancelUpdateButton = $('cancel-tpr-update');
const updateAvailableButton = $('tpr-update-available');
const downloadUpdatesOption = $('download-desktop-updates');

function canDownloadUpdatesInBackground() {
  return settings.downloadDesktopUpdatesInBackground === true && windowFocus !== 'background' && !simTelemetryDriving;
}

function renderDesktopUpdateButton(progress, compact = progress) {
  const ready = availableUpdate?.ready;
  updateAvailableButton.hidden = !availableUpdate;
  updateAvailableButton.querySelector('.update-button-text').textContent =
    progress ?? (ready ? 'Update Ready' : 'Update');
  const description = progress ?? (ready ? 'Update Ready to Install' : 'Update Available');
  updateAvailableButton.setAttribute('aria-label',description);
  updateAvailableButton.title = description;
  if (progress) updateAvailableButton.dataset.progress = compact;
  else delete updateAvailableButton.dataset.progress;
}

function renderDesktopUpdate(source = settings.desktopUpdateSource ?? 'community') {
  renderDesktopUpdateButton();
  const ready = availableUpdate?.ready;
  installUpdateButton.hidden = !availableUpdate;
  installUpdateButton.textContent = 'Install and Restart';
  const edition = settings.publicDesktopEdition ? 'Total Telemetry' : 'TPR Edition';
  updateStatus.textContent = availableUpdate
    ? edition + ' ' + availableUpdate.version + (ready ? ' is ready to install.' : ' is ready to download.')
    : source === 'github' ? 'No newer installer is available on GitHub.'
      : settings.communityConfigured ? 'No newer installer is available from the configured Community Server.'
        : 'Connect a Community Server to check for updates.';
  renderRecordNotifications();
  if (ready) {
    const version = availableUpdate.version;
    addRecordNotification('desktop-update-ready-' + version,edition + ' ' + version + ' is ready to install.',
      {desktopUpdateVersion:version});
  }
}

async function downloadBackgroundDesktopUpdate(update) {
  downloadingInBackground = true;
  installUpdateButton.disabled = true;
  cancelUpdateButton.textContent = 'Cancel Download';
  cancelUpdateButton.hidden = false;
  cancelUpdateButton.disabled = false;
  renderDesktopUpdateButton('Downloading update · 0%','0%');
  updateStatus.textContent = 'Downloading update…';
  try {
    const result = await lmu.downloadTprUpdate(update.version,update.source);
    if (result?.ready) {
      update.ready = true;
      renderDesktopUpdate();
    } else if (result?.paused) {
      updateStatus.textContent = 'Automatic download paused.';
    } else if (result?.cancelled && cancelledBackgroundUpdate === update.version) {
      updateStatus.textContent = 'Download cancelled.';
    } else {
      renderDesktopUpdate();
    }
  } catch (error) {
    updateStatus.textContent = error.message.replace(/^Error invoking remote method 'tpr-update': (Error: )?/,'');
  } finally {
    renderDesktopUpdateButton();
    cancelUpdateButton.hidden = true;
    installUpdateButton.disabled = false;
    downloadingInBackground = false;
  }
}

async function checkTprUpdate(interactive = false, resume = false) {
  if (!settings.desktopUpdatesSupported || updateInProgress || (!interactive &&
      ((updateDialog.open && !resume) || !automaticBackgroundWorkAllowed()))) return;
  const source = settings.desktopUpdateSource ?? 'community';
  updateInProgress = true;
  $('desktop-update-source').disabled = true;
  installUpdateButton.hidden = true;
  let finishLoading = interactive ? beginLoad('check-update','Checking for updates') : undefined;
  if (interactive) {
    updateStatus.textContent = '';
    if (!updateDialog.open) updateDialog.showModal();
  }
  try {
    const update = await lmu.checkTprUpdate();
    availableUpdate = update ? {...update,source} : undefined;
    renderDesktopUpdate(source);
    if (availableUpdate && !availableUpdate.ready) {
      if (canDownloadUpdatesInBackground() && cancelledBackgroundUpdate !== availableUpdate.version) {
        finishLoading?.();
        finishLoading = undefined;
        await downloadBackgroundDesktopUpdate(availableUpdate);
      } else if (settings.downloadDesktopUpdatesInBackground !== true &&
          lastAnnouncedUpdateVersion !== availableUpdate.version) {
        lastAnnouncedUpdateVersion = availableUpdate.version;
        void playNotificationChime().catch(() => {});
      }
    }
  } catch (error) {
    if (!availableUpdate?.ready) availableUpdate = undefined;
    renderDesktopUpdate(source);
    if (interactive) updateStatus.textContent = error.message.replace(/^Error invoking remote method 'tpr-update': (Error: )?/,'');
  } finally {
    updateInProgress = false;
    $('desktop-update-source').disabled = false;
    finishLoading?.();
    if (resumeUpdateOnFocus) {
      resumeUpdateOnFocus = false;
      if (canDownloadUpdatesInBackground()) void checkTprUpdate(false,true);
    }
  }
}

downloadUpdatesOption.onchange = async () => {
  const enabled = downloadUpdatesOption.checked;
  downloadUpdatesOption.disabled = true;
  try {
    const updated = await lmu.save({downloadDesktopUpdatesInBackground:enabled});
    settings.downloadDesktopUpdatesInBackground = updated.downloadDesktopUpdatesInBackground;
    if (enabled) cancelledBackgroundUpdate = undefined;
    if (workTimersStarted) scheduleWorkTimers();
    if (enabled) void checkTprUpdate();
  } catch (error) {
    notifySystem(error.message,{error:true});
  } finally {
    downloadUpdatesOption.checked = settings.downloadDesktopUpdatesInBackground === true;
    downloadUpdatesOption.disabled = false;
  }
};

$('desktop-update-source').onchange = async ({target}) => {
  const source = target.value;
  target.disabled = true;
  updateInProgress = true;
  try {
    const updated = await lmu.save({desktopUpdateSource:source});
    settings.desktopUpdateSource = updated.desktopUpdateSource;
    availableUpdate = undefined;
    lastAnnouncedUpdateVersion = cancelledBackgroundUpdate = undefined;
    renderDesktopUpdate();
  } catch (error) {
    notifySystem(error.message,{error:true});
  } finally {
    target.value = settings.desktopUpdateSource ?? 'community';
    target.disabled = false;
    updateInProgress = false;
  }
  void checkTprUpdate();
};

function openDesktopUpdateDialog() {
  if (availableUpdate) {
    if (!updateDialog.open) updateDialog.showModal();
  } else void checkTprUpdate(true);
}

$('check-tpr-update').onclick = () => void checkTprUpdate(true);
updateAvailableButton.onclick = openDesktopUpdateDialog;
lmu.onTprUpdateNotice?.(openDesktopUpdateDialog);
installUpdateButton.onclick = async () => {
  if (!availableUpdate || updateInProgress) return;
  updateInProgress = true;
  $('desktop-update-source').disabled = true;
  installUpdateButton.disabled = true;
  cancelUpdateButton.textContent = availableUpdate.ready ? 'Cancel' : 'Cancel Download';
  cancelUpdateButton.hidden = false;
  cancelUpdateButton.disabled = false;
  if (availableUpdate.ready) renderDesktopUpdateButton('Verifying…');
  else renderDesktopUpdateButton('Downloading update · 0%','0%');
  updateStatus.textContent = availableUpdate.ready ? 'Verifying the installer…' : 'Downloading update…';
  try {
    const result = await lmu.installTprUpdate(availableUpdate.version,availableUpdate.source);
    if (result?.cancelled) {
      updateStatus.textContent = availableUpdate.ready ? 'Installation cancelled.' : 'Download cancelled.';
      installUpdateButton.textContent = availableUpdate.ready ? 'Install and Restart' : 'Retry Download';
    }
  } catch (error) {
    const message = error.message.replace(/^Error invoking remote method 'tpr-update': (Error: )?/,'');
    if (message.startsWith('Update the Community Server')) {
      availableUpdate = undefined;
      renderDesktopUpdate();
    } else installUpdateButton.textContent = availableUpdate.ready ? 'Retry Installation' : 'Retry Download';
    updateStatus.textContent = message;
  } finally {
    updateInProgress = false;
    renderDesktopUpdateButton();
    $('desktop-update-source').disabled = false;
    installUpdateButton.disabled = false;
    cancelUpdateButton.hidden = true;
  }
};
cancelUpdateButton.onclick = async () => {
  if (downloadingInBackground) cancelledBackgroundUpdate = availableUpdate?.version;
  cancelUpdateButton.disabled = true;
  renderDesktopUpdateButton('Cancelling…','Cancel…');
  updateStatus.textContent = 'Cancelling…';
  try {
    if (!await lmu.cancelTprUpdate() && !cancelUpdateButton.hidden) {
      updateStatus.textContent = 'Starting the installer…';
      renderDesktopUpdateButton('Installing…');
      cancelUpdateButton.hidden = true;
    }
  } catch (error) {
    if (cancelUpdateButton.hidden) return;
    updateStatus.textContent = error.message.replace(/^Error invoking remote method 'tpr-update': (Error: )?/,'');
    cancelUpdateButton.disabled = false;
  }
};
lmu.onTprUpdateProgress?.((percent,stage) => {
  if (!updateInProgress) return;
  if (stage === 'installing') {
    cancelUpdateButton.hidden = true;
    updateStatus.textContent = 'Starting the installer…';
    renderDesktopUpdateButton('Installing…');
  } else if (!cancelUpdateButton.disabled) {
    updateStatus.textContent = percent === 100 ? 'Verifying the installer…' : 'Downloading update… ' + percent + '%';
    if (percent === 100) renderDesktopUpdateButton('Verifying…');
    else renderDesktopUpdateButton('Downloading update · ' + percent + '%',percent + '%');
  }
});

let movingTelemetry = false;
const deleteSessionDialog = $('delete-session-dialog');
const deleteSessionButton = $('delete-session-confirm');
const deleteSessionStatus = $('delete-session-status');
const cancelSessionDeletion = deleteSessionDialog.querySelector('[value="cancel"]');
let sessionToDelete;
let sessionDeletionTimer;
let deletingSession = false;

function deleteSessionTelemetryButton(session,track) {
  const remove = node('button',undefined,'button-secondary delete-session-telemetry');
  addButtonIcon(remove,'trash');
  remove.prepend(uiIcon('wave'));
  remove.type = 'button';
  remove.dataset.tooltip = 'Delete Session Telemetry';
  remove.setAttribute('aria-label','Delete Session Telemetry for ' + track + ' · ' + dateLabel(session.recorded));
  remove.onclick = () => confirmSessionDeletion(session,track);
  return remove;
}

function confirmSessionDeletion(session,track) {
  if (movingTelemetry || choosingLmuFolder || deleteSessionDialog.open) return;
  const count = session.laps.length;
  const best = Number.isFinite(session.best) && session.best > 0 ? 'Best Lap ' + lapTime(session.best) : 'No recorded best lap';
  $('delete-session-details').textContent = [track,dateLabel(session.recorded),
    count + (count === 1 ? ' Lap of Telemetry' : ' Laps of Telemetry'),best].filter(Boolean).join(' · ');
  sessionToDelete = session;
  $('delete-session-description').textContent = session.evoId
    ? 'The telemetry recording goes to the Recycle Bin. Session results, uploaded copies and any MoTeC sidecar stay available.'
    : 'The telemetry file goes to the Recycle Bin. XML results, shared lap times and uploaded copies stay available.';
  setStatus(deleteSessionStatus,'');
  deleteSessionButton.disabled = true;
  deleteSessionDialog.showModal();
  sessionDeletionTimer = setTimeout(() => { deleteSessionButton.disabled = false; },2000);
}
deleteSessionDialog.addEventListener('close',() => {
  clearTimeout(sessionDeletionTimer);
  sessionToDelete = undefined;
});
deleteSessionDialog.addEventListener('cancel',event => {
  if (deletingSession) event.preventDefault();
});
deleteSessionButton.onclick = async () => {
  if (deleteSessionButton.disabled || !sessionToDelete || movingTelemetry || choosingLmuFolder) return;
  const session = sessionToDelete;
  deletingSession = movingTelemetry = true;
  deleteSessionButton.disabled = cancelSessionDeletion.disabled = true;
  syncTelemetryMaintenanceButtons();
  try {
    if (session.evoId) {
      if (!evoFolderRequest?.manual) {
        evoFolderRequest?.finishSessionList();
        evoFolderRequest = undefined;
      }
      pendingEvoTelemetry.delete(session.sourcePath);
      ++evoChartRequest;
      evoEntries = await lmu.trashEvoRecording(session.evoId,session.sourcePath);
      if (evoLoadedRecording?.id === session.evoId) clearEvoLoadedRecording(evoResultId);
      if (referenceSessionPath === session.path || reference?.session.path === session.path) selectReferenceSession(undefined);
      renderEvoLibrary();
    } else {
      await lmu.trashTelemetryRecording(session.path,session.recordingStamp);
      sessions = sessions.filter(recording => recording.path !== session.path);
      clearMissingTelemetry(new Set([session.path]));
      renderLibrary();
    }
    deleteSessionDialog.close();
    $(session.evoId ? 'evo-sessions-title' : 'recent-sessions-title').focus();
    notifySystem('Session telemetry moved to the Recycle Bin.');
  } catch (error) {
    setStatus(deleteSessionStatus,error.message.replace(/^Error invoking remote method '[^']+': Error: /,''),{error:true,temporary:false});
  } finally {
    deletingSession = movingTelemetry = false;
    deleteSessionButton.disabled = cancelSessionDeletion.disabled = false;
    syncTelemetryMaintenanceButtons();
    if (session.evoId) void refreshEvoFolder();
    else void scan();
  }
};
const failedImportCleanupButtons = [$('trash-failed-imports'),$('maintenance-trash-failed-imports')];
const failedImportCleanupStatuses = [$('trash-failed-imports-status'),$('maintenance-trash-failed-imports-status')];
function syncTelemetryMaintenanceButtons() {
  $('move-telemetry').disabled = movingTelemetry || !settings.telemetry || !settings.secondaryTelemetry;
  for (const button of failedImportCleanupButtons) {
    button.disabled = movingTelemetry || $('trash-failed-imports').hidden;
  }
}
const telemetryMoveProgress = $('telemetry-move-progress');
const telemetryMoveStatus = $('telemetry-move-status');
const telemetryMoveIssues = $('telemetry-move-issues');
lmu.onTelemetryMoveProgress?.(({completed,total,filename}) => {
  telemetryMoveProgress.max = total;
  telemetryMoveProgress.value = completed;
  telemetryMoveProgress.hidden = false;
  telemetryMoveStatus.textContent = filename
    ? `Moving ${completed + 1} of ${total} · ${filename}` : 'Refreshing the telemetry library…';
});
$('move-telemetry').onclick = async () => {
  if (movingTelemetry || choosingLmuFolder) return;
  movingTelemetry = true;
  syncTelemetryMaintenanceButtons();
  telemetryMoveStatus.textContent = '';
  telemetryMoveIssues.replaceChildren();
  telemetryMoveIssues.hidden = true;
  try {
    const {moved,issues,cancelled} = await lmu.moveTelemetry();
    if (cancelled) return;
    const paths = new Map(moved.map(({source,destination}) => [source,destination]));
    for (const destination of paths.values()) seenTelemetry.add(destination);
    const bookmarks = settings.telemetryBookmarks ?? [];
    if (bookmarks.some(bookmark => paths.has(bookmark.path) || paths.has(bookmark.reference?.path))) {
      save({telemetryBookmarks:bookmarks.map(bookmark => ({...bookmark,
        path:paths.get(bookmark.path) ?? bookmark.path,
        reference:bookmark.reference && {...bookmark.reference,
          path:paths.get(bookmark.reference.path) ?? bookmark.reference.path}}))});
    }
    if (paths.has(selected?.path)) selected = {...selected,path:paths.get(selected.path)};
    const currentReference = referenceKey(reference);
    const savedReference = savedReferenceLapKey();
    if (paths.has(referenceSessionPath)) {
      referenceSessionPath = paths.get(referenceSessionPath);
      if (manualReference === savedReference) manualReference = savedReferenceLapKey();
    }
    if (paths.has(reference?.session.path)) {
      reference = {...reference,session:{...reference.session,path:paths.get(reference.session.path)}};
      if (manualReference === currentReference) manualReference = referenceKey(reference);
    }
    telemetryMoveStatus.textContent = moved.length || issues.length
      ? `Moved ${moved.length} of ${moved.length + issues.length} recordings.`
      : 'No telemetry files to move.';
    telemetryMoveIssues.replaceChildren(...issues.map(issue => node('li',issue)));
    telemetryMoveIssues.hidden = !issues.length;
  } catch (error) {
    setStatus(telemetryMoveStatus,error.message,{error:true,temporary:false});
  } finally {
    movingTelemetry = false;
    telemetryMoveProgress.hidden = true;
    settingsFields();
    void scan();
  }
};
async function cleanUpFailedImports() {
  if (movingTelemetry || choosingLmuFolder) return;
  movingTelemetry = true;
  syncTelemetryMaintenanceButtons();
  for (const status of failedImportCleanupStatuses) setStatus(status,'');
  try {
    const {trashed,issues,cancelled} = await lmu.trashFailedImports();
    if (!cancelled) {
      if (trashed) notifySystem(`Moved ${trashed} ${trashed === 1 ? 'file' : 'files'} to the Recycle Bin.`);
      for (const status of failedImportCleanupStatuses) setStatus(status,issues.join(' '),{error:Boolean(issues.length),temporary:false});
    }
  } catch (error) {
    for (const status of failedImportCleanupStatuses) setStatus(status,error.message,{error:true,temporary:false});
  } finally {
    movingTelemetry = false;
    syncTelemetryMaintenanceButtons();
    void scan();
  }
}
for (const button of failedImportCleanupButtons) button.onclick = cleanUpFailedImports;
const settingsFolderStatusRequests = new Map();
async function refreshSettingsFolderStatus(game) {
  if (!lmu.settingsFolderStatus) return;
  const request = {};
  settingsFolderStatusRequests.set(game,request);
  try {
    const folders = await lmu.settingsFolderStatus(game);
    if (!folders || settingsFolderStatusRequests.get(game) !== request) return;
    for (const [type,{path,source}] of Object.entries(folders)) {
      $(game === 'lmu' ? type + '-path' : 'evo-folder-' + type).textContent = path || 'Folder not set';
      $(game+'-'+type+'-folder-state').textContent = ({
        manual:'Manually selected',detected:'Automatically detected',configured:'Saved location',missing:'Folder missing'
      })[source] ?? '';
      const open = document.querySelector('[data-open-'+game+'-folder="'+type+'"]');
      if (open) open.disabled = source === 'missing' || source === 'unset';
    }
  } catch {}
}
let choosingLmuFolder = false;
function closeFolderChangeMenu(button) {
  const menu = button.closest('.folder-change-menu');
  if (!menu) return button;
  menu.hidePopover();
  return document.querySelector('[popovertarget="'+menu.id+'"]');
}
for (const id of ['settings-button','empty-folders']) $(id).onclick = () => {
  if (choosingLmuFolder) return;
  settingsFields();
  if (id === 'empty-folders') {
    $('settings-tab-folders').click();
    $('settings-tab-lmu-folders').click();
  }
  else if (document.documentElement.hasAttribute('data-active-evo')) $('settings-tab-evo').click();
  renderTelemetryData();
  $('folders').showModal();
  if ($('settings-tab-folders').getAttribute('aria-selected') === 'true') void refreshSettingsFolderStatus('lmu');
  resetSettingsScroll();
};
for (const button of document.querySelectorAll('[data-folder]')) button.onclick = async () => {
  if (choosingLmuFolder || movingTelemetry) return;
  choosingLmuFolder = true;
  const trigger = closeFolderChangeMenu(button);
  const settingsDialog = $('folders');
  const status = $('folder-selection-status');
  const type = button.dataset.folder;
  const detect = type.startsWith('detect-');
  setStatus(status, '');
  if (!detect) settingsDialog.close();
  try {
    const telemetry = telemetryFolderKey();
    const {results} = settings;
    const {detectedFolder,...updated} = await lmu.folder(type);
    Object.assign(settings,updated);
    settingsFields();
    void refreshSettingsFolderStatus('lmu');
    if (detectedFolder) setStatus(status, 'Detected ' + detectedFolder, {temporary:false});
    if (telemetryFolderKey() !== telemetry || settings.results !== results) void scan();
  } catch (error) {
    setStatus(status, error.message, {error:true,temporary:false});
  } finally {
    choosingLmuFolder = false;
    if (!detect && !settingsDialog.open) settingsDialog.showModal();
    if (settingsDialog.open) {
      const focus = trigger.hidden ? (trigger === $('choose-secondary-telemetry')
        ? $('change-secondary-telemetry') : $('choose-secondary-telemetry')) : trigger;
      focus.focus();
    }
  }
};
for (const button of document.querySelectorAll('[data-open-lmu-folder],[data-open-evo-folder]')) button.onclick = async () => {
  const {openLmuFolder,openEvoFolder} = button.dataset;
  const status = $(openEvoFolder ? 'evo-folder-selection-status' : 'folder-selection-status');
  setStatus(status,'');
  try {
    await lmu.openGameFolder(openEvoFolder ? 'evo' : 'lmu',openEvoFolder ?? openLmuFolder);
  } catch (error) {
    setStatus(status,requestErrorText(error),{error:true,temporary:false});
  }
};
const telemetryWorkbench = $('telemetry-workbench');
const viewerDivider = $('viewer-divider');
const telemetrySidebar = $('telemetry-sidebar');
function applySidebarWidth(percent) {
  if (Number.isFinite(percent)) telemetryWorkbench.style.setProperty('--sidebar-width', percent + '%');
  else telemetryWorkbench.style.removeProperty('--sidebar-width');
}
const sidebarWidth = () => telemetrySidebar.getBoundingClientRect().width;
const resetSidebarWidth = () => {
  applySidebarWidth(null);
  save({telemetrySidebarWidth:null});
};
attachChartResize(viewerDivider, () => -sidebarWidth(), offset => {
  const width = telemetryWorkbench.clientWidth;
  if (width) applySidebarWidth(Math.max(0, Math.min(100, -offset / width * 100)));
}, () => {
  const width = telemetryWorkbench.clientWidth;
  if (width) {
    const telemetrySidebarWidth = sidebarWidth() / width * 100;
    applySidebarWidth(telemetrySidebarWidth);
    save({telemetrySidebarWidth});
  }
}, resetSidebarWidth, 'x');
viewerDivider.onclick = event => { if (event.detail === 0) resetSidebarWidth(); };
new ResizeObserver(scheduleRender).observe($('plot-column'));

const summaryPanel = $('session-summary');
const telemetryPanels = $('telemetry-panels');
let summaryHeight;
function setSummaryHeight(percent) {
  summaryHeight = Math.max(20, Math.min(80, percent));
  telemetryPanels.style.setProperty('--summary-panel-flex', '0 0 ' + summaryHeight + '%');
}
attachChartResize($('telemetry-divider'),
  () => -summaryPanel.getBoundingClientRect().height,
  offset => {
    if (telemetryPanels.clientHeight) setSummaryHeight(-offset / telemetryPanels.clientHeight * 100);
  },
  () => save({summaryHeight}),
  () => {
    summaryHeight = null;
    telemetryPanels.style.removeProperty('--summary-panel-flex');
    save({summaryHeight});
  });
const graphsFullscreen = $('graphs-fullscreen');
const graphsFullscreenButton = $('toggle-graphs-fullscreen');
const graphToolbar = $('telemetry-graphs-toolbar');
const graphToolbarHome = graphToolbar.parentElement;
const graphToolbarNext = graphToolbar.nextSibling;
graphsFullscreenButton.onclick = () => {
  if (graphsFullscreen.open || popoutWindows.has('graphs')) return;
  hideScrollThumbs(document.body);
  graphsFullscreen.append(telemetryGraphsPanel,graphToolbar);
  graphsFullscreen.showModal();
  scheduleRender();
};
graphsFullscreen.addEventListener('close', () => {
  hideScrollThumbs(graphsFullscreen);
  telemetryGraphColumn.append(telemetryGraphsPanel);
  graphToolbarHome.insertBefore(graphToolbar,graphToolbarNext);
  graphsFullscreenButton.focus();
  scheduleRender();
});

const summaryDialog = $('summary-fullscreen');
const summaryToggle = $('toggle-summary-fullscreen');
const graphDialog = $('graph-dialog');
graphDialog.addEventListener('close', () => {
  if (graphDialog.ownerDocument !== document) document.body.append(graphDialog);
});
const presetDialog = $('preset-dialog');
presetDialog.addEventListener('close', () => {
  if (presetDialog.ownerDocument !== document) document.body.append(presetDialog);
});
const mergeDialog = $('merge-dialog');
mergeDialog.addEventListener('close', () => {
  if (mergeDialog.ownerDocument !== document) document.body.append(mergeDialog);
});
function focusPanelPopout(key, popup) {
  if (lmu.focusPanel) lmu.focusPanel(key).catch(error => message(error.message));
  else popup.focus();
}
function closePanelPopout(key) {
  if (lmu.dockPanel) lmu.dockPanel(key).catch(error => message(error.message));
  else popoutWindows.get(key)?.close();
}
const scrollThumbs = new WeakMap();
function hideScrollThumbs(host) {
  for (const {element} of scrollThumbs.get(host) ?? []) element.hidden = true;
}
function createScrollThumb(host, axis) {
  const element = host.ownerDocument.createElement('div');
  element.className = 'scroll-thumb scroll-thumb-' + axis.name;
  element.setAttribute('aria-hidden','true');
  element.hidden = true;
  host.append(element);
  const thumb = {element,axis};
  element.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    thumb.drag = {position:event[axis.pointer],offset:thumb.scroller[axis.offset]};
  };
  element.onpointermove = event => {
    if (!thumb.drag || !element.hasPointerCapture(event.pointerId)) return;
    thumb.scroller[axis.offset] = thumb.drag.offset + (event[axis.pointer] - thumb.drag.position) * thumb.ratio;
  };
  element.onlostpointercapture = () => {
    thumb.drag = null;
    showScrollThumbs(thumb.scroller);
  };
  return thumb;
}

function showScrollThumbs(scroller) {
  const doc = scroller.ownerDocument;
  const win = doc.defaultView;
  if (!win || !scroller.isConnected || win.matchMedia('(forced-colors: active)').matches) return;
  const host = scroller.closest('dialog[open]') ?? doc.body;
  let thumbs = scrollThumbs.get(host);
  if (!thumbs) {
    thumbs = [
      createScrollThumb(host,{name:'vertical',pointer:'clientY',offset:'scrollTop',viewport:'clientHeight',
        content:'scrollHeight',length:'height',position:'top'}),
      createScrollThumb(host,{name:'horizontal',pointer:'clientX',offset:'scrollLeft',viewport:'clientWidth',
        content:'scrollWidth',length:'width',position:'left'})
    ];
    scrollThumbs.set(host,thumbs);
    win.addEventListener('resize', () => hideScrollThumbs(host));
  }
  if (thumbs.some(thumb => thumb.drag && thumb.scroller !== scroller)) return;
  const bounds = scroller === doc.scrollingElement
    ? {top:0,left:0,right:win.innerWidth,bottom:win.innerHeight}
    : scroller.getBoundingClientRect();
  const styles = win.getComputedStyle(scroller);
  for (const thumb of thumbs) {
    const {element,axis} = thumb;
    const viewport = scroller[axis.viewport], content = scroller[axis.content];
    const length = Math.min(viewport, Math.max(24, viewport * viewport / content));
    if (content <= viewport || !(length < viewport) || styles[axis.name === 'vertical' ? 'overflowY' : 'overflowX'] === 'hidden') {
      element.hidden = true;
      continue;
    }
    thumb.scroller = scroller;
    thumb.ratio = (content - viewport) / (viewport - length);
    element.style[axis.length] = length + 'px';
    element.style[axis.position] = bounds[axis.position] + scroller[axis.offset] / thumb.ratio + 'px';
    if (axis.name === 'vertical') {
      const inset = scroller.matches('#plot-column,#telemetry-graphs-panel') ? parseFloat(styles.paddingRight) : 0;
      element.style.left = bounds.right - inset - 9 + 'px';
    } else {
      element.style.top = bounds.bottom - 9 + 'px';
    }
    element.hidden = false;
    clearTimeout(thumb.timer);
    thumb.timer = setTimeout(() => {
      if (!thumb.drag) element.hidden = true;
    },1500);
  }
}

const stickyTableSelector = '.lap-list-table,.trophy-table,#trophy-by-track-table,.results-classification-table,#driver-lap-times-table,#community-laps-table,#community-setups-table';
const stickyTables = new Set(document.querySelectorAll(stickyTableSelector));

function syncTableScrollFade(scroller) {
  const top = scroller.scrollTop;
  if (top <= 0) {
    scroller.removeAttribute('data-scroll-fade-edge');
    return;
  }
  const edge = top + scroller.clientHeight >= scroller.scrollHeight - 1 ? 'end' : 'middle';
  if (scroller.dataset.scrollFadeEdge !== edge) scroller.dataset.scrollFadeEdge = edge;
}

function showScrollbar(event) {
  const target = event.target;
  const scroller = target.nodeType === Node.DOCUMENT_NODE ? target.scrollingElement : target;
  if (stickyTables.has(scroller)) syncTableScrollFade(scroller);
  if (scroller?.classList) showScrollThumbs(scroller);
}
document.addEventListener('scroll', showScrollbar, true);

const scrollFadeEdges = new ResizeObserver(entries => {
  for (const {target,borderBoxSize} of entries) {
    const scroller = target.closest('#library,.map-card,' + stickyTableSelector);
    const height = borderBoxSize[0].blockSize + scroller.clientTop;
    scroller.style.setProperty('--scroll-fade-header',height + 'px');
  }
});
for (const edge of document.querySelectorAll('#library-tabs,.map-card > .card-head')) {
  scrollFadeEdges.observe(edge,{box:'border-box'});
}
// Use the current header measurement directly when a table is scrolled. Chromium
// can keep an earlier custom property value inside the scroll animation keyframes.
const tableScrollLayout = new ResizeObserver(entries => {
  for (const {target} of entries) syncTableScrollFade(target.closest(stickyTableSelector));
});
for (const scroller of stickyTables) {
  const table = scroller.querySelector('table');
  scrollFadeEdges.observe(table.tHead,{box:'border-box'});
  tableScrollLayout.observe(scroller);
  tableScrollLayout.observe(table);
}

function attachSectionSnap(scroller, selector, {charts = false, inset = () => 0, enabled = () => true, observe = []} = {}) {
  const snapDistance = charts ? 50 : 28;
  let lastTarget;
  let previousStop = scroller.scrollTop;
  const viewportTop = () => scroller.getBoundingClientRect().top + scroller.clientTop;
  function alignmentFor(target, top, scrollTop, maxScroll) {
    const rect = target.getBoundingClientRect();
    const offset = rect.top - top - inset(target);
    // A chart near the end may only have room to align with the bottom edge.
    if (charts && scrollTop + offset > maxScroll + 1) {
      return {offset:rect.bottom - top - scroller.clientHeight, edge:'bottom'};
    }
    return {offset,edge:'top'};
  }

  function updateAlignment() {
    const alignment = lastTarget && enabled() && scroller.contains(lastTarget) && lastTarget.getClientRects().length
      ? alignmentFor(lastTarget,viewportTop(),scroller.scrollTop,scroller.scrollHeight - scroller.clientHeight) : null;
    const gap = alignment ? Math.abs(alignment.offset) : Infinity;
    // Re-arm after leaving the snap area so small scrolls can move away freely.
    if (gap > snapDistance) lastTarget = undefined;
    // A bottom-aligned chart can still leave a chart heading near the top edge.
    scroller.classList.toggle('scroll-at-section-start',gap <= 1 && (charts || alignment.edge === 'top'));
    if (charts) scroller.classList.toggle('scroll-at-section-end',gap <= 1 && alignment.edge === 'bottom');
  }

  scroller.addEventListener('scroll',updateAlignment,{passive:true});
  scroller.addEventListener('scrollend',() => {
    updateAlignment();
    if (!enabled()) return;
    const top = viewportTop();
    const scrollTop = scroller.scrollTop;
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const movement = scrollTop - previousStop;
    previousStop = scrollTop;
    if (charts && (maxScroll <= 0 || !movement)) return;
    // Prefer nearby chart headings unless the scroll is approaching the end.
    const preferTop = charts && maxScroll - scrollTop > snapDistance;
    let nearest, bestScore = Infinity;
    for (const target of scroller.querySelectorAll(selector)) {
      if (!target.getClientRects().length) continue;
      const {offset,edge} = alignmentFor(target,top,scrollTop,maxScroll);
      const position = scrollTop + offset;
      const gap = Math.abs(offset);
      if (position <= (charts ? -1 : 1) || position > maxScroll + 1 || gap > snapDistance) continue;
      const score = gap + (preferTop && edge === 'bottom' ? snapDistance + 1 : 0);
      if (score >= bestScore) continue;
      nearest = {target,offset};
      bestScore = score;
    }
    if (!nearest) return;
    const {target,offset} = nearest;
    const distance = Math.abs(offset);
    // Let small scrolls move away from a chart and let a reversal snap back to it.
    if (target === lastTarget && (!charts || offset * movement <= 0)) return;

    const focused = scroller.ownerDocument.activeElement;
    if (distance > 1 && focused !== scroller && scroller.contains(focused) && focused.matches(':focus-visible')) {
      const rect = focused.getBoundingClientRect();
      const line = top + inset(target);
      const bottom = top + scroller.clientHeight;
      if ((rect.top >= line && rect.top - offset < line) ||
          (rect.bottom <= bottom && rect.bottom - offset > bottom)) return;
    }
    lastTarget = target;
    if (distance > 1) scroller.scrollTop = scrollTop + offset;
    previousStop = scroller.scrollTop;
    updateAlignment();
  });

  const layout = new ResizeObserver(updateAlignment);
  for (const element of [scroller,...observe]) layout.observe(element);
}

const telemetryChartList = $('charts');
for (const scroller of [telemetryGraphColumn,telemetryGraphsPanel]) {
  attachSectionSnap(scroller,'#charts > .chart',{
    charts:true, enabled:() => scroller.contains(telemetryChartList) && graphScrollContainer() === scroller,
    observe:[telemetryChartList,telemetryGraphsPanel,telemetryGraphColumn.querySelector('.map-card')]
  });
}
attachSectionSnap(summaryPanel.querySelector('.session-summary-content'),'#session-charts > .summary-chart',{
  charts:true, enabled:() => compareSessionsPanel.hidden && summaryCategory === 'vehicle', observe:[$('session-charts')]
});
for (const visualiser of ['aero','suspension']) {
  const plots = $(visualiser + '-plots');
  attachSectionSnap($(visualiser),`#${plots.id} > :is(.suspension-plot,.suspension-histograms)`,{
    charts:true,observe:[plots]
  });
}
const libraryTables = ['session-wrap','imported-laps-table'].map($);
const libraryTabs = $('library-tabs');
attachSectionSnap($('library'),'#session-wrap,#imported-laps-table',{
  inset:() => libraryTabs.getBoundingClientRect().height,
  observe:[libraryTabs,...libraryTables]
});
const distanceSections = ['favourite-cars','favourite-tracks'].map($);
attachSectionSnap($('results-distance'),'#favourite-cars,#favourite-tracks',{inset:() => 10,observe:distanceSections});
const recordsTable = $('records-table');
const recordHeadings = recordsTable.querySelector('thead');
attachSectionSnap(recordsTable,'.records-track-group',{
  inset:() => recordHeadings.getBoundingClientRect().height,
  observe:[recordHeadings,$('record-rows')]
});
attachSectionSnap(trophySection,'.trophy-grid,#trophy-by-track',{inset:() => 24,observe:[$('trophy-content')]});

function openPanelWindow(key,title) {
  const popup = window.open('about:blank', key, 'popup');
  if (!popup) {
    message('Could not open the ' + title + ' window.');
    return;
  }
  const doc = popup.document;
  doc.title = 'Total Telemetry · ' + title;
  doc.documentElement.lang = 'en-AU';
  doc.documentElement.style.cssText = document.documentElement.style.cssText;
  doc.body.className = 'panel-popout';
  observeTooltips(doc);
  doc.addEventListener('keydown',handleSelectBoundaryKey);
  popup.addEventListener('focus', scheduleRender);
  doc.addEventListener('visibilitychange', scheduleRender);
  doc.addEventListener('scroll', showScrollbar, true);
  const source = document.querySelector('link[rel="stylesheet"]');
  try {
    const sheet = new popup.CSSStyleSheet({baseURL:source.href});
    sheet.replaceSync(Array.from(source.sheet.cssRules,rule => rule.cssText).join('\n'));
    doc.adoptedStyleSheets = [sheet];
  } catch {
    const stylesheet = doc.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = source.href;
    stylesheet.onload = scheduleRender;
    doc.head.append(stylesheet);
  }
  return popup;
}
function engineerEventExample(id) {
  const request = Object.entries(liveEventRequests).find(([,event]) => event === id)?.[0];
  const damage = {zones:[{location:'front splitter',level:1}]};
  if (request) {
    return engineerInformationSpeech(request,{
      lapsLeft:8,rangeLaps:5.4,resource:'virtual energy',classPosition:3,position:7,gapAhead:1.2,gapBehind:2.4,
      usageComparison:{
        leader:{ownUsage:0.073,rivalUsage:0.068,resource:'virtual energy',delta:0.01},
        ahead:{ownUsage:0.073,rivalUsage:0.068,resource:'virtual energy',delta:0.005,gapSeconds:1.2},
        behind:{ownUsage:0.073,rivalUsage:0.068,resource:'virtual energy',delta:-0.005,gapSeconds:2.4}
      },
      damage,seconds:900,lastUsage:0.073,sectorReporting:true,lapReporting:true,tyreLife:[.81,.76,.87,.91],
      tyreTemperatures:[80,92,83,85],temperatures:{coolant:95,oil:105},brakingTemperatures:{front:705,rear:610}
    });
  }
  const adjustments = {
    traction:['T C one','5','4'],abs:['A B S','4','3'],'brake-bias':['Front brake bias','52.2 percent','52 percent',2000],
    'engine-map':['Motor map','Race','Safety Car'],'regen-map':['Energy deployment map','3','2'],
    'chassis-adjustment':['Brake migration','3','2'],'electronics-toggle':['Energy overtake mode','on','off']
  };
  if (adjustments[id]) {
    const [control,value,starting,step] = adjustments[id];
    return engineerAdjustmentSpeech(control,{value,starting,previous:starting,step},settings.engineerAdjustmentMode);
  }
  if (id === 'last-lap') return 'Last lap, ' + spokenLapTime(102305) + '.';
  if (id === 'sector-time') return engineerStintSpeech(id,{sector:2,seconds:31.23});
  if (id === 'damage-new') return engineerInformationSpeech('damage',{damage});
  if (id === 'overheat') return engineerInformationSpeech('damage',{damage:{zones:[],overheating:true}});
  const kind = ({'startup-time':'startup','time-reminders':'time','final-lap':'final','fuel-pit':'fuel','box-box':'box'})[id] ?? id;
  return engineerStintSpeech(kind,{
    sessionType:kind === 'startup' ? 'Qualifying' : 'Practice',
    seconds:kind === 'startup' ? 900 : 300,
    classPosition:3,position:7,resource:'virtual energy',lapsLeft:7.2,rangeLaps:5.4,key:'oil',value:116,hot:['front'],
    tyreLife:[.81,.70,.87,.91],tyreTemperatures:[91,115,97,91],damage:{zones:[],flatTyres:['Right rear']}
  });
}

let stopEngineerExample;
$('open-live-event-catalogue').onclick = () => {
  const existing = popoutWindows.get('events');
  if (existing && !existing.closed) {
    focusPanelPopout('events',existing);
    return;
  }
  const popup = openPanelWindow('events','Live Engineer Setup');
  if (!popup) return;
  popoutWindows.set('events',popup);
  popup.addEventListener('beforeunload',() => {
    setControllerTest(false,false);
    stopEngineerExample?.();
    if (engineerControllerCapturing) void setEngineerControllerCapture(false);
    engineerControllerPanel.hidden = true;
    document.body.append(engineerControllerPanel);
    popoutWindows.delete('events');
  },{once:true});

  const doc = popup.document;
  const panel = node('main',null,'live-event-catalogue');
  const testButton = node('button','Test Buttons','button-secondary');
  testButton.type = 'button';
  testButton.setAttribute('aria-pressed','false');
  const testStatus = node('p',null,'live-event-test-status');
  testStatus.setAttribute('role','status');
  testStatus.hidden = true;
  let controllerFlashTimer;
  const clearControllerHighlight = () => panel.querySelectorAll('.controller-pressed').forEach(row => row.classList.remove('controller-pressed'));
  function setControllerTest(enabled,observe = true) {
    testButton.setAttribute('aria-pressed',String(enabled));
    testButton.textContent = enabled ? 'Stop Button Test' : 'Test Buttons';
    testStatus.hidden = !enabled;
    testStatus.classList.toggle('explanatory-text', enabled);
    testStatus.textContent = enabled ? 'Press a button or move a POV hat to see its assignments.' : '';
    testStatus.title = testStatus.textContent;
    clearTimeout(controllerFlashTimer);
    clearControllerHighlight();
    void lmu.testEngineerController?.(enabled,observe).catch(() => {});
  }
  testButton.onclick = () => setControllerTest(testButton.getAttribute('aria-pressed') !== 'true');
  void lmu.testEngineerController?.(false,true).catch(() => {});
  panel.showEngineerControllerPress = press => {
    const testing = testButton.getAttribute('aria-pressed') === 'true';
    const binding = (settings.engineerControllerBindings ?? []).find(item =>
      item.device === press.device && item.button === press.button);
    const assignments = binding ? [['single','Single press'],['double','Double tap']].flatMap(([field,label]) => {
      const title = engineerControllerActions.find(([id]) => id === binding[field])?.[1];
      return title ? [label + ' · ' + title] : [];
    }) : [];
    if (testing) {
      testStatus.classList.remove('explanatory-text');
      testStatus.textContent = engineerControllerInputName(binding ?? press) + ' · ' + (assignments.join(', ') || 'Unassigned');
      testStatus.title = testStatus.textContent;
    }
    const key = controllerButtonKey(press);
    for (const row of panel.querySelectorAll('tr[data-input], tr[data-event]')) {
      row.classList.toggle('controller-pressed',row.dataset.input === key ||
        Boolean(binding && row.dataset.event && [liveEventRequests[binding.single],liveEventRequests[binding.double]].includes(row.dataset.event)));
    }
    if (!testing) {
      clearTimeout(controllerFlashTimer);
      controllerFlashTimer = setTimeout(clearControllerHighlight,650);
    }
  };
  panel.setAttribute('aria-labelledby','live-event-title');
  const toolbar = node('header',null,'live-event-toolbar');
  const heading = node('div',null,'live-event-heading');
  const title = node('h1','Live Engineer Setup');
  title.id = 'live-event-title';
  const close = node('button','Close','button-secondary');
  close.onclick = () => closePanelPopout('events');
  heading.append(title,close);
  const setupStatus = node('p',null,'live-event-setup-status');
  setupStatus.setAttribute('role','status');
  const openLive = node('button','Go to Live Monitoring','button-secondary');
  openLive.type = 'button';
  openLive.onclick = () => {
    if (!$('folders').open) $('settings-button').click();
    $('settings-tab-live').click();
    const id = settings.backgroundActivityMode !== 'driving-aware' ? 'live-monitoring-enabled' : 'live-engineer-feedback-enabled';
    focusPanelPopout('main',window);
    $(id).focus();
    closePanelPopout('events');
  };
  panel.refreshSetupStatus = () => {
    const watching = settings.backgroundActivityMode === 'driving-aware';
    const engineer = settings.liveEngineerFeedbackEnabled === true;
    const available = liveMonitoringState !== 'unavailable';
    const readingGame = ['lmu','evo'].some(game =>
      gameEnabled(game) && ['driving','garage','pits'].includes($('sim-telemetry-'+game+'-row').dataset.state));
    const status = !watching ? 'Turn on Live Monitoring to hear announcements.' :
      !engineer ? 'Turn on Live Engineer to hear these events.' :
      !available ? 'Live Monitoring is unavailable.' : !readingGame
        ? 'Waiting for live game data. You can still play examples.' : 'Live Engineer is ready.';
    setupStatus.classList.toggle('explanatory-text', !watching || !engineer || (available && !readingGame));
    if (setupStatus.textContent !== status) setupStatus.textContent = status;
    openLive.hidden = watching && engineer;
    openLive.textContent = watching ? 'Go to Live Engineer' : 'Go to Live Monitoring';
  };
  const exampleStatus = node('p',null,'live-event-example-status');
  exampleStatus.setAttribute('role','status');
  exampleStatus.hidden = true;
  function showExampleStatus(message) {
    exampleStatus.textContent = message;
    exampleStatus.title = message;
    exampleStatus.hidden = !message;
  }
  async function playExample(id,event) {
    stopEngineerExample?.();
    if (!liveEngineerAudioIdle() || simTelemetryDriving) {
      showExampleStatus('Try the example when you’re parked and the audio is clear.');
      return;
    }
    let cancelled = false, voice, url;
    const stop = () => {
      cancelled = true;
      voice?.pause();
      if (url) URL.revokeObjectURL(url);
      if (stopEngineerExample === stop) stopEngineerExample = undefined;
      showExampleStatus('');
    };
    stopEngineerExample = stop;
    const play = async source => {
      if (cancelled) return;
      voice = new Audio(source);
      voice.volume = simTelemetryAnnouncementVolume() / 100;
      const output = settings.simTelemetryAudioOutput;
      if (output && canSelectSimTelemetryOutput) {
        try { await voice.setSinkId(output); }
        catch (error) {
          if (error.name === 'NotFoundError' && settings.simTelemetryAudioOutput === output) resetSimTelemetryOutput();
        }
      }
      if (!cancelled) await voice.play();
    };
    try {
      showExampleStatus('Preparing example…');
      const voiceId = announcementVoice();
      const audio = await lmu.speakLiveVoice?.(voiceId,engineerEventExample(id));
      if (cancelled) return;
      if (!audio) throw new Error('Voice unavailable');
      url = URL.createObjectURL(new Blob([audio],{type:'audio/wav'}));
      showExampleStatus('Playing ' + event + '…');
      await play(url);
      if (!cancelled) {
        if (voice.ended) stop();
        else voice.addEventListener('ended',stop,{once:true});
      }
    } catch {
      if (!cancelled) {
        stop();
        showExampleStatus('Could not play the example. Check the announcement voice and audio output.');
      }
    }
  }

  const filters = node('div',null,'live-event-filters');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Event, trigger or announcement';
  const searchLabel = node('label','Search','live-event-search');
  searchLabel.append(search);
  filters.append(searchLabel);
  const selectFilter = (label,items) => {
    const field = node('label',label);
    const select = node('select');
    select.setAttribute('aria-label',label);
    option(select,'All','');
    for (const item of items) option(select,item,item);
    field.append(select);
    filters.append(field);
    return select;
  };
  const engineerEvents = liveEventCatalogue.filter(([id]) =>
    id !== 'last-lap' && liveEventControls.has(id) && !liveEventIndependentAnnouncements.includes(id));
  const lastLapDefault = () => settings.liveEventOverrides?.['last-lap']?.enabled === true;
  const enabledInSetup = id => liveEventEnabled(id) ||
    id === 'lap-toggle' && (lastLapDefault() || liveEventEnabled('last-lap'));
  let enabledOnly = true;
  const eventScope = node('div',null,'actions live-event-scope');
  eventScope.setAttribute('role','group');
  eventScope.setAttribute('aria-label','Events to show');
  const enabledEvents = node('button','Enabled Events','button-secondary');
  const allEvents = node('button','All Events','button-secondary');
  for (const [button,enabled] of [[enabledEvents,true],[allEvents,false]]) {
    button.type = 'button';
    button.setAttribute('aria-pressed',String(enabled));
    button.onclick = () => {
      enabledOnly = enabled;
      enabledEvents.setAttribute('aria-pressed',String(enabled));
      allEvents.setAttribute('aria-pressed',String(!enabled));
      render();
    };
    eventScope.append(button);
  }
  const group = selectFilter('Group',new Set(engineerEvents.map(row => row[1])));
  const game = selectFilter('Game',['LMU','EVO']);
  const triggerFilter = selectFilter('Trigger',['Automatic','Button']);
  const count = node('p');
  count.setAttribute('role','status');
  const presetBar = node('div',null,'live-event-actions live-event-preset-bar');
  const presetLabel = node('label','Preset');
  const preset = node('select');
  preset.setAttribute('aria-label','Preset');
  presetLabel.append(preset);
  const name = node('input');
  name.type = 'text';
  name.maxLength = 40;
  name.placeholder = 'Name a custom preset';
  name.setAttribute('aria-label','Custom preset name');
  const store = node('button','Save as Preset','button-secondary');
  const remove = node('button','Delete Custom Preset','button-secondary');
  const confirmDelete = node('button','Confirm Delete','button-secondary');
  const cancelDelete = node('button','Cancel','button-secondary');
  confirmDelete.hidden = cancelDelete.hidden = true;
  const presetStatus = node('p');
  presetStatus.setAttribute('role','status');
  const activePreset = node('p',null,'live-event-active-preset');
  activePreset.setAttribute('role','status');
  presetBar.append(presetLabel,activePreset,name,store,remove,confirmDelete,cancelDelete,presetStatus);

  function fillPresets(selection) {
    preset.replaceChildren();
    option(preset,'Choose a preset','');
    for (const key of Object.keys(liveEventPresets)) option(preset,key,'built:' + key);
    for (const item of settings.liveEventCustomPresets ?? []) option(preset,item.name,'saved:' + item.name);
    if (selection && [...preset.options].some(item => item.value === selection)) preset.value = selection;
    remove.hidden = !preset.value.startsWith('saved:');
    confirmDelete.hidden = cancelDelete.hidden = true;
  }
  const captureOptions = () => ({
    ...Object.fromEntries(Object.values(liveEventPreferenceKeys).map(key => [key,settings[key] === true])),
    engineerPitFuel:settings.engineerPitFuel === true,
    engineerAdjustmentAnnouncements:settings.engineerAdjustmentAnnouncements === true,
    liveEventOverrides:{...settings.liveEventOverrides},
    engineerAdjustmentMode:settings.engineerAdjustmentMode === 'actual' ? 'actual' : 'relative',
    ...Object.fromEntries(Object.entries(engineerEventLimits).map(([key,{defaultValue}]) => [key,settings[key] ?? defaultValue])),
    liveEngineerNearGapMs:liveEngineerNearGapMs(),
    liveEngineerFullNames:settings.liveEngineerFullNames === true
  });
  const persist = async (updates,message) => {
    const saved = await lmu.save(updates);
    const confirmed = Object.fromEntries(Object.keys(updates).map(key => [key,saved[key]]));
    Object.assign(settings,confirmed);
    syncSimTelemetryOptions();
    const serialise = value => JSON.stringify(value,(_,entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.keys(entry).sort().map(key => [key,entry[key]])) : entry);
    if (serialise(confirmed) !== serialise(updates)) {
      throw new Error('These preset changes could not be saved.');
    }
    presetStatus.textContent = message;
  };
  const knownPreset = settings.liveEventPresetSelection;
  const presetExists = selection => typeof selection === 'string' &&
    (selection.startsWith('built:') ? Object.hasOwn(liveEventPresets,selection.slice(6)) :
      selection.startsWith('saved:') && (settings.liveEventCustomPresets ?? []).some(item => item.name === selection.slice(6)));
  const matchesMinimal = engineerEvents.every(([id]) => liveEventEnabled(id) === liveEventMinimal.includes(id)) &&
    !lastLapDefault() && settings.liveEventOverrides?.['sector-toggle']?.startEnabled !== true &&
    settings.engineerAdjustmentMode !== 'actual' &&
    Object.entries(engineerEventLimits).every(([key,{defaultValue}]) => (settings[key] ?? defaultValue) === defaultValue) &&
    !engineerEvents.some(([id]) => settings.liveEventOverrides?.[id]?.priority);
  let appliedSelection = presetExists(knownPreset) ? knownPreset : knownPreset === undefined && matchesMinimal ? 'built:Minimal' : '';
  let presetEdited = settings.liveEventPresetEdited === true;
  function showActivePreset() {
    const name = appliedSelection.slice(appliedSelection.indexOf(':') + 1);
    activePreset.textContent = name ? name + (presetEdited ? ' · Customised' : ' · Active') : 'Custom settings';
  }
  fillPresets(appliedSelection);
  showActivePreset();
  const markPresetEdited = () => {
    if (presetEdited) return;
    presetEdited = true;
    save({liveEventPresetSelection:appliedSelection,liveEventPresetEdited:true});
    showActivePreset();
    presetStatus.textContent = 'Changes are active. Save as a preset to reuse them.';
  };
  function customPresetNameError(value) {
    const presets = settings.liveEventCustomPresets ?? [];
    if (!value || [...Object.keys(liveEventPresets),...presets.map(item => item.name)].some(key => key.toLowerCase() === value.toLowerCase())) {
      return 'Enter a new preset name.';
    }
    return presets.length >= 30 ? 'Delete a custom preset to save another.' : '';
  }
  function saveCurrentPreset(value) {
    const presets = settings.liveEventCustomPresets ?? [];
    return persist({liveEventCustomPresets:[...presets,{name:value,options:captureOptions()}],
      liveEventPresetSelection:'saved:' + value,liveEventPresetEdited:false},value + ' saved.');
  }
  function confirmPresetSwitch() {
    return new Promise(resolve => {
      const dialog = node('dialog');
      dialog.setAttribute('aria-label','Save Changes to Preset?');
      const title = node('h2','Save Changes to Preset?');
      const description = node('p','Save your edited event settings as a custom preset before switching.','explanatory-text');
      const form = node('form');
      const label = node('label','Custom preset name');
      const input = node('input');
      input.type = 'text';
      input.maxLength = 40;
      input.value = name.value.trim();
      label.append(input);
      const status = node('p');
      status.setAttribute('role','status');
      const buttons = node('div',null,'actions');
      const saveChanges = node('button','Save and Switch');
      const discard = node('button','Discard Changes','button-secondary');
      discard.type = 'button';
      discard.onclick = () => dialog.close('discard');
      const cancel = node('button','Cancel','button-secondary');
      cancel.type = 'button';
      cancel.onclick = () => dialog.close();
      buttons.append(saveChanges,discard,cancel);
      form.append(label,status,buttons);
      form.onsubmit = event => {
        event.preventDefault();
        status.textContent = customPresetNameError(input.value.trim());
        if (!status.textContent) dialog.close('save');
        else input.focus();
      };
      dialog.append(title,description,form);
      doc.body.append(dialog);
      dialog.addEventListener('close',() => {
        const action = dialog.returnValue;
        dialog.remove();
        resolve({action,name:input.value.trim()});
      },{once:true});
      dialog.showModal();
      input.focus();
    });
  }
  preset.onchange = async () => {
    const selection = preset.value;
    presetStatus.textContent = '';
    remove.hidden = !selection.startsWith('saved:');
    confirmDelete.hidden = cancelDelete.hidden = true;
    if (!selection) return;
    preset.disabled = store.disabled = remove.disabled = true;
    const presetName = selection.slice(selection.indexOf(':') + 1);
    try {
      if (presetEdited) {
        const decision = await confirmPresetSwitch();
        if (!decision.action) {
          fillPresets(appliedSelection);
          return;
        }
        if (decision.action === 'save') {
          await saveCurrentPreset(decision.name);
          appliedSelection = 'saved:' + decision.name;
          presetEdited = false;
          showActivePreset();
          name.value = '';
          fillPresets(selection);
        }
      }
      const custom = selection.startsWith('saved:') && (settings.liveEventCustomPresets ?? []).find(item => item.name === presetName);
      const ids = selection.startsWith('built:') && liveEventPresets[presetName];
      if (!custom && !ids) throw new Error('Choose an available preset.');
      const options = custom ? {engineerPitExitGreeting:true,...custom.options} : liveEventPresetSettings(ids);
      delete options.liveEngineerNearGapMs;
      delete options.liveEngineerFullNames;
      options.liveEventOverrides = {...options.liveEventOverrides};
      for (const id of liveEventIndependentAnnouncements) {
        delete options[liveEventPreferenceKeys[id]];
        const current = settings.liveEventOverrides?.[id];
        if (current) options.liveEventOverrides[id] = current;
        else delete options.liveEventOverrides[id];
      }
      let message = presetName + ' applied.';
      if (settings.backgroundActivityMode !== 'driving-aware') message += ' Live Monitoring is off.';
      if (settings.liveEngineerFeedbackEnabled !== true) message += ' Live Engineer is off.';
      await persist({...options,liveEventPresetSelection:selection,liveEventPresetEdited:false},message);
      appliedSelection = selection;
      presetEdited = false;
      showActivePreset();
      render();
    } catch (error) {
      fillPresets(appliedSelection);
      presetStatus.textContent = error.message;
      render();
    } finally {
      preset.disabled = store.disabled = remove.disabled = false;
    }
  };
  store.onclick = async () => {
    const value = name.value.trim();
    const error = customPresetNameError(value);
    if (error) {
      presetStatus.textContent = error;
      name.focus();
      return;
    }
    store.disabled = true;
    try {
      await saveCurrentPreset(value);
      name.value = '';
      appliedSelection = 'saved:' + value;
      presetEdited = false;
      showActivePreset();
      fillPresets(appliedSelection);
    } catch (error) {
      presetStatus.textContent = error.message;
    } finally {
      store.disabled = false;
    }
  };
  remove.onclick = () => {
    remove.hidden = true;
    confirmDelete.hidden = cancelDelete.hidden = false;
    confirmDelete.focus();
  };
  cancelDelete.onclick = () => fillPresets(preset.value);
  confirmDelete.onclick = async () => {
    confirmDelete.disabled = true;
    const selected = preset.value;
    try {
      const deletingActive = appliedSelection === selected;
      await persist({
        liveEventCustomPresets:settings.liveEventCustomPresets.filter(item => selected !== 'saved:' + item.name),
        ...(deletingActive ? {liveEventPresetSelection:'',liveEventPresetEdited:presetEdited} : {})
      },'Custom preset deleted.');
      if (deletingActive) appliedSelection = '';
      showActivePreset();
      fillPresets(appliedSelection);
    } catch (error) {
      presetStatus.textContent = error.message;
    } finally {
      confirmDelete.disabled = false;
    }
  };
  const navigation = node('div',null,'actions live-event-tabs');
  navigation.id = 'live-setup-tabs';
  navigation.setAttribute('role','tablist');
  navigation.setAttribute('aria-label','Live Engineer Setup views');
  toolbar.append(heading,navigation);

  const scroller = node('div',null,'table-wrap live-event-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('role','region');
  scroller.setAttribute('aria-label','Live events');
  const table = node('table');
  table.setAttribute('aria-labelledby',title.id);
  const headers = node('thead');
  const headerRow = node('tr');
  for (const label of ['Event','Enabled','When it plays','What you’ll hear']) {
    const cell = node('th',label);
    cell.scope = 'col';
    headerRow.append(cell);
  }
  headers.append(headerRow);
  table.append(headers);
  scroller.append(table);
  const events = node('section',null,'live-event-view');
  events.id = 'live-events-view';
  const eventControls = node('div',null,'live-event-toolbar');
  const eventStatus = node('div',null,'live-event-status-line');
  eventStatus.append(count,exampleStatus);
  const setupStatusLine = node('div',null,'actions live-event-setup-line');
  setupStatusLine.append(setupStatus,openLive);
  eventControls.append(setupStatusLine,presetBar,eventScope,filters,eventStatus);
  const testControls = node('div',null,'live-event-status-line');
  testControls.append(testButton,testStatus);
  toolbar.append(testControls);
  events.append(eventControls,scroller);
  const views = [
    ['Events',events],
    ['Controller Bindings',engineerControllerPanel]
  ];
  for (const [label,view] of views) {
    const active = view === events;
    const tab = node('button',label,'button-secondary');
    tab.type = 'button';
    tab.id = view.id + '-tab';
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',view.id);
    tab.setAttribute('aria-selected',String(active));
    tab.tabIndex = active ? 0 : -1;
    view.setAttribute('role','tabpanel');
    view.setAttribute('aria-labelledby',tab.id);
    view.hidden = !active;
    navigation.append(tab);
  }
  panel.append(toolbar,...views.map(([,view]) => view));
  doc.body.append(panel);
  bindTabs(navigation.id,() => {
    if (!engineerControllerPanel.hidden) renderEngineerControllerBindings();
    else if (engineerControllerCapturing) void setEngineerControllerCapture(false);
    syncSimTelemetryOptions();
    if (!events.hidden) render();
  },doc);
  syncSimTelemetryOptions();
  let visible = [];

  const render = () => {
    const previousScroll = scroller.scrollTop;
    const term = search.value.trim().toLowerCase();
    visible = engineerEvents.filter(row =>
      (!enabledOnly || enabledInSetup(row[0])) &&
      (!group.value || row[1] === group.value) &&
      (!game.value || row[4] === game.value || row[4] === 'Both') &&
      (!triggerFilter.value || ['lap-toggle','sector-toggle'].includes(row[0]) ||
        triggerFilter.value === (Object.values(liveEventRequests).includes(row[0]) ? 'Button' : 'Automatic')) &&
      (!term || (row[0] === 'lap-toggle' && 'last lap time'.includes(term)) ||
        row.slice(1).some(value => value.toLowerCase().includes(term))));
    for (const body of [...table.tBodies]) body.remove();
    function configure(title, caption, choices, selected, onChange) {
      const details = node('details',null,'live-event-configure');
      details.append(node('summary',title),settingChoice(caption,choices,selected,onChange));
      return details;
    }
    function settingChoice(caption, choices, selected, onChange) {
      const label = node('label',caption);
      const select = node('select');
      select.setAttribute('aria-label',caption);
      for (const [text,value] of choices) option(select,text,value);
      select.value = selected;
      select.onchange = () => {
        onChange(select.value);
        markPresetEdited();
      };
      label.append(select);
      return label;
    }
    let category, body;
    for (const [id,categoryName,event,eventStatus,sim,rank,trigger,variations] of visible) {
      if (category !== categoryName) {
        category = categoryName;
        body = node('tbody');
        const banner = node('tr');
        const label = node('th',category);
        label.colSpan = 4;
        label.scope = 'rowgroup';
        if (category === 'In-car adjustments and energy systems') {
          label.append(configure('Configure In-Car Adjustments','In-Car Adjustment Announcement Style',[
            ['Clicks From Starting Value','relative'],['Actual Value','actual']
          ],settings.engineerAdjustmentMode === 'actual' ? 'actual' : 'relative',value => {
            clearTimeout(engineerAdjustmentTimer);
            pendingEngineerAdjustments.clear();
            save({engineerAdjustmentMode:value});
          }));
        }
        banner.append(label);
        body.append(banner);
        table.append(body);
      }
      const row = node('tr');
      const lap = id === 'lap-toggle';
      const sector = id === 'sector-toggle';
      const reporting = lap || sector;
      const eventName = lap ? 'Lap reporting' : sector ? 'Sector reporting' : event;
      const label = node('th',eventName);
      label.scope = 'row';
      label.append(node('div',sim === 'Both' ? 'LMU and AC EVO' : sim === 'EVO' ? 'AC EVO' : sim,'live-event-game'));
      const controls = node('td');
      const toggle = node('input');
      toggle.type = 'checkbox';
      toggle.checked = liveEventEnabled(id);
      toggle.setAttribute('aria-label',lap ? 'Allow lap reporting button' : 'Enable ' + eventName);
      if (lap) {
        const buttonToggle = node('label',null,'live-event-button-toggle');
        buttonToggle.append(toggle,doc.createTextNode(' Button'));
        controls.append(buttonToggle);
      } else controls.append(toggle);
      toggle.onchange = () => {
        markPresetEdited();
        const key = liveEventPreferenceKeys[id];
        if (key) save({[key]:toggle.checked});
        else {
          const updates = {liveEventOverrides:{...settings.liveEventOverrides,
            [id]:{...settings.liveEventOverrides?.[id],enabled:toggle.checked}}};
          if (toggle.checked && liveEventFuel.includes(id) && !settings.engineerPitFuel) {
            updates.engineerPitFuel = true;
            for (const sibling of liveEventFuel) if (sibling !== id) updates.liveEventOverrides[sibling] = {
              ...updates.liveEventOverrides[sibling],enabled:false
            };
          }
          if (toggle.checked && liveEventAdjustments.includes(id) && !settings.engineerAdjustmentAnnouncements) {
            updates.engineerAdjustmentAnnouncements = true;
            for (const sibling of liveEventAdjustments) if (sibling !== id) updates.liveEventOverrides[sibling] = {
              ...updates.liveEventOverrides[sibling],enabled:false
            };
          }
          save(updates);
        }
        syncSimTelemetryOptions();
        for (const game of liveEngineerStates.keys()) prepareLiveEngineerRecords(game);
        if (enabledOnly && !enabledInSetup(id)) {
          render();
          enabledEvents.focus({preventScroll:true});
        }
      };
      row.dataset.event = id;
      const requestAction = Object.keys(liveEventRequests).find(action => liveEventRequests[action] === id);
      const triggerCell = node('td');
      if (reporting) {
        triggerCell.append(node('div',lap ? 'Reports each valid lap when on.' : 'Reports each timed sector when on.','explanatory-text'));
        const key = lap ? 'last-lap' : id;
        const flag = lap ? 'enabled' : 'startEnabled';
        triggerCell.append(settingChoice('Starts', [['Off','off'],['On','on']],
          settings.liveEventOverrides?.[key]?.[flag] === true ? 'on' : 'off',value => {
            save({liveEventOverrides:{...settings.liveEventOverrides,[key]:{
              ...settings.liveEventOverrides?.[key],[flag]:value === 'on'
            }}});
            if (enabledOnly && !enabledInSetup(id)) {
              render();
              enabledEvents.focus({preventScroll:true});
            }
          }));
      } else triggerCell.append(node('strong',requestAction ? 'Button' : 'Automatic'),node('div',trigger,'explanatory-text'));
      if (requestAction) {
        const bindings = (settings.engineerControllerBindings ?? []).flatMap(binding =>
          [['single','Single press'],['double','Double tap']].filter(([field]) => binding[field] === requestAction)
            .map(([,press]) => ({binding,press})));
        for (const {binding,press} of bindings) {
          const hardware = engineerControllerInputName({...binding,label:''});
          const assignment = node('div',null,'live-event-assignment');
          assignment.append(node('strong',(binding.label || hardware) + ' · ' + press));
          if (binding.label) assignment.append(node('div',hardware,'live-event-game'));
          triggerCell.append(assignment);
        }
        const bind = node('button',bindings.length ? 'Add Binding' : 'Bind Button','button-secondary');
        bind.type = 'button';
        bind.setAttribute('aria-label',(bindings.length ? 'Add binding for ' : 'Bind button for ') + eventName);
        bind.onclick = () => {
          const tab = doc.getElementById(engineerControllerPanel.id + '-tab');
          tab.click();
          tab.focus();
          void setEngineerControllerCapture(true,requestAction);
        };
        triggerCell.append(bind);
      }
      const variationsCell = node('td');
      variationsCell.append(node('span',lap ? 'Reads the time of each completed valid lap.' :
        sector ? 'Reads each timed sector.' : variations,'explanatory-text'));
      const preview = node('button','Play Example','button-secondary');
      preview.type = 'button';
      preview.setAttribute('aria-label','Play example for ' + eventName);
      preview.onclick = () => void playExample(lap ? 'last-lap' : sector ? 'sector-time' : id,eventName);
      variationsCell.append(preview);
      const advanced = node('details',null,'live-event-configure');
      advanced.append(node('summary','Advanced'));
      const priorities = lap ? [
        ['last-lap','Lap time priority','Normal'],[id,'Button confirmation priority','Normal']
      ] : [[id,reporting ? 'Button confirmation priority' : 'Priority',rank === 'On request' ? 'Normal' : rank]];
      for (const [eventId,caption,defaultPriority] of priorities) {
        const custom = settings.liveEventOverrides?.[eventId]?.priority;
        advanced.append(settingChoice(caption,[['Default · '+defaultPriority,''],...['Urgent','High','Normal','Silent'].map(level=>[level,level])],
          custom === 'On request' ? 'Normal' : custom ?? '',value => {
            const entry = {...settings.liveEventOverrides?.[eventId]};
            if (value) entry.priority = value;
            else delete entry.priority;
            save({liveEventOverrides:{...settings.liveEventOverrides,[eventId]:entry}});
          }));
      }
      if (reporting) {
        const confirmation = node('button','Play Button Confirmation','button-secondary');
        confirmation.type = 'button';
        confirmation.onclick = () => void playExample(id,eventName + ' confirmation');
        advanced.append(confirmation);
      }
      variationsCell.append(advanced);
      const eventLimits = {
        'engine-temp-warning':['engineerCoolantLimit','engineerOilLimit'],
        'brake-temp-warning':['engineerBrakeLimit'],
        'brake-warmup':['engineerBrakeWarmLimit','engineerBrakeWarmSeconds'],
        'tyre-warmup':['engineerTyreWarmLimit'],
        'tyre-temp-warning':['engineerTyreHotLimit']
      };
      for (const key of eventLimits[id] ?? []) {
        const {label,min,max,defaultValue,step,unit} = engineerEventLimits[key];
        const limits = Array.from({length:(max - min) / step + 1},(_,index) => {
          const value = min + index * step;
          const imperial = usingImperial('temperature');
          const display = unit === 'seconds' ? value + (value === 1 ? ' second' : ' seconds') :
            imperial ? Math.round(value * 1.8 + 32) + ' °F' : value + ' °C';
          return [display,String(value)];
        });
        const caption = id === 'brake-warmup' ? label : label + ' temperature limit';
        const summary = 'Set ' + (id === 'brake-warmup' ? caption.toLowerCase() : label.toLowerCase() + ' limit');
        triggerCell.append(configure(summary,caption,limits,
          String(settings[key] ?? defaultValue),value => save({[key]:Number(value)})));
      }
      row.append(label,controls,triggerCell,variationsCell);
      body.append(row);
    }
    count.classList.toggle('explanatory-text', !visible.length && enabledOnly);
    count.textContent = visible.length
      ? 'Showing ' + visible.length + ' of ' + engineerEvents.length + ' events'
      : enabledOnly ? 'No matching enabled events. Choose All Events to see more.' : 'No matching events';
    scroller.scrollTop = previousScroll;
  };

  panel.refreshTemperatureUnit = render;
  panel.refreshSetupStatus();
  search.addEventListener('input',render);
  for (const field of [group,game,triggerFilter]) field.addEventListener('change',render);
  render();
  search.focus();
};

lmu.onEngineerControllerPress?.(press => {
  popoutWindows.get('events')?.document.querySelector('.live-event-catalogue')?.showEngineerControllerPress?.(press);
});

const customColoursPanel = $('custom-colours-panel');
$('open-custom-colours').onclick = () => {
  const existing = popoutWindows.get('colours');
  if (existing && !existing.closed) {
    focusPanelPopout('colours',existing);
    return;
  }
  const popup = openPanelWindow('colours','Custom Colours');
  if (!popup) return;
  popoutWindows.set('colours',popup);
  popup.document.body.append(customColoursPanel);
  customColoursPanel.hidden = false;
  interfaceColourFields();
  popup.addEventListener('beforeunload',() => {
    customColoursPanel.hidden = true;
    document.body.append(customColoursPanel);
    popoutWindows.delete('colours');
  },{once:true});
};
$('close-custom-colours').onclick = () => closePanelPopout('colours');

function toggleVisualiser(name,button,indicator) {
  const existing = popoutWindows.get(name);
  if (existing && !existing.closed) {
    closePanelPopout(name);
    return;
  }
  if (!lap) return;
  const panel = $(name);
  const title = $(name + '-title').textContent;
  $('dock-' + name).onclick = () => closePanelPopout(name);
  const popup = openPanelWindow(name,title);
  if (!popup) return;
  const home = panel.parentElement;
  popoutWindows.set(name,popup);
  popup.document.body.append(panel);
  panel.hidden = false;
  setWindowButton(button,'dock','Dock ' + title,indicator);
  const plotObserver = visualiserPlotObserver(popup);
  for (const svg of panel.querySelectorAll('.suspension-plot svg')) plotObserver.observe(svg);
  popup.addEventListener('beforeunload',() => {
    plotObserver.disconnect();
    panel.hidden = true;
    home.append(panel);
    popoutWindows.delete(name);
    setWindowButton(button,'pop','Pop Out ' + title,indicator);
    scheduleRender();
  },{once:true});
  renderVisualiserLaps();
}
function setWindowButton(button, icon, label, indicator) {
  button.classList.add('icon-button');
  if (indicator) indicator.querySelector('path').setAttribute('d',uiIconPaths[icon]);
  else button.replaceChildren(uiIcon(icon));
  button.dataset.tooltip = label;
  button.setAttribute('aria-label',label);
}
function togglePanelPopout(key, panel, title) {
  const existing = popoutWindows.get(key);
  if (existing && !existing.closed) {
    closePanelPopout(key);
    return;
  }
  const popup = openPanelWindow(key,title);
  if (!popup) return;
  hideScrollThumbs(document.body);
  const doc = popup.document;
  const sidebarPanel = key === 'summary' || Object.hasOwn(telemetrySidebarViews,key);
  const dockPosition = document.createComment('Dock position for ' + title);
  panel.before(dockPosition);
  const button = $('pop-out-' + key);
  setWindowButton(button,'dock','Dock ' + title);
  let graphHeader, graphToolbarHome;
  if (key === 'graphs') {
    button.hidden = true;
    const toolbar = $('telemetry-graphs-toolbar');
    graphToolbarHome = toolbar.parentElement;
    graphsFullscreenButton.disabled = true;
    doc.body.classList.add('graph-popout');
    graphHeader = node('div', undefined, 'graph-popout-header');
    const graphReferenceToggle = node('input');
    graphReferenceToggle.id = 'show-graph-reference';
    graphReferenceToggle.type = 'checkbox';
    graphReferenceToggle.checked = $('show-track-reference').checked;
    graphReferenceToggle.disabled = !secondary;
    graphReferenceToggle.onchange = changeReferenceTrace;
    const referenceLabel = node('label', undefined, 'check');
    referenceLabel.append(graphReferenceToggle, 'Show Reference Trace');
    const dockGraphs = node('button', undefined, 'button-secondary');
    dockGraphs.id = 'dock-graphs';
    dockGraphs.type = 'button';
    setWindowButton(dockGraphs,'dock','Dock Telemetry Graphs');
    dockGraphs.onclick = () => closePanelPopout(key);
    graphHeader.append(referenceLabel,dockGraphs);
    panel.prepend(graphHeader);
  }
  popoutWindows.set(key, popup);
  if (key === 'summary') {
    summaryToggle.hidden = true;
    $('telemetry-divider').hidden = true;
  }
  doc.body.append(panel);
  if (graphToolbarHome) doc.body.append($('telemetry-graphs-toolbar'));
  if (key === 'summary') observeSummaryPlots();
  if (sidebarPanel) showTelemetrySidebar();
  popup.addEventListener('resize', () => {
    if (key === 'summary') redrawSummaryPlots();
    scheduleRender();
  });
  popup.addEventListener('beforeunload', () => {
    for (const dialog of [graphDialog,mergeDialog,presetDialog,channelDialog,bookmarkDialog,deleteTelemetryNoteDialog,segmentDialog,thirdLapDialog]) {
      if (dialog.ownerDocument !== doc) continue;
      dialog.close();
      document.body.append(dialog);
    }
    if (graphToolbarHome) graphToolbarHome.append($('telemetry-graphs-toolbar'));
    popoutWindows.delete(key);
    graphHeader?.remove();
    dockPosition.replaceWith(panel);
    setWindowButton(button,'pop','Pop Out ' + title);
    if (key === 'summary') {
      summaryToggle.hidden = false;
      $('telemetry-divider').hidden = false;
      observeSummaryPlots();
    } else if (key === 'graphs') {
      button.hidden = false;
      graphsFullscreenButton.disabled = false;
      updateActiveLapComparison();
    }
    if (sidebarPanel) showTelemetrySidebar();
    scheduleRender();
  }, {once:true});
  scheduleRender();
}
$('pop-out-graphs').onclick = () => togglePanelPopout('graphs', $('telemetry-graphs-panel'), 'Telemetry Graphs');
$('pop-out-summary').onclick = () => {
  if (!summaryDialog.open) togglePanelPopout('summary', summaryPanel, 'Session Summary');
};
summaryToggle.onclick = () => {
  if (summaryDialog.open) {
    summaryDialog.close();
    return;
  }
  summaryDialog.append(summaryPanel);
  setWindowButton(summaryToggle,'exitFull','Exit Full Screen');
  $('pop-out-summary').hidden = true;
  summaryDialog.showModal();
  summaryToggle.focus();
};
summaryDialog.addEventListener('close', () => {
  telemetryPanels.append(summaryPanel);
  setWindowButton(summaryToggle,'full','Full Screen Session Summary');
  $('pop-out-summary').hidden = false;
  summaryToggle.focus();
});

window.addEventListener('resize', () => {
  if (summaryPanel.ownerDocument === document) redrawSummaryPlots();
  scheduleRender();
});
let lmuScanTimer, evoScanTimer, friendSyncTimer, sharedRecordsTimer, desktopUpdateTimer;
let lmuFoldersWatched = false, lmuScanHasErrors = false;
let workTimersStarted = false;
let simTelemetryDriving = false;
let simTelemetryManagedGames = [];
let simTelemetryLoading = false;
let simTelemetryVoice;
let simTelemetryVoiceUrl;
let simTelemetrySpeechRequest = 0;
let simTelemetrySpeechPending = false;
let announcementVoiceSetup;

const simTelemetryVolumeInput = $('sim-telemetry-volume');
const simTelemetryOutputSelect = $('sim-telemetry-output');
const announcementVoiceSelect = $('announcement-voice');
const simTelemetryMediaDevices = navigator.mediaDevices;
const canSelectSimTelemetryOutput = Boolean(simTelemetryMediaDevices?.enumerateDevices &&
  typeof HTMLMediaElement.prototype.setSinkId === 'function');
let simTelemetryOutputRequest = 0;

function announcementVoice() {
  return ['english','american','northern'].includes(settings.announcementVoice) ? settings.announcementVoice : 'scottish';
}

function prepareAnnouncementVoice() {
  const id = announcementVoice();
  if (!lmu.prepareLiveVoice) return Promise.resolve(false);
  if (announcementVoiceSetup?.id === id) return announcementVoiceSetup.promise;
  const status = $('announcement-voice-status');
  const setup = announcementVoiceSetup = {id};
  status.classList.remove('explanatory-text');
  setStatus(status,'Preparing announcement voice…',{temporary:false});
  setup.promise = lmu.prepareLiveVoice(id).catch(() => false).then(ready => {
    if (announcementVoiceSetup === setup) {
      announcementVoiceSetup = undefined;
      setStatus(status,ready ? 'Voice ready for offline playback.' : 'Voice unavailable. Using the original Scottish announcements.',
        {error:!ready,temporary:false});
    }
    return ready;
  });
  return setup.promise;
}

function simTelemetryAnnouncementVolume() {
  const volume = settings.simTelemetryVolume;
  return Number.isInteger(volume) && volume >= 0 && volume <= 100 ? volume : 100;
}

function updateSimTelemetryVolume() {
  const volume = simTelemetryVolumeInput.valueAsNumber;
  $('sim-telemetry-volume-value').value = volume + '%';
  simTelemetryVolumeInput.setAttribute('aria-valuetext',volume + '%');
  if (simTelemetryVoice) simTelemetryVoice.volume = volume / 100;
}

function resetSimTelemetryOutput() {
  save({simTelemetryAudioOutput:''});
  simTelemetryOutputSelect.value = '';
  if (simTelemetryVoice?.sinkId) void simTelemetryVoice.setSinkId('').catch(() => {});
}

async function refreshSimTelemetryOutputs() {
  if (settings.simTelemetryBetaAvailable !== true || !canSelectSimTelemetryOutput) return;
  const request = ++simTelemetryOutputRequest;
  const devices = await simTelemetryMediaDevices.enumerateDevices().catch(() => null);
  if (!devices || request !== simTelemetryOutputRequest) return;
  const outputs = new Map([['','Windows Default']]);
  for (const {kind,deviceId,label} of devices) {
    if (kind === 'audiooutput' && deviceId && deviceId !== 'default') {
      outputs.set(deviceId,label || 'Audio Output ' + outputs.size);
    }
  }
  const selectedOutput = settings.simTelemetryAudioOutput || '';
  if (!outputs.has(selectedOutput)) resetSimTelemetryOutput();
  simTelemetryOutputSelect.replaceChildren(...Array.from(outputs,([id,label]) => new Option(label,id)));
  simTelemetryOutputSelect.value = settings.simTelemetryAudioOutput || '';
}

simTelemetryVolumeInput.oninput = updateSimTelemetryVolume;
simTelemetryVolumeInput.onchange = () => save({simTelemetryVolume:simTelemetryVolumeInput.valueAsNumber});
simTelemetryOutputSelect.onchange = () => save({simTelemetryAudioOutput:simTelemetryOutputSelect.value});
simTelemetryMediaDevices?.addEventListener('devicechange',refreshSimTelemetryOutputs);

announcementVoiceSelect.onchange = () => {
  save({announcementVoice:announcementVoiceSelect.value});
  simTelemetrySpeechRequest++;
  simTelemetrySpeechPending = false;
  announcementVoiceSetup = undefined;
  void prepareAnnouncementVoice();
};

function liveEventEnabled(id) {
  if (id === 'last-lap' && lapReportingOverride !== undefined && settings.liveEventOverrides?.['lap-toggle']?.enabled !== false) return lapReportingOverride;
  const key = liveEventPreferenceKeys[id];
  if (key) return settings[key] === true;
  if (liveEventFuel.includes(id) && settings.engineerPitFuel !== true) return false;
  if (liveEventAdjustments.includes(id) && settings.engineerAdjustmentAnnouncements !== true) return false;
  return settings.liveEventOverrides?.[id]?.enabled ?? !liveEventNew.includes(id);
}

function liveEventPriority(id) {
  const suggested = liveEventCatalogue.find(row => row[0] === id)?.[5];
  const priority = settings.liveEventOverrides?.[id]?.priority ?? suggested ?? 'Normal';
  if (priority === 'Silent / in-app') return 'Silent';
  return priority === 'On request' ? 'Normal' : priority;
}

const liveEventSpeechQueue = new Map();
const isCommunityRecordSpeech = event => event?.group === 'communityRecordAnnouncements';
let liveRaceInProgress = false;
const communityRecordsMuted = () => settings.muteCommunityRecordsDuringRaces === true && liveRaceInProgress;

function applyCommunityRecordRaceMute() {
  if (!communityRecordsMuted()) return;
  for (const [id,event] of liveEventSpeechQueue) {
    if (isCommunityRecordSpeech(event)) liveEventSpeechQueue.delete(id);
  }
  flushFriendBeatCallout();
  if (isCommunityRecordSpeech(playingLiveEvent) && !liveEngineerAudioIdle()) {
    simTelemetrySpeechRequest++;
    simTelemetrySpeechPending = false;
    simTelemetryVoice?.pause();
    playingLiveEvent = undefined;
  }
  flushLiveEventSpeech();
}

let liveEventSpeechTimer, playingLiveEvent;
let currentLiveEventPriority = Infinity;

function deferPlayingCommunityRecord() {
  const event = playingLiveEvent;
  if (!isCommunityRecordSpeech(event) || liveEngineerAudioIdle()) return;
  if (!liveEventSpeechQueue.has(event.id)) liveEventSpeechQueue.set(event.id,event);
  simTelemetrySpeechRequest++;
  simTelemetrySpeechPending = false;
  simTelemetryVoice?.pause();
  playingLiveEvent = undefined;
  clearTimeout(liveEventSpeechTimer);
  liveEventSpeechTimer = setTimeout(flushLiveEventSpeech,125);
}

function playLiveEvent(id,filename,speech,named,group,controllerRequest = false) {
  const rank = liveEventRanks.indexOf(liveEventPriority(id));
  if (!liveEventEnabled(id) || rank < 0 || rank === liveEventRanks.indexOf('Silent')) return;
  const now = Date.now();
  const event = {id,filename,speech,named,group,controllerRequest};
  const record = isCommunityRecordSpeech(event);
  const timeReminder = id === 'time-reminders' || id === 'startup-time';
  event.expires = now + (record || timeReminder ? 20000 : rank === 0 ? 2500 : rank === 1 ? 4000 : 6500);
  if (record && communityRecordsMuted()) return;
  if (record || id === 'pit-exit-greeting') event.readyAt = now + 250;
  if (id === 'pit-exit-greeting' && !liveEngineerAudioIdle() && !isCommunityRecordSpeech(playingLiveEvent)) return;
  liveEventSpeechQueue.set(id,event);
  flushLiveEventSpeech();
}

function flushLiveEventSpeech() {
  clearTimeout(liveEventSpeechTimer);
  const now = Date.now();
  for (const [id,event] of liveEventSpeechQueue) {
    if (event.expires <= now || !liveEventEnabled(id) || liveEventPriority(id) === 'Silent' ||
        settings[event.group] === false || settings.backgroundActivityMode !== 'driving-aware' ||
        (event.controllerRequest && !controllerAudioAllowed) ||
        (isCommunityRecordSpeech(event) && communityRecordsMuted())) liveEventSpeechQueue.delete(id);
  }
  if ([...liveEventSpeechQueue.values()].some(event =>
      event.id !== 'pit-exit-greeting' && event.group === 'liveEngineerFeedbackEnabled')) {
    liveEventSpeechQueue.delete('pit-exit-greeting');
  }
  const event = [...liveEventSpeechQueue.values()].sort((a,b) =>
    Number(isCommunityRecordSpeech(a)) - Number(isCommunityRecordSpeech(b)) ||
    liveEventRanks.indexOf(liveEventPriority(a.id)) - liveEventRanks.indexOf(liveEventPriority(b.id)))[0];
  if (!event) return;
  const record = isCommunityRecordSpeech(event);
  const priority = liveEventRanks.indexOf(liveEventPriority(event.id));
  if (!record) deferPlayingCommunityRecord();
  const canPlay = event.id === 'pit-exit-greeting' && now < event.readyAt ? false : record
    ? now >= event.readyAt && liveEngineerAudioIdle()
    : liveEngineerAudioIdle() || (priority === 0 && currentLiveEventPriority > 0);
  if (canPlay) {
    liveEventSpeechQueue.delete(event.id);
    if (priority === 0) simTelemetryVoice?.pause();
    void playSimTelemetryAnnouncement(event.filename,typeof event.speech === 'function' ? event.speech() : event.speech,event.named,event.group,priority,event).catch(() => {});
  }
  if (liveEventSpeechQueue.size) {
    clearTimeout(liveEventSpeechTimer);
    liveEventSpeechTimer = setTimeout(flushLiveEventSpeech,125);
  }
}

function liveAdjustmentEvent(control) {
  if (control.includes('T C') || control.startsWith('Traction control') || control === 'Stability control') return 'traction';
  if (control === 'A B S') return 'abs';
  if (control.toLowerCase().includes('bias') || control === 'Electronic brake balance') return 'brake-bias';
  if (['Motor map','Engine map','Turbo setting'].includes(control)) return 'engine-map';
  if (['Energy deployment map','Energy recharge map'].includes(control)) return 'regen-map';
  if (['Energy heat charging','Energy overtake mode','Performance mode'].includes(control)) return 'electronics-toggle';
  return 'chassis-adjustment';
}

let liveSpeechGroup;
async function playSimTelemetryAnnouncement(filename = 'telemetry-ready.mp3', text = 'New telemetry available.', named = false, group, priority = Infinity, event) {
  const available = () => (!group || settings[group] !== false) &&
    (!isCommunityRecordSpeech(event) || !communityRecordsMuted()) && (!event ||
    (!event.controllerRequest || controllerAudioAllowed) &&
    Date.now() < event.expires && settings.backgroundActivityMode === 'driving-aware' &&
    liveEventEnabled(event.id) && liveEventPriority(event.id) !== 'Silent');
  if (!available()) return;
  stopEngineerExample?.();
  liveSpeechGroup = group;
  playingLiveEvent = event;
  currentLiveEventPriority = priority;
  const request = ++simTelemetrySpeechRequest;
  simTelemetrySpeechPending = true;
  try {
    const id = announcementVoice();
    let audio;
    if ((id !== 'scottish' || named) && lmu.speakLiveVoice) {
      try { audio = await lmu.speakLiveVoice(id,text); } catch {}
    }
    if (request !== simTelemetrySpeechRequest || !available()) return;
    simTelemetryVoice?.pause();
    if (simTelemetryVoiceUrl) URL.revokeObjectURL(simTelemetryVoiceUrl);
    simTelemetryVoiceUrl = audio ? URL.createObjectURL(new Blob([audio],{type:'audio/wav'})) : undefined;
    if (!audio && !filename) throw new Error('The announcement voice is unavailable.');
    const voice = simTelemetryVoice = new Audio(simTelemetryVoiceUrl ?? filename);
    voice.volume = simTelemetryAnnouncementVolume() / 100;
    const output = settings.simTelemetryAudioOutput;
    if (output && canSelectSimTelemetryOutput) {
      try {
        await voice.setSinkId(output);
      } catch (error) {
        if (error.name === 'NotFoundError' && settings.simTelemetryAudioOutput === output) resetSimTelemetryOutput();
      }
    }
    if (request === simTelemetrySpeechRequest && voice === simTelemetryVoice && available()) await voice.play();
  } finally {
    if (request === simTelemetrySpeechRequest) simTelemetrySpeechPending = false;
  }
}

$('live-engineer-test').onclick = async ({currentTarget:button}) => {
  const status = $('live-engineer-test-status');
  setStatus(status,'');
  button.disabled = true;
  try {
    await prepareAnnouncementVoice();
    await playSimTelemetryAnnouncement('live-engineer-audio/3-tenths.mp3',liveEngineerSpeech('3-tenths','Sam Turner'),true);
  } catch {
    setStatus(status,'Could not play the test announcement.',{error:true});
  } finally {
    button.disabled = false;
  }
};

const liveEngineerSnapshots = new Map();
const liveEngineerEligibleBests = new Map();
const liveEngineerStates = new Map();
const liveEngineerLastLaps = new Map();
const liveEngineerLastSpokenLaps = new Map();
const liveEngineerRefreshMs = 5 * 60_000;
const liveLmuPolicyRefreshMs = 30_000;
const liveEngineerPersonalKey = 'live-engineer-personal-bests';
const liveEngineerPersonalBests = new Map(Object.entries(readLiveEngineerPersonalBests()));
let liveEngineerLmuHistory;
const liveEngineerOptions = {
  'live-engineer-near-own':'liveEngineerNearOwn',
  'live-engineer-near-friend':'liveEngineerNearFriend',
  'live-engineer-own-best':'liveEngineerOwnBest',
  'live-engineer-friend-beats':'liveEngineerFriendBeatsLap',
  'live-engineer':'liveEngineer'
};
const liveTrackKey = value => String(value ?? '').normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const liveEvoCarKey = value => liveTrackKey(String(value ?? '').replace(/^ks[_ -]/i,''));
const liveLmuClasses = new Map(Object.entries({
  hyper:'Hypercar', hypercar:'Hypercar', lmh:'Hypercar', lmdh:'Hypercar',
  gt3:'GT3', lmgt3:'GT3', gte:'GTE', lmgte:'GTE',
  lmp2:'LMP2 WEC', lmp2wec:'LMP2 WEC', weclmp2:'LMP2 WEC',
  lmp2elms:'LMP2 ELMS', elmslmp2:'LMP2 ELMS', lmp2elmsspec:'LMP2 ELMS',
  lmp3:'LMP3', lmp3elms:'LMP3', elmslmp3:'LMP3'
}));

function liveEngineerDriver(game) {
  return normaliseDriverName(game === 'evo' ? settings.evoDriver : settings.primaryDriver);
}

function liveEngineerEnabled() {
  return settings.backgroundActivityMode === 'driving-aware' && settings.communityRecordAnnouncements !== false && Object.values(liveEngineerOptions).some(key => settings[key] === true);
}

function liveEngineerFriendsEnabled() {
  return settings.liveEngineer === true || settings.liveEngineerNearFriend === true;
}

function liveEngineerNearGapMs() {
  const gap = settings.liveEngineerNearGapMs;
  return Number.isInteger(gap) && gap >= 500 && gap <= 5000 && gap % 500 === 0 ? gap : 1000;
}

communityRecordOption('live-engineer-near-gap').onchange = ({target}) => save({liveEngineerNearGapMs:Number(target.value)});

function readLiveEngineerPersonalBests() {
  try { return JSON.parse(localStorage.getItem(liveEngineerPersonalKey)) ?? {}; }
  catch { return {}; }
}

function liveEngineerLapMs(time) {
  return Number.isSafeInteger(time) && time > 0 ? time : Infinity;
}

function liveEngineerRecordStamp(game,record) {
  if (game === 'lmu') return recordedGameVersion(record.gameVersion);
  const date = (record.recorded ?? '').slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

function liveEngineerMeetsCutoff(game,stamp,cutoff) {
  return !cutoff || Boolean(stamp && (game === 'lmu' ? compareVersions(stamp,cutoff) >= 0 : stamp >= cutoff));
}

function liveEngineerSavedBest(identity,game,cutoff) {
  const saved = liveEngineerPersonalBests.get(identity);
  // A legacy time has no game version or date attached.
  let best = cutoff ? Infinity : liveEngineerLapMs(saved?.allTime ?? saved);
  for (const [stamp,time] of Object.entries(saved?.laps ?? {})) {
    if (liveEngineerMeetsCutoff(game,stamp,cutoff)) best = Math.min(best,liveEngineerLapMs(time));
  }
  return best;
}

function rememberLiveEngineerPersonalBest(identity,stamp,time,unrestrictedBest) {
  const saved = liveEngineerPersonalBests.get(identity);
  const laps = saved?.laps ?? {};
  const allTime = liveEngineerLapMs(saved?.allTime ?? saved);
  const nextAllTime = Math.min(allTime,unrestrictedBest);
  const fasterLap = stamp && time < liveEngineerLapMs(laps[stamp]);
  if (!fasterLap && nextAllTime === allTime) return;
  if (fasterLap) laps[stamp] = time;
  liveEngineerPersonalBests.set(identity,{allTime:Number.isFinite(nextAllTime) ? nextAllTime : null,laps});
  try { localStorage.setItem(liveEngineerPersonalKey, JSON.stringify(Object.fromEntries(liveEngineerPersonalBests))); }
  catch { /* The current app instance keeps the best time in memory. */ }
}

function liveEngineerLmuRecords() {
  const driver = liveEngineerDriver('lmu');
  const cached = liveEngineerLmuHistory;
  if (cached?.sessions === sessions && cached.results === resultRecords && cached.driver === driver) return cached.records;
  const records = localRecordCandidates().map(({session,bestLap,dimensions}) => ({
    track:dimensions[0], layout:dimensions[1], carClass:session.carClass, lmp2Variant:session.lmp2Variant,
    time:bestLap.time, validity:bestLap.validity, driver:session.driver, gameVersion:session.gameVersion,
  }));
  liveEngineerLmuHistory = {driver,sessions,results:resultRecords,records};
  return records;
}

function liveEngineerCommunity(game,snapshot) {
  const community = snapshot?.community;
  if (!settings.communityConfigured || !community) return;
  if (game !== 'lmu') return community;
  const serverMinimum = community.minimumGameVersion;
  const syncedMinimum = communityMinimumGameVersion;
  const server = recordedGameVersion(serverMinimum);
  const synced = recordedGameVersion(syncedMinimum);
  if (!server && !synced && serverMinimum !== '' && syncedMinimum !== '') return;
  // While the two endpoints disagree, use the stricter known version.
  const minimumGameVersion = server && synced
    ? (compareVersions(server,synced) >= 0 ? server : synced)
    : server || synced;
  return {...community,minimumGameVersion};
}

function prepareLiveEngineerRecords(game) {
  const driver = liveEngineerDriver(game);
  if (!liveEngineerEnabled() || !gameEnabled(game) ||
      !['garage','pits','waiting-location','driving'].includes(liveEngineerStates.get(game))) return;
  const generation = friendConnectionGeneration;
  const useCommunity = settings.communityConfigured;
  const previous = liveEngineerSnapshots.get(game);
  const sameDriver = previous?.generation === generation && previous.driver === driver;
  if (sameDriver && previous.useCommunity === useCommunity && Date.now() < previous.refreshAt) return;
  const snapshot = {generation,driver,useCommunity,refreshAt:Date.now() + 30_000,
    localRecords:sameDriver ? previous.localRecords : [],
    community:sameDriver && useCommunity ? previous.community : undefined};
  liveEngineerSnapshots.set(game,snapshot);
  const requests = [];
  if (game === 'evo') {
    requests.push(lmu.evoLocalTrackRecords().then(records => { snapshot.localRecords = records; }));
  }
  if (useCommunity) {
    requests.push(lmu.liveEngineerRecords(game).then(standings => { snapshot.community = standings; }));
  }
  void Promise.allSettled(requests).then(results => {
    if (results.every(result => result.status === 'fulfilled')) {
      snapshot.refreshAt = Date.now() + (game === 'lmu' && useCommunity ? liveLmuPolicyRefreshMs : liveEngineerRefreshMs);
    }
  });
}

for (const [id,key] of Object.entries(liveEngineerOptions)) {
  communityRecordOption(id).onchange = event => {
    save({[key]:event.target.checked});
    syncSimTelemetryOptions();
    if (!liveEngineerEnabled()) liveEngineerSnapshots.clear();
    else {
      for (const game of liveEngineerStates.keys()) prepareLiveEngineerRecords(game);
      if (event.target.checked) {
        void refreshSimTelemetryOutputs();
        void prepareAnnouncementVoice();
      }
    }
  };
}

function liveEngineerContest(lap, records) {
  const {game} = lap;
  const layout = liveTrackKey(lap.layout);
  const track = liveTrackKey(lap.track);
  const classLabel = liveLmuClasses.get(liveTrackKey(lap.carClass));
  if (game === 'lmu' && (!layout || !classLabel)) return;
  const compatible = records.filter(record => {
    const name = liveTrackKey(record.track);
    const variant = liveTrackKey(record.layout);
    if (!name || !variant) return false;
    if (game === 'lmu') return recordClassLabel(record) === classLabel &&
      (layout === variant || layout === name + variant);
    return name === track && layout && (variant === layout || name + variant === layout);
  });
  let entries = compatible;
  if (game === 'evo') {
    const car = liveEvoCarKey(lap.car);
    const matches = new Set(compatible.filter(record => lap.carClass
      ? recordClassLabel(record) === lap.carClass : liveEvoCarKey(record.car) === car).map(friendContestKey));
    // Unknown models require an exact server match to resolve the contest,
    // including single-make records.
    if (matches.size !== 1) return;
    entries = compatible.filter(record => matches.has(friendContestKey(record)));
  }
  const keys = new Set(entries.map(friendContestKey));
  if (keys.size === 1) return {key:keys.values().next().value,entries};
}

function liveEngineerClip(crossed, rank, gapMs) {
  if (crossed > 1) {
    if (rank <= 3) return ['fastest','second','third'][rank - 1];
    return crossed === 2 ? 'two-friends' : crossed === 3 ? 'three-friends' : 'more-friends';
  }
  return liveEngineerGapClip(gapMs);
}

function liveEngineerGapClip(gapMs) {
  if (gapMs < 100) return 'under-a-tenth';
  if (gapMs < 150) return 'one-tenth';
  if (gapMs < 950) return Math.round(gapMs / 100) + '-tenths';
  return gapMs < 1100 ? 'a-second' : 'over-a-second';
}

const liveEngineerGroupSpeech = {
  fastest:"You are fastest among your friends.",
  second:"You have moved up to second among your friends.",
  third:"You have moved up to third among your friends.",
  'two-friends':"You have moved ahead of two friends.",
  'three-friends':"You have moved ahead of three friends.",
  'more-friends':"You have moved ahead of more friends."
};
const liveEngineerGapWords = {
  'under-a-tenth':'less than a tenth',
  'one-tenth':'a tenth',
  'a-second':'about a second',
  'over-a-second':'more than a second'
};
const liveEngineerTenths = ['','','two','three','four','five','six','seven','eight','nine'];

function liveEngineerSpokenName(friend) {
  const name = String(friend ?? '').normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}'’ -]/gu,' ')
    .replace(/^[’' -]+|[’' -]+$/g,'').replace(/\s+/g,' ');
  const spoken = settings.liveEngineerFullNames === true ? name : name.split(' ')[0];
  return spoken.slice(0,48).replace(/[’' -]+$/g,'');
}

function liveEngineerGapSpeech(clip) {
  return liveEngineerGapWords[clip] ?? liveEngineerTenths[parseInt(clip,10)] + ' tenths';
}

function liveEngineerNearGapSpeech(gapMs) {
  const tenths = Math.round(gapMs / 100);
  if (tenths <= 10) return liveEngineerGapSpeech(liveEngineerGapClip(gapMs));
  const numbers = ['zero','one',...liveEngineerTenths.slice(2)];
  const fraction = tenths % 10;
  return numbers[Math.floor(tenths / 10)] + (fraction ? ' point ' + numbers[fraction] : '') + ' seconds';
}

function liveEngineerSpeech(clip, friend) {
  if (liveEngineerGroupSpeech[clip]) return liveEngineerGroupSpeech[clip];
  const name = liveEngineerSpokenName(friend);
  const owner = name || 'a friend';
  const amount = liveEngineerGapSpeech(clip);
  return 'You have beaten the record set by ' + owner + ' by ' + amount + '.';
}

function liveEngineerOfficial(record) {
  return record.validity === 'official' && Number.isFinite(record.time) && record.time > 0;
}

function liveEngineerOwnHistory(lap,driver,records) {
  const contest = liveEngineerContest(lap,records.filter(record =>
    liveEngineerOfficial(record) && normaliseDriverName(record.driver) === driver));
  return contest?.entries.reduce((best,record) => Math.min(best,Math.round(record.time * 1000)),Infinity) ?? Infinity;
}

function liveEngineerFriendsCallout(lap,driver,identity,snapshot,eligibleRecords,sessionBest) {
  if (!liveEngineerFriendsEnabled() || !settings.communityConfigured || !snapshot?.community) return;
  const {game,timeMs} = lap;
  const {minimumGameVersion,minimumRecordedDate} = liveEngineerCommunity(game,snapshot);
  const contest = liveEngineerContest(lap,eligibleRecords.filter(liveEngineerOfficial));
  const boardKey = JSON.stringify([snapshot.generation,identity,contest?.key,minimumGameVersion,minimumRecordedDate]);
  const friends = new Map();
  let previousBest = Math.min(liveEngineerEligibleBests.get(boardKey) ?? Infinity,sessionBest);
  for (const record of contest?.entries ?? []) {
    const name = normaliseDriverName(record.driver);
    const time = Math.round(record.time * 1000);
    if (name === driver) previousBest = Math.min(previousBest,time);
    else if (name && time < (friends.get(name)?.time ?? Infinity)) friends.set(name,{name:record.driver,time});
  }
  if (game === 'lmu' && lap.opponentBests?.length) {
    const communityDrivers = new Set(snapshot.community.records.filter(liveEngineerOfficial)
      .map(record => normaliseDriverName(record.driver)));
    const category = liveLmuClasses.get(liveTrackKey(lap.carClass));
    for (const rival of lap.opponentBests) {
      const name = normaliseDriverName(rival.driver);
      const time = liveEngineerLapMs(rival.timeMs);
      if (!name || name === driver || !communityDrivers.has(name) ||
          liveLmuClasses.get(liveTrackKey(rival.carClass)) !== category) continue;
      if (time < (friends.get(name)?.time ?? Infinity)) {
        friends.set(name,{name:friends.get(name)?.name ?? rival.driver,time,live:true});
      }
    }
  }
  if (game === 'evo' && settings.shareTrackRecords === true) {
    for (const rival of lap.evoLiveBests ?? []) {
      const name = normaliseDriverName(rival.driver);
      const time = liveEngineerLapMs(rival.timeMs);
      if (!name || name === driver ||
          !liveEngineerMeetsCutoff(game,liveEngineerRecordStamp(game,rival),minimumRecordedDate)) continue;
      if (time < (friends.get(name)?.time ?? Infinity)) {
        friends.set(name,{name:friends.get(name)?.name ?? rival.driver,time,live:true});
      }
    }
  }
  if (!friends.size) return;
  liveEngineerEligibleBests.set(boardKey,Math.min(previousBest,timeMs));
  const crossed = [...friends.values()].filter(entry => entry.time > timeMs && entry.time <= previousBest)
    .sort((a,b) => a.time - b.time);
  if (settings.liveEngineer === true && crossed.length) {
    const rank = 1 + [...friends.values()].filter(entry => entry.time < timeMs).length;
    const details = crossed.map(entry => entry.name + ' (−' + ((entry.time - timeMs) / 1000).toFixed(3) + ' s)');
    const gameName = game === 'evo' ? 'AC EVO' : 'LMU';
    const label = [...friends.values()].some(entry => entry.live) ? gameName + ' · Live comparison' : gameName;
    addRecordNotification('live-engineer:' + JSON.stringify([boardKey,lap.session,lap.number,timeMs]),
      label + ' · ' + lapTime(timeMs / 1000) + ' · Ahead of ' + details.join(', '),{quiet:true});
    const clip = liveEngineerClip(crossed.length,rank,crossed[0].time - timeMs);
    const named = crossed.length === 1;
    return {clip,text:liveEngineerSpeech(clip,named ? crossed[0].name : ''),named};
  }
  if (settings.liveEngineerNearFriend !== true) return;
  const nearMs = liveEngineerNearGapMs();
  let nearest;
  for (const entry of friends.values()) {
    const gap = timeMs - entry.time;
    if (gap >= 0 && gap <= nearMs && (!nearest || entry.time > nearest.time)) nearest = entry;
  }
  if (!nearest) return;
  const name = liveEngineerSpokenName(nearest.name);
  const owner = name || 'a friend';
  const gap = timeMs - nearest.time;
  const text = gap === 0 ? 'You matched the personal best set by ' + owner + '.' :
    'You are ' + liveEngineerNearGapSpeech(gap) + ' off the personal best set by ' + owner + '.';
  return {clip:'near-friend-pb',text,named:true};
}

function liveEngineerPersonalCallout(timeMs,previousBest) {
  if (!Number.isFinite(previousBest)) return;
  if (settings.liveEngineerOwnBest === true && timeMs < previousBest) {
    const gap = liveEngineerGapSpeech(liveEngineerGapClip(previousBest - timeMs));
    return {clip:'own-pb',text:'New personal best by ' + gap + '.',named:true};
  }
  const gap = timeMs - previousBest;
  if (settings.liveEngineerNearOwn !== true || gap < 0 || gap > liveEngineerNearGapMs()) return;
  return {clip:'near-own-pb',text:gap === 0 ? 'You matched your personal best.' :
    'You are ' + liveEngineerNearGapSpeech(gap) + ' off your personal best.',named:true};
}

function liveEngineerAudioIdle() {
  return !simTelemetrySpeechPending && (!simTelemetryVoice || simTelemetryVoice.paused || simTelemetryVoice.ended);
}

const liveEngineerSessionTimes = new Map();
let friendBeatCallout, friendBeatTimer;

function flushFriendBeatCallout() {
  clearTimeout(friendBeatTimer);
  const callout = friendBeatCallout;
  if (!callout || Date.now() >= callout.expires || communityRecordsMuted() ||
      settings.backgroundActivityMode !== 'driving-aware' || settings.communityRecordAnnouncements === false || settings.liveEngineerFriendBeatsLap !== true ||
      liveEngineerStates.get(callout.game) !== 'driving' || liveEngineerSessionTimes.get(callout.game) !== callout.session ||
      callout.time >= callout.session.pb) {
    friendBeatCallout = undefined;
    return;
  }
  if (!liveEngineerAudioIdle()) {
    friendBeatTimer = setTimeout(flushFriendBeatCallout,250);
    return;
  }
  friendBeatCallout = undefined;
  const name = liveEngineerSpokenName(callout.driver) || 'A friend';
  const gap = liveEngineerGapSpeech(liveEngineerGapClip(callout.session.pb - callout.time));
  playLiveEvent('friend-beats',null,name + ' beat your personal best by ' + gap + '.',true,'communityRecordAnnouncements');
}

function liveEngineerSession(game,run) {
  let session = liveEngineerSessionTimes.get(game);
  if (session?.run !== run) {
    session = {run,pb:Infinity,rivals:new Map()};
    liveEngineerSessionTimes.set(game,session);
  }
  return session;
}

lmu.onSimTelemetryRivals?.(({game,run,rivals}) => {
  if (settings.backgroundActivityMode !== 'driving-aware' || !gameEnabled(game)) return;
  if (!run) {
    liveEngineerSessionTimes.delete(game);
    return;
  }
  const session = liveEngineerSession(game,run);
  const ownLap = session.lap;
  const snapshot = liveEngineerSnapshots.get(game);
  const driver = liveEngineerDriver(game);
  const community = snapshot?.driver === driver && snapshot?.generation === friendConnectionGeneration
    ? liveEngineerCommunity(game,snapshot) : undefined;
  const cutoff = game === 'lmu' ? community?.minimumGameVersion : community?.minimumRecordedDate;
  const eligible = ownLap && community && ownLap.cutoff === cutoff && Number.isFinite(session.pb) &&
    liveEngineerMeetsCutoff(game,ownLap.stamp,cutoff);
  const knownLmuDrivers = game === 'lmu' && eligible
    ? new Set(community.records.filter(liveEngineerOfficial).map(record => normaliseDriverName(record.driver)))
    : null;
  let beatenBy;
  for (const rival of rivals) {
    const name = normaliseDriverName(rival.driver);
    const time = liveEngineerLapMs(rival.timeMs);
    if (!name || !Number.isFinite(time)) continue;
    const category = game === 'lmu' ? liveLmuClasses.get(liveTrackKey(rival.carClass)) : '';
    const key = JSON.stringify([name,category]);
    const previous = session.rivals.get(key) ?? Infinity;
    if (time >= previous) continue;
    session.rivals.set(key,time);
    if (!eligible || name === ownLap.driver || time >= session.pb || previous < session.pb) continue;
    if (game === 'lmu') {
      if (!knownLmuDrivers.has(name) || category !== ownLap.category) continue;
    } else if (settings.shareTrackRecords !== true ||
        !liveEngineerMeetsCutoff(game,liveEngineerRecordStamp(game,rival),cutoff)) continue;
    if (!beatenBy || time < beatenBy.time) beatenBy = {driver:rival.driver,time};
  }
  if (!beatenBy || settings.communityRecordAnnouncements === false || settings.liveEngineerFriendBeatsLap !== true || liveEngineerStates.get(game) !== 'driving') return;
  friendBeatCallout = {game,session,expires:Date.now() + 8000,...beatenBy};
  flushFriendBeatCallout();
});

lmu.onSimTelemetryLap?.(lap => {
  const {game,timeMs} = lap;
  if (settings.liveEngineerFeedbackEnabled === true && liveEventEnabled('last-lap') && gameEnabled(game) &&
      Number.isFinite(liveEngineerLapMs(timeMs))) {
    const spokenLap = JSON.stringify([lap.session,lap.number,timeMs,lap.driver,lap.layout]);
    if (liveEngineerLastSpokenLaps.get(game) !== spokenLap) {
      liveEngineerLastSpokenLaps.set(game,spokenLap);
      playLiveEvent('last-lap',null,'Last lap, ' + spokenLapTime(timeMs) + '.',true,'liveEngineerFeedbackEnabled');
    }
  }
  const driver = normaliseDriverName(lap.driver);
  const selectedDriver = liveEngineerDriver(game);
  const layout = liveTrackKey(lap.layout);
  const category = game === 'lmu' ? liveLmuClasses.get(liveTrackKey(lap.carClass)) :
    liveTrackKey(lap.carClass) || liveEvoCarKey(lap.car);
  if (!liveEngineerEnabled() || !gameEnabled(game) || !driver || !layout || !category ||
      (selectedDriver && selectedDriver !== driver) || !Number.isFinite(liveEngineerLapMs(timeMs))) return;
  const identity = JSON.stringify([game,driver,liveTrackKey(lap.track),layout,category]);
  const completion = JSON.stringify([identity,lap.session,lap.number,timeMs]);
  if (liveEngineerLastLaps.get(game) === completion) return;
  liveEngineerLastLaps.set(game,completion);
  prepareLiveEngineerRecords(game);
  const snapshot = liveEngineerSnapshots.get(game);
  const current = snapshot?.generation === friendConnectionGeneration && snapshot.driver === selectedDriver ? snapshot : undefined;
  const community = liveEngineerCommunity(game,current);
  const cutoff = game === 'lmu' ? community?.minimumGameVersion : community?.minimumRecordedDate;
  const stamp = liveEngineerRecordStamp(game,game === 'evo'
    ? {recorded:new Date().toLocaleDateString('en-CA')} : lap);
  const liveRun = game === 'lmu' ? lap.lmuLiveRun : lap.evoLiveRun;
  if (liveRun && liveEngineerMeetsCutoff(game,stamp,cutoff)) {
    const liveSession = liveEngineerSession(game,liveRun);
    liveSession.lap = {stamp,driver,category,cutoff};
    liveSession.pb = Infinity;
    // A lap can be the first message after startup, so seed the board without making an announcement.
    for (const rival of game === 'lmu' ? lap.opponentBests ?? [] : lap.evoLiveBests ?? []) {
      const name = normaliseDriverName(rival.driver);
      const rivalClass = game === 'lmu' ? liveLmuClasses.get(liveTrackKey(rival.carClass)) : '';
      const key = JSON.stringify([name,rivalClass]);
      liveSession.rivals.set(key,Math.min(liveSession.rivals.get(key) ?? Infinity,liveEngineerLapMs(rival.timeMs)));
    }
  }
  if ((settings.communityConfigured && !community) || !liveEngineerMeetsCutoff(game,stamp,cutoff)) {
    rememberLiveEngineerPersonalBest(identity,stamp,timeMs,Infinity);
    return;
  }
  const localRecords = game === 'lmu' ? liveEngineerLmuRecords() : current?.localRecords ?? [];
  const records = [...localRecords,...(community?.records ?? [])].filter(record =>
    liveEngineerMeetsCutoff(game,liveEngineerRecordStamp(game,record),cutoff));
  // LMU's session best is from the same game version. EVO's shared-memory best has no date.
  const sessionBest = game === 'evo' && cutoff ? Infinity : liveEngineerLapMs(lap.previousBestMs);
  const known = liveEngineerOwnHistory(lap,driver,records);
  const previousBest = Math.min(known,sessionBest,liveEngineerSavedBest(identity,game,cutoff));
  if (liveRun) liveEngineerSession(game,liveRun).pb = Math.min(previousBest,timeMs);
  rememberLiveEngineerPersonalBest(identity,stamp,timeMs,cutoff ? Infinity : Math.min(previousBest,timeMs));
  const personal = liveEngineerPersonalCallout(timeMs,previousBest);
  const friend = liveEngineerFriendsCallout(lap,driver,identity,current,records,sessionBest);
  const callouts = [friend,personal].filter(Boolean).map(callout => ({
    ...callout,id:callout === friend ? (callout.clip === 'near-friend-pb' ? 'near-friend' : 'friend-pb')
      : (callout.clip === 'own-pb' ? 'own-pb' : 'near-own')
  })).filter(({id}) => liveEventEnabled(id) && liveEventPriority(id) !== 'Silent');
  callouts.sort((a,b) => liveEventRanks.indexOf(liveEventPriority(a.id)) - liveEventRanks.indexOf(liveEventPriority(b.id)));
  if (callouts.length) {
    const first = callouts[0];
    playLiveEvent(first.id,'live-engineer-audio/' + first.clip + '.mp3',
      callouts.map(callout => callout.text).join(' '),callouts.some(callout => callout.named),'communityRecordAnnouncements');
  }
});

function automaticBackgroundWorkAllowed() {
  return !(settings.backgroundActivityMode === 'driving-aware' && simTelemetryDriving) &&
    (windowFocus !== 'background' || (settings.simTelemetryBetaAvailable && settings.backgroundActivityMode === 'driving-aware'));
}

function updateSimTelemetryGameStatus(game,state) {
  const message = ({
    closed:'Game not running',
    disconnected:game === 'lmu'
      ? 'Waiting for shared memory. If this persists, enable plugins in LMU Gameplay settings and restart the game.'
      : 'Waiting for shared memory',
    unreadable:'Shared memory could not be read',
    idle:'Waiting for a session',
    garage:'In the garage',
    pits:'In the pit lane',
    'waiting-player':'Waiting for the player car',
    'waiting-location':'Waiting for the car to move',
    spectating:'Viewing another car',
    paused:game === 'lmu' ? 'Session paused' : 'Session paused or in replay',
    finished:'Session ended',
    driving:'Driving'
  })[state] ?? '';
  const row = $('sim-telemetry-'+game+'-row');
  row.hidden = !gameEnabled(game) || !message;
  row.dataset.state = state ?? '';
  const status = $('sim-telemetry-'+game+'-status');
  if (status.textContent !== message) status.textContent = message;
}

lmu.onSimTelemetryState?.(({status,managedGames,lmuState,evoState,raceInProgress}) => {
  if (liveRaceInProgress !== (raceInProgress === true)) {
    liveRaceInProgress = raceInProgress === true;
    applyCommunityRecordRaceMute();
  }
  liveMonitoringState = status;
  simTelemetryManagedGames = managedGames;
  updateSimTelemetryGameStatus('lmu',lmuState);
  updateSimTelemetryGameStatus('evo',evoState);
  updateLiveMonitoringStatus();
  for (const [game,state] of [['lmu',lmuState],['evo',evoState]]) {
    liveEngineerStates.set(game,state);
    if (['closed','finished','unreadable','disconnected'].includes(state)) liveEngineerSessionTimes.delete(game);
    prepareLiveEngineerRecords(game);
  }
  const driving = status === 'driving';
  if (simTelemetryDriving === driving) return;
  simTelemetryDriving = driving;
  renderServerStatus();
  if (workTimersStarted) {
    scheduleWorkTimers();
    if (!driving && windowFocus !== 'background') void scan();
    if (automaticBackgroundWorkAllowed()) void checkTprUpdate();
  }
});

function betaTelemetryLap(session) {
  return session && (fastestValidLap(session) ??
    session.laps.find(item => item.kind === 'complete' && Number.isFinite(item.time) && item.time > 0));
}

lmu.onSimTelemetryRecording?.(async ({id,game,path}) => {
  const shouldAnnounce = () => settings.backgroundActivityMode === 'driving-aware' &&
    liveEventEnabled('new-telemetry') &&
    liveEventPriority('new-telemetry') !== 'Silent';
  if (!workTimersStarted || simTelemetryLoading || settings.backgroundActivityMode !== 'driving-aware' ||
      (settings.autoLoadTelemetry === false && !shouldAnnounce()) || !gameEnabled(game) || movingTelemetry) return;
  simTelemetryLoading = true;
  const generation = loadGeneration;
  const eligible = async () => generation === loadGeneration && await lmu.simTelemetryOffer(id) &&
    generation === loadGeneration;
  const announceWithoutLoading = async () => {
    if (shouldAnnounce() && await lmu.simTelemetryOffer(id,'announced') && shouldAnnounce()) {
      playLiveEvent('new-telemetry',undefined,undefined,false,'simTelemetryAnnouncement');
    }
  };
  try {
    let loaded;
    if (game === 'evo') {
      const result = await lmu.evoDiscover();
      const recording = result?.recordings.find(item => item.path === path);
      const segment = recording && betaTelemetryLap(evoViewerSession(recording));
      if (!segment) return;
      if (settings.autoLoadTelemetry === false) return await announceWithoutLoading();
      const data = await lmu.evoOpen(recording.id,segment.id,true);
      if (!await eligible()) return;
      if (settings.autoLoadTelemetry === false) return await announceWithoutLoading();
      evoEntries = result.entries;
      seenEvoTelemetryPaths.add(path);
      seenEvoTelemetryIds.add(recording.id);
      pendingEvoTelemetry.delete(path);
      if (!isEvoWorkspace()) selectGame(true,{restore:false});
      loaded = await openEvoRecording(recording,data,segment.id,{automatic:true});
    } else {
      const result = await lmu.scan();
      const recording = result?.sessions?.find(item => item.path === path);
      const complete = betaTelemetryLap(recording);
      if (!complete || !await eligible()) return;
      if (settings.autoLoadTelemetry === false) return await announceWithoutLoading();
      sessions = result.sessions;
      seenTelemetry.add(path);
      pendingTelemetry.delete(path);
      if (isEvoWorkspace()) selectGame(false,{restore:false});
      selectSummaryCategory('vehicle');
      loaded = await openSession(recording,complete,undefined,undefined,{automatic:true});
    }
    if (loaded && await lmu.simTelemetryOffer(id,true) && shouldAnnounce()) {
      playLiveEvent('new-telemetry',undefined,undefined,false,'simTelemetryAnnouncement');
    }
  } catch (error) {
    console.warn('Live sim monitoring:',error.message);
  } finally {
    simTelemetryLoading = false;
  }
});

function scanLocalGames() {
  if (simTelemetryDriving) return;
  void scan();
  void refreshEvoFolder();
}

function scheduleLmuSafetyScan() {
  clearTimeout(lmuScanTimer);
  if (!workTimersStarted || scanBusy || windowFocus === 'background' || simTelemetryDriving ||
      !gameEnabled('lmu') || (!telemetryFolderKey() && !settings.results)) return;
  const awaitingRecording = settings.autoLoadTelemetry !== false && !simTelemetryManagedGames.includes('lmu') &&
    pendingTelemetry.size > 0 && sessions.some(recording => pendingTelemetry.has(recording.path));
  const retrySoon = !lmuFoldersWatched || scanFailed || lmuScanHasErrors || awaitingRecording;
  lmuScanTimer = setTimeout(scan,retrySoon ? 5000 : 30_000);
}

function scheduleWorkTimers() {
  scheduleLmuSafetyScan();
  clearInterval(evoScanTimer);
  clearInterval(friendSyncTimer);
  clearInterval(sharedRecordsTimer);
  clearInterval(desktopUpdateTimer);
  if (settings.desktopUpdatesSupported && automaticBackgroundWorkAllowed()) {
    desktopUpdateTimer = setInterval(checkTprUpdate,120_000);
  }
  const inBackground = windowFocus === 'background';
  if (automaticBackgroundWorkAllowed()) {
    friendSyncTimer = setInterval(() => {
      const evo = isEvoWorkspace();
      if (evo || settings.shareTrackRecords === true) void refreshEvoRecords();
      if (!evo) void refreshFriendRecords();
    },inBackground ? 120_000 : 30_000);
  }
  if (inBackground || simTelemetryDriving) return;
  evoScanTimer = setInterval(() => {
    if (!simTelemetryDriving) void refreshEvoFolder();
  },5000);
  sharedRecordsTimer = setInterval(() => {
    if (view === 'records') void refreshSharedRecordLaps();
  },60_000);
}
function updateWindowFocus(focus) {
  if (focus === windowFocus) return;
  const wasInBackground = windowFocus === 'background';
  windowFocus = focus;
  document.documentElement.dataset.windowFocus = focus;
  renderServerStatus();
  if (focus === 'main' && view === 'setups') {
    void setupFileAction('library');
    if (communitySetupsDialog.open) refreshCommunitySetups(true);
  }
  headerCarAnimation.reset();
  if (focus !== 'main') notificationArrival?.cancel();
  if (focus === 'background' && playing) stop();
  scheduleRender();
  if (!workTimersStarted || (!wasInBackground && focus !== 'background')) return;
  scheduleWorkTimers();
  if (focus === 'background') return;
  scanLocalGames();
  void refreshFriendRecords();
  if (updateInProgress && canDownloadUpdatesInBackground()) resumeUpdateOnFocus = true;
  else void checkTprUpdate(false,true);
  if (view === 'records') {
    refreshRecordsFromScan();
    void refreshSharedRecordLaps();
    void refreshTrophyStandings().catch(() => {});
  }
  if (view === 'trophies') void refreshTrophyStandings().catch(() => {});
}
lmu.onWindowFocus?.(updateWindowFocus);
window.addEventListener('focus', scheduleRender);
document.addEventListener('visibilitychange', scheduleRender);

(async()=>{
  const finishStartup = beginLoad('startup','Starting Total Telemetry');
  try {
    settings=await lmu.settings();
    updateGameSelector({startup:true});
    if (settings.simTelemetryBetaAvailable && settings.backgroundActivityMode === 'driving-aware' &&
        (liveEngineerEnabled() || announcementVoice() !== 'scottish')) {
      void prepareAnnouncementVoice();
    }
    for (const game of liveEngineerStates.keys()) prepareLiveEngineerRecords(game);
    showRecordShareMode();
  } finally {
    finishStartup();
  }
  cornerTimeLossOpen = viewChannelSetting('cornerTimeLossOpen') !== false;
  applySessionDetailsPin(settings.sessionDetailsPinned === true);
  loadRecordNotifications();
  communityMinimumGameVersion = settings.communityMinimumGameVersion ?? null;
  if (Number.isFinite(settings.summaryHeight)) setSummaryHeight(settings.summaryHeight);
  applySidebarWidth(settings.telemetrySidebarWidth);
  applyAppearance();
  enabled=new Set(viewChannelSetting('enabled') || activeChannelPresets().Driving);
  setupPresets();
  renderRecordNotifications();
  showTelemetrySidebar('track');
  renderLibrary();
  await promptForWelcomeV13();
  lmu.onFolderChange(() => { if (!simTelemetryDriving) void scan(); });
  const lmuNeedsSetup = gameEnabled('lmu') && !telemetryFolderKey() && !settings.results;
  try {
    await promptForTelemetryRecording(lmuNeedsSetup);
  } catch (error) {
    notifySystem(error.message,{error:true});
  }
  if (lmuNeedsSetup) {
    try {
      choosingLmuFolder = true;
      try {
        Object.assign(settings, await lmu.folder('first-run-installation'));
      } finally {
        choosingLmuFolder = false;
      }
    } catch (error) {
      notifySystem(error.message, {error:true});
    }
  }
  if (gameEnabled('lmu')) await promptForAutomaticRecordShare();
  renderLibrary({resetRecentSessions:true});
  headerCarAnimation.start();
  scanLocalGames();
  void checkTprUpdate();
  workTimersStarted = true;
  scheduleWorkTimers();
  window.addEventListener('online',() => {
    if (automaticBackgroundWorkAllowed()) void refreshFriendRecords(true);
    void checkTprUpdate();
  });
  void promptForLiveEngineerIntro();
})().catch(error=>{notifySystem(error.message, {error:true});});
