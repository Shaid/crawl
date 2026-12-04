#!/usr/bin/env python3
"""MM2 rules vector generators: town services II, the other selectors of event opcode 0x0E (game-rules 17.6 / 21).
Usage as rules.py:  rules14.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

Method as rules9.py: each service routine runs WHOLE, from its entry to its RTS, on a synthetic party with a scripted key stream.  Every raw key
reader the routines reach is one stub that answers from the script and records the keys it handed out (`keys` = exactly the keys consumed):
CODE+0x97A2 (the macro key reader), 0x1E9CE (the yes / no reader), 0x22586 (the raw poll: the 'press a key' loops), 0x3D8C (the cursor key under
0x3E02); the range readers CODE+0x42AA / 0x3E02 and the yes / no prompts 0x15D9A / 0x15D3C run for real on top of them.  The typed number
CODE+0x3EE0 is a stub answering from a second script (`nums`).  Real: char_ptr, rand, the long multiply / divide, stat bonus, stat sync, the
screen-border test 0x1D0A with the view cells 0x19D6, pack removal 0x46F0, the found-buffer clear 0x63EE, the saturating subtract 0x452C, the
cleanup 0x171AC.  Logged host calls: the map loader CODE+0x1B2A `goto` (screen, x, y), the battle 0x51C2 `battle` (the eleven slot types, the
monster count, A4-31083; its answer `victory` is scripted and written to A4-30653 by the stub), the control room CODE+0x14EA4 `control`
(service 253 after a won fight).  Quiet: text, windows, numbers, the character sheet 0x7F68, the text-block loaders 0x9666 / 0x976E (they read a
file; the pointer tables they fill are text only), pictures 0x3266, the timed wait 0x6798.

Units (CODE offsets; the opcode 0x0E selector in brackets):
  svctavern 0x1D208 tavern [3]: food for the party, six drinks (stat boosts after enough rounds, a chance of poison), three tips (a party bit or
            disease), a rumour for a gold (a chance by endurance; the text by the calendar), the free calendar talk, the sheet, member keys
  svctele   0xD576  [126]: two typed numbers 0..15 move the party on the screen (the border test after)
  svcfight  0xD634  [127]: a fight of one monster per member, type rand(1,16)-1 + 16 * y
  svcportal 0xD6A4  [128]: a table of ten squares: on one the event bit goes, the party is moved, a key, and every member's stats are halved
  svcitem   0xD89C  [129..131] (argument 0..2): a random item from a range into the first free pack slot of the party, the event bit cleared
  svcxp1    0x1445A [203]: a member's gold becomes experience
  svcxp2    0x1456E [204]: every real member's gold x 3 becomes experience
  svcgems   0x145E2 [205]: a member's gems x 10 become experience
  svchp     0x146E4 [206]: a member's hit points set from endurance and level (with enough gold)
  svcera    0x1480A [207]: with a member holding the key bit (+0x80 bit 1): a digit 1..8 picks an era and a place (map loader)
  svcskill  0xA62C  [7]: screen 0: Y / N, a member, the two skills (+0x50 nibbles) taken back from the stats; other screens: a member's resistances shown
  svcarena  0x9D76  [8]: a pack item 0xD0..0xD3 is the ticket: a fight, then gold and a party bit by ticket and town; the event bit re-armed
  svcjoke   0x18204 [226]: a text by the day (day % 22), Space ends
  svcquest  0x1980A [201 / 202] (argument 0 items / 1 monsters): quests paid, a quest under way, else Y / N and A..D a new one
  svcwell   0xDF04  [100]: Y / N, then digits 1..7: a stat +10 for members holding the bit +0x7D bit 1, else a chance of item 0xDA in the pack
  svcctl    0x1493C [253]: the guardians' fight; won: the control room (host call), lost: A4-31210 = 1
"""
import json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules9
from rules import *
from emu import Emu, A4V, CODE_BASE
from harness import Rec
from unicorn import UC_HOOK_CODE

ENTRY = {'svctavern': 0x1D208, 'svctele': 0xD576, 'svcfight': 0xD634, 'svcportal': 0xD6A4, 'svcitem': 0xD89C, 'svcxp1': 0x1445A,
         'svcxp2': 0x1456E, 'svcgems': 0x145E2, 'svchp': 0x146E4, 'svcera': 0x1480A, 'svcskill': 0xA62C, 'svcarena': 0x9D76,
         'svcjoke': 0x18204, 'svcctl': 0x1493C, 'svcwell': 0xDF04, 'svcquest': 0x1980A}
QUIET14 = sorted(set(rules9.QUIET9) | {0x22108, 0x22376, 0x218EA, 0x22480, 0x2249C, 0x042DC, 0x05312, 0x21EAE, 0x043A8, 0x06DA6, 0x044E0,
                                        0x220BE, 0x220E2, 0x054F2, 0x06D86, 0x07F68, 0x09666, 0x0976E, 0x2215E, 0x03266, 0x06798, 0x22B4A,
                                        0x22B7A, 0x22958, 0x21624, 0x21B9A, 0x2206E, 0x22076, 0x21C1E})
KEY_READERS = (0x097A2, 0x1E9CE, 0x22586, 0x03D8C)
FALLBACK = [0x1B, 0x4E, 0x20, 0x31]
CONTROL = 0x14EA4

class Runaway(Exception): pass

def svc2_emu():
    e = Emu(); R = Rec(e)
    e.track_reads = True   # reads the stubs make (the battle arguments, the emulated BSET below) are part of the footprint
    for off in QUIET14:
        if off in KEY_READERS or off in (0x03EE0, 0x01B2A, 0x06FB8, 0x051C2, CONTROL, 0x2408E): continue
        e.stub(off, 'q%x' % off, nargs=0, quiet=True)
    st = {'keys': [], 'used': [], 'fb': 0, 'nums': [], 'nused': [], 'vict': [], 'vused': [], 'calls': []}
    def key(e, sp):
        if st['keys']: v = st['keys'].pop(0)
        else: v = FALLBACK[st['fb'] % len(FALLBACK)]; st['fb'] += 1
        st['used'].append(v)
        if len(st['used']) > 300: raise Runaway()
        return v
    for off in KEY_READERS: e.stub(off, 'key', nargs=0, quiet=True, fn=key)
    def num(e, sp):
        v = st['nums'].pop(0) if st['nums'] else 0
        st['nused'].append(v); return v
    e.stub(0x03EE0, 'num', nargs=0, quiet=True, fn=num)
    def log(name, argf):
        def f(e, sp): st['calls'].append([name, argf(e, sp)])
        return f
    e.stub(0x01B2A, 'goto', quiet=True, fn=log('goto', lambda e, sp: [e.r16(sp), e.r16(sp + 2), e.r16(sp + 4)]))
    e.stub(0x06FB8, 'sound', quiet=True, fn=log('sound', lambda e, sp: [e.r16(sp)]))
    def battle(e, sp):
        st['calls'].append(['battle', [e.r8(g(-4574) + k) for k in range(11)] + [e.r8(g(-30654)), e.r8(g(-31083))]])
        v = st['vict'].pop(0) if st['vict'] else 0
        st['vused'].append(v)
        e.w8(g(-30653), v)
    e.stub(0x051C2, 'battle', quiet=True, fn=battle)
    e.stub(CONTROL, 'control', quiet=True, fn=log('control', lambda e, sp: []))
    # Unicorn aborts translating the BSET #1,-31056(A4) right after the LINK at CODE+0x14572 (service 204); it is executed here instead
    from unicorn.m68k_const import UC_M68K_REG_PC
    def bset(uc, a, size, ud):
        e.w8(g(-31056), e.r8(g(-31056)) | 2); uc.reg_write(UC_M68K_REG_PC, CODE_BASE + 0x14578)
    e.uc.hook_add(UC_HOOK_CODE, bset, begin=CODE_BASE + 0x14572, end=CODE_BASE + 0x14572)
    return e, R, st

LIVE = [0, 0, 0, 0, 1, 2, 4, 8, 0x10, 0x40, 0x80, 0x81, 0xFF]

def party(e, rnd, unit):
    size = rnd.choice([1, 2, 3, 4, 5, 6, 6, 6, 7, 8])
    setup_party(e, rnd, size); sb(e, -31065, size)
    real = rnd.randrange(size)
    for k in range(size):
        if k != real and rnd.random() < .2: sw(e, -31082 + 2 * k, rnd.randint(24, 47))
        a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k)
        for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .5 else rnd.choice([0, 1, 5, 20, 100, 255]))
        e.w8(a + 15, rnd.randint(0, 7))
        e.w8(a + 38, rnd.choice(LIVE + [rnd.getrandbits(8)]))
        e.w32(a + 0x66, rnd.choice([0, 0, 1, 5, 50, 99, 100, 500, 5000, 0xF0000, 0xEFFFF, 0x100000, rnd.randint(0, 3000), rnd.getrandbits(32)]))
        e.w32(a + 0x62, rnd.choice([0, 1000, rnd.getrandbits(32), 0xFFFFFF00]))
        e.w16(a + 0x5C, rnd.choice([0, 0, 1, 50, rnd.getrandbits(16)]))
        e.w8(a + 0x25, rnd.choice([0, 10, 39, 40, 41, 255]))
        for j in range(6):
            e.w8(a + 0x3A + j, rnd.choice([0, 0, 0, rnd.randint(1, 255), rnd.randint(0xD0, 0xD3)]) if unit != 'svcarena' or rnd.random() < .9 else rnd.randint(0xD0, 0xD3))
        e.w8(a + 0x80, rnd.choice([0, 0, 2, rnd.getrandbits(8)]))
        e.w8(a + 0x7D, rnd.choice([0, 0, 2, rnd.getrandbits(8)]))
        e.w8(a + 0x50, rnd.choice([0, rnd.getrandbits(8), (rnd.randint(0, 15) << 4) | rnd.randint(0, 15)]))
        e.w8(a + 0x20, rnd.choice([0, 1, 5, 20, rnd.getrandbits(8)]))
        e.w8(a + 0x27, rnd.choice([3, 10, 15, 20, 30, 50, rnd.getrandbits(8)]))
    if unit == 'svcquest':
        for k in range(size):
            a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k)
            e.w8(a + 120, rnd.choice([0, 0, 0, rnd.choice([0xE2, 0xE3, 0xE4, 0x10, 0x20]), rnd.getrandbits(8)]))
            e.w8(a + 124, rnd.choice([0, 0, 1, 2, 3, 4, 5, 0xE5, 0xF5, 0xE4, 8, 0x10, rnd.getrandbits(8)]))
            for j in range(6):
                if rnd.random() < .15: e.w8(a + 0x3A + j, rnd.choice([0xE2, 0xE3, 0xE4, e.r8(a + 120)]))
        if rnd.random() < .5:
            for k in range(size):
                a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k); e.w8(a + 120, 0); e.w8(a + 124, e.r8(a + 124) & 0xF8 if rnd.random() < .7 else e.r8(a + 124))
        sb(e, -23253, rnd.choice([0, 0, rnd.getrandbits(8)])); sb(e, -23254, rnd.choice([0, 0, rnd.getrandbits(8)]))
        rules.synth_monsters(e, rnd)
        for it in (0xE2, 0xE3, 0xE4, 0x10, 0x20): sw(e, -16108 + 20 * it, rnd.getrandbits(16))   # the item table's gold words (synthetic)
        for k in range(size):
            a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k); x = e.r8(a + 120)
            if x: sw(e, -16108 + 20 * x, rnd.getrandbits(16))
    if unit == 'svcera' and rnd.random() < .6:
        k = rnd.randrange(size); a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k); e.w8(a + 0x80, e.r8(a + 0x80) | 2)
    return size

def world(e, rnd, unit):
    sb(e, -31218, rnd.choice([0, 0, 1, 2, 3, 4, rnd.randint(0, 59)]) if unit not in ('svcskill',) else rnd.choice([0, 0, 0, 1, 2, rnd.randint(0, 59)]))
    sw(e, -31158, rnd.randint(0, 9))
    sw(e, -31198 + 2 * e.r16(g(-31158)), rnd.choice([0, 1, 29, 30, 60, 90, 180, 181, 359, rnd.randint(0, 400), rnd.getrandbits(16)]))
    sb(e, -31056, rnd.choice([0, 0, 1, 4, rnd.getrandbits(8)]))
    sb(e, -31210, rnd.choice([0, 0, 1, 2]))
    sb(e, -31217, rnd.randint(0, 15)); sb(e, -31216, rnd.randint(0, 15))
    if unit == 'svcportal' and rnd.random() < .7:
        i = rnd.randrange(10); sb(e, -31217, e.r8(g(-28880) + i)); sb(e, -31216, e.r8(g(-28870) + i))
    for i in range(256): sb(e, -21690 + i, rnd.getrandbits(8))
    sb(e, -21974, rnd.getrandbits(8))
    for d in (-22034, -22035, -22036, -22037): sb(e, d, rnd.choice([0xFF, 0xFF, rnd.randint(0, 59)]))
    for k in range(6): sw(e, -22398 + 2 * k, rnd.choice([0, 0, 1, 2, 5, rnd.randint(0, 20), rnd.getrandbits(16)]))
    for k in range(11): sb(e, -4574 + k, rnd.getrandbits(8))
    sb(e, -30654, rnd.randint(0, 10)); sb(e, -31083, rnd.getrandbits(8)); sb(e, -30653, rnd.randint(0, 1))

def keys_for(unit, rnd, size):
    dig = lambda: 0x31 + rnd.randint(0, 8)
    yn = rnd.choice([[0x59], [0x59], [0x79], [0x4E], [0x41, 0x59], [0x1B, 0x6E]])
    if unit == 'svctavern':
        alpha = [0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x61, 0x20, 0x31, 0x32, 0x33]
        out = list(yn)
        for _ in range(rnd.randint(0, 14)):
            r = rnd.random()
            if r < .25: out += [0x42] + [rnd.choice([0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x20, dig(), dig()]) for _ in range(rnd.randint(0, 8))] + [0x1B]
            elif r < .4: out += [0x43] + [rnd.choice([0x41, 0x42, 0x43, 0x47, 0x20, dig()]) for _ in range(rnd.randint(0, 5))] + [0x1B]
            else: out.append(rnd.choice(alpha + [dig()]))
            if rnd.random() < .5: out.append(0x20)
        return out + [0x1B] * rnd.randint(1, 3)
    if unit in ('svcxp1', 'svcgems', 'svchp'): return rnd.choice([[], [0x1B]]) + [dig()] + [0x20]
    if unit == 'svcera': return [rnd.choice([0x1B, 0x30, 0x31, 0x34, 0x35, 0x38, 0x39, rnd.randint(0x31, 0x38)]), 0x31, 0x20]
    if unit == 'svcskill': return yn + rnd.choice([[], [0x1B], [0x30]]) + [dig(), 0x20]
    if unit == 'svcwell': return yn + [rnd.choice([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x1B, 0x20]) for _ in range(rnd.randint(0, 6))] + [0x1B]
    if unit == 'svcquest':
        return yn + [rnd.choice([0x41, 0x42, 0x43, 0x44, 0x44, 0x1B, 0x45, 0x61, 0x31]) for _ in range(rnd.randint(1, 4))] + [0x1B, 0x20]
    if unit == 'svcjoke': return [rnd.choice([0x41, 0x1B, 0x20]) for _ in range(rnd.randint(0, 3))] + [0x20]
    return [rnd.choice([0x20, 0x41, 0x1B]) for _ in range(rnd.randint(1, 3))]

def gen_unit(unit):
    entry = ENTRY[unit]
    def gen(n, rnd):
        e, R, st = svc2_emu(); out = []
        for i in range(n):
            seed = rnd.getrandbits(32)
            arg = rnd.randint(0, 2) if unit == 'svcitem' else rnd.randint(0, 1) if unit == 'svcquest' else None
            def setup(e):
                e.reset()
                sl(e, SEED, seed)
                size = party(e, rnd, unit)
                world(e, rnd, unit)
                st['keys'] = keys_for(unit, rnd, size); st['used'] = []; st['fb'] = 0; st['calls'] = []
                st['nums'] = [rnd.choice([0, 3, 15, 16, 99, 0xFFFF, rnd.randint(0, 15), rnd.randint(0, 15)]) for _ in range(rnd.randint(1, 4))] + [rnd.randint(0, 15)] * 2
                st['nused'] = []
                st['vict'] = [rnd.choice([0, 1, 1])]; st['vused'] = []
            try:
                v = R.run(entry, () if arg is None else (arg,), setup, max_insn=20_000_000)
            except (Runaway, RuntimeError) as x:
                if isinstance(x, Runaway) or 'Runaway' in str(x) or isinstance(getattr(x, '__context__', None), Runaway): continue
                raise
            rec = {'seed': seed, 'keys': list(st['used']), 'nums': list(st['nused']), 'vict': list(st['vused']), **v, 'calls': list(st['calls']), 'synthetic': True}
            if arg is not None: rec['arg'] = arg
            out.append(rec)
        return out
    return gen

UNITS14 = {u: gen_unit(u) for u in ENTRY}
rules.UNITS.update(UNITS14)
if __name__ == '__main__': rules.main()
