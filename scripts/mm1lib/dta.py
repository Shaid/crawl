"""MM1 (DOS) picture containers and the run-length coding in them (our own code).

Derived from our verified ports of the game's own routines (`tools/mm1/screen.ts`: `readPixMem`, `readScrMem`,
`nextwall` CODE+0x1504, `gettitle` CODE+0xDC8C).

Container (`WALLPIX.DTA`, `MONPIX.DTA`): u16 size of the index, one u32 offset per entry counted from the end of the
index, then the entries, each a u16 length and that many bytes. A title file `SCREENn` is one such entry alone.

Coding: a byte 0x7B is followed by a count and a value and stands for count + 1 copies; any other byte is itself.
The bytes fill a picture column by column (one byte is four 2-bit pixels, high bits first).
"""
from __future__ import annotations

import struct
from dataclasses import dataclass
from pathlib import Path

RUN_MARKER = 0x7B
# the sixteen colours of the EGA's power-on palette (the game makes no palette call on that adapter)
EGA_RGB = [(0, 0, 0), (0, 0, 170), (0, 170, 0), (0, 170, 170), (170, 0, 0), (170, 0, 170), (170, 85, 0), (170, 170, 170),
           (85, 85, 85), (85, 85, 255), (85, 255, 85), (85, 255, 255), (255, 85, 85), (255, 85, 255), (255, 255, 85),
           (255, 255, 255)]


@dataclass
class DtaContainer:
    data: bytes
    index_size: int
    offsets: tuple
    payload_base: int

    @property
    def count(self) -> int:
        return len(self.offsets)

    def entry(self, i: int) -> bytes:
        """Entry i with its length word, up to the next entry's start."""
        start = self.payload_base + self.offsets[i]
        end = self.payload_base + self.offsets[i + 1] if i + 1 < self.count else len(self.data)
        return self.data[start:end]

    def entries(self) -> list[bytes]:
        return [self.entry(i) for i in range(self.count)]


def read_dta(path: str | Path) -> DtaContainer:
    data = Path(path).read_bytes()
    (size,) = struct.unpack_from('<H', data, 0)
    if not size or size % 4:
        raise ValueError(f'DTA index size {size} is not a positive multiple of 4')
    return DtaContainer(data, size, struct.unpack_from(f'<{size // 4}I', data, 2), 2 + size)


def entry_payload(entry: bytes) -> bytes:
    """The bytes behind an entry's length word, which must say exactly how many there are."""
    (length,) = struct.unpack_from('<H', entry, 0)
    if length != len(entry) - 2:
        raise ValueError(f'entry size word {length} != payload length {len(entry) - 2}')
    return entry[2:]


def unpack_columns(stream: bytes, width: int, height: int, at: int = 0) -> tuple[bytearray, int]:
    """One picture of `width` bytes a line, filled column by column, from `stream` at `at`; also the position after it.
    What is left of a run when the picture is full is dropped; a stream that ends early leaves zeros."""
    out = bytearray(width * height)
    size, x, y = len(stream), 0, 0
    while at < size:
        value = stream[at]
        at += 1
        count = 1
        if value == RUN_MARKER:
            if at + 2 > size:
                break
            count, value = stream[at] + 1, stream[at + 1]
            at += 2
        for _ in range(count):
            out[y * width + x] = value
            y += 1
            if y >= height:
                y = 0
                x += 1
                if x == width:
                    return out, at
    return out, at


def pixels_of(packed: bytes, indexes: list[int]) -> list[int]:
    """Four pixels a byte, high bits first, each looked up in the four colours."""
    return [indexes[(b >> shift) & 3] for b in packed for shift in (6, 4, 2, 0)]


def decode_screen(stream: bytes, w: int, h: int, indexes: list[int]) -> tuple[list[int], int]:
    """A w x h picture of colour indices and the number of stream bytes used."""
    if w % 4:
        raise ValueError(f'decode_screen: width {w} not a multiple of 4')
    packed, used = unpack_columns(stream, w // 4, h)
    return pixels_of(packed, indexes), used


def decode_screen_rgba(stream: bytes, w: int, h: int, indexes: list[int]) -> tuple[list[int], int]:
    """`decode_screen` with each pixel as its EGA colour (an (r, g, b) tuple)."""
    pixels, used = decode_screen(stream, w, h, indexes)
    return [EGA_RGB[p] for p in pixels], used
