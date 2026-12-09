import runpy
import struct
import sys
import tempfile
from pathlib import Path

backend = runpy.run_path(str(Path(sys.argv[1]) / 'telemetry.py'))
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    results = folder / 'results'
    results.mkdir()
    for label in ('IC', 'Innovative'):
        result = results / 'session.xml'
        result.write_text(f'''<RaceResults>
          <TimeString>2026/12/09 02:00:00</TimeString><GameVersion>1.5.0</GameVersion>
          <TrackVenue>Circuit de la Sarthe</TrackVenue><TrackCourse>Circuit de la Sarthe</TrackCourse>
          <Practice1><Driver><Name>Sample Driver</Name><VehName>Garage 56</VehName>
          <CarType>Chevrolet Camaro ZL1</CarType><CarClass>{label}</CarClass><Laps>2</Laps>
          <Lap num="2" et="10" s1="37" s2="91" s3="109">237</Lap>
          </Driver></Practice1>
        </RaceResults>''', encoding='utf-8')
        scan = backend['index'](dict(results=str(results), cache=str(folder / 'cache.json'), primaryDriver='Sample Driver'))
        assert not scan['errors'] and not scan['sessions'], scan['errors']
        assert [(record['carClass'], record['laps'][0]['time']) for record in scan['resultRecords']] == [('IC', 237)]
        assert [event['carClass'] for event in scan['resultEvents']] == ['IC']
        detail = backend['event_results_details']({'path': str(result), 'stage': 'Practice1'})
        assert detail['entries'][0]['category'] == 'IC'
print('Results-only indexing and driver classification recognised IC and Innovative.')

assert backend['session_model']('Hendrick Motorsport 2023 #24:LM') == 'Chevrolet Camaro ZL1'
probe = runpy.run_path(str(Path(sys.argv[1]) / 'sim-telemetry-probe.py'))
telemetry = bytearray(800)
telemetry[759] = 2
for car_class in ('ic', 'innovative'):
    for level, expected in ((0, 'Safety Car'), (1, 'Race')):
        telemetry[758] = level
        assert probe['lmu_adjustments'](telemetry, 0, car_class)['Motor map'] == expected
print('Camaro livery and motor map handling passed.')

for car_class in ('ic', 'innovative', 'gt3', 'hypercar'):
    stint = probe['LmuStintRange']()
    for lap_number, (fuel, energy) in enumerate(((121, 0.95), (118, 0.80), (115, 0.70))):
        struct.pack_into('<f', telemetry, 776, energy)
        resource = probe['lmu_virtual_energy'](telemetry, 0, car_class)
        report = stint.update('test-session', lap_number, fuel, resource, True, True)
    if car_class in ('ic', 'innovative'):
        assert report['resource'] == 'fuel' and report['remaining'] == 115
        assert report['lastUsage'] == 3 and report['rangeLaps'] == 115 / 3
    else:
        assert report['resource'] == 'virtual energy' and abs(report['rangeLaps'] - 7) < 1e-5
print('Camaro fuel range and existing Virtual Energy behaviour passed.')
