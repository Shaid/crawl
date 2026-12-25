"""The attribute recalculation 0x1ED54 on made-up characters, items and
effects; drawing and the heap are stubbed, the end handler of a removed effect
is noted and not run. Writes vectors/recalc.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/recalc.py
"""
import gzip
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from camp import Camp, MEMBER  # noqa: E402
from gsf import SYN  # noqa: E402
from script_mem import Rng  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/recalc.json.gz'
ITEM = SYN + 0x30000


def main():
    c, r = Camp(), Rng(41)
    g = c.g
    g.uc.hook_del(g.stubs.pop(0x1ED54))
    limits = [7, 9, 6, 8, 9, 5, 10, 12]  # made up, so none of the game's own are stored
    n = lambda k: r.next() % k
    pick = lambda v: v[n(len(v))]
    rows = []
    for case in range(2400):
        stat = case % 6
        c.reset(seed=900 + case)
        g.w(g.a4 - 0x5E9D, bytes(limits))
        rec = {0x78: 1 + n(120), 0x12D: 1 + n(90), 0xE6: pick([0, 0, 1, 4]), 0x1C: pick([0, 50, 90, 100]), 0x1D: pick([0, 30, 99, 100])}
        rec[0x1A9] = n(rec[0x78] + 1)
        for a in range(0x10, 0x1C, 2):
            rec[a] = pick([3, 6, 7, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 25])
            rec[a + 1] = 3 + n(20)
        for a in list(range(0x10A, 0x112)) + list(range(0x112, 0x11A)):
            rec[a] = 1 + n(14) if n(5) == 0 else 0
        items = []
        for _ in range(n(4)):
            item = bytearray(0x46)
            item[0x35] = pick([0, 1, 1, 1])
            item[0x40] = n(8)
            item[0x41] = 0x80 | pick([0, 2, 5, 6, 8, 8, 10, 12, 13, 3]) if n(8) else n(128)
            items.append(bytes(item))
        if not any(rec[a] for a in range(0x10A, 0x112)):
            rec[0x10A + n(8)] = 1 + n(14)  # no class at all divides by zero in the game
        ids = [0x26, 0x92, 0x0C, 0x44, 0x0E, 0x3E, 1]
        effects = [[pick(ids), n(100), pick([101, 102, 103, 106, 108, 1, 19, 25, 70, 119, 125, n(256)]), pick([0, 0, 1])] for _ in range(n(4))]
        m = {'record': sorted([k, v & 0xFF] for k, v in rec.items() if v), 'effects': effects}
        c.put([m])
        g.w32(MEMBER + 0x152, ITEM if items else 0)
        for i, item in enumerate(items):
            b = bytearray(item)
            b[0x2A:0x2E] = struct.pack('>I', ITEM + 0x80 * (i + 1) if i + 1 < len(items) else 0)
            g.w(ITEM + 0x80 * i, bytes(b))
        g.call(0x1ED54, ('l', MEMBER), ('b', stat), count=2000000)
        out = c.changes([m])[0]
        out['record'] = [[i, v] for i, v in out['record'] if not 0x152 <= i < 0x156]
        rows.append({'stat': stat, 'member': m, 'items': [b.hex() for b in items], 'out': out})
    OUT.write_bytes(gzip.compress(json.dumps({'limits': limits, 'rows': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
