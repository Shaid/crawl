"""Pictures: VFX shape tables ("1.10", Eye of the Beholder III) and the older row format (Dungeon Hack's resources, the
film files *.GFF and CHARGEN/CHARPICS.BMP). Layouts and evidence: docs/aesop-formats.md sections 2 and 3.
"""
import struct

VFX_ID = b'1.10'
VFX_HEADER = 24


# -- VFX shape tables --------------------------------------------------------

def vfx_shape_count(blob: bytes) -> int:
    if len(blob) < 8 or blob[:4] != VFX_ID:
        raise ValueError('not a VFX shape table')
    return struct.unpack_from('<I', blob, 4)[0]


def decode_vfx_shape(blob: bytes, dir_off: int, index: int) -> dict:
    """One shape. `dir_off` is where the shape directory starts (8), or the start of the table itself (0)."""
    base = dir_off if blob[dir_off:dir_off + 4] == VFX_ID else dir_off - 8
    if base < 0 or blob[base:base + 4] != VFX_ID:
        raise ValueError('not a VFX shape table')
    table = blob[base:]
    count = vfx_shape_count(table)
    if not 0 <= index < count or 8 + 8 * count > len(table):
        raise ValueError(f'no shape {index}')
    off = struct.unpack_from('<I', table, 8 + 8 * index)[0]
    if off + VFX_HEADER > len(table):
        raise ValueError(f'shape {index}: bad offset')
    height, width = (v + 1 for v in struct.unpack_from('<2H', table, off))
    pixels, mask = bytearray(width * height), bytearray(width * height)
    p = off + VFX_HEADER
    try:
        for y in range(height):
            x = 0
            while True:
                code = table[p]
                p += 1
                if code == 0:                   # end of the row
                    break
                if code == 1:                   # skip
                    x += table[p]
                    p += 1
                    continue
                n = code >> 1
                if code & 1:                    # n pixels as they are
                    run = table[p:p + n]
                    p += n
                else:                           # one pixel n times
                    run = bytes([table[p]]) * n
                    p += 1
                if x + n > width or len(run) != n:
                    raise ValueError(f'shape {index}: row {y} too long')
                at = y * width + x
                pixels[at:at + n] = run
                mask[at:at + n] = b'\1' * n
                x += n
    except IndexError:
        raise ValueError(f'shape {index}: cut short') from None
    return {'width': width, 'height': height, 'pixels': pixels, 'mask': mask, 'count': count}


# -- the older row format ----------------------------------------------------

def _rows(blob, off, width, height):
    """(pixels, mask, next position) of the rows at `off`"""
    pixels, mask = bytearray(width * height), bytearray(width * height)
    p = off
    try:
        while True:
            y = blob[p]
            p += 1
            if y == 0xff:
                return pixels, mask, p
            if y >= height:
                raise ValueError(f'row {y} of {height}')
            last = False
            while not last:
                x, n, size = blob[p] | blob[p + 1] << 8, blob[p + 2], blob[p + 3]
                last = x >= 0x8000
                x &= 0x7fff
                p += 4
                end = p + size
                line = bytearray()
                while p < end:
                    code = blob[p]
                    count = (code >> 1) + 1
                    if code & 1:                # one pixel, repeated
                        line += bytes([blob[p + 1]]) * count
                        p += 2
                    else:                       # pixels as they are
                        line += blob[p + 1:p + 1 + count]
                        p += 1 + count
                if p != end or p > len(blob) or len(line) != n or x + n > width:
                    raise ValueError(f'row {y}: a run does not fit')
                at = y * width + x
                pixels[at:at + n] = line
                mask[at:at + n] = b'\1' * n
    except IndexError:
        raise ValueError('picture cut short') from None


def decode_old_format_scanlines(blob: bytes, off: int, width: int, height: int) -> tuple[bytearray, int]:
    pixels, _, end = _rows(blob, off, width, height)
    return pixels, end


def _picture_offsets(blob, off):
    if off < 0 or off + 6 > len(blob):
        raise ValueError('not a picture list')
    size, count = struct.unpack_from('<IH', blob, off)
    head = 6 + 4 * count
    if not count or head > size or off + size > len(blob):
        raise ValueError('not a picture list')
    starts = struct.unpack_from(f'<{count}I', blob, off + 6)
    if min(starts) < head or max(starts) + 4 >= size:
        raise ValueError('not a picture list')
    return [off + s for s in starts]


def _picture(blob, start):
    width, height = struct.unpack_from('<2H', blob, start)
    # rows are numbered in one byte and 255 ends the picture
    if not width or not height or width >= 0x8000 or height > 255:
        raise ValueError('bad picture size')
    pixels, end = decode_old_format_scanlines(blob, start + 4, width, height)
    return {'width': width, 'height': height, 'pixels': pixels, 'next_pos': end}


def decode_old_format_bitmap(blob: bytes, off: int = 0) -> dict:
    """The first picture of the list at `off`."""
    return _picture(blob, _picture_offsets(blob, off)[0])


def decode_all_subbitmaps(blob: bytes, off: int = 0) -> list[dict]:
    """Every picture of the list at `off`. A film's BMA asset holds several lists: see `picture_lists`."""
    return [_picture(blob, start) for start in _picture_offsets(blob, off)]


def picture_lists(blob: bytes) -> list[int]:
    """Where the picture lists of a BMA asset start: they lie one behind the other, each below 64 KB."""
    out, off = [], 0
    while off < len(blob):
        _picture_offsets(blob, off)
        out.append(off)
        off += struct.unpack_from('<I', blob, off)[0]
    return out


# -- CHARGEN/CHARPICS.BMP ----------------------------------------------------

FACE = 32


def looks_like_charpics_dir(blob: bytes) -> bool:
    try:
        starts = _picture_offsets(blob, 0)
    except ValueError:
        return False
    return all(struct.unpack_from('<2H', blob, s) == (FACE - 1, FACE) for s in starts)


def decode_charpics(blob: bytes) -> list[dict]:
    """The faces, 32x32 as CHGEN.EXE shows them: pictures 31 wide, whose last column it adds as a line down in the
    colour of the first row's last pixel (0x60000)."""
    if not looks_like_charpics_dir(blob):
        raise ValueError('not CHARPICS.BMP')
    out = []
    for pic in decode_all_subbitmaps(blob):
        w, pixels = pic['width'], bytearray()
        for y in range(FACE):
            pixels += pic['pixels'][y * w:(y + 1) * w]
            pixels.append(pic['pixels'][w - 1])
        out.append({'width': FACE, 'height': FACE, 'pixels': pixels})
    return out
