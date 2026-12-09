import runpy
import sys
from pathlib import Path

probe = runpy.run_path(str(Path(sys.argv[1]) / 'sim-telemetry-probe.py'))
for game in ('lmu','evo'):
    tracker = probe['LiveLapTracker'](game)
    base = dict(key=('Circuit','Driver','IC',1,1),layout='Circuit',track='Circuit',driver='Driver',
                car='Camaro',carClass='IC',gameVersion='1.5000',valid=True)
    results = []

    def read(number,start,last,best,elapsed,position,captured):
        frame = dict(base,number=number,clock=captured,start=start,last=last,best=best,
                     elapsed=elapsed,position=position,captured=captured)
        result = tracker.update(frame)
        if result:
            results.append((result['timeMs'],result['previousBestMs']))

    # The first PB reaches the best/last fields before the lap counter.
    read(1,0,0,0,20000,.2,20)
    read(1,0,100000,100000,99900,.999,99.9)
    read(2,100,100000,100000,100,.001,100.1)
    read(2,100,100000,100000,200,.002,100.2)
    # A slower lap uses the same binding and advances before updating last time.
    read(2,100,100000,100000,100900,.999,200.9)
    read(3,201,100000,100000,100,.001,201.1)
    read(3,201,101000,100000,200,.002,201.2)
    # The first benchmark can now be genuinely matched.
    read(3,201,101000,100000,99900,.999,300.9)
    read(4,301,101000,100000,100,.001,301.1)
    read(4,301,100000,100000,200,.002,301.2)
    # A faster best also reaches telemetry before the lap counter advances.
    read(4,301,99500,99500,99400,.999,400.4)
    read(5,400.5,99500,99500,100,.001,400.6)
    read(5,400.5,99500,99500,200,.002,400.7)
    assert results == [(100000,0),(101000,100000),(100000,100000),(99500,100000)], (game,results)
    print(game,'passed first PB, slower lap, genuine tie and improvement with out-of-order fields.')
