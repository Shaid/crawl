"""The outdoor map drawer 0x43AA6 and the redraw's look ahead 0x44E10 on
made-up maps, with tile drawing replaced. Writes vectors/overland.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/overland.py
"""
import base64
import gzip
import json
import random
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/overland.json.gz'
MAP, AREA = SYN + 0x2000, SYN + 0x10000


def main():
    g = Gsf()
    r = random.Random(23)
    a4 = g.a4
    drawn = []

    def tile():
        _, col, row, t, a, b = g.calls[-1]
        assert a == 1
        drawn.append([col, row, t, b])
        return 0

    g.stub_at(0x40BEE, 'tile', 'bbwbb', ret=tile)
    for off in (0x7D10, 0x7FC8, 0x7D0A):
        g.stub(off, f's{off:x}')
    g.w32(a4 - 0x7F6, MAP)
    g.w32(a4 - 0x2A26, AREA)
    draws, looks = [], []
    for _ in range(300):
        planes = bytes(r.randrange(256) for _ in range(256))
        g.w(MAP, planes)
        x, y, f = r.randrange(16), r.randrange(16), r.randrange(4) * 2
        drawn.clear()
        g.call(0x43AA6, ('b', x), ('b', y), ('b', f), count=200000)
        draws.append([base64.b64encode(planes).decode(), x, y, f, [c for cell in drawn for c in cell]])
    for _ in range(3000):
        planes = bytes(r.choice([0, r.randrange(256)]) for _ in range(1024))
        g.w(MAP, planes)
        x, y, f = r.randrange(16), r.randrange(16), r.randrange(4) * 2
        level, dungeon = r.choice([0, 10, 22]), r.randrange(2)
        g.w8(a4 - 0x9CC, level)
        g.w16(AREA + 2 * 0x4BE6, dungeon)
        g.w8(a4 - 0x2805, x)
        g.w8(a4 - 0x2803, y)
        g.w8(a4 - 0x2802, f)
        g.call(0x44E10, count=200000)
        looks.append([base64.b64encode(planes).decode() if len(looks) < 100 else len(looks) % 100, x, y, f, level, dungeon,
                      g.r(a4 - 0x2801, 1)[0], g.r16(AREA + 2 * 0x4CF6), g.r(a4 - 0x2800, 1)[0]])
        if len(looks) > 100:                      # reuse the stored maps
            stored = base64.b64decode(looks[looks[-1][0]][0])
            g.w(MAP, stored)
            g.call(0x44E10, count=200000)
            looks[-1][6:] = [g.r(a4 - 0x2801, 1)[0], g.r16(AREA + 2 * 0x4CF6), g.r(a4 - 0x2800, 1)[0]]
    OUT.write_bytes(gzip.compress(json.dumps({'draws': draws, 'looks': looks}, separators=(',', ':')).encode(), mtime=0))
    print(len(draws), 'maps,', len(looks), 'looks,', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
