import json
import runpy
import sys
import tempfile
from pathlib import Path

root = Path(sys.argv[1])
module = runpy.run_path(str(root / 'telemetry.py'))
index = module['index']
read_results = module['read_results']
with tempfile.TemporaryDirectory() as temp:
    temp = Path(temp)
    results = temp / 'results'
    results.mkdir()
    timestamp = '2026/10/10 16:00:00'
    track = 'Autodromo Enzo e Dino Ferrari'
    def result(raw_class, category, seconds, seconds1=19.324):
        return (f'<Driver><Name>Sample Driver</Name><VehName>Sample Oreca</VehName><CarType>Oreca 07</CarType>'
                f'<CarClass>{raw_class}</CarClass><Category>{category}</Category><Laps>2</Laps>'
                f'<Lap num="2" et="10" s1="{seconds1}" s2="30.630" s3="44.064">{seconds}</Lap></Driver>')
    rows = f'''
<Practice1>{result('LMP2', 'ELMS 2025, LMP2, Oreca 07', 94.018)}</Practice1>
<Practice2>{result('LMP2', 'WEC 2023, LMP2, Oreca 07', 97.085)}</Practice2>
<Practice3>{result('LMP2', 'LMP2, Oreca 07', 92.0)}</Practice3>
<Practice4>{result('LMP2 WEC', 'ELMS 2025, LMP2, Oreca 07', 100.0)}</Practice4>
<Practice5>{result('LMP2', 'ELMS 2025, WEC 2023, LMP2', 93.0)}</Practice5>
'''
    xml = (f'<RaceResults><TimeString>{timestamp}</TimeString><TrackVenue>{track}</TrackVenue>'
           f'<TrackCourse>{track}</TrackCourse><TrackEvent>ELMS</TrackEvent><TrackLength>4909</TrackLength>'
           f'<GameVersion>1.4.2</GameVersion>{rows}</RaceResults>')
    path = results / 'session.xml'
    path.write_text(xml)
    cache_path = temp / 'cache.json'
    old_result = read_results(path)
    for driver in old_result['drivers']:
        driver.pop('carCategory')
    cache_path.write_text(json.dumps({str(path):{'data':old_result,'stamp':module['index_file_stamp'](path.stat())}}))
    payload = dict(results=str(results),cache=str(cache_path),primaryDriver='Sample Driver')
    output = index(payload)
    assert not output['errors'], output['errors']
    assert not output['sessions']
    records = {r['lmp2Variant']:r['laps'][0]['time'] for r in output['resultRecords']}
    assert records == {'ELMS':94.018,'WEC':97.085}, records
    events = {r['session']:r['lmp2Variant'] for r in output['resultEvents']}
    assert events == {'Practice1':'ELMS','Practice2':'WEC','Practice3':'','Practice4':'WEC','Practice5':''}, events
    detail = module['event_results_details'](dict(path=str(path),stage='Practice1'))
    assert detail['entries'][0]['lmp2Variant'] == 'ELMS'

    telemetry = temp / 'telemetry'
    telemetry.mkdir()
    recording = telemetry / 'sample.duckdb'
    recording.touch()
    stub = dict(path=str(recording),filename=recording.name,recorded='2026-10-10T06:00:00Z',
        driver='Sample Driver',track=track,trackName=track,trackLayout=track,trackLayoutVersion='',gameVersion='1.4.2',
        car='Sample Oreca',carClass='LMP2 WEC',session='Practice1',
        laps=[dict(id=1,number=2,kind='complete',start=10,end=104.018,time=94.018,sectors=[19.324,30.630,44.064],validity='unconfirmed')])
    index.__globals__['inspect'] = lambda _path: stub
    indexed = index({**payload,'telemetry':str(telemetry)})
    assert [(r['lmp2Variant'],r['best']) for r in indexed['sessions']] == [('ELMS',94.018)]
    assert {r['lmp2Variant']:r['laps'][0]['time'] for r in indexed['resultRecords']} == records
    assert {r['session']:r['lmp2Variant'] for r in indexed['resultEvents']} == events
    print(root.name, 'classified the Results with an empty telemetry folder, rebuilt the old XML cache, and ignored contradictory recording class metadata.')
