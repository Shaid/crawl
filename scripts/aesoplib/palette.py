"""Palettes: 768 raw bytes (CHARGEN/PALETTE.COL, PAL assets) and palette resources with their fade tables.
Layout: docs/aesop-formats.md section 7."""
import struct

FADES = 11
HEADER = 4 + 2 * FADES


def scale6to8(v: int) -> int:
    """v * 4, so white is 252: other files depend on it"""
    return v * 4


def _colours(raw):
    if any(v > 63 for v in raw):
        raise ValueError('palette: more than 6 bits')
    v = [scale6to8(c) for c in raw]
    return [{'r': v[i], 'g': v[i + 1], 'b': v[i + 2]} for i in range(0, len(v), 3)]


def load_raw_palette(blob: bytes) -> list[dict]:
    if len(blob) != 768:
        raise ValueError('palette: not 768 bytes')
    return _colours(blob)


def _header(blob):
    if len(blob) < HEADER:
        raise ValueError('not a palette resource')
    count, rgb, *fades = struct.unpack_from(f'<{2 + FADES}H', blob)
    if not 1 <= count <= 256 or rgb < HEADER or rgb + 3 * count > len(blob):
        raise ValueError('not a palette resource')
    if any(f < HEADER or f + count > len(blob) for f in fades):
        raise ValueError('not a palette resource')
    return count, rgb, fades


def load_resource_palette(blob: bytes) -> list[dict]:
    count, rgb, _ = _header(blob)
    return _colours(blob[rgb:rgb + 3 * count])


def resource_palette_fade_tables(blob: bytes) -> list[list[int]]:
    """11 lists, one entry a colour: which colour of the same palette stands for it at that fade level"""
    count, _, fades = _header(blob)
    return [list(blob[f:f + count]) for f in fades]
