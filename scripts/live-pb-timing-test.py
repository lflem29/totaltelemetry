import runpy
import sys
from pathlib import Path

probe = runpy.run_path(str(Path(sys.argv[1]) / 'sim-telemetry-probe.py'))
for game in ('lmu','evo'):
    tracker = probe['LiveLapTracker'](game)
    base = dict(scope=('Circuit','Driver','IC',1,1),key=('Circuit','Driver','IC',1,1),layout='Circuit',track='Circuit',driver='Driver',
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

    # Returning to the garage clears the timing samples. The game's lap counter, slot
    # and fastest-time field can all restart when we go back out in the same practice.
    tracker.update(None)
    tracker.update(None)
    base['key'] = ('Circuit','Driver','IC',1,7)
    read(1,461,0,0,20000,.2,481)
    read(1,461,100000,100000,99900,.999,560.9)
    read(2,561,100000,100000,100,.001,561.1)
    read(2,561,100000,100000,200,.002,561.2)
    assert results[-1] == (100000,99500), (game,results)
    assert tracker.session == 1 and tracker.sequence == 5

    tracker.update(None)
    # Restart the same track and session type. The session clock rolls back to zero.
    read(1,0,0,0,20000,.2,20)
    read(1,0,102000,102000,101900,.999,101.9)
    read(2,102,102000,102000,100,.001,102.1)
    read(2,102,102000,102000,200,.002,102.2)
    assert results[-1] == (102000,0), (game,results)
    assert tracker.session == 2 and tracker.sequence == 6
    print(game,'retained the practice best across a pit return and cleared it after a session restart.')
