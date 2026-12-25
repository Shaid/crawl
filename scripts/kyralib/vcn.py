"""Wall tile sets `.VCN` and their tile maps `.VMP` (our own code, from the files).

Eye of the Beholder `.VCN`, unpacked: u16 tile count, 32 bytes of colour map, then 32 bytes per 8 x 8 tile (4 bits a
pixel, left pixel in the high nibble). Pixels are shown through the first 16 entries of the map.
Lands of Lore `.VCN`: u16 tile count, one byte per tile, 128 bytes of colour table, 384 bytes of palette, the tiles.
The per-tile byte is returned but not applied here. `.VMP`: u16 count, then that many u16 entries; Lands of Lore
ships it packed, in the picture container.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

import numpy as np

from .format80 import decompress_bitmap

TILE_W = 8
TILE_H = 8
BYTES_PER_TILE = 32


@dataclass
class VcnTileset:
    num_tiles: int
    col_map: bytes
    tiles: bytes


@dataclass
class VcnTilesetLOL:
    num_tiles: int
    shift: bytes
    col_table: bytes
    palette: bytes
    tiles: bytes


def _tiles(payload: bytes, start: int, count: int) -> bytes:
    tiles = payload[start:start + count * BYTES_PER_TILE]
    if len(tiles) != count * BYTES_PER_TILE:
        raise ValueError(f'VCN tile data truncated: got {len(tiles)}, expected {count * BYTES_PER_TILE}')
    return tiles


def parse_vcn(chunk: bytes) -> VcnTileset:
    _header, payload = decompress_bitmap(chunk)
    (count,) = struct.unpack_from('<H', payload, 0)
    return VcnTileset(count, payload[2:34], _tiles(payload, 34, count))


def parse_vcn_lol(chunk: bytes) -> VcnTilesetLOL:
    _header, payload = decompress_bitmap(chunk)
    (count,) = struct.unpack_from('<H', payload, 0)
    table = 2 + count
    palette = table + 128
    tiles = palette + 384
    return VcnTilesetLOL(count, payload[2:table], payload[table:palette], payload[palette:tiles],
                         _tiles(payload, tiles, count))


def _indices(tiles: bytes, colours: bytes) -> np.ndarray:
    """(n, 8, 8) from n tiles."""
    packed = np.frombuffer(tiles, np.uint8).reshape(-1, TILE_H, TILE_W // 2)
    nibbles = np.stack((packed >> 4, packed & 15), axis=-1).reshape(-1, TILE_H, TILE_W)
    return np.frombuffer(colours, np.uint8, 16)[nibbles]


def decode_tile_indices(vcn: VcnTileset, tile_idx: int) -> np.ndarray:
    at = tile_idx * BYTES_PER_TILE
    return _indices(vcn.tiles[at:at + BYTES_PER_TILE], vcn.col_map)[0]


def decode_all_tiles(vcn: VcnTileset) -> np.ndarray:
    return _indices(vcn.tiles, vcn.col_map)


def decode_tile_indices_lol(vcn: VcnTilesetLOL, tile_idx: int) -> np.ndarray:
    at = tile_idx * BYTES_PER_TILE
    return _indices(vcn.tiles[at:at + BYTES_PER_TILE], vcn.col_table)[0]


def decode_all_tiles_lol(vcn: VcnTilesetLOL) -> np.ndarray:
    return _indices(vcn.tiles, vcn.col_table)


def parse_vmp(data: bytes) -> np.ndarray:
    # a packed file starts with its own size (less the two bytes of that word, or in full) and a method
    if len(data) >= 10:
        size, method = struct.unpack_from('<HH', data, 0)
        if method == 4 and size in (len(data) & 0xFFFF, (len(data) - 2) & 0xFFFF):
            data = decompress_bitmap(data)[1]
    (count,) = struct.unpack_from('<H', data, 0)
    return np.frombuffer(data, '<u2', count, 2)
