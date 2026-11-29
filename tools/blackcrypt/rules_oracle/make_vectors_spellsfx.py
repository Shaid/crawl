#!/usr/bin/env python3
"""Generate vectors_spellsfx.json.gz: every spell id 0..59 cast through the real CastSpell dispatcher (S_1 +0x7044, `C 0x7044 1 2 0`, slot 0 of the
active character) in oracle_spell, on synthetic worlds, with the sound request PlaySfx +0x4AE HOOKED (logged with its four argument words: id, positional
flag, x, y) next to the "spent" (+0x4876) and "failed" (+0x4960) markers and the routines a handler calls on the way. The question each case answers:
does this handler request a sound, which one, and on which outcome. Usage: make_vectors_spellsfx.py <s1.bin> <s2.bin> [out] [cases per spell].
Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 20.6."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
A4 = 0xA8BF0 + 0x7FFE
ORACLE = str(here / 'oracle_spell')
rnd = random.Random(0x5F5F1D)
CH = lambda i: 0x1758 + 0xA8 * i
OB = lambda i: -0x6E7A + 0x14 * i
CELL = lambda x, y: -0x37CA + (y << 8) + (x << 2)
DX = [(0, 1), (1, 0), (0, -1), (-1, 0)]
KEEP_REAL = 'K 0x17EEA K 0x6 K 0x46 K 0xFE K 0x27D28 K 0x1744A K 0x126D2 K 0x11992'
LOGGED = [0x4AE, 0x4876, 0x4960, 0x5EA, 0x10852, 0x2D46, 0x255DA, 0x1F3A8, 0x0B25A, 0x1957A, 0x15D82, 0x3B94, 0x18D00]
PTRS = 'l %d %d l %d %d' % (0x80058 + 0x27D2E, A4 - 0x37CA, 0x80058 + 0x27D34, A4 - 0x6E7A)

class W:
    def __init__(s): s.p = []
    def b(s, o, v): s.p.append(['b', o, v & 0xFF])
    def w(s, o, v): s.p.append(['w', o, v & 0xFFFF])
    def l(s, o, v): s.p.append(['l', o, v & 0xFFFFFFFF])

def gen(spell):
    w = W(); act = rnd.randrange(4)
    w.w(0x174A, rnd.choice([0, 1, 10])); w.w(0x1A14, act)
    f = rnd.randrange(4); px = rnd.randrange(8, 20); py = rnd.randrange(8, 20)
    w.w(0x1744, f); w.w(0x1742, px); w.w(0x1740, py); w.w(0x1A1E, 0)
    for i in range(4): w.w(0x1E74 + 2 * i, i)
    w.l(0x1750, rnd.randrange(0, 100000)); w.w(0x1754, rnd.choice([0, 50, 400]))
    for g in (0x1E28, 0x1E2A, 0x1E2C, 0x1E2E): w.w(g, rnd.choice([0, 0, 1, 3]))
    for i in range(4):
        w.w(CH(i), rnd.randrange(4)); w.b(CH(i) + 0x5E, rnd.randrange(1, 25)); w.b(CH(i) + 0x6A, rnd.randrange(-3, 6))
        w.b(CH(i) + 0x65, rnd.randrange(0, 31)); w.b(CH(i) + 0x66, rnd.randrange(0, 31))
        mx = rnd.choice([20, 60, 120]); w.w(CH(i) + 0x50, mx); w.w(CH(i) + 0x4E, rnd.choice([0, -3, 1, mx // 2, mx, mx]))
        w.b(CH(i) + 0x9A, rnd.choice([0, 0, 1, 2])); w.b(CH(i) + 0x97, rnd.choice([0, 0, 1])); w.w(CH(i) + 0x52, rnd.choice([0, 300, 5000])); w.w(CH(i) + 0x54, rnd.choice([0, 300, 5000]))
        w.b(CH(i) + 0x62, rnd.randrange(-5, 20)); w.b(CH(i) + 0x64, rnd.randrange(3, 25)); w.b(CH(i) + 0x69, rnd.choice([0, 10, 80]))
        w.l(CH(i) + 0xA0, rnd.choice([0, 900, 40000]))
        for s in range(5): w.b(CH(i) + 0x49 + s, 255)
    w.b(CH(act) + 0x49, spell); w.w(CH(act) + 0x4E, rnd.choice([15, 40]))
    # free list 40..69 (head = object 0's +0x12)
    ids = list(range(40, 70)); rnd.shuffle(ids); w.w(OB(0) + 0x12, ids[0])
    for a_, b_ in zip(ids, ids[1:] + [0]): w.w(OB(a_) + 0x12, b_)
    pflags = (0x1000 << f) if rnd.random() < 0.15 else 0
    pflags |= 0x40000000 if rnd.random() < 0.1 else 0
    pflags |= rnd.choice([0, 0, 0, 0x10000, 0x30000])
    w.l(CELL(px, py), pflags); w.px, w.py = px, py
    # the front squares: a monster group (sometimes the ram boss), a structure (glyph / trap / wall), or nothing
    for k in (1, 2):
        fx, fy = px + DX[f][0] * k, py + DX[f][1] * k
        r = rnd.random(); base_id = 1 + 6 * (k - 1); chain = []
        if r < 0.45:
            for m in range(rnd.choice([1, 1, 2])):
                P, S = base_id + 2 * m, base_id + 2 * m + 1
                w.w(OB(P), rnd.choice([0x80B3, 0x80B3, 0x80B7, 0x80C5, 0x80B2])); w.w(OB(P) + 8, rnd.choice([1, 20, 200])); w.b(OB(P) + 2, rnd.randrange(256)); w.w(OB(P) + 0x10, S)
                w.w(OB(S) + 8, rnd.choice([10, 100, 300])); w.b(OB(S) + 0xB, rnd.choice([4, 0, 1, 2, 3])); w.b(OB(S) + 0x12, rnd.randrange(200))
                chain.append(P)
        elif r < 0.7:
            P = base_id; w.w(OB(P), 1); w.b(OB(P) + 5, rnd.choice([0x10, 0x1E, 0x11, 0x12])); w.w(OB(P) + 0xC, rnd.choice([1, 2, 3])); w.w(OB(P) + 0xE, rnd.choice([0, 1, 3, 9]))
            chain.append(P)
        for a_, b_ in zip(chain, chain[1:] + [0]): w.w(OB(a_) + 0x12, b_)
        w.l(CELL(fx, fy), (chain[0] if chain else 0) | rnd.choice([0, 0, 0, 0x10000, 0x30000]))
    # the event queue: empty active list (head 0x96), free list 0..149 in order (rules-spell9.ts QN)
    w.b(0x173F, 0x96); w.b(0x173E, 0)
    for i in range(150): w.b(0x1036 + 12 * i + 9, i + 1 if i < 149 else 0x96)
    if spell == 26: w.b(-0x779A, rnd.choice([0x6A, 0x6A, 0]))
    return w

def run(lines):
    out = subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        _, b, c, _ = l[len('script :'):].split('|')
        log = [[int(v, 16) if i == 0 else int(v) for i, v in enumerate(e.split(','))] for e in b.split()[1:]]
        res.append(dict(log=log, d0=int(c.split()[2])))
    return res

N = int(sys.argv[4]) if len(sys.argv) > 4 else 40
cases, lines = [], []
for spell in range(60):
    for n in range(N):
        w = gen(spell); sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6)); pick = rnd.choice([0, 1, 2, 3, 0, 1, 4, 0xFFFF])
        hooks = ' '.join('H 0x%X %d' % (o, pick if o == 0x10852 else 0) for o in LOGGED)
        lines.append(' '.join(['S', sd, KEEP_REAL, hooks, PTRS] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p] + ['C 0x7044 1 2 0']))
        cell = [v for k, o, v in w.p if k == 'l' and o == CELL(w.px, w.py)][-1]
        cases.append(dict(spell=spell, seed=sd, pick=pick, anti=1 if cell & 0x40000000 else 0))   # the world is reproducible from the generator (deterministic); only what the test reads is stored
# family 'item': the item-use dispatcher +0x12FEA (character, item) with the effect routines it calls running FOR REAL (LIGHT, DISPEL, the rays, HEALING,
# RAISE DEAD, the four Ram-boss items), so the case records the whole sound sequence of using that item; the boss stage A4+0x1A1E is drawn 0..5
for n in range(N * 12):
    w = gen(0xFF); ch = rnd.randrange(4); item = 30; eff = rnd.choice(list(range(0x7E, 0xAB)) + [0x8D, 0x8E, 0x8F, 0x90] * 3)
    w.w(OB(item), rnd.choice([0x12, 0x13])); w.b(OB(item) + 5, 0x15); w.w(OB(item) + 0xE, eff); w.w(OB(item) + 0x10, rnd.randrange(0, 4000)); w.w(OB(item) + 0x12, 0)
    w.b(OB(item) + 7, rnd.choice([0xFF, 0xFF, 1, 2, 5])); w.w(0x1A24, rnd.randrange(4)); stage = rnd.choice([0, 1, 2, 3, 4, 5]); w.w(0x1A1E, stage)
    sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6)); pick = rnd.choice([0, 1, 2, 3, 0, 1, 4, 0xFFFF])
    hooks = ' '.join('H 0x%X %d' % (o, pick if o == 0x10852 else 0) for o in LOGGED)
    lines.append(' '.join(['S', sd, KEEP_REAL, 'K 0x12FEA K 0x2B4', hooks, PTRS] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p] + ['C 0x12FEA 2 2 %d 2 %d' % (item, ch)]))
    cell = [v for k, o, v in w.p if k == 'l' and o == CELL(w.px, w.py)][-1]
    cases.append(dict(fam='item', eff=eff, stage=stage, seed=sd, pick=pick, anti=1 if cell & 0x40000000 else 0))
# family 'attack': the portrait weapon-box click +0x13768(position) with the use-kind classifier +0x12BE0 and the class check +0x12B8C real; the first callee of
# every kind's path is hooked (melee +0x1451E, item use +0x12FEA, bow / throw +0x12E20, scroll +0x20674 / +0x10BCE, cursor drop +0x13F10) next to PlaySfx
ATT_H = [0x1451E, 0x12FEA, 0x12E20, 0x20674, 0x10BCE, 0x13F10]
for n in range(N * 15):
    w = gen(0xFF); pos = rnd.randrange(4); btn = rnd.choice([2, 4])
    w.w(0x1EB2, btn)
    for i in range(4):
        w.b(CH(i) + 0x5F, rnd.choice([0, 0, 0, 1, 2, 3])); w.w(CH(i) + 0x4E, rnd.choice([0, -2, 5, 30, 30]))
        for k, oid in ((0x1A, 30 + 2 * i), (0x1C, 31 + 2 * i)):
            if rnd.random() < 0.7:
                w.w(CH(i) + k, oid); w.w(OB(oid), rnd.choice([0x12, 0x20, 0x35])); w.b(OB(oid) + 4, rnd.choice([0xF, 0xF, 1, 2, 4, 8, 0]))
                w.b(OB(oid) + 5, rnd.choice([0, 1, 2, 3, 4, 0xD, 0x24, 0x25, 0x28, 0x29, 0x15, 0x05])); w.w(OB(oid) + 0xC, rnd.choice([0, 2, 2, 1]))
                w.w(OB(oid) + 0xE, rnd.choice([0, 5, 0x80, 0x84, 0x96, 0x8000])); w.b(OB(oid) + 7, rnd.choice([0, 1, 5, 0xFF])); w.w(OB(oid) + 0x12, 0)
            else: w.w(CH(i) + k, 0)
    sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6))
    hooks = ' '.join('H 0x%X 0' % o for o in LOGGED + ATT_H)
    lines.append(' '.join(['S', sd, KEEP_REAL, 'K 0x13768 K 0x12BE0 K 0x12B8C', hooks, PTRS] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p] + ['C 0x13768 2 2 0 2 %d' % pos]))
    cases.append(dict(fam='attack', pos=pos, btn=btn, seed=sd, pokes=w.p))
res = run(lines)
assert len(res) == len(cases)
for c, r in zip(cases, res):
    lg = [[e[0]] + e[1:5] for e in r['log'] if e[0] in LOGGED or e[0] in ATT_H]
    c['out'] = dict(d0=r['d0'], sfx=[e[1:5] for e in lg if e[0] == 0x4AE], spent=any(e[0] == 0x4876 for e in lg), failed=any(e[0] == 0x4960 for e in lg), calls=[e[0] for e in lg])
vec = dict(note='Generated by make_vectors_spellsfx.py from the game\'s own code (CastSpell +0x7044 with PlaySfx +0x4AE hooked); see game-rules.md section 20.6', cases=cases)
gzip.open(sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_spellsfx.json.gz'), 'wt', compresslevel=9).write(json.dumps(vec, separators=(',', ':')))
print('wrote', len(cases))
