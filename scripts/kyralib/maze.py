"""Level maps, `.MAZ` (our own code, from the files).

u16 width, u16 height, u16 bytes per cell, then width x height cells of four wall numbers (north, east, south, west).
The user's files are 32 x 32 and exactly 6 + 4096 bytes.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

import numpy as np

GRID_W = 32
GRID_H = 32
HEADER_SIZE = 6


@dataclass
class MazeGrid:
    width: int
    height: int
    tile_size_flag: int
    walls: np.ndarray


def parse_maz(data: bytes) -> MazeGrid:
    width, height, per_cell = struct.unpack_from('<HHH', data, 0)
    walls = np.frombuffer(data, np.uint8, width * height * 4, HEADER_SIZE).reshape(-1, 4)
    return MazeGrid(width, height, per_cell, walls)
