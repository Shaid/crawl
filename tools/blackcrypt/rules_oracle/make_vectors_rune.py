#!/usr/bin/env python3
"""Generate vectors_rune.json.gz: the glyph's busy word and rune, run for real in oracle_spell's `script` mode (verbose hook log `V`).
  drawer  the structure drawer +0x224C(obj, depth, lateral) on a type-0x10 record (word +0xA, word +0xC, kind word +0x10, byte +7 random; depth 0..3, lateral -1..1),
          A4+0x1A1A preset to a sentinel: the word after the call and the calls it makes (PlayEffect +0x2558C with d0 / d1, the +0xC = 2 drawer +0x21504), both hooked.
  group   PlayEffect +0x2558C(effect, group) run for real on the user's BCSPEED.EFF bank (bcdfa container entry 6, poked into memory; the effect table +0x2598A
          relocated onto it as InitBcspeedTables +0x25536 does) with the sprite blit +0x25B06 hooked: every blit's x, y, GFK record and frame, in order.
No pixels and no bank bytes are stored: the trace is calls and numbers.
Usage: make_vectors_rune.py <s1.bin> <s2.bin> <bcdfa> [out]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 27."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2, BCDFA = sys.argv[1], sys.argv[2], sys.argv[3]
OUT = sys.argv[4] if len(sys.argv) > 4 else str(here / 'vectors_rune.json.gz')
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A4 = 0xA8BF0 + 0x7FFE
A5 = 0x210000
OBJ = lambda i: A4 - 0x6E7A + 20 * i
rnd = random.Random(0x6A17)
SCRATCH = ['l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), '0x3F0000', 'l', str(A5 + 0x464), '0x240000']
s1 = open(S1, 'rb').read()
EFF_OFF, EFF_LEN, BANK = 0x15F8D, 20195, 0x300000
eff = open(BCDFA, 'rb').read()[EFF_OFF:EFF_OFF + EFF_LEN]
TABLE = 0x2598A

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
            ents.append(dict(off=int(f[0], 16), d=[int(f[12]), int(f[9]), int(f[10]), int(f[11])]))
        res.append((peeks, ents))
    return res

# ---- drawer
drawer = []
for i in range(400):
    obj = rnd.randrange(1, 400)
    c = rnd.choice([0, 1, 2, 3, 3, 3, 4, rnd.randrange(65536)])
    a = rnd.choice([0, 0, 0, rnd.randrange(65536)])
    kind = rnd.choice([1, 2, 3, 4, rnd.randrange(65536)]); b7 = rnd.choice([0, 0, rnd.randrange(256)])
    depth = rnd.choice([1, 1, rnd.randrange(4)]); lat = rnd.choice([0, 0, -1, 1])
    if i % 50 == 0: depth, lat = 1, 0
    rec = bytearray(20); rec[5] = 0x10; rec[7] = b7
    struct.pack_into('>H', rec, 0xA, a); struct.pack_into('>H', rec, 0xC, c); struct.pack_into('>H', rec, 0x10, kind)
    drawer.append(dict(obj=obj, a=a, c=c, kind=kind, b7=b7, depth=depth, lat=lat,
                       t=['V'] + SCRATCH + ['X', hex(OBJ(obj)), rec.hex(), 'w', hex(A4 + 0x1A1A), '0xBEEF', 'H', '0x2558c', '0', 'H', '0x21504', '0',
                          'r16', hex(A4 + 0x1A1A), 'C', '0x224c', '3', '2', str(lat & 0xFFFF), '2', str(depth), '2', str(obj)]))
for c, (pk, ents) in zip(drawer, run([c['t'] for c in drawer])):
    c['busy'] = pk[0]; c['calls'] = [[e['off'], e['d'][0] & 0xFFFF, e['d'][1] & 0xFFFF] for e in ents]; del c['t']

# ---- group
reloc = []
for k in range(95):
    rel = struct.unpack('>I', s1[TABLE + 4 * k:TABLE + 4 * k + 4])[0]
    reloc += ['l', hex(BASE + TABLE + 4 * k), hex(BANK + rel)]
group = []
for eff_i in range(1, 5):
    for g in range(0, 6):
        group.append(dict(effect=eff_i, group=g))
for _ in range(30):
    group.append(dict(effect=rnd.randrange(95), group=rnd.choice([0, 0, 1, rnd.randrange(8)])))
lines = [['V', 'K', '0x2558c', 'K', '0x2030e'] + SCRATCH + ['X', hex(BANK), eff.hex()] + reloc + ['H', '0x25b06', '0', 'D', '0', str(c['effect']), 'D', '1', str(c['group']), 'D', '2', '0', 'D', '3', '0', 'C', '0x2558c', '0'] for c in group]
for c, (_pk, ents) in zip(group, run(lines)):
    c['blits'] = [[e['d'][0] & 0xFF, e['d'][1] & 0xFF, e['d'][2] & 0xFF, e['d'][3] & 0xFF] for e in ents if e['off'] == 0x25B06]

res = dict(drawer=drawer, group=group)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, {k: len(v) for k, v in res.items()})
