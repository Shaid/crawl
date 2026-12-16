"""Wizardry 6 (Amiga) pass-25 oracle: the exploration options menu LAB_0898 (CODE+0x138ce), run whole as the game's own code under Unicorn on
the play screen of screen4.py (real fonts, windows, text layer, the exploration command window).

Run for real: LAB_0898 (window, row-18 title, the nine items, the dispatch), the list menu LAB_07D2 with its highlight LAB_07D1 and input
wait LAB_0798 (keys through A4-10874, clicks through JT -32616, the idle step: torch frame + view redraw every tenth pass, else LAB_072B's
ambient sound), the member pick LAB_0768 / LAB_0767, the gate LAB_081A, the timer tick LAB_07A0, the encounter pick LAB_0732 / LAB_072E
(after an interrupted rest), the DISK menu LAB_0890, the configuration screen LAB_082B with its value printer LAB_0820, the row-18 text
LAB_078D, JT -32622 (CODE+0xe04).

Stubs (logged): SEARCH LAB_06D1 ('search'), OPEN LAB_071B ('open'), ORDER LAB_07EF ('order'), REST LAB_0808 ('rest', the agent's 0 / 1:
ported and harnessed alone, itemuse.ts restParty / combat4.py rest), the save LAB_0870 ('save', the agent's return value), the member box
LAB_0751 ('box'), the view redraw LAB_057D ('view'), the line editor JT -32352 (CODE+0xb41c, 'edit'), the pointer on / off JT -32400 /
-32394 ('ptr'), the configuration's file write CODE+0x130ce..0x131a8 ('write': a hash of the 0x19e bytes at A4-30310 and A4-29830; the code
skipped is the path build, the disk request, open / seek / write / close), the sound player ('sound', screen3.Emu3), timers.

Recorded: the script, every wait's picture hash and region table, the final picture, the generator, the log, the party records, the party
effects, the globals the routines write, the 0x19e-byte configuration block A4-30310 (synthetic in every vector), the clock longs, the
encounter word. Synthetic runs carry their fonts, portraits, tables and message text; --retail keeps the user's fonts, portraits, tables
and messages (hashes only; the party, configuration block and world are made up).

Usage: options.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import hashlib, json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_A5, UC_M68K_REG_PC   # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
import npc_trade as NT                              # noqa: E402

MENU_TEXT = [0x7d2] + list(range(0x7d5, 0x7de)) + [0x7ea, 0x7eb, 0x7ec, 0x7ed, 0x7ef]
DISK_TEXT = [0x898] + list(range(0x899, 0x89f))
CONF_TEXT = list(range(0x8fc, 0x906)) + list(range(0x92e, 0x934)) + [0x935, 0x936, 0x937, 0x938, 0x939, 0x93b, 0x93c, 0x93d]
HDR = -30310          # the 0x19e-byte block LAB_082B writes back to the scenario header file
GLOBALS = (-18610, -18608, -15304, -10890, -11736, -11722, -18602, -18598, -15100, -15128, -10886, -18594, -18596)
LONGS = (-18302, -18294, -18298)
WRITE_AT, WRITE_END = 0x130ce, 0x131a8
ITEM_CHOICES = [7, 7, 7, 2, 3, 6, 1, 0, 4, 5, 8]      # the keyboard agent's weights over the main menu (options2.py overrides)


def ranges():
    L = c_off
    return [('menu', L('LAB_07D2'), L('LAB_07EF')), ('pick', L('LAB_0768'), L('LAB_0784')), ('settings', L('LAB_082B'), L('LAB_0870'))]


def run(v, files, agent):
    from screen4 import setup4, Abort, sha
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: NT.emu_class()(f, msgs, picks=False))
    e.call(FLUSH)
    e.log = []
    for nm, tag in (('LAB_06D1', 'search'), ('LAB_071B', 'open'), ('LAB_07EF', 'order')):
        install_cfunc(e, c_off(nm), lambda e_, ap, tag=tag: e.log.append([tag]) and 0)
    install_cfunc(e, c_off('LAB_057D'), lambda e_, ap: e.log.append(['view']) and 0)
    install_cfunc(e, c_off('LAB_0751'), lambda e_, ap: e.log.append(['box', e.r16(ap)]) and 0)
    install_cfunc(e, 0xb41c, lambda e_, ap: e.log.append(['edit']) and 0)
    install_cfunc(e, 0x42da, lambda e_, ap: e.log.append(['ptr', 1]) and 0)
    install_cfunc(e, 0x430a, lambda e_, ap: e.log.append(['ptr', 0]) and 0)

    def asked(tag):
        def f(e_, ap):
            val = agent(e, {tag: True})
            e.events.append({'s': val})
            e.log.append([tag, val])
            return val & 0xffff
        return f
    install_cfunc(e, c_off('LAB_0808'), asked('rest'))
    install_cfunc(e, c_off('LAB_0870'), asked('save'))

    def write(uc, a, s, u):
        e.log.append(['write', hashlib.sha256(bytes(e.uc.mem_read(e.a4(HDR), 0x19e))).hexdigest()[:16], e.r16(e.a4(-29830))])
        uc.reg_write(UC_M68K_REG_PC, e.code(WRITE_END))
    a = e.code(WRITE_AT); e.uc.hook_add(UC_HOOK_CODE, write, begin=a, end=a)
    R = ranges()
    e.menu = 0

    def at_input(uc, a_, s_, u_):
        ret = e.r32(uc.reg_read(UC_M68K_REG_A7)) - e.code(0)
        k = next((k for k, lo, hi in R if lo <= ret < hi), '?')
        e.ctx = (k, e.menu, uc.reg_read(UC_M68K_REG_A5))
    a = e.code(c_off('LAB_0798')); e.uc.hook_add(UC_HOOK_CODE, at_input, begin=a, end=a)
    a = e.code(c_off('LAB_07D2')); e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: setattr(e, 'menu', e.r16(uc.reg_read(UC_M68K_REG_A7) + 8)), begin=a, end=a)

    def idle(uc, a_, s_, u_):      # keyboard mode: a click is never read; the loop takes its idle step
        if e.pending and 'c' in e.pending[0]: e.events.append(e.pending.pop(0))
    a = e.code(0x11248); e.uc.hook_add(UC_HOOK_CODE, idle, begin=a, end=a)

    B = e.alloc(1400)
    e.uc.mem_write(B, bytes(1400))
    e.uc.mem_write(B, bytes.fromhex(v['encLo']))
    e.uc.mem_write(B + 1322, bytes.fromhex(v['encHi']))
    e.w32(e.a4(-18462), B)
    EW = e.alloc(4)
    e.w16(EW, 0x5555)
    e.w32(e.a4(-18306), EW)
    e.uc.mem_write(e.a4(HDR), bytes.fromhex(v['hdr']))
    e.uc.mem_write(e.a4(-10874), bytes(v['keys']) + b'\0')
    for d, w in ((-18330, v['region']), (-11736, v['torch']), (-11722, v['tick']), (-18608, v['state2']), (-10886, v['k10886']),
                 (-18600, v['k18600']), (-15304, 0x7777), (-15100, 0x1111), (-15128, 0x2222), (-29830, v['k29830'])):
        e.w16(e.a4(d), w & 0xffff)
    for d, x in zip(LONGS, v['clock']): e.w32(e.a4(d), x)
    for k, x in enumerate(v['effects']): e.w16(e.a4(-18138) + 2 * k, x & 0xffff)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 5)
    e.set_rng(v['rng'])
    e.agent = agent
    try:
        e.call(c_off('LAB_0898'), [], max_insn=1_500_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    P = lambda i: e.a4(-17922) + i * 0x1b0
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': e.log,
            'partyOut': [bytes(e.uc.mem_read(P(i), 0x1b0)).hex() for i in range(n)],
            'globals': [e.r16(e.a4(d)) for d in GLOBALS], 'longs': [e.r32(e.a4(d)) for d in LONGS],
            'effectsOut': [e.r16(e.a4(-18138) + 2 * k) for k in range(11)],
            'hdrOut': bytes(e.uc.mem_read(e.a4(HDR), 0x19e)).hex(), 'encOut': e.r16(EW)}


def make_agent(r, v):
    st = {'queue': [], 'n': 0}
    keys = v['keys']

    def K(i): return {'k': keys[i]}

    def click(reg): x0, y0, x1, y1 = reg; return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}

    def stray(): return {'c': [r.randrange(320), r.choice([r.randrange(8), r.randrange(200)])]}

    def agent(e, w):
        if 'rest' in w: return r.choice([0, 0, 1])
        if 'save' in w: return r.choice([0, 0, 1, 0xffff])
        if st['queue']: return st['queue'].pop(0)
        ctx, menu, a5 = e.ctx or ('?', 0, 0)
        regs = w['regions']
        st['n'] += 1
        tired = st['n'] > 40
        mouse = e.r16(e.a4(-18598)) == 1
        if not tired and r.random() < 0.05: return stray()
        if not tired and r.random() < 0.03: return {'k': r.choice([0x7f, 0x41, keys[0]])}
        if ctx == 'menu':
            if mouse and regs:
                if tired: return click(regs[-1])
                if menu == 0x7d5 and r.random() < 0.3: return click(regs[-2])
                if menu == 0x7d5 and r.random() < 0.35: return click(regs[r.choice([1, 2, 3, 2, 3])] if len(regs) > 3 else regs[0])
                if menu == 0x899 and r.random() < 0.5 and len(regs) > 3: return click(regs[3])
                return click(regs[r.randrange(len(regs))])
            if tired: st['queue'] = [K(3)] * 3 + [K(4)] * 3 + [K(5)]
            elif r.random() < 0.6:      # walk to a chosen item: the list's selection -6(A5) and count -4(A5)
                sel, n = e.r16(a5 - 6), e.r16(a5 - 4)
                np_ = e.r16(e.a4(-15306))
                if menu == 0x7d5:
                    item = r.choice(ITEM_CHOICES)
                    t = item - (1 if np_ < 2 and item > 5 else 0)
                else:
                    t = r.choice([0, 1, 0, 1, 2] if menu == 0x834 else [3, 3, 3, 0, 1, 2, 4])
                t = min(t, n - 1)
                q = []
                q += [K(3)] * max(0, t // 3 - sel // 3) + [K(1)] * max(0, sel // 3 - t // 3)
                q += [K(4)] * max(0, t % 3 - sel % 3) + [K(2)] * max(0, sel % 3 - t % 3)
                st['queue'] = q + [K(5)]
            else: st['queue'] = [K(r.choice([1, 2, 3, 4, 4])) for _ in range(r.randrange(0, 5))] + [K(5)]
            return st['queue'].pop(0)
        if ctx == 'pick':
            np_ = e.r16(e.a4(-15306))
            if mouse and regs:
                if tired or r.random() < 0.1: return click(regs[min(np_, len(regs) - 1)])
                return click(regs[r.randrange(min(np_, len(regs)))])
            if tired: return K(5)
            st['queue'] = [K(4)] + [K(r.choice([1, 2, 3, 3, 4])) for _ in range(r.randrange(0, 4))] + [K(5)]
            if r.random() < 0.08: st['queue'] = [K(5)]
            return st['queue'].pop(0)
        if ctx == 'settings':
            sel = (e.r16(a5 - 10) ^ 0x8000) - 0x8000
            if mouse and regs:
                if tired or r.random() < 0.12: return click(regs[-1])
                return click(regs[r.randrange(len(regs))])
            if tired: return K(5) if sel == -1 else K(2)
            if st['n'] > 25 and r.random() < 0.5: return K(5) if sel == -1 else K(2)
            return K(r.choice([1, 1, 2, 3, 3, 3, 4, 4, 5]))
        e.abort = 'unknown wait'; e.uc.emu_stop()
        return K(0)
    return agent


def vector(r, retail):
    from screen import make_vector
    from screen4 import synth_menu_fields
    v = make_vector(r, retail)
    v['explore'] = True
    for i, m in enumerate(v['party']):
        f = synth_menu_fields(r, i)
        f[417] = r.choice([0, 0, 0, 0, 1, 3]); f[292] = r.choice([0] * 6 + [3]); f[293] = r.choice([0] * 6 + [2])
        f[428] = r.choice([0, 1, 2, 4])
        m['menu'] = {str(k): x for k, x in f.items()}
    v['mouse'] = r.choice([0, 1, 1])
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    hdr = bytearray(r.randrange(256) for _ in range(0x19e))
    o = lambda d: d - HDR
    for d, n in ((-29922, 20), (-29982, 20), (-29962, 20)):
        s = bytes(r.choice(b'ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789') for _ in range(r.randrange(0, 12)))
        hdr[o(d):o(d) + n] = s + bytes(n - len(s))
    hdr[o(-29902)] = r.choice([0, 1, 2, 3, 4, 5, r.randrange(8)])
    hdr[o(-29901)] = r.choice([0, 1, 16, 128, 254, 255, r.randrange(256)])
    hdr[o(-29899)] = r.choice([0, 1, 2, r.randrange(3)])
    hdr[o(-29898)] = r.choice([0, 1])
    hdr[o(-29897)] = r.choice([0, 1, 2])
    v['hdr'] = bytes(hdr).hex()
    v['k29830'] = r.choice([0, 0, 1])
    v['keys'] = r.sample(range(1, 0x20), 6) if not retail else []
    v['region'] = r.randrange(12)
    v['torch'] = r.randrange(2)
    v['tick'] = r.randrange(10)
    v['state2'] = r.choice([5, 5, 0x17, 8])
    v['k10886'] = r.choice([0, 0, 1])
    v['k18600'] = r.choice([0, 0x1000, 0x1000, r.randrange(1 << 16)])
    v['clock'] = [r.randrange(0, 1 << 20), r.randrange(0, 1 << 12), r.randrange(0, 1 << 20)]
    v['effects'] = [r.choice([0, 0, 1, r.randrange(300)]) for _ in range(11)]
    v['encLo'] = bytes(r.randrange(256) for _ in range(192)).hex()     # the encounter table block (-18462): monster ids, group*12 + column*3 + tier
    v['encHi'] = bytes(r.randrange(256) for _ in range(26)).hex()      # +1322: the levels' group nibbles, +1334: their chance bytes
    if not retail:
        v['msgs'].update({str(i): NT.text(r, 9) or 'A' for i in MENU_TEXT + DISK_TEXT + CONF_TEXT})
        v['msgs'][str(0x7d1)] = ''.join(chr(c) for c in v['keys'])
    return v


def features(v):
    f = {'mouse%d' % v['mouse'], 'party%d' % len(v['party'])}
    for x in v['log']: f.add(x[0] if x[0] not in ('sound', 'rest', 'save', 'ptr') else '%s%d' % (x[0], x[1]))
    g = v['globals']
    f.add('state%x' % g[0])
    if v['hdrOut'] != v['hdr']: f.add('hdr')
    if v['longs'] != v['clock']: f.add('clock')
    f.add('waits%d' % min(len(v['waits']) // 8, 4))
    return f


def make(n, seed, retail=False, keep=0):
    from screen import synth_files, retail_files
    from screen4 import Abort
    from camp import pick_rich
    import base64
    import camp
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
        v = vector(r, retail)
        if retail:
            v['msgs'] = dict(msgs_all)
            v['keys'] = [ord(ch) for ch in msgs_all.get(str(0x7d1), '')]
        try:
            res = run(v, files, make_agent(pyrandom.Random(r.getrandbits(32)), v))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        out = dict(v, **res)
        if retail:
            out.pop('msgs', None); out.pop('keys', None)
        V.append(out)
    if keep and len(V) > keep:
        camp.features = features
        V = pick_rich(V, keep)
    head = {'retail': retail}
    if not retail: head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    return dict(head, vectors=V)


if __name__ == '__main__':
    out = make(argv('--n', 30), argv('--seed', 1), '--retail' in sys.argv, argv('--keep', 0))
    from collections import Counter
    c = Counter(x for v in out['vectors'] for x in features(v))
    print(len(out['vectors']), 'vectors', dict(sorted(c.items())), file=sys.stderr)
    json.dump(out, open(sys.argv[1], 'w'), separators=(',', ':'))
