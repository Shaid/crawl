#!/usr/bin/env python3
"""Generate vectors_monsterfx.json.gz: the monster effects left open by game-rules 34, run for real in oracle_spell's `script` mode (game-rules 35).
  shrink    DISMISS's shrinking draw +0x227DA(gfx, depth, corner, facing) and everything it calls run for real (+0x2201C / +0x22042 / +0x2204E the descriptor and its
            position, +0x22A76 / +0x2293C the row record and the row table, the save +0x26482, the restore +0x26538, the row blitter +0x22AE4, the swap +0x203A0 with its
            waits for the vertical blank patched to NOP, as the wipe's harness does, the wait for A5+0x514 at +0x228A4 patched to NOP, the copy +0x249DA / +0x2494A) on a
            synthetic level table poked at S_1 +0x2223A (two family gfx words, 42 random descriptors of heights 16..140, random registration); the wipe +0x237E0 (the gfx 0xB9
            fallback) hooked with its d0. The custom chips are a block in RAM (token Q): every blit's registers. Out: a hash of the used registers of every blit (FNV-1a 32,
            the port computes the same), the blit and swap counts, the first row blit's registers, the screen state after; with token Y the 68000 clock stamp of each 0x9F0
            group's first blit and the call's total (`cyc`, game-rules 36.3: the CPU side of the timing model).
  boss      the kind-13 handler +0x25B0 on Estoroth (gfx 0x80C5) with the stage A4+0x1A1E and the effect frame A4+0x1A20 varied: the fill +0x214B4 / +0x2139E real (token Q),
            PlayEffect +0x2558C hooked (d0 = effect, d1 = group), the sprite blits +0x24BF8 / +0x24C6E hooked.
  roar      event 5 +0xB486 on Estoroth's step 0 (the step the port left open): the positional helper +0x2FE real on random cells / party squares / facings, the rest state
            A4+0x1746 varied, the monster sound request +0x26E44 and the event push +0x5EA / the redraw test +0x8388 hooked.
  tick      the tick +0x8B2 run for real with the stage A4+0x1A1E and A4+0x1A20 varied: A4+0x1A20 and the redraw flag A4+0x1748 after.
  vm        the behaviour VM +0xAAFC run for real from its op 0x0A (TELEPORT) or op 0x09 (the step beside the party) cells of scripts 2 / 3 / 5, on a synthetic map: the
            unlink +0xFE, the link +0x74, the redraw test +0x8388, the lookup +0x27D28, the step +0x2B4, the tick-end flush +0x82A real; the redraw +0x2D46, the wipe +0x237E0,
            the event push +0x5EA and the scan +0x8D7E hooked (its count A4+0x1E8E and list A4+0x1E8A preset, as the harnessed scan would leave them, rules-move.ts `adjacent`).
  stage     the VM entry +0xAAFC on Estoroth (gfx 0x80C5) and other gfx with the stage A4+0x1A1E varied (0..6, 0x8000, 0xFFFF): the stage after (game-rules 36.1).
No pixels of the game and no S_1 bytes are stored: synthetic tables, numbers and hashes only. Usage: make_vectors_monsterfx.py <s1.bin> <s2.bin> [out]. Deterministic. Evidence: harness."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_monsterfx.json.gz')
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A4 = 0xA8BF0 + 0x7FFE
A5 = 0x210000
CUSTOM = 0x3F0000
PIX = 0x300000
OBJ = lambda i: A4 - 0x6E7A + 20 * i
CELL = lambda x, y: A4 - 0x37CA + (y << 8) + (x << 2)
CH = lambda k: A4 + 0x1758 + 0xA8 * k
LEVEL = BASE + 0x2223A
DESC = BASE + 0x22244
rnd = random.Random(0x227DA)
s16 = lambda v: ((v & 0xFFFF) ^ 0x8000) - 0x8000


def fnv(vals):
    h = 0x811C9DC5
    for v in vals:
        v &= 0xFFFFFFFF
        for k in range(4):
            h ^= (v >> (8 * k)) & 0xFF
            h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def used(con0):
    """the registers a blit uses (rules-wipe.ts usedRegs): indices into the 14-register blit"""
    a, b, c, d = con0 & 0x800, con0 & 0x400, con0 & 0x200, con0 & 0x100
    return [0, 1, 2, 3, 8] + ([4, 9] if c else []) + ([5, 10] if b else []) + ([6, 11] if a else [13]) + ([7, 12] if d else [])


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
                             a0=int(f[13]) if len(f) > 13 and f[13] else 0))
        m = next((p.split()[1] for p in parts if p.strip().startswith('M ')), '')
        q = next((p.split()[2:] for p in parts if p.strip().startswith('Q ')), [])
        y = next(([int(v) for v in p.split()[2:]] for p in parts if p.strip().startswith('Y ')), [])
        blits = []
        for b in q:
            r = [int(v, 16) for v in b.split(',')]
            blits.append([r[0], r[1], r[2], r[3], (r[4] << 16) | r[5], (r[6] << 16) | r[7], (r[8] << 16) | r[9], (r[10] << 16) | r[11], r[12], r[16], r[17], r[18], r[19], r[26], r[25]])   # + BLTBDAT
        res.append((peeks, ents, bytes.fromhex(m), blits, y))
    return res


def level(hmin=16, hmax=140):
    """a synthetic level table (bytes, ids): every descriptor's slot is A5+0x38"""
    ids = rnd.sample([0xB2, 0xB3, 0xB4, 0xB7, 0xB8, 0xC5, 0xB1, 0xBB], 2)
    b = bytearray(struct.pack('>IHHH', rnd.randrange(1 << 20), ids[0], ids[1], 0))
    for i in range(42):
        w = rnd.choice([16, 32, 48, 64, 96]); h = rnd.randrange(hmin, hmax + 1)
        b += struct.pack('>HIIIHHhhHHH', 0x38, rnd.randrange(0, 60000, 2), (w // 8) * h, 0, (h << 6) | (w // 16 + 1), 40 - w // 8 - 2,
                         rnd.randrange(-20, 200), rnd.randrange(-20, 140), rnd.choice([0x0100, 0x0500, 0x0101, 0x0501]), w, h)
    b += b''.join(struct.pack('>h', rnd.randrange(-40, 120)) for _ in range(36 + 72))
    assert len(b) == 0x57A
    return bytes(b), ids


def screen():
    """random plane tables / buffer state as the wipe's harness sets them"""
    b46c = rnd.randrange(2)
    p7c = [rnd.randrange(0x40000, 0x1F0000, 2) for _ in range(6)]
    p94 = [rnd.randrange(0x40000, 0x1F0000, 2) for _ in range(6)]
    buf = rnd.randrange(0x280000, 0x2E0000, 2)
    o4b4 = rnd.randrange(0, 0x400, 2) if rnd.random() < 0.3 else 0
    o4b8 = rnd.randrange(0x100, 0x2000, 2) if rnd.random() < 0.2 else 0
    cur, oth = (A5 + 0x7C, A5 + 0x94) if b46c else (A5 + 0x94, A5 + 0x7C)
    t = ['l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), hex(CUSTOM), 'l', str(A5 + 0x38), hex(PIX)]
    t += sum((['l', str(A5 + 0x7C + 4 * p), hex(p7c[p]), 'l', str(A5 + 0x94 + 4 * p), hex(p94[p])] for p in range(6)), [])
    t += ['l', str(A5 + 0x464), hex(cur), 'l', str(A5 + 0x468), hex(oth), 'b', str(A5 + 0x46C), str(b46c), 'l', str(A5 + 0xAC), hex(buf),
          'l', str(A5 + 0x4B4), hex(o4b4), 'l', str(A5 + 0x4B8), hex(o4b8), 'Q', hex(CUSTOM)]
    return dict(b46c=b46c, p7c=p7c, p94=p94, buf=buf, o4b4=o4b4, o4b8=o4b8), t


AFTER = ['r32', str(A5 + 0x464), 'r32', str(A5 + 0x468), 'r8', str(A5 + 0x46C), 'r8', str(A5 + 0x46D), 'M', str(A5 + 0x46E), '24']
def after(pk, m):
    return dict(p464=pk[0] & 0xFFFFFFFF, p468=pk[1] & 0xFFFFFFFF, b46c=pk[2], b46d=pk[3], shown=[int.from_bytes(m[4 * p:4 * p + 4], 'big') for p in range(6)])


def digest(blits):
    vals = []
    for b in blits:
        vals += [b[i] for i in used(b[0])]
    return fnv(vals)


# ---- shrink: +0x227DA
SHRINK_K = ['V', 'Y', 'K', '0x227da', 'K', '0x2030e', 'K', '0x2201c', 'K', '0x22042', 'K', '0x2204e', 'K', '0x22a76', 'K', '0x2293c', 'K', '0x22ae4', 'K', '0x26482', 'K', '0x26538',
            'K', '0x203a0', 'K', '0x249da', 'K', '0x2494a', 'w', str(BASE + 0x203DC), '0x4e71', 'w', str(BASE + 0x203F6), '0x4e71', 'w', str(BASE + 0x228A4), '0x4e71',
            'H', '0x237e0', '0']
shrink = []
LEVELS = [level() for _ in range(8)]
for i in range(48):
    li = rnd.randrange(len(LEVELS)); lv, ids = LEVELS[li]
    gfx = 0x8000 | rnd.choice([ids[0], ids[1], ids[0], ids[1], rnd.randrange(0xA0, 0xD0), 0xB9 if i % 12 == 5 else ids[0]])
    depth = 0 if i % 16 == 7 else rnd.choice([1, 1, 1, 2, 3])
    corner = rnd.choice([4, 4, 4, 0, 1, 2, 3]); facing = rnd.choice([2, 2, 2, 0, 1, 3]); d0 = rnd.randrange(1 << 16)
    sc, st = screen()
    t = SHRINK_K + st + ['X', hex(LEVEL), lv.hex(), 'D', '0', str(d0)] + AFTER + ['C', '0x227da', '4', '2', str(facing), '2', str(corner), '2', str(depth), '2', str(gfx)]
    shrink.append(dict(level=li, gfx=gfx, depth=depth, corner=corner, facing=facing, d0=d0, screen=sc, t=t))
for c, (pk, ents, m, blits, y) in zip(shrink, run([c['t'] for c in shrink])):
    del c['t']
    c['wipe'] = [e['d'][0] for e in ents if e['off'] == 0x237E0]
    c['blits'] = len(blits); c['hash'] = digest(blits)
    rows = [b for b in blits if (b[0] & 0x0FFF) == 0x0FCA]
    c['rows'] = len(rows); c['first'] = rows[0] if rows else None
    c['after'] = after(pk, m)
    assert len(blits) < 40000
    # the 68000 clocks (token Y, musashi, no wait states / DMA): the stamp at the first blit of each 0x9F0 group of six (the save, each step's restore, the last restore,
    # the copy) and the call's total; the timing model (rules-monsterfx.ts shrinkTiming) checks its CPU term against these
    g = [i for i, b in enumerate(blits) if (b[0] & 0xFFFF) == 0x9F0]
    assert len(g) % 6 == 0
    c['cyc'] = [y[1 + i] for i in g[0::6]] + [y[0]] if blits else []


# ---- boss: +0x25B0 on Estoroth, the fill +0x214B4 / +0x2139E real
KS = ['K', '0x25b0', 'K', '0x220f0', 'K', '0x221c0', 'K', '0x22b8a', 'K', '0x2030e', 'K', '0x214b4', 'K', '0x2139e']
HOOKS = ['H', '0x24bf8', '0', 'H', '0x24c6e', '0', 'H', '0x22c78', '0', 'H', '0x2558c', '0']
boss = []
for i in range(40):
    li = rnd.randrange(len(LEVELS)); lv, ids = LEVELS[li]
    stage = rnd.choice([4, 4, 4, 3, 5, 0]); depth = rnd.choice([1, 1, 1, 2]); lat = rnd.choice([0, 0, 0, -1, 1]); w1a20 = rnd.randrange(8)
    b0a = rnd.choice([0, 0, 1, 2]); b0b = rnd.choice([4, 4, 0, 1, 2, 3]); b0c = rnd.randrange(4); facing = rnd.randrange(4)
    sc, st = screen()
    prim = bytearray(20); struct.pack_into('>H', prim, 0, 0x80C5); struct.pack_into('>h', prim, 8, 300); struct.pack_into('>H', prim, 0x10, 400)
    sec = bytearray(20); sec[0xA] = b0a; sec[0xB] = b0b; sec[0xC] = b0c
    t = ['V'] + KS + HOOKS + st + ['X', hex(LEVEL), lv.hex(), 'X', hex(OBJ(7)), prim.hex(), 'X', hex(OBJ(400)), sec.hex(),
         'w', str(A4 + 0x1744), str(facing), 'w', str(A4 + 0x1A1E), str(stage), 'w', str(A4 + 0x1A20), str(w1a20), 'w', str(A5 + 0x494), '0',
         'C', '0x25b0', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', '7']
    boss.append(dict(level=li, stage=stage, depth=depth, lat=lat, w1a20=w1a20, b0a=b0a, b0b=b0b, b0c=b0c, facing=facing, screen=sc, t=t))
for c, (pk, ents, m, blits, _) in zip(boss, run([c['t'] for c in boss])):
    del c['t']
    c['calls'] = [[e['off'], e['d'][0] & 0xFFFF, e['d'][1] & 0xFFFF] if e['off'] == 0x2558C else [e['off'], (e['a0'] - DESC) // 28 if e['a0'] >= DESC else -1] for e in ents]
    c['blits'] = [[b[i] if i in used(b[0]) else -1 for i in range(14)] + [b[14]] for b in blits]

# ---- roar: event 5 on Estoroth, step 0, the positional helper real
roar = []
for i in range(120):
    px, py = rnd.randrange(2, 60), rnd.randrange(2, 60); x = (px + rnd.randrange(-4, 5)) & 63; y = (py + rnd.randrange(-4, 5)) & 63
    if i % 10 == 0: x, y = px, py
    facing = rnd.randrange(4); rest = rnd.choice([0, 0, 1, 2]); b0a = rnd.choice([1, 1, 2, 0]); step = rnd.choice([0, 0, 0, 1])
    area = rnd.randrange(16); area2 = area if rnd.random() < 0.85 else rnd.randrange(16)
    obj = rnd.randrange(1, 300); S = rnd.randrange(301, 600)
    prim = bytearray(20); struct.pack_into('>H', prim, 0, 0x80C5); struct.pack_into('>H', prim, 0x10, S)
    sec = bytearray(20); sec[0xA] = b0a
    t = ['V', 'K', '0xb486', 'K', '0x2fe', 'X', hex(OBJ(obj)), prim.hex(), 'X', hex(OBJ(S)), sec.hex(), 'l', str(A4 + 0x1750), '1000',
         'w', str(A4 + 0x1742), str(px), 'w', str(A4 + 0x1740), str(py), 'w', str(A4 + 0x1744), str(facing), 'w', str(A4 + 0x1746), str(rest),
         'l', str(CELL(px, py)), str(area << 16), 'l', str(CELL(x, y)), str(area2 << 16) if (x, y) != (px, py) else str(area << 16),
         'H', '0x5ea', '0', 'H', '0x8388', '0', 'H', '0x26e44', '0', 'r8', str(OBJ(S) + 0xA),
         'C', '0xb486', '4', '1', str(step), '2', str(y), '2', str(x), '2', str(obj)]
    roar.append(dict(px=px, py=py, x=x, y=y, facing=facing, rest=rest, b0a=b0a, step=step, area=area, area2=area2 if (x, y) != (px, py) else area, t=t))
for c, (pk, ents, m, blits, _) in zip(roar, run([c['t'] for c in roar])):
    del c['t']
    c['after'] = pk[0]; c['calls'] = [[e['off']] + (e['w'][:3] if e['off'] == 0x26E44 else []) for e in ents]

# ---- tick: +0x8B2 with the stage and A4+0x1A20
tick = []
for i in range(60):
    stage = rnd.choice([4, 4, 0, 1, 2, 3, 5]); f = rnd.randrange(8); t0 = rnd.randrange(1, 5000); rest = rnd.choice([0, 0, 1])
    t = ['w', str(A4 + 0x174E), '1', 'l', str(A4 + 0x1750), str(t0), 'b', str(A4 + 0x173F), str(0x96), 'w', str(A4 + 0x1A1E), str(stage), 'w', str(A4 + 0x1A20), str(f),
         'w', str(A4 + 0x1746), str(rest), 'r16', str(A4 + 0x1A20), 'r8', str(A4 + 0x1748), 'C', '0x8b2', '0']
    tick.append(dict(stage=stage, f=f, t0=t0, rest=rest, t=t))
for c, (pk, ents, m, blits, _) in zip(tick, run([c['t'] for c in tick])):
    del c['t']; c['after'] = pk

# ---- vm: +0xAAFC from op 0x0A / op 0x09
s2 = pathlib.Path(S2).read_bytes()
FIX = sum((['l', str(0xA8BF0 + 0x114A + 4 * k), str(int.from_bytes(s2[0x114A + 4 * k:0x114E + 4 * k], 'big') + 0x80)] for k in range(12)), [])
VMK = ['V', 'K', '0x82a', 'K', '0xfe', 'K', '0x74', 'K', '0x8388', 'K', '0x27d28', 'K', '0x2b4',
       # the lookup's two long immediates sit 0x80 below this harness's A4 in the decompressed image (make_vectors_spells9.py): patched to the real bases
       'l', str(BASE + 0x27D2E), str(A4 - 0x37CA), 'l', str(BASE + 0x27D34), str(A4 - 0x6E7A),
       'H', '0x2d46', '0', 'H', '0x237e0', '0', 'H', '0x5ea', '0', 'H', '0x8d7e', '0', 'H', '0xa664', '0', 'H', '0x9d28', '0', 'H', '0x940c', '0', 'H', '0x9626', '0']
STARTS = {2: [1], 3: [1, 11], 5: [7, 18, 21, 38]}
vm = []
for i in range(300):
    typ = rnd.choice([2, 3, 3, 5, 5, 5]); pc = rnd.choice(STARTS[typ])
    px, py = rnd.randrange(4, 60), rnd.randrange(4, 60); facing = rnd.randrange(4)
    near = rnd.random() < 0.6
    x, y = ((px + rnd.randrange(-3, 4)) & 63, (py + rnd.randrange(-3, 4)) & 63) if near else (rnd.randrange(64), rnd.randrange(64))
    if (x, y) == (px, py): x = (x + 1) & 63
    teleport = (typ == 3 and pc == 11) or (typ == 5 and pc == 21)
    tx, ty = (60, 7) if typ == 3 else (38, 18)
    if teleport and rnd.random() < 0.5: px, py = (tx + rnd.randrange(-3, 4)) & 63, (ty + rnd.randrange(-3, 4)) & 63
    P, S = 7, 400
    gfx = rnd.choice([0x80B2, 0x80B4, 0x80BB, 0x80C1])
    lst = sorted(rnd.sample(range(4), rnd.randrange(0, 5))) if not teleport else []
    prim = bytearray(20); struct.pack_into('>HBBBBBB', prim, 0, gfx, 0, rnd.randrange(256), rnd.randrange(256), rnd.randrange(1, 40), 0, rnd.randrange(256))
    struct.pack_into('>h', prim, 8, rnd.randrange(1, 200)); struct.pack_into('>H', prim, 0xE, typ); struct.pack_into('>H', prim, 0x10, S)
    pre = rnd.random() < 0.3
    if pre: struct.pack_into('>H', prim, 0x12, 9)   # the chain behind the monster
    sec = bytearray(20); struct.pack_into('>H', sec, 4, pc); struct.pack_into('>h', sec, 8, 250)
    sec[0xB] = rnd.choice([4, 4, 0, 1, 2, 3]); sec[0xC] = rnd.randrange(4); sec[0xD] = rnd.randrange(4); sec[0xE] = rnd.randrange(30)
    for k in range(5): sec[0xF + k] = rnd.randrange(3)
    first = rnd.random() < 0.3   # another object ahead of the monster on its square
    door = rnd.random() < 0.4; dstate = rnd.choice([0, 0, 1])
    f1748 = 1 if rnd.random() < 0.15 else 0
    seed = bytes(rnd.randrange(256) for _ in range(6)).hex()
    t = VMK + FIX + ['S', seed, 'X', hex(OBJ(P)), prim.hex(), 'X', hex(OBJ(S)), sec.hex(),
         'w', str(A4 + 0x1742), str(px), 'w', str(A4 + 0x1740), str(py), 'w', str(A4 + 0x1744), str(facing), 'l', str(A4 + 0x1750), '500', 'b', str(A4 + 0x1748), str(f1748),
         'b', str(A4 + 0x1E8E), str(len(lst))] + sum((['b', str(A4 + 0x1E8A + k), str(d)] for k, d in enumerate(lst)), [])
    t += ['X', hex(OBJ(11)), bytes(20).hex()] if first else []
    cells = {}
    cells[(x, y)] = 11 if first else P
    if first: t += ['w', str(OBJ(11) + 0x12), str(P), 'b', str(OBJ(11) + 5), '3']
    if pre: t += ['X', hex(OBJ(9)), bytes(20).hex(), 'b', str(OBJ(9) + 5), '4']
    # a door on the target square (op 0x0A) or on one of the neighbours of the party (op 9)
    dsq = (tx, ty) if teleport else None
    if not teleport and lst:
        dd = rnd.choice(lst); dsq = [(px, py + 1), (px + 1, py), (px, py - 1), (px - 1, py)][dd]; dsq = (dsq[0] & 63, dsq[1] & 63)
    if door and dsq and dsq != (x, y):
        t += ['X', hex(OBJ(13)), bytes(20).hex(), 'b', str(OBJ(13) + 5), '17', 'w', str(OBJ(13) + 0xE), str(dstate)]; cells[dsq] = 13
    cellv = [[cx, cy, rnd.choice([0, 0x00F00000, 0x40000]) + id0] for (cx, cy), id0 in cells.items()]
    for cx, cy, v in cellv: t += ['l', str(CELL(cx, cy)), str(v)]
    t += ['C', '0xaafc', '3', '2', str(y), '2', str(x), '2', str(P)]
    vm.append(dict(typ=typ, pc=pc, px=px, py=py, facing=facing, x=x, y=y, gfx=gfx, prim=prim.hex(), sec=sec.hex(), first=first, pre=pre, door=dsq if door and dsq and dsq != (x, y) else None,
                   dstate=dstate, f1748=f1748, list=lst, cells=cellv, seed=seed, t=t))
for c, l in zip(vm, subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(' '.join(c['t']) for c in vm) + '\n', capture_output=True, text=True, check=True).stdout.split('\n')):
    del c['t']
    parts = l.split('|')
    ents = []
    for e in parts[1].split()[1:]:
        f = e.split(',')
        ents.append([int(f[0], 16), int(f[12]) if len(f) > 12 and f[12] else 0] + [int(v) for v in f[1:9]])
    c['calls'] = [[e[0], e[1]] if e[0] == 0x237E0 else [e[0]] + e[2:10] if e[0] == 0x5EA else [e[0]] for e in ents]
    c['diff'] = [[int(k, 16) - 0x8000, int(v, 16)] for k, v in (p.split(':') for p in parts[-1].split() if ':' in p)]
    c['seedAfter'] = parts[2].split()[0]

# ---- stage: +0xAAFC's entry on Estoroth (+0xAB54..+0xAB6A): gfx 0x80C5 with A4+0x1A1E >= 3 (unsigned) -> 2, before the script runs; other gfx as controls. The script cells
# are the vm family's op 0x09 / 0x0A starts with the scan / redraw / wipe hooked as there (nothing in them writes the stage)
stage = []
for i in range(60):
    typ = rnd.choice([2, 3, 5]); pc = rnd.choice(STARTS[typ]); st0 = rnd.choice([0, 1, 2, 3, 3, 4, 4, 4, 5, 6, 0x8000, 0xFFFF])
    gfx = 0x80C5 if i % 4 else rnd.choice([0x80B2, 0x80B3, 0x00C5, 0x80C4, 0x80C6])
    px, py = rnd.randrange(4, 60), rnd.randrange(4, 60); x, y = (px + 2) & 63, py
    prim = bytearray(20); struct.pack_into('>H', prim, 0, gfx); struct.pack_into('>h', prim, 8, 300); struct.pack_into('>H', prim, 0xE, typ); struct.pack_into('>H', prim, 0x10, 400)
    sec = bytearray(20); struct.pack_into('>H', sec, 4, pc); struct.pack_into('>h', sec, 8, 400); sec[0xB] = 4
    seed = bytes(rnd.randrange(256) for _ in range(6)).hex()
    t = VMK + FIX + ['S', seed, 'X', hex(OBJ(7)), prim.hex(), 'X', hex(OBJ(400)), sec.hex(), 'w', str(A4 + 0x1742), str(px), 'w', str(A4 + 0x1740), str(py),
         'l', str(A4 + 0x1750), '500', 'w', str(A4 + 0x1A1E), str(st0), 'b', str(A4 + 0x1E8E), '0', 'l', str(CELL(x, y)), str(7),
         'r16', str(A4 + 0x1A1E), 'C', '0xaafc', '3', '2', str(y), '2', str(x), '2', '7']
    stage.append(dict(gfx=gfx, typ=typ, pc=pc, stage=st0, t=t))
for c, (pk, ents, m, blits, _) in zip(stage, run([c['t'] for c in stage])):
    del c['t']; c['after'] = pk[0]

res = dict(levels=[l.hex() for l, _ in LEVELS], shrink=shrink, boss=boss, roar=roar, tick=tick, vm=vm, stage=stage)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, {k: len(v) for k, v in res.items() if k != 'levels'})
