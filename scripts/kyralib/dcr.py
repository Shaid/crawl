"""Monster decoration overlays, `.DCR` (our own code, from the files).

u16 set count, then six 6-byte slots per set: x, y, width, height of the source rectangle (bytes) and a signed
x, y offset. A slot with no width or no height is unused.
"""
from __future__ import annotations

import struct
from dataclasses import asdict, dataclass

SLOT_STRUCT = struct.Struct('<BBBBbb')
SLOTS_PER_SET = 6


@dataclass
class DcrSlot:
    enc_x: int
    enc_y: int
    enc_w: int
    enc_h: int
    offset_x: int
    offset_y: int
    active: bool


@dataclass
class DcrFile:
    set_count: int
    sets: list[list[DcrSlot]]


def parse_dcr(data: bytes) -> DcrFile:
    (count,) = struct.unpack_from('<H', data, 0)
    sets = []
    at = 2
    for _ in range(count):
        slots = []
        for _ in range(SLOTS_PER_SET):
            x, y, w, h, dx, dy = SLOT_STRUCT.unpack_from(data, at)
            slots.append(DcrSlot(x, y, w, h, dx, dy, w != 0 and h != 0))
            at += SLOT_STRUCT.size
        sets.append(slots)
    if at != len(data):
        raise ValueError(f'.DCR: expected to land exactly on EOF ({len(data)}), stopped at {at}')
    return DcrFile(count, sets)


def dcr_to_json(dcr: DcrFile) -> dict:
    return {'setCount': dcr.set_count, 'sets': [[asdict(s) for s in st] for st in dcr.sets]}
