#!/usr/bin/env python3
"""Reader for the DOS archive MM3.CC of Might and Magic III.

Our own code, written from the game's program (MM3.EXE, unpacked in memory). The addresses below are offsets in the
program's file segment, which starts at 0x124F0 of the unpacked load image. Format, evidence and method:
docs/mm3/dosvga/cc-archive.md.

  u16 count, then count x 8 scrambled bytes: u16 hash, u24 offset, u16 size, u8 zero. All little endian.
  A packed entry: 2 fill bytes, u16 big endian size after unpacking, then LZSS with adaptive Huffman codes.
"""
from __future__ import annotations

from dataclasses import dataclass

ENTRY_SIZE = 8
HEAD_SIZE = 4                       # two fill bytes and the size, in front of a packed stream

# Sizes the unpacker uses (0x389 to 0x3FB)
WINDOW = 4096
MAX_LEN = 60
MIN_LEN = 3
SYMBOLS = 256 + MAX_LEN - MIN_LEN + 1   # 314: the byte values, then the lengths 3 to 60
NODES = 2 * SYMBOLS - 1                 # 627 nodes, the root is the last
ROOT = NODES - 1
REBUILD_AT = 0x8000                     # the root's count at which all counts are halved


@dataclass(frozen=True)
class CCFile:
    hash: int
    offset: int
    comp_size: int


def _distance_tables() -> tuple:
    """For each value of the next 8 bits: the upper 6 bits of the distance, and how many more bits follow.

    The 64 upper values have codes of 3 to 8 bits, handed out in rising order; after the code come 6 plain bits.
    The program holds the finished tables (0x28DC and 0x27DC); this rule gives the same ones.
    """
    high, extra = [], []
    value = 0
    for length, how_many in zip(range(3, 9), (1, 3, 8, 12, 24, 16)):
        for _ in range(how_many):
            span = 1 << (8 - length)
            high += [value << 6] * span
            extra += [length - 2] * span
            value += 1
    return tuple(high), tuple(extra)


DISTANCE_HIGH, DISTANCE_EXTRA = _distance_tables()


def hash_filename(name: str) -> int:
    """The 16-bit key of a file name (0x28D): rotate left by 9, add the character in upper case."""
    h = 0
    for c in name.encode('latin-1'):
        c &= 0x7F
        if c >= 0x60:
            c -= 0x20
        h = (((h << 9) | (h >> 7)) + c) & 0xFFFF
    return h


def decrypt_header(buf: bytearray) -> None:
    """Unscramble the directory in place (0x1BC). `buf` starts behind the count."""
    key = 0xAC
    for i, b in enumerate(buf):
        buf[i] = (((b << 2) | (b >> 6)) + key) & 0xFF
        key = (key + 0x67) & 0xFF


def parse(data: bytes) -> tuple:
    """The directory of an archive, and the data itself."""
    if len(data) < 2:
        raise ValueError('not an archive: no entry count')
    count = int.from_bytes(data[:2], 'little')
    head = bytearray(data[2:2 + count * ENTRY_SIZE])
    if len(head) != count * ENTRY_SIZE:
        raise ValueError('not an archive: the directory is cut short')
    decrypt_header(head)
    files = []
    for p in range(0, len(head), ENTRY_SIZE):
        files.append(CCFile(int.from_bytes(head[p:p + 2], 'little'),
                            int.from_bytes(head[p + 2:p + 5], 'little'),
                            int.from_bytes(head[p + 5:p + 7], 'little')))
    return files, data


def _start_tree() -> tuple:
    """The tree before the first symbol (0x386): every symbol counts 1, neighbours are joined two by two."""
    count = [1] * SYMBOLS
    child = [NODES + s for s in range(SYMBOLS)]      # NODES + s is the leaf of symbol s
    parent = [0] * (NODES + SYMBOLS)
    for s in range(SYMBOLS):
        parent[NODES + s] = s
    for left in range(0, ROOT, 2):
        node = len(count)
        count.append(count[left] + count[left + 1])
        child.append(left)
        parent[left] = parent[left + 1] = node
    count.append(0xFFFF)                             # a stop behind the root
    return count, child, parent


def _rebuild(count: list, child: list, parent: list) -> None:
    """Halve all counts and build the tree again (0x450).

    The program's own routine has two faults and spoils its tables here; no entry of MM3.CC is long enough to get
    this far. This does what the routine is meant to do (see the format page).
    """
    leaves = [i for i in range(NODES) if child[i] >= NODES]
    new_count = [(count[i] + 1) >> 1 for i in leaves]
    new_child = [child[i] for i in leaves]
    for left in range(0, ROOT, 2):
        total = new_count[left] + new_count[left + 1]
        at = len(new_count)
        while total < new_count[at - 1]:             # behind the nodes with the same count
            at -= 1
        new_count.insert(at, total)
        new_child.insert(at, left)
    count[:NODES] = new_count
    child[:] = new_child
    for i, c in enumerate(child):
        parent[c] = i
        if c < NODES:
            parent[c + 1] = i


def _unpack(data: bytes, start: int, out_size: int, fill: bytes) -> tuple:
    """Unpack from data[start:]. Returns the bytes and the number of bits used; EOFError when the stream runs out."""
    count, child, parent = _start_tree()
    high, extra = DISTANCE_HIGH, DISTANCE_EXTRA
    # The window is the output itself with one window of fill bytes in front. The fill is laid from place 0 of the
    # program's window and writing starts at place 4096 - 60; both are even, so the two fill bytes keep their order.
    out = bytearray(fill * (WINDOW // 2))
    append = out.append
    end = WINDOW + out_size
    pos, size = start, len(data)
    bits = have = 0                                  # `have` bits are waiting in the low end of `bits`

    while len(out) < end:
        node = child[ROOT]
        while node < NODES:
            if not have:
                chunk = data[pos:pos + 6]
                if not chunk:
                    raise EOFError('the packed stream ends too early')
                pos += len(chunk)
                bits = int.from_bytes(chunk, 'big')
                have = 8 * len(chunk)
            have -= 1
            node = child[node + ((bits >> have) & 1)]

        # Count the symbol, from its leaf up to the root (0x502 to 0x56E)
        if count[ROOT] == REBUILD_AT:
            _rebuild(count, child, parent)
        at = parent[node]
        while True:
            n = count[at] + 1
            count[at] = n
            if n > count[at + 1]:
                # Change places with the last node that has a smaller count.
                to = at + 2
                while n > count[to]:
                    to += 1
                to -= 1
                count[at] = count[to]
                count[to] = n
                a, b = child[at], child[to]
                child[at], child[to] = b, a
                parent[a] = to
                if a < NODES:
                    parent[a + 1] = to
                parent[b] = at
                if b < NODES:
                    parent[b + 1] = at
                at = to
            at = parent[at]
            if not at:
                break

        symbol = node - NODES
        if symbol < 256:
            append(symbol)
            continue

        # A distance takes 9 to 14 bits.
        if have < 14:
            chunk = data[pos:pos + 6]
            pos += len(chunk)
            bits = ((bits & ((1 << have) - 1)) << (8 * len(chunk))) | int.from_bytes(chunk, 'big')
            have += 8 * len(chunk)
        if have >= 8:
            top = (bits >> (have - 8)) & 0xFF
        else:
            top = (bits << (8 - have)) & 0xFF
        more = extra[top]
        have -= 8 + more
        if have < 0:
            raise EOFError('the packed stream ends too early')
        # The code's own bits are shifted out of the low 6 (0x601).
        distance = (high[top] | ((bits >> have) & 0x3F)) + 1
        length = symbol - 256 + MIN_LEN
        src = len(out) - distance
        if distance >= length:
            out += out[src:src + length]
        else:
            piece = out[src:]
            out += (piece * (length // distance + 1))[:length]

    return bytes(out[WINDOW:end]), 8 * (min(pos, size) - start) - have


def lzhuf_decompress(data: bytes, out_size: int, init_value: int) -> bytes:
    """Unpack a stream without its 4-byte head.

    `init_value` is what the window holds at the start: a byte (0 to 255), or a larger number for the head's
    first two bytes read as a little endian word. All packed entries of MM3.CC have two equal bytes there.
    Raises EOFError when the stream holds less than `out_size` bytes.
    """
    if init_value < 0x100:
        init_value *= 0x101
    return _unpack(data, 0, out_size, init_value.to_bytes(2, 'little'))[0]


def extract_entry(data: bytes, entry: CCFile) -> tuple:
    """(contents, kind): 'lzhuf' unpacked, 'raw' stored as it is, or (None, 'invalid') outside the file.

    The archive has no mark for stored entries, and the program does not look for one: it unpacks everything it
    asks of MM3.CC. Here an entry counts as packed when its stream gives the size in its head and ends there, with
    less than one byte left over, as all 556 packed entries do.
    """
    end = entry.offset + entry.comp_size
    if end > len(data):
        return None, 'invalid'
    body = data[entry.offset:end]
    if len(body) > HEAD_SIZE:
        try:
            out, used = _unpack(body, HEAD_SIZE, int.from_bytes(body[2:4], 'big'), body[:2])
        except EOFError:
            return body, 'raw'
        if (used + 7) // 8 == len(body) - HEAD_SIZE:
            return out, 'lzhuf'
    return body, 'raw'
