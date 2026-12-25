"""MM1 (DOS) map overlays `*.OVR` (our own code).

The container and the screen data are as `tools/mm1/ovr.ts` and `tools/mm1/screen.ts` read them (checked against the
game): a 14-byte header of seven little-endian words (magic 0xF2, code load address, code size, data load address,
data size, bss size, entry), the code, the data. The data begins with the screen's settings: a map type byte, an area
byte, three wall-set words (`getshape`), then four exits of three bytes (map key word, section byte). The map keys and
where each section starts in them are in MM.EXE (DS:0x017B and DS:0x0173, `screenKey`).

The overlay's texts are NUL-terminated strings in the data. Where they start is found by shape (the first run of
sixteen printable characters), not from the code that names them.
"""
from __future__ import annotations

import re
import struct
from pathlib import Path

from .exe import ds_words

HEADER_SIZE = 14
ENTRY_OFFSET = 0xF2
_SCREENS = 55

_FIRST_TEXT = re.compile(rb'[\x20-\x7e]{16}')
_TEXT = re.compile(rb'[\x20-\x7e]*')


def __getattr__(name: str):
    """The tables that come from MM.EXE, read when first asked for."""
    if name == 'MAP_IDS':
        return ds_words(0x017B, _SCREENS)
    if name == 'LOOKUPS_START':
        return [offset // 2 for offset in ds_words(0x0173, 4)]
    raise AttributeError(name)


class OvrOverlay:
    def __init__(self, data: bytes, slug: str | None = None):
        self.data = data
        self.slug = slug
        (self.entry_off, self.far_a, self.code_sz, self.far_b, self.data_sz, self.far_c,
         self.load_seg) = struct.unpack_from('<7H', data, 0)
        code_end = HEADER_SIZE + self.code_sz
        self.code = data[HEADER_SIZE:code_end]
        self.data_seg = data[code_end:code_end + self.data_sz]

    def check_size(self) -> bool:
        return HEADER_SIZE + self.code_sz + self.data_sz == len(self.data)

    def wall_fields(self) -> dict:
        map_type, area, lane1, lane2, lane3 = struct.unpack_from('<BBHHH', self.data_seg, 0)
        return {'mapType': map_type, 'areaTable': area, 'lane1': lane1, 'lane2': lane2, 'lane3': lane3}

    def exits(self) -> list[tuple[int, int]]:
        return [struct.unpack_from('<HB', self.data_seg, 8 + 3 * i) for i in range(4)]

    @property
    def string_region_start(self) -> int:
        """Offset of the texts in the data, -1 if there is none."""
        found = _FIRST_TEXT.search(self.data_seg)
        return found.start() if found else -1

    def strings(self, min_len: int = 4) -> list[dict]:
        start = self.string_region_start
        if start < 0:
            return []
        return [{'text': piece.decode('ascii')} for piece in self.data_seg[start:].split(b'\0')
                if len(piece) >= min_len and _TEXT.fullmatch(piece)]


def read_ovr(path: str | Path, slug: str | None = None) -> OvrOverlay:
    return OvrOverlay(Path(path).read_bytes(), slug)


def resolve_exit(map_id: int, section: int) -> int | None:
    """Screen number of the map key `map_id` looked up from where `section` starts; None if it is not there."""
    ids = ds_words(0x017B, _SCREENS)
    starts = [offset // 2 for offset in ds_words(0x0173, 4)]
    if section >= len(starts):
        return None
    for n in range(starts[section], _SCREENS):
        if ids[n] == map_id:
            return n
    return None
