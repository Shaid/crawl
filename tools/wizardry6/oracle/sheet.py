"""Wizardry 6 (Amiga) pass-27 / 28 oracle: the options menu's REVIEW, state 0x11: LAB_1294 (CODE+0x30b50) with the character sheet LAB_14FE run whole as
the game's own code under Unicorn on the play screen of screen4.py.

Run for real: LAB_1294, LAB_14FE, the sheet's drawing (LAB_1446, frame LAB_12C1, left side LAB_12E4 with LAB_12CF / LAB_12DB / LAB_12E0, right
column LAB_1519), the command list LAB_1298, the input wait LAB_13F7, the picks LAB_1402 / LAB_1316, EQUIP LAB_15F5 whole, TRADE LAB_1453 with the
number line LAB_1451 / LAB_1447, EXAMINE LAB_1538, the bag LAB_1331, COMBINE LAB_1479, DROP LAB_1305; (pass 28) SPELL LAB_13F0 with its pick
LAB_139E, the blink LAB_13F4 and the effects LAB_1359 (identify through LAB_1538), USE LAB_142C with its text pages LAB_1424 / LAB_141D.

Stubs (logged): the timed delay LAB_005E, the input flush LAB_0170, the key queue
(as screen4.py; a blocking read asks the agent too).

Synthetic in every vector: the party records (all fields the sheet reads), the item records, the stack-kind table A4-31716, the realm pens
A4-31916, the merge recipes A4-30570; committed synthetic runs also carry fonts, portraits, status tables, message text and the armour-class
opening string at CODE+0x393f2. --retail keeps the user's fonts, portraits, status tables, messages and string (hashes only). EQUIP reads the
user's class tables in the game and in the port, so those vectors need the user's Bane. Party records are compared as hashes.
Pass 28 adds, synthetic in every synthetic vector: the spell table A4-31698, the page pen A4-31918, the party effect words, the level and its
flag bytes, the items' use and identification fields; retail keeps the user's spell table and pen. --magic aims the runs at SPELL and USE.

Pass 29 runs the skill pages LAB_143E and the edit menu LAB_14F6 for real too (no stubs left below the sheet), and with --levels runs state 0x16,
the level-up screens LAB_1705 (LoadRecord's section 0 = the vector's XP thresholds; synthetic runs overwrite the profession, race, class and
skill-page strings in CODE with the vector's).

Usage: sheet.py OUT.json [--n N] [--seed S] [--retail] [--keep K] [--magic] [--levels] [--train] [--sub OUT2.json --subn K] [--fx SPELL,...]
"""
import base64, hashlib, json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_A5, UC_M68K_REG_D0   # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
import npc_trade as NT                              # noqa: E402
import equip as EQ                                  # noqa: E402

AC_AT = 0x393f2
# pass 29: the switch sites (CODE offsets of their CMP.L) whose cases name the sheet's own class tables: LAB_149A (profession requirements),
# LAB_14C3 (race limits), LAB_14B0 (class minimums), LAB_165C (skill pages, four strings per class)
SW_PROF, SW_RACE, SW_CLASS, SW_SKILL = 0x37c20, 0x37f9a, 0x37dfa, 0x3cfdc
SKILL_LEN = (10, 7, 5, 8)


def string_layout():
    """where the strings are: {name: [(offset, length)]} per case (read from the user's Bane: offsets only)"""
    return {'prof': [[(EQ.case_operands(t)[0][0], 7)] for t in EQ.switch_targets(SW_PROF)],
            'raceLim': [[(EQ.case_operands(t)[0][0], 7)] for t in EQ.switch_targets(SW_RACE)],
            'classMin': [[(EQ.case_operands(t)[0][0], 7)] for t in EQ.switch_targets(SW_CLASS)],
            'skillAvail': [list(zip(reversed(EQ.case_operands(t)[0]), SKILL_LEN)) for t in EQ.switch_targets(SW_SKILL)]}


def synth_strings(r):
    L = string_layout()
    one = lambda k, n: ''.join(r.choice('11100' if k == 'skillAvail' else 'ABCDEFGHIJKLMNOPQRS' if k == 'raceLim' else 'AAABCDEFGHIJKL') for _ in range(n))
    return {k: [[one(k, n) for _, n in case] for case in cases] for k, cases in L.items()}


def write_strings(e, t):
    L = string_layout()
    for k, cases in L.items():
        for case, strs in zip(cases, t[k]):
            for (o, _), x in zip(case, strs): e.uc.mem_write(e.code(o), x.encode('latin1'))
    e.uc.ctl_flush_tb()
GLOBALS = (-18610, -18608, -15304, -15302, -9066, -15306, -10596, -18598, -9760)
EFFECTS = (-18138, 12)                      # the party effect words (levitation A4-18136 among them)
FLAGS = (-18290, -30310, 140)               # the two flag tables, levels 0..13
SPELLN = 82
FX_SPELLS = (10, 15, 26, 30, 38, 41, 46, 51, 53, 54, 57, 64, 68, 70, 73, 77, 80, 81)
ROW_ITEMS = (0x18b, 0x193, 0x184)           # the ids LAB_142C tests
MEMBER_SPELLS = (10, 15, 26, 46, 51, 57, 64, 77)   # their effect takes A4-9760: without a pick it is whatever was left there (a garbage record)
PLACES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 38, 51, 52, 53, 54, 55, 56, 57, 58, 59, 89, 90, 98]
LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'


def sha(b): return hashlib.sha256(bytes(b)).hexdigest()[:16]


def run(v, files, agent):
    from screen4 import setup4, Abort
    from screen import FLUSH

    def emu(f, msgs):
        base = NT.emu_class()

        class E(base):
            def _hit(self, uc, a, size, ud):      # LAB_008A tests the pointer before the key poll: no click, nothing to put
                if self.pending and 'c' in self.pending[0]: super()._hit(uc, a, size, ud)

            def _keyready(self, e, ap):
                # LAB_1581: after a click has ended the examine's loop its key poll still runs once; nothing is waiting then
                if getattr(self, 'closing', False): self.closing = False; return 0
                return super()._keyready(e, ap)

            def _getkey(self, e, ap):
                if not self.pending: self._need()
                return super()._getkey(e, ap)

            def _load(self, e, ap):               # LoadRecord: section 0 = a class's XP thresholds (pass 29: the level-up screens)
                cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
                if cat == 0:
                    self.uc.mem_write(dest, struct.pack('>16i', *v['xp'][idx]))
                    return 0
                return super()._load(e, ap)
        return E(f, msgs, picks=False)
    e = setup4(v, files, emu=emu)
    e.call(FLUSH)
    e.log = []
    e.items = {int(k): bytes.fromhex(x) for k, x in v['items'].items()}
    if v.get('spells') is not None: e.uc.mem_write(e.a4(-31698), bytes.fromhex(v['spells']))
    if v.get('pagePen') is not None: e.w16(e.a4(-31918), v['pagePen'])
    for k, w in enumerate(v['effects']): e.w16(e.a4(EFFECTS[0]) + 2 * k, w)
    e.w16(e.a4(-18340), v['level']); e.w16(e.a4(-9760), v['target'])
    for at, key in zip(FLAGS, ('trans', 'pers')): e.uc.mem_write(e.a4(at), bytes.fromhex(v[key]))
    install_cfunc(e, c_off('LAB_005E'), lambda e_, ap: e.log.append(['delay', e.r16(ap)]) and 0)
    install_cfunc(e, c_off('LAB_0170'), lambda e_, ap: 0)
    e.uc.mem_write(e.a4(-31716), bytes(v['stack']))
    for k, w in enumerate(v['pens']): e.w16(e.a4(-31916) + 2 * k, w)
    for k, w in enumerate(v['recipes']): e.w16(e.a4(-30570) + 2 * k, w)
    if v.get('eq') is not None:      # synthetic class tables into the switch operands LAB_15BC reads
        lay = EQ.table_layout()
        put = lambda o, b: e.uc.mem_write(e.code(o), bytes(b))
        t = v['eq']
        for (d, l), ls, ds in zip(lay['resist'], t['letters'], t['digits']):
            put(l, ls.encode('latin1')); put(d, ds.encode('latin1'))
        for imms, vals in zip(lay['swing'], t['swing']):
            for o, x in zip(reversed(imms), vals): put(o, struct.pack('>h', x))
        e.uc.ctl_flush_tb()
    if v.get('ac') is not None: e.uc.mem_write(e.code(AC_AT), bytes.fromhex(v['ac']))
    if v.get('strings') is not None: write_strings(e, v['strings'])
    e.w16(e.a4(-18604), v['dly'])
    R = [(k, c_off(a), c_off(b)) for k, a, b in (('menu', 'LAB_1298', 'LAB_12A9'), ('item', 'LAB_1316', 'LAB_1331'), ('who', 'LAB_1402', 'LAB_141D'),
                                                 ('spell', 'LAB_139E', 'LAB_13E1'),
                                                 ('equip', 'LAB_15F5', 'LAB_162F'), ('portrait', 'LAB_14E8', 'LAB_14F4'),
                                                 ('spend', 'LAB_1645', 'LAB_165C'))]
    e.ctx = ('?',)

    def at_input(uc, a_, s_, u_):
        ret = e.r32(uc.reg_read(UC_M68K_REG_A7)) - e.code(0)
        k = next((k for k, lo, hi in R if lo <= ret < hi), '?')
        a5 = uc.reg_read(UC_M68K_REG_A5)
        e.ctx = (k, a5)

    def hook(name, fn):
        a = e.code(c_off(name)); e.uc.hook_add(UC_HOOK_CODE, fn, begin=a, end=a)
    cases = set()                       # coverage only (not compared): which paths of SPELL / USE a run took
    def arg(uc, k): return e.r16(uc.reg_read(UC_M68K_REG_A7) + k)
    hook('LAB_1359', lambda uc, a_, s_, u_: cases.add('effect%d' % arg(uc, 6)))
    hook('LAB_13F0', lambda uc, a_, s_, u_: cases.add('cast%d' % arg(uc, 14)))
    hook('LAB_142C', lambda uc, a_, s_, u_: cases.add('use'))
    hook('LAB_1437', lambda uc, a_, s_, u_: cases.add('usekind%d' % (uc.reg_read(UC_M68K_REG_D0) & 0xff)))
    hook('LAB_143A', lambda uc, a_, s_, u_: cases.add('usekind0'))
    hook('LAB_1569', lambda uc, a_, s_, u_: cases.add('identify'))
    hook('LAB_157E', lambda uc, a_, s_, u_: cases.add('identifyfail'))
    hook('LAB_1425', lambda uc, a_, s_, u_: cases.add('pages'))
    hook('LAB_1427', lambda uc, a_, s_, u_: cases.add('page'))
    hook('LAB_142F', lambda uc, a_, s_, u_: cases.add('learned'))
    for nm, tag in (('LAB_143E', 'skills'), ('LAB_14F4', 'rename'), ('LAB_14E8', 'portrait'), ('LAB_14D3', 'profession'), ('LAB_16F9', 'levelup'),
                    ('LAB_16A4', 'spend'), ('LAB_13E1', 'levelspell'), ('LAB_13EA', 'levelspellpick'), ('LAB_16E6', 'realmgain')):
        hook(nm, lambda uc, a_, s_, u_, t=tag: cases.add(t))
    hook('LAB_14D8', lambda uc, a_, s_, u_: cases.add('changed'))
    hook('LAB_13F7', at_input)
    hook('LAB_1448', lambda uc, a_, s_, u_: setattr(e, 'ctx', ('line', 0)))
    hook('LAB_1580', lambda uc, a_, s_, u_: setattr(e, 'ctx', ('press', 0)))
    hook('LAB_1581', lambda uc, a_, s_, u_: setattr(e, 'closing', e.r16(uc.reg_read(UC_M68K_REG_A5) - 172) == 0))
    hook('LAB_141E', lambda uc, a_, s_, u_: setattr(e, 'ctx', ('press', 0)))          # the page's key wait
    hook('LAB_141F', lambda uc, a_, s_, u_: setattr(e, 'closing', e.r16(uc.reg_read(UC_M68K_REG_A5) - 2) == 0))
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), v.get('state', 0x11)); e.w16(e.a4(-18608), v['state2']); e.w16(e.a4(-15304), v['member']); e.w16(e.a4(-15302), 0x7777)
    e.w16(e.a4(-10596), 0x1234)
    e.set_rng(v['rng'])
    e.agent = agent
    try:
        e.call(c_off('LAB_1294'), [], max_insn=1_500_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    e.call(FLUSH)
    P = lambda i: e.a4(-17922) + i * 0x1b0
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': [x for x in e.log if x[0] != 'read'],
            'partyOut': [sha(e.uc.mem_read(P(i), 0x1b0)) for i in range(len(v['party']))],
            'globals': [e.r16(e.a4(d)) for d in GLOBALS],
            'effectsOut': [e.r16(e.a4(EFFECTS[0]) + 2 * k) for k in range(EFFECTS[1])],
            'flagsOut': [sha(e.uc.mem_read(e.a4(at), FLAGS[2])) for at in FLAGS[:2]], 'cases': sorted(cases)}


def subset(path, out, n):
    """the committed subset: the vectors that cover the most, written to `path`"""
    import camp
    camp.features = features
    V = camp.pick_rich(out['vectors'], n) if len(out['vectors']) > n else out['vectors']
    json.dump(dict(out, vectors=V), open(path, 'w'), separators=(',', ':'))


def make_agent(r, v):
    st = {'queue': [], 'n': 0}
    keys = v['keys']
    focus = v['focus']

    def K(i): return {'k': keys[i]}

    def click(reg): x0, y0, x1, y1 = reg; return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}

    def agent(e, w):
        if st['queue']: return st['queue'].pop(0)
        ctx, a5 = e.ctx
        regs = w['regions']
        st['n'] += 1
        lvl = v.get('state') == 0x16
        tired = st['n'] > (40 if v.get('magic') else 45)
        mouse = e.r16(e.a4(-18598)) == 1
        if st['n'] > (400 if lvl else 120): e.abort = 'long run'; e.uc.emu_stop(); return K(5)
        if ctx == 'spend':       # LAB_1645: remove, add, up, down, done (the next page); the screens end when the points are spent
            busy = st['n'] < 60
            act = r.choice(['add'] * (8 if busy else 14) + ['down'] * 4 + ['up'] * 2 + ['done'] * 2 + ['remove'])
            if mouse and regs:
                if r.random() < 0.02: return {'c': [r.randrange(320), r.randrange(200)]}
                return click(regs[{'remove': 0, 'add': 1, 'up': 2, 'down': 3, 'done': 4}[act]])
            return K({'remove': 1, 'up': 2, 'add': 3, 'down': 4, 'done': 5}[act])
        if ctx == 'portrait':
            act = 5 if tired else r.choice([1, 1, 3, 3, 3, 5])
            if mouse and regs:
                if r.random() < 0.03: return {'c': [r.randrange(320), r.randrange(200)]}
                return click(regs[{1: 0, 3: 1, 5: 2}[act]])
            return K(act if r.random() < 0.9 else r.choice([0, 2, 4]))
        if ctx == 'spell' and lvl:       # the level-up pick has to end with a spell: move about, then confirm
            if mouse and regs:
                if len(regs) == 7: c_ = click(regs[r.randrange(6)]); st['queue'] = [c_]; return c_
                if len(regs) == 10: return click(regs[r.choice([9] * 6 + [8, 8, 7, r.randrange(6), 6])])
                return click(regs[0])
            return K(r.choice([1, 2, 3, 3, 4, 4, 5, 5, 5, 5]))
        if ctx == 'spell':
            if tired:
                if mouse: return click(regs[6] if len(regs) > 6 else regs[-1])
                st['queue'] = [K(x) for x in (1, 1, 1, 1, 1, 1, 1, 3, 3)] + [K(5)]
                return st['queue'].pop(0)
            if mouse:
                if not regs: return K(5)
                last = st.get('last')
                if len(regs) != 10 and last in regs and r.random() < 0.7: return click(last)                     # a second click takes it
                if len(regs) != 10:
                    st['last'] = regs[r.randrange(6)] if len(regs) == 7 else regs[r.randrange(len(regs))]
                    return click(st['last'])
                if len(regs) == 7: return click(regs[r.randrange(6)] if r.random() < 0.95 else regs[6])          # the realm
                if len(regs) == 10: return click(regs[r.choice([9] * 8 + [7, 8, 8, 0, 1, 2, 3, 4, 5, 6])])       # the list
                return click(regs[r.randrange(len(regs))])                                                       # the power
            pool = [4, 4, 4, 3, 3, 2, 1, 5, 5, 5, 5, 5]
            return K(r.choice(pool))
        if ctx == 'line':
            q = [{'k': r.choice([0x30, 0x31, 0x31, 0x32, 0x39, 0x35, 0x41, 8, 0x61, 0x7a, 0x20, 0x51])} for _ in range(r.choice([0, 1, 1, 2, 3, 4, 9]))]
            st['queue'] = q + [{'k': 13}]
            return st['queue'].pop(0)
        if ctx == 'press':
            if mouse and r.random() < 0.5: return {'c': [r.randrange(320), r.randrange(200)]}
            return {'k': r.choice([13, 13, 13, 0x41, keys[5] if keys[5] == 13 else 13])}
        if mouse and not tired and r.random() < 0.04: return {'c': [r.randrange(320), r.randrange(200)]}
        if not tired and r.random() < 0.02: return {'k': 0x7f}
        if ctx == 'menu':
            msg = e.r16(a5 + 12)
            if msg in (301, 600, 650, 119):       # the command list, the skill pages, the edit menu, the professions
                fp = e.r32(a5 + 14)
                flags = []
                while len(flags) < 16 and e.r16(fp + 2 * len(flags)) != 0xffff: flags.append(e.r16(fp + 2 * len(flags)))
                shown = [i for i, x in enumerate(flags) if x == 1]
                rows = e.r16(a5 + 24)
                if msg == 301:
                    if tired: t = 11
                    else: t = r.choice([x for x in focus if x in shown] or [11])
                else:
                    stay = [x for x in shown if x != {600: 4, 650: 4, 119: 0}[msg]]
                    out = shown[-1] if msg != 119 else 0
                    t = out if tired or not stay or r.random() < {600: 0.3, 650: 0.3, 119: 0.15}[msg] else r.choice(stay)
                pos = shown.index(t)
                if mouse: return click(regs[pos])
                sel = e.r16(a5 + 28)
                q = [K(3)] * max(0, pos // rows - sel // rows) + [K(1)] * max(0, sel // rows - pos // rows)
                q += [K(2)] * max(0, sel % rows - pos % rows) + [K(4)] * max(0, pos % rows - sel % rows)
                st['queue'] = q + [K(5)]
                return st['queue'].pop(0)
            if tired:
                if mouse: return click(regs[-1])
                st['queue'] = [K(3), K(3), K(3), K(4), K(5)]
                return st['queue'].pop(0)
            if mouse: return click(regs[r.randrange(len(regs))])
            st['queue'] = [K(r.choice([1, 2, 3, 3, 4, 4])) for _ in range(r.randrange(0, 4))] + [K(5)]
            return st['queue'].pop(0)
        if ctx in ('item', 'who', 'equip'):
            if mouse and regs:
                if tired: return click(regs[-1])
                if len(regs) > 1 and r.random() < 0.85: return click(regs[r.randrange(len(regs) - 1)])
                return click(regs[-1])
            if tired: st['queue'] = [K(5)]
            else:
                pool = [1, 2, 3, 3, 4, 4, 4] if ctx == 'who' else [4, 4, 4, 2]
                st['queue'] = [K(r.choice(pool)) for _ in range(r.choice([0, 1, 1, 2, 2, 3, 5]))] + [K(5)]
            return st['queue'].pop(0)
        e.abort = 'unknown wait'; e.uc.emu_stop()
        return K(5)
    return agent


def item_record(r, ident, kind):
    b = bytearray(NT.item_record(r, ident))
    b[20:24] = struct.pack('>HBB', r.choice([0, 1, 3, r.randrange(30)]), r.choice([0, 1, 2]), r.choice([1, 4, 6]))
    b[30:32] = struct.pack('>h', r.choice([0, 1, 10, 45, r.randrange(400)]))
    for k in range(33, 46): b[k] = r.choice([0, 0, 1, 5, 20, 250])
    b[54:59] = bytes(r.choice([0xff, 0xff, 0xff, r.randrange(256)]) for _ in range(5))
    b[59] = r.choice([0, 4, 8, 12, r.randrange(256)])
    b[60] = kind
    b[61] = r.choice(PLACES)
    for k in (62, 63): b[k] = r.randrange(20)
    b[66] = r.choice([0, 0, 1, 3]); b[67] = r.choice([0, 0, 1, 2])
    b[68] = r.choice([0, 0, 0, 1, 4, 8, 9, 10, 11, 12, 13])
    b[70] = r.choice([0, 1, 2, 5, 0xff, 0xfd]); b[71] = r.choice([0, 1, 2, 0xff, 0xfe])
    return bytes(b)


ONLY = []      # --fx a,b,c: every item of a --magic run casts one of these spells, and they are what members know (aimed runs)


def magic_item(r, b):
    """the fields USE and identification read"""
    b = bytearray(b)
    kind = r.choice([0, 0, 0, 0, 1, 2, 3, 3, 3, 4, 4, 5, 6, 7])
    b[69] = kind
    b[18:20] = struct.pack('>H', 0x3000 + 16 * r.randrange(6))
    b[24:26] = struct.pack('>h', r.choice([3, 3, 3, r.randrange(14)]))
    b[26], b[27] = r.randrange(80), r.randrange(80)
    spell = r.choice(FX_SPELLS) if r.random() < 0.8 else r.randrange(SPELLN)
    if ONLY: spell, b[69] = r.choice(ONLY), 0
    b[28:30] = struct.pack('>h', 0 if r.random() < 0.2 else r.randrange(1, 7) * 256 + spell)
    for k in range(33, 45): b[k] = r.choice([0, 1, 5, 20, 120, 250])
    for k in range(46, 54): b[k] = r.choice([0, 0, 0, 1, 3])
    b[62] = r.choice([0, 1, 2, 3, 5, 8, 14, 19, 200])
    b[63] = r.choice([0, 1, 7, 34, 99, 255])
    b[66] = r.choice([0, 0, 1, 3, 5]); b[67] = r.choice([0, 0, 1, 3, 5])
    b[68] = r.choice([0, 0, 4, 25, 77, 200])
    b[71] = r.choice([0, 1, 2, 5, 0xff, 0xfd])
    return bytes(b)


def spell_table(r):
    t = bytearray()
    for k in range(SPELLN):
        t += bytes([r.randrange(6), r.choice([1, 1, 1, 2, 3, 5, 7]), r.choice([1, 2, 3, 5, 9]), r.randrange(256),
                    1 if k in MEMBER_SPELLS else r.choice([0, 0, 1, 1, 2]), r.randrange(16)])   # a member effect asks for its member
    return t.hex()


def magic_fields(r, f, v):
    """spells known, points, level and the conditions the effects look at"""
    bits = bytearray(11)
    p = r.choice([0.0, 0.1, 0.3, 0.6, 0.6, 0.8])
    for k in range(SPELLN):
        if r.random() < ((0.9 if k in ONLY else 0.0) if ONLY else min(1.0, p * 3) if k in FX_SPELLS else p): bits[k >> 3] |= 1 << (k & 7)
    f[392:403] = bits
    for k in range(6):
        f[40 + 4 * k:42 + 4 * k] = struct.pack('>h', r.choice([0, 3, 80, 200, 900, 900, 900]))
    f[36:38] = struct.pack('>h', r.choice([1, 2, 3, 5, 9, 14, 30]))
    f[417] = r.choice([0] * 14 + [2, 2, 3, 3, 1])
    f[292] = r.choice([0] * 12 + [1]); f[293] = r.choice([0] * 10 + [1, 60])
    f[303] = r.randrange(1, 21)
    f[295] = r.choice([0, 0, 1, 9, 40]); f[420] = r.choice([0, 0, 1, 3, 9])
    if v.get('magic'):
        for s in range(10):                                            # charges and the drop-on-uncurse bit
            f[70 + 8 * s] = r.choice([0, 1, 1, 2, 3, 120])
            f[71 + 8 * s] = r.choice([0, 0, 0, 2, 2, 1, 4, 0x40])


def member_fields(r, i, items, party):
    f = bytearray(432)
    name = ''.join(r.choice(LET) for _ in range(r.randrange(1, 8)))
    f[0:len(name)] = name.encode()

    def L(o, x): f[o:o + 4] = struct.pack('>i', x)

    def W_(o, x): f[o:o + 2] = struct.pack('>h', x)
    L(8, r.randrange(0, 40000)); L(12, r.choice([0, r.randrange(10 ** 6), r.randrange(2 * 10 ** 9)])); L(16, r.randrange(10 ** 5))
    L(20, r.choice([0, 0, 5, r.randrange(10 ** 6)]))
    hm = r.randrange(1, 300); W_(26, hm); W_(24, r.choice([hm, 0, r.randrange(1, hm + 1), -3]))
    sm = r.randrange(1, 300); W_(30, sm); W_(28, r.choice([sm, 0, 1, r.randrange(0, sm + 1)]))
    cap = r.choice([50, 200, 1000, r.randrange(1, 3000)]); W_(34, cap)
    W_(36, r.choice([1, 2, 5, 9, 30])); W_(38, r.randrange(30))
    for k in range(6): W_(40 + 4 * k, r.randrange(0, 200)); W_(42 + 4 * k, r.randrange(0, 200))
    n = r.choice([0, 1, 2, 3, 4, 6, 8, 10]); ns = r.choice([0, 0, 1, 3, 6, 11, 12])
    ids = list(items)
    for s in range(22):
        ident = r.choice(ids[:5] if r.random() < 0.6 else ids)
        it = items[ident]
        o = 64 + 8 * s
        heavy = r.choice([1, 2, 5, 30, r.randrange(1, max(2, cap // 4))])
        f[o:o + 8] = struct.pack('>HhBBBB', ident, heavy, it[60], it[61], r.choice([1, 1, 2, 3, 120, 249, 250]),
                                 r.choice([0, 0, 0, 0, 1, 2, 4, 8, 12, 0x40, r.randrange(256)]))
    f[428] = n; f[429] = ns
    eqp = [0xff] * 8
    if n:
        for t in range(8):
            if r.random() < 0.25: eqp[t] = r.randrange(n)
        seen = set()
        for t in range(8):
            if eqp[t] in seen: eqp[t] = 0xff
            seen.add(eqp[t])
    f[272:280] = bytes(eqp)
    for k in range(240, 272): f[k] = r.randrange(256)
    for k in range(10): f[290 + k] = r.choice([0] * 12 + [1, 3])
    for k in range(300, 308): f[k] = r.randrange(3, 21)
    for k in range(308, 338): f[k] = r.randrange(0, 101)
    for k in range(338, 352): f[k] = r.randrange(0, 126)
    for k in range(352, 360): f[k] = r.choice([0, 1, 5, 10, 0xfe, 0xf6])
    f[408] = r.choice([0, 0, 1, 2, 4, 9])
    f[412] = r.randrange(42); f[413] = r.randrange(11); f[414] = r.randrange(2); f[415] = r.randrange(14); f[416] = r.randrange(9)
    f[417] = r.choice([0] * 9 + [1, 2, 3, 4, 5]); f[418] = r.randrange(3); f[419] = r.randrange(3)
    f[421] = r.randrange(9); f[425] = r.randrange(1, 5); f[426] = r.randrange(1, 5); f[431] = r.choice([0, 1, 12, 30])
    return f


def level_fields(r, m, v):
    """level-up vectors: a level, experience for 0..3 levels, a former level (+431), points and picks left over"""
    f = [m['menu'][str(k)] for k in range(432)]
    level = r.choice([1, 2, 3, 5, 6, 8, 13, 14, 15, 16, 19, 20, 21, 30])
    f[36:38] = list(struct.pack('>h', level))
    f[415] = m['class']
    t = v['xp'][f[415]]
    need = lambda lv: t[lv - 1] if lv < 16 else t[15] + (lv - 16) * (t[15] - t[14])
    gain = r.choice([0, 1, 1, 1, 1, 2, 2, 3])
    xp = need(level + gain - 1) if gain else need(level) - 1
    f[12:16] = list(struct.pack('>i', xp + (r.randrange(3) if gain else -r.randrange(5))))
    f[431] = r.choice([0, 0, 0, level + 2, level + 9, 3, 25])
    f[424] = r.choice([0, 0, 3])
    for k in range(4): f[280 + k] = 0
    for k in range(6):
        sp = r.choice([0, 3, 40])
        f[42 + 4 * k:44 + 4 * k] = list(struct.pack('>h', sp))
    for k in range(30): f[308 + k] = r.choice([0, 0, 1, 10, 45, 50, 51, 98, 100, r.randrange(101)])
    f[430] = r.choice([0, 1, 100, 127, r.randrange(120)])
    bits = [0] * 11
    p = r.choice([0.0, 0.2, 0.5, 0.95])
    for k in range(SPELLN):
        if r.random() < p: bits[k >> 3] |= 1 << (k & 7)
    f[392:403] = bits
    m['menu'] = {str(k): x for k, x in enumerate(f)}


def xp_tables(r):
    out = []
    for _ in range(14):
        t, x = [], 0
        for k in range(16):
            x += r.randrange(1, 4000 * (k + 1)); t.append(x)
        out.append(t)
    return out


def vector(r, retail, focus, magic=False, levels=False):
    from screen import make_vector
    v = make_vector(r, retail)
    v['explore'] = True
    kinds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
    pool = r.sample(range(1, 500), 12)
    if magic:
        for k, ident in enumerate(ROW_ITEMS):
            if ident not in pool: pool[k] = ident
    v['magic'] = magic
    items = {i: magic_item(r, item_record(r, i, r.choice(kinds))) for i in pool}
    v['items'] = {str(i): b.hex() for i, b in items.items()}
    for i, m in enumerate(v['party']):
        f = member_fields(r, i, items, len(v['party']))
        magic_fields(r, f, v)
        m.update({'name': bytes(f[:8]).split(b'\0')[0].decode(), 'portrait': f[412], 'class': f[415], 'cond': f[417],
                  'hp': struct.unpack('>h', f[24:26])[0], 'hpMax': struct.unpack('>h', f[26:28])[0],
                  'st': struct.unpack('>h', f[28:30])[0], 'stMax': struct.unpack('>h', f[30:32])[0],
                  'c292': f[292], 'c293': f[293], 'timers': list(f[290:300]), 'hands': [f[272], f[273]],
                  'items': [[struct.unpack('>H', f[64 + 8 * s:66 + 8 * s])[0], f[69 + 8 * s]] for s in range(8)]})
        m['menu'] = {str(k): x for k, x in enumerate(f)}
    v['mouse'] = r.choice([0, 1])
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    v['member'] = r.randrange(len(v['party']))
    v['state2'] = r.choice([5, 5, 5, 5, 5, 5, 4, 13])
    v['level'] = r.choice([3, 3, 8, 8, r.randrange(14)])
    v['target'] = r.randrange(len(v['party']))
    v['effects'] = [r.choice([0, 0, 1, 5, 200, 0xfffb]) for _ in range(EFFECTS[1])]
    v['trans'] = bytes(r.getrandbits(8) for _ in range(FLAGS[2])).hex()
    v['pers'] = bytes(r.getrandbits(8) for _ in range(FLAGS[2])).hex()
    v['focus'] = focus
    v['keys'] = r.sample([c for c in range(1, 0x30) if c not in (8, 13)], 5) + [13] if not retail else []
    v['stack'] = [r.choice([0, 0, 1]) for _ in range(18)]     # the table ends where the spell table begins
    v['pens'] = [r.choice([2, 4, 5, 9, 11, 12]) for _ in range(6)]
    rec = []
    for _ in range(9):
        a, b = r.sample(pool[:6], 2) if r.random() < 0.8 else r.sample(pool, 2)
        rec += [a, b, r.choice(pool)]
    v['recipes'] = rec
    v['dly'] = r.choice([1, 3, 18])
    v['xp'] = xp_tables(r)
    if levels:
        v['state'] = 0x16
        for m in v['party']: level_fields(r, m, v)
    if not retail:
        v['strings'] = synth_strings(r)
        v['eq'] = EQ.synth_tables(r, EQ.table_layout())
        v['ac'] = (bytes([32, r.choice(b'([<{')]) + b'\0\0').hex()
        v['spells'] = spell_table(r)
        if levels:      # spell levels low enough and caster masks wide enough for picks to be offered
            t = bytearray.fromhex(v['spells'])
            for k in range(SPELLN): t[6 * k + 1] = r.choice([1, 1, 2, 2, 3, 5, 7]); t[6 * k + 5] = r.choice([15, 1, 2, 4, 8, 5, 10, r.randrange(16)])
            v['spells'] = t.hex()
        v['pagePen'] = r.choice([1, 4, 9, 0x12])
        t = lambda n: NT.text(r, n)
        m = v['msgs']
        keys = v['keys']
        m['300'] = ''.join(chr(c) for c in keys)
        for k in range(301, 313): m[str(k)] = t(6)
        for k in (401, 503, 359): m[str(k)] = t(5)
        for k in list(range(100, 111)) + list(range(120, 134)): m[str(k)] = t(8)
        for k in range(140, 143): m[str(k)] = r.choice(LET) + t(5)
        for k in list(range(200, 218)) + [351 + i for i in range(8)] + [457, 458, 460, 461, 462, 463, 464]: m[str(k)] = t(7)
        for k in range(800, 940): m[str(k)] = t(12)
        m['350'] = t(6)[:6] + ' $' + r.choice(['', '?', ' ' + t(4)])
        for k in (380, 400, 402, 403, 404, 405, 406, 407, 450, 500, 501, 750, 760, 761, 762): m[str(k)] = t(20)
        m['381'] = t(3)[:2]; m['382'] = t(3)[:2]
        m['609'] = t(30)
        for k in range(751, 755): m[str(k)] = t(6)[:6]
        for k in range(600, 610): m[str(k)] = t(6)[:8]
        for k in [119] + list(range(650, 656)) + [660, 661, 1112, 1113, 1128]: m[str(k)] = t(10)
        for k in range(5500, 5531): m[str(k)] = t(16)[:14]
        for k in range(5010, 5015): m[str(k)] = t(4)[:6] + r.choice(['^', '']) + ' ' + r.choice(['$', '$$', '']) + t(4)[:4]
        for k in range(5050, 5058): m[str(k)] = t(8)
        for k in (702, 703): m[str(k)] = t(6)[:8] + r.choice(['', ' $'])
        m['451'] = ''.join(r.choice(LET) for _ in range(2)); m['452'] = t(4)
        m['454'] = ''.join(r.choice(LET) for _ in range(11)); m['455'] = ''.join(r.choice(LET) for _ in range(2)); m['456'] = ''.join(r.choice(LET) for _ in range(14))
        for k in range(1550, 1568): m[str(k)] = t(16)
        for k in range(4000, 4090): m[str(k)] = t(16)
        for k in range(0xbea, 0xbf3): m[str(k)] = t(6)
        for k in (701, 700, 502, 504, 408, 481): m[str(k)] = t(14)
        for k in list(range(0xf6e, 0xf76)): m[str(k)] = t(6)
        for k in range(3950, 3956): m[str(k)] = t(4)
        for k in (409, 480, 482): m[str(k)] = t(12)
        for k in list(range(465, 479)): m[str(k)] = t(5)
        m['479'] = ''.join(r.choice(LET) for _ in range(10))
        for k in range(4000, 4082): m[str(k)] = t(12)
        # page runs: a chain of messages with the marks, ended by a missing one
        starts = [0x2c56, 0x2fa8, 0x4858, 0x2d0, 0x2d5, 0x2da] + [0x3000 + 16 * k for k in range(6)]
        for a in starts:
            for k in range(16): m.pop(str(a + k), None)
            for k in range(r.choice([1, 2, 3, 3, 6, 14])):
                m[str(a + k)] = r.choice(['', '', '', '!', '@', '!@']) + r.choice(['', '', '$', '^']) + t(24)
    return v


def features(v):
    f = {'mouse%d' % v['mouse'], 'party%d' % len(v['party']), 'state2_%d' % v['state2']}
    for x in v['log']: f.add(x[0] if x[0] != 'sound' else 'sound%d' % x[1])
    f.add('waits%d' % min(len(v['waits']) // 8, 6))
    if v.get('effects') != v.get('effectsOut'): f.add('effects')
    if v['globals'][-1] != v['target']: f.add('target')
    for k, key in enumerate(('trans', 'pers')):
        if v['flagsOut'][k] != sha(bytes.fromhex(v[key])): f.add('flags')
    f |= set(v.get('did', []))
    f |= set(v.get('cases', []))
    return f


FOCUS = [[0], [0, 3], [2], [2, 4], [3], [4], [4, 7], [5], [5, 0], [6, 7], [1, 8, 9, 10], [10, 3], list(range(11)), list(range(12)),
         [8], [9], [8], [9], [9, 0]]
TRAIN_FOCUS = [[8], [9], [9], [8, 9], [9, 0], [8, 9, 10]]
MAGIC_FOCUS = [[1], [1], [6], [6], [1, 6], [1, 10], [6, 10], [1, 6, 3]]


def make(n, seed, retail=False, keep=0, magic=False, levels=False, train=False):
    from screen import synth_files, retail_files
    from screen4 import Abort
    import camp
    r = pyrandom.Random(seed)
    files = retail_files() if retail else synth_files(r)
    msgs_all = {}
    if retail:
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    V = []; tries = 0
    while len(V) < n and tries < 3 * n:
        F = [[99]] if levels else MAGIC_FOCUS if magic else TRAIN_FOCUS if train else FOCUS
        focus = F[tries % len(F)]
        tries += 1
        v = vector(r, retail, focus, magic, levels)
        if retail:
            v['msgs'] = dict(msgs_all)
            v['keys'] = [ord(ch) for ch in msgs_all.get('300', '')]
        try:
            res = run(v, files, make_agent(pyrandom.Random(r.getrandbits(32)), v))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        out = dict(v, **res)
        out['did'] = ['focus%s' % '_'.join(map(str, focus))]
        if retail:
            out.pop('msgs', None); out.pop('keys', None)
        V.append(out)
    if keep and len(V) > keep:
        camp.features = features
        V = camp.pick_rich(V, keep)
    head = {'retail': retail}
    if not retail: head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    return dict(head, vectors=V)


if __name__ == '__main__':
    if '--fx' in sys.argv: ONLY.extend(int(x) for x in sys.argv[sys.argv.index('--fx') + 1].split(','))
    out = make(argv('--n', 30), argv('--seed', 1), '--retail' in sys.argv, argv('--keep', 0), '--magic' in sys.argv, '--levels' in sys.argv, '--train' in sys.argv)
    if '--sub' in sys.argv: subset(sys.argv[sys.argv.index('--sub') + 1], out, argv('--subn', 30))
    from collections import Counter
    c = Counter(x for v in out['vectors'] for x in features(v))
    print(len(out['vectors']), 'vectors', dict(sorted(c.items())), file=sys.stderr)
    json.dump(out, open(sys.argv[1], 'w'), separators=(',', ':'))
