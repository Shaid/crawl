"""Wizardry 6 (Amiga) pass-20 oracle: the NPC meeting's TRADE, SPELL, USE and STEAL options (LAB_19C9, LAB_1975, LAB_1972, LAB_19D5) run as
the game's own code under Unicorn on the meeting screen of npc.py's `menu` maker (screen4.py's play screen: real fonts, windows, text layer).

LAB_1A1F runs whole as in npc.py menu --pick, with the actions running for real: TRADE's menu (buy / sell / give) and its callees (the stock
picker LAB_198A with its page LAB_1978, the buy LAB_19A1, the sell loop LAB_19B4 / LAB_19A9 with its yes / no menu, the gift LAB_19B9 with
the typed amount LAB_1781, the item pick LAB_1957 with LAB_1956 / LAB_194F), the refusal line LAB_19A0, the timed box LAB_17B7 / LAB_17B9,
the member line LAB_1749 in both modes, the item helpers LAB_1812 / LAB_17FE / LAB_180D, the spell pick LAB_1908 (realm panel LAB_18F9,
known spells LAB_18FF, list LAB_1902, the blink LAB_178B) with its member pick LAB_17D9, the spell effects LAB_18BB (all 18 cases, the
rumour LAB_1A51 for spell 56), the steal roll. The stock list LAB_1982 / cache LAB_1985 run before the meeting (pass 17).

Stubs (logged): LAB_1848 (a script: the agent's value, events {'s'}), LAB_18A5 (the NPC's triggers, ported in pass 18: logged with its
arguments, the agent's value, events {'v'}), LAB_1796 (delay), LAB_17F8 (the hand reset of LAB_17FE, logged as in pass 18), the sound JT,
the set-up / scene routines (LAB_1A13, LAB_194A, LAB_1A0D, LAB_1A1A, LAB_1776, LAB_17B4), the talk unit (never chosen). LoadRecord section 1
is served from the vector's synthetic item records; the message reader from the vector (a missing id sets A4-22718, as LAB_004B does).

Recorded: the script (key / click events), every wait's picture hash and region table, the final picture, the generator, the log, the party
records, the NPC record, the stock words A4-8796, the globals the actions write (A4-8808, -8804, -8802, -9760, the party effects
A4-18138..-18118). Synthetic runs overwrite the spell table A4-31698, the realm pens A4-31916, the realm panel frame A4-31206 and the
stackable-kind table A4-31716 with the vector's values; --retail keeps the user's tables, fonts, portraits and messages (hashes only; the
NPC record, stock, items and inventory stay synthetic, and every message id the run adds is one the user's file does not have).

Usage: npc_trade.py OUT.json [--n N] [--seed S] [--retail] [--focus trade|steal|spell|use|mix] [--keep K]
(--keep: of the N runs, keep K: first every run that adds a feature (`features`), then the rest in order)
"""
import json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7       # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
from npc import MENU_TEXT, PICK_TEXT, menu_vector   # noqa: E402

SEC1 = 74
# the messages the actions print (synthetic text in committed vectors)
TRADE_TEXT = [0x5df, 0x5e0, 0x5e1, 0x5e2, 0x5e3, 0x5e5, 0x5ec, 0x5ed, 0x5ee, 0x5f0, 0x5f1, 0x5f2, 0x5f3, 0x5f6, 0x5f7, 0x5f8, 0x5f9,
              0x604, 0x609, 0x61f, 0x62c, 0x62d, 0x62e, 0x7ee, 0x7f0, 0x7f3] + list(range(0x60e, 0x61f)) + list(range(0xf6e, 0xf76))
SUBST_TEXT = {0x5e4: '$', 0x5f5: '$', 0x607: '^', 0x608: '^', 0x60a: '^', 0x622: '^', 0x623: '^', 0x624: '^', 0x625: '^', 0x626: '^',
              0x627: '^', 0x628: '^'}
SPELL_CASES = [10, 15, 26, 30, 38, 41, 46, 50, 51, 53, 56, 57, 64, 68, 70, 77, 80, 81]
LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'


class Done(Exception):
    pass


def emu_class():
    from screen4 import Emu4

    class EmuTr(Emu4):
        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            self.items = {}
            self.ctx = None

        def _load(self, e, ap):
            cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
            if cat != 1: raise RuntimeError(f'LoadRecord section {cat}')
            self.uc.mem_write(dest, self.items.get(idx, bytes(SEC1)))
            self.log.append(['read', idx])
            return 0

        def _msg(self, e, ap):
            mid = self.r16(ap); buf = self.r32(ap + 2)
            t = self.msgs.get(str(mid))
            if t is None:
                self.w16(self.a4(-22718), 1)
                return 0
            self.uc.mem_write(buf, t.encode('latin1')[:79] + b'\0')
            self.w16(self.a4(-22718), 0)
            return 0

        def _getkey(self, e, ap):
            k = super()._getkey(e, ap)
            return k & 0xdf if 0x61 <= k < 0x80 else k
    return EmuTr


def ranges():
    """the input waits by the routine that called LAB_178E (return address ranges)"""
    L = lambda n: c_off(n)
    return [('realm', L('LAB_1908'), L('LAB_191F')), ('list', L('LAB_191F'), L('LAB_192D')), ('power', L('LAB_192D'), L('LAB_1947')),
            ('item', L('LAB_1957'), L('LAB_1972')), ('stock', L('LAB_198A'), L('LAB_19A0')), ('menu', L('LAB_17BB'), L('LAB_17D9')),
            ('pick', L('LAB_17D9'), L('LAB_17D9') + 0x400)]


def run(v, files, agent):
    from screen4 import setup4, Abort, sha
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: emu_class()(f, msgs, picks=False))
    e.call(FLUSH)
    e.log = []
    e.items = {int(k): bytes.fromhex(x) for k, x in v['items'].items()}
    for nm in ('LAB_1A13', 'LAB_194A', 'LAB_1A0D', 'LAB_1A1A', 'LAB_1776', 'LAB_1B2C', 'LAB_1B35'):
        install_cfunc(e, c_off(nm), lambda e_, ap: 0)
    install_cfunc(e, c_off('LAB_17B4'), lambda e_, ap: e.log.append(['greet', e.r16(ap), e.r16(ap + 2)]) and 0)
    install_cfunc(e, c_off('LAB_1769'), e._frame)
    install_cfunc(e, c_off('LAB_1796'), lambda e_, ap: e.log.append(['delay', e.r16(ap)]) and 0)
    install_cfunc(e, c_off('LAB_17F8'), lambda e_, ap: e.log.append(['hand', e.r16(ap), e.r16(ap + 2)]) and 0)

    def script(e_, ap):
        val = agent(e, {'script': e.r16(ap + 2)})
        e.events.append({'s': val})
        e.log.append(['script', e.r16(ap), e.r16(ap + 2)])
        return val & 0xffff

    def event(e_, ap):
        args = [e.r16(ap + 2 * k) for k in range(5)]
        val = agent(e, {'event': args[1]})
        e.events.append({'v': val})
        e.log.append(['event'] + args)
        return val & 0xffff
    install_cfunc(e, c_off('LAB_1848'), script)
    install_cfunc(e, c_off('LAB_18A5'), event)
    R = ranges()

    def at_input(uc, a, size, ud):
        ret = e.r32(uc.reg_read(UC_M68K_REG_A7)) - e.code(0)
        kind = next((k for k, lo, hi in R if lo <= ret < hi), '?')
        e.ctx = ('menu', e.menu) if kind == 'menu' else (kind,)
    e.menu = 0

    def at_menu(uc, a, size, ud):
        e.menu = e.r16(uc.reg_read(UC_M68K_REG_A7) + 8)
    a = e.code(c_off('LAB_178E')); e.uc.hook_add(UC_HOOK_CODE, at_input, begin=a, end=a)
    a = e.code(c_off('LAB_17BB')); e.uc.hook_add(UC_HOOK_CODE, at_menu, begin=a, end=a)
    a = e.code(c_off('LAB_1781')); e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: setattr(e, 'ctx', ('line',)), begin=a, end=a)
    a = e.code(c_off('LAB_17D9')); e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: setattr(e, 'ctx', ('pick',)), begin=a, end=a)

    e.uc.mem_write(e.a4(-8958), bytes.fromhex(v['record']))
    e.w16(e.a4(-8816), v['npc']); e.w16(e.a4(-8808), v['bonus'] & 0xffff); e.w16(e.a4(-8814), 0)
    for k, x in enumerate(v['stock']): e.w16(e.a4(-8796) + 2 * k, x & 0xffff)
    for k, x in enumerate(v['effects']): e.w16(e.a4(-18138) + 2 * k, x & 0xffff)
    e.w16(e.a4(-9760), v['target'] & 0xffff)
    e.w16(e.a4(-18604), v['delay'])
    t = v.get('ptables')
    if t:
        e.uc.mem_write(e.a4(-31698), bytes.fromhex(t['spells']))
        for k, w in enumerate(t['pens']): e.w16(e.a4(-31916) + 2 * k, w & 0xffff)
        e.uc.mem_write(e.a4(-31206), bytes.fromhex(t['frame']))
        e.uc.mem_write(e.a4(-31716), bytes.fromhex(t['stack']))
    km = v['keys'] if v.get('keys') is not None else [ord(ch) for ch in v['msgs'].get(str(0x5dc), '')]
    e.uc.mem_write(e.a4(-7886), bytes(km) + b'\0')
    e.w16(e.a4(-10596), 0xffff); e.w16(e.a4(-15132), 0xfffe)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 5); e.w16(e.a4(-18608), 5)
    e.call(c_off('LAB_1982'), [], max_insn=5_000_000)
    e.call(c_off('LAB_1985'), [], max_insn=50_000_000)
    e.log = []
    e.set_rng(v['rng'])
    e.agent = agent
    e.finished = False
    try:
        e.call(c_off('LAB_1A1F'), [], max_insn=1_500_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        if not e.finished: raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    P = lambda i: e.a4(-17922) + i * 0x1b0
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': e.log,
            'partyOut': [bytes(e.uc.mem_read(P(i), 0x1b0)).hex() for i in range(n)],
            'npcrec': bytes(e.uc.mem_read(e.a4(-8958), 142)).hex(),
            'stockOut': [e.r16(e.a4(-8796) + 2 * k) for k in range(30)],
            'globals': [e.r16(e.a4(d)) for d in (-8808, -8804, -8802, -9760)],
            'effectsOut': [e.r16(e.a4(-18138) + 2 * k) for k in range(11)]}


# ---- the agent ---------------------------------------------------------------------------------------------------------------------------
def make_agent(r, v):
    keys = v['keys']
    focus = v['focus']
    st = {'acts': 0, 'maxacts': r.randrange(2, 5), 'queue': [], 'n': 0, 'ops': 0, 'lines': 0}

    def K(i): return {'k': keys[i]}

    def click(reg): x0, y0, x1, y1 = reg; return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}

    def stray(): return {'c': [r.randrange(320), r.randrange(200)]}

    def agent(e, w):
        if 'script' in w: return 1 if r.random() < 0.03 else 0
        if 'event' in w: return 1 if r.random() < 0.15 else 0
        if st['queue']: return st['queue'].pop(0)
        ctx = e.ctx or ('?',)
        regs = w['regions']
        st['n'] += 1
        tired = st['n'] > 90
        mouse = e.mouse
        if ctx == ('menu', 0x5fa):
            st['ops'] = 0
            if st['acts'] >= st['maxacts'] or tired:
                e.finished = True; e.uc.emu_stop(); return K(0)
            st['acts'] += 1
            opt = {'trade': 1, 'steal': 5, 'spell': 2, 'use': 3}.get(focus) or r.choice([1, 1, 2, 3, 4, 5, 5])
            if r.random() < 0.15: opt = r.choice([1, 2, 3, 4, 5])
            if mouse and regs:
                return click(regs[opt]) if opt < len(regs) else stray()
            st['queue'] = [K(3)] * (opt // 3) + [K(4)] * (opt % 3) + [K(5)]
            return st['queue'].pop(0)
        if ctx == ('pick',):
            np_ = e.r16(e.a4(-15306))
            if mouse and regs:
                if r.random() < 0.08: return click(regs[min(np_, len(regs) - 1)])
                return click(regs[r.randrange(min(np_, len(regs)))])
            st['queue'] = [K(4)] + [K(r.choice([3, 3, 4]))for _ in range(r.randrange(0, 3))] + [K(5)]
            if r.random() < 0.06: st['queue'] = [K(5)]
            return st['queue'].pop(0)
        if ctx[0] == 'menu':                         # the trade menu (0x5f0) or the sell confirm (0x5f6)
            count = len(regs) if ctx[1] == 0x5f6 or mouse else 4
            if ctx[1] == 0x5f0:
                st['ops'] += 1
                leave = st['ops'] > r.choice([1, 2, 3]) or tired
                if mouse and regs:
                    if r.random() < 0.05: return stray()
                    return click(regs[-1] if leave else regs[r.randrange(len(regs))])
                if leave: st['queue'] = [K(3), K(4), K(3), K(4), K(3), K(4), K(5)]
                elif r.random() < 0.25: st['queue'] = [K(r.choice([1, 2, 3, 4])) for _ in range(r.randrange(0, 4))] + [K(5)]
                else:   # home (left, up), then buy / sell / give by column and row
                    k = r.choice([0, 0, 0, 1, 1, 2])
                    st['queue'] = [K(1), K(1), K(2)] + [K(3)] * (k // 2) + [K(4)] * (k % 2) + [K(5)]
                return st['queue'].pop(0)
            if mouse and regs: return click(regs[0] if ctx[1] == 0x5f6 and r.random() < 0.5 else regs[r.randrange(len(regs))])
            if ctx[1] == 0x5f6 and r.random() < 0.6: st['queue'] = [K(1), K(5)]
            else: st['queue'] = [K(r.choice([1, 3, 2])) for _ in range(r.randrange(0, 3))] + [K(5)]
            return st['queue'].pop(0)
        if ctx[0] in ('stock', 'item'):
            st['ops'] += 1
            leave = st['ops'] > r.choice([3, 4, 6]) or tired
            if mouse and len(regs) >= 4:
                if leave: return click(regs[3])
                if r.random() < 0.06: return stray()
                return click(regs[r.choice([0, 0, 0, 1, 2, 2, 3])])
            if leave: st['queue'] = [K(1), K(5)]
            else: st['queue'] = [K(r.choice([2, 4, 4, 4, 0] if r.random() < 0.8 else [1, 3, 2])) for _ in range(r.choice([0, 0, 1, 2, 3]))] + [K(5)]
            return st['queue'].pop(0)
        if ctx == ('line',):
            st['lines'] += 1
            amt = r.choice(['0', str(r.randrange(1, 60)), str(r.randrange(1, 3000)), str(r.randrange(1, 99999999)), '', '7a'])
            if st['lines'] > 3 or tired: amt = '0'
            q = [{'k': ord(ch)} for ch in amt]
            if r.random() < 0.15: q = [{'k': ord(r.choice('0123456789'))}, {'k': 8}] + q
            if r.random() < 0.05: q = [{'k': 8}] + q
            st['queue'] = q + [{'k': 13}]
            return st['queue'].pop(0)
        if ctx[0] in ('realm', 'list', 'power'):
            st['ops'] += 1
            leave = st['ops'] > r.choice([4, 6, 9]) or tired
            if mouse and regs:
                if leave:
                    if ctx[0] == 'power': return click(regs[-1])
                    return click(regs[6]) if len(regs) > 6 else stray()
                if r.random() < 0.08: return stray()
                return click(regs[r.randrange(len(regs))])
            if leave:
                st['queue'] = {'realm': [K(3), K(3), K(5)], 'list': [K(1)], 'power': [K(1)] * 7 + [K(5)]}[ctx[0]]
            else:
                pool = {'realm': [1, 2, 3, 4, 4], 'list': [2, 4, 4], 'power': [1, 3, 3]}[ctx[0]]
                st['queue'] = [K(r.choice(pool)) for _ in range(r.randrange(0, 3))] + [K(5)]
            return st['queue'].pop(0)
        e.finished = True; e.uc.emu_stop()
        return K(0)
    return agent


# ---- synthetic content -------------------------------------------------------------------------------------------------------------------
def text(r, n): return ''.join(r.choice(LET + '   ') for _ in range(r.randrange(2, n))).strip() or 'Q'


def item_record(r, ident):
    b = bytearray(r.randrange(256) for _ in range(SEC1))
    nm = ''.join(r.choice(LET) for _ in range(r.randrange(1, 15)))
    b[0:16] = nm.encode().ljust(16, b'\0')
    b[16:20] = struct.pack('>i', r.choice([0, 1, 5, 40, 250, 1200, r.randrange(1, 30000), r.randrange(-50, 0)]))
    b[20:22] = struct.pack('>h', r.choice([0, 1, 3, r.randrange(0, 40)]))
    b[22] = r.choice([0, 1, 2, 3]); b[23] = r.choice([1, 2, 4, 6])
    spell = r.choice(SPELL_CASES + [0, 0, r.randrange(82)])
    b[28:30] = struct.pack('>h', 0 if r.random() < 0.3 else r.randrange(1, 7) * 256 + spell)
    b[30:32] = struct.pack('>h', r.randrange(0, 60))
    b[54:58] = bytes(r.choice([0xff, 0xff, r.randrange(256)]) for _ in range(4))
    b[58] = r.choice([0xff, 0xff, r.randrange(256)])
    b[59] = r.choice([0, 0, 2, r.randrange(256)])
    b[60] = r.randrange(17)
    b[61] = r.randrange(40)
    return bytes(b)


def vector(r, retail, focus):
    from screen4 import synth_text
    from screen5 import synth_tables
    v = menu_vector(r, retail)
    v['pickReal'] = True
    v['focus'] = focus
    pool = r.sample(range(1, 500), 14)
    v['items'] = {str(i): item_record(r, i).hex() for i in pool}
    v['stock'] = [r.choice(pool) if r.random() < 0.6 else r.choice([0, 0, -1]) for _ in range(30)]
    if r.random() < 0.12: v['stock'] = [0] * 30
    rec = bytearray.fromhex(v['record'])
    rec[114:116] = struct.pack('>h', r.choice([100, 50, 150, 300, r.randrange(1, 400)]))
    rec[116:118] = struct.pack('>h', r.choice([50, 25, 100, r.randrange(0, 200)]))
    rec[118:120] = struct.pack('>h', r.choice(pool)); rec[120:122] = struct.pack('>h', r.choice(pool))
    rec[122:126] = struct.pack('>i', r.choice([0, 30, 500, r.randrange(0, 100000)]))
    rec[137] = r.randrange(1, 16)
    rec[141] = r.choice([0, 0, 2, 4, 8, r.randrange(256)])
    rec[112:114] = struct.pack('>h', 0x7d01 if r.random() < 0.8 else 0)
    v['record'] = bytes(rec).hex()
    for m in v['party']:
        m['name'] = m['name'][:7]   # LAB_19C9 / LAB_1957 lower the name into 8- and 10-byte frame buffers: the game's names have 7 letters at most
        f = {int(k): x for k, x in m['menu'].items()}
        n1, n2 = r.randrange(0, 8), r.choice([0, 0, 1, 3])
        f[428] = n1; f[429] = n2
        for s in list(range(n1)) + [10 + k for k in range(n2)]:
            iid = r.choice(pool)
            ir = bytes.fromhex(v['items'][str(iid)])
            o = 64 + 8 * s
            f[o], f[o + 1] = iid >> 8, iid & 0xff
            f[o + 2], f[o + 3] = ir[30], ir[31]
            f[o + 4] = ir[60]; f[o + 5] = ir[61]
            f[o + 6] = r.choice([0, 1, 1, 2, 5, 40, 250])
            f[o + 7] = r.choice([0, 0, 0, 1, r.randrange(256)])
        for k in range(8): f[272 + k] = r.choice([0xff, 0xff, 0xff, r.randrange(n1 + 1)])
        lvl = r.choice([1, 2, 5, 9, 14, r.randrange(1, 20)])
        f[36], f[37] = lvl >> 8, lvl & 0xff
        for d in range(6):
            mx = r.choice([0, 5, 20, 60]); cur = r.randrange(0, mx + 1)
            for o, x in ((40 + 4 * d, cur), (42 + 4 * d, mx)): f[o], f[o + 1] = x >> 8, x & 0xff
        for k in range(11): f[392 + k] = r.choice([0, 0xff, r.randrange(256)])
        for o in (24, 28):   # current <= max, max > 0 (the member box's bars divide by the max)
            mx = r.randrange(1, 120); x = r.randrange(0, mx + 1)
            f[o], f[o + 1], f[o + 2], f[o + 3] = x >> 8, x & 0xff, mx >> 8, mx & 0xff
        for o in (290, 291, 293, 294, 295, 297, 298, 299, 303, 304, 306, 322, 413, 414, 420):
            f[o] = r.choice([0, 1, 3, 10, r.randrange(256)])
        f[414] = r.randrange(3)
        f[415] = r.choice([3, 4, 6, 13, r.randrange(14)])
        f[417] = r.choice([0] * 15 + [2, 3, 1])
        f[360 + v['npc']] = r.choice([1, 11, 30, 50, 0x40, 0x9c, 0xf0]) if r.random() < 0.95 else 0
        f[292] = r.choice([0] * 14 + [2]); f[293] = r.choice([0] * 14 + [1])
        g = r.choice([0, 15, 300, 5000, 100000, r.randrange(1 << 20), r.randrange(1 << 20)])
        for k, x in enumerate(struct.pack('>I', g)): f[20 + k] = x
        m['menu'] = {str(k): x for k, x in f.items()}
        m['cond'] = f[417]; m['c292'] = f[292]; m['c293'] = f[293]
    v['effects'] = [r.choice([0, 0, 5, -5, 100, r.randrange(-300, 300)]) for _ in range(11)]
    v['target'] = r.randrange(len(v['party']))
    v['delay'] = r.choice([1, 3, 10])
    v['mouse'] = r.choice([0, 1, 1])
    if not retail:
        v['ptables'] = synth_tables(r)
        sp = bytearray.fromhex(v['ptables']['spells'])
        for s in SPELL_CASES: sp[6 * s + 1] = r.choice([0, 1, 2, 3])
        # LAB_1908 lists a realm's known spells into a 22-word frame array (-54(A5)): at most 14 spells a realm here, as in the game
        for s in range(82): sp[6 * s] = min(5, s // 14)
        v['ptables']['spells'] = sp.hex()
        v['msgs'].update({str(i): synth_text(r, 13) for i in PICK_TEXT + MENU_TEXT})
        v['msgs'].update({str(i): text(r, 14) for i in TRADE_TEXT})
        # the cancel labels go into 10-byte frame buffers (LAB_1957 -24, LAB_198A -24 / -14, LAB_17D9 -18 / -28): at most 9 characters, as the game's are
        v['msgs'].update({str(i): text(r, 10) for i in (0x5e2, 0x5e3, 0x7f3, 0x7eb, 0x7ec)})
        for i, ch in SUBST_TEXT.items():
            t = text(r, 10); k = r.randrange(len(t) + 1)
            v['msgs'][str(i)] = t[:k] + ch + t[k:]
        v['msgs'].update({str(4000 + s): text(r, 12) for s in range(82)})
    v['msgs'][str(0x7d01)] = chr(r.randrange(1, 4)) + chr(r.randrange(1, 4)) + ''.join(text(r, 6) + '/' for _ in range(4))
    return v


def features(v):
    """what a vector exercises: the triggers, the stock / gold / effect / record changes, pauses, the input mode, the spells cast"""
    f = {'mouse%d' % v['mouse']}
    for x in v['log']:
        if x[0] == 'event': f.add('ev%d' % x[2])
        elif x[0] in ('delay', 'hand'): f.add(x[0])
    if [x & 0xffff for x in v['stock']] != v['stockOut']: f.add('stock')
    if [x & 0xffff for x in v['effects']] != v['effectsOut']: f.add('effects')
    if v['globals'][0] != v['bonus'] & 0xffff: f.add('charm')
    n = sum(1 for _ in v['waits'])
    f.add('long' if n > 20 else 'short')
    f.add('focus-' + v['focus'])
    return f


def pick_rich(V, keep):
    """greedy: a vector is kept while it adds a feature; the rest in order up to `keep`"""
    seen, out, rest = {}, [], []
    for v in V:
        f = features(v)
        new = [x for x in f if seen.get(x, 0) < 3]
        if new and len(out) < keep:
            out.append(v)
            for x in f: seen[x] = seen.get(x, 0) + 1
        else: rest.append(v)
    return out + rest[:keep - len(out)]


def make(n, seed, retail=False, focus='mix', keep=0):
    from screen import synth_files, retail_files
    from screen4 import Abort
    import base64
    r = pyrandom.Random(seed)
    files = retail_files() if retail else synth_files(r)
    msgs_all = {}
    if retail:
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
        assert str(0x7d01) not in msgs_all
    V = []
    tries = 0
    while len(V) < n and tries < 4 * n:
        tries += 1
        fc = focus if focus != 'mix' else r.choice(['trade', 'trade', 'steal', 'spell', 'use', 'mix'])
        v = vector(r, retail, fc)
        if retail:
            extra = {str(0x7d01): v['msgs'][str(0x7d01)]}
            v['msgs'] = dict(msgs_all, **extra)
            v['keys'] = [ord(ch) for ch in msgs_all.get(str(0x5dc), '')]
        try:
            res = run(v, files, make_agent(pyrandom.Random(r.getrandbits(32)), v))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        out = dict(v, **res)
        if retail:
            out.pop('msgs', None); out.pop('keys', None)
            out['msgsExtra'] = extra
        V.append(out)
    if keep and len(V) > keep:
        V = pick_rich(V, keep)
    head = {'retail': retail, 'focus': focus}
    if not retail: head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    return dict(head, vectors=V)


if __name__ == '__main__':
    outp = sys.argv[1]
    fi = sys.argv.index('--focus') if '--focus' in sys.argv else -1
    out = make(argv('--n', 30), argv('--seed', 1), '--retail' in sys.argv, sys.argv[fi + 1] if fi > 0 else 'mix', argv('--keep', 0))
    print(len(out['vectors']), 'vectors')
    json.dump(out, open(outp, 'w'), separators=(',', ':'))
