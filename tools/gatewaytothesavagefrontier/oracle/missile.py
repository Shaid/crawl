"""The flying missile 0x29D7C as far as it moves the view: made-up places and
windows, drawing replaced. Writes vectors/missile.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/missile.py
"""
import gzip
import json
import random
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/missile.json.gz'
FIELD = SYN + 0x2000


def main():
    g = Gsf()
    r = random.Random(24)
    for at in (0x29D5E, 0x2B564, 0x2BC86, 0x2BBC6, 0x395AE, 0x2B544, 0x2B99C):
        g.stub_at(at, f's{at:x}')
    g.w32(g.a4 - 0x2942, FIELD)
    cases, hung = [], 0
    while len(cases) < 1500:
        x1, y1, x2, y2 = r.randrange(50), r.randrange(25), r.randrange(50), r.randrange(25)
        if max(abs(x2 - x1), abs(y2 - y1)) < 2:
            continue
        vx, vy = max(0, min(43, x1 + r.randrange(-12, 7))), max(0, min(18, y1 + r.randrange(-12, 7)))
        g.w16(FIELD + 2, vx)
        g.w16(FIELD + 4, vy)
        g.w8(g.a4 - 0x29D6, 5)
        try:
            g.call(0x29D7C, ('w', x1), ('w', y1), ('w', x2), ('w', y2), ('b', 1), ('b', 0), count=1_000_000)
            cases.append([x1, y1, x2, y2, vx, vy, g.r16(FIELD + 2), g.r16(FIELD + 4)])
        except AssertionError:
            # some long flights cycle for ever in the game
            hung += 1
            cases.append([x1, y1, x2, y2, vx, vy])
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'flights,', hung, 'of them never end,', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
