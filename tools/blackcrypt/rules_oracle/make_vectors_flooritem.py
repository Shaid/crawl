#!/usr/bin/env python3
"""Generate vectors_flooritem.json.gz: the floor-item drawers and the dark-square view clear, run for real in oracle_spell's `script` mode (game-rules 33).
  corner   the kinds 0-3 handler +0x2A0E(obj, dir, depth, lateral) on random records (items and the two door types it routes elsewhere), the corner drawer +0x21C84
           running for real, the sprite blit +0x24BAE hooked (verbose log: d0 = x, d1 = y, a0 = the 10-byte record); the 48 scatter counters at S_1 +0x21E2C preset at
           random (0..8) and read back.
  alcove   the kinds 8 / 9 handler +0x2806(obj, depth, lateral) on records with one wall bit, the facing A4+0x1744 random, the drawer +0x218FA running for real, the blit
           and the alcove / plaque / switch drawers hooked; A5+0x498 preset and read back.
  enqueue  the corner enqueue +0x2B86(dir, obj, depth, lateral, key) with AddRenderItem +0x27D7A hooked: its d0 (kind), d1 (key), d2 (priority), d3.
  reset    the view list reset +0x24A7C..+0x24AB4 (mid-function run): the 48 counters, A5+0x498 / +0x494 from A5+0x48F / +0x496.
  dark     the drain's tail +0x35AE..+0x35DA (mid-function run) on random party squares (cell bit 29), light counters A4+0x1754: whether the view clear +0x230A0 runs.
  clear    +0x230A0(0) run for real on a custom-chip block in RAM (token Q): the blitter registers of every blit.
No pixels and no S_1 bytes are stored: the trace is calls and numbers (the tables are read from the user's S_1 by the port).
Usage: make_vectors_flooritem.py <s1.bin> <s2.bin> [out]. Deterministic. Evidence: harness."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_flooritem.json.gz')
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A4 = 0xA8BF0 + 0x7FFE
A5 = 0x210000
CUSTOM = 0x3F0000
PLANES = 0x240000
OBJ = lambda i: A4 - 0x6E7A + 20 * i
CELL = lambda x, y: A4 - 0x37CA + y * 256 + x * 4
CNT = BASE + 0x21E2C
REC = BASE + 0x271B6
rnd = random.Random(0x21C84)
SCRATCH = ['l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), hex(CUSTOM), 'l', str(A5 + 0x464), hex(PLANES)]
PLANE_PTRS = sum((['l', hex(PLANES + 4 * p), hex(0x250000 + 0x2000 * p)] for p in range(6)), [])
ITEM_TYPES = [0x01, 0x02, 0x05, 0x0C, 0x0E, 0x13, 0x18, 0x1A, 0x1B, 0x1C, 0x23, 0x2C, 0x30]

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
            ents.append(dict(off=int(f[0], 16), d=[int(f[12]) if len(f) > 12 and f[12] else 0, int(f[9]), int(f[10]), int(f[11])], a0=int(f[13]) if len(f) > 13 and f[13] else 0))
        m = next((p.split()[1] for p in parts if p.strip().startswith('M ')), '')
        q = next((p.split()[2:] for p in parts if p.strip().startswith('Q ')), [])
        res.append((peeks, ents, bytes.fromhex(m), [[int(v, 16) for v in b.split(',')] for b in q]))
    return res

s16 = lambda v: ((v & 0xFFFF) ^ 0x8000) - 0x8000
def blits(ents):
    out = []
    for e in ents:
        if e['off'] != 0x24BAE: out.append([e['off']]); continue
        r = e['a0'] - REC
        out.append([0x24BAE, s16(e['d'][0]), s16(e['d'][1]), r // 10 if r >= 0 and r % 10 == 0 else -1 - r])
    return out

def gfx():
    return rnd.choice([rnd.randrange(236), rnd.randrange(236), rnd.randrange(236), rnd.randrange(0x200)])

# ---- corner: +0x2A0E -> +0x21C84
corner = []
for i in range(600):
    obj = rnd.randrange(1, 400); typ = rnd.choice(ITEM_TYPES + [rnd.randrange(256), 0x22, 0x0F])
    depth = rnd.randrange(4); lat = rnd.choice([-1, 0, 1]); d = rnd.randrange(4); g = gfx()
    rec = bytearray(20); struct.pack_into('>H', rec, 0, g); rec[4] = rnd.randrange(256); rec[5] = typ; rec[2] = rnd.choice([0, 1, rnd.randrange(256)])
    cnt = bytes(rnd.choice([0, 0, 4, rnd.randrange(9)]) for _ in range(48))
    corner.append(dict(gfx=g, type=typ, w2=rec[2], depth=depth, lat=lat, dir=d, cnt=list(cnt),
                       t=['V', 'K', '0x2a0e', 'K', '0x21c84', 'K', '0x2030e'] + SCRATCH + ['X', hex(OBJ(obj)), rec.hex(), 'X', hex(CNT), cnt.hex(),
                          'H', '0x24bae', '0', 'H', '0x25da0', '0', 'H', '0x25f9e', '0', 'H', '0x26100', '0', 'M', hex(CNT), '48',
                          'C', '0x2a0e', '4', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(d), '2', str(obj)]))
for c, (_pk, ents, m, _q) in zip(corner, run([c['t'] for c in corner])):
    c['calls'] = blits(ents); c['after'] = list(m); del c['t']

# ---- alcove: +0x2806 -> +0x218FA
alcove = []
for i in range(400):
    obj = rnd.randrange(1, 400); typ = rnd.choice(ITEM_TYPES + [rnd.randrange(256), 0x16, 0x1D, 0x20, 0x21])
    depth = rnd.randrange(4); lat = rnd.choice([-1, 0, 1]); facing = rnd.randrange(4); g = gfx()
    rec = bytearray(20); struct.pack_into('>H', rec, 0, g); rec[4] = (0x10 << rnd.choice([facing, facing, rnd.randrange(4)])) | rnd.randrange(16); rec[5] = typ; rec[0xB] = rnd.choice([0, 2])
    pre = rnd.choice([0, 0, 8, rnd.randrange(9)])
    alcove.append(dict(gfx=g, type=typ, b4=rec[4], facing=facing, depth=depth, lat=lat, pre=pre,
                       t=['V', 'K', '0x2806', 'K', '0x218fa', 'K', '0x2030e', 'K', '0x1ffe4'] + SCRATCH + ['X', hex(OBJ(obj)), rec.hex(), 'w', str(A4 + 0x1744), str(facing),
                          'w', str(A5 + 0x498), str(pre), 'H', '0x24bae', '0', 'H', '0x24f60', '0', 'H', '0x2509e', '0', 'H', '0x250c0', '0', 'H', '0x2040e', '0',
                          'r16', str(A5 + 0x498), 'C', '0x2806', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]))
for c, (pk, ents, _m, _q) in zip(alcove, run([c['t'] for c in alcove])):
    c['calls'] = blits(ents); c['after'] = pk[0]; del c['t']

# ---- enqueue: +0x2B86
enqueue = []
for i in range(300):
    obj = rnd.randrange(1, 400); depth = rnd.randrange(4); lat = rnd.choice([-1, 0, 1]); d = rnd.randrange(4); facing = rnd.randrange(4); key = rnd.randrange(12)
    enqueue.append(dict(dir=d, facing=facing, depth=depth, lat=lat, key=key,
                        t=['V', 'K', '0x2b86'] + SCRATCH + ['w', str(A4 + 0x1744), str(facing), 'H', '0x27d7a', '0',
                           'C', '0x2b86', '5', '2', str(key), '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj), '2', str(d)]))
for c, (_pk, ents, _m, _q) in zip(enqueue, run([c['t'] for c in enqueue])):
    c['calls'] = [[e['d'][0] & 0xFF, e['d'][1] & 0xFFFF, e['d'][2] & 0xFF, s16(e['d'][3])] for e in ents if e['off'] == 0x27D7A]; del c['t']

# ---- reset: +0x24A7C..+0x24AB4
reset = []
for i in range(24):
    mir = rnd.choice([0, 4, rnd.randrange(256)]); w496 = rnd.randrange(0, 17, 2); cnt = bytes(rnd.randrange(9) for _ in range(48))
    reset.append(dict(mirror=mir, w496=w496,
                      t=SCRATCH + ['A', '5', str(A5), 'X', hex(CNT), cnt.hex(), 'b', str(A5 + 0x48F), str(mir), 'w', str(A5 + 0x496), str(w496), 'w', str(A5 + 0x498), '7',
                                   'w', str(A5 + 0x494), '99', 'M', hex(CNT), '48', 'r16', str(A5 + 0x498), 'r16', str(A5 + 0x494), 'G', '0x24a7c', '0x24ab4']))
for c, (pk, _e, m, _q) in zip(reset, run([c['t'] for c in reset])):
    c['after'] = list(m); c['w498'] = pk[0]; c['w494'] = pk[1]; del c['t']

# ---- dark: the drain's tail +0x35AE..+0x35DA
dark = []
for i in range(200):
    x = rnd.randrange(64); y = rnd.randrange(64); cell = rnd.randrange(1 << 32); cell = cell | (1 << 29) if rnd.random() < 0.5 else cell & ~(1 << 29)
    light = rnd.choice([0, 0, 1, 120, rnd.randrange(65536)])
    dark.append(dict(cell=cell, light=light,
                     t=['w', str(A4 + 0x1742), str(x), 'w', str(A4 + 0x1740), str(y), 'l', str(CELL(x, y)), str(cell - (1 << 32) if cell >= 1 << 31 else cell),
                        'w', str(A4 + 0x1754), str(light), 'H', '0x230a0', '0', 'H', '0x24aba', '0', 'G', '0x35ae', '0x35da']))
for c, (_pk, ents, _m, _q) in zip(dark, run([c['t'] for c in dark])):
    c['calls'] = [[e['off'], e['d'][0] & 0xFF] for e in ents]; del c['t']

# ---- clear: +0x230A0(0), the blitter registers
clear = []
for d0 in (0,):
    t = ['K', '0x230a0', 'K', '0x2030e'] + SCRATCH + PLANE_PTRS + ['Q', hex(CUSTOM), 'D', '0', str(d0), 'C', '0x230a0', '0']
    (_pk, _e, _m, q), = run([t])
    # kept registers: BLTCON0, BLTCON1, BLTAFWM, BLTALWM, BLTDPT (long), BLTSIZE, BLTDMOD
    clear.append(dict(d0=d0, blits=[[r[0], r[1], r[2], r[3], (r[10] << 16) | r[11], r[12], r[19]] for r in q]))

res = dict(planes=[0x250000 + 0x2000 * p for p in range(6)], corner=corner, alcove=alcove, enqueue=enqueue, reset=reset, dark=dark, clear=clear)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, {k: len(v) for k, v in res.items() if isinstance(v, list)})
