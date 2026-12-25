"""The two compression methods of the Eye of the Beholder / Lands of Lore picture container.

Our own code. Method 4 (LCW) and method 3 (run-length) are written from the two unpackers in the retail DOS `EOB.EXE`
(segment 1d9a, offsets 0x13 and 0x113; see tools/eotb/lcw.ts and tools/eotb/codec_oracle/). The Amiga files store
the run-length long count the other way round: with that order every such file is consumed exactly and gives exactly
its declared size (checked on the data, not on an Amiga routine).

Container: u16 file size, u16 method (0 = stored, 3, 4), u32 unpacked size, u16 palette size, palette, data.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass


def decode_frame4(src: bytes, dst_size: int) -> bytes:
    """LCW into a zeroed buffer of dst_size bytes; IndexError if the source ends inside a command."""
    out = bytearray(dst_size)
    at = 0
    length = 0

    def word() -> int:
        nonlocal at
        value = src[at] | src[at + 1] << 8
        at += 2
        return value

    def copy(start: int, count: int) -> None:
        nonlocal length
        for i in range(min(count, dst_size - length)):
            j = start + i
            out[length] = out[j] if 0 <= j < dst_size else 0
            length += 1

    while length < dst_size:
        command = src[at]
        at += 1
        if command < 0x80:
            back = (command & 0x0F) << 8 | src[at]
            at += 1
            copy(length - back, (command >> 4) + 3)
        elif command == 0x80:
            break
        elif command < 0xC0:
            for _ in range(min(command & 0x3F, dst_size - length)):
                out[length] = src[at]
                at += 1
                length += 1
        elif command == 0xFE:
            count = min(word(), dst_size - length)
            out[length:length + count] = bytes([src[at]]) * count
            at += 1
            length += count
        elif command == 0xFF:
            count = word()
            copy(word(), count)
        else:
            copy(word(), (command & 0x3F) + 3)
    return bytes(out)


def decode_frame3(src: bytes, dst_size: int, is_amiga: bool = False) -> bytes:
    """Run-length: c > 0 copies c bytes, c < 0 repeats the next byte -c times, c = 0 reads a word count first
    (big-endian in DOS files, little-endian in Amiga files). Stops at dst_size or at the end of the source."""
    out = bytearray()
    at = 0
    while len(out) < dst_size and at < len(src):
        c = src[at]
        at += 1
        if 0 < c < 0x80:
            out += src[at:at + c]
            at += c
            continue
        if c:
            count = 256 - c
        else:
            high, low = (src[at + 1], src[at]) if is_amiga else (src[at], src[at + 1])
            count = high << 8 | low
            at += 2
        out += bytes([src[at]]) * min(count, dst_size - len(out))
        at += 1
    return bytes(out[:dst_size])


@dataclass
class KyraBitmap:
    comp_type: int
    img_size: int
    pal_size: int
    palette: bytes
    payload: bytes


def parse_header(chunk: bytes) -> KyraBitmap:
    _file_size, method, size, pal_size = struct.unpack_from('<HHIH', chunk, 0)
    return KyraBitmap(method, size, pal_size, chunk[10:10 + pal_size], chunk[10 + pal_size:])


def decompress_bitmap(chunk: bytes) -> tuple[KyraBitmap, bytes]:
    header = parse_header(chunk)
    if header.comp_type == 0:
        return header, header.payload[:header.img_size]
    if header.comp_type == 3:
        return header, decode_frame3(header.payload, header.img_size)
    if header.comp_type == 4:
        return header, decode_frame4(header.payload, header.img_size)
    raise NotImplementedError(f'compression method {header.comp_type} is not implemented (0, 3 and 4 are)')
