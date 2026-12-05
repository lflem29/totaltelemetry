"""Read the Windows mapping state used to detect the end of a driving stint."""
import ctypes
from ctypes import wintypes
import json
import math
import struct
import sys
import time


SIM_EXECUTABLES = {'le mans ultimate.exe': 'lmu', 'assettocorsaevo.exe': 'evo'}


def i32(data, offset):
    return struct.unpack_from('<i', data, offset)[0]


# LMU_Data layout from the game's SharedMemoryInterface.hpp.
LMU_MAX_VEHICLES = 104
LMU_SCORING = 1632
LMU_SCORING_VEHICLES = LMU_SCORING + 560
LMU_SCORING_VEHICLE_SIZE = 584
LMU_TELEMETRY = 128464
LMU_TELEMETRY_VEHICLES = LMU_TELEMETRY + 4
LMU_TELEMETRY_VEHICLE_SIZE = 1888
LMU_READ_SIZE = LMU_TELEMETRY_VEHICLES + (LMU_MAX_VEHICLES - 1) * LMU_TELEMETRY_VEHICLE_SIZE + 4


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


# AC EVO Shared Memory SDK graphics and physics layout.
EVO_GRAPHICS = r'Local\acevo_pmf_graphics'
EVO_PHYSICS = r'Local\acevo_pmf_physics'
EVO_CAR_LOCATION = 1388
EVO_SESSION_END = 2564
EVO_DRIVE_BUTTON = 2585
EVO_PIT_BOX = 3119
EVO_PIT_LANE = 3120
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
    graphics = read(EVO_GRAPHICS, EVO_PIT_LANE + 1)
    if graphics is None:
        return 'disconnected', None
    state = evo_state(graphics)
    if state not in ('waiting-location', 'garage') or graphics[EVO_PIT_BOX] == 1:
        return state, None

    # An unassigned car location can leave the Drive button flag as the only
    # UI hint. Look for advancing local physics before relying on that hint.
    try:
        physics = read(EVO_PHYSICS, EVO_AI_CONTROLLED + 4)
    except OSError:
        return state, None
    if physics is None:
        return state, None
    packet = i32(physics, 0)
    speed = struct.unpack_from('<f', physics, EVO_PHYSICS_SPEED)[0]
    if (last_packet is not None and packet != last_packet and
            i32(physics, EVO_AI_CONTROLLED) == 0 and math.isfinite(speed) and
            (speed > 1 or (was_driving and state == 'waiting-location'))):
        return 'driving', packet
    return state, packet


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
    evo_packet = None
    while True:
        try:
            running = running_games()
        except OSError:
            running = None  # Read shared memory if Windows could not list the processes.
        for game in ('lmu', 'evo'):
            try:
                if running is not None and game not in running:
                    state = 'closed'
                    if game == 'evo':
                        evo_packet = None
                elif game == 'lmu':
                    data = read('LMU_Data', LMU_READ_SIZE)
                    state = lmu_state(data) if data is not None else 'disconnected'
                else:
                    state, evo_packet = evo_snapshot(read, evo_packet, published.get(game) == 'driving')
            except OSError:
                state = 'unreadable'
                if game == 'evo':
                    evo_packet = None
            if previous.get(game) == state and published.get(game) != state:
                print(json.dumps({'game': game, 'state': state}), flush=True)
                published[game] = state
            previous[game] = state
        time.sleep(1)


if __name__ == '__main__':
    main()
