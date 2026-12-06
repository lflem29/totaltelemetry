"""Read driving state and completed laps from the Windows sim mappings."""
from collections import Counter
import ctypes
from ctypes import wintypes
import json
import math
import struct
import sys
import time
from uuid import uuid4


SIM_EXECUTABLES = {'le mans ultimate.exe': 'lmu', 'assettocorsaevo.exe': 'evo'}


def i32(data, offset):
    return struct.unpack_from('<i', data, offset)[0]


def f64(data, offset):
    return struct.unpack_from('<d', data, offset)[0]


def text(data, offset, size):
    value = data[offset:offset + size].split(b'\0', 1)[0]
    try:
        return value.decode('utf-8').strip()
    except UnicodeDecodeError:
        return value.decode('cp1252', errors='replace').strip()


# LMU_Data layout from the game's SharedMemoryInterface.hpp.
LMU_MAX_VEHICLES = 104
LMU_SCORING = 1632
LMU_SCORING_VEHICLES = LMU_SCORING + 560
LMU_SCORING_VEHICLE_SIZE = 584
LMU_TELEMETRY = 128464
LMU_TELEMETRY_VEHICLES = LMU_TELEMETRY + 4
LMU_TELEMETRY_VEHICLE_SIZE = 1888
LMU_TELEMETRY_CLASS = 826
LMU_READ_SIZE = LMU_TELEMETRY_VEHICLES + (LMU_MAX_VEHICLES - 1) * LMU_TELEMETRY_VEHICLE_SIZE + LMU_TELEMETRY_CLASS + 1
LMU_GAME_VERSION = 64


def lmu_player(data, count):
    telemetry_count, index, has_vehicle = data[LMU_TELEMETRY:LMU_TELEMETRY + 3]
    player_id = None
    if has_vehicle and index < telemetry_count <= LMU_MAX_VEHICLES:
        player_id = i32(data, LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE)
    marked_player = None
    for index in range(count):
        car = LMU_SCORING_VEHICLES + index * LMU_SCORING_VEHICLE_SIZE
        if data[car + 197] == 3:  # Replay.
            continue
        if i32(data, car) == player_id:
            return car
        if data[car + 196] and marked_player is None:
            marked_player = car
    return marked_player


def lmu_state(data):
    location = data[96]
    phase = data[LMU_SCORING + 108]
    count = i32(data, LMU_SCORING + 104)
    if phase > 9 or not 0 <= count <= LMU_MAX_VEHICLES:
        return 'unreadable'
    if phase in (7, 8):
        return 'finished'
    if phase == 9:
        return 'paused'

    # The options location describes the UI. Prefer the scoring realtime flag
    # for driving, with the generic realtime events as a fallback on track.
    entered, exited = struct.unpack_from('<II', data, 32)
    realtime = data[LMU_SCORING + 115] == 1 or (location == 3 and entered > exited)
    if not realtime:
        return 'garage' if count or location == 2 else 'idle'

    car = lmu_player(data, count)
    if car is None:
        return 'waiting-player'
    if data[car + 507]:
        return 'garage'
    if data[car + 198] or data[car + 457] in (2, 3, 4):
        return 'pits'
    return 'driving'


def lmu_lap_sample(data, state):
    if state != 'driving' and (state != 'finished' or data[LMU_SCORING + 115] != 1):
        return None
    count = i32(data, LMU_SCORING + 104)
    if not 0 < count <= LMU_MAX_VEHICLES:
        return None
    car = lmu_player(data, count)
    if car is None or data[car + 197] != 0 or data[car + 198] or data[car + 507]:
        return None
    layout = text(data, LMU_SCORING, 64)
    category = text(data, car + 200, 32)
    count, index, has_vehicle = data[LMU_TELEMETRY:LMU_TELEMETRY + 3]
    if has_vehicle and index < count <= LMU_MAX_VEHICLES:
        telemetry = LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE
        if i32(data, telemetry) == i32(data, car):
            vehicle_class = data[telemetry + LMU_TELEMETRY_CLASS]
            if vehicle_class == 2:
                category = 'LMP2 ELMS'
            elif vehicle_class == 3 and category.casefold() == 'lmp2':
                category = 'LMP2 WEC'
    return lmu_scoring_lap(data, car, layout, category, f64(data, LMU_SCORING + 68))


def lmu_scoring_lap(data, car, layout, category, clock):
    driver = text(data, car + 4, 32)
    start = f64(data, car + 256)
    last = f64(data, car + 168)
    best = f64(data, car + 144)
    if not (layout and driver and category and all(map(math.isfinite, (clock, start, last)))):
        return None
    version = i32(data, LMU_GAME_VERSION)
    return {
        'key': (layout, driver, category, i32(data, LMU_SCORING + 64), i32(data, car)),
        'clock': clock, 'start': start, 'number': struct.unpack_from('<h', data, car + 100)[0],
        'last': round(last * 1000) if 0 < last <= 86400 else 0,
        'best': round(best * 1000) if 0 < best <= 86400 else 0,
        'valid': data[car + 506] == 2, 'layout': layout, 'driver': driver, 'carClass': category,
        # The packed integer uses the same four digits as the XML GameVersion suffix.
        'gameVersion': f'{version // 10000}.{version % 10000:04}' if version >= 10000 else '',
    }


# AC EVO Shared Memory SDK graphics and physics layout.
EVO_GRAPHICS = r'Local\acevo_pmf_graphics'
EVO_PHYSICS = r'Local\acevo_pmf_physics'
EVO_STATIC = r'Local\acevo_pmf_static'
EVO_CAR_LOCATION = 1388
EVO_SESSION_END = 2564
EVO_SERVER_DISCONNECTED = 2583
EVO_DRIVE_BUTTON = 2585
EVO_PIT_BOX = 3119
EVO_PIT_LANE = 3120
EVO_VALID_LAP = 3121
EVO_LAPS = 2384
EVO_CURRENT_LAP = 188
EVO_LAP_POSITION = 1244
EVO_LAST_LAP = 2396
EVO_BEST_LAP = 2400
EVO_TIMING_INVALID = 2849
EVO_DRIVER_NAME = 3020
EVO_DRIVER_SURNAME = 3053
EVO_CAR_MODEL = 3086
EVO_STATIC_TRACK = 136
EVO_STATIC_LAYOUT = 169
EVO_STATIC_ONLINE = 86
EVO_ROSTER = 3940
EVO_ROSTER_SIZE = 60
EVO_PHYSICS_SPEED = 28
EVO_AI_CONTROLLED = 416


def evo_state(data):
    status = i32(data, 4)
    if status == 0:
        return 'idle'
    if status in (1, 3):
        return 'paused'
    if status != 2:
        return 'unreadable'

    focused, player = data[8:24], data[24:40]
    if any(focused) and any(player) and focused != player:
        return 'spectating'
    if i32(data, EVO_SESSION_END) != 0:
        return 'finished'
    location = i32(data, EVO_CAR_LOCATION)
    if data[EVO_PIT_BOX] == 1:
        return 'garage'
    if data[EVO_PIT_LANE] == 1 or location in (1, 2, 3):
        return 'pits'
    if location == 4:
        return 'driving'
    return 'garage' if data[EVO_DRIVE_BUTTON] == 1 else 'waiting-location'


def evo_snapshot(read, last_packet, was_driving):
    graphics = read(EVO_GRAPHICS, EVO_VALID_LAP + 1)
    if graphics is None:
        return 'disconnected', None, None
    state = evo_state(graphics)
    if state not in ('waiting-location', 'garage') or graphics[EVO_PIT_BOX] == 1:
        return state, None, graphics

    # An unassigned car location can leave the Drive button flag as the only
    # UI hint. Look for advancing local physics before relying on that hint.
    try:
        physics = read(EVO_PHYSICS, EVO_AI_CONTROLLED + 4)
    except OSError:
        return state, None, graphics
    if physics is None:
        return state, None, graphics
    packet = i32(physics, 0)
    speed = struct.unpack_from('<f', physics, EVO_PHYSICS_SPEED)[0]
    if (last_packet is not None and packet != last_packet and
            i32(physics, EVO_AI_CONTROLLED) == 0 and math.isfinite(speed) and
            (speed > 1 or (was_driving and state == 'waiting-location'))):
        return 'driving', packet, graphics
    return state, packet, graphics


def evo_lap_sample(read, graphics, state):
    if state not in ('driving', 'finished') or graphics is None or len(graphics) <= EVO_VALID_LAP:
        return None
    try:
        static = read(EVO_STATIC, EVO_STATIC_LAYOUT + 33)
        physics = read(EVO_PHYSICS, EVO_AI_CONTROLLED + 4)
    except OSError:
        return None
    if (static is None or physics is None or i32(physics, EVO_AI_CONTROLLED) != 0 or
            graphics[EVO_PIT_BOX] or graphics[EVO_PIT_LANE]):
        return None
    track = text(static, EVO_STATIC_TRACK, 33)
    layout = text(static, EVO_STATIC_LAYOUT, 33) or track
    car = text(graphics, EVO_CAR_MODEL, 33)
    driver = ' '.join(filter(None, (text(graphics, EVO_DRIVER_NAME, 33),
                                    text(graphics, EVO_DRIVER_SURNAME, 33))))
    if not (track and car and driver):
        return None
    return {
        'key': (track, layout, car, driver, static[69:71], graphics[24:40]),
        'number': i32(graphics, EVO_LAPS), 'last': i32(graphics, EVO_LAST_LAP),
        'best': i32(graphics, EVO_BEST_LAP),
        'elapsed': i32(graphics, EVO_CURRENT_LAP),
        'position': struct.unpack_from('<f', graphics, EVO_LAP_POSITION)[0],
        'captured': time.monotonic(),
        'valid': graphics[EVO_VALID_LAP] == 1 and graphics[EVO_TIMING_INVALID] == 0,
        'track': track, 'layout': layout, 'driver': driver, 'car': car,
    }


def evo_live_presence(read, graphics, state):
    if graphics is None or state in ('disconnected', 'unreadable', 'idle', 'finished') or i32(graphics, 4) not in (2, 3):
        return None
    player = bytes(graphics[24:40])
    if not any(player) or graphics[EVO_SERVER_DISCONNECTED]:
        return None
    try:
        static = read(EVO_STATIC, EVO_STATIC_LAYOUT + 33)
        if static is None or not static[EVO_STATIC_ONLINE]:
            return None
        full = read(EVO_GRAPHICS, EVO_ROSTER + EVO_ROSTER_SIZE * 16)
    except OSError:
        return None
    if (full is None or len(full) != EVO_ROSTER + EVO_ROSTER_SIZE * 16 or full[24:40] != player
            or i32(full, 4) not in (2, 3) or full[EVO_SERVER_DISCONNECTED] or i32(full, EVO_SESSION_END) != 0):
        return None
    roster = {bytes(full[offset:offset + 16]) for offset in range(EVO_ROSTER, len(full), 16)}
    if player not in roster:
        return None
    track = text(static, EVO_STATIC_TRACK, 33)
    version = text(static, 15, 15)
    car = text(full, EVO_CAR_MODEL, 33)
    driver = ' '.join(filter(None, (text(full, EVO_DRIVER_NAME, 33), text(full, EVO_DRIVER_SURNAME, 33))))
    if not (track and version and car and driver):
        return None
    return {
        'player': player.hex(), 'roster': sorted(other.hex() for other in roster if other != player and any(other)),
        'track': track, 'layout': text(static, EVO_STATIC_LAYOUT, 33) or track,
        'driver': driver, 'car': car, 'version': version, 'event': static[69],
        'session': static[70], 'type': i32(static, 32),
    }


def evo_completed_lap(start, sample):
    last = sample['last']
    if last == sample['best'] and (start['best'] <= 0 or start['best'] > last):
        return True
    # EVO publishes validity for the current lap. To accept a slower lap,
    # confirm a fresh completed time against the clock across the timing line.
    before = start['elapsed']
    after = sample['elapsed']
    interval = (sample['captured'] - start['captured']) * 1000
    return (last != start['last'] and 0.90 <= start['position'] <= 1 and 0 <= sample['position'] <= 0.10 and
            0 < before and 0 <= after <= 3500 and 0 < interval <= 3500 and
            abs(last - (before + interval - after)) <= 450)


class LiveLapTracker:
    def __init__(self, game, use_scored_best=False):
        self.game = game
        self.use_scored_best = use_scored_best
        self.previous = None
        self.finished_from = None
        self.session = 0

    def update(self, sample):
        previous, self.previous = self.previous, sample
        if sample is None or sample['number'] < 0:
            self.previous = self.finished_from = None
            return None
        if (previous is None or previous['key'] != sample['key'] or
                sample['number'] < previous['number'] or
                sample.get('clock', 0) < previous.get('clock', 0) - 1):
            self.session += 1
            self.finished_from = None
            return None
        # The lap counter may advance before the times. Check the next snapshot.
        if sample['number'] != previous['number']:
            self.finished_from = previous if sample['number'] == previous['number'] + 1 else None
            return None
        start, self.finished_from = self.finished_from, None
        if start is None or not 0 < sample['last'] <= 86_400_000:
            return None
        last = sample['last']
        # Remote cars can report their game-scored best before lap timing flags settle.
        scored_best = self.use_scored_best and last == sample['best'] and (start['best'] <= 0 or last < start['best'])
        if not scored_best:
            if not start['valid']:
                return None
            if self.game == 'lmu':
                if start['start'] < 0 or abs((sample['start'] - start['start']) * 1000 - last) > 250:
                    return None
            elif not evo_completed_lap(start, sample):
                return None
        return {key: sample[key] for key in ('track', 'layout', 'driver', 'car', 'carClass', 'gameVersion', 'number')
                if key in sample} | {'timeMs': last, 'session': self.session, 'previousBestMs': start['best']}


class LmuOpponentLaps:
    def __init__(self):
        self.scope = self.run = None
        self.clock = 0
        self.cars = {}

    def update(self, data):
        if data is None or not 5 <= data[LMU_SCORING + 108] <= 9:
            self.scope = self.run = None
            self.cars.clear()
            return
        layout = text(data, LMU_SCORING, 64)
        scope = (layout, i32(data, LMU_SCORING + 64), i32(data, LMU_GAME_VERSION))
        clock = f64(data, LMU_SCORING + 68)
        if self.scope != scope or clock < self.clock - 1:
            self.scope = scope
            self.run = str(uuid4())
            self.cars.clear()
        self.clock = clock
        if data[LMU_SCORING + 108] == 9:
            return  # Keep the session's times while paused.
        count = i32(data, LMU_SCORING + 104)
        if not layout or not math.isfinite(clock) or not 0 < count <= LMU_MAX_VEHICLES:
            self.cars.clear()
            return
        telemetry_classes = {}
        telemetry_count = data[LMU_TELEMETRY]
        if telemetry_count <= LMU_MAX_VEHICLES:
            for index in range(telemetry_count):
                row = LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE
                telemetry_classes[i32(data, row)] = data[row + LMU_TELEMETRY_CLASS]
        current = {}
        for index in range(count):
            car = LMU_SCORING_VEHICLES + index * LMU_SCORING_VEHICLE_SIZE
            if data[car + 196] or data[car + 197] != 2:  # Remote human-controlled cars.
                continue
            slot = i32(data, car)
            category = text(data, car + 200, 32)
            if category.casefold() == 'lmp2':
                # Some scoring pages use LMP2 for both specifications.
                category = {2: 'LMP2 ELMS', 3: 'LMP2 WEC'}.get(telemetry_classes.get(slot), '')
            sample = lmu_scoring_lap(data, car, layout, category, clock)
            if sample is None:
                continue
            steam_id = struct.unpack_from('<Q', data, car + 536)[0]
            identity = (slot, steam_id, sample['driver'], category)
            tracker, best = self.cars.get(identity) or (LiveLapTracker('lmu', use_scored_best=True), None)
            lap = tracker.update(sample)
            if lap is not None and (best is None or lap['timeMs'] < best['timeMs']):
                best = {key: lap[key] for key in ('driver', 'carClass', 'timeMs')}
            current[identity] = (tracker, best)
        self.cars = current

    def bests(self):
        names = Counter(' '.join(identity[2].lower().split()) for identity in self.cars)
        return [best for identity, (_, best) in self.cars.items()
                if best is not None and names[' '.join(identity[2].lower().split())] == 1]


def windows_reader():
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenFileMappingW.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_wchar_p]
    kernel.OpenFileMappingW.restype = ctypes.c_void_p
    kernel.MapViewOfFile.argtypes = [
        ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_size_t]
    kernel.MapViewOfFile.restype = ctypes.c_void_p
    kernel.UnmapViewOfFile.argtypes = [ctypes.c_void_p]
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    read_only = 4

    def read(name, size):
        handle = kernel.OpenFileMappingW(read_only, False, name)
        if not handle:
            error = ctypes.get_last_error()
            if error == 2:  # No mapping published in this Windows session.
                return None
            raise ctypes.WinError(error)
        try:
            view = kernel.MapViewOfFile(handle, read_only, 0, 0, size)
            if not view:
                raise ctypes.WinError(ctypes.get_last_error())
            try:
                return ctypes.string_at(view, size)
            finally:
                kernel.UnmapViewOfFile(view)
        finally:
            kernel.CloseHandle(handle)

    return read


def windows_game_processes():
    class ProcessEntry(ctypes.Structure):
        _fields_ = [
            ('dwSize', wintypes.DWORD), ('cntUsage', wintypes.DWORD),
            ('th32ProcessID', wintypes.DWORD), ('th32DefaultHeapID', ctypes.c_size_t),
            ('th32ModuleID', wintypes.DWORD), ('cntThreads', wintypes.DWORD),
            ('th32ParentProcessID', wintypes.DWORD), ('pcPriClassBase', wintypes.LONG),
            ('dwFlags', wintypes.DWORD), ('szExeFile', wintypes.WCHAR * 260),
        ]

    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    for read_entry in (kernel.Process32FirstW, kernel.Process32NextW):
        read_entry.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
        read_entry.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL

    def running():
        snapshot = kernel.CreateToolhelp32Snapshot(0x00000002, 0)  # TH32CS_SNAPPROCESS
        if snapshot == ctypes.c_void_p(-1).value:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            games = set()
            entry = ProcessEntry()
            entry.dwSize = ctypes.sizeof(entry)
            available = kernel.Process32FirstW(snapshot, ctypes.byref(entry))
            while available:
                game = SIM_EXECUTABLES.get(entry.szExeFile.casefold())
                if game is not None:
                    games.add(game)
                available = kernel.Process32NextW(snapshot, ctypes.byref(entry))
            error = ctypes.get_last_error()
            if error != 18:  # ERROR_NO_MORE_FILES
                raise ctypes.WinError(error)
            return games
        finally:
            kernel.CloseHandle(snapshot)

    return running


def main():
    if sys.platform != 'win32':
        return
    read = windows_reader()
    running_games = windows_game_processes()
    previous = {}
    published = {}
    laps = {game: LiveLapTracker(game) for game in ('lmu', 'evo')}
    opponents = LmuOpponentLaps()
    lmu_rivals = None
    evo_packet = None
    evo_presence, evo_scope, evo_run = None, None, None
    running, check_processes_at = None, 0
    while True:
        now = time.monotonic()
        if now >= check_processes_at:
            try:
                running = running_games()
            except OSError:
                running = None  # Read shared memory if Windows could not list the processes.
            check_processes_at = now + 1
        for game in ('lmu', 'evo'):
            sample = None
            data = None
            presence = None
            try:
                if running is not None and game not in running:
                    state = 'closed'
                    if game == 'evo':
                        evo_packet = None
                elif game == 'lmu':
                    data = read('LMU_Data', LMU_READ_SIZE)
                    state = lmu_state(data) if data is not None else 'disconnected'
                    if data is not None:
                        sample = lmu_lap_sample(data, state)
                else:
                    state, evo_packet, graphics = evo_snapshot(read, evo_packet, published.get(game) == 'driving')
                    sample = evo_lap_sample(read, graphics, state)
                    presence = evo_live_presence(read, graphics, state)
            except OSError:
                state = 'unreadable'
                if game == 'evo':
                    evo_packet = None
            if previous.get(game) == state and published.get(game) != state:
                print(json.dumps({'game': game, 'state': state}), flush=True)
                published[game] = state
            previous[game] = state
            if game == 'lmu':
                opponents.update(data)
                snapshot = {'run': opponents.run, 'rivals': opponents.bests()}
                if snapshot != lmu_rivals:
                    lmu_rivals = snapshot
                    print(json.dumps({'game': 'lmu', 'rivalTiming': snapshot}), flush=True)
            else:
                scope = tuple(presence[key] for key in ('player', 'track', 'layout', 'driver', 'car',
                                                       'version', 'event', 'session', 'type')) if presence else None
                if scope != evo_scope:
                    # A changed multiplayer session cannot complete a lap started in the previous one.
                    if scope and evo_scope:
                        laps[game].update(None)
                    evo_scope, evo_run = scope, str(uuid4()) if scope else None
                if presence is not None:
                    presence['run'] = evo_run
                if presence != evo_presence:
                    evo_presence = presence
                    print(json.dumps({'game': 'evo', 'presence': presence}), flush=True)
            lap = laps[game].update(sample)
            if lap is not None:
                if game == 'lmu':
                    lap['lmuLiveRun'] = opponents.run
                    if lap['carClass'].casefold() != 'lmp2':
                        lap['opponentBests'] = lmu_rivals['rivals']
                if game == 'evo' and presence and (lap['driver'], lap['car']) == (presence['driver'], presence['car']):
                    lap['evoLiveRun'] = evo_run
                print(json.dumps({'game': game, 'lap': lap}), flush=True)
        evo = laps['evo'].previous
        crossing_line = evo is not None and (0.90 <= evo['position'] <= 1 or
                                             0 <= evo['elapsed'] <= 2000)
        time.sleep(0.2 if crossing_line else 1)


if __name__ == '__main__':
    main()
