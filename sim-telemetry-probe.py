"""Read the Windows mapping state used to detect the end of a driving stint."""
import ctypes
import json
import struct
import sys
import time


def i32(data, offset):
    return struct.unpack_from('<i', data, offset)[0]


# Layouts documented by pyLMUSharedMemory and the ACEVO shared-memory SDK.
def lmu_state(data):
    scoring = 1632
    location = data[96]
    phase = data[scoring + 108]
    count = i32(data, scoring + 104)
    if location < 2 or phase > 9 or not 0 <= count <= 104:
        return 'idle'
    if phase in (7, 8):
        return 'finished'
    if phase == 9:
        return 'paused'
    if location == 2:
        return 'garage'
    if location != 3 or not data[scoring + 115]:
        return 'paused'

    for index in range(count):
        car = scoring + 560 + index * 584
        if data[car + 196] != 1 or data[car + 197] != 0:
            continue
        if data[car + 507]:
            return 'garage'
        if data[car + 198] or data[car + 457] in (2, 3, 4):
            return 'pits'
        return 'driving'
    return 'paused'


def evo_state(data):
    status = i32(data, 4)
    if status == 0:
        return 'idle'
    if status != 2 or data[8:24] != data[24:40] or not any(data[24:40]):
        return 'paused'
    if i32(data, 2564) != 0:
        return 'finished'
    location = i32(data, 1388)
    if data[3119] or data[2585]:
        return 'garage'
    if data[3120] or location in (1, 2, 3):
        return 'pits'
    if location == 4:
        return 'driving'
    return 'paused'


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
            return None
        try:
            view = kernel.MapViewOfFile(handle, read_only, 0, 0, size)
            if not view:
                return None
            try:
                return ctypes.string_at(view, size)
            finally:
                kernel.UnmapViewOfFile(view)
        finally:
            kernel.CloseHandle(handle)

    return read


def main():
    if sys.platform != 'win32':
        return
    read = windows_reader()
    # Map only through the fields read above to tolerate added fields at the end.
    mappings = {
        'lmu': ('LMU_Data', 62852, lmu_state),
        'evo': (r'Local\acevo_pmf_graphics', 3121, evo_state),
    }
    previous = {}
    published = {}
    while True:
        for game, (name, size, decode) in mappings.items():
            data = read(name, size)
            state = decode(data) if data is not None else 'idle'
            if previous.get(game) == state and published.get(game) != state:
                print(json.dumps({'game': game, 'state': state}), flush=True)
                published[game] = state
            previous[game] = state
        time.sleep(1)


if __name__ == '__main__':
    main()
