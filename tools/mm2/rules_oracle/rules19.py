#!/usr/bin/env python3
"""MM2 rules vector generators, pass 17: the typed-number reader CODE+0x3EE0 run as the game's code (game-rules section 27).
Usage as rules17.py:  rules19.py UNIT OUT.json [--n N]   ·   rules19.py pack SRC DST --n N   (the committed subset, footprint as runs).

Every earlier pass stubbed CODE+0x3EE0 (the oracle answered a whole number).  Here it runs whole, with rules17's host stubs (`pic_emu(real_num=True)`): its key
reader CODE+0x3D8C answers from the key script, its echo (CODE+0x218EA) and erase (CODE+0x2215E) are the text layer's own code drawing into the cell picture.

Units:
- `numline`: CODE+0x3EE0(maxlen) alone, over the start-up's screen with the cursor somewhere (CODE+0x22108(col, row) in the set-up); key scripts of digits,
  Backspace 0x08 / cursor-left 0xF0, Esc, other keys, Enter.
- `exptrade`: the character sheet CODE+0x907A from the explore mode (rules17 `expsheet`'s set-up) with key scripts that trade gold, gems or food: T, 1-3, a
  member digit, an amount typed through the real reader (digits, Backspace, Esc), Enter; then other commands and Esc.
Inputs are synthetic only (rules13 party state, random letters for str.dat); the game's strings are only in the picture hashes.
"""
import json, os, random, sys, gzip
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules17
from rules import *
from rules11 import setup_screen, ESC
from rules17 import pic_emu, hard_reset, start_cells, SPages, Stop, runs, gen_explore

ENTRY = {'numline': 0x03EE0, 'exptrade': 0x0907A}
BS, LEFT, ENTER = 0x08, 0xF0, 0x0D

def amount_keys(rnd, maxlen=6):
    """a typed amount: digits (often more than the reader takes), Backspace / cursor-left, sometimes Esc, other keys; then Enter"""
    ks = []
    for _ in range(rnd.randint(0, maxlen + 2)):
        r = rnd.random()
        if r < .62: ks.append(0x30 + rnd.randint(0, 9))
        elif r < .77: ks.append(rnd.choice([BS, BS, LEFT]))
        elif r < .83: ks.append(ESC)
        else: ks.append(rnd.choice([0x20, 0x2D, 0x41, 0x4E, 0x2F, 0x3A, 0xF1, 0xF2]))
    return ks + [ENTER]

def gen_numline(unit):
    def gen(n, rnd):
        e, st = pic_emu(real_num=True); out = []
        for i in range(n):
            seed = rnd.getrandbits(32)
            maxlen = rnd.choice([1, 2, 2, 3, 4, 4, 5, 5, 6, 8])
            def setup(e):
                hard_reset(e); e.heap = 0x400000
                setup_screen(e)
                e.call(0x22108, (rnd.randint(0, 30), rnd.randint(0, 22)), max_insn=2_000_000)   # the cursor (col, row)
                sl(e, SEED, seed)
                st['keys'] = amount_keys(rnd, maxlen); st['used'] = []; st['pics'] = []; st['calls'] = []; st['fb'] = 0
                st['nums'] = []; st['nused'] = []; st['vict'] = []; st['vused'] = []
                st['pg'] = SPages(e); st['hn'] = 0; st['saved'] = {}
                for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
                e.uc.mem_write(0x3E0000, bytes(0x10000))
            R = rules17.Rec(e); ext = {}
            def go():
                try: return e.call(0x03EE0, (maxlen,), max_insn=5_000_000)
                except Stop as s_: ext['stop'] = str(s_); return 0
                except RuntimeError as x:
                    if isinstance(x.__context__, Stop) or 'UNMAPPED' in str(x) or 'UC_ERR_EXCEPTION' in str(x): ext['stop'] = 'unmapped'; return 0
                    raise
            v = R.run(0, (), setup, call_fn=go)
            if ext.get('stop'): st['pg'] = None; continue
            out.append({'seed': seed, 'arg': maxlen, 'keys': list(st['used']), 'nums': [], 'vict': [], 'pics': list(st['pics']),
                        'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1), **v, 'calls': list(st['calls']), 'synthetic': True})
            st['pg'] = None
        return out
    return gen

def trade_keys(rnd, size):
    dig = lambda: 0x31 + rnd.randrange(max(1, size)) if rnd.random() < .85 else rnd.choice([0x30, 0x39, 0x31 + size])
    ks = []
    for _ in range(rnd.randint(1, 3)):
        ks += [0x54, rnd.choice([0x31, 0x31, 0x32, 0x33, 0x31, 0x32, 0x33, 0x34, ESC]), dig()]
        ks += amount_keys(rnd, 5)
        if rnd.random() < .25: ks.append(rnd.choice([0x20, ESC, 0x0D, dig()]))
    return ks + [ESC, ESC]

UNITS19 = {'numline': gen_numline('numline'), 'exptrade': gen_explore('exptrade', real_num=True, keys_fn=trade_keys, entry=0x0907A)}
rules.UNITS.update(UNITS19)

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'pack':
        src, dst = sys.argv[2], sys.argv[3]; n = int(sys.argv[sys.argv.index('--n') + 1])
        V = json.load(open(src))
        # spread over the kinds of end: the return value zero / not, Esc in the keys, a Backspace in the keys
        seen = set(); pick = []
        def moved(v, off, n):   # the members whose gold / gems / food bytes changed (exptrade)
            return len({(int(a) - g(off)) // 130 for a in v['fin'] if 0 <= int(a) - g(off) < 130 * 48 and (int(a) - g(off)) % 130 < n})
        for i, v in enumerate(V):
            k = (v['ret'] == 0, ESC in v['keys'], BS in v['keys'] or LEFT in v['keys'], len(v['keys']) > 10,
                 moved(v, -10712, 4) == 2, moved(v, -10722, 2) == 2, moved(v, -10777, 1) == 2)
            if k not in seen: seen.add(k); pick.append(i)
        rest = [i for i in range(len(V)) if i not in set(pick)]
        step = max(1, len(rest) // max(1, n - len(pick)))
        pick = sorted(set(pick + rest[::step]))[:n]
        out = []
        for i in pick:
            v = dict(V[i])
            for k in ('init', 'wpre', 'fin'): v[k] = runs(v[k])
            out.append(v)
        with gzip.open(dst, 'wt') as f: json.dump(out, f, separators=(',', ':'))
        print(len(out), 'vectors', os.path.getsize(dst), 'bytes')
    else: rules.main()
