"""Wizardry 6 (Amiga) pass-24 oracle: casting and using an item outside combat, run as the game's own code under Unicorn on the play
screen of screen4.py (real fonts, windows, text layer).

The options menu LAB_0898 (CODE+0x138ce) sets the state A4-18610 to 0x13 (SPELL) or 0x14 (USE) with the member in A4-15304; the main
loop then runs LAB_1DA6 (CODE+0x504f8), which calls LAB_1F67 (SPELL) or LAB_1F42 (USE) and sets the state back to 5. This harness runs
LAB_1DA6 whole with the state and member set, everything below it for real: the spell pick LAB_1EF7 (the combat pick's copy with the key
string A4-3088 and the member pick LAB_1DC8), the input wait LAB_1DB4 with its idle step (torch frame, view redraw, the ambient LAB_1DAE),
the blink LAB_1DB1, the item list LAB_1F39 / LAB_1EDB, the effects LAB_1EA4 (19 cases), KNOCK-KNOCK LAB_1E0A / LAB_1E04 / LAB_1E01, the
key-item check LAB_1ECB, the charge LAB_1DFB / LAB_1DEC, the row-18 line LAB_1DC6, the result line LAB_1E02, FindEntitySlot, setBit.

Stubs (logged): the view redraw LAB_057D (JT -32358, 'view'), the pause LAB_1DBE ('delay'), WIZARD EYE's map LAB_1E58 ('eye', the power),
the sound loader LAB_1DA9 ('sndload'; writes A4-15098 as the routine's first instruction does), the timer JT -32514 (silent, Emu3), the
sound player (Emu3, 'sound'). Item records (LoadRecord section 1) come from the vector; the message reader from the vector.

Recorded: the script, every wait's picture hash and region table, the final picture, the generator, the log, the party records, the party
effects A4-18138..-18118, the globals the routines write, the level's flag bytes A4-18290 / -30310, the door words A4-18146, a hash of the
entity block. Synthetic runs overwrite the spell table, realm pens, panel frame and stackable table; --retail keeps the user's tables,
fonts, portraits and messages (hashes only; items, inventories, world made up; ids the user's file lacks are added as 'msgsExtra').

Usage: camp.py OUT.json [--n N] [--seed S] [--retail] [--focus cast|use|mix] [--keep K]
"""
import hashlib, json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7       # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
import npc_trade as NT                              # noqa: E402

CAMP_CASES = [10, 15, 26, 30, 38, 39, 41, 46, 51, 53, 57, 60, 62, 64, 68, 70, 77, 80, 81]
CAMP_TEXT = [0x7ee, 0x7f0, 0x7f2, 0x841, 0x842, 0x843, 0x807, 0x7fe] + list(range(0xf6e, 0xf76))


def ranges():
    L = c_off
    base = L('LAB_1EF7') - L('LAB_1908')      # LAB_1EF7 is LAB_1908 instruction for instruction up to its target step
    return [('realm', L('LAB_1EF7'), L('LAB_191F') + base), ('list', L('LAB_191F') + base, L('LAB_192D') + base),
            ('power', L('LAB_192D') + base, L('LAB_1947') + base), ('item', L('LAB_1F42'), L('LAB_1F67')),
            ('pick', L('LAB_1DC8'), L('LAB_1DDF'))]


def world(r, v):
    """the level: an entity block (at -18458) with entities on and off the party's cell"""
    blk = bytearray(r.randrange(256) for _ in range(2048))
    reg, x, y = v['pose'][0], v['pose'][1], v['pose'][2]
    s0 = r.randrange(0, 120)
    blk[1728 + reg] = s0
    n = r.randrange(0, 8)
    for i in range(s0, min(0x90, s0 + n + 1)):
        last = i == s0 + n
        blk[1296 + i] = (reg + 1) % 12 if last else reg
        on = r.random() < 0.7
        blk[1008 + i] = x if on else r.randrange(8)
        blk[1152 + i] = y if on else r.randrange(8)
        blk[864 + i] = r.choice([7, 7, 0x13, 0x13, 0, 3, r.randrange(1, 26)])
        blk[1440 + i] = r.randrange(80)
        e_ = r.randrange(1 << 16)
        if r.random() < 0.6:
            fac = v['pose'][3]
            e_ = (e_ & ~(3 << (2 * fac))) | (r.choice([1, 2, 2, 0, 3]) << (2 * fac))
        struct.pack_into('>H', blk, 576 + 2 * i, e_)
        ids = v['whoIds'] if v['whoIds'] and r.random() < 0.7 else v['invIds']
        struct.pack_into('>H', blk, 2 * i, r.choice(ids) if ids and r.random() < 0.6 else r.randrange(1, 500))
        struct.pack_into('>H', blk, 288 + 2 * i, r.choice(ids) if ids and r.random() < 0.6 else r.randrange(1, 500))
        blk[1584 + i] = r.choice([0, 0, 1, 5, 13, 14, 20, r.randrange(256)]) if blk[864 + i] == 0x13 else r.choice([0, 0, 32, 1, 3, 8, 20, 31, r.randrange(256)])
    v['block'] = bytes(blk).hex()


def run(v, files, agent):
    from screen4 import setup4, Abort, sha
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: NT.emu_class()(f, msgs, picks=False))
    e.call(FLUSH)
    e.items = {int(k): bytes.fromhex(x) for k, x in v['items'].items()}
    install_cfunc(e, c_off('LAB_057D'), lambda e_, ap: e.log.append(['view']) and 0)
    install_cfunc(e, c_off('LAB_1DBE'), lambda e_, ap: e.log.append(['delay', e.r16(ap)]) and 0)
    install_cfunc(e, c_off('LAB_1E58'), lambda e_, ap: e.log.append(['eye', e.r16(ap)]) and 0)

    def sndload(e_, ap):
        n = e.r16(ap)
        e.w16(e.a4(-15098), n)
        e.log.append(['sndload', n])
        return 0
    install_cfunc(e, c_off('LAB_1DA9'), sndload)
    R = ranges()

    def at_input(uc, a, size, ud):
        ret = e.r32(uc.reg_read(UC_M68K_REG_A7)) - e.code(0)
        e.ctx = (next((k for k, lo, hi in R if lo <= ret < hi), '?'),)
    e.cases = []
    a = e.code(c_off('LAB_1EA4')); e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: e.cases.append(e.r16(uc.reg_read(UC_M68K_REG_A7) + 6)), begin=a, end=a)
    a = e.code(c_off('LAB_1DB4')); e.uc.hook_add(UC_HOOK_CODE, at_input, begin=a, end=a)

    def idle(uc, a_, s_, u_):      # keyboard mode: a click is never read; the loop takes its idle step
        if e.pending and 'c' in e.pending[0]: e.events.append(e.pending.pop(0))
    a = e.code(c_off('LAB_1DB8')); e.uc.hook_add(UC_HOOK_CODE, idle, begin=a, end=a)

    B = e.alloc(2048)
    e.uc.mem_write(B, bytes.fromhex(v['block']))
    e.w32(e.a4(-18458), B)
    reg, x, y, fac = v['pose']
    for d, w in ((-18330, reg), (-18334, x), (-18332, y), (-18328, fac), (-18340, v['level']), (-15098, v['snd']),
                 (-18148, v['cursor']), (-11736, v['torch']), (-11722, 3)):
        e.w16(e.a4(d), w & 0xffff)
    e.uc.mem_write(e.a4(-18290), bytes.fromhex(v['trans']))
    e.uc.mem_write(e.a4(-30310), bytes.fromhex(v['pers']))
    for k, w in enumerate(v['doors']): e.w16(e.a4(-18146) + 2 * k, w)
    for k, x_ in enumerate(v['effects']): e.w16(e.a4(-18138) + 2 * k, x_ & 0xffff)
    e.w16(e.a4(-9760), v['target'] & 0xffff)
    e.w16(e.a4(-18604), v['delay'])
    t = v.get('ptables')
    if t:
        e.uc.mem_write(e.a4(-31698), bytes.fromhex(t['spells']))
        for k, w in enumerate(t['pens']): e.w16(e.a4(-31916) + 2 * k, w & 0xffff)
        e.uc.mem_write(e.a4(-31206), bytes.fromhex(t['frame']))
        e.uc.mem_write(e.a4(-31716), bytes.fromhex(t['stack']))
    e.w16(e.a4(-10596), 0x1234)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 0x13 if v['kind'] == 'cast' else 0x14); e.w16(e.a4(-18608), 5)
    e.w16(e.a4(-15304), v['who'])
    e.log = []
    e.set_rng(v['rng'])
    e.agent = agent
    e.finished = False
    try:
        e.call(c_off('LAB_1DA6'), [], max_insn=1_500_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    P = lambda i: e.a4(-17922) + i * 0x1b0
    return {'cases': e.cases, 'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': e.log,
            'partyOut': [bytes(e.uc.mem_read(P(i), 0x1b0)).hex() for i in range(n)],
            'globals': [e.r16(e.a4(d)) for d in GLOBALS],
            'effectsOut': [e.r16(e.a4(-18138) + 2 * k) for k in range(11)],
            'transOut': bytes(e.uc.mem_read(e.a4(-18290), 140)).hex(), 'persOut': bytes(e.uc.mem_read(e.a4(-30310), 140)).hex(),
            'doorsOut': [e.r16(e.a4(-18146) + 2 * k) for k in range(4)],
            'blockOut': hashlib.sha256(bytes(e.uc.mem_read(B, 2048))).hexdigest()[:16]}


GLOBALS = (-9760, -3078, -3076, -18136, -18148, -15098, -11736, -11722, -10596, -18610, -7888)


def make_agent(r, v):
    st = {'ops': 0, 'queue': [], 'n': 0}
    keys = v['keys']

    def K(i): return {'k': keys[i]}

    def click(reg): x0, y0, x1, y1 = reg; return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}

    def stray(): return {'c': [r.randrange(320), r.choice([r.randrange(8), r.randrange(200)])]}

    def agent(e, w):
        if st['queue']: return st['queue'].pop(0)
        ctx = (e.ctx or ('?',))[0]
        regs = w['regions']
        st['n'] += 1
        tired = st['n'] > 60
        mouse = e.mouse
        if r.random() < 0.05: return stray()
        if r.random() < 0.03: return {'k': r.choice([0x7f, 0x41, 0x0d])}
        if ctx == 'pick':
            np_ = e.r16(e.a4(-15306))
            if mouse and regs:
                if r.random() < 0.08: return click(regs[min(np_, len(regs) - 1)])
                return click(regs[r.randrange(min(np_, len(regs)))])
            st['queue'] = [K(4)] + [K(r.choice([1, 2, 3, 3, 4])) for _ in range(r.randrange(0, 4))] + [K(5)]
            if r.random() < 0.06: st['queue'] = [K(5)]
            return st['queue'].pop(0)
        if ctx == 'item':
            st['ops'] += 1
            leave = st['ops'] > r.choice([3, 4, 6]) or tired
            if mouse and len(regs) >= 4:
                if leave: return click(regs[3])
                return click(regs[r.choice([0, 0, 0, 1, 2, 2, 3])])
            if leave: st['queue'] = [K(1), K(5)]
            else: st['queue'] = [K(r.choice([2, 4, 4, 4, 0] if r.random() < 0.8 else [1, 3, 2])) for _ in range(r.choice([0, 0, 1, 2, 3]))] + [K(5)]
            return st['queue'].pop(0)
        if ctx in ('realm', 'list', 'power'):
            st['ops'] += 1
            leave = st['ops'] > r.choice([5, 7, 10]) or tired
            if mouse and regs:
                if leave:
                    if ctx == 'power': return click(regs[-1])
                    return click(regs[6]) if len(regs) > 6 else stray()
                if ctx == 'realm':
                    if st.get('realm') is not None and r.random() < 0.6: return click(regs[st['realm']])
                    st['realm'] = r.randrange(min(6, len(regs))) if r.random() < 0.9 else r.randrange(len(regs))
                    return click(regs[st['realm']])
                if ctx == 'list': return click(regs[r.choice([7, 8, 9, 9, 9, r.randrange(len(regs))]) % len(regs)])
                if st.get('power') is not None and st['power'] < len(regs) and r.random() < 0.6: return click(regs[st['power']])
                st['power'] = r.randrange(max(1, min(2, len(regs) - 1))) if r.random() < 0.6 else r.randrange(len(regs))
                return click(regs[st['power']])
            if leave:
                st['queue'] = {'realm': [K(3), K(3), K(5)], 'list': [K(1)], 'power': [K(1)] * 7 + [K(5)]}[ctx]
            else:
                pool = {'realm': [1, 2, 3, 4, 4], 'list': [2, 4, 4], 'power': [1, 3, 3]}[ctx]
                st['queue'] = [K(r.choice(pool)) for _ in range(r.randrange(0, 3))] + [K(5)]
            return st['queue'].pop(0)
        e.abort = 'unknown wait'; e.uc.emu_stop()
        return K(0)
    return agent


def vector(r, retail, focus):
    from screen4 import synth_text
    v = NT.vector(r, retail, 'mix')
    for k in ('record', 'npc', 'bonus', 'stock', 'focus', 'pickReal'):
        v.pop(k, None)
    v['kind'] = focus if focus in ('cast', 'use') else r.choice(['cast', 'cast', 'use'])
    lvl = r.randrange(14)
    v['level'] = lvl
    # item records: the camp's spell cases, the level-key kind (+69 = 4, +24 = the level) and kind 5
    for k, x in list(v['items'].items()):
        b = bytearray.fromhex(x)
        d = r.random()
        if d < 0.45: struct.pack_into('>h', b, 28, r.randrange(1, 7) * 256 + r.choice(CAMP_CASES + [50, 56, r.randrange(82)]))
        elif d < 0.6: struct.pack_into('>h', b, 28, 0); b[69] = 4; struct.pack_into('>h', b, 24, lvl if r.random() < 0.7 else r.randrange(14)); b[26] = r.randrange(80); b[27] = r.randrange(80)
        elif d < 0.75: struct.pack_into('>h', b, 28, 0); b[69] = 5
        elif d < 0.9: struct.pack_into('>h', b, 28, 0)
        v['items'][k] = bytes(b).hex()
    ids = []
    for m in v['party']:
        f = {int(k): x for k, x in m['menu'].items()}
        for s in list(range(f[428])) + [10 + k for k in range(f[429])]:
            ids.append((f[64 + 8 * s] << 8) | f[65 + 8 * s])
        for d in range(6):   # spell points enough to cast now and then
            if r.random() < 0.6:
                mx = r.choice([20, 40, 99]); cur = r.choice([mx, r.randrange(mx + 1)])
                for o, x in ((40 + 4 * d, cur), (42 + 4 * d, mx)): f[o], f[o + 1] = x >> 8, x & 0xff
        if r.random() < 0.7:   # known spells: mostly the camp's cases
            bits = [0] * 11
            for sp in r.sample(CAMP_CASES, r.randrange(3, 12)) + [r.randrange(82)]: bits[sp >> 3] |= 1 << (sp & 7)
            for k in range(11): f[392 + k] = bits[k]
        if r.random() < 0.3:   # a hurt member
            mx = (f[26] << 8) | f[27]; cur = r.randrange(0, mx + 1)
            f[24], f[25] = cur >> 8, cur & 0xff
        m['menu'] = {str(k): x for k, x in f.items()}
    v['invIds'] = sorted(set(ids))
    v['who'] = r.randrange(len(v['party']))
    f = v['party'][v['who']]['menu']
    v['whoIds'] = sorted({(f[str(64 + 8 * s)] << 8) | f[str(65 + 8 * s)] for s in list(range(f['428'])) + [10 + k for k in range(f['429'])]})
    v['pose'] = [r.randrange(12), r.randrange(8), r.randrange(8), r.randrange(4)]
    v['snd'] = r.choice([0, 14, 20, r.randrange(256)])
    v['cursor'] = r.randrange(0x90)
    v['torch'] = r.randrange(2)
    v['trans'] = bytes(r.choice([0, 0, 0xff, r.randrange(256)]) for _ in range(140)).hex()
    v['pers'] = bytes(r.choice([0, 0, 0xff, r.randrange(256)]) for _ in range(140)).hex()
    v['doors'] = [r.choice([0, 1, 2, r.randrange(1 << 16)]) for _ in range(4)]
    v['delay'] = r.choice([2, 6, 20])
    world(r, v)
    if not retail:
        sp = bytearray.fromhex(v['ptables']['spells'])
        for s in CAMP_CASES: sp[6 * s + 1] = r.choice([0, 1, 2, 3])
        v['ptables']['spells'] = sp.hex()
        v['msgs'].update({str(i): NT.text(r, 14) for i in CAMP_TEXT})
        v['msgs'].update({str(i): NT.text(r, 10) for i in (0x7f3, 0x7eb, 0x7ec)})
        t = NT.text(r, 10); k = r.randrange(len(t) + 1)
        v['msgs'][str(0x7f1)] = t[:k] + '$' + t[k:]
        v['keys'] = r.sample(range(1, 0x20), 6)
        v['msgs'][str(0x7d1)] = ''.join(chr(c) for c in v['keys'])
    return v


def features(v):
    f = {'mouse%d' % v['mouse'], v['kind']} | {'case%d' % c for c in v['cases']}
    for x in v['log']:
        f.add(x[0] if x[0] != 'sound' else 'sound%d' % x[1])
    g = v['globals']
    if g[1]: f.add('msg%x' % g[1])
    if [x & 0xffff for x in v['effects']] != v['effectsOut']: f.add('effects')
    if v['transOut'] != v['trans']: f.add('flags')
    if g[3] != v['effects'][1] & 0xffff: f.add('levitate')
    return f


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
    V = []
    tries = 0
    while len(V) < n and tries < 4 * n:
        tries += 1
        v = vector(r, retail, focus)
        if retail:
            v['msgs'] = dict(msgs_all)
            v['keys'] = [ord(ch) for ch in msgs_all.get(str(0x7d1), '')]
        try:
            res = run(v, files, make_agent(pyrandom.Random(r.getrandbits(32)), v))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        out = dict(v, **res)
        out.pop('invIds', None); out.pop('whoIds', None)
        if retail:
            out.pop('msgs', None); out.pop('keys', None)
        V.append(out)
    if keep and len(V) > keep:
        V = pick_rich(V, keep)
    head = {'retail': retail, 'focus': focus}
    if not retail: head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    return dict(head, vectors=V)


def pick_rich(V, keep):
    """rarest feature first: every feature in at least one kept vector, then up to 3, then the rest in order up to `keep`"""
    from collections import Counter
    F = [features(v) for v in V]
    freq = Counter(x for f in F for x in f)
    seen, out, used = {}, [], set()
    for cap in (1, 3):
        for x in sorted(freq, key=lambda k: freq[k]):
            for i, f in enumerate(F):
                if len(out) >= keep or seen.get(x, 0) >= cap: break
                if i in used or x not in f: continue
                used.add(i); out.append(V[i])
                for y in f: seen[y] = seen.get(y, 0) + 1
    out += [v for i, v in enumerate(V) if i not in used][:keep - len(out)]
    return out


if __name__ == '__main__':
    outp = sys.argv[1]
    fi = sys.argv.index('--focus') if '--focus' in sys.argv else -1
    out = make(argv('--n', 30), argv('--seed', 1), '--retail' in sys.argv, sys.argv[fi + 1] if fi > 0 else 'mix', argv('--keep', 0))
    from collections import Counter
    c = Counter(x for v in out['vectors'] for x in features(v))
    print(len(out['vectors']), 'vectors', dict(c), file=sys.stderr)
    json.dump(out, open(outp, 'w'), separators=(',', ':'))
