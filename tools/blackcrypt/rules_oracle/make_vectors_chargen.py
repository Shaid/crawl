#!/usr/bin/env python3
"""Generate vectors_chargen.json.gz: bcdfp's character creation screen (LAB_0068 + the event loop LAB_0059) run for real in oracle_chargen on the user's bcdfp / bcdfo.
Each case is a random script of the library's events as GetEvent hands them over (code 2 = a left press in region <id>, at a point inside that region's rectangle; code 8 = a
key press with its Amiga raw code; codes 1 / 0x20 / 0x80 = the idle tick and presses the loop ignores) with the qualifier byte (bit 0 / 1 = a shift key down):
portrait picks, character panel clicks (on the stat arrows and elsewhere, the current character and the others), the guild banner (next character), letters, refused raw
codes, space, backspace / Del with and without shift, Return / cursor up / down (character switch), the other keys of the jump table; most end with the enter button
(region 15), some run out (the loop never returned).
The region rectangles, the arrow boxes and the raw-key table are read from the user's bcdfp when the cases are made (they are not stored: an event is its code, region
id or raw key, a point and the qualifier). The trace is the swaps with FNV-1a hashes of the 48,000 bytes shown, the fade / copper effect calls, the GetEvent calls, and
at the return the final hashes and the four templates (name as an FNV-1a hash, the 12 words): no pixels, text or colours of the game are stored.
Usage: make_vectors_chargen.py <bcdfp> <bcdfo> [out] [cases]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 32."""
import gzip, json, random, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
P, O = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_chargen.json.gz')
N = int(sys.argv[4]) if len(sys.argv) > 4 else 240
ORACLE = str(here / 'oracle_chargen')
rnd = random.Random(0xC4A6)

b = open(P, 'rb').read()
assert struct.unpack('>I', b[0:4])[0] == 0x3f3
# hunk 1 (DATA) follows hunk 0: header 5 longs + 3 sizes, then HUNK_CODE <n> <bytes>, its relocs, HUNK_DATA <n> <bytes>
p = 32; assert struct.unpack('>I', b[p:p + 4])[0] == 0x3e9
n0 = struct.unpack('>I', b[p + 4:p + 8])[0] * 4; p += 8 + n0
while struct.unpack('>I', b[p:p + 4])[0] != 0x3ea:
    t = struct.unpack('>I', b[p:p + 4])[0]; p += 4
    if t == 0x3ec:
        while True:
            c = struct.unpack('>I', b[p:p + 4])[0]; p += 4
            if not c: break
            p += 4 + 4 * c
data = b[p + 8:p + 8 + struct.unpack('>I', b[p + 4:p + 8])[0] * 4]
W = lambda o: struct.unpack('>H', data[o:o + 2])[0]
# A4 = data + 0x7FFE: the region list A4-32766 (data +0), the raw-key table A4-32556 (+0xD2), the arrow boxes A4-32480 (+0x11E)
regions = []
o = 0
while True:
    x, y, w, h, idm = W(o), W(o + 2), W(o + 4), W(o + 6), W(o + 8)
    regions.append((x, y, w, h, idm >> 8, idm & 0xff))
    nxt = struct.unpack('>I', data[o + 10:o + 14])[0]
    if not nxt: break
    o = nxt
assert len(regions) == 15 and [r[4] for r in regions] == list(range(1, 16)), regions
keys = [W(0xD2 + 2 * i) for i in range(26)]
arrows = [(W(0x11E + 4 * i), W(0x120 + 4 * i)) for i in range(10)]
reg = {r[4]: r for r in regions}

def hit(x, y):
    for r in regions:
        if r[5] & 0x20 and r[0] <= x <= r[0] + r[2] - 1 and r[1] <= y < r[1] + r[3]: return r[4]
    return None
def press_in(rid):
    x0, y0, w, h = reg[rid][:4]
    for _ in range(50):
        x, y = x0 + rnd.randrange(w), y0 + rnd.randrange(h)
        if hit(x, y) == rid: return (2, rid, x, y, 0)
    raise RuntimeError(rid)
def arrow_press(panel):
    ax, ay = rnd.choice(arrows); x0, y0 = reg[10 + panel][:2]
    x, y = x0 + ax + rnd.randrange(-1, 15), y0 + ay + rnd.randrange(-1, 11)
    rid = hit(x, y)
    return (2, rid, x, y, 0) if rid is not None else (0x20, 0xFFFF, x, y, 0)
OTHER_RAW = [c for c in range(0x40) if c not in keys]

def event():
    k = rnd.random()
    if k < 0.12: return press_in(rnd.randrange(1, 10))
    if k < 0.40: return arrow_press(rnd.randrange(4))
    if k < 0.46: return press_in(rnd.randrange(10, 14))
    if k < 0.50: return press_in(14)
    if k < 0.70: return (8, rnd.choice(keys), 0, 0, 0)
    if k < 0.74: return (8, rnd.choice(OTHER_RAW), 0, 0, 0)
    if k < 0.79: return (8, 0x40, 0, 0, 0)
    if k < 0.86: return (8, rnd.choice([0x41, 0x46]), 0, 0, rnd.choice([0, 0, 0, 1, 2, 3, 4]))
    if k < 0.92: return (8, rnd.choice([0x44, 0x4C, 0x4D]), 0, 0, 0)
    if k < 0.96: return (8, rnd.choice([0x42, 0x43, 0x45, 0x47, 0x48, 0x49, 0x4A, 0x4B, 0x4E, 0x4F, 0x50, 0x5F]), 0, 0, 0)
    x, y = rnd.randrange(320), rnd.randrange(200)
    return rnd.choice([(1, 0, 0, 0, 0), (0x20, 0xFFFF, x, y, 0), (0x80, 0xFFFF, x, y, 0)])

def grind():
    # one panel's stat arrows pressed many times: to 20, to the empty pool, back to the minimum
    panel = rnd.randrange(4); x0, y0 = reg[10 + panel][:2]; ev = []
    for _ in range(rnd.randrange(20, 60)):
        k = rnd.randrange(5); box = 2 * k + (1 if rnd.random() < 0.75 else 0)
        ax, ay = arrows[box]; x, y = x0 + ax + rnd.randrange(14), y0 + ay + rnd.randrange(10)
        ev.append((2, hit(x, y), x, y, 0))
    return ev
cases = []
for i in range(N):
    n = rnd.choice([0, 1, 3, 8, 15, 25, 40, 60])
    ev = [event() for _ in range(n)] if i % 6 != 5 else grind() + [event() for _ in range(rnd.randrange(8))]
    if i < 4: ev = [ev_ for ev_ in ev if ev_[0] != 2 or ev_[1] != 15]   # a few that type a long name and never return
    if i < 4: ev += [(8, rnd.choice(keys), 0, 0, 0) for _ in range(16)]
    elif rnd.random() < 0.9: ev.append(press_in(15))
    cases.append(ev)
inp = ''.join(' '.join(f'{c}:{d}:{x}:{y}:{q}' for c, d, x, y, q in ev) + '\n' for ev in cases)
r = subprocess.run([ORACLE, P, O], input=inp.encode(), capture_output=True, check=True)
outs = r.stdout.decode().splitlines()
assert len(outs) == len(cases)
vec = [{'events': ev, 'out': o} for ev, o in zip(cases, outs)]
with gzip.open(OUT, 'wt') as f: json.dump({'oracle': 'oracle_chargen', 'cases': vec}, f, separators=(',', ':'))
print(OUT, len(vec), 'cases', sum(o.endswith('E') or ' E ' in o for o in outs), 'run out')
