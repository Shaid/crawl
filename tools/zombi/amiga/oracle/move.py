#!/usr/bin/env python3
"""Zombi movement oracle: the game's move(dir) routine (hunk 0 + $6254) under Unicorn (68000).

Display, sound, loading and death routines are stubbed and recorded as events.

  oracle/move.py synth   move-vectors.json  (made-up plans and location records, committed)
  oracle/move.py retail  move-retail.json   (SHA-256 over the user's plan and i-lieux)

A case is [location, floor, row, col, dir, held] -> [floor, row, col, events]; floor / row / col
are 1-based as the game keeps them. dir: 0 right, 1 left, 2 bottom, 3 top.
"""
import hashlib
import json
import random
import struct
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE
from unicorn.m68k_const import UC_CPU_M68K_M68000, UC_M68K_REG_A4, UC_M68K_REG_A7, UC_M68K_REG_D0

from hunk import ROOT, load

HERE = Path(__file__).resolve().parent
CODE, DATA = 0x100000, 0x140000
MOVE = CODE + 0x6254
SENTINEL, STACK = 0x2F0000, 0x1F0000
RECORDS, PLAN, MEMBERS = DATA + 0x491C, DATA + 0x4710, DATA + 0x603E
# routine -> (event name, number of stack longs it takes)
STUBS = {0x24A4: ('blocked', 0), 0x3E46: ('die', 2), 0x5088: ('enter', 1), 0x66DA: ('board', 0),
         0x67D2: ('drive', 0), 0x31DC: ('dropped', 0), 0x88C4: (None, 0)}


class M:
    def __init__(self):
        u = self.u = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        u.ctl_set_cpu_model(UC_CPU_M68K_M68000)
        u.mem_map(0, 0x300000)
        for base, data in load():
            u.mem_write(base, data)
        self.events = []
        for off, what in STUBS.items():
            u.mem_write(CODE + off, b'\x70\x00\x4e\x75')  # moveq #0,d0 / rts
            u.hook_add(UC_HOOK_CODE, self._stub, what, begin=CODE + off, end=CODE + off)

    def _stub(self, u, addr, size, what):
        name, n = what
        if not name:
            return
        sp = u.reg_read(UC_M68K_REG_A7)
        args = [struct.unpack('>I', u.mem_read(sp + 4 + 4 * i, 4))[0] for i in range(n)]
        if name == 'die':
            self.events.append(['die', args[1]])
        elif name == 'enter':
            self.events.append(['enter', args[0] & 0xFF])
        else:
            self.events.append([name])

    def world(self, plan, recs):
        """plan: 336 bytes (6 floors x 7 rows x 8 cols); recs: 4500 bytes (90 x 50)"""
        u = self.u
        mem = bytearray(7 * 72)
        for f in range(6):
            for r in range(7):
                for c in range(8):
                    mem[(f + 1) * 72 + (r + 1) * 9 + c + 1] = plan[(f * 7 + r) * 8 + c]
        u.mem_write(PLAN, bytes(mem))
        self.records = bytearray(91 * 65)
        for i in range(90):
            rec = recs[i * 50:(i + 1) * 50]
            at = (i + 1) * 65
            self.records[at:at + 10] = rec[:10]
            for row in range(4):
                self.records[at + 22 + 11 * row:at + 32 + 11 * row] = rec[10 + 10 * row:20 + 10 * row]

    def run(self, case):
        loc, floor, row, col, direction, held = case
        u = self.u
        u.mem_write(RECORDS, bytes(self.records))
        member = bytearray(58)
        member[0x2F:0x34] = bytes([floor, row, col, held, 0])
        u.mem_write(MEMBERS, bytes(member))
        u.mem_write(DATA + 0x6126, b'\0')
        u.mem_write(DATA + 0x61FC, bytes([loc]))
        u.mem_write(DATA + 0x621C, struct.pack('>I', 0 if self.records[loc * 65 + 9] else 1))
        u.mem_write(DATA + 0x6794, struct.pack('>I', 0))  # stack limit check
        u.mem_write(STACK, struct.pack('>II', SENTINEL, direction))
        u.reg_write(UC_M68K_REG_A7, STACK)
        u.reg_write(UC_M68K_REG_A4, DATA)
        u.reg_write(UC_M68K_REG_D0, 0)
        self.events = []
        u.emu_start(MOVE, SENTINEL, count=20000)
        m = u.mem_read(MEMBERS, 58)
        # slots the routine wrote: (location, record offset, value)
        after = u.mem_read(RECORDS, len(self.records))
        writes = [[i // 65, i % 65, after[i]] for i in range(len(after)) if after[i] != self.records[i]]
        return [m[0x2F], m[0x30], m[0x31], self.events + [['write', *w] for w in writes]]


def cases_for(plan, rng=None, held=(0, 0x29, 0x31)):
    out = []
    for f in range(6):
        for r in range(7):
            for c in range(8):
                loc = plan[(f * 7 + r) * 8 + c]
                if loc:
                    for d in range(4):
                        for h in held:
                            out.append([loc, f + 1, r + 1, c + 1, d, h])
    return out


def synth(seed=7):
    rng = random.Random(seed)
    m = M()
    worlds = []
    values = [0, 0, 0, 0x0A, 0x14, 0xFE, 0xFA, 0xF0, 0x1E]
    for _ in range(6):
        ids = list(range(1, 87))
        cells = rng.sample(range(336), 86)
        plan = bytearray(336)
        for i, at in zip(ids, cells):
            plan[at] = i
        recs = bytearray(90 * 50)
        for i in range(90):
            recs[i * 50:i * 50 + 6] = bytes(rng.choice(values) for _ in range(6))
            recs[i * 50 + 9] = rng.choice([0, 0, 0, 0, 77])
            recs[i * 50 + 10:i * 50 + 50] = bytes(rng.choice([0, 0xFF, 0xFF, 5]) for _ in range(40))
        m.world(plan, recs)
        cases = []
        for case in rng.sample(cases_for(plan), 300):
            cases.append([case, m.run(case)])
        # the special squares the routine names by number, on whatever floor they need
        for loc in (59, 62, 63):
            for floor in range(1, 7):
                for d in range(4):
                    for h in (0, 0x31):
                        case = [loc, floor, 3, 4, d, h]
                        cases.append([case, m.run(case)])
        worlds.append(dict(plan=list(plan), records=list(recs), cases=cases))
    return dict(note='made-up plans and records; outputs of the game routine', worlds=worlds)


def retail():
    m = M()
    data = ROOT / 'data/zombi/amiga/data'
    plan, recs = (data / 'plan').read_bytes(), (data / 'i-lieux').read_bytes()
    m.world(plan, recs)
    cases = cases_for(plan)
    h = hashlib.sha256()
    for case in cases:
        h.update(json.dumps(m.run(case), separators=(',', ':')).encode())
    return dict(cases=len(cases), sha256=h.hexdigest())


if __name__ == '__main__':
    if sys.argv[1] == 'synth':
        (HERE / 'move-vectors.json').write_text(json.dumps(synth(), separators=(',', ':')) + '\n')
    else:
        (HERE / 'move-retail.json').write_text(json.dumps(retail(), indent=1) + '\n')
