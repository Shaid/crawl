#!/usr/bin/env python3
"""MM2 rules vector generators, pass 20: the non-combat spell dispatcher CODE+0xCD90 and its 41 handlers run whole with their prompts and messages (inventory
phase M3, the last part of the character sheet's cast; docs/remake-runtime-interpreter-inventory.md R1).
Usage as rules17.py:  rules22.py UNIT OUT.json [--n N]   ·   rules22.py pack SRC DST --n N   (one vector per spell number first, then evenly spaced; footprint as runs).

Pass 3 (rules4.py `ncspell`) ran the handlers through the dispatcher with the key input scripted and the text quiet: the ports (rules4 `castNonCombat`, rules5
`castNonCombat2`) reproduce the state. Here they run with nothing quiet but the operating system (rules17 `pic_emu`): the confirm CODE+0xCCE8, the member pick
CODE+0xCC18 (its prompt string patched with the party size), the item pick CODE+0xB56E, the heal CODE+0xCA58, 'done' CODE+0xCADE, 'failed' CODE+0xCB52 (sound 9),
the cast window's close CODE+0xCBD2 and the handlers' own text (Detect Magic's charges, Lloyd's Beacon, Fly, Teleport, Town Portal) draw into the two-page cell
model, both pages hashed at every key wait and at the end.

Units:
- `expspell`: CODE+0xCD90(spell) from the explore set-up of rules17 (`gen_explore`): a spell of the 43 numbers with a handler (or now and then any number, which
  does nothing), the caster A4-18380 a party member, the confirm by key (A4-16140 = 0) or an item's (1), explore or battle rows (A4-31154), synthetic world bytes
  the handlers read (attrib flags A4-22016 / -21974, the recall square, the map pages and mask, the calendar, the beacon, the facing N E S W only: another letter
  leaves the step routine CODE+0x5692's locals unset), synthetic tables in place of the game's (Fly's 20 screens A4-28976, Nature's Gate's 13 days / screens /
  squares A4-28956 / -28930 / -28917, Detect Magic's 6 cell positions A4-28988 / -28982).
- `expcast`: the sheet's cast CODE+0x6E08(ch) whole (book window, picker CODE+0x79C6, the dispatcher, the charge, the window closed CODE+0xCBD2): the same
  set-up with the level bases / counts A4-29662 / -29653 synthetic, the caster's book full, and keys that pick a level and a number first.
The M screen CODE+0x223A (Location, spell 5) is a logged host call `mscreen` in both: the remake runs it on the interpreter (inventory R1, its one exception) until
M is ported with the 3D view (M5). D0 is not recorded: no caller of CODE+0xCD90 reads it (CODE+0x6E94, 0xF4CC, 0x11ACE, 0x13B58 test A4-31064 or nothing).
Inputs are synthetic only; the game's strings are only in the picture hashes.
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules17
from rules import *
from rules17 import gen_explore, ESC

NC = [0, 1, 4, 5, 7, 10, 11, 12, 13, 15, 19, 23, 29, 30, 34, 37, 38, 47, 49, 51, 52, 53, 55, 57, 59, 63, 64, 66, 67, 69, 70, 71, 72, 78, 79, 80, 81, 83, 87, 89, 91, 94, 95]

def world_inputs(e, rnd):
    size = e.r16(g(-31066))
    slot = rnd.randrange(size)
    sl(e, -18380, g(-10814) + 130 * e.r16(g(-31082) + 2 * slot))
    sb(e, -16140, rnd.choice([0, 0, 0, 1])); sb(e, -31209, rnd.choice([1, 1, 0]))
    sb(e, -31154, rnd.choice([0, 0, 0, 0, 2]))
    sb(e, -21974, rnd.choice([0, 0, 0, 2, rnd.getrandbits(8)])); sb(e, -22016, rnd.choice([0, 0, 0x10, 0x20, 0x40, rnd.getrandbits(8)]))
    sb(e, -22020, rnd.choice([0, rnd.getrandbits(8)])); sb(e, -22018, rnd.getrandbits(8))
    sw(e, -31180, rnd.choice([0, 1, 149, 150, 151, rnd.randint(0, 400), rnd.getrandbits(16)]))
    days = sorted(rnd.randint(0, 200) for _ in range(13))
    for i in range(13): sw(e, -28956 + 2 * i, days[i]); sb(e, -28930 + i, rnd.randint(0, 59)); sb(e, -28917 + i, rnd.getrandbits(8))
    for i in range(20): sb(e, -28976 + i, rnd.randint(0, 59))
    for i in range(6): sb(e, -28988 + i, rnd.randint(0, 33)); sb(e, -28982 + i, rnd.randint(0, 22))
    sb(e, -31202, rnd.choice([0, 0, 1]))
    for d in (-21946, -21690):
        dense = rnd.random()
        for i in range(256): sb(e, d + i, rnd.getrandbits(8) if rnd.random() < dense else 0)
    sb(e, -21976, rnd.choice([1, 2, 4, 8, 0x10, 0x40, 0x55, rnd.getrandbits(8)]))
    sb(e, -31217, rnd.randint(0, 15)); sb(e, -31216, rnd.randint(0, 15))
    sb(e, -31153, rnd.choice(b'NESW'))
    for d in (-31147, -31136, -31135, -31144, -31142, -31084, -31146, -31145, -31143, -31139, -31137, -31140, -31138, -31128, -31127):
        sb(e, d, rnd.choice([0, 0, 1, 0xEB, 0xEC, 0xFA, 0xFB, 0xFE, 0xFF, rnd.getrandbits(8)]))
    for d in (-31064, -31208, -31210, -31204, -31056): sb(e, d, rnd.choice([0, 0, 1]))
    sw(e, -16138, rnd.choice([0, rnd.randint(1, 50)])); sw(e, -16136, rnd.choice([0, rnd.randint(1, 5)]))
    sw(e, -31158, rnd.choice([9, 9, rnd.randint(0, 9)]))
    me = e.r32(g(-18380))
    if rnd.random() < .5: e.w8(me + 0x26, rnd.choice([0, 0, 2]))
    for k in range(6):                                   # the caster's pack: ids, charges (+0x40), flags (+0x46)
        if rnd.random() < .6: e.w8(me + 0x3A + k, rnd.choice([0, rnd.randint(1, 0xCF), rnd.randint(0xD0, 0xFF)]))
        e.w8(me + 0x40 + k, rnd.choice([0, 0, 1, 5, 0xFF, rnd.getrandbits(8)])); e.w8(me + 0x46 + k, rnd.choice([0, 0xFF, 0x3F, 0x40, rnd.getrandbits(8)]))
    e.w8(me + 0x71, rnd.choice([0, 1, 3, 10, rnd.randint(1, 30), rnd.getrandbits(8)]))
    for k in range(e.r16(g(-31066))):                      # ages and conditions for raise / resurrect / rejuvenate
        a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k)
        e.w8(a + 0x21, rnd.choice([16, 17, 18, 30, 195, 199, 200, rnd.getrandbits(8)])); e.w8(a + 0x27, rnd.choice([0, 1, 15]))
        if rnd.random() < .3: e.w8(a + 0x26, rnd.choice([0x80, 0x81, 0x82, 0xFF, 0x40, 0x10]))
        e.w16(a + 0x74, rnd.choice([10, 100, rnd.getrandbits(16)])); e.w8(a + 0x25, rnd.choice([0, 7, 0x20, 0x27, 0x28, 0x30]))

LAST = {}
def handler_keys(rnd, size):
    dig = lambda: 0x31 + rnd.randrange(max(1, size)) if rnd.random() < .8 else rnd.choice([0x30, 0x39, 0x31 + size, 0x35])
    pool = lambda: rnd.choice([0x0D, 0x0D, 0x0D, dig(), dig(), rnd.choice(b'ABCDEFabcdef'), rnd.choice(b'ABCDEF'), rnd.randint(0x31, 0x39), ESC, 0x20, 0x47, 0])
    ks = [pool() for _ in range(rnd.randint(1, 5))] + [ESC, ESC]
    LAST['keys'] = ks; LAST['size'] = size
    return ks

MEMBER = {51, 53, 55, 64, 70, 71, 78, 80, 81, 87, 94}
ITEM = {34, 37, 47, 95}
def tailor(e, rnd, sp, prefix=()):
    """most scripts answer the spell's own questions the way a player would (the rest stay random): Enter at the confirm, a member's digit (a dead or stoned
    one for the spells that need it), a pack letter holding an item, Fly's region and spot, a digit for Beacon / Teleport / Town Portal"""
    if rnd.random() < .35: return
    size = e.r16(g(-31066)); me = e.r32(g(-18380))
    ks = list(prefix)
    if rnd.random() < .5: sb(e, -21974, e.r8(g(-21974)) & 0xFD)                 # mostly no antimagic
    if rnd.random() < .5: sb(e, -22016, e.r8(g(-22016)) & 0x8F)
    if sp in MEMBER:
        k = rnd.randrange(size)
        a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k)
        if sp in (81, 87, 94) and rnd.random() < .7: e.w8(a + 0x26, {81: 0x82, 87: 0x81, 94: rnd.choice([0x80, 0x81, 0x82, 0xFF])}[sp])
        if size == 1: ks.append(0x0D)
        else: ks.append(0x31 + k)
    elif sp in ITEM:
        full = [k for k in range(6) if e.r8(me + 0x3A + k)]
        if not full: e.w8(me + 0x3A, rnd.randint(1, 0xFF)); full = [0]
        ks.append(rnd.choice(b'ABCDEFabcdef') if rnd.random() < .2 else 0x41 + rnd.choice(full))
    else:
        if not e.r8(g(-16140)): ks.append(0x0D)
        if sp == 1: ks.append(rnd.choice([0x20, 0x41, 0x0D]))
        elif sp == 12: ks.append(rnd.choice([0x31, 0x32]))
        elif sp == 15: ks += [rnd.choice(b'ABCDEabcde'), rnd.randint(0x31, 0x34)]
        elif sp == 30: ks.append(rnd.randint(0x31, 0x39))
        elif sp == 91: ks.append(rnd.randint(0x31, 0x35))
    LAST['keys'][:] = ks + [ESC, ESC]

def spell_arg(e, rnd):
    sp = rnd.choice(NC) if rnd.random() < .85 else rnd.choice([rnd.randint(0, 95), 0x60, 0x61, rnd.randint(0, 0x7F)])
    tailor(e, rnd, sp)
    return (sp,)

def cast_inputs(e, rnd):
    world_inputs(e, rnd)
    sb(e, -31154, 0)
    me = e.r32(g(-18380))
    for i in range(9):                                   # base + count within the book's 48 bits (CODE+0x659A fills a 48-byte stack array: past it is the caller's stack)
        b = rnd.randint(0, 41); sb(e, -29662 + i, b); sb(e, -29653 + i, rnd.randint(1, min(7, 48 - b)))
    e.w8(me + 0x0F, rnd.choice([1, 2, 3, 4, rnd.randint(0, 7)])); e.w8(me + 0x26, rnd.choice([0, 0, 0, 2]))
    e.w8(me + 0x72, rnd.choice([9, 9, rnd.randint(1, 9)]))
    for f in range(0x51, 0x57): e.w8(me + f, rnd.choice([0xFF, 0xFF, 0xFF, rnd.getrandbits(8)]))
    e.w16(me + 0x58, rnd.choice([999, 0xFFFF, rnd.randint(0, 60)])); e.w16(me + 0x5C, rnd.choice([100, 0xFFFF, rnd.randint(0, 10)]))
    for i in range(96):
        if rnd.random() < .6: e.w8(g(-11006) + 2 * i, rnd.choice([0, 0, 0x01, 0x40])); e.w8(g(-11006) + 2 * i + 1, 0)

def cast_keys(rnd, size):
    ks = [rnd.choice([0x31, 0x32, 0x33, rnd.randint(0x31, 0x39)]), rnd.randint(0x31, 0x37)] + handler_keys(rnd, size)
    LAST['keys'] = ks
    return ks

def cast_arg(e, rnd):
    """the caster; most scripts pick a spell with a handler: its level's base / count set round it, the caster's top level reaching it, its gate bytes 0"""
    me = e.r32(g(-18380))
    if rnd.random() < .8:
        off = 0 if e.r8(me + 0x0F) in (2, 4) else 0x30
        sp = rnd.choice([s for s in NC if 0 <= s - off < 48]); idx = sp - off
        lv = rnd.randrange(9); n = rnd.randrange(min(7, idx + 1))
        sb(e, -29662 + lv, idx - n); sb(e, -29653 + lv, rnd.randint(n + 1, min(7, 48 - (idx - n))))
        e.w8(me + 0x72, rnd.randint(lv + 1, 9))
        e.w8(g(-11006) + 2 * sp, 0); e.w8(g(-11006) + 2 * sp + 1, 0)
        for f in range(0x51, 0x57): e.w8(me + f, 0xFF)
        LAST['keys'][:2] = [0x31 + lv, 0x31 + n]
        tailor(e, rnd, sp, prefix=(0x31 + lv, 0x31 + n))
    return ((me, 4),)

def mscreen(e, st):
    def h(e, sp): st['calls'].append(['mscreen', []])
    e.stub(0x0223A, 'mscreen', fn=h, quiet=True)

rules.UNITS.update({
    'expspell': gen_explore('expspell', keys_fn=handler_keys, entry=0x0CD90, extra=world_inputs, arg_fn=spell_arg, emu_fn=mscreen, drop_ret=True),
    'expcast': gen_explore('expcast', keys_fn=cast_keys, entry=0x06E08, extra=cast_inputs, arg_fn=cast_arg, emu_fn=mscreen, drop_ret=True),
})

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'pack':
        # pack SRC DST --n N: one vector per spell argument first (every handler in the committed subset), then evenly spaced; footprint as runs (rules17 `runs`)
        import gzip, json, os
        src, dst = sys.argv[2], sys.argv[3]; n = int(sys.argv[sys.argv.index('--n') + 1])
        V = json.load(open(src)); seen = set(); pick = []
        for i, v in enumerate(V):
            k = (v.get('arg') if 'expspell' in src else None, tuple(sorted({c[0] for c in v['calls']})))
            if k[0] in NC and k[0] not in seen: seen.add(k[0]); pick.append(i)
        rest = [i for i in range(len(V)) if i not in set(pick)]
        step = max(1, len(rest) // max(1, n - len(pick)))
        pick = sorted(set(pick + rest[::step][:max(0, n - len(pick))]))
        out = []
        for i in pick:
            v = dict(V[i])
            for k in ('init', 'wpre', 'fin'): v[k] = rules17.runs(v[k])
            out.append(v)
        with gzip.open(dst, 'wt') as f: json.dump(out, f, separators=(',', ':'))
        print(len(out), 'vectors', os.path.getsize(dst), 'bytes')
    else: rules.main()
