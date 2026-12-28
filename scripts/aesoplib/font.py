"""Fonts: CHARGEN/*.FNT (one bit a pixel) and Dungeon Hack's font resources (one byte a pixel).
Layouts and evidence: docs/aesop-formats.md section 5."""
import struct

FNT_GLYPHS = 128
FNT_SIZE_AT = 2 + 2 * FNT_GLYPHS            # height, width
REMAP_AT = 8
OFFSETS_AT = REMAP_AT + 256


def load_font(blob: bytes) -> dict:
    """A .FNT file: {'glyphs': {code: {width, height, rows}}}, one byte a row, bit 7 at the left."""
    if len(blob) < FNT_SIZE_AT + 2 or struct.unpack_from('<H', blob)[0] != len(blob) - 2:
        raise ValueError('not a .FNT font')
    offsets = struct.unpack_from(f'<{FNT_GLYPHS}H', blob, 2)
    height, width = blob[FNT_SIZE_AT], blob[FNT_SIZE_AT + 1]
    if not height or not 1 <= width <= 8:
        raise ValueError('.FNT: bad glyph size')
    glyphs = {}
    for code, off in enumerate(offsets):
        if off < FNT_SIZE_AT + 2 or off + height > len(blob):
            raise ValueError(f'.FNT: bad glyph {code}')
        glyphs[code] = {'width': width, 'height': height, 'rows': list(blob[off:off + height])}
    return {'glyphs': glyphs}


def glyph_to_bitmap(glyph: dict) -> list[list[int]]:
    return [[row >> (7 - x) & 1 for x in range(glyph['width'])] for row in glyph['rows']]


def load_resource_font(blob: bytes) -> dict:
    """`remap` is the program's colour table (it turns a glyph's pixel values into screen colours; 255 = leave out),
    as the file has it: normally no change."""
    if len(blob) < OFFSETS_AT:
        raise ValueError('not a font resource')
    count, height = struct.unpack_from('<2H', blob)
    end = OFFSETS_AT + 2 * count
    if not 1 <= count <= 256 or not 1 <= height <= 200 or end > len(blob):
        raise ValueError('not a font resource')
    offsets = struct.unpack_from(f'<{count}H', blob, OFFSETS_AT)
    if offsets[0] != end:
        raise ValueError('not a font resource')
    glyphs, last = {}, end
    for i, off in enumerate(offsets):
        if off < end or off + 2 > len(blob):
            raise ValueError('not a font resource')
        width = struct.unpack_from('<H', blob, off)[0]
        stop = off + 2 + width * height
        if stop > len(blob):
            raise ValueError('not a font resource')
        last = max(last, stop)
        if width:
            glyphs[i] = {'width': width, 'height': height, 'pixels': bytearray(blob[off + 2:stop])}
    if last != len(blob):
        raise ValueError('not a font resource')
    return {'count': count, 'row_height': height, 'remap': list(blob[REMAP_AT:OFFSETS_AT]), 'glyphs': glyphs}


def looks_like_resource_font(blob: bytes) -> bool:
    try:
        load_resource_font(blob)
    except ValueError:
        return False
    return True
