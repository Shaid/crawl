"""The forward step (0x346C0, with its move 0x33ECE) and the clock (0x19886) on
synthetic maps; sound, drawing and ageing stubbed. Writes vectors/move.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/move.py
"""
import gzip
import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_spec = importlib.util.spec_from_file_location('tsf_view', HERE / 'view.py')
tv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tv)
base, WORDS, GEO = tv.base, tv.WORDS, tv.GEO
OUT = HERE.parent / 'vectors/move.json.gz'
FORWARD, CLOCK, AGE = 0x346C0, 0x19886, 0x19650


class Move(tv.View):
    def __init__(self):
        super().__init__()
        g = self.g
        for name, off in (('sound', 0x79DA), ('a', 0x7854), ('b', 0x7E60), ('c', 0x7D5E), ('d', 0x79F8), ('e', 0x79F2)):
            g.stub_at(g.jt(off), name, 'w' if name == 'sound' else '')
        g.stub_at(AGE, 'age', '')

    def forward(self, c):
        g, a4 = self.g, self.g.a4
        self.set(c)
        g.w16(a4 - 0x2A3C, c['x'])
        g.w16(a4 - 0x2A3A, c['y'])
        g.w8(a4 - 0x2A38, c['facing'])
        g.w8(a4 - 0x2ABA, 4)
        self.word(3, c['blocked'])
        self.word(0x19, c['search'])
        for i, v in enumerate(c['clock']):
            self.word(5 + i, v)
        g.calls.clear()
        g.call(FORWARD, count=300000)
        return {
            'x': g.r16(a4 - 0x2A3C), 'y': g.r16(a4 - 0x2A3A), 'blocked': g.r16(WORDS + 6),
            'clockAfter': [g.r16(WORDS + 2 * (5 + i)) for i in range(7)],
        }


def case(n):
    r = base.Rng(n * 104729 + 5)
    x, y, facing = r.next() % 16, r.next() % 16, 2 * (r.next() % 4)
    if n % 4 == 0:  # at an edge, facing out
        if facing in (0, 4):
            y = 0 if facing == 0 else 15
        else:
            x = 0 if facing == 6 else 15
    limits = [10, 10, 6, 24, 30, 12, 256]
    near = r.next() % 2
    return {
        'map': n % 40 + 1, 'density': 1 + r.next() % 6, 'level': [0, 10, 5, 33][r.next() % 4],
        'x': x, 'y': y, 'facing': facing, 'sky': 9, 'large': [0, 0, 0], 'hour': 0,
        'blocked': [0, 0, 0, 0, 0, 0xFF, 1, 0x100][r.next() % 8], 'search': r.next() % 4,
        'clock': [(lim - 1 - r.next() % 2) % lim if near else r.next() % lim for lim in limits],
    }


def main():
    m = Move()
    moves = []
    for n in range(1500):
        c = case(n)
        c['out'] = m.forward(c)
        moves.append(c)
    moved = sum((c['out']['x'], c['out']['y']) != (c['x'], c['y']) for c in moves)
    OUT.write_bytes(gzip.compress(json.dumps({'moves': moves}, separators=(',', ':')).encode(), mtime=0))
    print(f'{len(moves)} steps, {moved} moved -> {OUT}')


if __name__ == '__main__':
    main()
