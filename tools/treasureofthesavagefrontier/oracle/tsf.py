"""Treasures of the Savage Frontier (Amiga): the game's own code under Unicorn.

The executable is linked with AmigaDOS overlays (a resident root and six overlay
nodes). Here every hunk is loaded at its own address, all nodes at once, and the
overlay call stubs in the data hunk (`BSR.W manager; DC.B node, 0; DC.W offset`)
are rewritten to `JMP address`, so the overlay manager never runs. The order of
the stubs per hunk comes from the HUNK_OVERLAY table. Test oracle only.
"""
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
EXE = ROOT / 'data/ssi/TreasureSavageFrontNTSC/data/Treasure'
BASE = 0x10000


def load(path=EXE):
    """Return ([(address, bytearray)], {a4 offset of a stub: target}, data index)."""
    d = Path(path).read_bytes()
    w = lambda o: struct.unpack_from('>I', d, o)[0]
    hunks, sizes, addr = {}, {}, {}
    table = []
    o, index, a = 0, 0, BASE
    while o < len(d):
        kind = w(o) & 0x3FFFFFFF
        o += 4
        if kind == 0x3F3:
            total, first, last = w(o + 4), w(o + 8), w(o + 12)
            o += 16
            for i in range(first, last + 1):
                sizes[i] = (w(o) & 0x3FFFFFFF) * 4
                addr[i] = a
                a = (a + sizes[i] + 0xF) & ~0xF
                o += 4
            index = first
        elif kind in (0x3E9, 0x3EA, 0x3EB):
            ln = w(o) * 4
            hunks[index] = bytearray(sizes[index])
            o += 4
            if kind != 0x3EB:
                hunks[index][:ln] = d[o:o + ln]
                o += ln
        elif kind == 0x3EC:
            while True:
                cnt = w(o)
                o += 4
                if not cnt:
                    break
                target = w(o)
                o += 4
                for _ in range(cnt):
                    at = w(o)
                    o += 4
                    v = struct.unpack_from('>I', hunks[index], at)[0]
                    struct.pack_into('>I', hunks[index], at, (v + addr[target]) & 0xFFFFFFFF)
        elif kind == 0x3F2:
            index += 1
        elif kind == 0x3F5:
            n = w(o)
            table = [w(o + 4 + 4 * i) for i in range(n + 1)]
            o += 4 + 4 * (n + 1)
        elif kind == 0x3F6:
            pass
        else:
            raise ValueError(f'hunk block {kind:#x} at {o - 4:#x}')
    # the table: node count, (file offset, data offset << 16 | list index) per
    # node, then per node a zero-ended list of (hunk << 16 | routines)
    stubs, data = {}, hunks[1]
    for node in range(table[0]):
        start, ref = table[1 + 2 * node], table[2 + 2 * node]
        at, k = ref >> 16, ref & 0xFFFF
        i = 1 + k // 4
        while table[i]:
            hunk, count = table[i] >> 16, table[i] & 0xFFFF
            for _ in range(count):
                assert data[at:at + 2] == b'\x61\x00' and data[at + 4] == node + 1, f'no stub at data+{at:#x}'
                target = addr[hunk] + struct.unpack_from('>H', data, at + 6)[0]
                stubs[0x7FFE - at] = target
                data[at:at + 6] = b'\x4e\xf9' + struct.pack('>I', target)
                at += 8
            i += 1
    return [(addr[i], hunks[i]) for i in sorted(hunks)], stubs, 1


if __name__ == '__main__':
    hunks, stubs, _ = load()
    print(len(hunks), 'hunks', len(stubs), 'overlay stubs')
