"""Wizardry 6 (Amiga) pass-27 oracle: the options menu's REVIEW, state 0x11: LAB_1294 (CODE+0x30b50) with the character sheet LAB_14FE run whole as
the game's own code under Unicorn on the play screen of screen4.py.

Run for real: LAB_1294, LAB_14FE, the sheet's drawing (LAB_1446, frame LAB_12C1, left side LAB_12E4 with LAB_12CF / LAB_12DB / LAB_12E0, right
column LAB_1519), the command list LAB_1298, the input wait LAB_13F7, the picks LAB_1402 / LAB_1316, EQUIP LAB_15F5 whole, TRADE LAB_1453 with the
number line LAB_1451 / LAB_1447, EXAMINE LAB_1538, the bag LAB_1331, COMBINE LAB_1479, DROP LAB_1305.

Stubs (logged): spell LAB_13F0, use LAB_142C, skills LAB_143E, edit LAB_14F6, the timed delay LAB_005E, the input flush LAB_0170, the key queue
(as screen4.py; a blocking read asks the agent too).

Synthetic in every vector: the party records (all fields the sheet reads), the item records, the stack-kind table A4-31716, the realm pens
A4-31916, the merge recipes A4-30570; committed synthetic runs also carry fonts, portraits, status tables, message text and the armour-class
opening string at CODE+0x393f2. --retail keeps the user's fonts, portraits, status tables, messages and string (hashes only). EQUIP reads the
user's class tables in the game and in the port, so those vectors need the user's Bane. Party records are compared as hashes.

Usage: sheet.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import base64, hashlib, json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_A5   # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
import npc_trade as NT                              # noqa: E402
import equip as EQ                                  # noqa: E402

AC_AT = 0x393f2
GLOBALS = (-18610, -18608, -15304, -15302, -9066, -15306, -10596, -18598)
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
        return E(f, msgs, picks=False)
    e = setup4(v, files, emu=emu)
    e.call(FLUSH)
    e.log = []
    e.items = {int(k): bytes.fromhex(x) for k, x in v['items'].items()}
    for nm, tag in (('LAB_13F0', 'LAB_13F0'), ('LAB_142C', 'LAB_142C'), ('LAB_143E', 'LAB_143E'), ('LAB_14F6', 'LAB_14F6')):
        def stub(e_, ap, tag=tag):
            a = e.r16(ap + 10) if tag in ('LAB_13F0', 'LAB_142C') else None
            e.log.append([tag] if a is None else [tag, a]); return 0
        install_cfunc(e, c_off(nm), stub)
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
    e.w16(e.a4(-18604), v['dly'])
    R = [(k, c_off(a), c_off(b)) for k, a, b in (('menu', 'LAB_1298', 'LAB_12A9'), ('item', 'LAB_1316', 'LAB_1331'), ('who', 'LAB_1402', 'LAB_141D'),
                                                 ('equip', 'LAB_15F5', 'LAB_162F'))]
    e.ctx = ('?',)

    def at_input(uc, a_, s_, u_):
        ret = e.r32(uc.reg_read(UC_M68K_REG_A7)) - e.code(0)
        k = next((k for k, lo, hi in R if lo <= ret < hi), '?')
        a5 = uc.reg_read(UC_M68K_REG_A5)
        e.ctx = (k, a5)

    def hook(name, fn):
        a = e.code(c_off(name)); e.uc.hook_add(UC_HOOK_CODE, fn, begin=a, end=a)
    hook('LAB_13F7', at_input)
    hook('LAB_1448', lambda uc, a_, s_, u_: setattr(e, 'ctx', ('line', 0)))
    hook('LAB_1580', lambda uc, a_, s_, u_: setattr(e, 'ctx', ('press', 0)))
    hook('LAB_1581', lambda uc, a_, s_, u_: setattr(e, 'closing', e.r16(uc.reg_read(UC_M68K_REG_A5) - 172) == 0))
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 0x11); e.w16(e.a4(-18608), v['state2']); e.w16(e.a4(-15304), v['member']); e.w16(e.a4(-15302), 0x7777)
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
            'globals': [e.r16(e.a4(d)) for d in GLOBALS]}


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
        tired = st['n'] > 45
        mouse = e.r16(e.a4(-18598)) == 1
        if st['n'] > 120: e.abort = 'long run'; e.uc.emu_stop(); return K(5)
        if ctx == 'line':
            q = [{'k': r.choice([0x30, 0x31, 0x31, 0x32, 0x39, 0x35, 0x41, 8])} for _ in range(r.choice([0, 1, 1, 2, 3, 4, 9]))]
            st['queue'] = q + [{'k': 13}]
            return st['queue'].pop(0)
        if ctx == 'press':
            if mouse and r.random() < 0.5: return {'c': [r.randrange(320), r.randrange(200)]}
            return {'k': r.choice([13, 13, 13, 0x41, keys[5] if keys[5] == 13 else 13])}
        if mouse and not tired and r.random() < 0.04: return {'c': [r.randrange(320), r.randrange(200)]}
        if not tired and r.random() < 0.02: return {'k': 0x7f}
        if ctx == 'menu':
            msg = e.r16(a5 + 12)
            if msg == 301:
                fp = e.r32(a5 + 14)
                flags = [e.r16(fp + 2 * i) for i in range(12)]
                shown = [i for i in range(12) if flags[i] == 1]
                if tired: t = 11
                else: t = r.choice([x for x in focus if x in shown] or [11])
                pos = shown.index(t)
                if mouse: return click(regs[pos])
                sel = e.r16(a5 + 28)
                q = [K(3)] * max(0, pos // 2 - sel // 2) + [K(1)] * max(0, sel // 2 - pos // 2)
                q += [K(2)] * max(0, sel % 2 - pos % 2) + [K(4)] * max(0, pos % 2 - sel % 2)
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


def vector(r, retail, focus):
    from screen import make_vector
    v = make_vector(r, retail)
    v['explore'] = True
    kinds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
    pool = r.sample(range(1, 500), 12)
    items = {i: item_record(r, i, r.choice(kinds)) for i in pool}
    v['items'] = {str(i): b.hex() for i, b in items.items()}
    for i, m in enumerate(v['party']):
        f = member_fields(r, i, items, len(v['party']))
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
    v['focus'] = focus
    v['keys'] = r.sample([c for c in range(1, 0x30) if c not in (8, 13)], 5) + [13] if not retail else []
    v['stack'] = [r.choice([0, 0, 1]) for _ in range(20)]
    v['pens'] = [r.choice([2, 4, 5, 9, 11, 12]) for _ in range(6)]
    rec = []
    for _ in range(9):
        a, b = r.sample(pool[:6], 2) if r.random() < 0.8 else r.sample(pool, 2)
        rec += [a, b, r.choice(pool)]
    v['recipes'] = rec
    v['dly'] = r.choice([1, 3, 18])
    if not retail:
        v['eq'] = EQ.synth_tables(r, EQ.table_layout())
        v['ac'] = (bytes([32, r.choice(b'([<{')]) + b'\0\0').hex()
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
        m['451'] = ''.join(r.choice(LET) for _ in range(2)); m['452'] = t(4)
        m['454'] = ''.join(r.choice(LET) for _ in range(11)); m['455'] = ''.join(r.choice(LET) for _ in range(2)); m['456'] = ''.join(r.choice(LET) for _ in range(14))
        for k in range(1550, 1568): m[str(k)] = t(16)
        for k in range(5500, 5509): m[str(k)] = t(16)
        for k in range(4000, 4090): m[str(k)] = t(16)
        for k in range(0xbea, 0xbf3): m[str(k)] = t(6)
    return v


def features(v):
    f = {'mouse%d' % v['mouse'], 'party%d' % len(v['party']), 'state2_%d' % v['state2']}
    for x in v['log']: f.add(x[0] if x[0] != 'sound' else 'sound%d' % x[1])
    f.add('waits%d' % min(len(v['waits']) // 8, 6))
    f |= set(v.get('did', []))
    return f


FOCUS = [[0], [0, 3], [2], [2, 4], [3], [4], [4, 7], [5], [5, 0], [6, 7], [1, 8, 9, 10], [10, 3], list(range(11)), list(range(12))]


def make(n, seed, retail=False, keep=0):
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
        focus = FOCUS[tries % len(FOCUS)]
        tries += 1
        v = vector(r, retail, focus)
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
    out = make(argv('--n', 30), argv('--seed', 1), '--retail' in sys.argv, argv('--keep', 0))
    from collections import Counter
    c = Counter(x for v in out['vectors'] for x in features(v))
    print(len(out['vectors']), 'vectors', dict(sorted(c.items())), file=sys.stderr)
    json.dump(out, open(sys.argv[1], 'w'), separators=(',', ':'))
