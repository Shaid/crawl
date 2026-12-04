#!/usr/bin/env python3
"""MM2 rules vector generators, pass 16: the 3D view redraw (game-rules section 25.4).
Usage as rules17.py:  rules18.py view3d OUT.json [--n N]   ·   rules18.py pack SRC DST --n N   (the committed subset, footprint as runs).

The view redraw LAB_0343 CODE+0x53A0 (the auto-map mark, the dark flag, then the indoor composer CODE+0x2ECE or the overland one CODE+0x18870) runs whole with
nothing quiet but the operating system, on rules17's host stubs (`pic_emu`): the graphics glue keeps the cell picture (the dark view's drawing), and the clip
blitter CODE+0x2367C (graphics driver command 0x13) is logged twice: the oracle's three words (`calls`, as every pic unit) and here also the whole argument
frame (`blits`: the picture's handle, the clip, x, y).  The remake runs the same routine on its 68000 interpreter for the 3D view (`viewPicture`) and paints
each clip from the user's .32 picture its handle names; the vectors are that run's strict test.

Inputs are synthetic only: the party (rules13 `battle_state`), the two map pages A4-21946 / A4-21690 (random walls, cell flags), the view cells A4-21990 .. A4-21947, the screen, position,
facing letter, overland flag, the area type, the light, the map flags, and synthetic picture handles 0x3D0000 + 0x100 * k in the eleven area slots
A4-31266 .. A4-31226.  No string or picture of the game is stored.
"""
import json, os, random, sys, gzip
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules13, rules17
from rules import *
from emu import CODE_BASE
from rules11 import setup_screen
from rules17 import pic_emu, hard_reset, start_cells, SPages, Stop, runs

ENTRY = {'view3d': 0x053A0}
HANDLES = list(range(-31266, -31222, 4))        # the area picture slots the map loader fills (A4-31266 .. A4-31226)
LETTERS = (0x4E, 0x45, 0x53, 0x57)

def gen_view(unit):
    entry = ENTRY[unit]
    def gen(n, rnd):
        e, st = pic_emu(); out = []; st['blits'] = []
        for i in range(n):
            seed = rnd.getrandbits(32)
            def setup(e):
                hard_reset(e); e.heap = 0x400000
                setup_screen(e)
                rules13.battle_state(e, rnd)
                sl(e, SEED, seed)
                sb(e, -31154, 0)
                sb(e, -31218, rnd.randint(0, 59)); sb(e, -31217, rnd.randint(0, 15)); sb(e, -31216, rnd.randint(0, 15))
                sb(e, -31153, rnd.choice(LETTERS))
                sb(e, -31202, rnd.choice([0, 0, 1])); sb(e, -31203, rnd.choice([0, 1, 2, 3, 4, 5, 6, rnd.getrandbits(8)]))
                sb(e, -31147, rnd.choice([0, 0, 1, 5, rnd.getrandbits(8)]))
                # the view cells A4-21990 .. A4-21947 (the walls and features around the party the movement code keeps; CODE+0x2900 reads them)
                e.uc.mem_write(g(-21990), bytes(rnd.choice([0, rnd.getrandbits(8), rnd.getrandbits(8), rnd.choice([0x55, 0xAA, 0xFF, 0x03, 0xC0])]) for _ in range(43)))
                sb(e, -22016, rnd.choice([0, 0, 0x40, 0x80, rnd.getrandbits(8)])); sb(e, -21974, rnd.choice([0, 0x20, rnd.getrandbits(8)]))
                for p in (-21946, -21690):
                    e.uc.mem_write(g(p), bytes(rnd.choice([0, 0, rnd.getrandbits(8), rnd.getrandbits(8) & 0x55]) for _ in range(256)))
                for k, h in enumerate(HANDLES): sl(e, h, 0x3D0000 + 0x100 * k if rnd.random() < .95 else 0)
                sl(e, -31234, 0x3D0000 + 0x100 * len(HANDLES))   # sky.32's slot (the start-up's)
                st['keys'] = []; st['used'] = []; st['pics'] = []; st['calls'] = []; st['blits'] = []; st['fb'] = 0
                st['nums'] = []; st['nused'] = []; st['vict'] = []; st['vused'] = []
                st['pg'] = SPages(e); st['hn'] = 0; st['saved'] = {}
                for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
                e.uc.mem_write(0x3E0000, bytes(0x10000))
            R = rules17.Rec(e); ext = {}
            def go():
                try: return e.call(entry, (), max_insn=20_000_000)
                except Stop as s_: ext['stop'] = str(s_); return 0
                except RuntimeError as x:
                    if isinstance(x.__context__, Stop) or 'UNMAPPED' in str(x) or 'UC_ERR_EXCEPTION' in str(x): ext['stop'] = 'unmapped'; return 0
                    raise
            v = R.run(0, (), setup, call_fn=go)
            if ext.get('stop'): st['pg'] = None; st.setdefault('drops', []).append(ext['stop']); continue
            out.append({'seed': seed, 'keys': [], 'nums': [], 'vict': [], 'pics': [], 'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1), **v,
                        'calls': list(st['calls']), 'blits': list(st['blits']), 'synthetic': True})
            st['pg'] = None
        return out
    return gen

UNITS18 = {u: gen_view(u) for u in ENTRY}
rules.UNITS.update(UNITS18)

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'pack':
        src, dst = sys.argv[2], sys.argv[3]; n = int(sys.argv[sys.argv.index('--n') + 1])
        V = json.load(open(src)); seen = set(); pick = []
        for i, v in enumerate(V):   # one of each (overland?, dark?, blit count) kind first, then evenly spaced
            k = (len(v['blits']) > 0, min(len(v['blits']), 12), len(v['calls']) == 0)
            if k not in seen: seen.add(k); pick.append(i)
        rest = [i for i in range(len(V)) if i not in set(pick)]
        step = max(1, len(rest) // max(1, n - len(pick)))
        pick = sorted(set(pick + rest[::step]))[:n]
        out = []
        for i in pick:
            v = dict(V[i])
            for k in ('init', 'wpre', 'fin'): v[k] = runs(v[k])
            out.append(v)
        with gzip.GzipFile(dst, 'wb', mtime=0) as f: f.write(json.dumps(out, separators=(',', ':')).encode())
        print(len(out), 'vectors', os.path.getsize(dst), 'bytes')
    else: rules.main()
