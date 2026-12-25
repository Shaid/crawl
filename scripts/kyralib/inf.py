"""Level files `LEVELn.INF`: the wall set and monster picture names (our own code, from the files).

Both games pack the file like a picture (`format80.decompress_bitmap`).

Eye of the Beholder, little-endian: u16, maze name (12), wall set name (12), 23 bytes, then two monster shape slots:
a byte (0xFF = empty) and a name (12). This is what the game's level entry reads (`tools/eotb/level.ts`).

Eye of the Beholder II: u16, then a chain of sub-levels. Each is u16 end offset, 0xEC, maze file name (13), wall set
name (13), a byte that is 0xFF or else followed by a second wall set name (13), sound set name (13), door and monster
data; two bytes lie at the end offset and the next sub-level, if any, starts behind them. A monster picture load is 17
bytes: 0xEC, picture set (0..2), slot (0 or 1), name (13), one byte; loads of one sub-level follow each other.
The data between the names and the loads is not walked: the loads are found by their shape.
"""
from __future__ import annotations

import re
import struct
from dataclasses import dataclass

from .format80 import decompress_bitmap

WALL_SET_STEM_OFFSET = 14
WALL_SET_STEM_LEN = 12
MONSTER_SLOTS_OFFSET = 47
MONSTER_SLOT_SIZE = 13
NUM_MONSTER_SLOTS = 2

INF2_STEM_LEN = 13
INF2_MAX_SUBLEVELS = 8
INF2_WALL_SETS = {'CRIMSON', 'DUNG', 'AZURE', 'MEZZ', 'FOREST', 'SILVER'}

_TAG = 0xEC
_LOAD = re.compile(rb'\xec[\x00-\x02][\x00\x01](?=[a-z][a-z0-9_]{0,11}\x00)')
_LOAD_SIZE = 3 + INF2_STEM_LEN + 1


@dataclass
class InfLevelHeader:
    wall_set_stem: str
    monster_stems: list[str]


@dataclass
class Inf2SubLevel:
    wall_set_stem: str
    second_wall_set_stem: str | None
    monster_stems: list[str]


def _name(buf: bytes, start: int, length: int) -> str:
    return buf[start:start + length].split(b'\0', 1)[0].decode('latin-1')


def parse_inf_header(chunk: bytes) -> InfLevelHeader:
    _header, payload = decompress_bitmap(chunk)
    stems = []
    for slot in range(NUM_MONSTER_SLOTS):
        at = MONSTER_SLOTS_OFFSET + slot * MONSTER_SLOT_SIZE
        if at + MONSTER_SLOT_SIZE > len(payload):
            raise ValueError('INF: the file ends inside the level header')
        stem = _name(payload, at + 1, MONSTER_SLOT_SIZE - 1)
        if payload[at] != 0xFF and stem:
            stems.append(stem)
    return InfLevelHeader(_name(payload, WALL_SET_STEM_OFFSET, WALL_SET_STEM_LEN), stems)


def _sublevel(payload: bytes, at: int) -> tuple[Inf2SubLevel, int] | None:
    """The sub-level whose end offset word is at `at`, with that offset; None if there is none there."""
    if at + 3 > len(payload) or payload[at + 2] != _TAG:
        return None
    (end,) = struct.unpack_from('<H', payload, at)
    pos = at + 3

    def name() -> str:
        nonlocal pos
        value = _name(payload, pos, INF2_STEM_LEN)
        pos += INF2_STEM_LEN
        return value

    maze, wall_set = name(), name()
    if not maze.lower().endswith('.maz') or wall_set.upper() not in INF2_WALL_SETS or pos >= len(payload):
        return None
    second = None
    pos += 1
    if payload[pos - 1] != 0xFF:
        second = name()
    name()  # sound set
    stems: list[str] = []
    found = _LOAD.search(payload, pos, max(pos, min(end, len(payload))))
    load = found.start() if found else None
    while load is not None and load + _LOAD_SIZE <= len(payload) and _LOAD.match(payload, load):
        stems.append(_name(payload, load + 3, INF2_STEM_LEN))
        load += _LOAD_SIZE
    return Inf2SubLevel(wall_set, second, stems), end


def parse_inf2_sublevels(chunk: bytes) -> list[Inf2SubLevel]:
    _header, payload = decompress_bitmap(chunk)
    out: list[Inf2SubLevel] = []
    at = 2
    while len(out) < INF2_MAX_SUBLEVELS:
        found = _sublevel(payload, at)
        if found is None:
            break
        sub, end = found
        out.append(sub)
        if end + 2 <= at:
            break
        at = end + 2
    return out
