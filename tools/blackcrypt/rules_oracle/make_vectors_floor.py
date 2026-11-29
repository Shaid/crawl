#!/usr/bin/env python3
"""Generate vectors_floor.json.gz (pass 11): the floor-quadrant click `+0x11ADA(q)` and the alcove click `+0x11BE6` (and the PutTake routine `+0x11502` they share) run for real in oracle_spell's
`script` mode on synthetic A4 images; every case stores the A4-relative pokes, the oracle's COMPLETE A4 diff and the hooked call log (TriggerActionsAt `+0xCF34`).
Usage: make_vectors_floor.py <s1.bin> <s2.bin> [out] [n_per_family]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 18."""
import gzip, json, random, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
src = (here / 'make_vectors_pass8.py').read_text().split("\nSTRUCT = {")[0]
src = src.replace("rnd = random.Random(0x8A55508)", "rnd = random.Random(0xF1004E5)")
exec(compile(src, 'pass8-prefix', 'exec'))
N = int(sys.argv[4]) if len(sys.argv) > 4 else 300
KEEP_ITEM = 'K 0x17EEA K 0x11992 K 0x2B4 K 0x11502 K 0x4130 K 0x714 K 0x5EA H 0xCF34 0'
LOGGED = {0xCF34}

def chars_basic(w):
    for i in range(4):
        c = CH(i)
        w.w(c + 0x4E, rnd.choice([0, 15, 40, 90, 90])); w.w(c + 0x50, 100)
        w.w(c + 0x56, rnd.choice([0, 10, 999, 1000, 1001, 5000])); w.w(c + 0x52, rnd.choice([0, 50, 3000])); w.w(c + 0x54, rnd.choice([0, 50, 3000]))
        w.b(c + 0x90, rnd.choice([0, 0, 1])); w.b(c + 0x64, rnd.randrange(3, 20)); w.b(c + 0x68, rnd.randrange(3, 20)); w.b(c + 0x62, rnd.randrange(0, 20))

def mk_item(w, i, cls=0x15, pos=None, **kw):
    w.obj(i, w0=kw.get('w0', rnd.choice([0x12, 0x13, 0x1A, 0x20, 0x31])), b4=((pos if pos is not None else rnd.choice([0x30, 0x60, 0xC0, 0x90, 0x10, 0x20, 0x40, 0x80, 0x00])) | rnd.randrange(16)) & 0xFF, b5=cls,
          b7=kw.get('b7', rnd.randrange(256)), w8=kw.get('w8', rnd.choice([1, 5, 40, 299, 300, 301, 900, 0x8000])), wA=kw.get('wA', rnd.randrange(50)), nx=0)

def mk_monster(w, i, sec, sub, flyer):
    w.obj(i, w0=0x8000 | rnd.randrange(0x100), nx=0, w10=sec)
    w.b(OB(i) + 3, 0x80 if flyer else rnd.choice([0, 0x10, 0x7F]))
    w.obj(sec, w0=0, nx=0); w.b(OB(sec) + 0xB, sub)

def world(fam):
    w = W(); d = {}
    px, py = rnd.randrange(4, 30), rnd.randrange(4, 30); f = rnd.randrange(4)
    w.w(0x1742, px); w.w(0x1740, py); w.w(0x1744, f); w.w(0x1A24, rnd.randrange(4)); w.w(0x1748 - 0, 0)
    chars_basic(w)
    nid = [1]
    def newid(): v = nid[0]; nid[0] += 1; return v
    cur = 0
    if rnd.random() < 0.45:
        cur = newid(); mk_item(w, cur, rnd.choice([0x15, 0x15, 0x15, 0x2C]), pos=0, w0=rnd.choice([0x12, 0x13, 0x1A, 0x20]))
    w.w(0x1A22, cur)
    w.l(0x1750, rnd.randrange(1, 100000)); events(w, [1, 20], chars=(0, 1, 2, 3))
    def square(x, y, alcove_f=None, monsters=False):
        chain = []
        for _ in range(rnd.choice([0, 1, 2, 3, 4])):
            r = rnd.random()
            if r < 0.55:
                i = newid(); mk_item(w, i, 0x15, pos=rnd.choice([0x30, 0x60, 0xC0, 0x90, 0x30, 0x60, 0xC0, 0x90, 0x10, 0x20, 0x40, 0x80]) ); chain.append(i)
            elif r < 0.7 and alcove_f is not None:
                i = newid(); mk_item(w, i, 0x16, pos=rnd.choice([0x10 << alcove_f, 0x10 << alcove_f, 0x10 << ((alcove_f + 1) & 3)]), wC=0)
                w.w(OB(i) + 0xC, rnd.choice([0, 1, 2, 77])); w.w(OB(i) + 0xE, rnd.choice([0, 1, 2, 3, 4])); w.b(OB(i) + 7, rnd.choice([0x12, 0x13, 0x1A, rnd.randrange(256)])); chain.append(i)
            elif r < 0.8:
                i = newid(); mk_item(w, i, 0x14, pos=0x00)
                w.w(OB(i) + 0x10, rnd.choice([0, 0, 1])); w.w(OB(i) + 0xA, rnd.choice([0, 0, 0, 1]))
                w.w(OB(i) + 0xC, rnd.randrange(4, 30)); w.w(OB(i) + 0xE, rnd.randrange(4, 30)); chain.append(i)
            elif r < 0.9:
                i = newid(); mk_item(w, i, rnd.choice([0x11, 0x17, 0x15]), pos=rnd.choice([0x30, 0x60])); chain.append(i)
            elif monsters:
                i = newid(); sec = newid() + 0; nid[0] += 0
                mk_monster(w, i, sec, rnd.choice([0, 1, 2, 3, 4]), rnd.random() < 0.35); chain.append(i)
        link(w, chain)
        flags = rnd.choice([0, 0, 0, 0x40000000])
        w.l(CELL(x, y), (chain[0] if chain else 0) | flags)
        return chain
    return w, d, (px, py, f), newid, square

def gen_floor():
    w, d, (px, py, f), newid, square = world('floor')
    q = rnd.randrange(4)
    wall = (0x1000 << f) if rnd.random() < 0.15 else 0
    ch = square(px, py)
    w.l(CELL(px, py), (w.p[-1][2]) | wall)
    fx, fy = front(dict(f=f, px=px, py=py))
    if rnd.random() < 0.8: square(fx, fy, monsters=True)
    # pit destinations may land on squares that exist: give them a chain too
    for dx in range(0, 0): pass
    return w, dict(fam='floor', q=q)

def gen_alcove():
    w, d, (px, py, f), newid, square = world('alcove')
    wall = (0x1000 << f) if rnd.random() < 0.85 else 0
    if rnd.random() < 0.7:
        # a deliberate alcove: the structure at the facing position plus items in it (some of the structure's accepted type)
        chain = []
        typ = rnd.choice([0x12, 0x13, 0x20, 0x31])
        i = newid(); mk_item(w, i, 0x16, pos=0x10 << f); w.w(OB(i) + 0xC, rnd.choice([0, 5, 5, 5])); w.w(OB(i) + 0xE, rnd.choice([1, 2, 3, 4, 4, 0])); w.b(OB(i) + 7, typ); chain.append(i)
        for _ in range(rnd.choice([0, 1, 1, 2])):
            j = newid(); mk_item(w, j, 0x15, pos=(0x10 << f) if rnd.random() < 0.8 else 0x30, w0=typ if rnd.random() < 0.5 else rnd.choice([0x12, 0x1A, 0x20])); chain.append(j)
        if rnd.random() < 0.5: chain.reverse()
        link(w, chain)
        w.l(CELL(px, py), chain[0] | wall)
        if w.p and rnd.random() < 0.5:   # sometimes the cursor item matches the structure's type
            cur = w.p
        # make the cursor item match the structure's type half of the time
        cu = [p_ for p_ in w.p if p_[1] == 0x1A22]
        if cu and cu[0][2] and rnd.random() < 0.6: w.w(OB(cu[0][2]), typ)
    else:
        square(px, py, alcove_f=f)
        w.l(CELL(px, py), (w.p[-1][2]) | wall)
    return w, dict(fam='alcove')

def cell_pokes_fix(w):
    # the last cell poke wins; keep the list as generated
    return w

cases = []; lines = []
for fam, gen in (('floor', gen_floor), ('alcove', gen_alcove)):
    for _ in range(N):
        w, meta = gen()
        sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6))
        call = ('C 0x11ADA 1 2 %d' % meta['q']) if fam == 'floor' else 'C 0x11BE6 0'
        txt = ' '.join(['S', sd, KEEP_ITEM] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p] + [call])
        cases.append(dict(meta, pokes=w.p)); lines.append(txt)
res = run2(lines)
assert len(res) == len(cases)
for c, r in zip(cases, res):
    c['out'] = dict(diff={str(k): v for k, v in sorted(r['diff'].items())}, d0=r['d0'], log=[[e[0]] + e[1:4] for e in r['log'] if e[0] in LOGGED])
vec = dict(note='Generated by make_vectors_floor.py from the game\'s own code', cases=cases)
gzip.open(sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_floor.json.gz'), 'wt', compresslevel=9).write(json.dumps(vec, separators=(',', ':')))
print('wrote', len(cases), 'cases;', sum(1 for c in cases if c['out']['diff']), 'with a diff;', sum(1 for c in cases if c['out']['log']), 'with a trigger')
