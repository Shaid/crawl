"""AESOP/16 resource files (EYE.RES, HACK.RES, OPEN.RES).

Written from INTERP.EXE: header read at 0x1093e, block and entry seek at 0x10800, dictionary lookup at 0x1c120 and
its walk at 0x1c1ec / 0x1c21c. Layout and evidence: docs/aesop-formats.md section 1.
"""
import struct
from dataclasses import dataclass, field

AESOP_ID = b'AESOP/16 V1.00\0'
GLOBAL_HEADER_SIZE = 0x24
DIR_BLOCK_ITEMS = 128
DIR_BLOCK_SIZE = 4 + DIR_BLOCK_ITEMS + 4 * DIR_BLOCK_ITEMS  # 0x284
ENTRY_HEADER_SIZE = 12


@dataclass
class Entry:
    slot: int
    start: int          # of the entry's 12-byte header
    offset: int         # of its data
    size: int
    storage_time: int   # a DOS date and time
    attributes: int
    name: str = ''


@dataclass
class EyeRes:
    data: bytes
    file_size: int
    lost_space: int
    first_directory_block: int
    create_time: int
    modify_time: int
    dir_blocks: list = field(default_factory=list)  # (next, attributes[128], entry offsets[128])
    entries: dict = field(default_factory=dict)     # slot -> Entry
    table0: dict = field(default_factory=dict)      # name -> slot

    def resource_bytes(self, slot: int) -> bytes:
        e = self.entries[slot]
        return self.data[e.offset:e.offset + e.size]

    def find(self, name: str) -> Entry | None:
        slot = self.table0.get(name)
        return None if slot is None else self.entries.get(slot)


def parse_dictionary(blob: bytes) -> dict[str, str]:
    """A dictionary resource: a bucket table, then chains of (key, value) strings with their lengths in front."""
    if len(blob) < 2:
        raise ValueError('dictionary: too short')
    buckets = struct.unpack_from('<H', blob)[0]
    if not buckets or 2 + 4 * buckets > len(blob):
        raise ValueError('dictionary: bad bucket count')

    def string(p):
        """(text, next position); text is None for a length of 0, which ends a chain"""
        if p + 2 > len(blob):
            raise ValueError('dictionary: chain runs past the end')
        n = struct.unpack_from('<H', blob, p)[0]
        p += 2
        if not n:
            return None, p
        if p + n > len(blob) or blob[p + n - 1]:
            raise ValueError('dictionary: bad string')
        return blob[p:p + n - 1].decode('latin1'), p + n

    out = {}
    for p in struct.unpack_from(f'<{buckets}I', blob, 2):
        if p and p < 2 + 4 * buckets:
            raise ValueError('dictionary: bad chain offset')
        while p:
            key, p = string(p)
            if key is None:
                break
            value, p = string(p)
            if value is None:
                raise ValueError('dictionary: key without a value')
            out.setdefault(key, value)      # the program takes the first match
    return out


def load(path) -> EyeRes:
    with open(path, 'rb') as f:
        data = f.read()
    # the 16th byte is left-over memory in Dungeon Hack's files
    if len(data) < GLOBAL_HEADER_SIZE or data[:len(AESOP_ID)] != AESOP_ID:
        raise ValueError(f'{path}: not an AESOP/16 resource file')
    res = EyeRes(data, *struct.unpack_from('<5I', data, 16))
    if res.file_size > len(data):
        raise ValueError(f'{path}: cut short')

    at, seen = res.first_directory_block, set()
    while at:
        if at in seen or at + DIR_BLOCK_SIZE > len(data):
            raise ValueError(f'{path}: bad directory block')
        seen.add(at)
        following = struct.unpack_from('<I', data, at)[0]
        attributes = tuple(data[at + 4:at + 4 + DIR_BLOCK_ITEMS])
        offsets = struct.unpack_from(f'<{DIR_BLOCK_ITEMS}I', data, at + 4 + DIR_BLOCK_ITEMS)
        for i, start in enumerate(offsets):
            if not start:
                continue
            slot = DIR_BLOCK_ITEMS * len(res.dir_blocks) + i
            if start + ENTRY_HEADER_SIZE > len(data):
                raise ValueError(f'{path}: bad entry {slot}')
            when, attr, size = struct.unpack_from('<3I', data, start)
            offset = start + ENTRY_HEADER_SIZE
            if offset + size > len(data):
                raise ValueError(f'{path}: bad entry {slot}')
            res.entries[slot] = Entry(slot, start, offset, size, when, attr)
        res.dir_blocks.append((following, attributes, offsets))
        at = following

    if 0 in res.entries:
        res.table0 = {name: int(slot) for name, slot in parse_dictionary(res.resource_bytes(0)).items()}
        for name, slot in res.table0.items():
            if slot in res.entries:
                res.entries[slot].name = name
    return res
