#!/usr/bin/env python3
"""Generate vectors_mapstore.json.gz: the per-map store behind TempDungeons, run for real in oracle_spell's `script` mode on synthetic A4 images.
  pack    +0x1900E(flag): the current map (A4+0x1E5C) packed into the buffer +0x1FBF8 returns (hooked to 0x200000): the clock long A4+0x1750, the last row byte
          A4+0x1F12, per row 0..last the first / last column whose cell is not 0x0FF00000 (0x40 / 0xFF for an empty row) and the cells between, each followed by its
          object chain (records verbatim; a monster's second record and, when its byte +0x13 is set, the due long of its type-1 event; loot / container contents
          recursively; the action records of types 0x0F 0x16 0x1D 0x1E 0x1F 0x21), then the count word and the 12-byte nodes of the queued events 0x22 / 0x28 / 0x29.
          flag 1 (the stairs follow-up) also frees every record it wrote (+0x46) and cancels those events and the types 1 / 5 (+0x55E). The DOS calls (Open, Seek to the
          map's offset A4+0x1EDE[map-1], Write, Close) are hooked and logged; the dumped buffer is the packed image.
  unpack  +0x18852(): a packed image (the output of a pack case) poked into the buffer, the DOS calls hooked (Seek, Read length: the next map's offset minus this one's,
          40000 for map 13), then the real code: the grid clear +0x1E4(0), the clock compare, cell / record / action re-allocation from the free lists (+0x6), the
          monsters' type-1 events and the saved events re-scheduled (+0x5EA) with due + (now - saved clock). Complete A4 diff.
Usage: make_vectors_mapstore.py <s1.bin> <s2.bin> [out] [cases per family] [chain density]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 23."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_mapstore.json.gz')
N = int(sys.argv[4]) if len(sys.argv) > 4 else 60
DENS = float(sys.argv[5]) if len(sys.argv) > 5 else 0.3      # chance a written cell carries a chain (the committed subset keeps it small)
A4 = 0xA8BF0 + 0x7FFE
ORACLE = str(here / 'oracle_spell')
BUF = 0x200000
DOS = 0x2000                                   # fake dos.library base poked into A4+0x1E58; the LVOs are hooked
LVO = {'open': -0x1E, 'close': -0x24, 'read': -0x2A, 'write': -0x30, 'seek': -0x42}
H = lambda lvo: '0x%X' % ((DOS + lvo - 0x80058) & 0xFFFFFFFF)   # hook offsets are S_1-relative; these wrap to the low addresses
LO, HI = -0x6E7A, 0x1760                       # the poked region: objects, grid, action table, event nodes, list heads, clock
rnd = random.Random(0x7E3D)
ACT_TYPES = [0x0F, 0x16, 0x1D, 0x1E, 0x1F, 0x21]
OTHER = [0x10, 0x11, 0x12, 0x14, 0x15, 0x15, 0x15, 0x17, 0x20, 0x2F]

def run(lines):
    out = subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        parts = l[len('script :'):].split('|')
        log = parts[1].split()[1:]
        dump = parts[3].strip()[2:] if parts[3].strip().startswith('M ') else ''
        diff = {}
        for t in parts[-1].split():
            k, v = t.split(':'); diff[int(k, 16) - 0x8000] = int(v, 16)
        res.append(dict(log=[[int(x, 16) if i == 0 else int(x) for i, x in enumerate(e.split(','))] for e in log], dump=dump, diff=diff))
    return res

def world(free_n):
    """a synthetic map: cells, chains of records, action chains, the event queue, the object free list. Sparse dicts (offsets from A4)."""
    ids = list(range(1, 700)); rnd.shuffle(ids)
    acts = list(range(1, 256)); rnd.shuffle(acts)
    objs, actrec, cells, mons = {}, {}, {}, []
    def rec(): return bytearray(rnd.randrange(256) for _ in range(20))
    def chain(depth, top):
        n = rnd.choice([1, 1, 2, 3]); out = []
        for _ in range(n):
            i = ids.pop(); r = rec(); kind = rnd.random()
            r[0] &= 0x7F
            if kind < .25:                                   # monster
                r[0] |= 0x80; s = ids.pop(); sr = rec(); sr[0x13] = rnd.choice([0, 0, 1, 1, 5]); objs[s] = sr
                r[0x10:0x12] = s.to_bytes(2, 'big'); mons.append((i, sr[0x13]))
                loot = chain(depth + 1, False) if depth < 2 and rnd.random() < .5 else []
                r[0xA:0xC] = (loot[0] if loot else 0).to_bytes(2, 'big')
            elif kind < .45:                                 # container
                r[5] = rnd.choice([0x13, 0x23])
                kids = chain(depth + 1, False) if depth < 2 and rnd.random() < .6 else []
                r[0xC:0xE] = (kids[0] if kids else 0).to_bytes(2, 'big')
            elif kind < .7:                                  # a structure with an action chain
                r[5] = rnd.choice(ACT_TYPES)
                if top and rnd.random() < .8:
                    k = rnd.choice([1, 1, 2, 3, 4]); slots = [acts.pop() for _ in range(k)]
                    circ = rnd.random() < .35
                    for j, a in enumerate(slots):
                        ar = bytearray(rnd.randrange(256) for _ in range(8))
                        ar[7] = slots[j + 1] if j + 1 < k else (slots[0] if circ else 0); actrec[a] = ar
                    r[0xD] = slots[0]
                else: r[0xD] = 0
            else: r[5] = rnd.choice(OTHER)
            objs[i] = r; out.append(i)
        for a_, b_ in zip(out, out[1:] + [0]): objs[a_][0x12:0x14] = b_.to_bytes(2, 'big')
        return out
    last = rnd.choice([rnd.randrange(64), rnd.randrange(8), 63, 0])
    for y in range(last + 1):
        if rnd.random() < .25: continue
        c0 = rnd.randrange(64); c1 = min(63, c0 + rnd.choice([0, 1, 3, 8, 20, 63]))
        for x in range(c0, c1 + 1):
            if rnd.random() < .2 and x not in (c0, c1): continue
            v = rnd.randrange(1 << 32) & 0xFFFFF000
            if v == 0x0FF00000: v ^= 0x1000
            if rnd.random() < DENS and len(ids) > 40: v |= chain(0, True)[0]
            cells[y * 64 + x] = v
    # stray non-default cells below the last row (the pack never looks there)
    for _ in range(rnd.choice([0, 0, 3])):
        y = rnd.randrange(64)
        if y > last: cells[y * 64 + rnd.randrange(64)] = rnd.randrange(1 << 32) & 0xFFFF0000
    # the event queue: k active nodes in due order, the rest free in random order
    nodes = list(range(150)); rnd.shuffle(nodes)
    k = rnd.choice([0, 2, 5, 9, 14]); act, fr = nodes[:k], nodes[k:]
    T = rnd.choice([rnd.randrange(1 << 32), rnd.randrange(1 << 16), rnd.randrange(1 << 31)])
    dues = sorted(rnd.randrange(1 << 32) for _ in act)
    ev = {}
    for j, n in enumerate(act):
        e = bytearray(rnd.randrange(256) for _ in range(12))
        e[0:4] = dues[j].to_bytes(4, 'big'); e[4] = rnd.choice([1, 1, 5, 0x22, 0x28, 0x29, 0x1E, 0x20, 0x14, 7, 0x16])
        if e[4] == 1 and mons and rnd.random() < .8: e[0xA:0xC] = rnd.choice(mons)[0].to_bytes(2, 'big')
        e[9] = act[j + 1] if j + 1 < k else 0x96; ev[n] = e
    for j, n in enumerate(fr[:-1]): ev.setdefault(n, bytearray(12))[9] = fr[j + 1]   # the free nodes' links (encoded as the order list `evfree`)
    if fr: ev.setdefault(fr[-1], bytearray(12))[9] = 0x96
    # the object free list: free_n unused ids (all of them when free_n is None)
    rest = ids[:] if free_n is None else ids[:free_n]
    rnd.shuffle(rest)
    return dict(T=T, last=last, cells=cells, objs=objs, acts=actrec, ev=ev, act=act, evfree=fr, h1=act[0] if act else 0x96, h0=fr[0] if fr else 0x96, free=rest)

def receiving():
    """the state an image is loaded into: no chains, a few stale cells / records / action records, an event queue, every other id on the free list in random order"""
    w = world(None)
    stale = rnd.sample(range(1, 700), 6)
    w['objs'] = {i: bytearray(rnd.randrange(256) for _ in range(20)) for i in stale}
    w['acts'] = {i: bytearray(rnd.randrange(256) for _ in range(8)) for i in rnd.sample(range(256), 6)}
    w['cells'] = {rnd.randrange(4096): rnd.randrange(1 << 32) & 0xFFFFF000 for _ in range(rnd.choice([0, 2, 5]))}
    w['free'] = [i for i in range(1, 700) if i not in stale]; rnd.shuffle(w['free'])
    w['last'] = rnd.randrange(256)
    return w

def region(w):
    """the poked region A4+LO..A4+HI as bytes (zero outside what the world names; grid default 0x0FF00000)"""
    b = bytearray(HI - LO)
    def put(o, bs): b[o - LO:o - LO + len(bs)] = bs
    for i in range(4096): put(-0x37CA + 4 * i, w['cells'].get(i, 0x0FF00000).to_bytes(4, 'big'))
    for i, r in w['objs'].items(): put(-0x6E7A + 20 * i, r)
    fl = w['free']
    put(-0x6E68, (fl[0] if fl else 0).to_bytes(2, 'big'))
    for a_, b_ in zip(fl, fl[1:] + [0]): put(-0x6E7A + 20 * a_ + 0x12, b_.to_bytes(2, 'big'))
    for i, r in w['acts'].items(): put(0x836 + 8 * i, r)
    for i, r in w['ev'].items(): put(0x1036 + 12 * i, r)
    put(0x173E, bytes([w['h0'], w['h1']])); put(0x1750, w['T'].to_bytes(4, 'big'))
    return bytes(b)

def common(w, m, offs):
    return ['l %d %d' % (A4 + 0x1E58, DOS), 'H 0x1FBF8 %d' % BUF, 'K 0x6', 'K 0x46', 'K 0x55E', 'K 0x5EA', 'K 0x1E4',
            'X %d %s' % (A4 + LO, region(w).hex()), 'b %d %d' % (A4 + 0x1F12, w['last']), 'w %d %d' % (A4 + 0x1E5C, m)] + ['l %d %d' % (A4 + 0x1EDE + 4 * i, o) for i, o in enumerate(offs)]

def offsets(): o = sorted(rnd.sample(range(1, 200000), 12)); return [0] + o

def enc(w):
    return dict(T=w['T'], last=w['last'], cells=sorted([i, v] for i, v in w['cells'].items()), objs={str(i): r.hex() for i, r in sorted(w['objs'].items())},
                acts={str(i): r.hex() for i, r in sorted(w['acts'].items())}, ev={str(i): w['ev'][i].hex() for i in w['act']}, evfree=w['evfree'], free=w['free'])

vec = {'note': "Generated by tools/blackcrypt/rules_oracle/make_vectors_mapstore.py from the game's own code (synthetic maps: no text, no art, no map data); see docs/blackcrypt/amiga/game-rules.md 23",
       'dos': {k: (DOS + v) for k, v in LVO.items()}}
# ---- pack: flag 0 and 1
cases, lines = [], []
for n in range(N):
    w = world(rnd.choice([0, 5, 40, None])); flag = n % 2; m = rnd.randrange(1, 14); offs = offsets()
    est = 5 + 2 * 64 + 4 * 4096 + 20 * 2 * len(w['objs']) + 8 * len(w['acts']) * 2 + 4 * 64 + 2 + 12 * 150 + 64
    cases.append(dict(world=enc(w), flag=flag, map=m, offs=offs))
    lines.append(' '.join(['S 000000000000'] + common(w, m, offs) + ['H %s 1' % H(LVO['open']), 'H %s 0' % H(LVO['seek']), 'H %s 0' % H(LVO['write']), 'H %s 0' % H(LVO['close']),
                           'M %d %d' % (BUF, est), 'C 0x1900E 1 2 %d' % flag]))
for c, r in zip(cases, run(lines)):
    wr = [e for e in r['log'] if e[0] == int(H(LVO['write']), 16)]
    n_ = wr[0][11] if wr else 0
    c['image'] = r['dump'][:2 * n_]
    c['io'] = [[e[0], e[9] if e[0] != int(H(LVO['write']), 16) else 0, e[10], e[11]] for e in r['log']]
    c['out'] = {str(k): v for k, v in sorted(r['diff'].items())}
vec['pack'] = cases
images = [i for i, c in enumerate(cases) if len(c['image']) > 0]
# ---- unpack: a pack case's image into a different receiving state
cases, lines = [], []
for n in range(N):
    si = rnd.choice(images); src = vec['pack'][si]
    w = receiving()
    saved = src['world']['T']
    w['T'] = rnd.choice([(saved + rnd.randrange(1 << 20)) & 0xFFFFFFFF, saved, (saved + rnd.randrange(1 << 31)) & 0xFFFFFFFF, rnd.randrange(1 << 32)])
    m = rnd.randrange(1, 14); offs = offsets(); d6 = rnd.randrange(1 << 32); nread = rnd.choice([1, 1, 1, 1, 0])
    cases.append(dict(world=enc(w), src=si, map=m, offs=offs, d6=d6, read=nread))
    lines.append(' '.join(['S 000000000000'] + common(w, m, offs) + ['X %d %s' % (BUF, src['image']), 'D 6 %d' % d6,
                           'H %s 1' % H(LVO['open']), 'H %s 0' % H(LVO['seek']), 'H %s %d' % (H(LVO['read']), nread), 'H %s 0' % H(LVO['close']), 'C 0x18852 0']))
for c, r in zip(cases, run(lines)):
    c['io'] = [[e[0], e[9], e[10], e[11]] for e in r['log']]
    c['out'] = {str(k): v for k, v in sorted(r['diff'].items())}
vec['unpack'] = cases
with gzip.open(OUT, 'wt') as f: json.dump(vec, f, separators=(',', ':'))
print('wrote', OUT, {k: len(v) for k, v in vec.items() if isinstance(v, list)})
