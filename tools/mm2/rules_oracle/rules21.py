#!/usr/bin/env python3
"""MM2 rules vector generators, pass 19: the right panel's protection redraw CODE+0x5E28 with its mini map run whole (inventory phase M3, the character
sheet's first building block; docs/remake-runtime-interpreter-inventory.md).
Usage as rules17.py:  rules21.py UNIT OUT.json [--n N]   ·   rules21.py pack SRC DST --n N   (rules17's `pack`: the committed subset, footprint as runs).

`uiscreen` (rules10) stubbed the mini map CODE+0x1E74, the copy CODE+0x21ED8 and CODE+0x22E3A; here they run as the game's code with rules17's host stubs
(`pic_emu`: the clip blit CODE+0x2367C and the save-under are host calls, the graphics calls draw the two-page cell picture, CODE+0x22E3A stays an OS-level quiet
stub). The character sheet CODE+0x907A ends with this redraw in most runs (`expsheet`), so its port is checked here on its own first.

Units:
- `exppanel`: CODE+0x5E28 from the explore set-up of rules17 (`gen_explore`) plus synthetic panel inputs: the protection bytes A4-31147..-31142, the two
  wizard-eye flags A4-31136 / -31135, the outdoor byte A4-31202, the party's square A4-31217 / -31216, the facing letter (N E S W only: another letter makes the
  routine blit an uninitialised clip number), the mode byte A4-31154, the five map pages A4-21946 / -21434 / -21178 / -20922 / -20666, the tile table A4-30254
  (64 synthetic bytes in place of the game's), the tile picture's handle A4-31258 and the calendar's day / year words.
Inputs are synthetic only; the game's strings are only in the picture hashes.
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules17
from rules import *
from rules17 import gen_explore

ENTRY = {'exppanel': 0x05E28}

def panel_inputs(e, rnd):
    def b(): return rnd.choice([0, 0, 1, 9, 10, 99, 100, 255, rnd.getrandbits(8)])
    for d in (-31147, -31146, -31145): sb(e, d, b())
    for d in (-31144, -31143, -31142): sb(e, d, rnd.choice([0, 0, 1, rnd.getrandbits(8)]))
    for d in (-31136, -31135): sb(e, d, rnd.choice([0, 1, 1, rnd.getrandbits(8)]))
    sb(e, -31202, rnd.choice([0, 0, 1, 1, 2]))
    edge = lambda: rnd.choice([0, 1, 2, 3, 12, 13, 14, 15, rnd.randint(0, 15), rnd.randint(0, 15), rnd.getrandbits(8)])
    sb(e, -31217, edge()); sb(e, -31216, edge())
    sb(e, -31153, rnd.choice(b'NESW'))
    sb(e, -31154, rnd.choice([0, 0, 1, 1, 2, rnd.getrandbits(8)]))
    for d in (-21946, -21434, -21178, -20922, -20666):
        for i in range(256): sb(e, d + i, rnd.getrandbits(8))
    for i in range(64): sb(e, -30254 + i, rnd.getrandbits(8))
    sl(e, -31258, 0x3D0000 + rnd.randrange(0x100) * 0x40)
    for i in range(20): sb(e, -31198 + i, rnd.getrandbits(8)); sb(e, -31178 + i, rnd.getrandbits(8))   # the calendar's day and year words (synthetic)

rules.UNITS.update({u: gen_explore(u, keys_fn=lambda rnd, size: [], entry=a, extra=panel_inputs) for u, a in ENTRY.items()})

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'pack':
        sys.argv[0] = rules17.__file__
        import runpy; runpy.run_path(rules17.__file__, run_name='__main__')
    else: rules.main()
