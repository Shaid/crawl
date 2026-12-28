"""Which palette resource belongs to a picture of EYE.RES.

The game loads palettes into five regions of the 256 colours; `set_palette` (INTERP.EXE 0x16980, ported in
`tools/eotb3/remake/gfx.ts`) writes a resource's colours from the region's first colour on: 0x00 fixed, 0xB0 walls, 0xC0 and
0xE0 the two monster slots, 0xB0 again. A picture's pixels are screen colours, so the colours it uses tell its region; that
holds for all 312 shape tables of the user's file.

Which resource is loaded there is decided by the game's scripts. Here it is guessed from the names: the picture's and the
palette's name must contain one another, and the palette must have as many colours as the region (or 80 for the "outtake"
pictures). Pictures without such a match, among them the "letterbox" ones, are left without.
"""
from __future__ import annotations

import re
import struct

DAC_REGIONS = {
    "fixed": (0x00, 176),
    "walls": (0xB0, 16),
    "m1": (0xC0, 32),
    "m2": (0xE0, 32),
}


def classify_pixel_range(min_index: int, max_index: int) -> str:
    """Which DAC region a bitmap's observed (masked) pixel range implies."""
    if max_index < 176:
        return "fixed"
    if max_index <= 191:
        return "walls"
    if max_index <= 223:
        return "m1"
    return "m2"


def normalize_palette_name(name: str) -> str:
    s = name.lower()
    s = re.sub(r"\bpalette\b", "", s)
    s = re.sub(r"\bpal\b", "", s)
    s = re.sub(r"[^a-z0-9]", "", s)
    return s


def build_palette_index(r) -> dict:
    """normalized-name -> [(Entry, numColours), ...] for every resource
    whose name contains "palette" or ends in " pal"."""
    out: dict[str, list] = {}
    for slot in sorted(r.entries):
        e = r.entries[slot]
        lname = e.name.lower()
        if "palette" not in lname and not lname.endswith(" pal"):
            continue
        blob = r.resource_bytes(slot)
        if len(blob) < 2:
            continue
        num_colours = struct.unpack_from("<H", blob, 0)[0]
        out.setdefault(normalize_palette_name(e.name), []).append((e, num_colours))
    return out


def find_named_palette(bitmap_name: str, region: str, palette_index: dict):
    """Best-effort (Entry, numColours) match for `bitmap_name` in `region`,
    or None. Requires numColours == the region's declared width."""
    if region == "fixed":
        return None
    _base, width = DAC_REGIONS[region]
    bn = normalize_palette_name(bitmap_name)
    if not bn:
        return None
    for pn, candidates in palette_index.items():
        if bn == pn or bn in pn or pn in bn:
            for entry, num_colours in candidates:
                if num_colours == width:
                    return entry, num_colours
    return None


# An "outtake" picture loads 80 colours at the walls region's first colour, up to the end of the palette.
OUTTAKE_BASE = 0xB0
OUTTAKE_WIDTH = 80


def find_outtake_palette(bitmap_name: str, palette_index: dict):
    """Best-effort (Entry, numColours=80) match for an "outtake"-family
    bitmap, or None. Independent of `DAC_REGIONS` -- see OUTTAKE_BASE/WIDTH."""
    bn = normalize_palette_name(bitmap_name)
    if not bn:
        return None
    for pn, candidates in palette_index.items():
        if bn == pn or bn in pn or pn in bn:
            for entry, num_colours in candidates:
                if num_colours == OUTTAKE_WIDTH:
                    return entry, num_colours
    return None
