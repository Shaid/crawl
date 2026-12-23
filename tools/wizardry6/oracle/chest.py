"""Wizardry 6 (Amiga) pass-34 oracle: the chest screen, run as the game's own code under Unicorn on the play screen of screen4.py.

LAB_1DA4 (CODE+0x50488) prepares the exploration screen for a treasure spot and calls LAB_1D76, which reads the chest's section-7 record
and runs LAB_1D5C (CODE+0x4f83c). This harness runs LAB_1DA4's preparation (up to its test of the chest number) and then LAB_1D5C whole on
a made-up record, everything below it for real: the trap pick LAB_1C31, the windows, the menu LAB_1BAF, the member pick LAB_1BCD, inspect
LAB_1C4B / LAB_1C36, disarm LAB_1C5B / LAB_1C55, the trap LAB_1C0D with its damage / status / condition routines and lines, the spell
LAB_1D0D / LAB_1CCB / LAB_1C80 / LAB_1C74, the wait LAB_1B89, the pause LAB_1B62, the chest frame LAB_1B5B / LAB_1B41 / LAB_1B47 with
the cel drawer LAB_0229 (from made-up pictures and section-8 records in slots 0, 3, 7, 8, 9), the ambient LAB_1B3E.

Stubs (OS / timing only): the 3D view redraw CODE+0xa810 (a made-up background into the drawing BitMap, Emu3), the sound player (logged),
the timers, key ready / getkey (the script; getkey upper-cases a..z as the game's does). The pointer test LAB_029F runs for real.

The script: at each input wait the agent answers with a key, a click or a number of idle passes; at each pause with the number of passes
before a key / click ends it (or all). Recorded: the script, every wait's picture hash and region table, the final picture, the generator,
the sounds, the party records, the party effects, the chest globals and buffers, the return value.

Committed vectors are synthetic (fonts, portraits, text, tables, pictures, records); --retail runs on the user's fonts, portraits,
messages and monster pictures and keeps hashes only (party and chest made up).
Usage: chest.py OUT.json [--n N] [--seed S] [--keep K] [--retail]
"""
import argparse, base64, hashlib, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_D0   # noqa: E402
from combat4 import c_off                           # noqa: E402
from screen import synth_files, retail_files, make_vector   # noqa: E402
from screen3 import synth_pic, synth_sec8, retail_pool, SEC8_SIZE   # noqa: E402
from screen4 import setup4, Abort, sha, CLICK_FLAG  # noqa: E402
from screen5 import synth_tables                    # noqa: E402
import npc_trade as NT                              # noqa: E402

SLOTS = [(3, 7), (0, 3), (7, 4), (8, 5), (9, 6)]
SLOT_OFFSETS = [0, 0x1c00, 0x3c00, 0x6c00, 0x8000, 0xe400, 0x14800, 0x1ac00, 0x1c000, 0x1d400]
CHEST_SPELLS = [10, 15, 26, 30, 38, 39, 41, 46, 51, 52, 53, 57, 64, 68, 70, 77, 80, 81]
TEXT = [0x1450, 0x1464, 0x1467, 0x1468, 0x1469, 0x146a, 0x146b, 0x146c, 0x146d, 0x146e, 0x146f, 0x1470, 0x1472, 0x1473] + \
    list(range(0x1484, 0x149c)) + [0x7ee, 0xf74, 0xf75] + list(range(0xf6e, 0xf74))
GLOBALS = (-3236, -3132, -3126, -3124, -3122, -3120, -3118, -3130, -3128, -3116, -3134, -9760, -10596, -11722, -11736)
BUFFERS = ((-3214, 20), (-3234, 20), (-3194, 20), (-3174, 40))
LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'


def text(r, n):
    return ''.join(r.choice(LET + '   ') for _ in range(r.randrange(1, n + 1))).strip() or 'Q'


def emu_class():
    Base = NT.emu_class()

    class EmuChest(Base):
        def __init__(self, files, msgs):
            super().__init__(files, msgs, picks=False)
            self.idle = 0
            self.pause = None
            self.ctx = 'menu'

        def _hit(self, uc, a, size, ud):
            if self.pending and 'c' in self.pending[0]:
                if self.pending[0].get('p'):
                    ev = self.pending.pop(0)
                    self.w8(self.code(CLICK_FLAG), 1)
                    self.w16(self.code(CLICK_FLAG + 2), ev['c'][0]); self.w16(self.code(CLICK_FLAG + 4), ev['c'][1])
                    return
                return super()._hit(uc, a, size, ud)
            self.w8(self.code(CLICK_FLAG), 0)

        def _keyready(self, e, ap):
            if self.abort: return 0
            if self.pause is None:
                if self.idle:
                    self.idle -= 1
                    return 0
                if not self.pending:
                    self._need()
                    if self.pending and 't' in self.pending[0]:
                        ev = self.pending.pop(0)
                        self.events.append(ev)
                        self.idle = ev['t'] - 1
                        return 0
            return 1 if self.pending and 'k' in self.pending[0] else 0

        def _need(self):
            if len(self.waits) > 260:
                return self._stop('too many waits')
            self.dump()
            w = {'pic': sha(self.picture()), 'regions': self.regions()}
            self.waits.append(w)
            self.pending.append(self.agent(self, w))

        def dump(self):
            if os.environ.get('CHEST_DUMP') == str(len(self.waits)):
                open(os.environ['CHEST_DUMP_OUT'], 'wb').write(self.picture())

        # LAB_1B62(n): one script entry per pause; its passes are counted at the click test CODE+0xeb4 that starts each
        def at_pause(self, uc, a, size, ud):
            n = self.r16(uc.reg_read(UC_M68K_REG_A7) + 4)
            passes = 5 * (n - 0x10000 if n & 0x8000 else n)
            self.pause = None
            if passes <= 0: return
            if len(self.waits) > 260:
                return self._stop('too many waits')
            self.dump()
            w = {'pic': sha(self.picture()), 'regions': self.regions(), 'n': passes}
            self.waits.append(w)
            self.ctx = 'delay'
            ev = self.agent(self, w)
            self.events.append(ev)
            self.pause = {'passes': passes, 'k': ev['t'], 'by': ev.get('by'), 'done': 0}

        def at_click(self, uc, a, size, ud):
            p = self.pause
            if p is None: return
            if p['done'] == p['k'] and p['k'] < p['passes']:
                self.pending.append({'k': 13, 'p': 1} if p['by'] == 'k' else {'c': [5, 5], 'p': 1})
            p['done'] += 1

        def _getkey(self, e, ap):
            if self.pause is not None:      # the Return that ends a pause is part of the pause's script entry
                self.pending.pop(0)
                return 13
            return super()._getkey(e, ap)

        def at_input(self, uc, a, size, ud):
            self.pause = None
            ret = self.r32(uc.reg_read(UC_M68K_REG_A7)) - self.code(0)
            L = c_off
            self.ctx = next((k for k, lo, hi in (('menu', L('LAB_1BAF'), L('LAB_1BCC')), ('pick', L('LAB_1BCD'), L('LAB_1BE6')),
                                                  ('disarm', L('LAB_1C5B'), L('LAB_1C74')), ('spell', L('LAB_1CCB'), L('LAB_1D0D')))
                             if lo <= ret < hi), '?')
    return EmuChest


def run(v, files, agent, pics, sec8, emu=None, body=None, extra=None):
    """`emu` / `body(e, rec)` / `extra(e)`: victory.py's class, entry and extra outputs on the same set-up (default: this file's chest screen)"""
    e = setup4(v, files, emu=emu or emu_class())
    from screen import FLUSH
    e.call(FLUSH)
    e.bg, e.rows = v['bg'], 1
    install_cfunc(e, 0x253a, lambda e_, ap: 0)
    for name, fn in (('LAB_1B62', e.at_pause), ('LAB_1B89', e.at_input)):
        a = e.code(c_off(name)); e.uc.hook_add(UC_HOOK_CODE, fn, begin=a, end=a)
    a = e.code(0xeb4); e.uc.hook_add(UC_HOOK_CODE, e.at_click, begin=a, end=a)
    buf = e.r32(e.code(0x16f0))
    for slot, pic in SLOTS:
        e.uc.mem_write(buf + SLOT_OFFSETS[slot], pics[pic][:0x1c00 if slot == 0 else 0x1400])
        e.uc.mem_write(e.a4(-15076) + slot * SEC8_SIZE, sec8[pic])
    if not v['retail']:
        e.uc.mem_write(e.a4(-31010), bytes.fromhex(v['hit']))
        t = v['ptables']
        e.uc.mem_write(e.a4(-31698), bytes.fromhex(t['spells']))
        for k, w in enumerate(t['pens']): e.w16(e.a4(-31916) + 2 * k, w & 0xffff)
        e.uc.mem_write(e.a4(-31206), bytes.fromhex(t['frame']))
        e.uc.mem_write(e.a4(-31716), bytes.fromhex(t['stack']))
    for d, w in ((-18340, v['level']), (-18598, v['mouse']), (-18604, v['delay']), (-11736, v['torch']), (-9760, v['target'])):
        e.w16(e.a4(d), w & 0xffff)
    for k, x in enumerate(v['effects']): e.w16(e.a4(-18138) + 2 * k, x & 0xffff)
    for d, n in BUFFERS: e.uc.mem_write(e.a4(d), bytes(n))
    e.w16(e.a4(-3120), 0); e.w16(e.a4(-3118), 0); e.w16(e.a4(-3130), 0); e.w16(e.a4(-3132), 0); e.w16(e.a4(-3134), 0)
    e.mouse = v['mouse']
    # LAB_1B3A's state, then LAB_1DA4 up to its test of the chest number, then LAB_1D5C
    for d, w in ((-10596, 0xffff), (-3126, 0), (-3124, 0xffff), (-3122, 0xffff)): e.w16(e.a4(d), w)
    e.events = []; e.waits = []; e.pending = []; e.log = []
    e.set_rng(v['rng'])
    e.agent = agent
    rec = e.alloc(128)
    e.uc.mem_write(rec, bytes.fromhex(v['chest']))
    try:
        if body:
            ret = body(e, rec)
        else:
            e.run_range(c_off('LAB_1DA4'), 0x504de)
            ret = e.call(c_off('LAB_1D5C'), [(rec, 4)], max_insn=2_000_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    return {'events': e.events, 'waits': e.waits, 'ret': -1 if ret & 0xffff == 0xffff else ret & 0xffff,
            'final': sha(e.picture()), 'rng_out': e.rng(), 'sounds': [x[1] for x in e.log if x[0] == 'sound'],
            'partyOut': [bytes(e.uc.mem_read(e.a4(-17922) + i * 0x1b0, 0x1b0)).hex() for i in range(n)],
            'globals': [e.r16(e.a4(d)) for d in GLOBALS],
            # with the user's messages the buffers hold the trap's name: hashes only
            'buffers': [sha(bytes(e.uc.mem_read(e.a4(d), k))) if v['retail'] else bytes(e.uc.mem_read(e.a4(d), k)).hex() for d, k in BUFFERS],
            'effectsOut': [e.r16(e.a4(-18138) + 2 * k) for k in range(11)], **(extra(e) if extra else {})}


def make_agent(r, v):
    keys = v['keys']
    st = {'n': 0, 'queue': []}

    def K(i): return {'k': keys[i]}

    def click(reg):
        x0, y0, x1, y1 = reg
        return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}

    def stray(): return {'c': [r.randrange(320), r.choice([r.randrange(8), r.randrange(200)])]}

    def agent(e, w):
        if 'n' in w:    # a pause
            if r.random() < 0.8: return {'t': w['n']}
            return {'t': r.randrange(w['n']), 'by': r.choice(['k', 'c']) if e.mouse else 'k'}
        if st['queue']: return st['queue'].pop(0)
        st['n'] += 1
        ctx, regs, mouse = e.ctx, w['regions'], e.mouse
        tired = st['n'] > 70
        if r.random() < 0.10: return {'t': r.choice([1, 1, 2, 5, 10, 11, 23])}
        if r.random() < 0.02 and mouse: return stray()
        if r.random() < 0.02: return {'k': r.choice([0x7f, 0x41, 0x61, 0x0d])}
        if ctx == 'menu':
            item = 4 if tired else r.choices(range(5), v['weights'])[0]
            if mouse and len(regs) >= 5: return click(regs[item])
            col, row = item // 3, item % 3
            st['queue'] = [K(1)] * 3 + [K(2)] * 3 + [K(3)] * col + [K(4)] * row + [K(5)]
            return st['queue'].pop(0)
        np_ = len(v['party'])
        if ctx == 'pick':
            if mouse and regs:
                k = np_ if r.random() < (0.5 if tired else 0.07) else r.randrange(np_)
                return click(regs[min(k, len(regs) - 1)])
            st['queue'] = [K(4)] + [K(r.choice([1, 2, 3, 4])) for _ in range(r.randrange(0, 4))] + [K(5)]
            if tired or r.random() < 0.07: st['queue'] = [K(5)]
            return st['queue'].pop(0)
        if ctx == 'disarm':
            if mouse and len(regs) >= 3:
                return click(regs[0 if tired else r.choice([0, 0, 1, 2, 2])])
            st['queue'] = [K(r.choice([2, 4, 4])) for _ in range(r.choice([0, 0, 1, 2]))] + [K(5)]
            return st['queue'].pop(0)
        if ctx == 'spell':
            if mouse and regs:
                if tired: return click(regs[6]) if len(regs) >= 10 else click(regs[-1])
                if len(regs) >= 10: return click(regs[r.choice([7, 8, 9, 9, 9, 9, 9, 9, r.randrange(len(regs))])])
                k = st.get('last')
                if k is not None and k < len(regs) and r.random() < 0.65: st['last'] = None; return click(regs[k])
                st['last'] = r.randrange(len(regs)) if r.random() < 0.15 else r.randrange(max(1, len(regs) - 1))
                return click(regs[st['last']])
            if tired: st['queue'] = [K(3), K(3), K(3), K(5), K(1), K(1), K(5)]
            else: st['queue'] = [K(r.choice([1, 2, 3, 4, 4])) for _ in range(r.choice([0, 0, 0, 1, 2]))] + [K(5)]
            return st['queue'].pop(0)
        e.abort = 'unknown wait'; e.uc.emu_stop()
        return K(0)
    return agent


def member_fields(r, known):
    f = {}

    def w16(o, x): f[o], f[o + 1] = (x >> 8) & 0xff, x & 0xff
    w16(36, r.choice([1, 3, 7, 12, 20, 60]))
    for o in (24, 28):        # current <= max, max > 0 (the member box's bars divide by the max)
        mx = r.choice([1, 8, 30, 90, 250]); x = r.choice([mx, r.randrange(mx + 1), 1])
        w16(o, min(x, mx)); w16(o + 2, mx)
    for d in range(6):
        mx = r.choice([0, 20, 60, 250, 250]); w16(40 + 4 * d, r.choice([mx, mx, r.randrange(mx + 1)])); w16(42 + 4 * d, mx)
    for o in (300, 303): f[o] = r.randrange(1, 19)
    for o in (304, 307, 323): f[o] = r.choice([1, 5, 10, 18, r.randrange(1, 100)])
    for o in range(338, 351): f[o] = r.choice([0, 0, 5, 30, 60])
    f[415] = r.choice([3, 4, 6, 13, r.randrange(14)])
    f[414] = r.randrange(3)
    f[417] = r.choice([0] * 9 + [1, 2, 3])
    f[420] = r.choice([0, 1, 4, 12])
    for k in range(10): f[290 + k] = r.choice([0] * 7 + [1, 6, 200, 255])
    for k in (2, 3): f[290 + k] = r.choice([0] * 9 + [3])
    bits = [0] * 11
    for sp in known + [r.randrange(82) for _ in range(2)]: bits[sp >> 3] |= 1 << (sp & 7)
    for k in range(11): f[392 + k] = bits[k]
    return {str(k): x for k, x in f.items()}


def vector(r, retail, pics_in):
    v = make_vector(r, retail)
    v['retail'] = retail
    known = r.sample(CHEST_SPELLS, r.randrange(4, 14))
    v['pos'] = r.sample(range(6), len(v['party']))
    for i, m in enumerate(v['party']):
        m['name'] = m['name'][:7]
        m['menu'] = member_fields(r, known)
        m['hands'] = [0xff, 0xff]
        m['cond'] = m['menu']['417']
    mask = 0
    for _ in range(r.choice([0, 1, 1, 2, 3, 6])): mask |= 1 << r.randrange(1, 16)
    if r.random() < 0.04: mask = 0
    chest = bytearray(r.randrange(256) for _ in range(44))
    struct.pack_into('>H', chest, 36, ((mask & 0xff) << 8) | (mask >> 8))     # TestBit reads bytes: bit k in byte k / 8
    chest[39] = r.choice([1, 1, 2, 2, 3])
    v['chest'] = bytes(chest).hex()
    v['level'] = r.randrange(14)
    v['mouse'] = r.choice([0, 1, 1])
    v['delay'] = r.choice([1, 2, 6])
    v['torch'] = r.randrange(2)
    v['target'] = 0
    v['bg'] = r.randrange(16)
    v['effects'] = [r.choice([0, 0, 40, r.randrange(1 << 16)]) for _ in range(11)]
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    v['weights'] = r.choice([[3, 2, 0.5, 4, 0.3], [1, 1, 0.2, 8, 0.2], [5, 3, 0.3, 1, 0.3], [1, 4, 1, 1, 1]])
    if not retail:
        t = synth_tables(r)
        sp = bytearray.fromhex(t['spells'])
        for s in CHEST_SPELLS:
            sp[6 * s] = r.randrange(6); sp[6 * s + 1] = r.choice([0, 1, 2]); sp[6 * s + 2] = r.randrange(1, 6)
        for s in range(82):
            if sp[6 * s] > 5: sp[6 * s] = 5
        t['spells'] = sp.hex()
        v['ptables'] = t
        v['hit'] = bytes(r.randrange(8, 180) for _ in range(440)).hex()
        m = v['msgs']
        m.update({str(i): text(r, 14) for i in TEXT})
        m.update({str(0x1451 + i): text(r, 8) for i in range(5)})
        m.update({str(0x14b4 + i): text(r, 14) for i in range(17)})
        m.update({str(0xfa0 + i): text(r, 14) for i in range(82)})
        m.update({str(i): text(r, 8) for i in (0x7eb, 0x7ec)})
        v['keys'] = r.sample([c for c in range(0x21, 0x60) if c != 0x41], 6)
        m[str(0x13ec)] = ''.join(chr(c) for c in v['keys'])
    return v


def synth_pool_chest(r):
    pics, sec8 = {}, {}
    for slot, pic in SLOTS:
        while True:
            data, n = synth_pic(r)
            if n >= 6 and len(data) <= 0x1400: break
        s = bytearray(synth_sec8(r, n, len(data)))
        for k in range(50): s[8 + k] = r.randrange(0, 150)
        for k in range(26): s[58 + k] = r.randrange(8, 120)
        for f in range(16): s[124 + 4 * f] = r.randrange(1, n - 2)
        for q in range(16): s[104 + q] = r.randrange(16)
        pics[pic], sec8[pic] = data, bytes(s)
    return pics, sec8


def features(v):
    f = {'mouse%d' % v['mouse'], 'ret%d' % v['ret'], 'kind%d' % bytes.fromhex(v['chest'])[39]} | {'spell%d' % s for s in v.get('cast', [])} | \
        {'trap%d' % v['sprung'] if 'sprung' in v else 'nosprung'} | {'ctx%s' % c for c in v.get('ctxs', [])} | {'sound%d' % s for s in v['sounds']}
    return f


def make(n, seed, retail=False, keep=0):
    r = pyrandom.Random(seed)
    files = retail_files() if retail else synth_files(r)
    if retail:
        pics, sec8 = retail_pool()
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    else:
        pics, sec8 = synth_pool_chest(r)
    V, tries = [], 0
    while len(V) < n and tries < 3 * n:
        tries += 1
        v = vector(r, retail, pics)
        if retail:
            v['msgs'] = dict(msgs_all)
            v['keys'] = [ord(ch) for ch in msgs_all[str(0x13ec)]]
        agent = make_agent(pyrandom.Random(r.getrandbits(32)), v)
        seen = {'cast': [], 'sprung': None, 'ctxs': set()}
        try:
            res = run_probe(v, files, agent, pics, sec8, seen)
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        except RuntimeError as ex:
            # the game's own divide trap: a cancelled target pick runs the spell on member -1, whose "record" (globals before the party) is zeros here
            if 'UC_ERR_EXCEPTION' not in str(ex): raise
            print('skip: CPU exception', str(ex)[:60], file=sys.stderr); continue
        out = dict(v, **res)
        out['cast'] = seen['cast']; out['ctxs'] = sorted(seen['ctxs'])
        if seen['sprung'] is not None: out['sprung'] = seen['sprung']
        if retail:
            out.pop('msgs', None); out.pop('keys', None)
        for k in ('weights', 'explore'): out.pop(k, None)
        V.append(out)
        if len(V) % 25 == 0: print(len(V), 'of', n, file=sys.stderr)
    if keep and len(V) > keep:
        V = pick_rich(V, keep)
    head = {'retail': retail}
    if not retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
        head['pics'] = {str(k): base64.b64encode(b).decode() for k, b in pics.items()}
        head['sec8'] = {str(k): base64.b64encode(b).decode() for k, b in sec8.items()}
    return dict(head, vectors=V)


def run_probe(v, files, agent, pics, sec8, seen):
    """run(), noting what was reached (spells cast, the trap, the waits' routines) for the choice of the committed subset"""
    def probe(e, w):
        if not hasattr(e, 'probed'):
            e.probed = True
            a = e.code(c_off('LAB_1C80'))
            e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: seen['cast'].append(e.r16(uc.reg_read(UC_M68K_REG_A7) + 6)), begin=a, end=a)
            a = e.code(c_off('LAB_1C0D'))
            e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: seen.__setitem__('sprung', e.r16(uc.reg_read(UC_M68K_REG_A7) + 4)), begin=a, end=a)
        seen['ctxs'].add(e.ctx)
        return agent(e, w)
    return run(v, files, probe, pics, sec8)


def pick_rich(V, keep):
    """rarest feature first: every feature in at least one kept vector, then up to 3, then short vectors up to `keep`"""
    from collections import Counter
    F = [features(v) for v in V]
    freq = Counter(x for f in F for x in f)
    size = [len(v['waits']) for v in V]
    seen, out, used = {}, [], set()
    for cap in (1, 3):
        for x in sorted(freq, key=lambda k: (freq[k], k)):
            for i in sorted(range(len(V)), key=lambda i: size[i]):
                if len(out) >= keep or seen.get(x, 0) >= cap: break
                if i in used or x not in F[i]: continue
                used.add(i); out.append(V[i])
                for y in F[i]: seen[y] = seen.get(y, 0) + 1
    out += [V[i] for i in sorted(range(len(V)), key=lambda i: size[i]) if i not in used][:keep - len(out)]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--keep', type=int, default=0); ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    d = make(a.n, a.seed, a.retail, a.keep)
    json.dump(d, open(a.out, 'w'), separators=(',', ':'))
    print(len(d['vectors']), 'vectors', file=sys.stderr)


if __name__ == '__main__':
    main()
