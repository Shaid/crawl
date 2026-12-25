"""The computer's choice of spell (0x16394 with 0x161BA) on made-up fights.
The casting it leads to (0x19768), the search for somebody to heal (0x18F6C)
and the look for friends where an area spell would go off (0x160E0) are
stubbed with made-up answers. Writes vectors/choice.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/choice.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from ai import RECORDS, RSIZE, World  # noqa: E402
from gsf import SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/choice.json.gz'


def main():
    w = World()
    g, rnd = w.g, w.r
    state = {}

    def cast():
        _, ident, _quick, out = g.calls.pop()
        state['chosen'] = ident
        g.w8(out, 1)
        return 0

    g.stub_at(0x19768, 'cast', 'bbl', ret=cast)

    def answer(name):
        def f():
            g.calls.pop()
            v = rnd.randrange(2)
            state['answers'].append([name, v])
            return v
        return f

    g.stub_at(0x18F6C, 'heal', 'q', ret=answer('heal'))
    g.stub_at(0x160E0, 'friends', 'q', ret=answer('friends'))
    rows = []
    for case in range(600):
        v = w.setup()
        i = v['actor']
        at = RECORDS + i * 0x200
        memorised = [0] * 84
        for k in rnd.sample(range(84), rnd.choice([0, 1, 2, 4, 8])):
            memorised[k] = rnd.choice([3, 4, 9, 15, 20, 21, 23, 34, 47, 15, 15 | 0x80, 1, 2])
        g.w(at + 0x1E, bytes(memorised))
        g.w8(at + 0xF7, rnd.choice([0, 0x40, 0x80, 0xB2]))
        v['mayCast'] = rnd.choice([1, 1, 1, 0])
        g.w8(g.r32(at + 0x192) + 1, v['mayCast'])
        v['forced'] = rnd.choice([0, 0, 1])
        g.w8(w.a4(0x23D1), v['forced'])
        g.w32(w.a4(0x2A1A), at)
        v['f'][i]['record'] = bytes(g.r(at, RSIZE)).hex()
        state = {'chosen': 0, 'answers': []}
        w.picks.clear()
        g.calls.clear()
        g.call(0x16394, ('l', at), count=5_000_000)
        v['chosen'], v['answers'] = state['chosen'], state['answers']
        v['picks'] = [list(p) for p in w.picks]
        del v['types']
        rows.append(v)
    OUT.write_bytes(gzip.compress(json.dumps({'choices': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'choices,', sum(1 for r in rows if r['chosen']), 'cast;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
