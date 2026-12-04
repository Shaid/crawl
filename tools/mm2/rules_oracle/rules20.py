#!/usr/bin/env python3
"""MM2 rules vector generators, pass 18 (game-rules section 29): routines the remake had graded "code" or "hyp", run whole.
Usage as rules.py:  rules20.py UNIT OUT.json [--n N]   ·   rules20.py pack SRC DST --n N   (the committed subset, footprint as runs).

Units:
- `retreat`: CODE+0x11646 `retreat` (the round driver's end after a member ran, and the prompt's Run) whole, nothing stubbed: the found-buffer clear CODE+0x63EE and
  charPtr CODE+0x477E are the game's.  Synthetic party (size 0..8), conditions around 0x10 / 0x40 / 0x80, A4-1315 clear or set, the entry square A4-22028, the found
  buffer, A4-31086 / A4-20302.
- `mhit`: CODE+0xFF42 `applyHit`, the monster melee hit's application after the rolls (CODE+0x10478 hands it A4-3852 damage and A4-24113 hits), with its damage half
  CODE+0xFD26 (the A4-31130 / A4-31131 halvings, damage_char with the routine's own three save flags), the special attack CODE+0xFD8C (set_condition, luck save),
  and the miss branch.  The text layer is quiet (rules.py QUIET_UI and the routine's own UI helpers CODE+0x1119E, 0x10F3E, 0x132E6); the sound player is logged.
- `gameover`: CODE+0x5376 -> the game-over routine CODE+0x14106 whole with the text layer as the game's code (rules17 `pic_emu`: the two drawing pages as cell
  pictures, hashed at every key wait and at the end), key scripts ending in Enter (other keys first), the roster read-back CODE+0x3290 and the inn's hand-over
  CODE+0x1A1F8 logged (`rload`, `roster`).  The ten lines are the executable's strings: they are only in the picture hashes.
- `mverb`: the monster spell verb CODE+0x1FB4E for verbs 9, 11-14 and 29 (the six leaves the earlier passes left as named stubs), whole with spray1, the damage dice
  and monster_dies; UI quiet, the sound player logged.
- `mspecial`: CODE+0x1042C, the monster turn's `special` leaf, with the text quiet and the sound player logged.
Inputs are synthetic only.
"""
import json, os, random, sys, gzip
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules17
from rules import *
from emu import Emu
from harness import Rec
from rules11 import setup_screen
from rules17 import pic_emu, hard_reset, start_cells, SPages, Stop, runs

ENTRY = {'retreat': 0x11646, 'mhit': 0x0FF42, 'gameover': 0x05376}
MHIT_QUIET = tuple(o for o in rules.QUIET_UI if o != 0x06FB8) + (0x132E6, 0x1119E, 0x10F3E)

def party(e, rnd, size):
    sw(e, -31066, size); sb(e, -31065, size)
    for i in range(8): sw(e, -31082 + 2 * i, 0xffff)
    idxs = rnd.sample(range(48), size) if size else []
    for i, r in enumerate(idxs): sw(e, -31082 + 2 * i, r)
    return idxs

COND = [0, 0, 1, 4, 0x0F, 0x10, 0x10, 0x11, 0x20, 0x3F, 0x40, 0x40, 0x41, 0x7F, 0x80, 0x81, 0x81, 0x82, 0xC0, 0xFF]

def gen_retreat(n, rnd):
    e = Emu(); R = Rec(e); out = []
    for i in range(n):
        size = rnd.choice([0, 1, 2, 3, 4, 5, 6, 6, 7, 8])
        def setup(e):
            e.reset()
            idxs = party(e, rnd, size)
            for r in range(48): e.w8(g(-10814) + r * 130 + 38, rnd.choice(COND) if rnd.random() < .8 else rnd.getrandbits(8))
            sb(e, -1315, rnd.choice([0, 0, 0, 1, rnd.getrandbits(8)]))
            sb(e, -22028, rnd.getrandbits(8))
            sb(e, -31217, rnd.getrandbits(8)); sb(e, -31216, rnd.getrandbits(8))
            sl(e, -16144, rnd.choice([0, rnd.getrandbits(32)])); sw(e, -16146, rnd.choice([0, rnd.getrandbits(16)]))
            for d in (-16150, -16153, -16156):
                for k in range(3): sb(e, d + k, rnd.choice([0, rnd.getrandbits(8)]))
            sw(e, -31086, rnd.choice([0, 0xffff, rnd.getrandbits(16)])); sw(e, -20302, rnd.getrandbits(16))
        v = R.run(ENTRY['retreat'], (), setup, max_insn=200_000)
        out.append({'size': size, 'synthetic': True, **v})
    return out

def gen_mhit(n, rnd):
    e = Emu(); R = Rec(e); out = []
    for off in MHIT_QUIET: e.stub(off, 'ui%x' % off, nargs=0, quiet=True)
    e.stub(0x06FB8, 'sound', nargs=1)
    for i in range(n):
        seed = rnd.getrandbits(32)
        size = rnd.randint(1, 8)
        ridx = [None]
        def setup(e):
            e.reset()
            sl(e, SEED, seed); synth_monsters(e, rnd)
            idxs = party(e, rnd, size)
            ci = rnd.randrange(size); sb(e, -1272, ci); ridx[0] = idxs[ci]
            a = g(-10814) + idxs[ci] * 130
            for k in range(130): e.w8(a + k, rnd.getrandbits(8) if rnd.random() < .6 else rnd.choice([0, 1, 2, 50, 100, 200, 255]))
            for k in (0x16, 0x17, 0x18, 0x1b, 0x1c, 0x1a, 0x1e): e.w8(a + k, rnd.choice([0, 1, 30, 50, 90, 100, 255, rnd.getrandbits(8)]))
            e.w8(a + 38, rnd.choice([0, 0, 0, 0, 4, 0x10, 0x14, 0x40, 0x80, 0x81, rnd.getrandbits(8)]))
            e.w8(a + 32, rnd.randint(1, 40)); e.w8(a + 21, rnd.getrandbits(8))
            e.w16(a + 94, rnd.choice([1, 5, rnd.randint(1, 60), rnd.getrandbits(16)]))
            slot = rnd.randint(0, 10); sb(e, -1271, slot); sb(e, -4574 + slot, rnd.getrandbits(8))
            sb(e, -4537, rnd.choice([0, 0, rnd.randint(1, 31), rnd.randint(1, 31), rnd.randint(1, 40), rnd.getrandbits(8)]))
            sb(e, -4536, rnd.randint(0, 1))
            sb(e, -1270, rnd.choice([0, 0, 1, rnd.getrandbits(8)]))
            sb(e, -24114, rnd.choice([0, 0, 0, 1, 1, 2]))
            sb(e, -24141, rnd.randint(0, 8))
            sb(e, -31130, rnd.choice([0, 0, 0, 1, rnd.getrandbits(8)])); sb(e, -31131, rnd.choice([0, 0, 0, 1, rnd.getrandbits(8)]))
            sw(e, -3852, rnd.choice([0, 0, 1, 2, 3, rnd.randint(1, 40), rnd.randint(1, 300), rnd.getrandbits(16)]))
            sb(e, -24113, rnd.randint(0, 6)); sb(e, -24109, rnd.randint(0, 10))
            sb(e, -31146, rnd.getrandbits(8)); sb(e, -31145, rnd.getrandbits(8))
        v = R.run(ENTRY['mhit'], (), setup, max_insn=600_000)
        out.append({'seed': seed, 'char': g(-10814) + ridx[0] * 130, 'synthetic': True, **v})
    return out

def over_keys(rnd):
    ks = [rnd.choice([0x1B, 0x20, 0x31, 0x4E, 0x59, 0x0A, 0x8D, 0x10D, 0x0C]) for _ in range(rnd.choice([0, 0, 1, 2, 4]))]
    return ks + [0x0D]

def gen_gameover(n, rnd):
    e, st = pic_emu()
    e.stub(0x03290, 'rload', fn=lambda e, sp: st['calls'].append(['rload', []]), quiet=True)
    out = []
    for i in range(n):
        seed = rnd.getrandbits(32)
        def setup(e):
            hard_reset(e); e.heap = 0x400000
            setup_screen(e)
            sl(e, SEED, seed)
            st['keys'] = over_keys(rnd); st['used'] = []; st['pics'] = []; st['calls'] = []; st['fb'] = 0
            st['nums'] = []; st['nused'] = []; st['vict'] = []; st['vused'] = []
            st['pg'] = SPages(e); st['hn'] = 0; st['saved'] = {}
            for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
            e.uc.mem_write(0x3E0000, bytes(0x10000))
            sw(e, -31090, rnd.choice([0, 1, 0xffff, rnd.getrandbits(16)]))
            sb(e, -31148, rnd.randint(0, 4) if rnd.random() < .8 else rnd.getrandbits(8)); sb(e, -31218, rnd.getrandbits(8))
            sb(e, -31308, rnd.choice([rnd.randint(0, 31), rnd.getrandbits(8)])); sb(e, -31314, rnd.choice([3, 3, rnd.randint(0, 31)]))
        R = Rec(e); ext = {}
        def go():
            try: return e.call(ENTRY['gameover'], (), max_insn=8_000_000)
            except Stop as s_: ext['stop'] = str(s_); return 0
        v = R.run(0, (), setup, call_fn=go)
        if ext.get('stop'): st['pg'] = None; continue
        out.append({'seed': seed, 'keys': list(st['used']), 'nums': [], 'vict': [], 'pics': list(st['pics']),
                    'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1), **v, 'calls': list(st['calls']), 'synthetic': True})
        st['pg'] = None
    return out

VERBS = (9, 11, 12, 13, 14, 29)

def gen_mverb(n, rnd):
    """the monster spell verb CODE+0x1FB4E(verb) for the six verbs whose leaves were not derived (9, 11-14, 29: CODE+0x1F912, 0x1F94E, 0x1F988, 0x1F9CC,
    0x1FA3E, 0x1FAFA), whole with spray1 CODE+0x1F414, the damage dice CODE+0x1F6DC and monster_dies CODE+0x10E5E as the game's code; UI quiet (rules6 monleaf), the sound player logged"""
    import rules4
    e = Emu(); R = Rec(e); out = []
    for off in sorted((set(rules.QUIET_UI) | set(rules4.QUIET3)) - {0x06FB8}): e.stub(off, 'q%x' % off, nargs=0, quiet=True)
    e.stub(0x06FB8, 'sound', nargs=1)
    for i in range(n):
        verb = VERBS[i % 6] if i < 600 else rnd.choice(VERBS)
        seed = rnd.getrandbits(32)
        def setup(e):
            e.reset()
            sl(e, SEED, seed); mon_state(e, rnd)
            size = rnd.choice([1, 2, 3, 3, 4, 5, 6, 6, 7, 8]); idxs = party(e, rnd, size)
            if rnd.random() < .15: sb(e, -31065, rnd.randint(0, 8))   # the byte count the loops read, out of step with the word
            for k in range(size):
                a = g(-10814) + 130 * idxs[k]
                for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .5 else rnd.choice([0, 1, 2, 50, 100, 200, 255]))
                e.w8(a + 38, rnd.choice([0, 0, 0, 0, 4, 0x10, 0x40, 0x80, 0x81, rnd.getrandbits(8)]))
                e.w8(a + 32, rnd.randint(1, 40)); e.w16(a + 94, rnd.randint(0, 300)); e.w8(a + 114, rnd.choice([0, 0, 1, 2, rnd.getrandbits(8)]))
                for q in (0x16, 0x17, 0x18, 0x1c, 0x1e): e.w8(a + q, rnd.choice([0, 1, 30, 50, 90, 100, 255, rnd.getrandbits(8)]))
            if rnd.random() < .3:   # hirelings in the party (roster index 24 and up)
                for k in range(size): sw(e, -31082 + 2 * k, rnd.randint(24, 47) if rnd.random() < .5 else e.r16(g(-31082) + 2 * k))
            sb(e, -1272, rnd.randint(0, size - 1)); slot = rnd.randint(0, 10); sb(e, -1271, slot); sb(e, -1309, slot)
            sb(e, -4537, rnd.choice([0, rnd.randint(1, 31), rnd.getrandbits(8)])); sb(e, -4536, rnd.randint(0, 1))
            sb(e, -1270, rnd.choice([0, 0, 1])); sb(e, -24114, rnd.choice([0, 0, 1])); sb(e, -24141, rnd.randint(0, 7))
            sb(e, -4530, rnd.choice([0, 1, 2, 3, rnd.randint(0, 12)])); sb(e, -4531, rnd.choice([rnd.randint(1, 20), rnd.randint(1, 250)]))
            for d in (-31130, -31131): sb(e, d, rnd.choice([0, 0, 1, 2]))
            for d in (-31146, -31145): sb(e, d, rnd.choice([0, 5, 20, 60, 100, rnd.getrandbits(8)]))
            sb(e, -16140, rnd.getrandbits(8)); sb(e, -31141, rnd.getrandbits(8))
        v = R.run(0x1FB4E, (verb,), setup, max_insn=3_000_000)
        out.append({'seed': seed, 'verb': verb, 'synthetic': True, **v})
    return out

def gen_mspecial(n, rnd):
    """CODE+0x1042C, the monster turn's `special` leaf (11.1): UI quiet (as `mhit`), the sound player logged, over the broad monster state of rules.py mon_state"""
    e = Emu(); R = Rec(e); out = []
    for off in MHIT_QUIET: e.stub(off, 'ui%x' % off, nargs=0, quiet=True)
    e.stub(0x06FB8, 'sound', nargs=1)
    for i in range(n):
        seed = rnd.getrandbits(32)
        def setup(e):
            e.reset(); sl(e, SEED, seed); mon_state(e, rnd)
            sb(e, -1271, rnd.randint(0, 10)); sb(e, -1272, rnd.randint(0, 5)); sb(e, -4540, rnd.getrandbits(8))
        v = R.run(0x1042C, (), setup, max_insn=200_000)
        out.append({'seed': seed, 'synthetic': True, **v})
    return out

UNITS20 = {'retreat': gen_retreat, 'mhit': gen_mhit, 'gameover': gen_gameover, 'mverb': gen_mverb, 'mspecial': gen_mspecial}
rules.UNITS.update(UNITS20)

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'pack':
        src, dst = sys.argv[2], sys.argv[3]; n = int(sys.argv[sys.argv.index('--n') + 1])
        V = json.load(open(src))
        # spread over the kinds of call: the stub calls made (miss / hit, sound), keys used, which state bytes changed
        def kind(v):
            fin = {int(a) - 0x167ffe for a in v['fin']}
            return (tuple(c[0] for c in v['calls']), len(v.get('keys', [])) > 1, -1270 in fin, -3852 in fin, any(-10814 <= a < -10814 + 48 * 130 for a in fin))
        seen = set(); pick = []
        for i, v in enumerate(V):
            k = kind(v)
            if k not in seen: seen.add(k); pick.append(i)
        rest = [i for i in range(len(V)) if i not in set(pick)]
        step = max(1, len(rest) // max(1, n - len(pick)))
        pick = sorted(set(pick + rest[::step]))[:max(n, len(seen))]
        out = []
        for i in pick:
            v = dict(V[i])
            for k in ('init', 'wpre', 'fin'): v[k] = runs(v[k])
            out.append(v)
        with gzip.open(dst, 'wt') as f: json.dump(out, f, separators=(',', ':'))
        print(len(out), 'vectors', os.path.getsize(dst), 'bytes')
    else: rules.main()
