#!/usr/bin/env python3
"""Generate vectors_missile.json.gz: the weapon-box click's remaining paths, run in oracle_spell's `script` mode on synthetic A4 worlds, each case stored with its
A4-relative pokes, the oracle's complete A4 diff, the hook log and the RNG seed after the call. Families:
  click   the real click +0x13768(position) with the use-kind classifier +0x12BE0 / +0x12B8C, the quiver / belt refill +0x12E20, the weight routine +0x11992,
          the flight / landing / hit routine +0x13F10, the ray march +0x435C, the weapon lookup +0xBDE8, the death routine +0x7ED0 (with its free / cancel
          helpers), AdjustVitals +0x17EEA, the weight update +0x126D2 and the object free +0x46 all REAL; hooked and logged: PlaySfx +0x4AE, the event
          scheduler +0x5EA, the melee +0x1451E, the item use +0x12FEA (zap, return value drawn), the scroll reader +0x10BCE (return value drawn), the
          level-up check +0x17D2A, the activation scan +0xB614, the message line +0x1F3A8, the cursor routine +0x1FAC4. The button word A4+0x1EB2 is 2 / 4.
  scroll  the real scroll reader +0x10BCE(item): its event fetch +0x1FD06 hooked, so the click is the poked event (A4+0x1EB2 = 2, region A4+0x1EB4 = the pick:
          0..2 a line, 4 the exit); the eleven spell routines it dispatches to hooked (return value drawn) and logged with their arguments.
  fx      the three scroll-only spell routines the scroll reader can call, real: +0x641E(level) (detect), +0x62D0 (stone to flesh, with the revive +0x5C06),
          +0x61B0 (possession ward, with the character picker +0x10852 hooked to return the drawn pick and the recast cancel +0x49B4 real).
Usage: make_vectors_missile.py <s1.bin> <s2.bin> [out] [cases per family]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 21."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
A4 = 0xA8BF0 + 0x7FFE
ORACLE = str(here / 'oracle_spell')
rnd = random.Random(0x3155115)
CH = lambda i: 0x1758 + 0xA8 * i
OB = lambda i: -0x6E7A + 0x14 * i
CELL = lambda x, y: -0x37CA + (y << 8) + (x << 2)
DX = [(0, 1), (1, 0), (0, -1), (-1, 0)]
WB = [int(k) for k in json.load(open(here / 'vectors.json'))['weaponBase'].keys()]
REAL = ('K 0x13768 K 0x12BE0 K 0x12B8C K 0x12E20 K 0x11992 K 0x13F10 K 0x2B4 K 0x126D2 K 0x46 K 0x6 K 0xFE K 0x74 K 0x27D28 K 0x1744A K 0xB25A '
        'K 0x55E K 0x175C4 K 0x17EEA K 0x10BCE K 0x10852')
PTRS = 'l %d %d l %d %d' % (0x80058 + 0x27D2E, A4 - 0x37CA, 0x80058 + 0x27D34, A4 - 0x6E7A)
# the behaviour-script pointer table is 0x80 low in the image (the death routine reads it for the death-script hold; same patch as make_vectors_pass7.py)
import struct
S2B = open(S2, 'rb').read()
PTRS += ' ' + ' '.join('l %d %d' % (A4 - 0x6EB4 + 4 * i, struct.unpack('>I', S2B[0x114A + 4 * i:0x114A + 4 * i + 4])[0] + 0x80) for i in range(12))
CLICK_LOG = [0x4AE, 0x5EA, 0x1451E, 0x17D2A, 0xB614, 0x1F3A8, 0x1FAC4]
SCROLL_FX = [0x4C46, 0x5CFA, 0x4E0A, 0x5070, 0x641E, 0x52D6, 0x6D9A, 0x60BE, 0x62D0, 0x61B0, 0x6AF0]

class W:
    def __init__(s): s.p = []; s.next_id = 1
    def b(s, o, v): s.p.append(['b', o, v & 0xFF])
    def w(s, o, v): s.p.append(['w', o, v & 0xFFFF])
    def l(s, o, v): s.p.append(['l', o, v & 0xFFFFFFFF])
    def new(s):
        i = s.next_id; s.next_id += 1; return i

def item(w, typ, gfx=None, wC=None, wE=None, w8=None, b4=None, b7=None, nx=0):
    i = w.new(); o = OB(i)
    w.w(o, gfx if gfx is not None else rnd.choice(WB)); w.b(o + 4, b4 if b4 is not None else rnd.choice([0xF] * 8 + [0x1, 0x2, 0x4, 0x8, 0x3])); w.b(o + 5, typ)
    w.w(o + 8, w8 if w8 is not None else rnd.choice([5, 10, 30, 100, 250, 600])); w.w(o + 0xA, rnd.choice([0, 0, 3]))
    w.w(o + 0xC, wC if wC is not None else rnd.choice([0, 0, 1, 2, 3])); w.w(o + 0xE, wE if wE is not None else rnd.choice([0, 1, 1, 2]))
    w.b(o + 7, b7 if b7 is not None else rnd.choice([0, 1, 5, 0xFF])); w.w(o + 0x10, rnd.choice([0, 0, 1, 4])); w.w(o + 0x12, nx)
    return i

def chain(w, ids):
    for a, b in zip(ids, ids[1:] + [0]): w.w(OB(a) + 0x12, b)
    return ids[0] if ids else 0

def world():
    w = W()
    f = rnd.randrange(4); px = rnd.randrange(12, 40); py = rnd.randrange(12, 40)
    w.w(0x1744, f); w.w(0x1742, px); w.w(0x1740, py); w.px, w.py, w.f = px, py, f
    w.l(0x1750, rnd.randrange(0, 100000)); w.w(0x1754, rnd.choice([0, 0, 50])); w.w(0x1E2E, rnd.choice([0, 0, 0, 2])); w.w(0x1E5E, rnd.choice([0, 1, 1, 1]))
    w.w(0x1A22, 0); w.w(0x174A, 1); w.w(0x1A24, rnd.randrange(4)); w.w(0x1A1E, rnd.choice([0, 0, 0, 1, 2]))
    order = [0, 1, 2, 3]
    if rnd.random() < 0.3: rnd.shuffle(order)
    for i in range(4): w.w(0x1E74 + 2 * i, order[i]); w.w(0x19F8 + 2 * order[i], i if rnd.random() < 0.85 else rnd.randrange(4))
    for i in range(4):
        c = CH(i)
        for o in (0x58, 0x5A, 0x8F, 0x84, 0x90): w.b(c + o, rnd.choice([0, 0, 0, 1, 2, rnd.randrange(256)]))
        w.w(c, rnd.randrange(4)); w.b(c + 0x5E, rnd.randrange(1, 20)); w.b(c + 0x64, rnd.randrange(3, 26)); w.b(c + 0x68, rnd.randrange(1, 26)); w.b(c + 0x6C, rnd.choice([0, 0, 1, 2, -1]))
        w.b(c + 0x67, rnd.randrange(3, 26)); w.b(c + 0x6E, rnd.randrange(3, 30)); w.b(c + 0x62, rnd.randrange(0, 20))
        w.w(c + 0x4E, rnd.choice([0, -2, 5, 30, 30, 30])); w.w(c + 0x50, 60); w.w(c + 0x56, rnd.choice([0, 999, 1000, 1003, 5000])); w.w(c + 0x52, rnd.choice([0, 1, 3000])); w.w(c + 0x54, rnd.choice([0, 1, 3000]))
        w.b(c + 0x5F, rnd.choice([0, 0, 0, 0, 1, 2, 3])); w.l(c + 0xA4, rnd.choice([0, 3, 900, 40000])); w.l(c + 0xA0, rnd.choice([0, 900, 40000]))
        for k in range(16): w.w(c + 0x16 + 2 * k, 0)
        for s in range(5): w.w(c + 0x3A + 2 * s, 0)
    # the free list: ids 200..229 (object 0's +0x12 is the head)
    ids = list(range(200, 230)); rnd.shuffle(ids); w.w(OB(0) + 0x12, ids[0]); chain(w, ids)
    # the event queue (implicit: not stored with the case, the test rebuilds it): empty active list (head 0x96), free list 0..149 (rules-spell9.ts QN)
    w.q = ['b %d %d' % (A4 + 0x173F, 0x96), 'b %d %d' % (A4 + 0x173E, 0)] + ['b %d %d' % (A4 + 0x1036 + 12 * i + 9, i + 1 if i < 149 else 0x96) for i in range(150)]
    return w

def squares(w):
    """the line ahead (up to 8 squares) and two redirect targets off it: monsters, structures, items, walls"""
    cells = {}
    def add(x, y, oid):
        cells.setdefault((x, y), []).append(oid)
    flags = {}
    flags[(w.px, w.py)] = (0x1000 << w.f if rnd.random() < 0.08 else 0) | (0x20000000 if rnd.random() < 0.3 else 0) | (0x40000000 if rnd.random() < 0.05 else 0)
    tx, ty = w.px + 20, w.py + 3      # redirect targets (0x12 / 0x14 structures) point here, off the line
    tx2, ty2 = w.px + 22, w.py + 5
    for k in range(1, 9):
        x, y = w.px + DX[w.f][0] * k, w.py + DX[w.f][1] * k
        flags[(x, y)] = (0x1000 << w.f) if rnd.random() < 0.07 else 0
        r = rnd.random()
        if r < 0.22:
            for m in range(rnd.choice([1, 1, 2, 3])):
                P, S = w.new(), w.new()
                gfx = rnd.choice([0x80B3, 0x80B3, 0x80B7, 0x80C5, 0x80B2, 0x80B1, 0x80BE, 0x804B, 0x80B3])
                w.w(OB(P), gfx); w.b(OB(P) + 2, rnd.randrange(0, 12)); w.w(OB(P) + 8, rnd.choice([1, 3, 20, 200, 60])); w.w(OB(P) + 0x10, S); w.w(OB(P) + 0xE, rnd.choice([0, 1, 5, 2]))
                loot = [item(w, 0x15) for _ in range(rnd.choice([0, 0, 1, 2]))]; w.w(OB(P) + 0xA, chain(w, loot))
                w.w(OB(S) + 8, rnd.choice([10, 100, 300])); w.w(OB(S) + 6, rnd.choice([0, 50])); w.b(OB(S) + 0xB, rnd.choice([4, 0, 1, 2, 3])); w.b(OB(S) + 0x12, rnd.randrange(200))
                add(x, y, P)
        elif r < 0.45:
            s = w.new(); o = OB(s); t = rnd.choice([0x11, 0x11, 0x17, 0x1F, 0x10, 0x12, 0x12, 0x14, 0x14, 0x2F, 0x1E])
            w.w(o, 1); w.b(o + 5, t); w.w(o + 0xA, rnd.choice([0, 0, 1])); w.b(o + 0xF, rnd.choice([0, 1, 2, 3]))
            if t in (0x12, 0x14):
                w.w(o + 0x10, rnd.choice([1, 1, 0, 3, 5]) if t == 0x12 else rnd.choice([0, 0, 1])); w.w(o + 0xC, tx); w.w(o + 0xE, ty)
            else:
                w.w(o + 0xC, rnd.choice([1, 2, 3])); w.w(o + 0xE, rnd.choice([0, 1, 3])); w.w(o + 0x10, rnd.choice([0, 1, 3, 5]))
            add(x, y, s)
        if rnd.random() < 0.15: add(x, y, item(w, 0x15))
    # the redirect target: sometimes a second hole leading further, sometimes items already there
    if rnd.random() < 0.4:
        s = w.new(); o = OB(s); w.w(o, 1); w.b(o + 5, 0x14); w.w(o + 0x10, 0); w.w(o + 0xA, 0); w.w(o + 0xC, tx2); w.w(o + 0xE, ty2); add(tx, ty, s)
    if rnd.random() < 0.5: add(tx, ty, item(w, 0x15))
    if rnd.random() < 0.5: add(tx2, ty2, item(w, 0x15))
    for (x, y), ids in cells.items(): flags.setdefault((x, y), 0)
    for (x, y), fl in flags.items():
        w.l(CELL(x, y), fl | chain(w, cells.get((x, y), [])))
    # object 0 (the free-list head record) sometimes looks like a monster / structure: the routines read it when the march hit nothing
    if rnd.random() < 0.1: w.w(OB(0), rnd.choice([0x80B3, 1])); w.b(OB(0) + 5, rnd.choice([0x12, 0x25]))

def arm(w, ch):
    """hand words, quiver / belt rows and a few other characters' items"""
    c = CH(ch)
    if rnd.random() < 0.92: w.w(c + 0x4E, 30); w.b(c + 0x5F, 0 if rnd.random() < 0.85 else rnd.choice([1, 2]))
    kind = rnd.choice(['bow', 'bow', 'throw', 'throw', 'throwarrow', 'zap', 'scroll', 'melee', 'none'])
    if kind == 'bow':
        w.w(c + 0x1A, item(w, 0x24, w8=rnd.choice([20, 150, 400]), wC=rnd.choice([0, 1, 3])))
        if rnd.random() < 0.85: w.w(c + 0x1C, item(w, rnd.choice([0x25, 0x25, 0x25, 0x28])))
    elif kind in ('throw', 'throwarrow'):
        w.w(c + 0x1A, item(w, 0x28 if kind == 'throw' else 0x25))
        if rnd.random() < 0.3: w.w(c + 0x1C, item(w, 0x28))
    elif kind == 'zap':
        w.w(c + 0x1A, item(w, 0x29, wE=rnd.choice([0x84, 0x80, 0x82]), b7=rnd.choice([0, 3])))
    elif kind == 'scroll':
        w.w(c + 0x1A, item(w, 4))
    elif kind == 'melee':
        w.w(c + 0x1A, item(w, rnd.choice([0, 1])))
    # quiver (equip row word 2, +0x3E) and dagger belt (word 3, +0x40)
    for slot, typ, gfx in ((0x3E, 0x25, 5), (0x40, 0x28, 0x1C)):
        if rnd.random() < 0.6:
            q = item(w, 0x13, gfx=rnd.choice([gfx, gfx, gfx, 7]), w8=rnd.choice([10, 40]))
            inner = [item(w, rnd.choice([typ, typ, 0x15])) for _ in range(rnd.choice([0, 1, 2, 3]))]
            w.w(OB(q) + 0xC, chain(w, inner)); w.w(c + slot, q)
    if rnd.random() < 0.2: w.w(c + 0x36, item(w, 0x15, gfx=rnd.choice([0xC0, 0x12])))
    return kind

def run(lines):
    out = subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        _, b, c, dd = l[len('script :'):].split('|')
        cs = c.split(); diff = {}
        log = [[int(v, 16) if i == 0 else int(v) for i, v in enumerate(e.split(','))] for e in b.split()[1:]]
        for t in dd.split():
            k, v = t.split(':'); diff[int(k, 16) - 0x8000] = int(v, 16)
        res.append(dict(log=log, seed=cs[0], d0=int(cs[2]), diff=diff))
    return res

N = int(sys.argv[4]) if len(sys.argv) > 4 else 300
cases, lines = [], []
sd = lambda: ''.join('%02x' % rnd.randrange(256) for _ in range(6))
body = lambda w: w.q + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p]

for n in range(N * 4):
    w = world(); squares(w); pos = rnd.randrange(4) if rnd.random() < 0.4 else rnd.choice([0, 0, 1]); ch = [v for k, o, v in w.p if k == 'w' and o == 0x1E74 + 2 * pos][-1]
    kind = arm(w, ch)
    for j in range(4):
        if j != ch and rnd.random() < 0.3: arm(w, j)
    btn = 2 if rnd.random() < 0.85 else 4; w.w(0x1EB2, btn)
    zr, sr = rnd.choice([-2, -1, 0, 1, 2]), rnd.choice([0, 1, 1, 2])
    hooks = ' '.join('H 0x%X 0' % o for o in CLICK_LOG) + ' H 0x12FEA %d H 0x10BCE %d' % (zr, sr)
    s = sd()
    lines.append(' '.join(['S', s, REAL, hooks, PTRS] + body(w) + ['C 0x13768 2 2 0 2 %d' % pos]))
    cases.append(dict(fam='click', pos=pos, btn=btn, ret={'zap': zr, 'scroll': sr}, arm=kind, seed=s, pokes=w.p))

for n in range(N):
    w = world()
    for k in range(1, 3):
        x, y = w.px + DX[w.f][0] * k, w.py + DX[w.f][1] * k; w.l(CELL(x, y), 0)
    w.l(CELL(w.px, w.py), 0x40000000 if rnd.random() < 0.15 else 0)
    bits = rnd.sample([b for b in range(15)] + [b + 16 for b in range(15)], rnd.choice([1, 1, 2, 3, 3, 4]))
    wc = sum(1 << b for b in bits if b < 16); we = sum(1 << (b - 16) for b in bits if b >= 16)
    if rnd.random() < 0.1: wc |= 0x8000
    sc = item(w, 4, wC=wc, wE=we); w.w(OB(sc) + 0x10, rnd.choice([1, 2, 3, 5, 9, 10, 21, 22, 23, 12]))
    nl = len(bits); pick = rnd.choice([p for p in [0, 0, 1, 1, 2, 4, 4] if p < nl or (p == 4 and nl < 4)])
    w.w(0x1EB2, 2); w.w(0x1EB4, pick); w.w(0x174A, rnd.choice([1, 1, 2]))
    rets = {o: rnd.choice([-2, -1, 0, 1, 2]) for o in SCROLL_FX}
    hooks = ' '.join('H 0x%X %d' % (o, rets[o]) for o in SCROLL_FX) + ' H 0x1FD06 0 H 0x1F3A8 0'
    s = sd()
    lines.append(' '.join(['S', s, REAL, hooks, PTRS] + body(w) + ['C 0x10BCE 1 2 %d' % sc]))
    cases.append(dict(fam='scroll', item=sc, pick=pick, rets={'%x' % k: v for k, v in rets.items()}, seed=s, pokes=w.p))

for n in range(N):
    w = world(); r = rnd.choice(['641e', '641e', '62d0', '62d0', '62d0', '61b0', '61b0', '61b0']); lvl = rnd.choice([1, 2, 5, 10, 30, 200, 400])
    if r == '62d0':
        x, y = w.px + DX[w.f][0], w.py + DX[w.f][1]
        ids = []
        if rnd.random() < 0.85:
            s = w.new(); o = OB(s); w.w(o, 1); w.b(o + 5, 0x2F); w.w(o + 0xA, rnd.choice([0, 0, 0, 1])); w.w(o + 0xE, rnd.choice([0, 1, 2, 3, 4, -1])); w.w(o + 0xC, rnd.randrange(4)); ids.append(s)
        if rnd.random() < 0.3: ids.insert(0, item(w, 0x15))
        w.l(CELL(x, y), chain(w, ids)); w.l(CELL(w.px, w.py), (0x1000 << w.f) if rnd.random() < 0.1 else 0)
        call = 'C 0x62D0 0'
    elif r == '641e':
        call = 'C 0x641E 1 2 %d' % lvl
        w.w(0x174A, rnd.choice([1, 1, 10, 2])); w.w(0x1E2C, rnd.choice([0, 1, 4])); w.w(0x1A14, rnd.randrange(4))
    else:
        call = 'C 0x61B0 0'
    pick = rnd.choice([0, 1, 2, 3, 4, 0xFFFF])
    # the recast cancel +0x49B4 walks the queue: sometimes an older ward (event 0x1E, a2 = 0x0D) for a character is queued
    if r == '61b0' and rnd.random() < 0.4:
        tgt = rnd.randrange(4); node = 0
        w.b(0x173F, node); w.b(0x173E, 1); q = 0x1036 + 12 * node
        w.l(q, ((w.p[[i for i, e in enumerate(w.p) if e[1] == 0x1750][0]][2]) + 500) & 0xFFFFFFFF); w.b(q + 4, 0x1E); w.b(q + 5, tgt); w.b(q + 6, 0x0D); w.b(q + 7, 1); w.b(q + 8, 0); w.b(q + 9, 0x96); w.w(q + 0xA, 0)
    hooks = 'H 0x10852 %d H 0x4AE 0 H 0x255DA 0 H 0x2D46 0 H 0x148C8 0 H 0xFD40 0 H 0x5EA 0 H 0x17D2A 0' % pick
    s = sd()
    lines.append(' '.join(['S', s, REAL, hooks, PTRS] + body(w) + [call]))
    cases.append(dict(fam='fx', routine=r, pick=pick, level=lvl, seed=s, pokes=w.p))

res = run(lines)
assert len(res) == len(cases)
KEEP = set(CLICK_LOG) | set(SCROLL_FX) | {0x12FEA, 0x10BCE, 0x10852, 0x255DA}
for c, r in zip(cases, res):
    # the text buffers (the number formatter's A4+0x19A8.., the scroll menu's lines at A4+0x1A28+0x385..) are UI and hold game text: not stored
    text = lambda o: 0x19A8 <= o <= 0x19AE or 0x1DA8 <= o < 0x1DC8
    c['out'] = dict(diff={str(k): v for k, v in sorted(r['diff'].items()) if not text(k)}, seed=r['seed'], d0=r['d0'], log=[e[:9] for e in r['log'] if e[0] in KEEP])
vec = dict(note='Generated by make_vectors_missile.py from the game\'s own code (the weapon-box click +0x13768 with its missile / scroll paths, the scroll reader +0x10BCE, '
           'the routines +0x641E / +0x62D0 / +0x61B0); see game-rules.md section 21', cases=cases)
gzip.open(sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_missile.json.gz'), 'wt', compresslevel=9).write(json.dumps(vec, separators=(',', ':')))
print('wrote', len(cases))
