"""Which lines the party menu 0x285F2 offers: run to the menu selector 0x26452
and read the flags. Writes vectors/partymenu.json.gz (made-up parties).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/partymenu.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_PC

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, STOP, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/partymenu.json.gz'
MEMBERS, AREA, WORDS = SYN + 0x1000, SYN + 0x10000, SYN + 0x20000
FLAGS = [0x6DFE - 6 * i for i in range(12)]   # create .. exit


def main():
    g = Gsf()
    human = {}
    g.stub(0x7884, 'canChange', 'l', ret=lambda: human['can'])
    g.stub(0x7896, 'race', 'l', ret=lambda: human['race'])
    for off in (0x7E3C, 0x7D04, 0x7D10, 0x785A, 0x7E0C):
        g.stub(off, 'draw')
    g.uc.hook_add(UC_HOOK_CODE, lambda uc, *a: uc.reg_write(UC_M68K_REG_PC, STOP), begin=0x26452, end=0x26452)
    r = random.Random(3)
    data_flags = {at: g.r(g.a4 - at, 1)[0] for at in FLAGS}
    cases = []
    for _ in range(600):
        n = r.choice([0, 1, 2, 5, 6, 7, 8])
        npc = [r.choice([0, 0, 0x7F, 0x80, 0xB1]) for _ in range(n)]
        current = r.randrange(n) if n else -1
        case = {
            'kinds': npc, 'current': current, 'trainer': r.choice([0, 0, 1, 0xFF, 0x100]),
            'camped': r.choice([0, 0, 1]), 'load': r.choice([0, 1]), 'can': r.choice([0, 1]), 'human': r.choice([0, 1]),
        }
        human.update(can=case['can'], race=0x11 if case['human'] else 0x12)
        for at, v in data_flags.items():
            g.w8(g.a4 - at, v)
        for i, f7 in enumerate(npc):
            g.w(MEMBERS + 0x400 * i, bytes(0x1B2))
            g.w8(MEMBERS + 0x400 * i + 0xF7, f7)
            g.w32(MEMBERS + 0x400 * i + 0x18E, MEMBERS + 0x400 * (i + 1) if i + 1 < n else 0)
        g.w32(g.a4 - 0x2A1E, MEMBERS if n else 0)
        g.w32(g.a4 - 0x2A1A, MEMBERS + 0x400 * current if n else 0)
        g.w32(g.a4 - 0x2A26, AREA)
        g.w32(g.a4 - 0x29E8, WORDS)
        g.w16(AREA + 0x99FA, case['camped'])
        g.w16(WORDS + 0xFD50, case['trainer'])
        sp_word = case['load'] << 8
        try:
            g.call(0x285F2, ('w', sp_word))
        except AssertionError:
            raise
        case['flags'] = [1 if g.r(g.a4 - at, 1)[0] else 0 for at in FLAGS]
        cases.append(case)
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'cases; lines offered', [sum(c['flags'][i] for c in cases) for i in range(12)])


if __name__ == '__main__':
    main()
