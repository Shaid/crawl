#!/usr/bin/env python3
"""Generate vectors_feedback.json.gz: the adventure screen's combat-feedback draw routines run for real in oracle_spell's `script` mode (verbose hook log `V`), every draw
primitive they call hooked and logged with its arguments. No pixels: the trace is the list of calls (descriptor S_1 offsets, positions, fill rectangles and colours, strings).
  gem     the gem slide +0x23D4E(arg) for arg 0 / 1 and skull state A5+0x4A2 = 0..4: blits (+0x24C6E stores x, y into the descriptor's dest and falls into +0x24C76, which is
          hooked and logged with that dest), flips +0x203A0, copies +0x24A1A.
  flight  +0x21A78(kind, depth, side) for both kinds, depth 1..6, side 0 / 1, and +0x219B6(gfx, depth, side) for random gfx: blits +0x24C76 / +0x24BAE, flips, the copy +0x249DA.
          The viewport save +0x26482 (inline rectangle) and restore +0x26538 run for real on a scratch A5 area.
  prims   the tombstone +0x233CC(slot) (fills +0x2139E with the record at a0, blits), the splat +0x233B6(x, y), the face +0x2482A(x, y, k).
  strip   the adventure-screen redraw +0x148C8(1, 0) on random character records (name, hp, hands, busy, hurt count / kind / damage, hit words, level, AC), formation, active
          character and hold: the face, splat, tombstone, marker, icons, stipple, text (+0x20010 / +0x20082 and +0x20110), status / HP-bar / dead-flag calls. The real number
          formatter +0x28012 and strlen +0x27D6C run.
  hurt    DamageCharacter +0x17686(ch, dmg, kind, flag) in screen mode 1, survivable and fatal, on the same kind of records: what it draws at once.
Usage: make_vectors_feedback.py <s1.bin> <s2.bin> [out] [strip cases]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 25."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_feedback.json.gz')
N = int(sys.argv[4]) if len(sys.argv) > 4 else 300
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A4 = 0xA8BF0 + 0x7FFE
A5 = 0x210000
rnd = random.Random(0xFEED)
CH = lambda k: A4 + 0x1758 + 0xA8 * k

# a scratch A5 area: the pc-relative cell +0x2099E points at it; custom-chip base, plane lists and the save buffer point at scratch memory
SCRATCH = ['l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), '0x3F0000', 'l', str(A5 + 0xAC), '0x220000', 'l', str(A5 + 0xB4), '0x230000',
           'l', str(A5 + 0x464), '0x240000', 'l', str(A5 + 0x468), '0x240100', 'l', str(A4 + 0x1E7C), '0x250000',
           # the number formatter's scratch is an absolute S_2 address (MOVEA.L #$B2596,A2 at +0x28016); S_2's absolute references sit 0x80 below this harness's load
           # address (the quirk the region and script pointers have too), so unpatched it would write into character 3's +0x58..+0x5E: moved to where the game has it
           'l', str(BASE + 0x28018), str(0xB2596 + 0x80)]

def run(lines):
    out = subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(' '.join(l) for l in lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        ents = []
        for e in l.split('|')[1].split()[1:]:
            f = e.split(',')
            ents.append(dict(off=int(f[0], 16), w=[int(x) for x in f[1:9]], d=[int(f[12]), int(f[9]), int(f[10]), int(f[11])], a0=int(f[13]), dest=[int(f[14]), int(f[15])],
                             aw=[int(x) for x in f[16:21]], s=bytes.fromhex(f[21]).decode('latin1'), s2=bytes.fromhex(f[22]).decode('latin1')))
        res.append(ents)
    return res

s16 = lambda v: ((v & 0xFFFF) ^ 0x8000) - 0x8000
off = lambda a: a - BASE

def blits(ents):
    """reduce a blit-routine log: [off, x, y] for a blit, ['p'] for a flip, ['c'] for a copy, ['f', x, y, w, h, c] for a fill"""
    out = []
    for e in ents:
        o = e['off']
        if o == 0x24BAE: out.append([off(e['a0']), s16(e['d'][0]), s16(e['d'][1])])
        elif o == 0x24C76: out.append([off(e['a0']), s16(e['dest'][0]), s16(e['dest'][1])])
        elif o == 0x203A0: out.append(['p'])
        elif o in (0x24A1A, 0x249DA): out.append(['c'])
        elif o == 0x2139E: out.append(['f'] + [s16(v) for v in e['aw']])
        else: out.append(['?', o])
    return out

# ---- gem
gem = []
for arg in (0, 1):
    for skull in range(5):
        gem.append(dict(arg=arg, skull=skull, t=['V', 'K', '0x23d4e'] + SCRATCH + ['w', str(A5 + 0x4A2), str(skull), 'H', '0x24c76', '0', 'H', '0x203a0', '0', 'H', '0x24a1a', '0', 'D', '0', str(arg), 'C', '0x23d4e', '0']))
for c, r in zip(gem, run([c['t'] for c in gem])): c['calls'] = blits(r); del c['t']

# ---- flight
flight = []
for kind in (0, 1):
    for depth in range(1, 7):
        for side in (0, 1):
            flight.append(dict(kind=kind, depth=depth, side=side, t=['D', '0', str(kind), 'D', '1', str(depth), 'D', '2', str(side), 'C', '0x21a78', '0']))
for i in range(60):
    gfx, depth, side = (rnd.randrange(236) if i else 0), rnd.randrange(1, 7), rnd.randrange(2)
    flight.append(dict(gfx=gfx, depth=depth, side=side, t=['D', '0', str(gfx), 'D', '1', str(depth), 'D', '2', str(side), 'C', '0x219b6', '0']))
for c in flight:
    c['t'] = ['V', 'K', '0x21a78', 'K', '0x219b6'] + SCRATCH + ['H', '0x24c76', '0', 'H', '0x24bae', '0', 'H', '0x203a0', '0', 'H', '0x249da', '0'] + c['t']
for c, r in zip(flight, run([c['t'] for c in flight])): c['calls'] = blits(r); del c['t']

# ---- prims
prims = []
for slot in range(4):
    prims.append(dict(routine='tomb', slot=slot, t=['V', 'K', '0x233cc'] + SCRATCH + ['H', '0x2139e', '0', 'H', '0x24c76', '0', 'D', '0', str(slot), 'C', '0x233cc', '0']))
for _ in range(6):
    x, y = rnd.randrange(320), rnd.randrange(200)
    prims.append(dict(routine='splat', x=x, y=y, t=['V', 'K', '0x233b6'] + SCRATCH + ['H', '0x24c76', '0', 'D', '0', str(x), 'D', '1', str(y), 'C', '0x233b6', '0']))
for k in range(8):
    x, y = rnd.randrange(320), rnd.randrange(200)
    prims.append(dict(routine='face', x=x, y=y, k=k, t=['V', 'K', '0x2482a'] + SCRATCH + ['H', '0x24c76', '0', 'D', '0', str(x), 'D', '1', str(y), 'D', '2', str(k), 'C', '0x2482a', '0']))
for c, r in zip(prims, run([c['t'] for c in prims])): c['calls'] = blits(r); del c['t']

# ---- strip / hurt: character records
STRIP_HOOKS = {0x2482A: 'face', 0x233B6: 'splat', 0x233CC: 'tomb', 0x20010: 'str', 0x20082: 'blit', 0x20110: 'text', 0x234C8: 'marker', 0x23E9C: 'ghost', 0x3EBE: 'icon',
               0x3FF2: 'busyicon', 0x2062C: 'empty', 0x234BA: 'dead', 0xFD40: 'status', 0x170A8: 'hp', 0x2339C: 'top', 0x5EA: 'sched', 0x4AE: 'sfx'}
LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ '

def rand_char():
    dead = rnd.random() < .2
    return dict(name=''.join(rnd.choice(LETTERS) for _ in range(rnd.randrange(1, 13))).strip() or 'Q',
                hp=0 if dead else rnd.choice([rnd.randrange(1, 300), rnd.randrange(1, 30), 0xFFF0 + rnd.randrange(16)]), maxHp=rnd.randrange(20, 300),
                hands=[rnd.choice([0, 0, rnd.randrange(1, 600)]) for _ in range(2)], busy=rnd.randrange(4),
                hurt=rnd.choice([0, 0, 1, 2]), kind=rnd.choice([4, 5, 6, 4, rnd.randrange(8)]), dmg=rnd.choice([rnd.randrange(1, 100), rnd.randrange(65536)]),
                hits=[rnd.choice([0, 0, rnd.randrange(1, 256), rnd.randrange(65536)]) for _ in range(2)], level=rnd.randrange(1, 30), ac=rnd.choice([rnd.randrange(0, 20), rnd.randrange(256)]))

def poke_char(k, c):
    b = bytearray(0xA8)
    nm = c['name'].encode('latin1'); b[2:2 + len(nm)] = nm
    def w(o, v): b[o] = (v >> 8) & 0xFF; b[o + 1] = v & 0xFF
    w(0x4E, c['hp']); w(0x50, c['maxHp']); w(0x1C, c['hands'][0]); w(0x1A, c['hands'][1]); b[0x5F] = c['busy']
    b[0x60] = c['hurt']; b[0x61] = c['kind']; w(0x5C, c['dmg']); w(0x58, c['hits'][0]); w(0x5A, c['hits'][1]); b[0x5E] = c['level']; b[0x62] = c['ac']
    b[0x68] = 10; b[0x64] = 10   # DEX / STR bytes: the vitals routine reads the record
    return ['X', hex(CH(k)), b.hex()]

def reduce_strip(ents):
    out, last = [], ''
    for e in ents:
        k = STRIP_HOOKS.get(e['off'], '?%x' % e['off']); w, d = e['w'], e['d']
        if k == 'str': last = e['s']; continue
        if k == 'blit': out.append(['text', last, s16(d[0]), s16(d[1]), d[3] & 0xFF])
        elif k == 'text': out.append(['text', e['s2'], s16(w[2]), s16(w[3]), w[4] & 0xFF])
        elif k == 'face': out.append(['face', s16(d[0]), s16(d[1]), d[2] & 0xFFFF])
        elif k in ('splat', 'ghost'): out.append([k, s16(d[0]), s16(d[1])])
        elif k == 'tomb': out.append(['tomb', d[0] & 0xFFFF])
        elif k == 'marker': out.append(['marker', d[0] & 0xFFFF, d[1] & 0xFFFF])
        elif k in ('icon', 'busyicon', 'empty'): out.append([k, w[0], s16(w[1]), s16(w[2])])
        elif k == 'dead': out.append(['dead', d[0] & 0xFFFF, d[1] & 0xFF])
        elif k in ('status', 'hp'): out.append([k, w[0], w[1]])
        elif k == 'sched': out.append(['sched', w[0] >> 8])
        else: out.append([k])
    return out

def party_tokens(chars, order, active, held):
    t = []
    for k, c in enumerate(chars): t += poke_char(k, c)
    for s, ch in enumerate(order): t += ['w', hex(A4 + 0x1E74 + 2 * s), str(ch), 'w', hex(A4 + 0x19F8 + 2 * ch), str(s)]
    return t + ['w', hex(A4 + 0x1A24), str(active), 'w', hex(A4 + 0x1756), str(held), 'w', hex(A4 + 0x174A), '1', 'w', hex(A4 + 0x1A14), '1', 'w', hex(A4 + 0x1A16), '1']

strip = []
for i in range(N):
    chars = [rand_char() for _ in range(4)]
    order = list(range(4)); rnd.shuffle(order)
    strip.append(dict(chars=chars, order=order, active=rnd.randrange(4), held=rnd.choice([0, 0, 0, rnd.randrange(1, 9)])))
lines = []
for c in strip:
    t = ['V', 'K', '0x148c8', 'K', '0x27d6c'] + SCRATCH
    for o in STRIP_HOOKS: t += ['H', hex(o), '0']
    lines.append(t + party_tokens(c['chars'], c['order'], c['active'], c['held']) + ['C', '0x148c8', '2', '2', '0', '2', '1'])
for c, r in zip(strip, run(lines)): c['calls'] = reduce_strip(r)

hurt = []
for i in range(max(40, N // 5)):
    chars = [rand_char() for _ in range(4)]
    for c in chars: c['hp'] = rnd.randrange(1, 300); c['hurt'] = 0
    order = list(range(4)); rnd.shuffle(order)
    ch = rnd.randrange(4); fatal = rnd.random() < .3
    dmg = chars[ch]['hp'] + rnd.randrange(0, 50) if fatal else rnd.randrange(1, chars[ch]['hp'] + 1) - (1 if chars[ch]['hp'] > 1 else 0) or 1
    if not fatal and dmg >= chars[ch]['hp']: chars[ch]['hp'] = dmg + 1
    hurt.append(dict(chars=chars, order=order, active=rnd.randrange(4), held=0, ch=ch, dmg=dmg, kind=rnd.choice([4, 5, 6]), flag=rnd.randrange(2), fatal=fatal))
lines = []
for c in hurt:
    t = ['V', 'K', '0x27d6c'] + SCRATCH
    for o in STRIP_HOOKS: t += ['H', hex(o), '0']
    t += party_tokens(c['chars'], c['order'], c['active'], 0)
    lines.append(t + ['C', '0x17686', '4', '2', str(c['flag']), '2', str(c['kind']), '2', str(c['dmg']), '2', str(c['ch'])])
for c, r in zip(hurt, run(lines)): c['calls'] = reduce_strip(r)

res = dict(gem=gem, flight=flight, prims=prims, strip=strip, hurt=hurt)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, {k: len(v) for k, v in res.items()})
