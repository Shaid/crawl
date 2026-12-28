"""What kind of thing a resource of EYE.RES is, by its shape: the file carries no type.

- vfx_bitmap: begins with "1.10" (bitmap.py)
- palette: 26-byte header, then the colours (palette.py)
- sop_dict: a dictionary (res.parse_dictionary), a class's .IMPT / .EXPT resource, or one of slots 0 to 4
- string: "S:" and a zero-terminated text
- map32x32: 1,024 bytes in which one value is common (a level's grid; 0xFF is floor)
- pcm_sound: bytes spread like a bell around 128, i.e. unsigned 8-bit sound
- iff_cue: a FORM ... XDIR file
- unknown: the rest, mostly the classes' code

Our own rules, by looking at the user's files; the programs do not sort resources like this.
"""
from __future__ import annotations

import struct
from collections import Counter

from . import res as res_mod


def looks_like_dictionary(blob: bytes) -> bool:
    if len(blob) < 2:
        return False
    bucket_count = struct.unpack_from("<H", blob, 0)[0]
    if bucket_count == 0 or bucket_count > 4096:
        return False
    need = 2 + bucket_count * 4
    if need > len(blob):
        return False
    offsets = struct.unpack_from(f"<{bucket_count}I", blob, 2)
    return all(0 <= o < len(blob) for o in offsets)


def looks_like_palette(blob: bytes) -> bool:
    if len(blob) < 26:
        return False
    num_colours, colour_array_offset = struct.unpack_from("<HH", blob, 0)
    if not (1 <= num_colours <= 256):
        return False
    if colour_array_offset != 26:
        return False
    return 26 + num_colours * 3 <= len(blob)


def looks_like_map32x32(blob: bytes) -> bool:
    if len(blob) != 1024:
        return False
    _dom, dom_count = Counter(blob).most_common(1)[0]
    return dom_count / 1024.0 > 0.3


def looks_like_pcm_sound(blob: bytes) -> bool:
    if len(blob) < 50:
        return False
    total = len(blob)
    mean = sum(blob) / total
    var = sum((b - mean) ** 2 for b in blob) / total
    std = var ** 0.5
    if not (100 < mean < 156) or std > 70:
        return False
    peak_val, _peak_count = Counter(blob).most_common(1)[0]
    return 96 <= peak_val <= 160


def looks_like_string(blob: bytes) -> bool:
    return blob[:2] == b"S:" and blob.endswith(b"\x00")


def looks_like_iff_cue(blob: bytes) -> bool:
    return blob[0:4] == b"FORM" and blob[8:12] == b"XDIR"


def classify(name: str, slot: int, blob: bytes) -> str:
    """Return one of: vfx_bitmap, palette, sop_dict, string, map32x32,
    pcm_sound, iff_cue, unknown."""
    if blob[0:4] == b"1.10":
        return "vfx_bitmap"
    if looks_like_iff_cue(blob):
        return "iff_cue"
    if looks_like_palette(blob):
        return "palette"
    if slot < 5 or name.endswith(".IMPT") or name.endswith(".EXPT"):
        return "sop_dict"
    if looks_like_string(blob):
        return "string"
    if looks_like_dictionary(blob):
        return "sop_dict"
    if looks_like_map32x32(blob):
        return "map32x32"
    if looks_like_pcm_sound(blob):
        return "pcm_sound"
    return "unknown"


def classify_all(r: res_mod.EyeRes) -> dict:
    """slot -> type string, for every non-empty entry."""
    out = {}
    for slot in sorted(r.entries):
        e = r.entries[slot]
        if e.size == 0:
            out[slot] = "empty"
            continue
        blob = r.resource_bytes(slot)
        out[slot] = classify(e.name, slot, blob)
    return out
