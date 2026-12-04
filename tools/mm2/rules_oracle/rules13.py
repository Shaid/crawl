#!/usr/bin/env python3
"""MM2 rules vector generators, pass 12: the party's battle command menu (game-rules section 21).
Usage as rules.py:  rules13.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

CODE+0x119C2 is the party half of the round loop CODE+0x12A22 (`fight()` calls it for the member whose turn it is, A4-1269; the round loop units of
pass 2 had it as a logged stub).  It is run WHOLE here, from its entry to its RTS, for one member's turn with a scripted key stream, and the screen is
recorded the way passes 9 and 10 did (rules10.py / rules11.py): the graphics.library glue (Move, Draw, Text, SetAPen, SetBPen, SetDrMd) and BltBitMap
keep the 40 x 24 cell picture of the two drawing pages, and the visible page is hashed at every key the routine waits on (`pics`) and at the end (`rows`).

Keys.  The menu first polls the input port (CODE+0x22586 called from CODE+0x119FE: 0 when nothing is waiting) and only an Esc found there is taken as the
menu's key; anything else goes through the menu's key filter CODE+0x1175C, which reads with the game's key reader CODE+0x97A2 until the key is one the
member may use.  The harness answers both from one script: the poll consumes the next key only when it is Esc (else 0, nothing consumed); every other
read (0x97A2, and 0x22586 under the cursor reader CODE+0x3D8C that the spell picker's CODE+0x3E02 uses) takes the next key.  `keys` = the keys consumed
in order, `polls` = the poll results.

Real: the menu, its prompt CODE+0x11866 (which of attack / fight / shoot / cast the member may use), the key filter, the attack routine CODE+0x111DA with its
target prompt, run CODE+0x116B0, the order exchange CODE+0x20FF2 with its two picks, the battle screen's party lines CODE+0x12848 and monster list
CODE+0x129CC (P), the protection page CODE+0x133EC (P), the spell picker CODE+0x79C6 with its gates, the cast test CODE+0x13708, the cost CODE+0x6DC6, use
CODE+0x1394A with the item routines and their cast CODE+0x13AE2 (gates real), char_ptr, rand, unpack_monster, the text layer and the graphics driver.
Logged host calls (their own units elsewhere, or screens of their own): `resolve` CODE+0x11040 [damage, hits, crit] (the hit application, harnessed
in pass 2), `castCB` / `castNC` CODE+0xCFD0 / 0xCD90 [spell] (the spell dispatchers, harnessed in pass 3; the stub sets A4-31064 from the script, the
answer the dispatcher's handler would give), `view` CODE+0x907A [key] (the character sheet), `options` CODE+0x13CCE (the options screen), `imsg`
CODE+0x1374A [n] (the item-use message), `sound` CODE+0x6FB8 [id].  Quiet: the timed waits CODE+0x132E6 / 0x6798, the input flush CODE+0x22958.

Inputs are synthetic only: party records with random-letter names, monsters.dat records (names of random letters), item records.  The executable's own
strings and tables are part of the hashes, never stored.

Units:
  bcmenu    CODE+0x119C2 one member's turn: keys A B C D E F P Q R S U V and Ctrl-A, targets, spell levels / numbers, member digits, Esc, junk
"""
import json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules10, rules11
from rules import *
from emu import Emu, A4V, HEAP, REPO, CODE_BASE, DATA_BASE, WIN
from harness import Rec
from rules11 import Pages, setup_screen, TEXT_LAYER, WINREC, RP0, RP1, LETTERS, ESC

MENU = 0x119C2
POLL_SITE = 0x11A02           # return address of the menu's own poll (JSR at CODE+0x119FE)
MONREC = HEAP + 0x1000        # synthetic monsters.dat (256 x 26 B), pointer at A4-30658

class Stop(Exception): pass

# the window layer's own bytes (text layer bookkeeping, not the routine's state): the pixel and text window pools (3 x 20 B each at A4-996 and A4-914),
# the free-memory word CODE+0x54CA leaves at A4-24972 and the pop-up nesting count A4-24894
WIN_POOLS = (-996, -854)
WIN_BYTES = {-24972, -24971, -24894}

class MPages(Pages):
    def save(self, page, x0, y0, x1, y1):
        cells = self.cells[page]
        return (page, {(r, c): cells[r][c] for r in range(24) for c in range(40) if x0 <= 8 * c <= x1 and y0 <= 8 * r <= y1})
    def restore(self, saved):
        page, d = saved
        for (r, c), v in d.items(): self.cells[page][r][c] = v

def menu_emu(trace=False):
    e = Emu(); e.stub_libc()
    st = {'hn': 0, 'saved': {}, 'pg': None, 'keys': [], 'used': [], 'pics': [], 'polls': [], 'calls': [], 'outcome': [], 'fb': 0}
    def gfx(name):
        def f(e, sp):
            a = [e.r32(sp + 4 * i) for i in range(3)]
            if name == 'Text': a = [a[0], bytes(e.uc.mem_read(a[1], a[2] & 0xFFFF)), a[2]]
            if st['pg']: st['pg'].call(name, a)
        return f
    for off, name in rules10.GFX.items(): e.stub(off, name, fn=gfx(name), quiet=True)
    def blt(e, sp):
        a = [e.r32(sp + 4 * i) for i in range(8)]
        if st['pg']: st['pg'].blit(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7])
    e.stub(0x25728, 'blt', fn=blt, quiet=True)
    def fill():
        if not st['keys']:            # a script that runs out goes on with Esc (leaves a sub-prompt) and B (ends the turn), seen by the poll as well
            st['keys'].append([ESC, 0x42][st['fb'] % 2]); st['fb'] += 1
    def take():
        if st['pg']: st['pics'].append(st['pg'].digest())
        fill()
        v = st['keys'].pop(0)
        st['used'].append(v)
        if len(st['used']) > 200: raise Stop('runaway')
        return v
    def raw(e, sp):
        if e.last_ret == CODE_BASE + POLL_SITE:
            v = 0
            fill()
            if st['keys'][0] == ESC: v = st['keys'].pop(0); st['used'].append(v)
            st['polls'].append(v)
            return v
        return take()
    e.stub(0x22586, 'raw', fn=raw, quiet=True)
    e.stub(0x097A2, 'key', fn=lambda e, sp: take(), quiet=True)
    def log(name, n=0, f=None):
        def h(e, sp):
            args = [e.r16(sp + 2 * i) for i in range(n)]
            if f: args = f(e, sp)
            st['calls'].append([name, args])
        return h
    e.stub(0x11040, 'resolve', fn=log('resolve', f=lambda e, sp: [e.r16(g(-3852)), e.r8(g(-24113)), e.r8(g(-24106))]), quiet=True)
    def disp(name):
        def h(e, sp):
            spell = e.r16(sp)
            ok = st['outcome'].pop(0) if st['outcome'] else 1
            e.w8(g(-31064), ok)
            st['calls'].append([name, [spell, ok]])
        return h
    e.stub(0x0CFD0, 'castCB', fn=disp('castCB'), quiet=True)
    e.stub(0x0CD90, 'castNC', fn=disp('castNC'), quiet=True)
    e.stub(0x0907A, 'view', fn=log('view', 1), quiet=True)
    e.stub(0x13CCE, 'options', fn=log('options'), quiet=True)
    e.stub(0x1374A, 'imsg', fn=log('imsg', 1), quiet=True)
    e.stub(0x06FB8, 'sound', fn=log('sound', 1), quiet=True)
    # the pop-up windows (CODE+0x21A24 open, 0x21AFC close) save the screen under them through driver commands 0x0B / 0x0C (CODE+0x2303A / 0x231F6):
    # modelled as a copy of the covered cells of the page being drawn on, put back on close; the handle is a counter (it is stored in the window record)
    def save_under(e, sp):
        x0, y0, x1, y1 = (e.r16(sp + 2 + 2 * i) for i in range(4))
        st['hn'] += 1; h = 0x3E0000 + 0x40 * st['hn']
        if st['pg']: st['saved'][h] = st['pg'].save(1 if e.r32(g(-1148)) == RP1 else 0, x0, y0, x1, y1)
        st['calls'].append(['save', [x0, y0, x1, y1]])
        return h
    def put_back(e, sp):
        h = e.r32(sp + 2)
        if st['pg'] and h in st['saved']: st['pg'].restore(st['saved'].pop(h))
        st['calls'].append(['restore', []])
        return 0
    e.stub(0x2303A, 'save', fn=save_under, quiet=True)
    e.stub(0x231F6, 'restore', fn=put_back, quiet=True)
    e.stub(0x25526, 'availmem', fn=lambda e, sp: 0x80000, quiet=True)   # exec AvailMem (the pop-up window's memory check CODE+0x54CA): plenty
    for off in (0x132E6, 0x06798, 0x22958, 0x22B4A, 0x22B7A, 0x22E3A, 0x23ED2, 0x25470, 0x23EAA, 0x257A8, 0x25842):
        e.stub(off, 'q%x' % off, quiet=True)
    if trace:
        seen = st.setdefault('seen', set())
        from unicorn import UC_HOOK_CODE
        def hk(uc, a, s, d):
            b = bytes(uc.mem_read(a, 4))
            if b[:2] == b'\x4e\x55': seen.add(a - CODE_BASE)    # LINK A5: a function entry
        e.uc.hook_add(UC_HOOK_CODE, hk, begin=CODE_BASE, end=CODE_BASE + 0x2593C)
    return e, st

def word(rnd, n): return bytes(rnd.choice(LETTERS) for _ in range(n))

def battle_state(e, rnd):
    """a coherent battle: a party of 1..8 (records random, the fields the menu reads in range), 1..14 monsters with synthetic records, the round's bytes"""
    recs = bytearray(rnd.getrandbits(8) for _ in range(256 * 26))
    for k in range(256):
        n = rnd.choice([3, 6, 10, 14, rnd.randint(1, 14)])
        nm = word(rnd, n) + b' ' * (14 - n)
        if rnd.random() < .2: nm = word(rnd, n) + b'\0' * (14 - n)
        recs[26 * k:26 * k + 14] = nm
    e.uc.mem_write(MONREC, bytes(recs)); sl(e, P_MONBUF, MONREC)
    size = rnd.choice([1, 2, 3, 4, 5, 6, 6, 6, 7, 8])
    idxs = setup_party(e, rnd, size)
    sb(e, -31065, size); sw(e, -31066, size)
    for i in range(size):
        a = g(-10814) + 130 * idxs[i]
        for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .5 else rnd.choice([0, 1, 5, 20, 100, 255]))
        nm = word(rnd, rnd.choice([1, 5, 10, rnd.randint(1, 10)])); e.uc.mem_write(a, nm + b'\0' * (11 - len(nm)))
        e.w8(a + 15, rnd.randint(0, 7))
        e.w8(a + 38, rnd.choice([0, 0, 0, 0, 1, 2, 4, 0x10, 0x40, 0x81, rnd.getrandbits(8)]))
        e.w8(a + 78, rnd.choice([0, 0, rnd.randint(1, 30)])); e.w8(a + 114, rnd.choice([0, 0, rnd.randint(1, 9), rnd.getrandbits(8)]))
        e.w16(a + 88, rnd.choice([0, 0, rnd.randint(1, 50), rnd.getrandbits(16)])); e.w16(a + 94, rnd.choice([0, 5, 99, 100, 999, 1000, rnd.getrandbits(16)]))
        e.w16(a + 92, rnd.choice([0, rnd.randint(0, 30), rnd.getrandbits(16)]))
        e.w8(a + 113, rnd.choice([rnd.randint(1, 20), rnd.randint(1, 60), rnd.getrandbits(8)]))
        for f in (0x3a, 0x28): e.uc.mem_write(a + f, bytes(rnd.choice([0, 0, rnd.randint(1, 255)]) for _ in range(6)))
        for f in (0x51, 0x52, 0x53, 0x54, 0x55, 0x56): e.w8(a + f, rnd.choice([0, 0xFF, rnd.getrandbits(8)]))
    me = rnd.randrange(size); sb(e, -1269, me)
    a = g(-10814) + 130 * idxs[me]
    if rnd.random() < .6:                                                   # often a caster who can cast: spell level, SP, gems, a known spell
        e.w8(a + 15, rnd.choice([1, 2, 3, 4, 4, 3])); e.w8(a + 38, rnd.choice([0, 0, 0, 2]))
        e.w8(a + 114, rnd.choice([1, 2, 3, rnd.randint(1, 9)])); e.w16(a + 88, rnd.choice([50, 200, 999, rnd.randint(0, 30)]))
        e.w16(a + 92, rnd.choice([10, 50, 0, rnd.randint(0, 20)]))
        for f in range(0x51, 0x57): e.w8(a + f, rnd.choice([0xFF, 0xFF, rnd.getrandbits(8), 0]))
    if rnd.random() < .3: e.w8(a + 38, rnd.choice([0x10, 0x40, 0x81, 0xFF, 0x0F]))   # cannot act: the routine returns at once
    for k in range(8): sb(e, -24128 + k, rnd.randint(0, 3))
    mc = rnd.choice([1, 1, 2, rnd.randint(1, 10), rnd.randint(1, 10), rnd.randint(10, 14)])
    sb(e, -30654, mc); sb(e, -1316, rnd.choice([1, rnd.randint(1, min(mc, 10)), rnd.randint(0, 11)]))
    sb(e, -24141, rnd.choice([size, rnd.randint(0, size), 3, rnd.randint(0, 8)]))
    for k in range(11):
        sb(e, -4574 + k, rnd.getrandbits(8)); sb(e, -1305 + k, rnd.choice([0, 0, 0, 0x01, 0x10, 0x40, rnd.getrandbits(8)]))
        sw(e, -1338 + 2 * k, rnd.choice([rnd.randint(1, 200), rnd.getrandbits(16)]))
        sb(e, -1294 + k, rnd.getrandbits(8)); sb(e, -1283 + k, rnd.getrandbits(8))
    for d in range(-4562, -4562 + 0x38): sb(e, d, rnd.getrandbits(8))
    sb(e, -31154, 2)                                                        # the battle mode
    for d in (-31133, -31129, -31141, -31146, -31145, -31147, -31144, -31143, -31142): sb(e, d, rnd.choice([0, 0, rnd.randint(1, 30), rnd.getrandbits(8)]))
    sb(e, -31202, rnd.choice([0, 1])); sb(e, -31210, rnd.choice([0, 0, 1])); sb(e, -31149, rnd.randint(0, 8))
    for k in range(32): sb(e, -22010 + k, rnd.choice([0, 0, 0xff, rnd.getrandbits(8)]))       # the map's no-magic bits the location gate reads
    sb(e, -31217, rnd.randint(0, 15)); sb(e, -31216, rnd.randint(0, 15))
    # items: synthetic records with letter names (the use routine and the item pages read them)
    it = bytearray(rnd.getrandbits(8) for _ in range(256 * 20))
    for k in range(256):
        n = rnd.randint(1, 12); it[20 * k:20 * k + 13] = word(rnd, n) + b'\0' * (13 - n)
    e.uc.mem_write(g(-16126), bytes(it))
    # spells.dat: two bytes per spell (gems / SP code, location flags)
    for i in range(96): e.w8(g(-11006) + 2 * i, rnd.choice([0, 0, 0x01, 0x05, 0x40, 0x41, 0x80, 0xC0, rnd.getrandbits(8)])); e.w8(g(-11006) + 2 * i + 1, rnd.choice([0, 0, 0, 0x80, rnd.getrandbits(8)]))
    e.w16(a + 0x5C, rnd.choice([0, 5, 100, 1000, rnd.getrandbits(16)]))
    return idxs, me

def menu_keys(rnd):
    ks = []
    targets = lambda: [rnd.choice([0x41, 0x42, 0x43, 0x44, 0x4A, 0x61, ESC, 0x31, rnd.randint(0x41, 0x4B)])]
    for _ in range(rnd.randint(1, 6)):
        r = rnd.random()
        if r < .14: ks += [rnd.choice([0x41, 0x61, 0x01])]
        elif r < .26: ks += [rnd.choice([0x46, 0x53, 0x66, 0x73])] + targets()
        elif r < .42:
            ks += [rnd.choice([0x43, 0x63]), rnd.choice([0x31, 0x32, 0x33, rnd.randint(0x31, 0x39), ESC])]
            ks += [rnd.choice([0x31, 0x32, 0x33, rnd.randint(0x31, 0x37), ESC])] + [rnd.choice([0x31, 0x32, 0x41, 0x59, ESC]) for _ in range(rnd.randint(0, 2))]
        elif r < .50: ks += [0x45, rnd.choice([0x31, 0x32, 0x33, ESC, rnd.randint(0x31, 0x38)]), rnd.choice([0x31, 0x32, 0x34, ESC, rnd.randint(0x31, 0x38)])]
        elif r < .58: ks += [0x55, rnd.choice([0x41, 0x42, 0x46, 0x31, 0x36, ESC, 0x47]), rnd.choice([0x41, 0x31, ESC, 0x20])]
        elif r < .64: ks += [0x50, rnd.choice([0x20, 0x41, ESC]), ESC]
        elif r < .70: ks += [rnd.choice([0x51, 0x56, 0x44])]
        elif r < .78: ks += [0x52]
        elif r < .84: ks += [ESC]
        elif r < .90: ks += [0x42]
        else: ks += [rnd.choice([0x47, 0x5A, 0x30, 0x20, 0x0D, rnd.randint(0x20, 0x7A)])]
    return ks + [0x42]

def gen_bcmenu(n, rnd, trace=False):
    e, st = menu_emu(trace)
    out = []
    for i in range(n):
        seed = rnd.getrandbits(32); ks = menu_keys(rnd)
        outcome = [rnd.choice([0, 1, 1]) for _ in range(4)]
        info = {}
        def setup(e):
            e.reset(); e.heap = 0x400000
            setup_screen(e)
            idxs, me = battle_state(e, rnd)
            assert e.r8(g(-31207)) == 0
            sl(e, SEED, seed)
            st['keys'] = list(ks); st['used'] = []; st['pics'] = []; st['polls'] = []; st['calls'] = []; st['fb'] = 0; st['outcome'] = list(outcome)
            st['pg'] = MPages(e); st['hn'] = 0; st['saved'] = {}
        R = Rec(e)
        ext = {}
        def go():
            try: return e.call(MENU, (), max_insn=30_000_000)
            except Stop as s: ext['stop'] = str(s); return 0
            except RuntimeError as x:
                if isinstance(x.__context__, Stop): ext['stop'] = 'runaway'; return 0
                raise
        v = R.run(0, (), setup, call_fn=go)
        keep = lambda a: (DATA_BASE <= a < DATA_BASE + WIN and (a - A4V) not in TEXT_LAYER and not (WIN_POOLS[0] <= a - A4V < WIN_POOLS[1])
                          and (a - A4V) not in WIN_BYTES) or MONREC <= a < MONREC + 256 * 26
        for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
        v['wset'] = [a for a in v['wset'] if keep(a)]
        rec = {'seed': seed, 'keys': list(st['used']), 'polls': list(st['polls']), 'outcome': outcome[:len([c for c in st['calls'] if c[0] in ('castCB', 'castNC')])],
               'pics': list(st['pics']), 'rows': st['pg'].rows(), **v, 'calls': list(st['calls']), 'synthetic': True}
        if 'stop' in ext: rec['stop'] = ext['stop']
        out.append(rec)
        st['pg'] = None
    if trace: print(sorted('%05x' % a for a in st['seen']))
    return out

UNITS13 = {'bcmenu': gen_bcmenu}
rules.UNITS.update(UNITS13)
if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'trace':
        r = gen_bcmenu(int(sys.argv[2]), random.Random(5), trace=True)
        import collections
        print(collections.Counter(tuple(c[0] for c in v['calls']) for v in r).most_common(20))
        print(sum('stop' in v for v in r), 'stopped')
    elif len(sys.argv) > 1 and sys.argv[1] == 'cover':
        # rules13.py cover generated/bcmenu.json vectors/bcmenu.json.gz --n N: mark one vector per host call kind, menu key, poll and cast outcome as 'keep'
        # (the rare branches), then rules.py's subset (synthetic only)
        a = sys.argv[2:]
        data = json.load(open(a[0])); seen = set()
        for d in data:
            feats = {('call', c[0]) for c in d['calls']} | {('key', k) for k in d['keys'] if k < 0x60} | {('poll', p) for p in d['polls']} | {('ok', o) for o in d['outcome'][:1]}
            if feats - seen: d['keep'] = True; seen |= feats
        json.dump(data, open(a[0], 'w'), separators=(',', ':'))
        sys.argv = [sys.argv[0], 'subset', a[0], a[1], '--n', a[a.index('--n') + 1], '--synthetic']
        rules.main()
    else: rules.main()
