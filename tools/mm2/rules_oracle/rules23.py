#!/usr/bin/env python3
"""MM2 rules vector generators, pass 21 (inventory M5, R1 / R5): the view redraw over whole maps and M with marked squares (game-rules 25.4 / 25.5).
Usage as rules17.py:  rules23.py UNIT OUT.json [--n N]   ·   rules23.py viewsweep OUTDIR   ·   rules23.py pack SRC DST --n N

`view3d` (rules18.py) ran the view redraw LAB_0343 CODE+0x53A0 on random view cells.  Here its view cells come from the game: for each screen the map loader
CODE+0x1B2A runs (on rules15's loader stubs, a second emulator), then for every square the facing masks CODE+0x5636 and the view-cell refresh CODE+0x19D6 run
as the main loop runs them after a step, and the redraw runs whole on rules17's host stubs (`pic_emu`, the text layer real), its blits logged with the whole
frame (rules18).  New stub: graphics.library WritePixel CODE+0x2584A (the night sky's stars, driver command 3) logs `pixel` [x, y] (rules10 had no glue for it;
the remake's interpreter view stopped there at night).

Units:
  viewsweep OUTDIR  every square of every screen of the user's map.dat / attrib.dat, the four facings, light 0 / 5; night on alternate squares (by screen and
                    column parity). One file per screen (OUTDIR/NN.json, page digests `d0` / `d1` instead of rows). generated/ only: the user's maps.
  viewmap           the same on synthetic maps (rules15 `goto_state`'s attrib.dat and resident map) with the view tables of the DATA hunk replaced by random
                    ones (`synth_tables`): committed subset.
  expmap            M CODE+0x223A whole (rules17 `gen_explore`) with marked squares A4-20300, random map pages, tile / wall tables, overland, the in-sheet flag
                    A4-31209, the frame flag A4-29752, the panel mode A4-31154, night, and the full redraw's view: committed subset.
"""
import json, os, random, sys, gzip
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules13, rules15, rules17
from rules import *
from emu import CODE_BASE, DATA_BASE, WIN, REPO
from rules11 import setup_screen, ESC
from rules17 import pic_emu, hard_reset, start_cells, SPages, Stop, runs, gen_explore

LETTERS = (0x4E, 0x45, 0x53, 0x57)
SKY = 0x3D0B00                                     # sky.32's handle (the start-up's; rules18)

def pixel_stub(e, st):
    def f(e, sp):
        st['calls'].append(['pixel', [e.r32(sp + 4) & 0xFFFF, e.r32(sp + 8) & 0xFFFF]])
        return 0
    e.stub(0x2584A, 'pixel', fn=f, quiet=True)

def synth_tables(e, rnd):
    """the view's tables in the DATA hunk replaced by random ones (a committed vector holds none of the game's)"""
    def fill(d, n, f): e.uc.mem_write(g(d), bytes(f() for _ in range(n)))
    fill(-30254, 64, lambda: rnd.randint(0, 40))                      # M's tile per map byte / 4
    fill(-30190, 32, lambda: rnd.getrandbits(8))                       # the bit word per column
    fill(-30158, 4, lambda: rnd.randint(0, 40))                        # M's wall tiles
    fill(-30142, 8, lambda: rnd.getrandbits(8))                        # the sky masks
    for d in range(-30134, -30046, 2): sw(e, d, rnd.randint(0, 300))   # the indoor pieces' positions (bytes for the side faces' clips among them)
    for d in (-30118, -30082): fill(d, 4, lambda: rnd.randint(0, 40))
    for d in range(-29608, -29544, 2): sw(e, d, rnd.randint(0, 40) if d < -29576 else rnd.randint(0, 70))   # the stars
    fill(-29194, 32, lambda: rnd.choice([0, 1, 2, 3, 4, 5, 6, 7, rnd.getrandbits(8)]))   # the terrain classes
    for d in range(-27614, -27540, 2): sw(e, d, rnd.randint(0, 300))   # the overland pieces
    for d in (-27598, -27554): fill(d, 4, lambda: rnd.randint(0, 40))
    for d in range(-26276, -26236, 2): sw(e, d, rnd.randint(0, 300))   # the features
    for d in (-31309, -31314, -31313): sb(e, d, rnd.randint(0, 31))

def loaded(e, st, ge, scr, att, resmap, letter):
    """the map loader for `scr` on the loader emulator over the pic emulator's window; the window comes back"""
    ge.reset()
    ge.uc.mem_write(DATA_BASE, bytes(e.uc.mem_read(DATA_BASE, WIN)))
    ge.uc.mem_write(rules15.ATTRIB, att); sl(ge, -31222, rules15.ATTRIB)
    ge.uc.mem_write(rules15.RESMAP, resmap); sl(ge, -4364, rules15.RESMAP)
    sb(ge, -31153, letter)
    ge.call(rules15.GOTO, (scr, 0, 0), max_insn=5_000_000)
    e.uc.mem_write(DATA_BASE, bytes(ge.uc.mem_read(DATA_BASE, WIN)))
    e.uc.mem_write(rules15.ATTRIB, att); e.uc.mem_write(rules15.RESMAP, resmap)

def base_state(e, rnd, seed):
    hard_reset(e); e.heap = 0x400000
    setup_screen(e)
    rules13.battle_state(e, rnd)
    sl(e, SEED, seed); sb(e, -31154, 0); sl(e, -31234, SKY)

def one(e, st, base, x, y, letter, light, night, seed, after=None):
    """one redraw on the square: the window put back, position / facing / light / clock, CODE+0x5636 and CODE+0x19D6, then CODE+0x53A0 recorded"""
    def setup(e):
        e.uc.mem_write(DATA_BASE, base)
        sb(e, -31217, x); sb(e, -31216, y); sb(e, -31153, letter); sb(e, -31147, light); sw(e, -31156, night)
        e.call(0x05636, ()); e.call(0x019D6, ())
        if after: after(e)
        st['keys'] = []; st['used'] = []; st['pics'] = []; st['calls'] = []; st['blits'] = []; st['fb'] = 0
        st['nums'] = []; st['nused'] = []; st['vict'] = []; st['vused'] = []
        st['pg'] = SPages(e); st['hn'] = 0; st['saved'] = {}
        for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
        e.uc.mem_write(0x3E0000, bytes(0x10000))
    R = rules17.Rec(e); ext = {}
    def go():
        try: return e.call(0x053A0, (), max_insn=20_000_000)
        except Stop as s_: ext['stop'] = str(s_); return 0
    v = R.run(0, (), setup, call_fn=go)
    if ext.get('stop'): raise RuntimeError('view redraw stopped: ' + ext['stop'])
    return {'seed': seed, **v, 'calls': list(st['calls']), 'blits': list(st['blits']), 'synthetic': True}

def emus():
    e, st = pic_emu(); st['blits'] = []
    pixel_stub(e, st)
    ge, gst = rules15.goto_emu()
    return e, st, ge

def gen_sweep(outdir, screens=range(60), rnd=None):
    """every square of the user's maps (generated/ only)"""
    rnd = rnd or random.Random(1)
    D = os.path.join(REPO, 'data', 'mm2', 'amiga', 'data')
    att = open(os.path.join(D, 'attrib.dat'), 'rb').read()[:60 * 64]
    mp = open(os.path.join(D, 'map.dat'), 'rb').read()
    resmap = mp + bytes(0x10200 - len(mp))
    e, st, ge = emus()
    os.makedirs(outdir, exist_ok=True); total = 0
    for scr in screens:
        seed = rnd.getrandbits(32)
        base_state(e, rnd, seed)
        loaded(e, st, ge, scr, att, resmap, 0x4E)
        base = bytes(e.uc.mem_read(DATA_BASE, WIN)); out = []
        for y in range(16):
            for x in range(16):
                for f in LETTERS:
                    for light in (0, 5):
                        night = 0x90 if (scr + x) & 1 else 0x10
                        v = one(e, st, base, x, y, f, light, night, seed)
                        v.update({'d0': st['pg'].digest(0), 'd1': st['pg'].digest(1), 'sq': [scr, x, y, f, light, night], 'synthetic': False})
                        for k in ('init', 'wpre', 'fin'): v[k] = runs(v[k])
                        v.pop('wset', None)
                        out.append(v); st['pg'] = None
        with open(os.path.join(outdir, '%02d.json' % scr), 'w') as fh: json.dump(out, fh, separators=(',', ':'))
        total += len(out); print('screen', scr, len(out), 'vectors', flush=True)
    print(total, 'vectors ->', outdir)

def gen_viewmap(n, rnd):
    """synthetic maps: a screen per 64 vectors, random squares / facings / light / clock"""
    e, st, ge = emus(); out = []
    while len(out) < n:
        seed = rnd.getrandbits(32)
        base_state(e, rnd, seed)
        rules15.goto_state(e, rnd)
        att = bytes(e.uc.mem_read(rules15.ATTRIB, 60 * 64)); resmap = bytes(e.uc.mem_read(rules15.RESMAP, 0x10200))
        synth_tables(e, rnd)
        for h in range(-31266, -31222, 4): sl(e, h, 0)
        sl(e, -31234, SKY)
        scr = rnd.randint(0, 59)
        loaded(e, st, ge, scr, att, resmap, rnd.choice(LETTERS))
        synth_tables(e, rnd)                                             # again: the loader may set some of them from the game's data
        base = bytes(e.uc.mem_read(DATA_BASE, WIN))
        for k in range(min(64, n - len(out))):
            x, y = rnd.randint(0, 15), rnd.randint(0, 15)
            v = one(e, st, base, x, y, rnd.choice(LETTERS), rnd.choice([0, 0, 5]), rnd.choice([0x10, 0x90, 0x7F, 0x80]), rnd.getrandbits(32))
            v.update({'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1), 'keys': [], 'nums': [], 'vict': [], 'pics': [], 'sq': [scr, x, y]})
            out.append(v); st['pg'] = None
    return out

def map_extra(e, rnd):
    synth_tables(e, rnd)
    scr = e.r8(g(-31218))
    for s in {scr, rnd.randint(0, 59)}:
        e.uc.mem_write(g(-20300) + s * 32, bytes(rnd.choice([0, 0xFF, rnd.getrandbits(8)]) for _ in range(32)))
    for p in (-21946, -21690):
        e.uc.mem_write(g(p), bytes(rnd.choice([0, rnd.getrandbits(8), rnd.getrandbits(8) & 0xFC, rnd.randint(0, 3)]) for _ in range(256)))
    sb(e, -31218, rnd.choice([scr, 0x29, 0x2A, 0x2B, 0x2C, rnd.randint(0, 59)]))
    sb(e, -31217, rnd.randint(0, 15)); sb(e, -31216, rnd.randint(0, 15)); sb(e, -31153, rnd.choice(LETTERS))
    sb(e, -31202, rnd.choice([0, 0, 1])); sb(e, -31147, rnd.choice([0, 0, 5])); sw(e, -31156, rnd.choice([0x10, 0x90]))
    sw(e, -29752, rnd.choice([0, 0, 1])); sb(e, -31154, rnd.choice([0, 0, 1, 2])); sb(e, -31056, rnd.choice([0, 1, 4, rnd.getrandbits(8)]))
    sb(e, -22016, rnd.choice([0, 0, 0x80])); sb(e, -21974, rnd.choice([0, 0x20, rnd.getrandbits(8)]))
    e.uc.mem_write(g(-21990), bytes(rnd.choice([0, rnd.getrandbits(8), rnd.choice([0x55, 0xAA, 0xFF, 0x03, 0xC0])]) for _ in range(43)))
    for k, h in enumerate(range(-31266, -31222, 4)): sl(e, h, 0x3D0000 + 0x100 * k)
    sl(e, -31234, SKY)

def map_keys(rnd, size):
    return [rnd.choice([0x20, 0x31, 0x41, 0x0D, 0x4D]) for _ in range(rnd.randint(0, 4))] + [ESC, ESC]

UNITS23 = {'viewmap': gen_viewmap,
           'expmap': gen_explore('expmap', keys_fn=map_keys, entry=0x0223A, extra=map_extra, emu_fn=pixel_stub)}
rules.UNITS.update(UNITS23)

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'viewsweep':
        scr = [int(s) for s in sys.argv[sys.argv.index('--screens') + 1].split(',')] if '--screens' in sys.argv else range(60)
        gen_sweep(sys.argv[2], scr)
    elif len(sys.argv) > 1 and sys.argv[1] == 'pack':
        src, dst = sys.argv[2], sys.argv[3]; n = int(sys.argv[sys.argv.index('--n') + 1])
        V = json.load(open(src)); seen = set(); pick = []
        for i, v in enumerate(V):   # one of each (blit count, host-call kinds, key count) first, then evenly spaced
            k = (min(len(v.get('blits', [])), 12), tuple(sorted({c[0] for c in v['calls']})), len(v.get('keys', [])) > 3)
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
