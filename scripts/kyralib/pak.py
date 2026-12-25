"""Westwood PAK archives.

Our own code, from the files: a directory of (u32 offset, NUL-terminated name) pairs, where each offset starts one
member and ends the one before it; an empty name closes the directory, and an offset of 0 means end of file.
Every member of the user's PAKs lies inside its file and the first offset is just behind the directory.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass


@dataclass
class PakEntry:
    name: str
    offset: int
    size: int


def parse_pak(data: bytes) -> list[PakEntry]:
    entries: list[PakEntry] = []
    (start,) = struct.unpack_from('<i', data, 0)
    first, pos = start, 4
    while pos < len(data):
        if not pos <= start <= len(data):
            raise ValueError(f'PAK directory corrupt at pos={pos}, start_offset={start}')
        nul = data.index(0, pos)
        name = data[pos:nul].decode('latin-1')
        pos = nul + 1
        if not name:
            break
        (end,) = struct.unpack_from('<i', data, pos)
        pos += 4
        if end == 0 or pos == first:
            end = len(data)
        if end != start:
            entries.append(PakEntry(name, start, end - start))
        if end == len(data):
            break
        start = end
    return entries


def load_pak(path: str) -> tuple[bytes, dict[str, PakEntry]]:
    with open(path, 'rb') as f:
        data = f.read()
    return data, {e.name: e for e in parse_pak(data)}


def read_entry(data: bytes, entry: PakEntry) -> bytes:
    return data[entry.offset:entry.offset + entry.size]
