#!/usr/bin/env python3
"""Generate vectors_plate.json.gz: the typed-answer plate +0x15F4C (hotspot 0x6F, object type 0x21) run whole in oracle_spell's `script` mode with a scripted event queue (token E).
Real: the structure lookup +0x27D28, rand16 +0x268CC, strlen / strcat / strcmp, the raw-key table. Hooked and logged: the text popup +0x15C36, the box fills +0x214B4 and line text +0x20110,
the tick +0x8B2, the key ring +0xD9E0, TriggerActionsAt +0xCF34, the message +0x1F3A8, sfx +0x4AE, the effect +0x255DA, the party damage loop +0x4600.
The questions' numbers, the answers and the typed lines are MADE UP: both answer tables and the text table are overwritten with synthetic entries in every case, and there is no retail mode.
Usage: make_vectors_plate.py <s1.bin> <s2.bin> [out] [n]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 38."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_plate.json.gz')
N = int(sys.argv[4]) if len(sys.argv) > 4 else 360
A4 = 0xA8BF0 + 0x7FFE
rnd = random.Random(0x15F4C)
OB = lambda i: -0x6E7A + 20 * i
CELL = lambda x, y: -0x37CA + (y << 8) + (x << 2)
ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 '
ROWS = {0x01: '1234567890', 0x10: 'QWERTYUIOP', 0x20: 'ASDFGHJKL', 0x31: 'ZXCVBNM', 0x40: ' '}
RAW = {c: r + i for r, s in ROWS.items() for i, c in enumerate(s)}
BS, CR, ESC = 0x41, 0x44, 0x45
HOOKS = [0x15C36, 0x214B4, 0x20110, 0x203A0, 0x24A1A, 0x8B2, 0x1FF9C, 0x23736, 0xFDD8, 0x2376C, 0xCF34, 0x1F3A8, 0x82A, 0x4AE, 0x255DA, 0x4600, 0xD9E0, 0x1FD06]
LOGGED = {0x15C36: 4, 0x214B4: 5, 0x20110: 0, 0x8B2: 0, 0xCF34: 3, 0x1F3A8: 0, 0x4AE: 4, 0x255DA: 1, 0x4600: 3, 0xD9E0: 0}
BOXY = 60       # what the hooked popup returns: the box's row
PTRS = 'l %d %d l %d %d' % (0x80058 + 0x27D2E, A4 - 0x37CA, 0x80058 + 0x27D34, A4 - 0x6E7A)   # the lookup's two table pointers (relocated by the loader)
word = lambda: ''.join(rnd.choice(ABC) for _ in range(rnd.randrange(1, 13)))

def case(n):
    px, py = rnd.randrange(4, 30), rnd.randrange(4, 30)
    manual = rnd.random() < 0.45; kind = rnd.randrange(1, 22); q = 0x2E if manual else rnd.randrange(1, 0x2D)
    solved = rnd.random() < 0.05; wrong = rnd.choice([0, 0, 1, 2, 7])
    held = rnd.choice([0, 0, 0, 5]); pokes = [['w', 0x1742, px], ['w', 0x1740, py], ['w', 0x1756, held], ['w', 0x174A, 1], ['b', 0x1E9E, 0], ['b', 0x1A26, 0], ['w', 0x1E60, 0]]
    words = [[word() for _ in range(21)] for _ in range(2)]
    if rnd.random() < 0.5: words[1] = [''] * 21
    strs = []; base = 0x7000
    for t, tab in enumerate((-0x7932, -0x78DE)):
        for i, w in enumerate(words[t]):
            o = base + 16 * (21 * t + i); pokes.append(['l', tab + 4 * i, A4 + o]); strs.append([o, w])
    for t in (range(0x31, 0x42) if manual else [q - 1]): pokes += [['w', -0x7B90 + 6 * t, 1 + t % 5], ['l', -0x7B90 + 6 * t + 2, 0x80058 + 0x1A000 + 16 * t]]
    chain = [2, 1] if rnd.random() < 0.4 else [1]        # a floor item before the plate sometimes
    for i in (1, 2): pokes += [['w', OB(i) + 2 * k, 0] for k in range(10)]
    pokes += [['w', OB(1), 0x1F], ['w', OB(1) + 2, wrong], ['b', OB(1) + 5, 0x21], ['b', OB(1) + 7, 0 if solved else kind], ['w', OB(1) + 0xE, q], ['w', OB(1) + 0x12, 0], ['b', OB(2) + 5, 0x15], ['w', OB(2) + 0x12, 1]]
    gone = rnd.random() < 0.04
    pokes.append(['l', CELL(px, py), 0 if gone else chain[0]])
    sd = ''.join('%02x' % rnd.randrange(256) for _ in range(6))
    return dict(pokes=pokes, words=words, strs=strs, manual=manual, kind=kind, seed=sd, held=held)

def keys(c, answer):
    """a player's events: made-up typing around `answer`, ticks and clicks, and an ending that always comes"""
    ev = []
    def noise():
        while rnd.random() < 0.2: ev.append(rnd.choice([[1, 0], [0x800, 1], [0x800, 2], [8, 0x50], [8, 0x4C], [8, 0x3A], [8, 0x29], [4, 0]]))
    if rnd.random() < 0.15: ev.append([8, BS])
    if rnd.random() < 0.15: ev.append([8, CR])
    for ch in answer:
        noise()
        if rnd.random() < 0.08: ev += [[8, RAW[rnd.choice(ABC)]], [8, BS]]
        ev.append([8, RAW[ch]])
    if rnd.random() < 0.15: ev.append(rnd.choice([[2, 0], [0x20, 0], [0x80, 0], [8, ESC]]))
    if rnd.random() < 0.08: ev.append([0x10001, 0])
    noise(); ev += [[8, CR], [8, RAW['X']], [8, CR], [0x10001, 0]]
    return ev

def run(lines):
    out = subprocess.run([str(here / 'oracle_spell'), S1, S2, 'script'], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        a, b, c, d = l[len('script :'):].split('|'); cs = c.split()
        log = [[int(v, 16) if i == 0 else int(v) for i, v in enumerate(e.split(','))] for e in b.split()[1:]]
        diff = {}
        for t in d.split():
            k, v = t.split(':'); diff[int(k, 16) - 0x8000] = int(v, 16)
        res.append(dict(log=log, seed=cs[0], diff=diff))
    return res

def line(c, ev):
    s = ['S', c['seed'], 'K 0x15F4C K 0x27D28 K 0x27D6C', PTRS] + ['H 0x%X %d' % (h, BOXY if h == 0x15C36 else 0) for h in HOOKS] + ['%s %d %d' % (k, A4 + o, v) for k, o, v in c['pokes']]
    s += ['X %d %s00' % (A4 + o, w.encode().hex()) for o, w in c['strs']] + ['E %d %s' % (len(ev), ' '.join('%d %d' % tuple(e) for e in ev))]
    return ' '.join(s + ['C 0x15F4C 0'])

cases = [case(n) for n in range(N)]
# the manual kind draws its question first: a dry run (the dialog forced shut at once) tells which made-up answer belongs to it
dry = run([line(c, [[0x10001, 0]]) for c in cases])
for c, r in zip(cases, dry):
    k = r['diff'].get(OB(1) + 7, c['kind']) - 1 if c['manual'] else c['kind'] - 1
    w = [t[k] for t in c['words'] if t[k]]; x = rnd.random()
    c['ev'] = keys(c, rnd.choice(w) if x < 0.45 and w else word() + word() if x < 0.55 else word())
res = run([line(c, c['ev']) for c in cases])
assert len(res) == len(cases)
for c, r in zip(cases, res):
    c['out'] = dict(seed=r['seed'], diff={str(k): v for k, v in sorted(r['diff'].items()) if k not in (0x1EB2, 0x1EB3, 0x1EB4, 0x1EB5)}, log=[e[:3] + [e[3] >> 8] if e[0] == 0xCF34 else e[:1 + LOGGED[e[0]]] for e in r['log'] if e[0] in LOGGED])   # the type is pushed as a byte: the low half of its word is stack garbage
    del c['strs']
vec = dict(note='Generated by make_vectors_plate.py from the game\'s own code; questions, answers and typed lines are made up', boxy=BOXY, cases=cases)
gzip.GzipFile(OUT, 'wb', compresslevel=9, mtime=0).write(json.dumps(vec, separators=(',', ':')).encode())
right = sum(1 for c in cases if any(e[0] == 0xCF34 for e in c['out']['log'])); wrong = sum(1 for c in cases if any(e[0] == 0x4600 for e in c['out']['log']))
print('wrote', len(cases), 'cases;', right, 'right;', wrong, 'wrong;', sum(c['manual'] for c in cases), 'of the manual kind')
