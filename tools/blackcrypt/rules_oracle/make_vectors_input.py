#!/usr/bin/env python3
"""Generate vectors_input.json.gz: the input dispatcher `+0xD6D8` (and the handlers it descends into) run for real in
musashi (oracle_input), every call to another routine logged and skipped. Deterministic.
Usage: make_vectors_input.py <s1.bin> <s2.bin> [out] [n]. Evidence: harness. See game-rules.md section 17."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
s1, s2 = sys.argv[1], sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_input.json.gz')
N = int(sys.argv[4]) if len(sys.argv) > 4 else 2400
rnd = random.Random(0xB1AC17)
KEYPTR = 0x2F0000
DEFAULT_KEYS = [0x4D, 0x4C, 0x4F, 0x4E, 0x46, 0x5F]   # the shipped configuration.dat bytes 0..5 (BACKWARDS FORWARD LEFT RIGHT TURN-L TURN-R)

def mkstate():
    s = {}
    s['mode'] = rnd.choice([1, 1, 1, 1, 1, 1, 2, 2, 3, 3, 4, 10, 0, 5])
    s['held'] = rnd.choice([0, 0, 0, 3])
    s['opt'] = rnd.choice([0, 0, 1])
    s['modal'] = rnd.choice([0, 0, 0, 0, 0, 1, 2, 3])
    s['hp'] = [rnd.choice([0, 0, 40, 77]) for _ in range(4)]
    if rnd.random() < 0.6: s['hp'] = [rnd.choice([30, 40, 77]) for _ in range(4)]
    order = [0, 1, 2, 3]
    if rnd.random() < 0.5: rnd.shuffle(order)
    s['order'] = order
    s['cur'] = rnd.randrange(4); s['sel'] = rnd.choice([0, 0, 1, 2, 3])
    s['cursor'] = rnd.choice([0, 0, 5]); s['ready'] = rnd.choice([0, 1, 1]); s['busy'] = rnd.choice([0, 0, 0, 1])
    s['prev'] = rnd.choice([1, 2, 3]); s['active'] = rnd.randrange(4); s['a1e2a'] = rnd.choice([0, 3])
    keys = list(DEFAULT_KEYS)
    if rnd.random() < 0.3: keys = [rnd.choice([0x4C, 0x4D, 0x4E, 0x4F, 0x46, 0x5F, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25]) for _ in range(6)]
    s['keys'] = keys
    s['pos'] = [0, 1, 2, 3] if rnd.random() < 0.5 else rnd.sample(range(4), 4)
    s['head'] = rnd.randrange(10); s['tail'] = s['head'] if rnd.random() < 0.5 else rnd.randrange(10)
    s['ring'] = [rnd.choice(keys + [0x45, 0x50]) for _ in range(10)]
    s['ringArg'] = [rnd.choice([0, 1]) for _ in range(10)]
    s['poll'] = rnd.choice([0, 0, 0, 1])
    s['x'] = rnd.randrange(0, 320); s['y'] = rnd.randrange(0, 200)
    return s

def mkevents(s):
    r = rnd.random(); evs = []
    if s['held'] and rnd.random() < 0.5:
        return [[rnd.choice([2, 4]), rnd.choice([8, 9, 0x5a, 0x5b, 8, 9, 0x5b, 1, 5, 0x50, 0x64]), rnd.randrange(320), rnd.randrange(200)]]
    def one():
        k = rnd.random()
        if k < 0.50:
            code = rnd.choice([2, 2, 4])
            if rnd.random() < 0.8:
                # a hit on a real region id (the standard lists + viewport hotspots)
                ids = [1,2,3,4,5,6,8,9,10,11,12,13,14,15,16,17,18,20,21,30,31,40,41,50,51,60,61,62,63,65,66,67,68,71,72,73,75,76,77,78,80,81,82,83,84,90,91,100,101,102,103,104,105,106,107,108,109,110,111,0,65535]
                i = rnd.choice(ids)
            else: i = rnd.randrange(0, 0x78)
            return [code, i, rnd.randrange(0, 320), rnd.randrange(0, 200)]
        if k < 0.60: return [0x80, 0, rnd.randrange(320), rnd.randrange(200)]
        if k < 0.80:
            key = rnd.choice(s['keys'] + [0x45, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x59, 0x46, rnd.randrange(0x7f)])
            return [8, key, 0, 0]
        if k < 0.86: return [0x800, rnd.choice([1, 1, 2, 3, 5]), 0, 0]
        if k < 0.90: return [0x400, 0, 0, 0]
        if k < 0.93: return [1, 0, 0, 0]
        return [rnd.choice([0x20, 0x40, 0x100, 0x10, 0x200, 0x1000]), rnd.randrange(0x70), 0, 0]
    n = 1 if r < 0.8 else rnd.choice([2, 3])
    return [one() for _ in range(n)]

def script(s, evs):
    t = ['a2 0x174a %d' % s['mode'], 'a2 0x1756 %d' % s['held'], 'a2 0x1e72 %d' % s['opt'], 'a1 0x1a26 %d' % s['modal'],
         'a2 0x1a16 %d' % s['cur'], 'a2 0x1a14 %d' % s['sel'], 'a2 0x1a22 %d' % s['cursor'], 'a2 0x1a18 %d' % s['ready'],
         'a2 0x1a1a %d' % s['busy'], 'a2 0x1eba %d' % s['prev'], 'a2 0x1a24 %d' % s['active'], 'a2 0x19f8 %d' % s['pos'][0], 'a2 0x19fa %d' % s['pos'][1], 'a2 0x19fc %d' % s['pos'][2], 'a2 0x19fe %d' % s['pos'][3], 'a2 0x1e2a %d' % s['a1e2a'],
         'a4 0x1e6c %d' % KEYPTR, 'a2 0x1e80 %d' % s['head'], 'a2 0x1e82 %d' % s['tail']]
    for i in range(4):
        t.append('a2 %#x %d' % (0x1e74 + 2 * i, s['order'][i])); t.append('a2 %#x %d' % (0x1758 + 0xA8 * i + 0x4e, s['hp'][i]))
    for i in range(6): t.append('m1 %#x %d' % (KEYPTR + 0x58 + i, s['keys'][i]))
    for i in range(10): t.append('a1 %#x %d' % (0x1ebc + i, s['ring'][i])); t.append('a2 %#x %d' % (0x1ec6 + 2 * i, s['ringArg'][i]))
    t.append('R 0x1f472 %d' % s['poll'])
    for e in evs: t.append('E %d %d %d %d' % tuple(e))
    return ' '.join(t)

cases = []; lines = []
for _ in range(N):
    s = mkstate(); evs = mkevents(s)
    cases.append(dict(s=s, ev=evs)); lines.append(script(s, evs))
res = subprocess.run([str(here / 'oracle_input'), s1, s2], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout.splitlines()
assert len(res) == N, (len(res), N)
KEEP_W = {0x1e80, 0x1e82, 0x1a16, 0x1a24, 0x1e72, 0x1a14, 0x1eb4, 0x1e88}
for c, line in zip(cases, res):
    p = line.split('|')
    leaves = []
    for tok in p[1].split():
        off, rest = tok.split(':'); a, regs = rest.split('/')
        w = [int(x) for x in a.split(',')]; d = [int(x) for x in regs.split(',')]
        leaves.append([int(off, 16)] + w + d)
    wr = {}
    for tok in p[4].split():
        a, v = tok.split(':'); wr[int(a)] = int(v)
    c['out'] = dict(leaves=leaves, exit=int(p[2].strip(), 16), writes={str(k): v for k, v in sorted(wr.items()) if k >= 0x1e80 - 0 and k < 0x1ee0 or 0x1a10 <= k < 0x1a30 or 0x1e70 <= k < 0x1e74 or 0x1e88 <= k < 0x1e8a})
vec = dict(note='Generated by make_vectors_input.py from the game\'s own code (oracle_input, musashi); leaves = [S_1 offset, w0..w3 (first four stack words), d0, d1 (low words)]', cases=cases)
gzip.open(out, 'wt', compresslevel=9).write(json.dumps(vec, separators=(',', ':')))
print('wrote', len(cases), pathlib.Path(out).stat().st_size)
