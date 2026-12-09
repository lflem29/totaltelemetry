"""Check that individual LMU import and cache failures leave the library available."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

import duckdb

index = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'telemetry.py'))['index']


def create_recording(filename, lap_time=90.0, *, end_clock=140.0):
    with duckdb.connect(str(filename)) as connection:
        connection.execute('CREATE TABLE metadata(key VARCHAR, value VARCHAR)')
        connection.executemany('INSERT INTO metadata VALUES (?, ?)', [
            ('RecordingTime', '2026-01-01T00:00:00Z'),
            ('DriverName', 'Test Driver'),
            ('TrackName', 'Test Circuit'),
            ('TrackLayout', 'Short'),
            ('CarName', 'Test Car'),
            ('SessionType', 'Practice'),
        ])
        connection.execute('CREATE TABLE "GPS Time"(value DOUBLE)')
        connection.executemany('INSERT INTO "GPS Time" VALUES (?)', [(0,), (end_clock,)])
        connection.execute('CREATE TABLE Lap(ts DOUBLE, value INTEGER)')
        connection.executemany('INSERT INTO Lap VALUES (?, ?)', [(0, 0), (30, 1), (120, 2)])
        connection.execute('CREATE TABLE "Lap Time"(ts DOUBLE, value DOUBLE)')
        connection.execute('INSERT INTO "Lap Time" VALUES (?, ?)', (120, lap_time))


with TemporaryDirectory() as directory:
    root = Path(directory)
    recordings = root / 'recordings'
    results = root / 'results'
    recordings.mkdir()
    results.mkdir()
    create_recording(recordings / 'healthy.duckdb')
    create_recording(recordings / 'bad-lap-time.duckdb', float('inf'))
    create_recording(recordings / 'bad-clock.duckdb', end_clock=float('nan'))
    (results / 'invalid.xml').write_text('<RaceResults><Practice>', encoding='utf8')

    cache = root / 'index.json'
    staging = cache.with_suffix('.tmp')
    staging.mkdir()
    payload = dict(telemetry=str(recordings), results=str(results), cache=str(cache))
    scanned = index(payload)
    assert not cache.exists()
    sessions = {item['filename']: item for item in scanned['sessions']}
    assert sessions['healthy.duckdb']['best'] == 90.0
    assert sessions['bad-lap-time.duckdb']['best'] is None
    failures = {Path(file['path']).name: file for file in scanned['failedImports']}
    assert set(failures) == {'bad-clock.duckdb', 'invalid.xml'}
    assert failures['bad-clock.duckdb']['kind'] == 'telemetry'
    assert 'GPS clock' in failures['bad-clock.duckdb']['reason']
    assert failures['invalid.xml']['kind'] == 'results'
    assert failures['invalid.xml']['reason']

    staging.rmdir()
    assert index(payload) == scanned
    assert cache.is_file()
    assert index(payload) == scanned

print('LMU index recovered from a non-finite lap time, invalid files and failed cache writes.')
