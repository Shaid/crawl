"""The screen frame: what the game's frame routines ask the blitter to draw.
Writes vectors/frame.json.gz (positions and tile numbers only).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/frame.py

The image draw 0x48FD8(row, column, slot, image), the rectangle fill 0x4C6C4
and the random pick 0x46FA2(n) are stubbed; the picks are made up and recorded.
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf  # noqa: E402
from script_mem import Rng  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/frame.json.gz'
# our name for each entry point
FRAMES = {'plain': 0x4680A, 'split13': 0x46858, 'adventure': 0x46A0E, 'camp': 0x46AF4, 'split16': 0x46BCE, 'split16v': 0x46BDE}


def main():
    g = Gsf()
    ops, picks = [], []
    rng = [Rng(1)]

    def draw():
        _, row, col, slot, image = g.calls.pop()
        ops.append(['t', row, col, slot, image])
        return 0

    def fill():
        ops.append(['f', *g.calls.pop()[1:]])
        return 0

    def pick():
        _, n = g.calls.pop()
        v = 0 if n <= 1 else rng[0].next() % n
        picks.append([n, v])
        return v

    g.stub_at(0x48FD8, 'image', 'wwww', ret=draw)
    g.stub_at(0x4C6C4, 'fill', 'wwwww', ret=fill)
    g.stub_at(0x46FA2, 'pick', 'w', ret=pick)
    g.stub_at(0x2B544, 'begin')
    g.stub_at(0x2B564, 'end')
    out = {}
    for name, at in FRAMES.items():
        runs = []
        for seed in range(6):
            ops.clear()
            picks.clear()
            rng[0] = Rng(100 + seed)
            g.call(at, count=2000000)
            runs.append({'picks': [list(p) for p in picks], 'ops': [list(o) for o in ops]})
        out[name] = runs
        print(name, len(runs[0]['ops']), len(runs[0]['picks']), sorted({o[4] for o in runs[0]['ops'] if o[0] == 't'}))
    OUT.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))


main()
