#!/usr/bin/env python3
"""Generate vectors_inv.json.gz (pass 11): the inventory-screen click handler `+0xF0D6` (screen mode 2, region id in A4+0x1EB4) run for real in oracle_spell's `script` mode on synthetic A4 images: the
tabs, page flip, equipment boxes (+0xE56A, also the mode-1 hand boxes), mouth (+0xECF0), container boxes (+0x12128 / +0x128F6 / +0x12818) and the 16 cells (+0x11D04). UI and the not-yet-ported callees
(equipment-effect recompute +0x18088, item use +0x12FEA, the face / spell-page handler +0xF3A0, redraws +0x14DAC / +0x154C2 / +0x15102 ...) are HOOKED and logged. Each case stores the pokes, the oracle's complete A4 diff
and the hook log. Usage: make_vectors_inv.py <s1.bin> <s2.bin> [out] [n]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 18."""
import gzip, json, random, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
src = (here / 'make_vectors_pass8.py').read_text().split("\nSTRUCT = {")[0]
src = src.replace("rnd = random.Random(0x8A55508)", "rnd = random.Random(0x1A7E170)")
exec(compile(src, 'pass8-prefix', 'exec'))
N = int(sys.argv[4]) if len(sys.argv) > 4 else 1500
HOOKED = [0x14DAC, 0x154C2, 0x1546C, 0xF3A0, 0x16502, 0x15102, 0x163E6, 0x12FEA, 0xDC70, 0x18088, 0x170A8]
KEEP_INV = 'K 0x17EEA K 0x11992 K 0x46 K 0xE56A K 0x12128 K 0x128F6 K 0x12818 K 0x126D2 K 0x11D04 K 0x11FDC K 0xECF0 K 0x12B8C K 0xF0D6 K 0x4130 K 0x714 K 0x5EA ' + ' '.join('H 0x%X 0' % h for h in HOOKED)
LOGGED = set(HOOKED)
SLOT = [11, 10, 254, 254, 7, 9, 255, 28, 42, 42, 255, 27, 255, 25, 21, 21, 45, 26]
CLASSES = sorted(set(SLOT) - {255}) + [0x15, 0x0E, 0x05, 0x13, 0x23, 0x2C, 0x0C, 0x18, 0x30]

def gen():
    w = W(); nid = [1]
    def new():
        v = nid[0]; nid[0] += 1; return v
    mode = rnd.choice([2, 2, 2, 2, 1, 1, 10])
    w.w(0x174A, mode); w.w(0x1A24, rnd.randrange(4)); cur_ch = rnd.randrange(4); w.w(0x1A16, cur_ch); w.w(0x1A14, rnd.randrange(4))
    w.l(0x1750, rnd.randrange(1, 100000)); w.w(0x1742, 12); w.w(0x1740, 12); w.w(0x1744, rnd.randrange(4))
    page0 = rnd.randrange(3)
    for k in range(4):
        c = CH(k); rich = (k == cur_ch) or rnd.random() < 0.3; opened = []
        w.w(c, k if rnd.random() < 0.8 else rnd.randrange(4))
        w.w(c + 0x4E, rnd.choice([0, 30, 80, 80, 80, 80, 80, -3])); w.w(c + 0x50, 100)
        w.b(c + 0x5F, rnd.choice([0] * 9 + [1, 2])); w.b(c + 0x45, page0 if rnd.random() < 0.85 else rnd.randrange(3))
        w.b(c + 0x6E, rnd.choice([5, 20, 30, 128])); w.l(c + 0xA4, rnd.choice([0, 100, 4000, 19000, 29000]))
        w.w(c + 0x52, rnd.choice([0, 100, 3000, 4900, 4901, 4999])); w.w(c + 0x54, rnd.choice([0, 100, 3000, 4900, 4901, 4999])); w.w(c + 0x56, rnd.choice([0, 999, 1000, 1001, 5000]))
        w.b(c + 0x90, rnd.choice([0, 0, 1])); w.b(c + 0x64, rnd.randrange(3, 20)); w.b(c + 0x68, rnd.randrange(3, 20)); w.b(c + 0x62, rnd.randrange(0, 20))
        # equipment
        for p in range(3):
            for s in range(6):
                if rnd.random() < (0.45 if rich else 0.12):
                    i = new(); cls = SLOT[p * 6 + s] if SLOT[p * 6 + s] not in (254, 255) and rnd.random() < 0.8 else rnd.choice(CLASSES)
                    w.obj(i, w0=rnd.choice([0x12, 0x20, 0x31, 0xC0, 0x30]), b4=rnd.randrange(256), b5=cls, w8=rnd.choice([1, 5, 40, 200, 900]), wA=rnd.randrange(30), nx=0)
                    w.w(c + 0x16 + 12 * p + 2 * s, i)
        # containers (class 0x13 / 0x23): capacity cells, accepted class, contents
        for s in range(5):
            if rnd.random() < (0.75 if rich else 0.15):
                opened.append(s); i = new(); cap = rnd.choice([0, 3, 5, 8, 8]); acc = rnd.choice([0xFE, 0xFE, 0x15, 0x12, 0x05])
                w.obj(i, w0=rnd.choice([0x13, 0x20, 0xAA, 0x1A]), b5=rnd.choice([0x13, 0x13, 0x23]), b7=acc, w8=rnd.choice([5, 40, 120]), wA=rnd.randrange(20), wC=0, wE=rnd.choice([0, 20, 100, 400, 4000]), w10=cap, nx=0)
                cells = rnd.sample(range(16), rnd.choice([0, 1, 2, 3, 5])) if rich else []
                kids = []
                for cell in cells:
                    j = new(); w.obj(j, w0=rnd.choice([0x12, 0x20, 0x31]), b5=(acc if acc != 0xFE else rnd.choice([0x15, 0x05, 0x0E])), w8=rnd.choice([1, 5, 40, 200]), wA=rnd.randrange(30), nx=0); w.b(OB(j) + 6, cell); kids.append(j)
                link(w, kids); w.w(OB(i) + 0xC, kids[0] if kids else 0)
                w.w(c + 0x3A + 2 * s, i)
        w.b(c + 0x44, rnd.choice(opened) if opened and rnd.random() < 0.8 else rnd.choice([0xFF, 0, 1, 2, 3, 4]))
    # the cursor item
    cur = 0
    r = rnd.random()
    if r < 0.8:
        cur = new()
        kind = rnd.choice(['equip', 'equip', 'equip', 'cont', 'food', 'potion', 'junk', 'x2c'])
        if kind == 'equip': w.obj(cur, w0=rnd.choice([0x12, 0x20, 0x31]), b4=rnd.randrange(256), b5=rnd.choice(SLOT), w8=rnd.choice([1, 5, 40, 900]), wA=rnd.randrange(30), nx=0)
        elif kind == 'cont': w.obj(cur, w0=rnd.choice([0x13, 0xAA, 0x1A, 0x20]), b5=rnd.choice([0x13, 0x23]), b7=rnd.choice([0xFE, 0x15]), w8=rnd.choice([5, 40]), wA=rnd.randrange(20), wC=0, wE=rnd.choice([100, 400]), w10=rnd.choice([3, 8]), nx=0)
        elif kind == 'food': w.obj(cur, w0=rnd.choice([0x12, 0x20]), b5=0x0E, wE=rnd.choice([10, 300, 1000, 5000]), w10=rnd.choice([1, 1, 2, 3]), w8=rnd.choice([1, 5]), nx=0)
        elif kind == 'potion': w.obj(cur, w0=rnd.choice([0x12, 0x20, 0x13]), b5=5, b7=rnd.choice([0, 0, 1, 3]), wE=rnd.choice([0x9E, 0x9E, 0x96, 0x84]), w8=rnd.choice([1, 5]), nx=0)
        elif kind == 'x2c': w.obj(cur, w0=0x20, b5=0x2C, b4=rnd.randrange(256), w8=5, nx=0)
        else: w.obj(cur, w0=rnd.choice([0x12, 0x20, 0x1A, 0xAA]), b5=rnd.choice(CLASSES), b4=rnd.randrange(256), w8=rnd.choice([1, 5, 200]), nx=0)
    w.w(0x1A22, cur)
    free_list(w, 150, 40); events(w, [1, 20], chars=(0, 1, 2, 3))
    ids = [0, 1, 2, 3, 5, 6, 7, 0xA, 0xB, 0xC, 0xD, 0xE, 0xF, 0x10, 0x11, 0x14, 0x15, 0x16, 0x17, 0x18] + list(range(0x1E, 0x2E)) * 2 + [4, 8, 9, 0x12, 0x13, 0x19]
    i = rnd.choice(ids)
    w.w(0x1EB4, i)
    c0 = CH(cur_ch)
    if rnd.random() < 0.75 and (0xA <= i <= 0xF or 0x14 <= i <= 0x18 or 0x1E <= i <= 0x2D or i == 0x11):
        # focus: a living, idle current character and a cursor item that can plausibly go where the click points
        w.w(c0 + 0x4E, 80); w.b(c0 + 0x5F, 0); w.w(c0, rnd.randrange(4)); w.b(c0 + 0x6E, rnd.choice([20, 30, 128]))
        if 0xA <= i <= 0xF:
            slot = i - 0xA; pg = rnd.randrange(3); w.b(c0 + 0x45, pg)
            cls = SLOT[pg * 6 + slot] if rnd.random() < 0.7 and SLOT[pg * 6 + slot] < 254 else rnd.choice(SLOT)
            it = 100 + rnd.randrange(10); cls_word = rnd.randrange(4)
            w.obj(it, w0=rnd.choice([0x12, 0x20, 0x31]), b4=((1 << (cls_word)) | rnd.randrange(256)) & 0xFF, b5=rnd.choice([cls, cls, rnd.choice(SLOT)]), w8=rnd.choice([1, 5, 40, 900]), wA=rnd.randrange(30), nx=0)
            w.w(c0, cls_word if rnd.random() < 0.85 else rnd.randrange(4))
            if rnd.random() < 0.7: w.w(0x1A22, it)
            if rnd.random() < 0.6:
                o = 110 + rnd.randrange(10); w.obj(o, w0=0x12, b4=rnd.randrange(256), b5=cls, w8=rnd.choice([1, 40, 900]), wA=rnd.randrange(20), nx=0); w.w(c0 + 0x16 + 12 * pg + 2 * slot, o)
        elif 0x14 <= i <= 0x18:
            k = i - 0x14
            cont = 120 + k; cap = rnd.choice([3, 5, 8]); acc = rnd.choice([0xFE, 0xFE, 0x15])
            w.obj(cont, w0=rnd.choice([0x13, 0x20, 0xAA, 0x1A]), b5=rnd.choice([0x13, 0x23]), b7=acc, w8=rnd.choice([5, 40]), wA=rnd.randrange(20), wC=0, wE=rnd.choice([100, 400, 4000]), w10=cap, nx=0)
            w.w(c0 + 0x3A + 2 * k, cont if rnd.random() < 0.85 else 0); w.b(c0 + 0x44, rnd.choice([k, k, 0xFF, (k + 1) % 5]))
            it = 130 + rnd.randrange(5)
            kind = rnd.choice(['item', 'cont', 'cont', 'none'])
            if kind == 'cont': w.obj(it, w0=rnd.choice([0x13, 0xAA, 0x1A, 0x20]), b5=rnd.choice([0x13, 0x23]), b7=0xFE, w8=5, wA=3, wC=0, wE=100, w10=4, nx=0); w.w(0x1A22, it)
            elif kind == 'item': w.obj(it, w0=0x12, b5=0x15, w8=rnd.choice([1, 5, 40]), wA=rnd.randrange(30), nx=0); w.w(0x1A22, it)
            else: w.w(0x1A22, 0)
        elif 0x1E <= i <= 0x2D:
            k = rnd.randrange(5)
            cont = 120 + k; cap = rnd.choice([5, 8, 8]); acc = rnd.choice([0xFE, 0xFE, 0x15])
            w.obj(cont, w0=0x13, b5=0x13, b7=acc, w8=5, wA=rnd.randrange(10), wC=0, wE=rnd.choice([200, 4000]), w10=cap, nx=0)
            kids = []
            for cell in rnd.sample(range(16), rnd.choice([0, 2, 4])):
                j = 140 + len(kids); w.obj(j, w0=0x12, b5=0x15, w8=rnd.choice([1, 5, 40]), wA=rnd.randrange(30), nx=0); w.b(OB(j) + 6, cell); kids.append(j)
            link(w, kids); w.w(OB(cont) + 0xC, kids[0] if kids else 0)
            w.w(c0 + 0x3A + 2 * k, cont); w.b(c0 + 0x44, k)
            if rnd.random() < 0.7:
                it = 135; w.obj(it, w0=0x12, b5=0x15 if acc != 0xFE else rnd.choice([0x15, 0x05]), w8=rnd.choice([1, 5, 40]), wA=rnd.randrange(30), nx=0); w.w(0x1A22, it)
            elif rnd.random() < 0.5: w.w(0x1A22, 0)
        elif i == 0x11:
            it = 100; kind = rnd.choice(['food', 'food', 'potion'])
            if kind == 'food': w.obj(it, w0=0x20, b5=0x0E, wE=rnd.choice([10, 300, 1000]), w10=rnd.choice([1, 2, 3]), w8=1, nx=0)
            else: w.obj(it, w0=rnd.choice([0x12, 0x20]), b5=5, b7=rnd.choice([0, 1, 3]), wE=rnd.choice([0x9E, 0x84]), w8=1, nx=0)
            w.w(0x1A22, it); w.w(c0 + 0x52, rnd.choice([100, 3000, 4901])); w.w(c0 + 0x54, rnd.choice([100, 3000, 4901]))
    return w, dict(fam='inv', id=i, mode=mode)

cases = []; lines = []
for _ in range(N):
    w, meta = gen()
    sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6))
    txt = ' '.join(['S', sd, KEEP_INV] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in w.p] + ['C 0xF0D6 0'])
    cases.append(dict(meta, pokes=w.p)); lines.append(txt)
res = run2(lines)
assert len(res) == len(cases)
for c, r in zip(cases, res):
    c['out'] = dict(diff={str(k): v for k, v in sorted(r['diff'].items())}, log=[[e[0]] + e[1:5] for e in r['log'] if e[0] in LOGGED])
vec = dict(note='Generated by make_vectors_inv.py from the game\'s own code', cases=cases)
gzip.open(sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_inv.json.gz'), 'wt', compresslevel=9).write(json.dumps(vec, separators=(',', ':')))
print('wrote', len(cases), 'cases;', sum(1 for c in cases if c['out']['diff']), 'with a diff')
