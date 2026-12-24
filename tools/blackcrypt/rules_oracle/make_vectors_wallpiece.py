#!/usr/bin/env python3
"""Generate vectors_wallpiece.json.gz: the wall switches, fountains and special panels of the view, run for real in oracle_spell's `script` mode (game-rules 37).
  switch   the kinds 8 / 9 handler +0x2806(obj, depth, lateral) on type-0x1D records (one wall bit, random facing, gfx, state word +8, hidden bit), the drawer +0x2040E running
           for real, the descriptor blit +0x24C6E hooked (d0 = x, d1 = y, a0 = the descriptor); the click block A4-0x77A2..-0x779A read back.
  panel    the kinds 4 / 12 handler +0x224C(obj, depth, lateral) on type-0x1F records; +0x25340, +0x253A6 and PlayEffect +0x2558C hooked; the click block and A4+0x1A1C.
Calls and numbers only, no bytes of the game. Usage: make_vectors_wallpiece.py <s1.bin> <s2.bin> [out]. Deterministic. Evidence: harness."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_wallpiece.json.gz')
BASE = 0x80058; A4 = 0xA8BF0 + 0x7FFE; A5 = 0x210000
OBJ = lambda i: A4 - 0x6E7A + 20 * i
rnd = random.Random(0x2040E)
s16 = lambda v: ((v & 0xFFFF) ^ 0x8000) - 0x8000
CLICK = sum((['w', str(A4 - o), '0'] for o in (0x77A2, 0x77A0, 0x779E, 0x779C)), []) + ['b', str(A4 - 0x779A), '0']
READ = sum((['r16', str(A4 - o)] for o in (0x77A2, 0x77A0, 0x779E, 0x779C)), []) + ['r8', str(A4 - 0x779A)]
START = ['V', 'K', '0x2030e', 'l', str(BASE + 0x2099E), str(A5)]

def run(lines):
    out = subprocess.run([str(here / 'oracle_spell'), S1, S2, 'script'], input='\n'.join(' '.join(l) for l in lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        parts = l.split('|'); ents = []
        for e in parts[1].split()[1:]:
            f = e.split(',')
            ents.append((int(f[0], 16), [int(f[12] or 0), int(f[9]), int(f[10]), int(f[11])], int(f[13] or 0)))
        res.append(([int(x) for x in parts[0].split(':')[1].split()], ents))
    return res

switch = []
for i in range(900):
    obj = rnd.randrange(1, 400); g = rnd.choice([0x3D, 0x3E, 0x3F]); facing = rnd.randrange(4); wall = (facing + rnd.choice([0, 0, 0, 1, 2, 3])) & 3
    depth = rnd.choice([0, 0, 1, 1, 2, 3]); lat = rnd.choice([0, 0, -1, 1]); state = rnd.randrange(2); hid = rnd.random() < 0.15; ts = rnd.randrange(3)
    rec = bytearray(20); struct.pack_into('>H', rec, 0, g); rec[4] = (0x10 << wall) | rnd.randrange(16); rec[5] = 0x1D; struct.pack_into('>H', rec, 8, state); rec[0xB] = (2 if hid else 0) | rnd.choice([0, 1, 4])
    switch.append(dict(gfx=g, b4=rec[4], bB=rec[0xB], state=state, facing=facing, depth=depth, lat=lat, ts=ts,
                       t=START + ['K', '0x2806', 'K', '0x1ffe4', 'K', '0x2040e'] + CLICK + ['X', hex(OBJ(obj)), rec.hex(), 'w', str(A4 + 0x1744), str(facing), 'w', str(A5 + 0x51A), str(ts),
                          'H', '0x24c6e', '0'] + READ + ['C', '0x2806', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]))
for c, (pk, ents) in zip(switch, run([c['t'] for c in switch])):
    c['calls'] = [[(a0 - BASE - 0x20D3E) // 28, s16(d[0]), s16(d[1])] for off, d, a0 in ents if off == 0x24C6E]; c['click'] = pk; del c['t']

panel = []
for i in range(400):
    obj = rnd.randrange(1, 400); depth = rnd.choice([1, 1, 1, 0, 2, 3]); lat = rnd.choice([0, 0, 0, -1, 1])
    w2 = rnd.randrange(10); b7 = rnd.choice([0, 1, 255, rnd.randrange(256)]); wE = rnd.choice([0, 0, rnd.randrange(1, 12)]); w10 = rnd.randrange(4)
    rec = bytearray(20); rec[1] = 0x46 if wE else 0x45; struct.pack_into('>H', rec, 2, w2); rec[5] = 0x1F; rec[7] = b7; struct.pack_into('>H', rec, 0xE, wE); struct.pack_into('>H', rec, 0x10, w10)
    panel.append(dict(w2=w2, b7=b7, wE=wE, w10=w10, depth=depth, lat=lat, obj=obj,
                      t=START + ['K', '0x224c'] + CLICK + ['w', str(A4 + 0x1A1C), '0', 'X', hex(OBJ(obj)), rec.hex(), 'H', '0x25340', '0', 'H', '0x253a6', '0', 'H', '0x2558c', '0']
                        + READ + ['r16', str(A4 + 0x1A1C), 'C', '0x224c', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]))
for c, (pk, ents) in zip(panel, run([c['t'] for c in panel])):
    n = {0x25340: 1, 0x253A6: 1, 0x2558C: 4}
    c['calls'] = [[off] + [s16(v) for v in d[:n[off]]] for off, d, _a in ents if off in n]; c['click'] = pk[:5]; c['w1a1c'] = pk[5]; del c['t']

with gzip.open(OUT, 'wt') as f: json.dump(dict(switch=switch, panel=panel), f, separators=(',', ':'))
print(OUT, len(switch), len(panel), sum(1 for c in switch if c['calls']), sum(1 for c in panel if c['calls']))
