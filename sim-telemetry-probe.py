"""Read driving state and completed laps from the Windows sim mappings."""
from collections import Counter
import ctypes
from ctypes import wintypes
from datetime import date
import json
import math
import ntpath
import struct
from statistics import median
import sys
import threading
import time
from uuid import UUID, uuid4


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
LMU_HYPERCAR_CLASS = 0
LMU_BATTERY_CHARGE = 704
LMU_BOOST_MOTOR_STATE = 744
LMU_WHEELS = 848
LMU_WHEEL_SIZE = 260
LMU_WHEEL_FLAT = 177
LMU_WHEEL_DETACHED = 178
LMU_READ_SIZE = (LMU_TELEMETRY_VEHICLES + (LMU_MAX_VEHICLES - 1) * LMU_TELEMETRY_VEHICLE_SIZE +
                 LMU_WHEELS + 3 * LMU_WHEEL_SIZE + LMU_WHEEL_DETACHED + 1)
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
    sample = lmu_scoring_lap(data, car, layout, lmu_car_class(data, car), f64(data, LMU_SCORING + 68))
    if sample is not None:
        first, second, lap = (f64(data, car + offset) for offset in (152, 160, 168))
        if 0 < first < second < lap:
            sample['sectors'] = (first, second - first, lap - second)
    return sample


def lmu_car_class(data, car):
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
    return category


def lmu_scoring_lap(data, car, layout, category, clock):
    driver = text(data, car + 4, 32)
    start = f64(data, car + 256)
    last = f64(data, car + 168)
    best = f64(data, car + 144)
    if not (layout and driver and category and all(map(math.isfinite, (clock, start, last)))):
        return None
    version = i32(data, LMU_GAME_VERSION)
    scope = (layout, driver, category, i32(data, LMU_SCORING + 64), version)
    return {
        'scope': scope, 'key': (*scope, i32(data, car)),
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
EVO_PHYSICS_BRAKE_BIAS = 564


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
        # A seated player can still adjust the car while stopped in their pit box.
        return 'pits' if any(player) and not data[EVO_DRIVE_BUTTON] else 'garage'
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


def evo_session_clock(graphics):
    elapsed = text(graphics, 2834, 15).split(':')
    if len(elapsed) in (2, 3) and all(part.isdigit() for part in elapsed):
        return sum(int(part) * 60 ** i for i, part in enumerate(reversed(elapsed)))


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
    scope = (track, layout, car, driver, static[69:71], i32(static, 32))
    return {
        'scope': scope, 'key': (*scope, graphics[24:40]),
        'clock': evo_session_clock(graphics),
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


def evo_completed_lap(start, sample, previous_best):
    last = sample['last']
    if last == sample['best'] and (previous_best <= 0 or previous_best > last):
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
        self.session = 0
        self.sequence = 0
        self.reset_session()

    def reset_session(self):
        self.scope = self.clock = None
        self.previous = self.finished_from = None
        self.lap_best = self.session_best = self.observed_best = 0
        self.observed_best_date = None

    def remember_session_best(self, best):
        if 0 < best <= 86_400_000:
            self.session_best = min(self.session_best or best, best)

    def update(self, sample):
        if sample is None or sample['number'] < 0:
            # Pit and garage samples cannot finish an on-track lap, but the session continues.
            self.previous = self.finished_from = None
            return None
        scope = sample.get('scope', sample['key'])
        clock = sample.get('clock')
        if (self.scope != scope or
                clock is not None and self.clock is not None and clock < self.clock - 1):
            self.reset_session()
            self.scope = scope
            self.session += 1
        if clock is not None:
            self.clock = clock
        previous, self.previous = self.previous, sample
        if (previous is None or previous['key'] != sample['key'] or
                sample['number'] < previous['number']):
            self.finished_from = None
            self.lap_best = sample['best']
            self.remember_session_best(self.lap_best)
            return None
        # Keep the game's lap-start time separate from the session's benchmark.
        # A stint restart can reset the game's best, and these fields can update in either order.
        if sample['number'] != previous['number']:
            self.finished_from = ((previous, self.lap_best, self.session_best)
                                  if sample['number'] == previous['number'] + 1 else None)
            self.lap_best = sample['best']
            self.remember_session_best(self.lap_best)
            return None
        finished, self.finished_from = self.finished_from, None
        if finished is None:
            return None
        start, previous_scored_best, previous_best = finished
        self.lap_best = sample['best']
        self.remember_session_best(self.lap_best)
        last = sample['last']
        if not 0 < last <= 86_400_000:
            return None
        # Remote cars can report their game-scored best before lap timing flags settle.
        scored_best = (self.use_scored_best and last == sample['best'] and
                       (previous_scored_best <= 0 or last < previous_scored_best))
        if not scored_best:
            if not start['valid']:
                return None
            if self.game == 'lmu':
                if start['start'] < 0 or abs((sample['start'] - start['start']) * 1000 - last) > 250:
                    return None
            elif not evo_completed_lap(start, sample, previous_scored_best):
                return None
        previous_observed = self.observed_best
        previous_observed_date = self.observed_best_date
        if previous_observed == 0 or last < previous_observed:
            self.observed_best = last
            self.observed_best_date = date.today().isoformat() if self.game == 'evo' else None
        self.remember_session_best(last)
        self.sequence += 1
        return {key: sample[key] for key in ('track', 'layout', 'driver', 'car', 'carClass', 'gameVersion', 'number', 'sectors')
                if key in sample} | {'timeMs': last, 'session': self.session, 'sequence': self.sequence,
                                    'previousBestMs': previous_best, 'previousObservedBestMs': previous_observed,
                                    'previousObservedBestDate': previous_observed_date}


class LmuOpponentLaps:
    def __init__(self):
        self.scope = self.run = None
        self.clock = 0
        self.cars = {}

    def update(self, data):
        if data is None:
            self.scope = self.run = None
            self.cars.clear()
            return
        phase = data[LMU_SCORING + 108]
        layout = text(data, LMU_SCORING, 64)
        clock = f64(data, LMU_SCORING + 68)
        count = i32(data, LMU_SCORING + 104)
        if not layout or not math.isfinite(clock) or not 5 <= phase <= 9 or not 0 < count <= LMU_MAX_VEHICLES:
            for tracker, _ in self.cars.values():
                tracker.update(None)
            return  # Scoring can briefly disappear when returning to the garage.
        scope = (layout, i32(data, LMU_SCORING + 64), i32(data, LMU_GAME_VERSION))
        if self.scope != scope or clock < self.clock - 1:
            self.scope = scope
            self.run = str(uuid4())
            self.cars.clear()
        self.clock = clock
        if phase == 9:
            return  # Keep the session's times while paused.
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


def pov_button(angle):
    # Reserve inputs 33–40 for eight directions, clockwise from north.
    return 33 + ((angle + 2250) // 4500) % 8 if 0 <= angle < 36000 else None


def windows_foreground_game():
    user = ctypes.WinDLL('user32', use_last_error=True)
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    user.GetForegroundWindow.argtypes = []
    user.GetForegroundWindow.restype = wintypes.HWND
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.GetWindowThreadProcessId.restype = wintypes.DWORD
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                 ctypes.POINTER(wintypes.DWORD)]
    kernel.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    last_window, game, retry_at = None, None, 0

    def read():
        nonlocal last_window, game, retry_at
        window = user.GetForegroundWindow()
        now = time.monotonic()
        if window == last_window and (not retry_at or now < retry_at):
            return game
        last_window, game, retry_at = window, None, 0
        if not window:
            return None
        # The foreground window can appear before Windows exposes its process.
        retry_at = now + .25
        pid = wintypes.DWORD()
        if not user.GetWindowThreadProcessId(window, ctypes.byref(pid)):
            return None
        process = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not process:
            return None
        try:
            path = ctypes.create_unicode_buffer(32768)
            size = wintypes.DWORD(len(path))
            if kernel.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size)):
                game = SIM_EXECUTABLES.get(ntpath.basename(path.value).casefold())
                retry_at = 0
            return game
        finally:
            kernel.CloseHandle(process)

    return read


DIRECTINPUT_BUTTONS = 128
DIRECTINPUT_HATS = 4


def directinput_button(offset, value):
    hat_bytes = DIRECTINPUT_HATS * 4
    if hat_bytes <= offset < hat_bytes + DIRECTINPUT_BUTTONS:
        return offset - hat_bytes + 1 if value & 0x80 else None
    if 0 <= offset < hat_bytes and offset % 4 == 0:
        direction = pov_button(value)
        if direction is not None:
            return DIRECTINPUT_BUTTONS + 1 + offset // 4 * 8 + direction - 33
    return None


class DirectInputControllers:
    """Read buffered button and hat events from Windows game controllers."""
    def __init__(self):
        class DeviceInstance(ctypes.Structure):
            _fields_ = [('size', wintypes.DWORD), ('instance', ctypes.c_ubyte * 16),
                        ('product', ctypes.c_ubyte * 16), ('type', wintypes.DWORD),
                        ('name', wintypes.WCHAR * 260), ('product_name', wintypes.WCHAR * 260),
                        ('force_feedback', ctypes.c_ubyte * 16), ('usage_page', wintypes.WORD),
                        ('usage', wintypes.WORD)]

        class ObjectFormat(ctypes.Structure):
            _fields_ = [('guid', ctypes.c_void_p), ('offset', wintypes.DWORD),
                        ('type', wintypes.DWORD), ('flags', wintypes.DWORD)]

        class DataFormat(ctypes.Structure):
            _fields_ = [('size', wintypes.DWORD), ('object_size', wintypes.DWORD),
                        ('flags', wintypes.DWORD), ('data_size', wintypes.DWORD),
                        ('count', wintypes.DWORD), ('objects', ctypes.POINTER(ObjectFormat))]

        class Event(ctypes.Structure):
            _fields_ = [(key, wintypes.DWORD) for key in ('offset', 'value', 'time', 'sequence')] + [
                ('application_data', ctypes.c_size_t)]

        class Message(wintypes.MSG):
            _fields_ = [('private', wintypes.DWORD)]

        self.enum_callback = ctypes.WINFUNCTYPE(wintypes.BOOL, ctypes.POINTER(DeviceInstance), ctypes.c_void_p)
        self.devices = {}
        self.input = ctypes.c_void_p()
        self.events = (Event * 64)()
        self.message = Message()
        self.state_size = DIRECTINPUT_HATS * 4 + DIRECTINPUT_BUTTONS
        self.state = (ctypes.c_ubyte * self.state_size)()
        # DIDFT_OPTIONAL | DIDFT_ANYINSTANCE, with POVs followed by the button bytes.
        flags = 0x80ffff00
        formats = [ObjectFormat(None, i * 4, flags | 0x10, 0) for i in range(DIRECTINPUT_HATS)]
        formats.extend(ObjectFormat(None, DIRECTINPUT_HATS * 4 + i, flags | 0x0c, 0)
                       for i in range(DIRECTINPUT_BUTTONS))
        self.formats = (ObjectFormat * len(formats))(*formats)
        self.format = DataFormat(ctypes.sizeof(DataFormat), ctypes.sizeof(ObjectFormat),
                                 1, self.state_size, len(formats), self.formats)

        kernel = ctypes.WinDLL('kernel32')
        kernel.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
        kernel.GetModuleHandleW.restype = wintypes.HMODULE
        instance = kernel.GetModuleHandleW(None)
        direct_input = ctypes.WinDLL('dinput8')
        direct_input.DirectInput8Create.argtypes = [wintypes.HINSTANCE, wintypes.DWORD,
                                                   ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
        direct_input.DirectInput8Create.restype = ctypes.c_int32
        interface = (ctypes.c_ubyte * 16).from_buffer_copy(UUID('bf798031-483a-4da2-aa99-5d64ed369700').bytes_le)
        if direct_input.DirectInput8Create(instance, 0x0800, interface, ctypes.byref(self.input), None) < 0:
            raise OSError('DirectInput could not be initialized')

        self.user = ctypes.WinDLL('user32')
        self.user.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR,
                                             wintypes.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                             wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, ctypes.c_void_p]
        self.user.CreateWindowExW.restype = wintypes.HWND
        self.user.PeekMessageW.argtypes = [ctypes.POINTER(Message), wintypes.HWND, wintypes.UINT,
                                          wintypes.UINT, wintypes.UINT]
        self.user.DispatchMessageW.argtypes = [ctypes.POINTER(Message)]
        self.user.DispatchMessageW.restype = ctypes.c_ssize_t
        self.window = self.user.CreateWindowExW(0, 'STATIC', '', 0x80000000, 0, 0, 0, 0,
                                              None, None, instance, None)
        if not self.window:
            self.method(self.input, 2)()  # Release
            raise OSError('DirectInput requires a window')

    @staticmethod
    def method(handle, index, *arguments):
        table = ctypes.cast(handle, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
        function = ctypes.WINFUNCTYPE(ctypes.c_int32, ctypes.c_void_p, *arguments)(table[index])
        return lambda *values: function(handle, *values)

    def scan(self):
        attached = {}

        @self.enum_callback
        def device_found(pointer, _context):
            instance = pointer.contents
            device = 'directinput:' + bytes(instance.instance).hex()
            name = (instance.name.strip() or instance.product_name.strip() or 'Controller')[:32]
            attached[device] = (name, bytes(instance.instance))
            return True

        enum_devices = self.method(self.input, 4, wintypes.DWORD, self.enum_callback, ctypes.c_void_p, wintypes.DWORD)
        if enum_devices(4, device_found, None, 1) < 0:  # DI8DEVCLASS_GAMECTRL, DIEDFL_ATTACHEDONLY
            return
        for device in self.devices.keys() - attached.keys():
            handle, *_ = self.devices.pop(device)
            self.method(handle, 8)()  # Unacquire
            self.method(handle, 2)()  # Release
        for device, (name, guid) in attached.items():
            if device not in self.devices:
                self.open(device, name, guid)

    def open(self, device, name, guid):
        handle = ctypes.c_void_p()
        instance = (ctypes.c_ubyte * 16).from_buffer_copy(guid)
        create = self.method(self.input, 3, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p)
        if create(instance, ctypes.byref(handle), None) < 0:
            return
        set_format = self.method(handle, 11, ctypes.c_void_p)
        set_cooperative_level = self.method(handle, 13, wintypes.HWND, wintypes.DWORD)
        set_property = self.method(handle, 6, ctypes.c_void_p, ctypes.c_void_p)
        buffer_size = (wintypes.DWORD * 5)(20, 16, 0, 0, len(self.events))  # DIPROPDWORD
        if (set_format(ctypes.byref(self.format)) < 0 or
                set_cooperative_level(self.window, 0x0a) < 0 or  # DISCL_BACKGROUND | DISCL_NONEXCLUSIVE
                set_property(1, buffer_size) < 0):  # DIPROP_BUFFERSIZE
            self.method(handle, 2)()
            return
        acquire = self.method(handle, 7)
        acquire()
        poll = self.method(handle, 25)
        read = self.method(handle, 10, wintypes.DWORD, ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD), wintypes.DWORD)
        read_state = self.method(handle, 9, wintypes.DWORD, ctypes.c_void_p)
        self.devices[device] = (handle, name, acquire, poll, read, read_state, {})

    def reset_button_state(self, read_state, previous):
        previous.clear()
        if read_state(self.state_size, self.state) < 0:
            return
        hat_bytes = DIRECTINPUT_HATS * 4
        for offset in range(0, hat_bytes, 4):
            button = directinput_button(offset, int.from_bytes(self.state[offset:offset + 4], 'little'))
            if button is not None:
                previous[offset] = button
        for offset in range(hat_bytes, self.state_size):
            button = directinput_button(offset, self.state[offset])
            if button is not None:
                previous[offset] = button

    def inputs(self):
        while self.user.PeekMessageW(ctypes.byref(self.message), self.window, 0, 0, 1):
            self.user.DispatchMessageW(ctypes.byref(self.message))
        for device, (_, name, acquire, poll, read, read_state, previous) in self.devices.items():
            poll()
            count = wintypes.DWORD(len(self.events))
            result = read(ctypes.sizeof(self.events._type_), self.events, ctypes.byref(count), 0)
            if result < 0:
                previous.clear()
                if acquire() >= 0:
                    poll()
                    self.reset_button_state(read_state, previous)
                continue
            for event in self.events[:count.value]:
                button = directinput_button(event.offset, event.value)
                if button is None:
                    previous.pop(event.offset, None)
                elif previous.get(event.offset) != button:
                    previous[event.offset] = button
                    yield {'device': device, 'name': name, 'button': button}
            if result == 1:  # DI_BUFFEROVERFLOW
                # A lost release can leave the next press looking like a duplicate.
                self.reset_button_state(read_state, previous)


def controller_buttons():
    """Read button edges from Windows joystick devices, including wheels and gamepads."""
    class JoyInfo(ctypes.Structure):
        _fields_ = [(field, wintypes.DWORD) for field in (
            'size', 'flags', 'x', 'y', 'z', 'r', 'u', 'v', 'buttons', 'button',
            'pov', 'reserved1', 'reserved2')]

    class JoyCaps(ctypes.Structure):
        _fields_ = [('manufacturer', wintypes.WORD), ('product', wintypes.WORD),
                    ('name', wintypes.WCHAR * 32), ('capabilities', wintypes.UINT * 19),
                    ('registry_key', wintypes.WCHAR * 32), ('driver', wintypes.WCHAR * 260)]

    winmm = ctypes.WinDLL('winmm')
    winmm.joyGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(JoyCaps), wintypes.UINT]
    winmm.joyGetPosEx.argtypes = [wintypes.UINT, ctypes.POINTER(JoyInfo)]
    devices = {}
    previous = {}
    next_scan = 0
    try:
        direct_input = DirectInputControllers()
    except OSError:
        direct_input = None
    reported_devices = None
    foreground_game = windows_foreground_game()
    last_game = object()
    while True:
        game = foreground_game()
        if game != last_game:
            print(json.dumps({'foregroundGame': game}), flush=True)
            last_game = game
        now = time.monotonic()
        if now >= next_scan:
            found = {}
            for slot in range(winmm.joyGetNumDevs()):
                caps = JoyCaps()
                if winmm.joyGetDevCapsW(slot, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
                    name = caps.name.strip() or 'Controller'
                    found[slot] = (f'{slot}:{caps.manufacturer}:{caps.product}:{name}', name, caps.capabilities[15])
            devices = found
            previous = {slot: value for slot, value in previous.items()
                        if slot in devices and devices[slot][0] == value[0]}
            if direct_input is not None:
                direct_input.scan()
            choices = [{'device': device, 'name': details[1]}
                       for device, details in direct_input.devices.items()] if direct_input else []
            if choices != reported_devices:
                print(json.dumps({'controllerDevices': choices}), flush=True)
                reported_devices = choices
            next_scan = now + 1
        for slot, (device, name, capabilities) in devices.items():
            flags = 0x80  # JOY_RETURNBUTTONS
            if capabilities & 0x10:  # JOYCAPS_HASPOV
                flags |= 0x200 if capabilities & 0x40 else 0x40  # JOY_RETURNPOVCTS / JOY_RETURNPOV
            info = JoyInfo(size=ctypes.sizeof(JoyInfo), flags=flags, pov=0xffff)
            if winmm.joyGetPosEx(slot, ctypes.byref(info)):
                previous.pop(slot, None)
                continue
            prior = previous.get(slot)
            direction = pov_button(info.pov)
            previous[slot] = (device, info.buttons, direction)
            if prior is None:
                continue  # A held button on connection is not a new press.
            pressed = info.buttons & ~prior[1]
            while pressed:
                bit = pressed & -pressed
                print(json.dumps({'device': device, 'name': name, 'button': bit.bit_length()}), flush=True)
                pressed ^= bit
            if direction is not None and direction != prior[2]:
                print(json.dumps({'device': device, 'name': name, 'button': direction}), flush=True)
        if direct_input is not None:
            for press in direct_input.inputs():
                print(json.dumps(press), flush=True)
        time.sleep(0.014)


def lmu_virtual_energy(data, row, car_class):
    if car_class in ('ic', 'innovative'):
        return None
    return measured(struct.unpack_from('<f', data, row + 776)[0], 0, 1)


class LmuStintRange:
    def __init__(self):
        self.scope = self.number = self.start = None
        self.used = []
        self.ve = False
        self.last_used = None

    def update(self, scope, number, fuel, energy, driving, valid):
        if self.scope != scope:
            self.__init__()
            self.scope = scope
        if energy is not None and 0 < energy <= 1 and not self.ve:
            self.ve = True
            self.start = None
            self.used.clear()
            self.last_used = None
        remaining = energy if self.ve else fuel
        if not driving or remaining is None:
            self.number = self.start = None
        elif self.number is not None and number != self.number:
            if number == self.number + 1:
                self.last_used = None
                if self.start is not None and self.start > remaining:
                    self.last_used = self.start - remaining
                    self.used = (self.used + [self.last_used])[-3:]
                self.start = remaining
            else:
                self.start = None
            self.number = number
        elif self.number is None:
            self.number = number
        if self.start is not None and (not valid or remaining is None or remaining > self.start):
            self.start = None
        return {'resource': 'virtual energy' if self.ve else 'fuel',
                'remaining': remaining, 'lastUsage': self.last_used,
                'rangeLaps': remaining / median(self.used) if remaining is not None and self.used else None}


class LmuRaceUsage:
    """Compare completed laps using fresh, per-car telemetry from LMU."""
    def __init__(self):
        self.scope = None
        self.clock = 0
        self.cars = {}

    def update(self, data, player, count, clock):
        scoring = LMU_SCORING
        session = i32(data, scoring + 64)
        if session < 10 or not math.isfinite(clock):
            self.__init__()
            return {}
        scope = (text(data, scoring, 64), session, i32(data, LMU_GAME_VERSION))
        if scope != self.scope or clock < self.clock:
            self.cars.clear()
        self.scope, self.clock = scope, clock

        telemetry_count = data[LMU_TELEMETRY]
        telemetry = {}
        if 0 < telemetry_count <= LMU_MAX_VEHICLES:
            for index in range(telemetry_count):
                row = LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE
                if abs(f64(data, row + 12) - clock) <= 3:
                    telemetry[i32(data, row)] = row
        ranked = []
        current = {}
        for index in range(count):
            car = LMU_SCORING_VEHICLES + index * LMU_SCORING_VEHICLE_SIZE
            position = data[car + 199]
            if not 0 < position <= count or data[car + 197] > 2:
                continue
            slot = i32(data, car)
            row = telemetry.get(slot)
            category = text(data, car + 200, 32).casefold()
            if category == 'lmp2' and row is not None:
                category = {2: 'lmp2 elms', 3: 'lmp2 wec'}.get(data[row + LMU_TELEMETRY_CLASS], 'lmp2')
            ranked.append((position, car, category))
            if row is None:
                continue
            capacity = measured(f64(data, row + 608), 0.01, 1000)
            fuel = measured(f64(data, row + 524), 0, capacity) if capacity is not None else None
            energy = lmu_virtual_energy(data, row, category)
            identity = (slot, text(data, car + 4, 32), text(data, car + 36, 64), category)
            tracker, last_clock = self.cars.get(identity, (None, None))
            if tracker is None or clock - last_clock > 3:
                tracker = LmuStintRange()
            on_track = not data[car + 198] and data[car + 457] not in (2, 3, 4)
            lap = struct.unpack_from('<h', data, car + 100)[0]
            if on_track and lap >= 0:
                tracker.update(identity, lap, fuel, energy, True, data[car + 506] == 2)
                current[identity] = (tracker, clock)
        self.cars = current

        ranked.sort()
        player_category = next((category for _, car, category in ranked if car == player), '')
        if not player_category or player_category == 'lmp2':
            return {}
        # An unresolved LMP2 may be the adjacent car in either LMP2 class.
        categories = {player_category}
        if player_category in ('lmp2 elms', 'lmp2 wec'):
            categories.add('lmp2')
        order = [(car, category) for _, car, category in ranked if category in categories]
        player_rank = order.index((player, player_category))
        by_slot = {identity[0]: tracker for identity, (tracker, _) in current.items()}
        own = by_slot.get(i32(data, player))
        result = {}
        targets = (
            ('leader', order[0]),
            ('ahead', order[max(0, player_rank - 1)]),
            ('behind', order[min(len(order) - 1, player_rank + 1)]),
        )
        for key, (target, category) in targets:
            if category != player_category:
                continue
            if target == player:
                result[key] = 'last' if key == 'behind' else 'leading'
                continue
            comparison = self.gap(data, ranked, player, target) if key != 'leader' else {}
            other = by_slot.get(i32(data, target))
            if own and other and own.last_used is not None and other.last_used is not None and own.ve == other.ve:
                comparison.update(ownUsage=own.last_used, rivalUsage=other.last_used,
                                  resource='virtual energy' if own.ve else 'fuel')
            if comparison:
                result[key] = comparison
        return result

    @staticmethod
    def gap(data, ranked, player, target):
        # Scoring gaps are to the next car overall. Add each intervening gap
        # so that the timing and usage both refer to the same class rival.
        first, last = sorted((data[player + 199], data[target + 199]))
        between = [(position, car) for position, car, _ in ranked if first < position <= last]
        if [position for position, _ in between] != list(range(first + 1, last + 1)):
            return {}
        laps = [i32(data, car + 240) for _, car in between]
        if any(value < 0 for value in laps):
            return {}
        if sum(laps):
            return {'gapLaps': sum(laps)}
        seconds = [measured(f64(data, car + 232), 0.001, 86400) for _, car in between]
        return {'gapSeconds': sum(seconds)} if all(value is not None for value in seconds) else {}


def measured(value, low, high):
    return value if math.isfinite(value) and low <= value <= high else None


WHEEL_CORNERS = ('front left', 'front right', 'rear left', 'rear right')


def lmu_damage_report(data, telem):
    # LMU stores the eight dent zones clockwise from front centre towards the left.
    areas = (('front splitter', (7, 0, 1)), ('rear splitter', (3, 4, 5)),
             ('left side', (2,)), ('right side', (6,)))
    dents = data[telem + 544:telem + 552]
    overheating, detached = data[telem + 541:telem + 543]
    flat_tyres, detached_wheels = [], []
    if len(dents) != 8 or any(level > 2 for level in dents) or max(overheating, detached) > 1:
        return None
    for index, corner in enumerate(WHEEL_CORNERS):
        start = telem + LMU_WHEELS + index * LMU_WHEEL_SIZE
        flags = data[start + LMU_WHEEL_FLAT:start + LMU_WHEEL_DETACHED + 1]
        if len(flags) != 2 or any(flag > 1 for flag in flags):
            return None
        flat, wheel_detached = flags
        if wheel_detached:
            detached_wheels.append(corner)
        elif flat:
            flat_tyres.append(corner)
    return {'zones': [{'location': area, 'level': level} for area, indices in areas
                      if (level := max(dents[index] for index in indices))],
            'overheating': bool(overheating), 'rearWingDetached': bool(detached),
            'detachedWheels': detached_wheels, 'flatTyres': flat_tyres}


def evo_damage_report(graphics):
    # SMEvoDamageState contains five body zones followed by four suspension corners.
    areas = ('front splitter', 'rear splitter', 'left side', 'right side', 'centre',
             *(corner + ' suspension' for corner in WHEEL_CORNERS))
    levels = struct.unpack_from('<9f', graphics, 1260)
    if any(not 0 <= level <= 1 for level in levels):
        return None
    return {'zones': [{'location': area, 'percent': max(1, round(level * 100))}
                      for area, level in zip(areas, levels) if level > 0]}


class BrakingTemperatures:
    """Retain peaks measured through the release of the most recent heavy braking event."""
    def __init__(self):
        self.peaks = self.last = self.release_at = self.previous = None

    def sample(self, now, reading):
        if reading is None:
            self.__init__()
            return
        pedal, front, rear = reading
        spike = self.previous is not None and pedal >= 0.15 and max(
            front - self.previous[0], rear - self.previous[1]) >= 15
        self.previous = (front, rear)
        if self.peaks is None:
            if pedal >= 0.5 or spike:
                self.peaks = (front, rear)
            return
        self.peaks = (max(front, self.peaks[0]), max(rear, self.peaks[1]))
        if pedal >= 0.1:
            self.release_at = None
        elif self.release_at is None:
            self.release_at = now
        elif now - self.release_at >= 0.5:
            self.last = {'front': self.peaks[0], 'rear': self.peaks[1], 'zone': now}
            self.peaks = self.release_at = None


def lmu_brake_sample(data):
    if data is None:
        return None
    count, index, present = data[LMU_TELEMETRY:LMU_TELEMETRY + 3]
    if not present or not index < count <= LMU_MAX_VEHICLES:
        return None
    row = LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE
    # The live wheel fields use Kelvin, unlike the recorded brake temperature channels.
    values = [f64(data, row + LMU_WHEELS + i * LMU_WHEEL_SIZE + 24) - 273.15 for i in range(4)]
    pedal = f64(data, row + 396)
    if measured(pedal, 0, 1) is None or any(measured(t, -50, 1800) is None for t in values):
        return None
    return pedal, max(values[:2]), max(values[2:])


def evo_brake_sample(graphics):
    if graphics is None or not any(graphics[24:40]):
        return None
    # SPageFileGraphicEvo tyre blocks, each with brake_temperature_c at offset 16.
    values = [struct.unpack_from('<f', graphics, 236 + i * 256)[0] for i in range(4)]
    pedal = struct.unpack_from('<f', graphics, 80)[0]
    if measured(pedal, 0, 1) is None or any(measured(t, -50, 1800) is None for t in values) or not any(values):
        return None
    return pedal, max(values[:2]), max(values[2:])


def lmu_adjustments(data, telem, car_class=''):
    # Each level byte is followed by its car-specific maximum.
    names = ('T C one', 'T C three, slip', 'T C two, cut', 'A B S', 'Motor map',
             'Brake migration', 'Front anti-roll bar', 'Rear anti-roll bar')
    levels = data[telem + 750:telem + 766]
    result = {name: str(level) for name, level, maximum in zip(names, levels[::2], levels[1::2])
              if 0 < maximum < 255 and level <= maximum}
    motor_map = result.get('Motor map')
    if (car_class.partition(' ')[0] in ('gt3', 'lmgt3', 'lmp2', 'lmp3', 'ic', 'innovative')
            and levels[9] in (1, 2) and motor_map in ('0', '1')):
        result['Motor map'] = 'Race' if motor_map == '1' else 'Safety Car'
    rear_bias = measured(f64(data, telem + 664), 0.01, 0.99)
    if rear_bias is not None:
        result['Front brake bias'] = f'{(1 - rear_bias) * 100:.4f} percent'
    return result


def evo_adjustments(graphics, *, in_pits=False):
    # Four adjacent SMEvoElectronics blocks carry current, minimum, maximum and modifiable values.
    current, minimum, maximum, modifiable = 1872, 2000, 2128, 2256
    controls = (
        ('Traction control', 0, 'b'), ('Traction control cut', 1, 'b'), ('A B S', 2, 'b'),
        ('Stability control', 3, 'b'), ('Electronic brake balance', 4, 'b'),
        ('Front brake bias', 8, 'f'), ('Engine map', 12, 'b'), ('Turbo setting', 16, 'f'),
        ('Energy deployment map', 20, 'b'), ('Energy recharge map', 24, 'f'),
        ('Energy heat charging', 28, '?'), ('Energy overtake mode', 29, '?'),
        ('Differential power', 31, 'b'), ('Differential coast', 32, 'b'),
        ('Front bump damping', 33, 'b'), ('Front rebound damping', 34, 'b'),
        ('Rear bump damping', 35, 'b'), ('Rear rebound damping', 36, 'b'),
        ('Performance mode', 39, 'b'),
    )
    values = {}
    for name, offset, kind in controls:
        adjustable = any(graphics[modifiable + offset:modifiable + offset + struct.calcsize(kind)])
        if not adjustable and not in_pits:
            continue
        value, low, high = (struct.unpack_from('<' + kind, graphics, base + offset)[0]
                            for base in (current, minimum, maximum))
        # In the pits, keep valid readings for supported controls even if EVO clears the adjustability flag.
        if not adjustable and not low < high:
            continue
        if kind == '?':
            values[name] = 'on' if value else 'off'
        elif low < high and low <= value <= high:
            if offset == 8 and 0 < value < 1:
                values[name] = f'{value * 100:.4f} percent'
            elif offset != 8:
                values[name] = f'{value:.2f}'.rstrip('0').rstrip('.') if kind == 'f' else str(value)
    return values


def lmu_engineer_info(data, state, stint, race_usage=None):
    if data is None or state not in ('driving', 'pits', 'garage', 'waiting-location', 'finished', 'paused'):
        stint.update(None, 0, None, None, False, False)
        if race_usage is not None:
            race_usage.__init__()
        return None
    scoring = LMU_SCORING
    count = i32(data, scoring + 104)
    car = lmu_player(data, count) if 0 < count <= LMU_MAX_VEHICLES else None
    clock, end = f64(data, scoring + 68), f64(data, scoring + 76)
    remaining = measured(end - clock, 0, 86400) if end > 0 else None
    session = i32(data, scoring + 64)
    mode = 'Race' if session >= 10 else 'Qualifying' if 5 <= session <= 8 else 'Practice' if session < 5 else 'Warmup'
    info = {'state': state, 'seconds': remaining, 'sessionType': mode,
            'duration': measured(end, 1, 86400), 'clock': measured(clock, 0, 86400),
            'sessionScope': (text(data, scoring, 64), session, end if math.isfinite(end) else None)}
    if car is None:
        stint.update(None, 0, None, None, False, False)
        return info
    session = i32(data, scoring + 64)
    layout = text(data, scoring, 64)
    scope = (layout, session, i32(data, car), text(data, car + 4, 32), text(data, car + 36, 64))
    if stint.scope == scope and getattr(stint, 'clock', clock) > clock + 1:
        stint.update(None, 0, None, None, False, False)
    number = struct.unpack_from('<h', data, car + 100)[0]
    track_length = f64(data, scoring + 88)
    distance = f64(data, car + 104)
    progress = measured(distance / track_length, 0, 1) if track_length > 0 else None
    max_laps = i32(data, scoring + 84)
    last = measured(f64(data, car + 168), 10, 7200)
    info['lapsLeft'] = (max(0, max_laps - number - (progress or 0)) if 0 < max_laps < 1000000 else
                        remaining / last if remaining is not None and last else None)
    info['race'] = session >= 10
    info['totalLaps'] = max_laps if 0 < max_laps < 1000000 else None
    # LMU scoring sector numbers are 1, 2, 0. Split times are cumulative.
    sector = data[car + 102]
    info['sector'] = 3 if sector == 0 else sector
    split_one, split_two = f64(data, car + 176), f64(data, car + 184)
    last_two = f64(data, car + 160)
    info['sectorSeconds'] = measured({1: (last - last_two if last is not None and last_two > 0 else 0),
                                     2: split_one, 0: split_two - split_one if split_one > 0 else 0}
                                    .get(sector, 0), 0.1, 7200)

    info['raceFinished'] = data[car + 103] == 1
    info['lapValid'] = data[car + 506] == 2
    info['sectorLap'] = {'game': 'lmu', 'layout': layout, 'driver': scope[3], 'carClass': lmu_car_class(data, car)}
    if race_usage is not None:
        info['usageComparison'] = race_usage.update(data, car, count, clock)
    info.update(lap=number, progress=progress, clock=clock if math.isfinite(clock) else None,
                finalLap=session >= 10 and 0 < max_laps < 1000000 and number == max_laps - 1)
    place = data[car + 199]
    if 0 < place <= count:
        info['position'] = place
        info['fieldSize'] = count
        category = text(data, car + 200, 32).casefold()
        if category and category != 'lmp2':
            others = (LMU_SCORING_VEHICLES + index * LMU_SCORING_VEHICLE_SIZE for index in range(count))
            info['classPosition'] = 1 + sum(0 < data[row + 199] < place and
                                            text(data, row + 200, 32).casefold() == category for row in others)
    fuel = energy = None
    telem_count, index, has_vehicle = data[LMU_TELEMETRY:LMU_TELEMETRY + 3]
    if has_vehicle and index < telem_count <= LMU_MAX_VEHICLES:
        telem = LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE
        if i32(data, telem) == i32(data, car):
            car_class = text(data, car + 200, 32).casefold()
            fuel = measured(f64(data, telem + 524), 0, 1000)
            energy = lmu_virtual_energy(data, telem, car_class)
            wheels = [telem + LMU_WHEELS + i * LMU_WHEEL_SIZE for i in range(4)]
            info['tyreTemperatures'] = [measured(f64(data, wheel + 204) - 273.15, -30, 250) for wheel in wheels]
            # LMU's wheel wear field is the fraction of tread remaining.
            info['tyreLife'] = [measured(f64(data, wheel + 152), 0, 1) for wheel in wheels]
            if 'hypercar' in car_class or data[telem + LMU_TELEMETRY_CLASS] == LMU_HYPERCAR_CLASS:
                charge = measured(f64(data, telem + LMU_BATTERY_CHARGE), 0, 1)
                motor_available = data[telem + LMU_BOOST_MOTOR_STATE] in (1, 2, 3)
                # A nonzero reading is usable even when LMU reports the motor state as unavailable.
                # With no motor and a zero reading, there may be no hybrid system on this car.
                if charge is not None and (charge > 0 or motor_available):
                    info['batteryCharge'] = charge
            ignition = data[telem + 619]
            info['ignition'] = ignition in (1, 2) if ignition in (0, 1, 2) else None
            info['damage'] = lmu_damage_report(data, telem)
            info['adjustments'] = lmu_adjustments(data, telem, car_class)
            info['adjustmentScope'] = scope
            info['temperatures'] = {'coolant': measured(f64(data, telem + 364), -50, 300),
                                    'oil': measured(f64(data, telem + 372), -50, 300),
                                    'overheating': data[telem + 541] == 1}
            if place > 1:
                info['gapAhead'] = measured(struct.unpack_from('<f', data, telem + 788)[0], 0.01, 600)
            if 0 < place < count:
                info['gapBehind'] = measured(struct.unpack_from('<f', data, telem + 792)[0], 0.01, 600)
    # LMU still exposes the current readings when a session is paused.
    driving = state == 'driving' or (state == 'paused' and stint.scope == scope and stint.number is not None)
    info.update(stint.update(scope, number, fuel, energy, driving, data[car + 506] == 2))
    stint.clock = clock
    return info


def evo_engineer_info(read, graphics, state, stint):
    if graphics is None or state not in ('driving', 'pits', 'garage', 'waiting-location', 'finished'):
        stint.update(None, 0, None, None, False, False)
        return None
    full = read(EVO_GRAPHICS, 3864)
    if full is None or full[24:40] != graphics[24:40] or i32(full, 4) != 2:
        stint.update(None, 0, None, None, False, False)
        return None
    # Offsets from SPageFileGraphicEvo and SMEvoSessionState.
    remaining = measured(i32(full, 2524) / 1000, 0, 86400)
    number, position, count = struct.unpack_from('<iii', full, EVO_LAPS)
    progress = measured(struct.unpack_from('<f', full, EVO_LAP_POSITION)[0], 0, 1)
    total = i32(full, 2544)
    last = measured(i32(full, EVO_LAST_LAP) / 1000, 10, 7200)
    def reading(offset, low, high):
        return measured(struct.unpack_from('<f', full, offset)[0], low, high)
    temperatures = {'coolant': measured(struct.unpack_from('<b', full, 116)[0], 1, 127),
                    'oil': reading(120, 1, 300)} if any(full[24:40]) else None
    player = full[24:40]
    phase = text(full, 2476, 33)
    clock = evo_session_clock(full)
    scope = (player.hex(), text(full, EVO_CAR_MODEL, 33), phase, total)
    if stint.scope == scope and clock is not None and stint.clock is not None and stint.clock > clock + 1:
        stint.update(None, 0, None, None, False, False)
    valid = full[EVO_VALID_LAP] == 1 and full[EVO_TIMING_INVALID] == 0
    fuel = reading(196, 0, 1000)
    usage = stint.update(scope, number, fuel, None, state == 'driving', valid)
    stint.clock = clock
    in_pits = state == 'pits'
    adjustments = evo_adjustments(full, in_pits=in_pits) if any(player) else {}
    if in_pits and any(player) and 'Front brake bias' not in adjustments:
        # The physics page also publishes front bias when the HUD has no usable reading.
        try:
            physics = read(EVO_PHYSICS, EVO_PHYSICS_BRAKE_BIAS + 4)
        except OSError:
            physics = None
        if physics is not None and i32(physics, EVO_AI_CONTROLLED) == 0:
            bias = struct.unpack_from('<f', physics, EVO_PHYSICS_BRAKE_BIAS)[0]
            if 0 < bias < 1:
                adjustments['Front brake bias'] = f'{bias * 100:.4f} percent'
    return {'state': state, 'seconds': remaining, 'temperatures': temperatures,
            'sessionType': phase if phase.casefold() in ('race', 'practice', 'qualifying', 'qualify') else '',
            'sessionScope': (player.hex(), text(full, EVO_CAR_MODEL, 33), phase, total),
            'clock': clock, 'duration': clock + remaining if clock is not None and remaining is not None else None,
            'totalLaps': total if 0 < total < 1000000 else None,
            'tyreTemperatures': [reading(232 + i * 256, -30, 250) for i in range(4)] if any(player) else None,
            'lap': number, 'progress': progress, 'ignition': bool(full[1872 + 37]) if any(player) else None,
            'finalLap': full[2421] == 1,
            'raceFinished': i32(full, 2404) == 8 or state == 'finished',
            'lapValid': valid,
            'pitApproach': i32(full, EVO_CAR_LOCATION) == 2 and not full[EVO_PIT_LANE] and not full[EVO_PIT_BOX],
            'adjustments': adjustments,
            'adjustmentScope': (player.hex(), text(full, EVO_CAR_MODEL, 33), text(full, 2476, 33)),
            'damage': evo_damage_report(full) if any(full[24:40]) else None,
            'lapsLeft': (max(0, total - number - (progress or 0)) if 0 < total < 1000000 else
                         remaining / last if remaining is not None and last else None),
            'race': 'race' in text(full, 2476, 33).casefold(),
            'position': position if 0 < position <= count <= 60 else None,
            'fieldSize': count if 0 < position <= count <= 60 else None,
            'gapAhead': reading(3844, 0.01, 600) if position > 1 else None,
            'gapBehind': reading(3848, 0.01, 600) if 0 < position < count else None,
            **usage,
            'rangeLaps': reading(3860, 0, 1000) if reading(3856, 0.01, 100) else usage['rangeLaps']}


def elevation_frame(data):
    if data is None or lmu_state(data) != 'driving':
        return None
    count, index, player = data[LMU_TELEMETRY:LMU_TELEMETRY + 3]
    if player != 1 or not index < count <= LMU_MAX_VEHICLES:
        return None
    p = LMU_TELEMETRY_VEHICLES + index * LMU_TELEMETRY_VEHICLE_SIZE
    car = lmu_player(data, i32(data, LMU_SCORING + 104))
    if car is None or data[car + 197] != 0 or i32(data, car) != i32(data, p):
        return None
    layout = text(data, LMU_SCORING, 64)
    length = f64(data, LMU_SCORING + 88)
    t, lap, start = struct.unpack_from('<did', data, p + 12)
    xyz = struct.unpack_from('<ddd', data, p + 160)
    if not layout or not 400 < length < 50000 or not all(math.isfinite(v) for v in (t, start, *xyz)):
        return None
    return [layout, length, i32(data, p), t, lap, start, *xyz]


def elevation_wait(read, delay, enabled, driving):
    # Sample in the ordinary probe's sleep window. Keep all stdout writes on this thread.
    end = time.monotonic() + delay
    if driving:
        while enabled.is_set() and time.monotonic() < end:
            try:
                frame = elevation_frame(read('LMU_Data', LMU_READ_SIZE))
            except (OSError, struct.error, IndexError, ValueError):
                frame = None
            print(json.dumps({'game': 'lmu', 'elevation': frame}), flush=True)
            if frame is None:
                break
            time.sleep(max(0, min(0.05, end - time.monotonic())))
    elif enabled.is_set():
        print('{"game":"lmu","elevation":null}', flush=True)
    time.sleep(max(0, end - time.monotonic()))



def main():
    if sys.platform != 'win32':
        return
    read = windows_reader()
    running_games = windows_game_processes()
    previous = {}
    published = {}
    laps = {game: LiveLapTracker(game) for game in ('lmu', 'evo')}
    opponents = LmuOpponentLaps()
    stint = LmuStintRange()
    evo_stint = LmuStintRange()
    race_usage = LmuRaceUsage()
    engineer_info, next_info = {}, 0
    brakes = {game: BrakingTemperatures() for game in ('lmu', 'evo')}
    read_elevation = threading.Event()
    read_brakes = threading.Event()

    def monitor_commands():
        for command in sys.stdin:
            if command.strip() == 'elevation-on':
                read_elevation.set()
            elif command.strip() == 'elevation-off':
                read_elevation.clear()
            if command.strip() == 'brakes-on':
                read_brakes.set()
            elif command.strip() == 'brakes-off':
                read_brakes.clear()
    if '--control' in sys.argv[1:]:
        threading.Thread(target=monitor_commands, daemon=True).start()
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
            data = graphics = None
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
            brake_reading = None
            if read_brakes.is_set() and state in ('driving', 'pits'):
                brake_reading = lmu_brake_sample(data) if game == 'lmu' else evo_brake_sample(graphics)
            if state != 'pits' or not read_brakes.is_set():
                brakes[game].sample(now, brake_reading)
            if now >= next_info:
                try:
                    info = lmu_engineer_info(data, state, stint, race_usage) if game == 'lmu' else evo_engineer_info(read, graphics, state, evo_stint)
                except OSError:
                    info = None
                if info is not None and brake_reading is not None:
                    info['brakeTemperatures'] = brake_reading[1:]
                if info is not None and brakes[game].last is not None:
                    info['brakingTemperatures'] = brakes[game].last
                if info is not None or engineer_info.get(game) is not None:
                    print(json.dumps({'game': game, 'engineerInfo': info}, allow_nan=False), flush=True)
                engineer_info[game] = info
            if state in ('idle', 'closed'):
                laps[game].reset_session()
            if game == 'lmu':
                if state in ('idle', 'closed'):
                    opponents.update(None)
                elif data is not None:
                    opponents.update(data)
                if sample is not None:
                    sample['scope'] = (*sample['scope'], opponents.run)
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
        if now >= next_info:
            next_info = now + 0.95
        evo = laps['evo'].previous
        crossing_line = evo is not None and (0.90 <= evo['position'] <= 1 or
                                             0 <= evo['elapsed'] <= 2000)
        brake_sampling = read_brakes.is_set() and any(state == 'driving' for state in previous.values())
        elevation_wait(read, 0.2 if crossing_line or brake_sampling else 1, read_elevation, previous.get('lmu') == 'driving')


if __name__ == '__main__':
    if sys.platform == 'win32' and '--controller-buttons' in sys.argv[1:]:
        controller_buttons()
    else:
        main()
