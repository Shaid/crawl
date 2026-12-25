"""Who may be added to the party: the test inside the party menu's "add"
(0x2480C, from 0x2493A to where it either takes the character, 0x24A36, or
turns it away, 0x24A5A), on made-up members. Writes vectors/add.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/add.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A4, UC_M68K_REG_A5, UC_M68K_REG_A7, UC_M68K_REG_D2, UC_M68K_REG_D4, UC_M68K_REG_D5

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN, STACK_TOP  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/add.json.gz'
PARTY, WORDS, FRAME = SYN + 0x1000, SYN + 0x20000, SYN + 0x8000
TAKEN, REFUSED = 0x24A36, 0x24A5A


def main():
    g = Gsf()
    r = random.Random(2480)
    end = {}

    def stop(uc, address, size, user):
        end['at'] = address
        uc.emu_stop()

    for at in (TAKEN, REFUSED):
        g.uc.hook_add(UC_HOOK_CODE, stop, begin=at, end=at)

    def member():
        m = [r.choice([0, 0, 0, 0x7F, 0x80, 0xB0]), r.choice([0, 0, 1, 5]), r.choice([0, 0, 1, 3]), r.randrange(9), r.randrange(6)]
        return m  # +0xF7, paladin level, ranger level, alignment, an unread byte (+0x127)

    def record(m):
        b = bytearray(0x1B2)
        b[0xF7], b[0x10D], b[0x10E], b[0x11C], b[0x127] = m
        b[0] = ord('A')
        return b

    cases = []
    for _ in range(4000):
        party = [member() for _ in range(r.randrange(1, 9))]
        who = member()
        size = r.choice([len(party), len(party), 8, 7])
        at = PARTY
        for i, m in enumerate(party):
            b = record(m)
            b[0x18E:0x192] = (at + 0x200 if i + 1 < len(party) else 0).to_bytes(4, 'big')
            g.w(at, bytes(b))
            at += 0x200
        cand = at
        g.w(cand, bytes(record(who)))
        g.w32(g.a4 - 0x2A1E, PARTY)
        g.w32(g.a4 - 0x29E8, WORDS)
        g.w16(WORDS + 0xFE7C, size)
        g.w32(FRAME - 0x12, cand)
        g.uc.reg_write(UC_M68K_REG_A4, g.a4)
        g.uc.reg_write(UC_M68K_REG_A5, FRAME)
        g.uc.reg_write(UC_M68K_REG_A7, STACK_TOP - 0x200)
        for reg in (UC_M68K_REG_D2, UC_M68K_REG_D4, UC_M68K_REG_D5):
            g.uc.reg_write(reg, 0)
        end.clear()
        g.uc.emu_start(0x2493A, 0, count=100000)
        cases.append([party, who, size, end['at'] == TAKEN])
    print(len(cases), 'taken', sum(c[3] for c in cases))
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))


if __name__ == '__main__':
    main()
