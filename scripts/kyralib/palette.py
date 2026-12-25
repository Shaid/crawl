"""VGA palettes (our own code).

The files hold three 6-bit values per colour. The 8-bit value used here is (v * 4 + (v & 3)) mod 256, which keeps
this project's earlier output byte for byte. It is a choice of the extractor, not something the game defines.
"""
from __future__ import annotations

import numpy as np


def vga_palette_to_rgb(pal_bytes: bytes) -> np.ndarray:
    """(n, 3) uint8 from the whole colours in pal_bytes."""
    n = len(pal_bytes) // 3
    v = np.frombuffer(pal_bytes, np.uint8, n * 3).reshape(n, 3)
    return (v << 2) | (v & 3)


def palette_to_rgba(rgb: np.ndarray, transparent_index: int | None = 0) -> np.ndarray:
    rgba = np.full((len(rgb), 4), 255, np.uint8)
    rgba[:, :3] = rgb
    if transparent_index is not None:
        rgba[transparent_index, 3] = 0
    return rgba
