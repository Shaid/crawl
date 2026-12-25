"""Wall decoration placement, `.DEC` (our own code, from the files).

u16 count, that many records (ten shape numbers, next record, flags, ten x, ten y: one per view slot), u16 count,
that many rectangles of four u16 (x, y, width, height, as stored). The files end at the last rectangle.
"""
from __future__ import annotations

import struct
from dataclasses import asdict, dataclass

DEC_STRUCT = struct.Struct('<10BBB10h10h')
RECT_STRUCT = struct.Struct('<4H')


@dataclass
class LevelDecorationProperty:
    shape_index: list[int]
    next: int
    flags: int
    shape_x: list[int]
    shape_y: list[int]


@dataclass
class EoBRect8:
    x: int
    y: int
    w: int
    h: int


@dataclass
class DecFile:
    decorations: list[LevelDecorationProperty]
    rects: list[EoBRect8]


def parse_dec(data: bytes) -> DecFile:
    (count,) = struct.unpack_from('<H', data, 0)
    at = 2
    records = []
    for _ in range(count):
        v = DEC_STRUCT.unpack_from(data, at)
        records.append(LevelDecorationProperty(list(v[:10]), v[10], v[11], list(v[12:22]), list(v[22:32])))
        at += DEC_STRUCT.size
    (count,) = struct.unpack_from('<H', data, at)
    at += 2
    rects = []
    for _ in range(count):
        rects.append(EoBRect8(*RECT_STRUCT.unpack_from(data, at)))
        at += RECT_STRUCT.size
    if at != len(data):
        raise ValueError(f'.DEC: expected to land exactly on EOF ({len(data)}), stopped at {at}')
    return DecFile(records, rects)


def dec_to_json(dec: DecFile) -> dict:
    return asdict(dec)
