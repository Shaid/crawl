"""The palette of screen mode 0 (the combat screen): 0x10028 patches the table at
A4-0x7494 by where the party is and loads it. Run on a made-up table. Writes
vectors/palette.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/palette.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/palette.json.gz'


def main():
    g = Gsf()
    loaded = []
    g.stub(0x7662, 'load', 'l', ret=lambda: loaded.append(g.r(g.calls[-1][1], 96)) or 0)
    r = random.Random(5)
    cases = []
    for i in range(60):
        table = bytes(r.randrange(256) for _ in range(96))
        place = {'flooded': r.choice([0, 0, 1, 0x100]), 'dungeon': r.choice([0, 1, 0x100])}
        g.w(g.a4 - 0x7494, table)
        g.w32(g.a4 - 0x2A26, SYN)
        g.w16(SYN + 0x99EE, place['flooded'])
        g.w16(SYN + 0x97CC, place['dungeon'])
        g.w16(g.a4 - 0x7498, 3)
        g.w16(g.a4 - 0x749A, 0)
        loaded.clear()
        g.call(0x10028)
        cases.append({'table': table.hex(), **place, 'out': loaded[0].hex()})
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'cases')


if __name__ == '__main__':
    main()
