#!/usr/bin/env python3
"""Generate vectors_monsterview.json.gz: monsters in the 3D view, run for real in oracle_spell's `script` mode (game-rules 34).
  dispatch  the kind-13 handler +0x25B0(obj, depth, lateral) with the drawers +0x220F0 / +0x221C0 / +0x22B8A running for real on a synthetic level table poked at
            S_1 +0x2223A (two family gfx words, 42 random descriptors, random attack positions and registration); the blits +0x24BF8 / +0x24C6E, the wall dispatch
            +0x22C78 and the boss's +0x214B4 / +0x2558C hooked (verbose log: d0 = x, d1 = y, a0 = the descriptor). Varied: the gfx (the two family words, others, 0xB9,
            0x80B1, 0x80C5), hp, the second record's bytes +0x0A / +0x0B / +0x0C, depth, lateral, facing, A5+0x494, the boss stage, the active character's class / item.
            Out: the calls, S.b0A and A5+0x494 after.
  stone     +0x22B8A run for real on a small synthetic descriptor with random pixels (mirror flag random), the mirror +0x24B7C and the remap +0x27F5E real: the
            buffer A5+0xAC + 0x2710 after (synthetic bytes only).
  enqueue   +0x2C16(obj, depth, lateral, key) with AddRenderItem +0x27D7A hooked: kind, key, priority, depth.
  event5    +0xB486(obj, x, y, step) (event 5): S.b0A after and the scheduled event; the redraw test +0x8388 and the boss roll hooked.
No pixels of the game and no S_1 bytes are stored: synthetic tables and numbers only (the port reads the S_1 tables from the user's image).
Usage: make_vectors_monsterview.py <s1.bin> <s2.bin> [out]. Deterministic. Evidence: harness."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_monsterview.json.gz')
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A4 = 0xA8BF0 + 0x7FFE
A5 = 0x210000
CUSTOM = 0x3F0000
PIX = 0x300000
BUF = 0x320000
OBJ = lambda i: A4 - 0x6E7A + 20 * i
CH = lambda k: A4 + 0x1758 + 0xA8 * k
LEVEL = BASE + 0x2223A
DESC = BASE + 0x22244
rnd = random.Random(0x25B0)
SCRATCH = ['l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), hex(CUSTOM), 'l', str(A5 + 0x38), hex(PIX), 'l', str(A5 + 0xAC), hex(BUF)]
KS = ['K', '0x25b0', 'K', '0x220f0', 'K', '0x221c0', 'K', '0x22b8a', 'K', '0x2030e', 'K', '0x24b7c', 'K', '0x27f5e']
HOOKS = ['H', '0x24bf8', '0', 'H', '0x24c6e', '0', 'H', '0x22c78', '0', 'H', '0x214b4', '0', 'H', '0x2558c', '0']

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
            ents.append(dict(off=int(f[0], 16), w=[int(v) for v in f[1:9]], d=[int(f[12]) if len(f) > 12 and f[12] else 0, int(f[9]), int(f[10]), int(f[11])],
                             a0=int(f[13]) if len(f) > 13 and f[13] else 0, aw=[int(v) for v in f[16:21]] if len(f) > 20 else []))
        m = next((p.split()[1] for p in parts if p.strip().startswith('M ')), '')
        res.append((peeks, ents, bytes.fromhex(m)))
    return res

s16 = lambda v: ((v & 0xFFFF) ^ 0x8000) - 0x8000

def level():
    """a synthetic level table: (bytes, ids)"""
    ids = rnd.sample([0xB2, 0xB3, 0xB4, 0xB7, 0xB8, 0xC5, 0xB1, 0xBB], 2)
    b = bytearray(struct.pack('>IHHH', rnd.randrange(1 << 20), ids[0], ids[1], 0))
    for i in range(42):
        w = rnd.choice([16, 32, 48, 64, 96]); h = rnd.randrange(1, 130)
        b += struct.pack('>HIIIHHhhHHH', 0x38, rnd.randrange(0, 60000, 2), (w // 8) * h, 0, (h << 6) | (w // 16 + 1), 40 - w // 8 - 2,
                         rnd.randrange(-20, 200), rnd.randrange(-20, 140), rnd.choice([0x0100, 0x0500, 0x0101, 0x0501]), w, h)
    b += b''.join(struct.pack('>h', rnd.randrange(-40, 240)) for _ in range(36 + 72))
    assert len(b) == 0x57A
    return bytes(b), ids

def call_of(e):
    if e['off'] in (0x24BF8, 0x24C6E):
        r = e['a0'] - DESC
        return [e['off'], s16(e['d'][0]), s16(e['d'][1]), r // 28 if r >= 0 and r % 28 == 0 else -1 - r] + (e['aw'][:3] if e['off'] == 0x24C6E else [])
    if e['off'] == 0x22C78: return [e['off'], s16(e['d'][0]), s16(e['d'][1])]
    return [e['off']]

# ---- dispatch: +0x25B0
dispatch = []
LEVELS = [level() for _ in range(16)]
for i in range(800):
    li = rnd.randrange(len(LEVELS)); lv, ids = LEVELS[li]
    obj = rnd.randrange(1, 300); S = rnd.randrange(301, 600)
    gfx = 0x8000 | rnd.choice([ids[0], ids[1], ids[0], ids[1], rnd.randrange(0xA0, 0xD0), 0xB9, 0xB1, 0xC5])
    hp = rnd.choice([10, 50, 1, 0, -3, rnd.randrange(-100, 300)])
    b0a = rnd.choice([0, 0, 1, 2, rnd.randrange(256)]); b0b = rnd.choice([0, 1, 2, 3, 4, 4, rnd.randrange(256)]); b0c = rnd.choice([0, 1, 2, 3, rnd.randrange(256)])
    depth = rnd.choice([0, 1, 1, 1, 2, 3]); lat = rnd.choice([-1, 0, 0, 1]); facing = rnd.randrange(4); w494 = rnd.randrange(0, 17, 2)
    stage = rnd.choice([0, 4, 4, 2]); act = rnd.randrange(4); cls = rnd.choice([0, 1, 2, 3]); item = rnd.randrange(600, 700); igfx = rnd.choice([0xC0, 0x40, 0xC1])
    prim = bytearray(20); struct.pack_into('>HhH', prim, 0, gfx, 0, 0); struct.pack_into('>h', prim, 8, hp); struct.pack_into('>H', prim, 0x10, S)
    sec = bytearray(20); sec[0xA] = b0a; sec[0xB] = b0b; sec[0xC] = b0c
    t = ['V'] + KS + HOOKS + SCRATCH + ['X', hex(LEVEL), lv.hex(), 'X', hex(OBJ(obj)), prim.hex(), 'X', hex(OBJ(S)), sec.hex(),
         'w', str(A4 + 0x1744), str(facing), 'w', str(A5 + 0x494), str(w494), 'w', str(A4 + 0x1A1E), str(stage), 'w', str(A4 + 0x1A20), '7', 'w', str(A4 + 0x1A24), str(act),
         'w', str(CH(act)), str(cls), 'w', str(CH(act) + 0x36), str(item), 'w', str(OBJ(item)), str(igfx),
         'r8', str(OBJ(S) + 0xA), 'r16', str(A5 + 0x494), 'C', '0x25b0', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]
    dispatch.append(dict(level=li, gfx=gfx, hp=hp, b0a=b0a, b0b=b0b, b0c=b0c, depth=depth, lat=lat, facing=facing, w494=w494, stage=stage, cls=cls, igfx=igfx, t=t))
for c, (pk, ents, _m) in zip(dispatch, run([c['t'] for c in dispatch])):
    c['calls'] = [call_of(e) for e in ents]; c['after'] = pk; del c['t']

# ---- stone: +0x22B8A with pixels, the mirror and the remap real
stone = []
for i in range(60):
    lv, ids = bytearray(level()[0]), None
    w = rnd.choice([16, 32, 48]); h = rnd.randrange(1, 9); bpp = (w // 8) * h; mirror = rnd.random() < 0.5
    depth = rnd.choice([1, 2, 3]); lat = rnd.choice([-1, 0, 1]); facing = rnd.randrange(4); corner = 4
    idx = 2 * 12 + (depth - 1) * 4 + facing   # family 2: gfx 0x80F0 matches neither word
    struct.pack_into('>HIIIHHhhHHH', lv, 10 + 28 * idx, 0x38, 0x100, bpp, 0, (h << 6) | (w // 16 + 1), 0, 0, 0, 0x0500 if mirror else 0x0100, w, h)
    px = bytes(rnd.randrange(256) for _ in range(7 * bpp + w // 8))
    prim = bytearray(20); struct.pack_into('>H', prim, 0, 0x80F0); struct.pack_into('>h', prim, 8, 0); struct.pack_into('>H', prim, 0x10, 400)
    sec = bytearray(20); sec[0xB] = corner; sec[0xC] = facing
    t = ['V'] + KS + HOOKS + SCRATCH + ['X', hex(LEVEL), bytes(lv).hex(), 'X', hex(OBJ(5)), prim.hex(), 'X', hex(OBJ(400)), sec.hex(), 'X', hex(PIX + 0x100), px.hex(),
         'w', str(A4 + 0x1744), '0', 'M', hex(BUF + 0x2710), str(7 * bpp + w // 8), 'C', '0x25b0', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', '5']
    stone.append(dict(level=bytes(lv).hex(), w=w, h=h, mirror=mirror, depth=depth, lat=lat, facing=facing, px=px.hex(), t=t))
for c, (_pk, ents, m) in zip(stone, run([c['t'] for c in stone])):
    c['calls'] = [call_of(e) for e in ents]; c['out'] = m.hex(); del c['t']

# ---- enqueue: +0x2C16
enqueue = []
for i in range(200):
    obj = rnd.randrange(1, 300); S = rnd.randrange(301, 600); b0b = rnd.choice([0, 1, 2, 3, 4, rnd.randrange(256)]); facing = rnd.randrange(4)
    depth = rnd.randrange(4); lat = rnd.choice([-1, 0, 1]); key = rnd.randrange(12)
    prim = bytearray(20); struct.pack_into('>H', prim, 0, 0x80B2); struct.pack_into('>H', prim, 0x10, S)
    sec = bytearray(20); sec[0xB] = b0b
    t = ['V', 'K', '0x2c16'] + SCRATCH + ['X', hex(OBJ(obj)), prim.hex(), 'X', hex(OBJ(S)), sec.hex(), 'w', str(A4 + 0x1744), str(facing), 'H', '0x27d7a', '0',
         'C', '0x2c16', '4', '2', str(key), '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]
    enqueue.append(dict(b0b=b0b, facing=facing, depth=depth, lat=lat, key=key, t=t))
for c, (_pk, ents, _m) in zip(enqueue, run([c['t'] for c in enqueue])):
    c['calls'] = [[e['d'][0] & 0xFF, e['d'][1] & 0xFFFF, e['d'][2] & 0xFF, s16(e['d'][3])] for e in ents if e['off'] == 0x27D7A]; del c['t']

# ---- event5: +0xB486
event5 = []
for i in range(200):
    obj = rnd.randrange(1, 300); S = rnd.randrange(301, 600); gfx = rnd.choice([0x80B3, 0x80B3, 0x80C5, 0x80C5, 0x80B2, rnd.randrange(0x8000, 0x8100)])
    b0a = rnd.choice([0, 1, 1, 2, rnd.randrange(256)]); step = rnd.choice([0, 1, 2, rnd.randrange(256)]); x = rnd.randrange(64); y = rnd.randrange(64)
    prim = bytearray(20); struct.pack_into('>H', prim, 0, gfx); struct.pack_into('>H', prim, 0x10, S)
    sec = bytearray(20); sec[0xA] = b0a
    t = ['V', 'K', '0xb486'] + SCRATCH + ['X', hex(OBJ(obj)), prim.hex(), 'X', hex(OBJ(S)), sec.hex(), 'l', str(A4 + 0x1750), '1000', 'w', str(A4 + 0x1746), '2',
         'H', '0x5ea', '0', 'H', '0x8388', '0', 'H', '0x2fe', '0', 'H', '0x26e44', '0', 'r8', str(OBJ(S) + 0xA),
         'C', '0xb486', '4', '1', str(step), '2', str(y), '2', str(x), '2', str(obj)]
    event5.append(dict(gfx=gfx, b0a=b0a, step=step, x=x, y=y, obj=obj, t=t))
for c, (pk, ents, _m) in zip(event5, run([c['t'] for c in event5])):
    c['after'] = pk[0]; c['calls'] = [[e['off']] + (e['w'][:8] if e['off'] in (0x5EA, 0x8388) else []) for e in ents]; del c['t']

res = dict(levels=[l.hex() for l, _ in LEVELS], dispatch=dispatch, stone=stone, enqueue=enqueue, event5=event5)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, {k: len(v) for k, v in res.items() if k != 'levels'})
