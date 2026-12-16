"""Wizardry 6 (Amiga) pass-26 oracle: the exploration options menu LAB_0898 with SEARCH LAB_06D1, OPEN LAB_071B and ORDER LAB_07EF run for real
(the game's own code under Unicorn on the play screen of screen4.py, as options.py does for pass 25).

Run for real, in addition to options.py's list: SEARCH LAB_06D1 with the hidden-door handler LAB_06C7, the hidden-trigger handler LAB_06CE, the
gate-bars routine LAB_0632 (resolver LAB_045D, packed-field helpers), FindEntitySlot, markFired LAB_05CD, OPEN LAB_071B with LAB_0717 and the
locked-door screen LAB_070D (its list menu and member pick), ORDER LAB_07EF with its member picks.

Stubs (logged): the force game LAB_06DD ('force', who, idx, the agent's return value) and the tumbler game LAB_06F9 ('lock', who, idx, value)
(LAB_06F9 is harnessed alone since pass 7; LAB_06DD in section 31), the timed delay LAB_0784 ('delay', n), the member box LAB_0751, the view redraw
LAB_057D, and everything options.py stubs (rest, save, the line editor, the pointer, the header write).

Recorded in addition to options.py: the maze block (-18462) and the entity block (-18458) after the run (hashes), the transient flag table
(-18290, 140 bytes), the order arrays (-15330, -15318), the tumbler thresholds (-10916), the entity cursor and treasure id, and LAB_0632's
uninitialised start region (the resolver is given an uninitialised local; the port is given the value recorded).

Usage: options2.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import hashlib, json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_A5, UC_M68K_REG_PC   # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
import npc_trade as NT                              # noqa: E402
import options as O                                 # noqa: E402

O.ITEM_CHOICES = [0, 0, 0, 4, 4, 4, 5, 5, 5, 7, 6, 2, 3, 8, 1]
GLOBALS = O.GLOBALS + (-18148, -15296, -18342, -18312, -10918, -10920)
BSZ = 2048


def sha(b): return hashlib.sha256(bytes(b)).hexdigest()[:16]


def run(v, files, agent):
    from screen4 import setup4, Abort
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: NT.emu_class()(f, msgs, picks=False))
    e.call(FLUSH)
    e.log = []
    e.junk = []
    install_cfunc(e, c_off('LAB_057D'), lambda e_, ap: e.log.append(['view']) and 0)
    install_cfunc(e, c_off('LAB_0751'), lambda e_, ap: e.log.append(['box', e.r16(ap)]) and 0)
    install_cfunc(e, c_off('LAB_0784'), lambda e_, ap: e.log.append(['delay', e.r16(ap)]) and 0)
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

    def minigame(tag):
        def f(e_, ap):
            who, idx = e.r16(ap), e.r16(ap + 2)
            val = agent(e, {tag: True})
            e.events.append({'s': val})
            e.log.append([tag, who, idx, val])
            return val & 0xffff
        return f
    install_cfunc(e, c_off('LAB_0808'), asked('rest'))
    install_cfunc(e, c_off('LAB_0870'), asked('save'))
    install_cfunc(e, c_off('LAB_06DD'), minigame('force'))
    install_cfunc(e, c_off('LAB_06F9'), minigame('lock'))

    def write(uc, a, s, u):
        e.log.append(['write', hashlib.sha256(bytes(e.uc.mem_read(e.a4(O.HDR), 0x19e))).hexdigest()[:16], e.r16(e.a4(-29830))])
        uc.reg_write(UC_M68K_REG_PC, e.code(O.WRITE_END))
    a = e.code(O.WRITE_AT); e.uc.hook_add(UC_HOOK_CODE, write, begin=a, end=a)

    def jh(uc, a_, s_, u_):      # LAB_0632's uninitialised start region for the resolver
        e.junk.append(e.r16(uc.reg_read(UC_M68K_REG_A5) - 8))
    a = e.code(0xcfda); e.uc.hook_add(UC_HOOK_CODE, jh, begin=a, end=a)
    R = O.ranges()
    e.menu = 0

    def at_input(uc, a_, s_, u_):
        ret = e.r32(uc.reg_read(UC_M68K_REG_A7)) - e.code(0)
        k = next((k for k, lo, hi in R if lo <= ret < hi), '?')
        e.ctx = (k, e.menu, uc.reg_read(UC_M68K_REG_A5))
    a = e.code(c_off('LAB_0798')); e.uc.hook_add(UC_HOOK_CODE, at_input, begin=a, end=a)
    a = e.code(c_off('LAB_07D2')); e.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_: setattr(e, 'menu', e.r16(uc.reg_read(UC_M68K_REG_A7) + 8)), begin=a, end=a)

    def idle(uc, a_, s_, u_):
        if e.pending and 'c' in e.pending[0]: e.events.append(e.pending.pop(0))
    a = e.code(0x11248); e.uc.hook_add(UC_HOOK_CODE, idle, begin=a, end=a)

    B = e.alloc(BSZ); L2 = e.alloc(BSZ)
    e.uc.mem_write(L2, bytes.fromhex(v['maze']))
    e.uc.mem_write(B, bytes.fromhex(v['ents']))
    e.w32(e.a4(-18462), L2)
    e.w32(e.a4(-18458), B)
    EW = e.alloc(4)
    e.w16(EW, 0x5555)
    e.w32(e.a4(-18306), EW)
    e.uc.mem_write(e.a4(O.HDR), bytes.fromhex(v['hdr']))
    e.uc.mem_write(e.a4(-10874), bytes(v['keys']) + b'\0')
    for d, w in ((-18330, v['region']), (-18334, v['px']), (-18332, v['py']), (-18328, v['face']), (-18340, v['level']), (-18148, v['cursor']),
                 (-11736, v['torch']), (-11722, v['tick']), (-18608, v['state2']), (-10886, v['k10886']), (-18342, v['last']),
                 (-18600, v['k18600']), (-15304, 0x7777), (-15100, 0x1111), (-15128, 0x2222), (-29830, v['k29830']), (-15296, 0x3333),
                 (-18312, 0x4444), (-10918, 0x5555), (-10920, 0x6666), (-10896, 0), (-18604, v['dly'])):
        e.w16(e.a4(d), w & 0xffff)
    for k, w in enumerate(v['orderA']): e.w16(e.a4(-15330) + 2 * k, w)
    for k, w in enumerate(v['picks']): e.w16(e.a4(-10916) + 2 * k, w)
    e.uc.mem_write(e.a4(-18290), bytes.fromhex(v['trans']))
    for d, x in zip(O.LONGS, v['clock']): e.w32(e.a4(d), x)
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
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': e.log, 'junk': e.junk,
            'partyOut': [bytes(e.uc.mem_read(P(i), 0x1b0)).hex() for i in range(n)],
            'globals': [e.r16(e.a4(d)) for d in GLOBALS], 'longs': [e.r32(e.a4(d)) for d in O.LONGS],
            'effectsOut': [e.r16(e.a4(-18138) + 2 * k) for k in range(11)],
            'hdrOut': bytes(e.uc.mem_read(e.a4(O.HDR), 0x19e)).hex(), 'encOut': e.r16(EW),
            'mazeOut': bytes(e.uc.mem_read(L2, BSZ)).hex(), 'entsOut': bytes(e.uc.mem_read(B, BSZ)).hex(),
            'transOut': bytes(e.uc.mem_read(e.a4(-18290), 140)).hex(),
            'orderOut': [e.r16(e.a4(-15330) + 2 * k) for k in range(6)] + [e.r16(e.a4(-15318) + 2 * k) for k in range(6)],
            'picksOut': [e.r16(e.a4(-10916) + 2 * k) for k in range(6)]}


def make_agent(r, v):
    base = O.make_agent(r, v)
    st = {'n': 0}

    def agent(e, w):
        if 'lock' in w or 'force' in w:
            st['n'] += 1
            return 0 if st['n'] > 6 else r.choice([0, 1, 1, 2])
        return base(e, w)
    return agent


def world(r, v):
    """the maze and entity blocks around the party's cell: secret-door features, hidden doors and triggers, locked doors, treasure spots"""
    l2 = bytearray(r.randrange(256) for _ in range(BSZ))
    grid = r.random() < .85
    for k in range(12):
        l2[480 + k] = (k % 4) * 8 + 2 if grid else r.randrange(0, 40)
        l2[492 + k] = (k // 4) * 8 + 2 if grid else r.randrange(0, 40)
    ents = bytearray(r.randrange(256) for _ in range(BSZ))
    reg, face = v['region'], v['face']
    px, py = v['px'], v['py']
    cell = reg * 64 + py * 8 + px

    def put(arr, base, idx, width, val):
        pos = width * idx
        a = base + (pos >> 3); s = pos & 7
        w = arr[a] | (arr[a + 1] << 8)
        w = (w & ~(((1 << width) - 1) << s)) | ((val & ((1 << width) - 1)) << s)
        arr[a] = w & 0xff; arr[a + 1] = (w >> 8) & 0xff
    if r.random() < .55:
        put(l2, 504, cell, 4, 5); put(l2, 888, cell, 2, face if r.random() < .8 else r.randrange(4))
    for k in range(144): ents[1440 + k] = r.choice([0, 0, 0, 5, 33, 79])
    for k in range(144):
        ents[1296 + k] = (reg + 1 + r.randrange(11)) % 12
        ents[1008 + k] = r.randrange(8); ents[1152 + k] = r.randrange(8)
        ents[864 + k] = r.choice([0, 1, 2, 3, 7, 8, 12])
    start = r.randrange(0, 120)
    cnt = r.choice([0, 1, 2, 2, 3, 4, 6])
    for k in range(12): ents[1728 + k] = r.randrange(0, 144)
    ents[1728 + reg] = start
    for i in range(start, min(144, start + cnt)):
        ents[1296 + i] = reg
        ents[1008 + i] = px if r.random() < .9 else r.randrange(8)
        ents[1152 + i] = py if r.random() < .9 else r.randrange(8)
        kind = r.choice([3, 7, 7, 7, 8, 8, 0, 5, 2, 16])
        ents[864 + i] = kind
        e = r.randrange(1 << 16)
        if kind == 7:
            e &= ~(3 << (face * 2)) & ~(3 << (face * 2 + 8)) & 0xffff
            e |= r.choice([0, 1, 2, 3, 1, 2]) << (face * 2)
            e |= r.choice([0, 2, 2, 2, 1, 3]) << (face * 2 + 8)
            if r.random() < .15: e = r.randrange(1 << 16)
        elif kind == 3:
            e = (e & ~(1 << 8)) | ((r.random() < .75) << 8)
            e = (e & ~(1 << 14)) | ((r.random() < .5) << 14)
            e = (e & ~(3 << 12)) | ((face if r.random() < .7 else r.randrange(4)) << 12)
        elif kind == 8:
            e = (e & ~(1 << 14)) | ((r.random() < .4) << 14)
            e = (e & ~(3 << 12)) | ((face if r.random() < .6 else r.randrange(4)) << 12)
        ents[576 + 2 * i] = e >> 8; ents[577 + 2 * i] = e & 0xff
        if r.random() < .8: ents[1440 + i] = r.choice([0, 0, 0, 5, 33, 79])
        if kind == 7 and r.random() < .5: ents[1584 + i] = (ents[1584 + i] & 0xe0) | r.choice([0, 1, 3, 9, 20, 31])
    if cnt and r.random() < .9:    # the region's slots end where another region begins (FindEntitySlot stops there)
        pass
    v['maze'] = bytes(l2).hex(); v['ents'] = bytes(ents).hex()


def vector(r, retail):
    v = O.vector(r, retail)
    v['px'] = r.randrange(8); v['py'] = r.randrange(8); v['face'] = r.randrange(4); v['level'] = r.randrange(0, 14)
    v['cursor'] = r.randrange(0, 144)
    v['last'] = r.randrange(12)
    v['dly'] = r.choice([1, 3, 8, 0x12])
    v['orderA'] = [r.randrange(1 << 16) for _ in range(6)]
    v['picks'] = [r.randrange(1 << 16) for _ in range(6)]
    v['trans'] = bytes(r.choice([0, 0, 0, 255, r.randrange(256)]) for _ in range(140)).hex()
    for k in ('encLo', 'encHi'): v.pop(k, None)
    world(r, v)
    return v


def features(v):
    f = O.features(dict(v, hdrOut=v['hdrOut'], hdr=v['hdr']))
    for x in v['log']:
        if x[0] in ('lock', 'force', 'delay', 'box'): f.add(x[0] if x[0] != 'box' else 'box')
    if v['globals'][0] == 0x15: f.add('state15')
    if v['mazeOut'] != v['maze']: f.add('mazeEdit')
    if v['transOut'] != v['trans']: f.add('transEdit')
    if v['orderOut'] != v['orderA'] + v['orderOut'][6:]: f.add('orderEdit')
    if v['picksOut'] != v['picks']: f.add('picks')
    if v['junk']: f.add('junk')
    return f


def make(n, seed, retail=False, keep=0):
    from screen import synth_files, retail_files
    from screen4 import Abort
    import base64, camp
    r = pyrandom.Random(seed)
    files = retail_files() if retail else synth_files(r)
    msgs_all = {}
    if retail:
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    V = []; tries = 0
    while len(V) < n and tries < 4 * n:
        tries += 1
        v = vector(r, retail)
        if retail:
            v['msgs'] = dict(msgs_all)
            v['keys'] = [ord(ch) for ch in msgs_all.get(str(0x7d1), '')]
        else:
            v['msgs'].update({str(i): NT.text(r, 9) or 'A' for i in (0x7f5, 0x7fb, 0x7fc, 0x7fd, 0x834, 0x835, 0x836, 0x83e)})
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
