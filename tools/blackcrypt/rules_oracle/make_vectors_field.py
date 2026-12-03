#!/usr/bin/env python3
"""Generate vectors_field.json.gz: the magic field / teleporter drawer, run for real in oracle_spell's `script` mode (game-rules 29).
  drawer  +0x21504(depth, lateral) (the magic field, type 0x10 word +0xC = 2) and +0x214F4 (the same with A5+0x4E0 = 1: the teleporter, type 0x12 word +0x10 = 1) for
          depth 0..3 and lateral -1..1, the piece blitter +0x21236 hooked (its d0..d3 logged), A5+0x4DF / +0x4E0 preset to sentinels and read back.
  route   the structure drawer +0x224C(obj, depth, lateral) on random type-0x10 / type-0x12 records with both drawers and the stairs drawer +0x251FE hooked: which one runs.
  piece   +0x21236(x, y, height, colour) run for real with A6 at a custom-chip block in RAM (oracle token Q): the blitter registers at every BLTSIZE write.
No pixels and no S_1 bytes are stored: the trace is calls and register numbers (the piece table and the colours are read from the user's S_1 by the port).
Usage: make_vectors_field.py <s1.bin> <s2.bin> [out]. Deterministic. Evidence: harness."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_field.json.gz')
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A4 = 0xA8BF0 + 0x7FFE
A5 = 0x210000
CUSTOM = 0x3F0000
PLANES = 0x240000
OBJ = lambda i: A4 - 0x6E7A + 20 * i
rnd = random.Random(0x21504)
SCRATCH = ['l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), hex(CUSTOM), 'l', str(A5 + 0x464), hex(PLANES)]
PLANE_PTRS = sum((['l', hex(PLANES + 4 * p), hex(0x250000 + 0x2000 * p)] for p in range(6)), [])

def run(lines):
    out = subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(' '.join(l) for l in lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        parts = l.split('|')
        peeks = [int(x) for x in parts[0].split(':')[1].split()]
        ents = []
        for e in parts[1].split()[1:]:
            f = e.split(',')
            ents.append(dict(off=int(f[0], 16), d=[int(f[12]) if len(f) > 12 else 0, int(f[9]), int(f[10]), int(f[11])]))
        q = next((p.split()[2:] for p in parts if p.strip().startswith('Q ')), [])
        res.append((peeks, ents, [[int(v, 16) for v in b.split(',')] for b in q]))
    return res

# ---- drawer: every (entry, depth, lateral) twice, with two sentinel pairs
drawer = []
for entry in (0x21504, 0x214F4):
    for depth in range(4):
        for lat in (-1, 0, 1):
            for s4df, s4e0 in ((0x77, 0x55), (0, 1)):
                drawer.append(dict(entry=entry, depth=depth, lat=lat, pre=[s4df, s4e0],
                                   t=['V', 'K', hex(entry), 'K', '0x2030e'] + SCRATCH + ['b', str(A5 + 0x4DF), str(s4df), 'b', str(A5 + 0x4E0), str(s4e0), 'H', '0x21236', '0',
                                      'D', '0', str(depth), 'D', '1', str(lat & 0xFFFF), 'r8', str(A5 + 0x4DF), 'r8', str(A5 + 0x4E0), 'C', hex(entry), '0']))
for c, (pk, ents, _q) in zip(drawer, run([c['t'] for c in drawer])):
    c['after'] = pk; c['calls'] = [[e['d'][0] & 0xFFFF, e['d'][1] & 0xFFFF, e['d'][2] & 0xFFFF, e['d'][3] & 0xFFFF] for e in ents if e['off'] == 0x21236]; del c['t']

# ---- route: the structure drawer on type 0x10 / 0x12 records
route = []
for i in range(240):
    obj = rnd.randrange(1, 400); typ = rnd.choice([0x10, 0x12, 0x12])
    c = rnd.choice([1, 2, 2, 3, rnd.randrange(65536)]); w10 = rnd.choice([1, 1, 2, 3, 4, rnd.randrange(65536)]); a = rnd.choice([0, 0, rnd.randrange(65536)])
    depth = rnd.randrange(4); lat = rnd.choice([-1, 0, 1])
    rec = bytearray(20); rec[5] = typ; rec[7] = rnd.choice([0, rnd.randrange(256)])
    struct.pack_into('>H', rec, 0xA, a); struct.pack_into('>H', rec, 0xC, c); struct.pack_into('>H', rec, 0x10, w10)
    route.append(dict(type=typ, c=c, w10=w10, a=a, depth=depth, lat=lat,
                      t=SCRATCH + ['X', hex(OBJ(obj)), rec.hex(), 'H', '0x21504', '0', 'H', '0x214f4', '0', 'H', '0x251fe', '0', 'H', '0x2558c', '0',
                                   'C', '0x224c', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]))
for c, (_pk, ents, _q) in zip(route, run([c['t'] for c in route])):
    c['calls'] = [e['off'] for e in ents]; del c['t']

# ---- piece: the blitter registers of +0x21236
piece = []
for i in range(300):
    x = rnd.choice([rnd.randrange(0, 208), 16 * rnd.randrange(14), rnd.randrange(0, 320)]); y = rnd.randrange(0, 190)
    h = rnd.choice([100, 66, 48, rnd.randrange(2, 120)]); col = rnd.choice([19, 51, rnd.randrange(64)])
    piece.append(dict(x=x, y=y, h=h, colour=col,
                      t=['K', '0x21236', 'l', str(A5 + 0x464), hex(PLANES)] + PLANE_PTRS + ['A', '5', str(A5), 'A', '6', hex(CUSTOM), 'Q', hex(CUSTOM),
                                                                                         'D', '0', str(x), 'D', '1', str(y), 'D', '2', str(h), 'D', '3', str(col), 'C', '0x21236', '0']))
# kept registers: BLTCON0, BLTCON1, BLTAFWM, BLTALWM, BLTDPT (long), BLTSIZE, BLTCMOD, BLTDMOD, BLTBDAT, BLTADAT
KEEP = lambda r: [r[0], r[1], r[2], r[3], (r[10] << 16) | r[11], r[12], r[16], r[19], r[25], r[26]]
for c, (_pk, _e, q) in zip(piece, run([c['t'] for c in piece])):
    c['blits'] = [KEEP(r) for r in q]; del c['t']

res = dict(planes=[0x250000 + 0x2000 * p for p in range(6)], drawer=drawer, route=route, piece=piece)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, {k: len(v) for k, v in res.items() if isinstance(v, list)})
