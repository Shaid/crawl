"""Shape containers `.SHP` of Eye of the Beholder's sequel engine (Lands of Lore), our own code, from the files.

The container is packed like a picture (`format80.decompress_bitmap`). Unpacked, little-endian: u16 shape count, one
u32 per shape (the offset of its record counted from byte 2), then the records:

    u16 flags        1: a colour table is present; 2: the pixel data is stored, else LCW; 4: the table has a length
    u8 height, u16 width, u8 height again
    u16 record size, u16 size of the pixel data unpacked
    [u8 table length, with flag 4; 16 without]  [the table, with flag 1]
    pixel data

Unpacked pixel data is one line after another: a byte other than 0 is one pixel (an index into the colour table where
there is one), a 0 is followed by the number of transparent pixels. A run ends with its line. Colour 255 is given as
0 like the runs: the extractors treat both as nothing drawn (the game's drawing routine has not been read).

Checked on every `.SHP` of the user's Lands of Lore files that this container format opens (1284 shapes, every flag
value met).
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

import numpy as np

from .format80 import decode_frame4, decompress_bitmap

SCREEN_W = 320

_RECORD = struct.Struct('<HBHBHH')
_HAS_TABLE, _STORED, _SIZED_TABLE = 1, 2, 4


@dataclass
class ShpShape:
    flags: int
    width: int
    height: int
    frame_size: int
    color_table: bytes | None
    pixel_stream: bytes


def parse_shp_container(chunk: bytes) -> list[ShpShape]:
    _header, payload = decompress_bitmap(chunk)
    (count,) = struct.unpack_from('<H', payload, 0)
    if not count:
        raise ValueError('SHP: the container holds no shape')
    shapes = []
    for offset in struct.unpack_from(f'<{count}I', payload, 2):
        at = 2 + offset
        flags, height, width, _height, size, frame_size = _RECORD.unpack_from(payload, at)
        pos = at + _RECORD.size
        length = 16
        if flags & _SIZED_TABLE:
            length = payload[pos]
            pos += 1
        table = None
        if flags & _HAS_TABLE:
            table = payload[pos:pos + length]
            pos += length
        body = payload[pos:at + size]
        pixels = body[:frame_size] if flags & _STORED else decode_frame4(body, frame_size)
        shapes.append(ShpShape(flags, width, height, frame_size, table, pixels))
    return shapes


def decode_shape_indices(shape: ShpShape) -> np.ndarray:
    """height x width palette indices, 0 where transparent; IndexError if the data ends before the last line."""
    out = np.zeros((shape.height, shape.width), dtype=np.uint8)
    data, table, at = shape.pixel_stream, shape.color_table, 0
    for line in out:
        x = 0
        while x < shape.width:
            value = data[at]
            at += 1
            if value:
                line[x] = table[value] if table is not None and value < len(table) else value
                x += 1
            else:
                x += data[at]
                at += 1
    out[out == 0xFF] = 0
    return out


def decode_palette_strip_base_table(shapes: list[ShpShape]) -> np.ndarray:
    """Not provided: the monster brightness tables have not been worked out from the game. Nothing calls this."""
    raise NotImplementedError('monster brightness tables: not derived from the game yet')


def compute_monster_brightness_palettes(
    shape: ShpShape, base_table: np.ndarray, strip_grid: np.ndarray,
) -> np.ndarray:
    """Not provided: see `decode_palette_strip_base_table`."""
    raise NotImplementedError('monster brightness tables: not derived from the game yet')
