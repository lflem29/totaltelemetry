"""Read LMU recordings, correlate session results, and prepare recordings for recycling."""
import base64
import bisect
from contextlib import contextmanager
import csv
from datetime import datetime
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import stat
import struct
import sys
import tempfile
import zipfile
from itertools import chain
from operator import itemgetter
import xml.etree.ElementTree as ET

import duckdb


def db(path):
    return duckdb.connect(str(path), read_only=True, config={'enable_external_access': 'false'})


def checkpoint_recording(payload):
    path = Path(payload['path'])
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or f'{before.st_mtime_ns}:{before.st_size}' != payload['stamp']:
        raise ValueError('This recording changed. Review it again before deleting.')
    try:
        # DuckDB takes a write lock and replays committed journal entries before checkpointing.
        with duckdb.connect(str(path), config={'enable_external_access': 'false'}) as con:
            con.execute('CHECKPOINT')
    except duckdb.Error as exc:
        detail = str(exc).lower()
        if 'lock' in detail or 'another process' in detail or 'sharing violation' in detail:
            raise ValueError('This recording is in use. Close Le Mans Ultimate and retry.') from exc
        raise ValueError('The recording journal could not be safely recovered.') from exc
    after = path.lstat()
    if not stat.S_ISREG(after.st_mode) or (after.st_dev, after.st_ino) != (before.st_dev, before.st_ino):
        raise ValueError('This recording changed. Review it again before deleting.')
    return f'{after.st_mtime_ns}:{after.st_size}'


def quoted(name):
    return '"' + name.replace('"', '""') + '"'


def records(con, name, columns='*', order='rowid'):
    return con.execute(f'SELECT {columns} FROM {quoted(name)} ORDER BY {order}').fetchall()


def events(con, names, name):
    return records(con, name, order='ts, rowid') if name in names else []


def iso_name(metadata, path):
    return metadata.get('RecordingTime') or path.name


def finite(value):
    return value if not isinstance(value, float) or math.isfinite(value) else None


IN_CAR_SETTINGS = (
    'TCLevel', 'TCCut', 'TCSlipAngle', 'ABSLevel', 'Brake Bias Rear',
    'Brake Migration', 'FuelMixtureMap',
)
HYPERCAR_SETUP_KEYS = ('VM_REGEN_LEVEL', 'VM_ELECTRIC_MOTOR_MAP', 'VM_ENGINE_BRAKEMAP')


def hypercar_setup(raw):
    try:
        setup = json.loads(raw or '{}')
    except (TypeError, ValueError):
        return {}
    if not isinstance(setup, dict):
        return {}
    settings = {}
    for key in HYPERCAR_SETUP_KEYS:
        entry = setup.get(key)
        if not isinstance(entry, dict) or not entry.get('available'):
            continue
        value = entry.get('stringValue')
        if isinstance(value, str) and value.strip().casefold() not in ('', 'n/a', 'non-adjustable'):
            settings[key] = value.strip()
    return settings


def recorded_setup_ranges(payload):
    snapshots = []
    for filename in payload['paths']:
        try:
            with db(Path(filename)) as con:
                row = con.execute("SELECT value FROM metadata WHERE key = 'CarSetup'").fetchone()
            if not row or not row[0] or len(row[0]) > 512 * 1024:
                continue
            setup = json.loads(row[0])
        except (OSError, ValueError, duckdb.Error):
            continue
        if not isinstance(setup, dict):
            continue
        ranges = {}
        for key, entry in setup.items():
            if not key.startswith(('VM_', 'WM_')) or not isinstance(entry, dict) or entry.get('available') is not True:
                continue
            minimum, maximum, value = (entry.get(name) for name in ('minValue', 'maxValue', 'value'))
            if not all(type(number) is int for number in (minimum, maximum, value)) or not minimum <= value < maximum:
                continue
            label = entry.get('stringValue')
            if isinstance(label, str) and label.strip():
                ranges[key] = [minimum, maximum, value, label.strip()]
        if ranges:
            snapshots.append(ranges)
    return snapshots


def weather_description(cloud, path_wetness, off_path_wetness):
    conditions = []
    if path_wetness is not None and path_wetness > 0:
        conditions.append('Wet track')
    elif off_path_wetness is not None and off_path_wetness > 0:
        conditions.append('Damp off-line' if path_wetness == 0 else 'Wet off-line')
    elif path_wetness == 0 and off_path_wetness in (None, 0):
        conditions.append('Dry track')
    if cloud is not None and cloud > 0:
        conditions.append('Dark clouds')
    return ' · '.join(conditions) or None


def sampled_lap_ends(con, channel, columns, laps, start, finish, rate):
    if not rate or rate <= 0:
        return {}

    sample_ids = {}
    for lap in laps:
        first = max(0, math.ceil((lap['start'] - start) * rate - 1e-6))
        last = math.ceil((lap['end'] - start) * rate - 1e-6) - 1
        if lap['end'] == finish:
            last = math.floor((finish - start) * rate + 1e-6)
        if last >= first:
            sample_ids[lap['id']] = last
    if not sample_ids:
        return {}

    ids = sorted(set(sample_ids.values()))
    slots = ','.join('?' for _ in ids)
    columns_sql = ', '.join(columns)
    samples = {}
    for rowid, *values in con.execute(
        f'SELECT rowid, {columns_sql} FROM {quoted(channel)} WHERE rowid IN ({slots})', ids
    ).fetchall():
        numeric = [value for value in values if value is not None and math.isfinite(value)]
        if numeric:
            samples[rowid] = max(numeric)
    return {lap_id: samples[rowid] for lap_id, rowid in sample_ids.items() if rowid in samples}


def sampled_lap_peaks(con, channel, columns, laps, start, finish, rate):
    if not rate or rate <= 0 or not laps:
        return {}
    bounds = []
    for lap in laps:
        first = max(0, math.ceil((lap['start'] - start) * rate - 1e-6))
        end = math.ceil((lap['end'] - start) * rate - 1e-6)
        if lap['end'] == finish:
            end = math.floor((finish - start) * rate + 1e-6) + 1
        bounds.append((lap['id'], first, end))
    slots = ','.join('(?, ?, ?)' for _ in bounds)
    finite_columns = [f'CASE WHEN isfinite({column}) THEN {column} END' for column in columns]
    hottest = 'greatest(' + ', '.join(finite_columns) + ')' if len(columns) > 1 else finite_columns[0]
    return dict(con.execute(
        f'WITH lap_bounds(id, first_sample, end_sample) AS (VALUES {slots}) '
        f'SELECT id, max({hottest}) FROM lap_bounds '
        f'JOIN {quoted(channel)} ON rowid >= first_sample AND rowid < end_sample '
        f'GROUP BY id HAVING max({hottest}) IS NOT NULL',
        [value for bound in bounds for value in bound]
    ).fetchall())


def consumption_by_lap(con, channel, laps, start, rate):
    if not rate or rate <= 0:
        return {}
    boundaries = {
        lap['id']: (round((lap['start'] - start) * rate), round((lap['end'] - start) * rate))
        for lap in laps if lap['kind'] == 'complete'
    }
    sample_ids = sorted({index for pair in boundaries.values() for index in pair})
    if not sample_ids:
        return {}
    slots = ','.join('?' for _ in sample_ids)
    samples = dict(con.execute(f'SELECT rowid, value FROM {quoted(channel)} WHERE rowid IN ({slots})',
                               sample_ids).fetchall())
    used = {}
    for lap_id, (first, last) in boundaries.items():
        before, after = finite(samples.get(first)), finite(samples.get(last))
        if before is not None and after is not None and before >= after:
            used[str(lap_id)] = before - after
    return used


def inspect(path):
    with db(path) as con:
        names = {row[0] for row in con.execute('SHOW TABLES').fetchall()}
        metadata = dict(records(con, 'metadata'))
        clocks = con.execute('SELECT first(value ORDER BY rowid), last(value ORDER BY rowid) FROM "GPS Time"').fetchone()
        start, end = map(finite, clocks)
        if start is None or end is None:
            raise ValueError('Recording has no usable GPS clock')
        crossings = events(con, names, 'Lap')
        times = [(ts, value) for ts, value in events(con, names, 'Lap Time')
                 if finite(ts) is not None and finite(value) is not None]
        pits = events(con, names, 'In Pits')
        sector_events = [
            dict(events(con, names, channel)) for channel in ('Last Sector1', 'Last Sector2')
        ]
        pit_times = [row[0] for row in pits]
        laps = []
        if not crossings or crossings[0][0] > start + .1:
            crossings.insert(0, (start, None))
        for index, (at, number) in enumerate(crossings):
            following = crossings[index + 1] if index + 1 < len(crossings) else None
            finish = min(following[0], end) if following else end
            if finish <= at:
                continue
            pit_index = bisect.bisect_right(pit_times, at)
            before_finish = bisect.bisect_left(pit_times, finish, lo=pit_index)
            at_finish = bisect.bisect_right(pit_times, finish, lo=before_finish)
            pit_lane_at_boundary = bool((pit_index and pits[pit_index - 1][1]) or
                                        (at_finish and pits[at_finish - 1][1]))
            in_pits = pit_lane_at_boundary or any(state for _, state in pits[pit_index:before_finish])
            timing = next((value for ts, value in times if abs(ts - finish) <= .05), None)
            if timing is None and following:
                # Events can omit an unchanged value. Require agreement with the crossing clock.
                previous = next((value for ts, value in reversed(times) if ts <= finish), None)
                if previous and abs(previous - (finish - at)) <= .04:
                    timing = previous
            kind = 'partial'
            if index == 0:
                kind = 'out-lap' if following and in_pits else 'partial'
            elif following:
                kind = 'in-lap' if in_pits else 'complete'
            lap_time = timing if kind == 'complete' and timing and timing > 0 else None
            s1, s12 = (data.get(finish) for data in sector_events)
            splits = [None, None, None]
            if lap_time and s1 and s12 and 0 < s1 < s12 < lap_time:
                splits = [s1, s12 - s1, lap_time - s12]
            laps.append(dict(sectors=splits, id=index, number=number, start=at, end=finish, kind=kind,
                             pitLaneAtBoundary=pit_lane_at_boundary, time=lap_time, validity='unconfirmed' if lap_time else 'untimed'))
        if not laps and end == start:
            pit_index = bisect.bisect_right(pit_times, start)
            laps.append(dict(sectors=[None, None, None], id=0, number=None, start=start, end=end, kind='partial',
                             pitLaneAtBoundary=bool(pit_index and pits[pit_index - 1][1]),
                             time=None, validity='untimed'))

        def summary(name, expression, default):
            return con.execute(f'SELECT {expression} FROM {quoted(name)}').fetchone() if name in names else default

        fuel = summary('Fuel Level', 'first(value ORDER BY rowid), last(value ORDER BY rowid)', (None, None))
        speed, speed_sum = summary('Ground Speed',
                                   'max(value) FILTER (WHERE isfinite(value)), '
                                   'sum(value) FILTER (WHERE isfinite(value) AND value >= 0)', (None, None))
        sampled = records(con, 'channelsList') if 'channelsList' in names else []
        logged_events = records(con, 'eventsList') if 'eventsList' in names else []
        rates = {name: frequency for name, frequency, _ in sampled}
        summary_channels = [name for name, frequency, _ in sampled if name in names and frequency > 0]
        summary_channels.extend(name for name, _ in logged_events if name in names)
        speed_rate = rates.get('Ground Speed')
        if 'Ground Speed' in names and speed_rate and speed_rate > 0 and laps:
            # Use the same sample clock and end-exclusive lap interval as the lap reader.
            bounds = [(lap['id'], max(0, math.ceil((lap['start'] - start) * speed_rate - 1e-6)),
                       math.ceil((lap['end'] - start) * speed_rate - 1e-6))
                      for lap in laps]
            slots = ','.join('(?, ?, ?)' for _ in bounds)
            lap_speeds = dict(con.execute(
                f'WITH lap_bounds(id, first_sample, end_sample) AS (VALUES {slots}) '
                f'SELECT id, max(value) FILTER (WHERE isfinite(value) AND value >= 0) '
                f'FROM lap_bounds LEFT JOIN "Ground Speed" ON rowid >= first_sample AND rowid < end_sample GROUP BY id',
                [value for bound in bounds for value in bound]
            ).fetchall())
        else:
            lap_speeds = {}
        for lap in laps:
            lap['topSpeed'] = finite(lap_speeds.get(lap['id']))
        distance_km = None
        if speed_sum is not None and speed_rate and speed_rate > 0:
            # Integrate sampled km/h. The lap-based Total Dist channel jumps on garage resets.
            distance_km = speed_sum / (3600 * speed_rate)
        wheel_columns = tuple(f'value{i}' for i in range(1, 5))
        chart_channels = {
            'tyres': ('TyresTempCentre', wheel_columns),
            'frontBrakes': ('Brakes Temp', wheel_columns[:2]),
            'rearBrakes': ('Brakes Temp', wheel_columns[2:]),
            'oil': ('Engine Oil Temp', ('value',)),
            'water': ('Engine Water Temp', ('value',)),
            'air': ('Ambient Temperature', ('value',)),
            'track': ('Track Temperature', ('value',)),
        }
        peak_temperatures_by_lap = {
            key: sampled_lap_peaks(con, channel, columns, laps, start, end, rates.get(channel))
            for key, (channel, columns) in chart_channels.items() if channel in names
        }
        chart_endpoints = {}
        for key in ('tyres', 'frontBrakes', 'rearBrakes', 'oil', 'water'):
            channel, columns = chart_channels[key]
            finite_columns = [
                f'CASE WHEN isfinite({column}) THEN {column} END' for column in columns
            ]
            hottest = 'greatest(' + ', '.join(finite_columns) + ')' if len(columns) > 1 else finite_columns[0]
            chart_endpoints[key] = summary(channel,
                f'first({hottest} ORDER BY rowid), last({hottest} ORDER BY rowid)', (None, None))

        energy_by_lap = consumption_by_lap(con, 'Virtual Energy', laps, start, rates.get('Virtual Energy')) if 'Virtual Energy' in names else {}
        temperature_endpoints = {
            key: [finite(value) for value in summary(channel,
                   'first(value ORDER BY rowid), last(value ORDER BY rowid)', (None, None))]
            for key, channel in [('air', 'Ambient Temperature'), ('track', 'Track Temperature')]
        }
        def condition_endpoints(channel):
            return summary(channel,
                           'first(value ORDER BY rowid) FILTER (WHERE isfinite(try_cast(value AS DOUBLE))), '
                           'last(value ORDER BY rowid) FILTER (WHERE isfinite(try_cast(value AS DOUBLE)))',
                           (None, None))

        weather_channels = [condition_endpoints(channel) for channel in
                            ('CloudDarkness', 'Minimum Path Wetness', 'OffpathWetness')]
        weather_endpoints = [weather_description(*values) for values in zip(*weather_channels)]
        conditions = {'wetness': weather_channels[1],
                      'windSpeed': condition_endpoints('Wind Speed'),
                      'windHeading': condition_endpoints('Wind Heading')}
        settings = {}
        for name in IN_CAR_SETTINGS:
            values = [value for _, value in events(con, names, name) if value is not None and finite(value) is not None]
            if values:
                settings[name] = {'initial': values[0], 'final': values[-1],
                                  'changes': sum(a != b for a, b in zip(values, values[1:]))}
    return dict(path=str(path), filename=path.name, recorded=iso_name(metadata, path),
                driver=metadata.get('DriverName', ''), track=metadata.get('TrackLayout') or metadata.get('TrackName', ''),
                trackName=metadata.get('TrackName', ''), trackLayout=metadata.get('TrackLayout', ''),
                trackLayoutVersion=metadata.get('TrackLayoutVersion') or metadata.get('TrackVersion') or '',
                gameVersion=metadata.get('GameVersion', ''),
                car=metadata.get('CarName', ''), carClass=metadata.get('CarClass', ''), session=metadata.get('SessionType', ''),
                fuel=[finite(v) for v in fuel], speed=finite(speed), distanceKm=finite(distance_km), durationSeconds=finite(end - start), laps=laps, summaryChannels=summary_channels,
                sessionSummary={'settings': settings, 'energyUsedByLap': energy_by_lap, 'temperatureEndpoints': temperature_endpoints, 'weatherEndpoints': weather_endpoints, 'conditionEndpoints': conditions, 'peakTemperaturesByLap': peak_temperatures_by_lap, 'chartEndpoints': chart_endpoints, 'hypercarSetup': hypercar_setup(metadata.get('CarSetup'))})


def results_root(path):
    if path.stat().st_size > 30_000_000:
        raise ValueError('Results file exceeds 30 MB')
    tree = ET.parse(path)
    root = tree.find('.//RaceResults')
    return tree.getroot() if root is None else root


def read_results(path, root=None):
    if root is None:
        root = results_root(path)
    track = root.findtext('TrackCourse') or root.findtext('TrackVenue') or ''
    drivers = []
    stages = [stage for stage in root if stage.find('Driver') is not None]
    stage_starts = {}
    stage_ends = {}
    file_stamp = re.fullmatch(r'(\d{4}_\d{2}_\d{2}_\d{2}_\d{2}_\d{2})-[^/]+\.xml', path.name, re.IGNORECASE)
    for stage in stages:
        start = stage.findtext('DateTime') or (root.findtext('DateTime') if len(stages) == 1 else None)
        if start and (start := start.strip()).isascii() and start.isdecimal() and len(start) == 10:
            stage_starts[stage.tag] = int(start)
            if file_stamp:
                try:
                    local_start = datetime.strptime((stage.findtext('TimeString') or '').strip(), '%Y/%m/%d %H:%M:%S')
                    local_end = datetime.strptime(file_stamp[1], '%Y_%m_%d_%H_%M_%S')
                    elapsed = (local_end - local_start).total_seconds()
                    if 0 <= elapsed <= 24 * 3600:
                        stage_ends[stage.tag] = int(start) + elapsed
                except ValueError:
                    pass
        for driver in stage.findall('Driver'):
            def numeric(value):
                try:
                    number = float(value)
                    return number if math.isfinite(number) else None
                except (TypeError, ValueError):
                    return None

            laps = [dict(number=int(lap.get('num', '0')), et=numeric(lap.get('et')),
                         sectors=[numeric(lap.get(f's{i}')) for i in range(1, 4)],
                         time=numeric(lap.text), position=numeric(lap.get('p')), pit=lap.get('pit') == '1') for lap in driver.findall('Lap')]
            swaps = []
            for swap in driver.findall('Swap'):
                first = swap.get('startLap', '')
                last = swap.get('endLap', '')
                name = (swap.text or '').strip()
                if name and name != '???' and first.isascii() and first.isdecimal() and last.isascii() and last.isdecimal():
                    swaps.append((name, int(first), int(last)))
            drivers.append(dict(driver=driver.findtext('Name', ''), car=driver.findtext('VehName', ''), swaps=swaps,
                                model=driver.findtext('CarType', ''), carClass=driver.findtext('CarClass', ''),
                                carCategory=driver.findtext('Category', ''),
                                stage=stage.tag, laps=laps, human=driver.findtext('isPlayer') != '0',
                                qualifyingPosition=driver.findtext('ClassPosition') if stage.tag.lower().startswith('qual') else None,
                                raceResult={key: numeric(driver.findtext(tag)) for key, tag in {
                                    'position': 'Position', 'classPosition': 'ClassPosition',
                                    'grid': 'GridPos', 'classGrid': 'ClassGridPos', 'best': 'BestLapTime', 'laps': 'Laps',
                                    'finishTime': 'FinishTime',
                                }.items()} if stage.tag.lower().startswith('race') else None))
    ordered_starts = sorted(stage_starts.items(), key=lambda item: item[1])
    for (stage, start), (_, next_start) in zip(ordered_starts, ordered_starts[1:]):
        if next_start > start:
            stage_ends[stage] = min(stage_ends.get(stage, next_start), next_start)
    event_start = root.findtext('DateTime', '').strip()
    event = (event_start, root.findtext('Setting', ''), root.findtext('ServerName', ''))
    try:
        recorded = datetime.strptime(root.findtext('TimeString', '').strip(), '%Y/%m/%d %H:%M:%S').isoformat()
    except ValueError:
        recorded = ''
    return dict(path=str(path), track=track, venue=root.findtext('TrackVenue', '').strip(),
                recorded=recorded, stageStarts=stage_starts, stageEnds=stage_ends, event=event, gameVersion=root.findtext('GameVersion', '').strip(), drivers=drivers)


def normalize(value):
    return ' '.join(value.casefold().split())


CAR_CLASSES = {
    'gte': 'GTE', 'lmgte': 'GTE',
    'gt3': 'GT3', 'lmgt3': 'GT3',
    'ic': 'IC', 'innovative': 'IC',
    'lmp3': 'LMP3', 'lmp3elms': 'LMP3', 'elmslmp3': 'LMP3',
    'lmp2': 'LMP2', 'lmp2wec': 'LMP2', 'weclmp2': 'LMP2',
    'lmp2elms': 'LMP2', 'elmslmp2': 'LMP2', 'lmp2elmsspec': 'LMP2',
    'hyper': 'Hypercar', 'hypercar': 'Hypercar', 'lmh': 'Hypercar', 'lmdh': 'Hypercar',
}


def car_class(value):
    return CAR_CLASSES.get(re.sub(r'[^a-z0-9]', '', value.casefold()), '')


def lmp2_variant(value):
    normalized = re.sub(r'[^a-z0-9]', '', value.casefold())
    if normalized in ('lmp2wec', 'weclmp2'):
        return 'WEC'
    if normalized in ('lmp2elms', 'elmslmp2', 'lmp2elmsspec'):
        return 'ELMS'
    return ''


def results_lmp2_variant(raw_class, category):
    if car_class(raw_class) != 'LMP2':
        return ''
    explicit = lmp2_variant(raw_class)
    if explicit:
        return explicit
    variants = set()
    for label in category.split(','):
        label = label.strip()
        series = re.fullmatch(r'(?:FIA\s+)?(WEC|ELMS)(?:\s+\d{4})?', label, re.IGNORECASE)
        variant = series[1].upper() if series else lmp2_variant(label)
        if variant:
            variants.add(variant)
    return next(iter(variants)) if len(variants) == 1 else ''


def session_model(car):
    # These LMU liveries use team names in DuckDB's CarName field.
    known_liveries = {
        'akkodis asp team 2026 #78:lm': 'Lexus RCF LMGT3',
        'akkodis asp team 2026 #87:lm': 'Lexus RCF LMGT3',
        'lexus custom team 2025 #397': 'Lexus RCF LMGT3',
        'lexus custom team 2026 #397': 'Lexus RCF LMGT3',
        'vista af corse 2026 #21:lm': 'Ferrari 296 LMGT3 Evo',
        'hendrick motorsport 2023 #24:lm': 'Chevrolet Camaro ZL1',
    }
    if model := known_liveries.get(normalize(car)):
        return model
    return re.sub(r'\s+custom team\b.*$', '', car, flags=re.IGNORECASE).strip()


def race_gaps(drivers, *, include_class_positions=False):
    drivers = list(drivers)
    leader_times, class_times = {}, {}
    field = []
    for driver in drivers:
        crossings = []
        category = car_class(driver['carClass']) or driver['carClass'].strip()
        variant = results_lmp2_variant(driver['carClass'], driver.get('carCategory', ''))
        for lap, next_lap in zip(driver['laps'], driver['laps'][1:] + [None]):
            number, start, duration = lap['number'], lap['et'], lap['time']
            if number < 0 or (number == 0 and not include_class_positions) or start is None:
                continue
            if duration and duration > 0:
                finish = start + duration
            elif number > 0 and next_lap and next_lap['number'] == number + 1 and next_lap['et'] is not None and next_lap['et'] > start:
                finish = next_lap['et']
            else:
                continue
            crossings.append((number, finish))
            leader_times[number] = min(finish, leader_times.get(number, finish))
            key = (category, variant, number)
            class_times[key] = min(finish, class_times.get(key, finish))
        positions = [[lap['number'], int(position)] for lap in driver['laps']
                     if lap['number'] > 0 and (position := lap['position']) is not None
                     and position.is_integer() and 1 <= position <= len(drivers) and lap['et'] is not None]
        field.append((driver, category, variant, crossings, positions))

    series = [dict(driver=driver['driver'], car=driver['car'], category=category, lmp2Variant=variant,
                 result=driver['raceResult'], positions=positions, swaps=driver.get('swaps', []),
                 pitLaps=[lap['number'] for lap in driver['laps'] if lap['pit']],
                 lapTimes=[[lap['number'], lap['time']] for lap in driver['laps']
                           if lap['time'] and lap['time'] > 0 and not lap['pit']],
                 gaps=[[number, round(finish - leader_times[number], 3),
                        round(finish - class_times[category, variant, number], 3)] for number, finish in crossings],
                 lastCrossing=crossings[-1] if crossings else None)
              for driver, category, variant, crossings, positions in field]
    if include_class_positions:
        class_crossings = {}
        for index, (_, category, variant, crossings, _) in enumerate(field):
            series[index]['classPositions'] = []
            for number, finish in crossings:
                cars = class_crossings.setdefault((category, variant, number), {})
                cars[index] = min(finish, cars.get(index, finish))
        # Rank by the time each car reaches the end of the same numbered lap.
        for (_, _, number), cars in sorted(class_crossings.items()):
            if number == 0:
                continue
            for position, (index, _) in enumerate(sorted(cars.items(), key=itemgetter(1)), 1):
                series[index]['classPositions'].append([number, position])
        for entry in series:
            result = entry['result'] or {}
            for series_key, grid_key in (('positions', 'grid'), ('classPositions', 'classGrid')):
                grid = result.get(grid_key)
                if grid is not None and grid > 0 and grid == int(grid):
                    entry[series_key].insert(0, [0, int(grid)])
    return series


def recording_start(recording):
    stamp = re.search(r'\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}Z(?=\.duckdb$|$)',
                      recording['recorded'], re.IGNORECASE)
    try:
        date = datetime.fromisoformat(stamp[0].replace('_', ':').upper() if stamp else recording['recorded'])
        return date.timestamp() if date.tzinfo is not None else None
    except ValueError:
        return None


def matching_laps(complete, driver, name):
    swaps = [(first, last) for participant, first, last in driver.get('swaps', ()) if normalize(participant) == name]
    laps = [lap for lap in driver['laps'] if any(first <= lap['number'] <= last for first, last in swaps)] if swaps else driver['laps']
    mapping = {}
    for lap in complete:
        matches = [row for row in laps if row['et'] is not None
                   and abs(row['et'] - lap['start']) <= .08]
        if len(matches) == 1:
            mapping[lap['id']] = matches[0]
    comparable = [(lap['time'], row['time']) for lap in complete
                  if lap['time'] and (row := mapping.get(lap['id'])) and (row['time'] or 0) > 0]
    # A measured disagreement rules out the candidate. Missing times leave UTC evidence usable.
    if any(abs(recorded - official) > .04 for recorded, official in comparable):
        return None, {}
    if not comparable:
        return (0, 0), {}
    return (len(comparable), len(mapping)), mapping


def results_session_mode(result):
    setting = normalize(result['event'][1])
    return {'multiplayer': 'online', 'race weekend': 'offline'}.get(setting)


def correlate(recording, results):
    candidates = []
    nearby = []
    start = recording_start(recording)
    identity = tuple(normalize(recording[k]) for k in ('driver', 'car'))
    session = recording['session'].lower()
    session_type = next((kind for kind in ('practice', 'qual', 'race', 'warm') if session.startswith(kind)), None)
    session_number = re.search(r'\d+$', session)
    complete = [lap for lap in recording['laps'] if lap['kind'] in ('complete', 'in-lap')]
    for result in results:
        if normalize(recording['track']) != normalize(result['track']):
            continue
        for driver in result['drivers']:
            if normalize(driver['car']) != identity[1] or (
                normalize(driver['driver']) != identity[0] and
                not any(normalize(name) == identity[0] for name, _, _ in driver.get('swaps', ()))
            ):
                continue
            stage = driver['stage'].lower()
            if session_type and not stage.startswith(session_type):
                continue
            stage_number = re.search(r'\d+$', stage)
            if session_number and stage_number and session_number[0] != stage_number[0]:
                continue
            candidates.append((result, driver))
            stage_start = result.get('stageStarts', {}).get(driver['stage'])
            if session_type and all(identity) and start is not None and stage_start is not None:
                stage_end = result.get('stageEnds', {}).get(driver['stage'], stage_start + 180)
                # Allow for telemetry starting just before the stage marker.
                if stage_start - 30 <= start <= stage_end:
                    nearby.append((result, driver))

    def ranked_matches(pool):
        ranked = []
        for result, driver in pool:
            score, mapping = matching_laps(complete, driver, identity[0])
            if score and score[0]:
                ranked.append((score, result, driver, mapping))
        ranked.sort(key=lambda item: item[0], reverse=True)
        return ranked

    match = None
    if len(nearby) == 1:
        result, driver = nearby[0]
        score, mapping = matching_laps(complete, driver, identity[0])
        if score is not None:
            match = result, driver, mapping
        else:
            nearby.clear()
    if match is None:
        ranked = ranked_matches(nearby) or ranked_matches(candidates)
        if not ranked or (len(ranked) > 1 and ranked[0][0] == ranked[1][0]):
            return None
        match = ranked[0][1:]

    result, driver, mapping = match
    for lap in complete:
        row = mapping.get(lap['id'])
        if row is None:
            continue
        lap['xmlLap'] = row['number']
        if row['pit'] or lap['kind'] == 'in-lap':
            lap.update(kind='in-lap', time=None, validity='untimed')
        elif row['time'] and row['time'] > 0:
            lap.update(time=row['time'], validity='official',
                       sectors=[split if split is not None and 0 < split < row['time'] else fallback
                                for split, fallback in zip(row['sectors'], lap['sectors'])])
        else:
            lap.update(time=None, validity='no official time')
    match = dict(path=result['path'], stage=driver['stage'], resultDriver=driver['driver'], model=driver['model'], carClass=driver['carClass'], gameVersion=result['gameVersion'], event=tuple(result['event']),
                 qualifyingPosition=driver['qualifyingPosition'], sessionMode=results_session_mode(result),
                 lmp2Variant=results_lmp2_variant(driver['carClass'], driver.get('carCategory', '')))
    if recording['session'].lower().startswith('race'):
        match['raceGaps'] = race_gaps(row for row in result['drivers'] if row['stage'] == driver['stage'])
    return match


def qualifying_position(race, race_match, prior, prior_match):
    if not prior_match or not prior['session'].lower().startswith('qual'):
        return None
    identity = ('driver', 'car', 'track', 'trackLayoutVersion', 'carClass')
    if not race['carClass'] or any(normalize(race[key]) != normalize(prior[key]) for key in identity):
        return None
    if race_match['path'] != prior_match['path']:
        if not race_match['event'][0] or race_match['event'] != prior_match['event']:
            return None
    position = prior_match['qualifyingPosition']
    return int(position) if position and position.strip().isdigit() and int(position) > 0 else None


def directory(folder, suffix):
    return sorted(p for p in Path(folder).glob('*') if p.is_file() and p.suffix.lower() == suffix) if folder else []


def index_file_stamp(stats):
    return [stats.st_mtime_ns, stats.st_size, stats.st_ctime_ns, stats.st_dev, stats.st_ino]


def cached_index_data(data, parser, filename):
    if not isinstance(data, dict) or data.get('path') != filename:
        return False
    if parser is inspect:
        summary = data.get('sessionSummary')
        return (
            {'summaryChannels', 'carClass', 'durationSeconds', 'trackName', 'trackLayout', 'trackLayoutVersion',
             'gameVersion', 'filename', 'distanceKm'} <= data.keys()
            and all(isinstance(data.get(key), str) for key in ('driver', 'car', 'track', 'recorded', 'session', 'carClass'))
            and isinstance(summary, dict)
            and {'peakTemperaturesByLap', 'chartEndpoints', 'energyUsedByLap', 'temperatureEndpoints',
                 'weatherEndpoints', 'conditionEndpoints', 'hypercarSetup'} <= summary.keys()
            and isinstance(summary['chartEndpoints'], dict)
            and {'frontBrakes', 'rearBrakes'} <= summary['chartEndpoints'].keys()
            and isinstance(data.get('laps'), list)
            and all(isinstance(lap, dict) and {'sectors', 'topSpeed', 'pitLaneAtBoundary', 'kind', 'time', 'id', 'start', 'end'}
                    <= lap.keys() for lap in data['laps'])
        )
    return (
        all(isinstance(data.get(key), str) for key in ('venue', 'track', 'recorded', 'gameVersion'))
        and isinstance(data.get('event'), list) and len(data['event']) == 3
        and all(isinstance(value, str) for value in data['event'])
        and all(isinstance(data.get(key), dict) and all(isinstance(value, (int, float)) for value in data[key].values())
                for key in ('stageStarts', 'stageEnds'))
        and isinstance(data.get('drivers'), list)
        and all(isinstance(driver, dict)
                and {'raceResult', 'human', 'swaps', 'qualifyingPosition'} <= driver.keys()
                and all(isinstance(driver.get(key), str) for key in ('driver', 'car', 'model', 'stage', 'carClass', 'carCategory'))
                and (driver['raceResult'] is None or isinstance(driver['raceResult'], dict))
                and isinstance(driver['swaps'], list)
                and all(isinstance(swap, list) and len(swap) == 3 and isinstance(swap[0], str)
                        and isinstance(swap[1], int) and isinstance(swap[2], int) for swap in driver['swaps'])
                and isinstance(driver.get('laps'), list)
                and all(isinstance(lap, dict) and {'sectors', 'position', 'number', 'time', 'et', 'pit'} <= lap.keys()
                        for lap in driver['laps']) for driver in data['drivers'])
    )


def event_history(results, recordings, matches, primary_driver, previous_driver, known_models):
    linked = {}
    for recording in sorted(recordings, key=lambda item: item['timed']):
        match = matches[recording['path']]
        if match:
            linked[match['path'], match['stage']] = recording
    drivers = [normalize(name) for name in (primary_driver, previous_driver) if name]
    events = {}
    for result in results:
        stages = {}
        for driver in result['drivers']:
            stages.setdefault(driver['stage'], []).append(driver)
        for stage, field in stages.items():
            recording = linked.get((result['path'], stage))
            if recording:
                result_driver = matches[recording['path']]['resultDriver']
                driver = next((entry for entry in field if normalize(entry['driver']) == normalize(result_driver)
                               and normalize(entry['car']) == normalize(recording['car'])), None)
            else:
                recording = None
                people = [entry for entry in field if entry['human'] and entry['driver'].strip()]
                driver = next((entry for name in drivers for entry in people
                               if normalize(entry['driver']) == name), None)
                if not drivers and len(people) == 1:
                    driver = people[0]
            if not driver:
                continue
            times = [lap['time'] for lap in driver['laps'] if lap['time'] and lap['time'] > 0 and not lap['pit']]
            race = driver['raceResult'] or {}
            category = car_class(driver['carClass'])
            variant = results_lmp2_variant(driver['carClass'], driver['carCategory'])
            event = dict(
                path=result['path'], filename=Path(result['path']).name, session=stage,
                recorded=result['recorded'], gameVersion=result['gameVersion'], sessionMode=results_session_mode(result),
                track=result['track'], trackName=result['venue'] or result['track'],
                trackLayout=result['track'], driver=recording['driver'] if recording else driver['driver'],
                resultsDriver=driver['driver'], car=driver['car'],
                model=driver['model'].strip() or known_models.get(normalize(driver['car'])) or session_model(driver['car']),
                carClass=category, lmp2Variant=variant,
                best=race.get('best') or min(times, default=None), timed=len(times),
                hasOfficialTimedLap=any(lap['number'] > 0 and not lap['pit'] and lap['time'] and 0 < lap['time'] <= 86400
                                        for lap in driver['laps']),
                completedLaps=race.get('laps') if race.get('laps') is not None else len({lap['number'] for lap in driver['laps'] if lap['number'] > 0}),
                qualifyingPosition=driver['qualifyingPosition'],
                race=bool(race), classFinish=race.get('classPosition'),
                telemetryPath=recording['path'] if recording else None, resultsOnly=not recording,
                resultsRevision=result.get('resultsRevision'))
            if event['best'] is not None and event['best'] <= 0:
                event['best'] = min(times, default=None)
            key = (tuple(result['event']), result['recorded'], result['track'], stage, driver['driver'], driver['car'])
            if not result['recorded']:
                key += (result['path'],)
            if key not in events or recording:
                events[key] = event
    return list(events.values())


def event_results_details(payload):
    path = Path(payload['path'])
    root = results_root(path)
    stage = next((element for element in root if element.tag == payload['stage']), None)
    if stage is None:
        raise ValueError('Results session is no longer available')
    if payload.get('source'):
        data = path.read_bytes()
        if data.startswith((b'\xff\xfe', b'\xfe\xff')) or data.startswith((b'<\x00', b'\x00<')):
            encoding = 'utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else (
                'utf-16-le' if data.startswith(b'<') else 'utf-16-be')
        else:
            declaration = re.match(rb"<[?]xml[^>]*encoding=['\"]([A-Za-z0-9._-]+)['\"]", data.removeprefix(b'\xef\xbb\xbf'))
            encoding = declaration[1].decode('ascii') if declaration else 'utf-8'
            if encoding.lower() == 'utf-8':
                encoding = 'utf-8-sig'
        return data.decode(encoding)
    if payload.get('activity'):
        stream = stage.find('Stream')
        return [[element.tag, element.attrib, (element.text or '').strip()]
                for element in stream] if stream is not None else []
    field = [driver for driver in read_results(path, root)['drivers'] if driver['stage'] == stage.tag]
    entries = []
    for element, driver in zip(stage.findall('Driver'), field):
        entry = {key: driver[key] for key in ('driver', 'car', 'model', 'carClass', 'laps', 'swaps')}
        category = car_class(driver['carClass'])
        entry['category'] = category
        entry['lmp2Variant'] = results_lmp2_variant(driver['carClass'], driver['carCategory'])
        entry['fields'] = {child.tag: child.text.strip() for child in element if child.tag != 'Lap'
                           and len(child) == 0 and child.text and child.text.strip()}
        for lap, source in zip(entry['laps'], element.findall('Lap')):
            lap['topSpeed'] = source.get('topspeed')
        entries.append(entry)

    def fields(element):
        return [[child.tag, child.text.strip()] for child in element
                if len(child) == 0 and child.text and child.text.strip()]

    race = stage.tag.lower().startswith('race')
    chat, contacts = [], []

    def elapsed_time(element):
        try:
            elapsed = float(element.get('et', ''))
        except ValueError:
            return None
        return elapsed if math.isfinite(elapsed) and elapsed >= 0 else None

    if race:
        for element in stage.findall('Stream/ChatMessage'):
            text = (element.text or '').strip()
            if not text:
                continue
            sender, separator, message = text.partition(': ')
            chat.append(dict(sender=sender if separator else '', message=message if separator else text,
                             elapsed=elapsed_time(element)))
        for element in stage.findall('Stream/Incident'):
            match = re.fullmatch(r'(.+?) reported contact \([^)]+\) with another vehicle (.+)', (element.text or '').strip())
            if match:
                drivers = [re.sub(r'\s*\(\d+\)$', '', name) for name in match.groups()]
                contacts.append(dict(message=' ↔ '.join(drivers), elapsed=elapsed_time(element)))
    return dict(metadata=fields(root) + fields(stage), entries=entries, activity=bool(stage.find('Stream')),
                chat=chat, contacts=contacts,
                raceGaps=race_gaps(field, include_class_positions=True) if race else [])


def results_track_records(results, recordings, primary_driver):
    driver_filter = normalize(primary_driver or '')
    matched_tracks = {}
    for item in recordings:
        if item['results']:
            dimensions = (item['trackName'] or item['track'], item['trackLayout'] or item['track'])
            matched_tracks.setdefault(item['results'], set()).add(dimensions)

    records = {}
    for result in results:
        if not result['track'].strip():
            continue
        dimensions = matched_tracks.get(result['path'], set())
        track, layout = (next(iter(dimensions)) if len(dimensions) == 1
                         else (result['venue'] or result['track'], result['track']))
        for driver in result['drivers']:
            name = driver['driver'].strip()
            model = driver['model'].strip() or session_model(driver['car']).strip()
            if not name or not model or (driver_filter and normalize(name) != driver_filter):
                continue
            timed = [lap for lap in driver['laps']
                     if lap['number'] > 0 and not lap['pit'] and lap['time'] and 0 < lap['time'] <= 86400]
            if not timed:
                continue
            best = min(timed, key=lambda lap: lap['time'])
            category = car_class(driver['carClass'])
            variant = results_lmp2_variant(driver['carClass'], driver['carCategory'])
            if category == 'LMP2' and not variant:
                continue
            key = (track, layout, normalize(name), model, category, variant, result['gameVersion'])
            if key in records and records[key]['laps'][0]['time'] <= best['time']:
                continue

            def split(lap, index):
                value = lap['sectors'][index]
                return value if value is not None and 0 < value < lap['time'] else None
            sectors = [split(best, index) for index in range(3)]
            best_sectors = [min((value for lap in timed if (value := split(lap, index)) is not None), default=None)
                            for index in range(3)]
            records[key] = dict(trackName=track, trackLayout=layout, driver=name, model=model,
                                carClass=category, lmp2Variant=variant,
                                gameVersion=result['gameVersion'], recorded=result['recorded'],
                                resultOnly=True, bestSectors=best_sectors, session=driver['stage'],
                                sessionMode=results_session_mode(result),
                                laps=[dict(number=best['number'], kind='complete', validity='official',
                                           time=best['time'], sectors=sectors)])
    return list(records.values())


def index(payload):
    cache_path = Path(payload['cache'])
    try:
        previous = json.loads(cache_path.read_text(encoding='utf8'))
    except (OSError, ValueError):
        previous = {}
    if not isinstance(previous, dict):
        previous = {}
    cached = {}
    errors = []
    failed_imports = []
    unreadable = dict(telemetry=0, results=0)

    def load(path, parser):
        key = str(path)
        stats = None
        try:
            stats = path.stat()
            stamp = index_file_stamp(stats)
            if parser is inspect:
                try:
                    journal = Path(key + '.wal').stat()
                except FileNotFoundError:
                    journal = None
                stamp.append(index_file_stamp(journal) if journal is not None else None)
            entry = previous.get(key)
            if (not isinstance(entry, dict) or entry.get('stamp') != stamp or
                    not cached_index_data(entry.get('data'), parser, key)):
                entry = dict(stamp=stamp, data=parser(path))
            # Validate each file here. Correlation augments a copy of the cached telemetry.
            serialized = json.dumps(entry['data'], allow_nan=False)
            if parser is inspect:
                data = {**json.loads(serialized), 'recordingStamp': f'{stamp[0]}:{stamp[1]}',
                        'recordingRevision': json.dumps(stamp, separators=(',', ':'))}
            else:
                data = {**entry['data'], 'resultsRevision': ':'.join(map(str, stamp))}
            cached[key] = entry
            return data
        except (OSError, ValueError, TypeError, OverflowError, duckdb.Error, ET.ParseError) as exc:
            kind = 'telemetry' if parser is inspect else 'results'
            errors.append(f'{path.name}: {exc}')
            unreadable[kind] += 1
            if stats is not None and not isinstance(exc, OSError):
                failed_imports.append(dict(path=key, stamp=':'.join(map(str, index_file_stamp(stats))),
                                           size=str(stats.st_size), modified=str(stats.st_mtime_ns),
                                           kind=kind, reason=str(exc).strip()))
            return None

    results = [data for path in directory(payload.get('results'), '.xml') if (data := load(path, read_results))]
    models_by_livery = {}
    for result in results:
        for driver in result['drivers']:
            livery, model = normalize(driver['car']), driver['model'].strip()
            if livery and model:
                models_by_livery.setdefault(livery, set()).add(model)
    known_models = {livery: next(iter(models)) for livery, models in models_by_livery.items() if len(models) == 1}
    items = []
    seen_telemetry = set()
    recordings_by_name = {}

    def digest(path):
        entry = cached[str(path)]
        if 'digest' not in entry:
            with path.open('rb') as file:
                entry['digest'] = hashlib.file_digest(file, 'sha256').hexdigest()
        return entry['digest']

    for folder in (payload.get('telemetry'), payload.get('secondaryTelemetry')):
        for path in directory(folder, '.duckdb'):
            key = os.path.normcase(os.path.realpath(path))
            if key in seen_telemetry:
                continue
            seen_telemetry.add(key)
            if data := load(path, inspect):
                name_key = (path.name.casefold(), cached[str(path)]['stamp'][1])
                previous_path = recordings_by_name.get(name_key)
                if previous_path is not None and cached[str(path)]['stamp'][-1] is None and cached[str(previous_path)]['stamp'][-1] is None:
                    try:
                        if digest(previous_path) == digest(path):
                            continue
                    except OSError:
                        pass
                recordings_by_name[name_key] = path
                items.append(data)
    matches = {}
    for item in items:
        match = correlate(item, results)
        matches[item['path']] = match
        item['results'] = match['path'] if match else None
        item['resultsStage'] = match['stage'] if match else None
        item['resultsDriver'] = match['resultDriver'] if match else None
        item['sessionMode'] = match['sessionMode'] if match else None
        if match and 'raceGaps' in match:
            item['raceGaps'] = match['raceGaps']
        item['model'] = ((match['model'].strip() if match else '') or
                         known_models.get(normalize(item['car'])) or session_model(item['car']))
        item['lmp2Variant'] = match['lmp2Variant'] if match else lmp2_variant(item['carClass'])
        item['carClass'] = car_class(item['carClass']) or car_class(match['carClass'] if match else '')
        item['gameVersion'] = item['gameVersion'] or (match['gameVersion'] if match else '')
        times = [lap['time'] for lap in item['laps'] if lap['time']]
        item['best'] = min(times, default=None)
        item['timed'] = len(times)
    prior = None
    for item in sorted(items, key=lambda item: item['recorded']):
        if prior and 'raceGaps' in item and prior['recorded'] < item['recorded']:
            item['qualifyingPosition'] = qualifying_position(item, matches[item['path']], prior, matches[prior['path']])
        prior = item
    if cached != previous:
        temporary = cache_path.with_suffix('.tmp')
        try:
            temporary.write_text(json.dumps(cached, allow_nan=False), encoding='utf8')
            os.replace(temporary, cache_path)
        except OSError:
            # The cache is optional even when the index was read successfully.
            pass
    return dict(sessions=sorted(items, key=lambda x: x['recorded'], reverse=True), errors=errors, failedImports=failed_imports,
                unreadable=unreadable,
                resultEvents=event_history(results, items, matches, payload.get('primaryDriver'), payload.get('previousStatsDriver'), known_models),
                resultRecords=results_track_records(results, items, payload.get('primaryDriver')),
                resultGameVersions=sorted({result['gameVersion'] for result in results if result['gameVersion']}))


def results_distance(payload):
    totals = {}
    car_totals = {}
    driver_names = {}
    primary_name = payload.get('primaryDriver') or ''
    primary_key = normalize(primary_name)
    previous_key = normalize(payload.get('previousStatsDriver') or '')
    seen = set()
    errors = 0

    def lap_count(text):
        try:
            return max(0, int(text))
        except (TypeError, ValueError):
            return 0

    def positive_seconds(text):
        try:
            seconds = float(text)
            return seconds if math.isfinite(seconds) and seconds > 0 else None
        except (TypeError, ValueError):
            return None

    def add(name, laps, length, track, car, category, durations, first, last):
        key = normalize(name)
        if key in ('', 'a driver'):
            return
        driver_names.setdefault(key, name.strip())
        if primary_key and previous_key and key in (primary_key, previous_key):
            key, name = primary_key, primary_name
        total = totals.setdefault(key, {'id': key, 'name': name.strip(), 'km': 0, 'laps': 0})
        km = laps * length / 1000
        total['km'] += km
        if track and laps:
            tracks = total.setdefault('favouriteTracks', {})
            entry = tracks.setdefault(normalize(track), {'track': track, 'km': 0})
            entry['km'] += km
        if category and laps:
            class_distance = total.setdefault('classDistanceKm', {})
            class_distance[category] = class_distance.get(category, 0) + km
        if car and category and laps:
            entry = car_totals.setdefault((key, category, normalize(car)), {'car': car, 'km': 0})
            entry['km'] += km
        total['laps'] += laps
        recorded = [seconds for number, seconds in durations.items() if first <= number <= last]
        if recorded:
            total['trackSeconds'] = total.get('trackSeconds', 0) + sum(recorded)

    for path in directory(payload.get('results'), '.xml'):
        try:
            if path.stat().st_size > 30_000_000:
                raise ValueError('Results file exceeds 30 MB')
            raw = path.read_bytes()
            fingerprint = hashlib.sha256(raw).digest()
            if fingerprint in seen:
                continue
            seen.add(fingerprint)
            root = ET.fromstring(raw)
            if root.tag != 'RaceResults':
                root = root.find('.//RaceResults')
            if root is None:
                continue
            length = float(root.findtext('TrackLength', '0'))
            if not math.isfinite(length) or length <= 0:
                raise ValueError('Track length missing')
            track = (root.findtext('TrackVenue') or '').strip() or (root.findtext('TrackCourse') or '').strip()
            for stage in root:
                for driver in stage.findall('Driver'):
                    if driver.findtext('isPlayer') == '0':
                        continue
                    car = (driver.findtext('CarType') or driver.findtext('VehName') or '').strip()
                    raw_class = driver.findtext('CarClass', '')
                    category = car_class(raw_class)
                    variant = results_lmp2_variant(raw_class, driver.findtext('Category', ''))
                    if variant:
                        category += ' ' + variant
                    lap_rows = driver.findall('Lap')
                    count = lap_count(driver.findtext('Laps'))
                    if driver.find('Laps') is None:
                        count = max((lap_count(lap.get('num')) for lap in lap_rows), default=0)
                    durations = {}
                    for lap in lap_rows:
                        number = lap_count(lap.get('num'))
                        seconds = positive_seconds(lap.text)
                        if seconds is None:
                            splits = [positive_seconds(lap.get(f's{i}')) for i in range(1, 4)]
                            if all(split is not None for split in splits):
                                seconds = sum(splits)
                        if 0 < number <= count and seconds is not None:
                            durations[number] = seconds
                    swaps = []
                    for swap in driver.findall('Swap'):
                        start = lap_count(swap.get('startLap'))
                        end = min(count, lap_count(swap.get('endLap')))
                        if 0 < start <= end and swap.text:
                            swaps.append((start, end, swap.text))
                    if swaps:
                        last = 0
                        for start, end, name in sorted(swaps):
                            first = max(start, last + 1)
                            add(name, max(0, end - first + 1), length, track, car, category, durations, first, end)
                            last = max(last, end)
                    else:
                        add(driver.findtext('Name', ''), count, length, track, car, category, durations, 1, count)
        except (OSError, ValueError, ET.ParseError):
            errors += 1
    ranked = sorted(car_totals.items(), key=lambda item: (-item[1]['km'], item[0]))
    for (driver, category, _), entry in ranked:
        by_class = totals[driver].setdefault('favouriteCars', {})
        favourites = by_class.setdefault(category, [])
        if len(favourites) < 3:
            favourites.append(entry)
    for total in totals.values():
        tracks = total.get('favouriteTracks', {})
        total['favouriteTracks'] = sorted(tracks.values(), key=lambda entry: (-entry['km'], normalize(entry['track'])))
    return {'drivers': sorted(totals.values(), key=lambda row: row['id']),
            'driverNames': sorted(driver_names.values(), key=normalize), 'errors': errors}


def activation_seconds_by_lap(rows, laps, finish):
    if not rows:
        return {}
    timestamps = [row[0] for row in rows]
    values = {}
    for lap in laps:
        start, end = lap['start'], lap['end']
        duration = 0
        covered = False
        first = max(0, bisect.bisect_right(timestamps, start) - 1)
        for index in range(first, bisect.bisect_left(timestamps, end)):
            timestamp, state, *_ = rows[index]
            until = timestamps[index + 1] if index + 1 < len(rows) else finish
            overlap = min(end, until) - max(start, timestamp)
            if overlap > 0 and state in (0, 1):
                covered = True
                if state == 1:
                    duration += overlap
        if covered:
            values[lap['id']] = duration
    return values


def stint_tyre_temperature(con, laps, start, rate, columns):
    wheels = ('value1', 'value2', 'value3', 'value4')
    if not rate or rate <= 0 or start is None or not set(wheels).issubset(columns):
        return None
    bounds = [(max(0, math.ceil((lap['start'] - start) * rate - 1e-6)),
               math.ceil((lap['end'] - start) * rate - 1e-6)) for lap in laps]
    slots = ','.join('(?, ?)' for _ in bounds)
    readings = [f'try_cast({wheel} AS DOUBLE)' for wheel in wheels]
    valid = ' AND '.join(f'isfinite({value})' for value in readings)
    mean = ' + '.join(readings)
    return con.execute(
        f'WITH lap_bounds(lo, hi) AS (VALUES {slots}) '
        f'SELECT avg(({mean}) / 4) FROM lap_bounds '
        f'JOIN "TyresTempCentre" ON rowid >= lo AND rowid < hi WHERE {valid}',
        [value for bound in bounds for value in bound]
    ).fetchone()[0]


def load_summary_channels(payload):
    laps = payload['laps']
    if not laps:
        return {}
    with db(payload['path']) as con:
        names = {row[0] for row in con.execute('SHOW TABLES').fetchall()}
        sampled = {name: (rate, unit) for name, rate, unit in records(con, 'channelsList')}
        logged_events = dict(records(con, 'eventsList'))
        start, finish = con.execute(
            'SELECT first(value ORDER BY rowid), last(value ORDER BY rowid) FROM "GPS Time"'
        ).fetchone()
        result = {}
        for name in payload['channels']:
            if name not in names or (name not in sampled and name not in logged_events):
                continue
            table = quoted(name)
            columns = [row[0] for row in con.execute(f'DESCRIBE {table}').fetchall() if row[0] != 'ts']
            if not columns:
                continue
            unit = sampled[name][1] if name in sampled else logged_events[name]
            if payload.get('stintMetrics') and name == 'TyresTempCentre':
                rate = sampled.get(name, (None, None))[0]
                result[name] = {'unit': unit, 'average': stint_tyre_temperature(con, laps, start, rate, columns)}
                continue
            is_peak = name in ('Engine RPM', 'TyresPressure') or (unit or '').strip().casefold() in {'c', '°c', 'f', '°f', 'k'}
            if name in sampled:
                rate, _ = sampled[name]
                numeric = [f'try_cast({quoted(column)} AS DOUBLE)' for column in columns]
                if name == 'Fuel Level':
                    values = consumption_by_lap(con, name, laps, start, rate)
                else:
                    read_values = sampled_lap_peaks if is_peak else sampled_lap_ends
                    values = read_values(con, name, numeric, laps, start, finish, rate)
            else:
                rows = events(con, names, name)
                timestamps = [row[0] for row in rows]
                values = {}
                for lap in laps:
                    index = bisect.bisect_left(timestamps, lap['end']) - 1
                    if index < 0:
                        continue
                    first = index
                    if is_peak:
                        # Include the last reading in effect at the start of the lap.
                        first = max(0, bisect.bisect_right(timestamps, lap['start']) - 1)
                    readings = (v for row in rows[first:index + 1] for v in row[1:]
                                if isinstance(v, (int, float)) and math.isfinite(v))
                    value = max(readings, default=None)
                    if value is not None:
                        values[lap['id']] = int(value) if isinstance(value, bool) else value
            channel = {'unit': unit, 'values': values, 'event': name not in sampled}
            if name == 'TyresPressure' and name in sampled:
                channel['wheelValues'] = [
                    sampled_lap_peaks(con, name, [f'try_cast({quoted(wheel)} AS DOUBLE)'], laps, start, finish, rate)
                    if wheel in columns else {}
                    for wheel in ('value1', 'value2', 'value3', 'value4')
                ]
            if name in ('ABS', 'TC'):
                if name in sampled:
                    rows = [(start + rowid / rate, state) for rowid, state in con.execute(
                        f'SELECT rowid, {quoted(columns[0])} FROM {table} ORDER BY rowid'
                    ).fetchall()] if rate and rate > 0 else []
                    activation_finish = min(finish, rows[-1][0] + 1 / rate) if rows else finish
                else:
                    activation_finish = finish
                channel['activeSeconds'] = activation_seconds_by_lap(rows, laps, activation_finish)
            result[name] = channel
        return result


def lap_track_condition(path_events, off_path_events, start, finish):
    # Include the value already in effect at the start of the lap.
    channels = [path_events, off_path_events]
    positions = [bisect.bisect_right(times, start) for times, _ in channels]
    values = [samples[position - 1] if position else None
              for (_, samples), position in zip(channels, positions)]
    changes = {}
    for channel, ((times, samples), position) in enumerate(zip(channels, positions)):
        end = bisect.bisect_left(times, finish)
        for index in range(position, end):
            changes.setdefault(times[index], {})[channel] = samples[index]

    def classify():
        on, off = values
        if on is None or on < 0:
            return 'unknown'
        if on > 0:
            return 'wet'
        if off is None or off < 0:
            return 'unknown'
        return 'damp' if off > 0 else 'dry'

    conditions = {classify()}
    for timestamp in sorted(changes):
        for channel, value in changes[timestamp].items():
            values[channel] = value
        conditions.add(classify())
    observed = conditions - {'unknown'}
    if len(observed) > 1:
        return 'changing'
    return next(iter(observed)) if observed and 'unknown' not in conditions else 'unknown'


def post_corner_speeds(con, rates, origin, start, finish, exits):
    def samples(channel):
        rate = rates.get(channel)
        if not rate or rate <= 0:
            return [], []
        lo = max(0, math.floor((start - origin) * rate) - 1)
        hi = math.ceil((finish - origin) * rate) + 1
        rows = con.execute(f'SELECT rowid, value FROM {quoted(channel)} '
                           'WHERE rowid BETWEEN ? AND ? ORDER BY rowid', [lo, hi]).fetchall()
        return ([origin + rowid / rate for rowid, _ in rows],
                [finite(value) for _, value in rows])

    brake_times, brake = samples('Brake Pos')
    braking = []
    for i in range(1, len(brake)):
        before, after = brake[i - 1:i + 1]
        span = brake_times[i] - brake_times[i - 1]
        if before is not None and after is not None and before < 5 <= after and 0 < span <= .5:
            crossing = brake_times[i - 1] + span * (5 - before) / (after - before)
            if start <= crossing < finish:
                braking.append(crossing)
    speed_times, speeds = samples('Ground Speed')

    def speed_at(time):
        index = bisect.bisect_left(speed_times, time)
        if index < len(speeds) and speed_times[index] == time:
            return speeds[index]
        if 0 < index < len(speeds) and speeds[index - 1] is not None and speeds[index] is not None:
            fraction = (time - speed_times[index - 1]) / (speed_times[index] - speed_times[index - 1])
            return speeds[index - 1] + fraction * (speeds[index] - speeds[index - 1])
        return None

    maxima = []
    for exit_time in exits:
        index = bisect.bisect_right(braking, exit_time) if exit_time is not None else len(braking)
        if index == len(braking):
            maxima.append(None)
            continue
        end = braking[index]
        if not speed_times or exit_time < speed_times[0] or end > speed_times[-1]:
            maxima.append(None)
            continue
        readings = speeds[bisect.bisect_right(speed_times, exit_time):bisect.bisect_left(speed_times, end)]
        readings.extend((speed_at(exit_time), speed_at(end)))
        maxima.append(max((value for value in readings if value is not None), default=None))
    return maxima


def practice_corner_times(payload):
    corners = payload['corners']
    with db(payload['path']) as con:
        names = {row[0] for row in con.execute('SHOW TABLES').fetchall()}
        rates = {name: rate for name, rate, _ in records(con, 'channelsList') if name in names}
        frequency = rates.get('Lap Dist')
        tyre_rate = rates.get('TyresTempCentre')
        origin = con.execute('SELECT first(value ORDER BY rowid) FROM "GPS Time"').fetchone()[0]
        if origin is None:
            return []
        laps = payload['laps']
        wetness = []
        for name in ('Minimum Path Wetness', 'OffpathWetness'):
            values = [(time, finite(value)) for time, value in events(con, names, name)]
            wetness.append(([time for time, _ in values], [value for _, value in values]))
        tyre_ids = {}
        tyre_samples = {}
        if tyre_rate and tyre_rate > 0:
            for lap in laps:
                first = max(0, math.ceil((lap['start'] - origin) * tyre_rate - 1e-6))
                last = math.ceil((lap['end'] - origin) * tyre_rate - 1e-6) - 1
                if last >= first:
                    tyre_ids[lap['id']] = (first, last)
            ids = sorted({value for pair in tyre_ids.values() for value in pair})
            if ids:
                tyre_samples = {rowid: [finite(value) for value in values]
                                for rowid, *values in con.execute(
                                    'SELECT rowid, value1, value2, value3, value4 FROM "TyresTempCentre" '
                                    'WHERE rowid IN (SELECT unnest(?))', [ids]).fetchall()}
        results = []
        for lap in laps:
            start, finish = lap['start'], lap['end']
            result = {'id': lap['id'], 'times': [],
                      'condition': lap_track_condition(*wetness, start, finish),
                      'tyres': [tyre_samples.get(i) for i in tyre_ids.get(lap['id'], ())]}
            results.append(result)
            if not corners or not frequency or frequency <= 0:
                continue
            lo = max(0, math.floor((start - origin) * frequency) - 1)
            hi = max(lo + 1, math.ceil((finish - origin) * frequency) + 1)
            rows = con.execute('SELECT * FROM "Lap Dist" WHERE rowid BETWEEN ? AND ? ORDER BY rowid',
                               [lo, hi]).fetchall()
            distances, times = [], []
            for index, (distance, *_) in enumerate(rows):
                time = origin + (lo + index) / frequency
                if distance is None or not math.isfinite(distance) or time < start - 1e-6 or time >= finish - 1e-6:
                    continue
                if (time - start < .4 and distance > 1000 or
                        finish - time < .4 and distance < 100 and distances and distances[-1] > 1000):
                    continue
                distances.append(max(distance, distances[-1]) if distances else distance)
                times.append(time)
            if len(distances) < 2 or distances[-1] - distances[0] <= 10:
                continue
            if times[0] > start + 1e-6:
                distances.insert(0, 0)
                times.insert(0, start)
            else:
                distances[0] = 0

            def time_at(distance):
                index = bisect.bisect_left(distances, distance)
                if index == 0 or distances[index] == distance:
                    return times[index]
                fraction = (distance - distances[index - 1]) / (distances[index] - distances[index - 1])
                return times[index - 1] + fraction * (times[index] - times[index - 1])

            exits = [time_at(end) if 0 <= begin < end <= distances[-1] else None for begin, end in corners]
            result['times'] = [
                exit_time - time_at(begin) if exit_time is not None else None
                for (begin, _), exit_time in zip(corners, exits)
            ]
            result['postCornerSpeeds'] = post_corner_speeds(con, rates, origin, start, finish, exits)
        return results


def load_lap(payload):
    start, finish = payload['start'], payload['end']
    gps_only = payload.get('gpsOnly') is True
    with db(payload['path']) as con:
        clock_start = con.execute('SELECT first(value ORDER BY rowid) FROM "GPS Time"').fetchone()[0]
        channel_list = records(con, 'channelsList')
        event_list = [] if gps_only else records(con, 'eventsList')
        channels = {}
        names = {row[0] for row in con.execute('SHOW TABLES').fetchall()}
        for name, frequency, unit in channel_list:
            if gps_only and name not in ('GPS Latitude', 'GPS Longitude'):
                continue
            if name not in names or not frequency or frequency <= 0:
                continue
            lo = max(0, math.floor((start - clock_start) * frequency) - 1)
            hi = max(lo + 1, math.ceil((finish - clock_start) * frequency) + 1)
            rows = con.execute(f'SELECT * FROM {quoted(name)} WHERE rowid BETWEEN ? AND ? ORDER BY rowid',
                               [lo, hi]).fetchall()
            channels[name] = dict(unit=unit, rate=frequency, origin=clock_start + lo / frequency,
                                  rows=[[finite(value) for value in row] for row in rows])
        for name, unit in event_list:
            if name not in names:
                continue
            table = quoted(name)
            rows = con.execute(f'''SELECT * FROM {table} WHERE ts BETWEEN ? AND ?
                OR rowid = (SELECT rowid FROM {table} WHERE ts < ? ORDER BY ts DESC, rowid DESC LIMIT 1)
                ORDER BY ts, rowid''', [start, finish, start]).fetchall()
            channels[name] = dict(unit=unit, rows=[[finite(value) for value in row] for row in rows])
    return channels


def comparison_sectors(values, duration):
    if type(duration) not in (int, float) or not isinstance(values, list) or len(values) != 3:
        return [None, None, None]
    return [value if type(value) in (int, float) and 0 < value < duration else None for value in values]


LAP_NOTES_MEMBER = 'lap-notes.json'
MAX_LAP_NOTES_BYTES = 1024 * 1024


def portable_lap_notes(entries, end):
    if not isinstance(entries, list):
        return []
    notes = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        scope, note = entry.get('scope'), entry.get('note')
        if scope not in ('point', 'zone', 'lap', 'session') or not isinstance(note, str) or not note.strip() or len(note) > 500:
            continue
        if scope == 'point':
            elapsed = entry.get('elapsed')
            if type(elapsed) not in (int, float) or not 0 <= elapsed <= end + .1:
                continue
            notes.append(dict(scope=scope, note=note, elapsed=min(elapsed, end)))
        elif scope == 'zone':
            start, finish = entry.get('from'), entry.get('to')
            if type(start) in (int, float) and type(finish) in (int, float) and 0 <= start < end and start < finish <= end + .1:
                notes.append({'scope': scope, 'note': note, 'from': start, 'to': min(finish, end)})
        else:
            notes.append(dict(scope=scope, note=note))
    return notes


def export_lap(payload):
    destination = Path(payload['destination'])
    if destination.suffix.lower() != '.zip':
        raise ValueError('Choose a .zip filename for the export.')
    channels = load_lap(payload)
    start, finish = payload['start'], payload['end']
    notes = portable_lap_notes(payload.get('notes'), finish - start)
    note_bytes = json.dumps({'version': 1, 'notes': notes}).encode('utf-8') if notes else b''
    if len(note_bytes) > MAX_LAP_NOTES_BYTES:
        raise ValueError('The selected notes exceed the lap archive limit.')

    def csv_cell(value):
        # Prevent recorded text from being interpreted as a spreadsheet formula.
        return "'" + value if isinstance(value, str) and value.lstrip().startswith(('=', '+', '-', '@')) else value

    metadata = [csv_cell(payload[key]) for key in ('track', 'car', 'lap', 'time', 'validity')]
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(suffix='.tmp', dir=destination.parent, delete=False) as file:
            temporary = Path(file.name)
        with zipfile.ZipFile(temporary, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
            with archive.open(destination.with_suffix('.csv').name, 'w') as member, \
                    io.TextIOWrapper(member, encoding='utf-8-sig', newline='') as file:
                writer = csv.writer(file)
                writer.writerow(['track', 'car', 'lap', 'lap_time_s', 'validity', 'elapsed_s', 'channel',
                                 'unit', 'component', 'value', 'sample_rate_hz', 'car_class', 'driver', 'track_name', 'track_layout', 'game_version', 'lmp2_variant'])
                for name, channel in channels.items():
                    rate = channel.get('rate')
                    for index, row in enumerate(channel['rows']):
                        if rate:
                            time, values = channel['origin'] + index / rate, row
                            if time < start - 1e-6:
                                continue
                        else:
                            time, *values = row
                        if time >= finish - 1e-6:
                            break
                        elapsed = round(max(0, time - start), 6)
                        prefix = [*metadata, elapsed, csv_cell(name), csv_cell(channel['unit'])]
                        for component, value in enumerate(values, 1):
                            writer.writerow([*prefix, component, csv_cell(value), rate, csv_cell(payload.get('carClass', '')), csv_cell(payload.get('driver', '')),
                                             *(csv_cell(payload.get(key) or '') for key in ('trackName', 'trackLayout', 'gameVersion', 'lmp2Variant'))])
            sectors = comparison_sectors(payload.get('sectors'), payload['time'])
            lap_metadata = {}
            if any(value is not None for value in sectors):
                lap_metadata['sectors'] = sectors
            if payload.get('sessionMode') in ('online', 'offline'):
                lap_metadata['sessionMode'] = payload['sessionMode']
            if payload.get('sessionType') in ('Practice', 'Qualifying', 'Race', 'Warmup', 'Test Day'):
                lap_metadata['sessionType'] = payload['sessionType']
            if lap_metadata:
                metadata_name = 'lap-metadata.json'
                # Community Laps uses the ZIP hash so retrying the same request must reuse the same entry timestamp.
                metadata_entry = zipfile.ZipInfo(metadata_name) if payload.get('stableArchive') else metadata_name
                archive.writestr(metadata_entry, json.dumps(lap_metadata), compress_type=zipfile.ZIP_DEFLATED)
            if note_bytes:
                notes_entry = zipfile.ZipInfo(LAP_NOTES_MEMBER) if payload.get('stableArchive') else LAP_NOTES_MEMBER
                archive.writestr(notes_entry, note_bytes, compress_type=zipfile.ZIP_DEFLATED)
        os.replace(temporary, destination)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return {'saved': True}


def read_comparison_metadata(archive):
    try:
        entry = archive.getinfo('lap-metadata.json')
        if entry.file_size <= 1024:
            metadata = json.loads(archive.read(entry))
            if isinstance(metadata, dict):
                return metadata
    except (KeyError, ValueError, RuntimeError, zipfile.BadZipFile):
        pass
    return {}


def read_lap_notes(archive):
    try:
        entry = archive.getinfo(LAP_NOTES_MEMBER)
        if entry.file_size <= MAX_LAP_NOTES_BYTES:
            data = json.loads(archive.read(entry))
            if isinstance(data, dict) and data.get('version') == 1:
                return data.get('notes')
    except (KeyError, ValueError, RuntimeError, NotImplementedError, zipfile.BadZipFile):
        pass
    return None


@contextmanager
def open_comparison_lap(path):
    if path.stat().st_size > 200_000_000:
        raise ValueError('Choose a Total Telemetry ZIP under 200 MB.')
    if path.suffix.lower() == '.csv':
        # Earlier app versions stored imported laps as plain CSV in app data.
        with path.open(encoding='utf-8-sig', newline='') as file:
            yield file, {}, None
        return
    if path.suffix.lower() != '.zip':
        raise ValueError('Choose a Total Telemetry ZIP.')
    try:
        with zipfile.ZipFile(path) as archive:
            members = [entry for entry in archive.infolist()
                       if not entry.is_dir() and Path(entry.filename).suffix.lower() == '.csv']
            if len(members) != 1:
                raise ValueError('The ZIP must contain exactly one lap CSV.')
            if members[0].file_size > 512 * 1024 * 1024:
                raise ValueError('The lap CSV exceeds 512 MiB when expanded from the ZIP.')
            metadata = read_comparison_metadata(archive)
            with archive.open(members[0]) as member, io.TextIOWrapper(member, encoding='utf-8-sig', newline='') as file:
                yield file, metadata, read_lap_notes(archive)
    except zipfile.BadZipFile as error:
        raise ValueError('This is not a readable Total Telemetry ZIP.') from error


def import_comparison_lap(payload):
    path = Path(payload['path'])

    def numeric(text):
        try:
            value = float(text)
            return value if math.isfinite(value) else None
        except (TypeError, ValueError):
            return None

    channels = {} if payload.get('includeChannels') else None
    last_samples = {}
    fields = ('track', 'car', 'lap', 'lap_time_s', 'validity')
    required = {*fields, 'elapsed_s', 'channel', 'unit', 'component', 'value'}
    with open_comparison_lap(path) as (file, lap_metadata, notes):
        reader = csv.reader(file)
        columns = next(reader, [])
        index = {name: position for position, name in enumerate(columns)}
        if not required <= index.keys():
            raise ValueError('This is not a Total Telemetry lap CSV.')
        rows = (row for row in reader if row)
        first = next(rows, None)
        if first is None:
            raise ValueError('This CSV contains no lap telemetry.')
        column_count = len(columns)
        if len(first) < column_count:
            first.extend([None] * (column_count - len(first)))
        first_metadata = dict(zip(columns, first))
        get_metadata = itemgetter(*(index[key] for key in fields))
        read_sample = itemgetter(index['elapsed_s'], index['channel'], index['component'])
        unit_column, value_column = index['unit'], index['value']
        rate_column = index.get('sample_rate_hz')
        metadata = get_metadata(first)
        track, car, lap, lap_time, validity = metadata
        duration = numeric(lap_time)
        if not track or not car or duration is None or duration <= 0:
            raise ValueError('This CSV is missing the track, car or lap time.')
        try:
            number = int(lap) if lap else None
        except ValueError:
            raise ValueError('The exported lap number is invalid.') from None
        end = duration
        for row in chain((first,), rows):
            if len(row) < column_count:
                row.extend([None] * (column_count - len(row)))
            if get_metadata(row) != metadata:
                raise ValueError('A comparison CSV must contain one lap.')
            elapsed, name, component_text = read_sample(row)
            time = numeric(elapsed)
            component = numeric(component_text)
            if time is None or time < 0 or component is None or not component.is_integer() or not 1 <= component <= 16 or not name:
                raise ValueError('The CSV contains invalid telemetry samples.')
            end = max(end, time + .000001)
            previous_time, previous_component = last_samples.get(name, (-1, 0))
            new_sample = time != previous_time or component == 1
            if new_sample and time < previous_time:
                raise ValueError('The CSV samples are out of order.')
            if component != (1 if new_sample else previous_component + 1):
                raise ValueError('The CSV telemetry components are out of order.')
            last_samples[name] = (time, component)
            if channels is None:
                continue
            channel = channels.get(name)
            if channel is None:
                rate = numeric(row[rate_column]) if rate_column is not None else None
                channel = channels[name] = {'unit':row[unit_column], 'rows':[]}
                if rate and rate > 0:
                    channel.update(rate=rate, origin=time)
            samples = channel['rows']
            if new_sample:
                samples.append([] if 'rate' in channel else [time])
            text = row[value_column]
            if text in ('True', 'False'):
                value = text == 'True'
            else:
                value = numeric(text)
            samples[-1].append(text if value is None and text else value)
    if 'Lap Dist' not in last_samples:
        raise ValueError('This CSV has no lap-distance data for comparison.')
    raw_class = first_metadata.get('car_class') or ''
    category = car_class(raw_class)
    variant = ''
    if category == 'LMP2':
        saved_variant = first_metadata.get('lmp2_variant')
        variant = saved_variant if saved_variant in ('WEC', 'ELMS') else lmp2_variant(raw_class)
    result = {'track':track, 'car':car, 'driver':first_metadata.get('driver') or '', 'carClass':category,
              'lmp2Variant':variant,
              'trackName':first_metadata.get('track_name') or track, 'trackLayout':first_metadata.get('track_layout') or track,
              'gameVersion':first_metadata.get('game_version') or '',
              'lap':{'id':0, 'number':number, 'time':duration, 'validity':validity,
                     'start':0, 'end':end, 'kind':'complete', 'sectors':comparison_sectors(lap_metadata.get('sectors'), duration)}}
    if lap_metadata.get('sessionMode') in ('online', 'offline'):
        result['sessionMode'] = lap_metadata['sessionMode']
    if lap_metadata.get('sessionType') in ('Practice', 'Qualifying', 'Race', 'Warmup', 'Test Day'):
        result['sessionType'] = lap_metadata['sessionType']
    shared_notes = portable_lap_notes(notes, end)
    if shared_notes:
        result['notes'] = shared_notes
    if channels is not None:
        result['channels'] = channels
    return result


def import_evo_lap(payload):
    path = Path(payload['path'])
    if path.suffix.lower() != '.csv' or path.stat().st_size > 50_000_000:
        raise ValueError('Choose a MoTeC i2 CSV export under 50 MB.')
    aliases = {
        'speed': 'Speed', 'groundspeed': 'Speed', 'vehiclespeed': 'Speed', 'gpsspeed': 'Speed',
        'throttle': 'Throttle', 'throttlepos': 'Throttle', 'throttleposition': 'Throttle',
        'brake': 'Brake', 'brakepos': 'Brake', 'brakeposition': 'Brake', 'brakepressure': 'Brake',
        'steering': 'Steering', 'steeringangle': 'Steering',
        'enginerpm': 'Engine RPM', 'rpm': 'Engine RPM', 'enginespeed': 'Engine RPM', 'gear': 'Gear',
    }

    def key(value):
        return ''.join(char for char in value.casefold() if char.isalnum())

    def number(value):
        try:
            result = float(value)
            return result if math.isfinite(result) else None
        except ValueError:
            return None

    metadata = {}
    with path.open(encoding='utf-8-sig', newline='') as file:
        reader = csv.reader(file)
        for row in reader:
            if row and key(row[0]) in ('time', 'times') and len(row) > 1:
                break
            if len(row) >= 2:
                metadata[key(row[0])] = row[1]
        else:
            raise ValueError('The CSV needs a Time column from a MoTeC i2 export.')
        units = next(reader, [])
        first_sample = units if units and number(units[0]) is not None else None
        if not first_sample and units and key(units[0]) not in ('', 's', 'sec', 'seconds'):
            raise ValueError('Export the Time column in seconds.')
        channels = {}
        for index, heading in enumerate(row[1:], 1):
            name = aliases.get(key(heading))
            if name and name not in channels:
                channels[name] = (index, units[index] if not first_sample and index < len(units) else '', [])
        if not channels:
            raise ValueError('Export at least one supported channel, such as Speed, Brake or Throttle.')
        start = last = None
        rows = chain((first_sample,), reader) if first_sample else reader
        for sample in rows:
            time = number(sample[0]) if sample else None
            if time is None:
                continue
            if last is not None and time <= last:
                raise ValueError('Export one lap with increasing timestamps.')
            if start is None:
                start = time
            last = time
            if time - start > 3600:
                raise ValueError('Export a single lap under one hour.')
            for index, _, points in channels.values():
                value = number(sample[index]) if index < len(sample) else None
                if value is not None:
                    points.append([time - start, value])
        charts = []
        for name, (_, unit, points) in channels.items():
            if len(points) < 2:
                continue
            stride = max(1, math.ceil(len(points) / 5000))
            charts.append({'name': name, 'unit': unit, 'points': points[::stride],
                           'bounds': [min(point[1] for point in points), max(point[1] for point in points)]})
        if not charts:
            raise ValueError('The export has no usable lap samples.')
        return {'name': path.stem, 'track': metadata.get('venue', ''), 'car': metadata.get('vehicle', ''),
                'duration': last - start, 'charts': charts}

EVO_DESCRIPTOR = struct.Struct('<IIIIHHHHhhhh32s8s12s')
EVO_CHANNELS = {
    'SPEED': 'Speed', 'THROTTLE': 'Throttle', 'BRAKE': 'Brake',
    'STEERANGLE': 'Steering', 'RPMS': 'Engine RPM', 'GEAR': 'Gear',
}


def evo_string(raw):
    return raw.split(b'\0', 1)[0].decode('utf-8', errors='replace').strip()


def evo_summary_values(points):
    first = last = peak = None
    total = count = 0
    for value in points:
        if not math.isfinite(value):
            continue
        if first is None:
            first = peak = value
        last = value
        peak = max(peak, value)
        total += value
        count += 1
    if first is not None:
        return {'peak': peak, 'start': first, 'finish': last, 'used': first - last,
                'average': total / count}


def evo_native(path, sidecar=None, segment=None, viewer=False, summary=None):
    size = path.stat().st_size
    with path.open('rb') as file:
        header = file.read(414)
        if len(header) < 414 or header[:4] != b'\x40\0\0\0':
            raise ValueError('This file is not a supported MoTeC recording.')
        pointer, data_start = struct.unpack_from('<II', header, 8)
        if not 414 <= pointer < data_start < size:
            raise ValueError('The MoTeC channel table is invalid.')
        channels = {}
        source_channels = []
        visited = set()
        while pointer:
            if pointer in visited or len(visited) >= 4096 or not 414 <= pointer <= data_start - EVO_DESCRIPTOR.size:
                raise ValueError('The MoTeC channel table is invalid.')
            visited.add(pointer)
            file.seek(pointer)
            _, pointer, offset, count, _, kind, width, rate, shift, mul, scale, dec, name, _, unit = EVO_DESCRIPTOR.unpack(file.read(EVO_DESCRIPTOR.size))
            raw_name = evo_string(name)
            label = raw_name if viewer else EVO_CHANNELS.get(raw_name)
            format_char = {(7, 2): 'e', (7, 4): 'f', (8, 8): 'd'}.get((kind, width))
            if kind in (0, 3, 5):
                format_char = {2: 'h', 4: 'i'}.get(width)
            if not raw_name or not format_char or not rate or count < 2:
                continue
            if offset < data_start or offset + count * width > size or not scale or not -20 <= dec <= 20:
                if label:
                    raise ValueError(f'The MoTeC {label} channel has invalid sample data.')
                continue
            source_channels.append(raw_name)
            if not label:
                continue
            channels[label] = (offset, count, width, rate, shift, mul, scale, dec, format_char, evo_string(unit))
        if not channels:
            raise ValueError('The recording has no supported driving channels.')
        duration = max((count-1)/rate for _, count, _, rate, *_ in channels.values())
        beacons = []
        if sidecar:
            if sidecar.stat().st_size > 2_000_000:
                raise ValueError('The MoTeC sidecar exceeds 2 MB.')
            for group in ET.parse(sidecar).iter('MarkerGroup'):
                if group.get('Name') != 'Beacons':
                    continue
                for marker in group.findall('Marker'):
                    if marker.get('ClassName') == 'BCN':
                        time = float(marker.get('Time', 'nan')) / 1_000_000
                        if 0 <= time <= duration:
                            beacons.append(time)
        beacons = sorted(set(beacons))
        intervals = [[0, duration], *[list(pair) for pair in zip(beacons, beacons[1:])]]
        date = evo_string(header[94:110])
        clock = evo_string(header[126:142])
        try:
            recorded = datetime.strptime(f'{date} {clock}', '%d/%m/%Y %H:%M:%S').isoformat()
        except ValueError:
            recorded = ''
        match = re.fullmatch(r'(.+?)_preset_.+_([^_]+)_(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) .+', path.stem)
        car = evo_string(header[222:286])
        track = evo_string(header[350:414])
        if match:
            car = car or match[1]
            if not track or track.casefold() == 'empty':
                track = match[2]
        layout = ''
        if track.endswith('GP') and len(track) > 2:
            track, layout = track[:-2].strip(), 'GP'
        metadata = {'name': path.stem, 'track': track, 'layout': layout, 'car': car, 'recorded': recorded,
                    'duration': duration, 'intervals': intervals}
        if summary is not None:
            result = {}
            for label in summary:
                if label not in channels:
                    continue
                offset, count, width, rate, shift, mul, scale, dec, code, unit = channels[label]
                factor = 10**(-dec) / scale
                decoder = struct.Struct('<' + code)

                def readings(start, end):
                    first = math.ceil(start * rate)
                    stop = min(count, math.floor(end * rate) + 1)
                    file.seek(offset + first * width)
                    for index in range(first, stop, 8192):
                        block = file.read(min(8192, stop - index) * width)
                        for raw, in decoder.iter_unpack(block):
                            yield (raw * factor + shift) * mul

                # The first interval covers the whole recording. Use it only when there are no lap beacons.
                laps = range(1 if len(intervals) > 1 else 0, len(intervals))
                values = {str(i): evo_summary_values(readings(*intervals[i])) for i in laps}
                result[label] = {'unit': unit, 'laps': {i: data for i, data in values.items() if data}}
                if label in ('AIR_TEMP', 'ROAD_TEMP'):
                    whole = values.get('0') if len(intervals) == 1 else evo_summary_values(readings(*intervals[0]))
                    if whole:
                        result[label]['recording'] = [whole['start'], whole['finish']]
            return result
        if segment is None:
            file.seek(data_start)
            digest = hashlib.sha256()
            for block in iter(lambda: file.read(1024 * 1024), b''):
                digest.update(block)
            return {**metadata, 'channelNames': source_channels, 'fingerprint': digest.hexdigest()}
        if not isinstance(segment, int) or not 0 <= segment < len(intervals):
            raise ValueError('Choose a valid recording interval.')
        start, end = intervals[segment]
        charts = []
        for label in (channels if viewer else EVO_CHANNELS.values()):
            if label not in channels:
                continue
            offset, count, width, rate, shift, mul, scale, dec, code, unit = channels[label]
            first = math.ceil(start * rate)
            last = min(count - 1, math.floor(end * rate))
            stride = max(1, math.ceil((last-first+1) / 5000))
            if first >= last:
                continue
            factor = 10**(-dec) / scale
            if label in ('Speed', 'SPEED') and unit == 'm/s':
                unit = 'km/h'
                conversion = 3.6
            else:
                conversion = 1
            samples = struct.Struct('<' + code)
            points = []
            # Read in blocks so long recordings require bounded memory.
            for index in range(first, last+1, stride*256):
                stop = min(last+1, index+stride*256)
                file.seek(offset + index*width)
                block = file.read((stop-index)*width) if stride <= 64 else None
                for sample in range(index, stop, stride):
                    if block is None:
                        file.seek(offset + sample*width)
                        raw, = samples.unpack(file.read(width))
                    else:
                        raw, = samples.unpack_from(block, (sample-index)*width)
                    value = (raw * factor + shift) * mul * conversion
                    if math.isfinite(value):
                        points.append([(sample/rate) - start, value])
            if len(points) >= 2:
                values = [point[1] for point in points]
                charts.append({'name': label, 'unit': unit, 'points': points, 'sourceRate': rate,
                               'bounds': [min(values), max(values)]})
        return {**metadata, 'duration': end-start, 'charts': charts}


def evo_setup_message(data):
    """Read protobuf wire fields without interpreting opaque submessages."""
    cursor = 0
    fields = {}

    def varint():
        nonlocal cursor
        value = 0
        for shift in range(0, 70, 7):
            if cursor == len(data):
                break
            byte = data[cursor]
            cursor += 1
            value |= (byte & 127) << shift
            if byte < 128 and (shift < 63 or byte <= 1):
                return value
        raise ValueError('Invalid EVO setup encoding.')

    while cursor < len(data):
        field, wire = divmod(varint(), 8)
        if not 0 < field < 2**29 or wire not in (0, 1, 2, 5):
            raise ValueError('Invalid EVO setup encoding.')
        if wire == 0:
            value = varint()
        else:
            size = varint() if wire == 2 else 4 if wire == 5 else 8
            end = cursor + size
            if end > len(data):
                raise ValueError('The EVO setup file is incomplete.')
            value = data[cursor:end]
            cursor = end
        fields.setdefault(field, []).append((wire, value))
    return fields


def evo_setup_values(payload):
    # Wire field meanings cross-checked against the Setup Ripple EVO map.
    # https://github.com/jojojing-dev/setup-ripple/blob/main/setup-ripple.html
    if 'base64' in payload:
        data = base64.b64decode(payload['base64'], validate=True)
    else:
        with Path(payload['path']).open('rb') as file:
            data = file.read(512 * 1024 + 1)
    if not data or len(data) > 512 * 1024:
        raise ValueError('Choose an EVO setup file of 512 KiB or smaller.')
    root = evo_setup_message(data)
    if not any(wire == 2 and b'_preset_' in value for wire, value in root.get(9, [])):
        raise ValueError('This file does not contain a recognised EVO setup.')

    def messages(parent, key):
        return [evo_setup_message(value) for wire, value in parent.get(key, []) if wire == 2]

    def message(parent, key):
        return next(iter(messages(parent, key)), {})

    fields = {}

    def add(key, data, field, unit='', scale=1, digits=2, minimum=None):
        values = data.get(field, [])
        if len(values) != 1 or values[0][0] != 5:
            return
        value, = struct.unpack('<f', values[0][1])
        if math.isfinite(value) and (minimum is None or value >= minimum):
            label = f'{value * scale:.{digits}f}'
            if digits:
                label = label.rstrip('0').rstrip('.')
            fields[key] = {'label': label + (unit if unit.startswith(':') else ' ' + unit if unit else '')}

    chassis = message(root, 1)
    bars = chassis.get(1, [])
    if len(bars) == 1 and bars[0][0] == 2 and len(bars[0][1]) == 8:
        for index, axle in enumerate(('front', 'rear')):
            offset = index * 4
            add(axle + 'Arb', {1: [(5, bars[0][1][offset:offset+4])]}, 1, 'kN/m', 0.001, minimum=0)
    add('steeringRatio', chassis, 2, ':1', minimum=0)
    add('brakeBias', message(chassis, 3), 1, '%', minimum=0)
    add('diffPreload', message(chassis, 4), 3, 'Nm', minimum=0)
    electronics = message(root, 5)
    for field, key in ((1, 'tc1'), (2, 'tc2'), (3, 'abs')):
        add(key, electronics, field, digits=0, minimum=0)
    add('telemetryLaps', electronics, 5, digits=0, minimum=0)
    aero = message(root, 6)
    add('frontRideHeight', aero, 2, 'mm', minimum=0)
    add('rearRideHeight', aero, 3, 'mm', minimum=0)
    add('rearWing', aero, 5, '°', minimum=0)
    add('fuel', message(root, 7), 1, 'L', minimum=0)

    for group in (2, 3, 4):
        corners = messages(root, group)
        if len(corners) != 4:
            continue
        for side, values in zip(('FL', 'FR', 'RL', 'RR'), corners):
            if group == 2:
                add(side + 'WheelRate', values, 1, 'kN/m', 0.001, minimum=0)
                add(side + 'BumpStopRange', message(values, 2), 1, 'mm', 1000, minimum=0)
                add(side + 'BumpStopRate', message(values, 2), 2, 'N', minimum=0)
            elif group == 3:
                add(side + 'SlowBump', values, 1, minimum=0)
                add(side + 'SlowRebound', values, 3, minimum=0)
            else:
                add(side + 'Pressure', values, 1, 'psi', minimum=0)
                add(side + 'Camber', values, 2, '°')
                add(side + 'Toe', values, 3, '°', digits=3)
                add(side + 'Caster', values, 4, '°')
    return fields


def evo_results(path):
    if path.stat().st_size > 20_000_000:
        raise ValueError('Choose an EVO session results file under 20 MB.')
    data = json.loads(path.read_text(encoding='utf-8-sig'))
    if not isinstance(data, dict) or not isinstance(data.get('drivers'), list) or not isinstance(data.get('track'), str):
        raise ValueError('Choose an Assetto Corsa EVO sessionresults.json file.')
    fields = ('position', 'driver_name', 'driver_surname', 'car_name', 'car_class', 'carClass', 'car_number', 'laps', 'best_lap',
              'splits', 'total_time', 'diff_first', 'penalties', 'is_current_driver')
    drivers = [{key: row[key] for key in fields if key in row} for row in data['drivers'] if isinstance(row, dict)]
    match = re.match(r'(\d{6}-\d{4})(?:_|$)', path.name)
    recorded = ''
    if match:
        try:
            recorded = datetime.strptime(match[1], '%y%m%d-%H%M').isoformat()
        except ValueError:
            pass
    version = next((value.strip() for key in ('gameVersion', 'game_version')
                    if isinstance(value := data.get(key), str)
                    and re.fullmatch(r'\d{1,9}(?:\.\d{1,9}){1,5}', value.strip())), '')
    return {'name': path.name, 'track': data['track'], 'layout': data.get('layout', ''),
            'session': data.get('session', ''), 'recorded': recorded, 'drivers': drivers, 'gameVersion': version,
            'fingerprint': hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()}


def evo_file(payload):
    path = Path(payload['path'])
    if path.name.lower().endswith('.sessionresults.json'):
        return evo_results(path)
    if path.suffix.lower() == '.ld':
        sidecar = Path(payload['sidecar']) if payload.get('sidecar') else None
        return evo_native(path, sidecar, payload.get('segment'), payload.get('viewer') is True)
    if path.suffix.lower() == '.zip':
        if path.stat().st_size > 32 * 1024 * 1024:
            raise ValueError('Lap ZIPs must be under 32 MiB.')
        metadata = evo_shared_lap({'archive': path, 'metadataOnly': True})
        return {**metadata, 'name': path.stem, 'singleLapArchive': True, 'intervals': [[0, metadata['duration']]],
                'fingerprint': hashlib.sha256(path.read_bytes()).hexdigest()}
    result = import_evo_lap(payload)
    if 'segment' in payload:
        return result
    channel_names = [chart['name'] for chart in result.pop('charts')]
    return {**result, 'channelNames': channel_names, 'intervals': [[0, result['duration']]],
            'fingerprint': hashlib.sha256(path.read_bytes()).hexdigest()}


def evo_summary(payload):
    requested = set(payload['channels'])
    if payload.get('archive'):
        recording = evo_shared_lap(payload)
    else:
        path = Path(payload['path'])
        if path.suffix.lower() == '.ld':
            sidecar = Path(payload['sidecar']) if payload.get('sidecar') else None
            return evo_native(path, sidecar, viewer=True, summary=requested)
        recording = import_evo_lap(payload)
    return {chart['name']: {'unit': chart['unit'], 'laps': {'0': evo_summary_values(point[1] for point in chart['points'])}}
            for chart in recording['charts'] if chart['name'] in requested}


def evo_shared_lap(payload):
    archive_path = Path(payload['archive'])
    if payload.get('source'):
        result = evo_file({'path': payload['source'], 'sidecar': payload.get('sidecar'),
                           'segment': payload['segment'], 'viewer': True})
        result['driver'] = (payload.get('driver') or '')[:160]
        with zipfile.ZipFile(archive_path, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('evo-lap.json', json.dumps(result, allow_nan=False))
        return {key: result.get(key, '') for key in ('track', 'layout', 'car', 'duration', 'recorded', 'driver')}
    with zipfile.ZipFile(archive_path) as archive:
        entries = archive.infolist()
        if len(entries) != 1 or entries[0].filename != 'evo-lap.json' or entries[0].file_size > 28 * 1024 * 1024:
            raise ValueError('Choose a valid EVO lap archive.')
        result = json.loads(archive.read(entries[0]))
    duration = result.get('duration')
    if type(duration) not in (int, float) or not 0 < duration <= 86400:
        raise ValueError('The EVO lap duration is invalid.')
    for key in ('track', 'layout', 'car', 'recorded', 'driver'):
        if not isinstance(result.get(key, ''), str) or len(result.get(key, '')) > 160:
            raise ValueError('The EVO lap metadata is invalid.')
    charts = result.get('charts')
    if not isinstance(charts, list) or not 1 <= len(charts) <= 256:
        raise ValueError('The EVO lap has invalid channels.')
    for channel in charts:
        name = channel.get('name')
        unit = channel.get('unit')
        points = channel.get('points')
        if (not isinstance(name, str) or not 0 < len(name) <= 50 or name in ('__proto__', 'prototype', 'constructor')
                or not isinstance(unit, str) or len(unit) > 32 or not isinstance(points, list)
                or not 2 <= len(points) <= 5000):
            raise ValueError('The EVO lap has invalid channel data.')
        last = -1
        for time, value in points:
            if (type(time) not in (int, float) or type(value) not in (int, float)
                    or not last < time <= duration + 1e-6 or time < -1e-6 or not math.isfinite(value)):
                raise ValueError('The EVO lap has invalid samples.')
            last = time
    if payload.get('metadataOnly'):
        return {**{key: result.get(key, '') for key in ('track', 'layout', 'car', 'duration', 'recorded', 'driver')},
                'channelNames': [chart['name'] for chart in charts]}
    return result


if __name__ == '__main__':
    try:
        command = sys.argv[1]
        payload = json.loads(sys.stdin.buffer.read())
        result = {'index': index, 'lap': load_lap, 'summary': load_summary_channels, 'results-distance': results_distance, 'practice-corners': practice_corner_times, 'export-lap': export_lap, 'import-comparison-lap': import_comparison_lap, 'import-evo-lap': evo_file, 'evo-summary': evo_summary, 'evo-shared-lap': evo_shared_lap, 'evo-setup-values': evo_setup_values, 'checkpoint-recording': checkpoint_recording, 'event-results-details': event_results_details, 'setup-ranges': recorded_setup_ranges}[command](payload)
        sys.stdout.buffer.write(json.dumps(result, ensure_ascii=True, allow_nan=False,
                                           separators=(',', ':')).encode('ascii'))
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
