#!/usr/bin/env python3
"""MM2 rules vector generators, pass 8: the town services behind event opcode 0x0E (game-rules section 17).
Usage as rules.py:  rules9.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

Each unit runs one service routine WHOLE, from its entry to its RTS, with a scripted key stream: every key wait of the routine and of
everything it calls (the service's own menu, the yes/no prompt at the door CODE+0x15D9A, the messages that wait for a key, training's
'any key', the shop's examine screen) is the one stub CODE+0x97A2, which answers from the script and records each key it handed out
(`keys` in the vector = exactly the keys consumed, in order).  Real: the yes/no prompt, the end-of-script cleanup CODE+0x171AC (its
redraw callees quiet), char_ptr, rand, the long multiply, toupper, the services' own helpers (prices, payments, spell lists, stock,
the training routine and the hall loop, the shop's buy / sell / examine).  Quiet (UI): text, windows, numbers, the character sheet
CODE+0x7F68, the text-block loaders CODE+0x9666 / 0x976E (they read a file) and the services' text setup CODE+0x1E8B0.

Units (CODE offsets of the root hunk; the selector of opcode 0x0E in brackets):
  svcinn     0x1A132 inn [1]: the sign-in prompt; yes = every member's town byte +0x0B := screen + 1, A4-31148 := screen, then the roster
             save CODE+0x339C and the roster screen CODE+0x1A1F8 (logged stubs: the front end is another round)
  svctrain   0x20988 Hall of Training [2] (the 15.4 hall loop plus its door and the key after a training)
  svctemple  0x1E2A6 temple [4]: heal, restore alignment, donate (the blessing roll), three clerical spells per town; hirelings are free
  svcguild   0x1E3E6 mage guild [5]: membership byte +0x79, four sorcerous spells per town
  svcshop    0x1C54A blacksmith [6]: four stock lists per town (the third varies with the calendar day), sell, examine
"""
import json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules4, rules8
from rules import *
from emu import Emu, A4V, HEAP, REPO, CODE_BASE
from harness import Rec

SERVICES = {'svcinn': 0x1A132, 'svctrain': 0x20988, 'svctemple': 0x1E2A6, 'svcguild': 0x1E3E6, 'svcshop': 0x1C54A}
QUIET9 = sorted(set(QUIET_UI) | set(rules8.QUIET) | {0x1E8B0, 0x05312, 0x09666, 0x0976E, 0x2249C, 0x06D32, 0x07F68, 0x220BE, 0x22480, 0x043A8,
                                                     0x05E28, 0x21EAE, 0x06D86, 0x03266, 0x0316E})
TEXTBUF = 0x3E8100          # the temple / guild write two letters into three text strings whose pointers the (quiet) text setup would fill
FALLBACK = [0x1B, 0x4E, 0x20]   # when a script runs out: ESC leaves a menu, N answers the door's prompt, Space acknowledges

def svc_emu():
    e = Emu(); R = Rec(e)
    for off in QUIET9: e.stub(off, 'q%x' % off, nargs=0, quiet=True)
    e.stub(0x0339C, 'save', nargs=0)
    e.stub(0x1A1F8, 'roster', nargs=0)
    st = {'keys': [], 'used': [], 'fb': 0}
    def key(e, sp):
        if st['keys']: v = st['keys'].pop(0)
        else: v = FALLBACK[st['fb'] % 3]; st['fb'] += 1
        st['used'].append(v)
        return v
    e.stub(0x097A2, 'key', nargs=0, quiet=True, fn=key)
    return e, R, st

def party_state(e, rnd, unit):
    """a party of 1..6 (at least one real member: an all-hireling party makes the temple index the empty slot), random records with the fields the services read set to useful values"""
    size = rnd.choice([1, 2, 3, 4, 5, 6, 6])
    idxs = setup_party(e, rnd, size)
    real = rnd.randrange(size)
    for k in range(size):
        if k != real and rnd.random() < .2: sw(e, -31082 + 2 * k, rnd.randint(24, 47))
        a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k)
        for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .5 else rnd.choice([0, 1, 5, 20, 100, 255]))
        e.w8(a + 15, rnd.choice([rnd.randint(0, 7), 1, 2, 3, 4]))
        e.w8(a + 38, rnd.choice([0, 0, 0, 0, 1, 4, 0x10, 0x40, 0x80, 0x81, 0xFF, rnd.getrandbits(8)]))
        e.w32(a + 0x66, rnd.choice([0, 5, 50, 500, 5000, 50000, 70000, rnd.randint(0, 3000), rnd.getrandbits(32), 0xFFFFFF00]))
        e.w8(a + 35, rnd.choice([0, 1, 2, 3, 5, 9, rnd.getrandbits(8)]))           # the spell-level cap the guild / temple compare with
        e.w8(a + 113, rnd.choice([0, 1, 2, 5, 10, 30, rnd.getrandbits(8)]))         # level byte the temple multiplies by
        e.w8(a + 13, rnd.randint(0, 3)); e.w8(a + 106, rnd.choice([e.r8(a + 13), e.r8(a + 13), rnd.randint(0, 3)]))
        hp = rnd.randint(0, 400); e.w16(a + 96, hp); e.w16(a + 94, rnd.choice([hp, hp, max(hp - rnd.randint(1, 50), 0), rnd.getrandbits(16)]))
        e.w8(a + 121, rnd.choice([0, 0, 0xFF, 1, 2, 4, 8, 16, rnd.getrandbits(8)]))   # guild membership bits
        if unit == 'svctrain':
            e.w8(a + 32, rnd.choice([rnd.randint(1, 30), rnd.randint(1, 255), 254, 255])); e.w8(a + 35, rnd.randint(0, 9))
            e.w8(a + 39, rnd.choice([rnd.randint(1, 30), rnd.randint(1, 140), rnd.getrandbits(8)])); e.w8(a + 30, rnd.choice([0, rnd.randint(0, 255)]))
            for h in (94, 96, 116): e.w16(a + h, rnd.choice([rnd.randint(0, 200), rnd.getrandbits(16)]))
            need = e.call(0x20796, ((a, 4),)) & 0xffffffff; cost = e.call(0x2073A, ((a, 4), k)) & 0xffff
            e.w32(a + 98, rnd.choice([need, need, (need + 1) & 0xffffffff, (need - 1) & 0xffffffff, rnd.getrandbits(32), rnd.randint(0, 5000), (need + rnd.randint(0, 100000)) & 0xffffffff]))
            e.w32(a + 102, rnd.choice([cost, cost, cost + 1, max(cost - 1, 0), rnd.randint(0, 30000), rnd.getrandbits(32)]))
    return size

def item_table(e, rnd):
    """synthetic items.dat records at A4-16126 (20 B each): the shop reads the gold word +0x12, the class mask +13, the plus-count bits through the price"""
    e.uc.mem_write(g(-16126), bytes(rnd.getrandbits(8) for _ in range(256 * 20)))
    for it in range(256):
        e.w16(g(-16126) + 20 * it + 0x12, rnd.choice([0, 1, 10, 200, 1000, 20000, 65535, rnd.randint(0, 3000)]))

def keys_for(unit, rnd, size):
    digits = [0x31 + rnd.randint(0, 6) for _ in range(3)]
    door = rnd.choice([[0x59], [0x59], [0x59], [0x79], [0x4E], [0x41, 0x59], [0x1B, 0x6E]])
    if unit == 'svcinn': return door
    if unit == 'svctrain': alpha = [0x54, 0x54, 0x74, 0x47, 0x20, 0x1B] + digits
    elif unit == 'svctemple': alpha = [0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x61, 0x63, 0x47, 0x20, 0x20, 0x48] + digits
    elif unit == 'svcguild': alpha = [0x41, 0x42, 0x43, 0x44, 0x45, 0x47, 0x61, 0x20, 0x20] + digits
    else: alpha = [0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x41, 0x42, 0x45, 0x61, 0x20, 0x20, 0x20, 0x47, 0x1B] + digits
    return door + [rnd.choice(alpha) for _ in range(rnd.randint(0, 24))] + [0x1B] * rnd.randint(1, 4)

def gen_service(unit):
    entry = SERVICES[unit]
    def gen(n, rnd):
        e, R, st = svc_emu(); out = []
        for i in range(n):
            seed = rnd.getrandbits(32)
            ks = []
            def setup(e):
                sl(e, SEED, seed)
                size = party_state(e, rnd, unit)
                sb(e, -31218, rnd.choice([0, 1, 2, 3, 4]) if unit != 'svctrain' else rnd.randint(0, 9))
                for d in (-22234, -22230, -22226): sl(e, d, TEXTBUF + 0x20 * (d + 22234))
                sw(e, -22386, rnd.choice([0xFFFF, 0xFFFF, rnd.randint(0, 5)])); sw(e, -22384, rnd.choice([0, 0, 1]))
                sb(e, -31056, rnd.choice([0, 0, 1, 4, rnd.getrandbits(8)]))
                sb(e, -31134, rnd.choice([0, 0, 0x0F, 0x1E, 0x1F, rnd.randint(0, 31)]))
                sw(e, -31158, rnd.randint(0, 9)); sw(e, -31198 + 2 * e.r16(g(-31158)), rnd.choice([0, 29, 30, 59, 180, rnd.randint(0, 400)]))
                if unit == 'svcshop':
                    item_table(e, rnd)
                    sw(e, -23098, rnd.randint(0, 5)); sw(e, -23248, rnd.randint(0, 6)); sw(e, -23096, rnd.randint(0, 1))
                    for k in range(6): sb(e, -23052 + k, rnd.getrandbits(8)); sb(e, -23064 + k, rnd.getrandbits(8)); sb(e, -23070 + k, rnd.getrandbits(8))
                ks[:] = keys_for(unit, rnd, size)
                st['keys'] = list(ks); st['used'] = []; st['fb'] = 0
            v = R.run(entry, (), setup, max_insn=20_000_000)
            out.append({'seed': seed, 'keys': list(st['used']), **v})
        return out
    return gen

UNITS9 = {u: gen_service(u) for u in SERVICES}
rules.UNITS.update(UNITS9)
if __name__ == '__main__': rules.main()
