#!/usr/bin/env python3
"""Generate vectors_panel.json.gz (pass 12): the two viewport hotspot handlers that change state: the FOUNTAIN / receptacle click `+0xDD8E` (hotspot 0x6E: the structure of type 0x1F on the square in front, a flask
filled from it or a cursor item of class 0x2B put into it) and the PLAQUE click `+0x15D82(arg)` (hotspot 0x6A: the type-0x20 structure on the party square, level / amulet / owner gate, text popup). Real code in
oracle_spell `script` mode on synthetic A4 images; the structure lookup `+0x27D28`, the step `+0x2B4`, the cursor change `+0x4130`, object free `+0x46` run for real; TriggerActionsAt `+0xCF34`, the palette
`+0x2D46`, the redraws `+0x203A0` / `+0x249DA`, the text popup `+0x15C36` and the message printer `+0x1F3A8` are hooked and logged. Usage: make_vectors_panel.py <s1.bin> <s2.bin> [out] [n]. Deterministic.
Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 19."""
import gzip, json, random, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
src = (here / 'make_vectors_pass8.py').read_text().split("\nSTRUCT = {")[0]
src = src.replace("rnd = random.Random(0x8A55508)", "rnd = random.Random(0x9A4E1)")
exec(compile(src, 'pass8-prefix', 'exec'))
N = int(sys.argv[4]) if len(sys.argv) > 4 else 600
HOOK_OFFS = [0xCF34, 0x2D46, 0x203A0, 0x249DA, 0x15C36, 0x1F3A8, 0x82D9E - 0x80058, 0x1E8CC]
KEEP = 'K 0x17EEA K 0x2B4 K 0x4130 K 0x714 K 0x5EA K 0x46 K 0x27D28 K 0xDD8E K 0x15D82 ' + ' '.join('H 0x%X 0' % h for h in HOOK_OFFS)
LOGGED = set(HOOK_OFFS)
TXT = lambda t: -0x7B90 + 6 * t    # the plaque text table (word count, long pointer)

def chars(w):
    for i in range(4):
        c = CH(i)
        w.w(c + 0x4E, rnd.choice([0, 15, 40, 90])); w.w(c + 0x50, 100); w.b(c + 0x5E, rnd.choice([1, 3, 5, 9, 20]))
        w.w(c + 0x56, rnd.choice([0, 10, 999])); w.w(c + 0x52, rnd.choice([0, 50, 3000])); w.w(c + 0x54, rnd.choice([0, 50, 3000]))
        w.b(c + 0x90, rnd.choice([0, 0, 1])); w.b(c + 0x64, rnd.randrange(3, 20)); w.b(c + 0x68, rnd.randrange(3, 20)); w.b(c + 0x62, rnd.randrange(0, 20))

def gen(fam):
    w = W(); px, py, f = rnd.randrange(4, 30), rnd.randrange(4, 30), rnd.randrange(4)
    w.w(0x1742, px); w.w(0x1740, py); w.w(0x1744, f); w.w(0x1A24, rnd.randrange(4)); w.w(0x1A14, rnd.randrange(4)); w.w(0x1E7C, 0x1000); w.w(0x1E7E, 0x2000)
    chars(w)
    for t in range(0, 17): w.w(TXT(t), rnd.randrange(1, 9)); w.l(TXT(t) + 2, 0x300000 + 0x100 * t)
    fx, fy = px + DX[f][0], py + DX[f][1]
    tx, ty = (fx, fy) if fam == 'fountain' else (px, py)
    typ = 0x1F if fam == 'fountain' else 0x20
    nid = [1]
    def new():
        v = nid[0]; nid[0] += 1; return v
    chain = []
    for _ in range(rnd.choice([0, 1])):    # noise before the structure
        i = new(); w.obj(i, w0=rnd.choice([0x12, 0x20]), b5=0x15, nx=0); chain.append(i)
    S = 0
    if rnd.random() < 0.9:
        S = new(); chain.append(S)
        if fam == 'fountain':
            key = rnd.choice([0, 0, 1, 2, 3, 5]); item_gfx = rnd.choice([0x12, 0x12, 0x13])
            w.obj(S, w0=1, b4=0, b5=typ, wC=rnd.choice([0, 0, 2, 3]), wE=rnd.choice([0, 0, 0, 1, 2, 3]), w8=rnd.choice([0, 0x9E, 0x96, 0x40]), b7=rnd.choice([0, 1, 2, 5, 0xFF, 3]), nx=0)
            w.b(OB(S) + 0xD, rnd.choice([0, 1, 3, 9]))
        else:
            w.obj(S, w0=1, b4=0, b5=typ, wC=rnd.randrange(1, 17), wE=rnd.choice([0, 0, 1, 3, 5, 12]), w10=rnd.choice([0, 0, 1, 2, 3]), nx=0)
    chain.append(None)
    chain = [c for c in chain if c]
    link(w, chain); w.l(CELL(tx, ty), chain[0] if chain else 0)
    # the cursor item
    cur = 0
    r = rnd.random()
    if fam == 'fountain' and r < 0.85:
        cur = new()
        cls = rnd.choice([0x2B, 0x2B, 0x15, 0x05]); gfx = rnd.choice([0x12, 0x12, 0x13, 0x20])
        wC = 0
        if S and cls == 0x2B: wC = rnd.choice([w_ for w_ in [0]] + [0, 1, 2, 3])
        w.b(OB(cur) + 0xD, rnd.choice([0, 1, 3, 9]))
        w.obj(cur, w0=gfx, b4=0, b5=cls, b7=rnd.choice([0, 1, 4]), wC=wC, wE=rnd.choice([0, 1, 2, 3, 0x40]), w8=rnd.choice([1, 5]), nx=0)
        # make the receptacle match the item sometimes: struct +0xE == item +0xC
        if S and cls == 0x2B and rnd.random() < 0.6:
            w.w(OB(S) + 0xE, wC if wC else 1); w.w(OB(cur) + 0xC, wC if wC else 1); w.w(OB(S) + 0xC, rnd.choice([1, 2]))
    elif fam == 'plaque' and r < 0.4:
        cur = new(); w.obj(cur, w0=0x12, b5=0x15, nx=0)
    w.w(0x1A22, cur)
    # the active character's worn item at +0x38 (the amulet box): the special graphic, another, or nothing
    ch = CH(w.p[[x[1] for x in w.p].index(0x1A24 - 0x0) ][2]) if False else None
    free_list(w, 150, 40); events(w, [1, 20], chars=(0, 1, 2, 3))
    meta = dict(fam=fam)
    if fam == 'plaque':
        act = [x for x in w.p if x[1] == 0x1A24][-1][2]
        am = rnd.choice([0, 0, 0x5C, 0x5C, 0x12, 0x30]); amul = 0
        if am:
            amul = new(); w.obj(amul, w0=am, b5=0x1A, w10=rnd.choice([0, 0, 1, 2, 3]), nx=0)
        w.w(CH(act) + 0x38, amul)
        meta['arg'] = rnd.choice([0, 0, 1])
    return w, meta

cases = []; lines = []
for n in range(N):
    fam = 'fountain' if n % 2 == 0 else 'plaque'
    w, meta = gen(fam)
    sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6))
    call = 'C 0xDD8E 0' if fam == 'fountain' else 'C 0x15D82 1 2 %d' % meta['arg']
    txt = ' '.join(['S', sd, KEEP, PTRS] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p] + [call])
    cases.append(dict(meta, pokes=w.p)); lines.append(txt)
res = run2(lines)
assert len(res) == len(cases)
for c, r in zip(cases, res):
    c['out'] = dict(diff={str(k): v for k, v in sorted(r['diff'].items())}, log=[[e[0]] + e[1:8] for e in r['log'] if e[0] in LOGGED])
vec = dict(note='Generated by make_vectors_panel.py from the game\'s own code', cases=cases)
gzip.open(sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_panel.json.gz'), 'wt', compresslevel=9).write(json.dumps(vec, separators=(',', ':')))
print('wrote', len(cases), 'cases;', sum(1 for c in cases if c['out']['diff']), 'with a diff;', sum(1 for c in cases if c['out']['log']), 'with a log')
