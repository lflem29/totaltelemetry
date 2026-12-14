'use strict';

const metresPerDegree = Math.PI * 6378137 / 180;
// LMU's recorder encodes its local map around latitude 60 and longitude 0.
const latitudeOrigin = 60;

function trace(lap, layout) {
  const {channels, start, end, duration} = lap;
  const sampled = name => {
    const channel = channels[name];
    if (!channel?.rows?.length || !(channel.rate > 0) || !Number.isFinite(channel.origin)) {
      throw new Error('Missing recorded channel: ' + name);
    }
    return channel;
  };
  const latitude = sampled('GPS Latitude');
  const longitude = sampled('GPS Longitude');
  const speed = sampled('Ground Speed');
  const throttle = sampled('Throttle Pos');
  const brake = sampled('Brake Pos');
  const distance = sampled('Lap Dist');
  const valueAt = (channel, time) => {
    const index = Math.max(0, Math.min(channel.rows.length - 1, (time - channel.origin) * channel.rate));
    const left = Math.floor(index);
    const first = channel.rows[left][0];
    if (!Number.isFinite(first)) return NaN;
    if (left === index) return first;
    const second = channel.rows[left + 1][0];
    return Number.isFinite(second) ? first + (second - first) * (index - left) : NaN;
  };
  const samples = [];
  const dist = [];
  const available = Math.min(50000, latitude.rows.length);
  for (let index = 0; index < available; index++) {
    const time = latitude.origin + index / latitude.rate;
    if (time < start || time > end) continue;
    const lapDistance = valueAt(distance, time);
    if ((time - start < .4 && lapDistance > 1000) || (end - time < .4 && lapDistance < 100)) continue;
    const north = latitude.rows[index][0];
    const east = valueAt(longitude, time);
    const kph = valueAt(speed, time);
    const throttlePercent = valueAt(throttle, time);
    const brakePercent = valueAt(brake, time);
    if (![north, east, kph, throttlePercent, brakePercent].every(Number.isFinite)) continue;
    samples.push([time - start, east * metresPerDegree * .5, null,
      (north - latitudeOrigin) * metresPerDegree, kph, throttlePercent, brakePercent]);
    dist.push(lapDistance);
  }
  if (samples.length < 2) throw new Error('The selected lap has too few valid XR samples.');
  const usableDistance = dist.every((point, index) => Number.isFinite(point) && (!index || point > dist[index - 1]));
  return {game:'LMU',track:layout,layout,car:lap.car,driver:lap.driver,lap:lap.number,
    duration,samples,dist:usableDistance ? dist.map(point => point - dist[0]) : undefined};
}

function viewerHandoff(packet) {
  if (packet?.schema !== 'total-telemetry-xr' || packet.version !== 1 || packet.game !== 'LMU' ||
      typeof packet.layout !== 'string' || !packet.layout || !packet.primary) {
    throw new Error('Unsupported Total Telemetry XR handoff.');
  }
  return {laps:[packet.primary,packet.reference].filter(Boolean).map(lap => trace(lap,packet.layout)),
    elevation:packet.elevation?.track === packet.layout ? packet.elevation : undefined};
}

module.exports = {viewerHandoff};
