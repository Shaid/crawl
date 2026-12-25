"""The colours of the games' EGA mode (our own code).

EGA_COLORS are the 16 colours of the IBM EGA/CGA hardware. EGA_DEFAULT_PALETTE_INDICES is the 16-byte index table
read from the user's `EOB.EXE` at file offset 0x26b37 (the same bytes are in Eye of the Beholder II's `START.EXE` at
0x346ef). That the game uses it for the .EGA pictures is taken from the rendered result, not traced in its code.
"""
from __future__ import annotations

import numpy as np

# bit 3 = intensity, bits 2-0 = red, green, blue; colour 6 is brown on IBM monitors
EGA_COLORS = [
    tuple((0xAA if i & bit else 0) + (0x55 if i & 8 else 0) for bit in (4, 2, 1))
    for i in range(16)
]
EGA_COLORS[6] = (0xAA, 0x55, 0x00)

EGA_DEFAULT_PALETTE_INDICES = [0, 5, 3, 2, 10, 14, 12, 6, 4, 11, 9, 1, 0, 8, 7, 15]


def ega_default_palette_rgb() -> np.ndarray:
    return np.array([EGA_COLORS[i] for i in EGA_DEFAULT_PALETTE_INDICES], np.uint8)
