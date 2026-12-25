"""MM1 (DOS) wall sets `WALLPIX.DTA` and monster pictures `MONPIX.DTA` (our own code).

Derived from our verified ports of the game's own routines for the EGA (`tools/mm1/screen.ts`: `getshape`
CODE+0x128C, the colour table 0x1423, `monstpix`, `buildega` 0x8E8). All sizes, colours and wall-set tables are read
from the user's MM.EXE, which is looked for next to the picture file (the module constants: in data/mm1/dosega).

A wall set is twelve pieces in one coded stream: left, right and front walls at four distances. Its two middle
colours are one word at DS:0x0CAE; the EGA's planes take a stored nibble with its bits in reverse order.
A monster picture is 104 x 96, its two middle colours the two bytes at DS:0x90E1 + 2 n (their low nibbles).
"""
from __future__ import annotations

from .dta import decode_screen, entry_payload, pixels_of, read_dta, unpack_columns  # noqa: F401
from .exe import DEFAULT_DIR, ds_bytes, ds_words

SLICE_ROLES = ['left'] * 4 + ['right'] * 4 + ['front'] * 4
MONPIX_W = 104
MONPIX_H = 96
# our own words for what the sets 6..13 show (the outdoor sets)
BIOME_LABELS = {6: 'forest', 7: 'mountains', 8: 'pine forest', 9: 'lava', 10: 'swamp', 11: 'shore', 12: 'ice',
                13: 'snow mountains'}

_SETS = 18
_PICTURES = 76
_PIECES = 12


def _piece_sizes(data_dir) -> tuple[list[int], list[int]]:
    """(widths in pixels, heights) of the twelve pieces: DS:0x0CD2 holds bytes a line, DS:0x0CEA lines."""
    return [4 * w for w in ds_words(0x0CD2, _PIECES, data_dir)], ds_words(0x0CEA, _PIECES, data_dir)


def _area_tables(data_dir) -> list[list[int]]:
    """The wall-set numbers of the three areas (pointers at DS:0x043B); each list is as long as its area's share."""
    starts = ds_words(0x043B, 3, data_dir)
    lengths = (6, 8, 6)
    return [ds_words(start, n, data_dir) for start, n in zip(starts, lengths)]


def _area_first(data_dir) -> list[int]:
    return list(ds_bytes(0x0441, 3, data_dir))


def __getattr__(name: str):
    """The tables that come from MM.EXE, read when first asked for."""
    if name in ('TILE_WIDTHS', 'TILE_HEIGHTS'):
        return _piece_sizes(DEFAULT_DIR)[name == 'TILE_HEIGHTS']
    if name == 'TILE_COLORS':
        return ds_words(0x0CAE, _SETS, DEFAULT_DIR)
    if name == 'TILE_AREAS':
        return _area_tables(DEFAULT_DIR)
    if name in ('TILE_AREA1', 'TILE_AREA2', 'TILE_AREA3'):
        return _area_tables(DEFAULT_DIR)[int(name[-1]) - 1]
    if name == 'TILE_OFFSET':
        return _area_first(DEFAULT_DIR)
    if name == 'MONPIX_PALETTE':
        return ds_words(0x90E1, _PICTURES, DEFAULT_DIR)
    raise AttributeError(name)


def _reversed_nibble(value: int) -> int:
    return int(f'{value & 15:04b}'[::-1], 2)


def wallpix_indexes(entry: int, data_dir=DEFAULT_DIR) -> list[int]:
    """The four colour indices of wall set `entry`."""
    word = ds_words(0x0CAE, _SETS, data_dir)[entry]
    return [0, _reversed_nibble(word), _reversed_nibble(word >> 8), 15]


def monpix_indexes(img_num: int, data_dir=DEFAULT_DIR) -> list[int]:
    """The four colour indices of monster picture `img_num`."""
    word = ds_words(0x90E1, _PICTURES, data_dir)[img_num]
    return [0, word & 15, (word >> 8) & 15, 15]


def decode_wallpix(path: str) -> dict:
    container = read_dta(path)
    data_dir = path.parent if hasattr(path, 'parent') else str(path).rpartition('/')[0] or '.'
    widths, heights = _piece_sizes(data_dir)
    colors = ds_words(0x0CAE, _SETS, data_dir)
    if container.count != _SETS:
        raise ValueError(f'WALLPIX: {container.count} entries, expected {_SETS}')
    entries = []
    for n in range(container.count):
        stream = entry_payload(container.entry(n))
        indexes = wallpix_indexes(n, data_dir)
        at = 0
        slices = []
        for w, h in zip(widths, heights):
            packed, at = unpack_columns(stream, w // 4, h, at)
            slices.append({'w': w, 'h': h, 'pixels': pixels_of(packed, indexes)})
        if at != len(stream):
            raise ValueError(f'WALLPIX entry {n}: used {at} of {len(stream)} bytes')
        entries.append({'entry': n, 'colors': colors[n], 'indexes': indexes, 'biome': BIOME_LABELS.get(n),
                        'slices': slices})
    return {'file': 'WALLPIX.DTA', 'entries': entries}


def decode_monpix(path: str) -> dict:
    container = read_dta(path)
    data_dir = path.parent if hasattr(path, 'parent') else str(path).rpartition('/')[0] or '.'
    if container.count != _PICTURES:
        raise ValueError(f'MONPIX: {container.count} entries, expected {_PICTURES}')
    words = ds_words(0x90E1, _PICTURES, data_dir)
    images = []
    for n in range(container.count):
        stream = entry_payload(container.entry(n))
        indexes = monpix_indexes(n, data_dir)
        packed, used = unpack_columns(stream, MONPIX_W // 4, MONPIX_H)
        if used != len(stream):
            raise ValueError(f'MONPIX entry {n}: used {used} of {len(stream)} bytes')
        images.append({'img': n, 'palette': words[n], 'indexes': indexes, 'pixels': pixels_of(packed, indexes)})
    return {'file': 'MONPIX.DTA', 'width': MONPIX_W, 'height': MONPIX_H, 'images': images}
