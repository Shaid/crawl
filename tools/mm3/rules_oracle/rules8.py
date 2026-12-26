"""Pass 8: square events (OV4+0x9B86) and the three field routines they call (test OV4+0xDBBA, take/give OV4+0xCB20,
set OV4+0xD83E). Everything they call is a logging stub with a scripted answer; all game data is made up here.

    rules8.py events|cond|take|set <out.json> [--n N]        rules8.py subset <in.json> <out.json.gz> --n N
"""
import sys, json, gzip, random
from emu import Emu, A4V, HEAP
from harness import Rec

def jt(e, d):
    from emu import jt_target
    name = jt_target(e.X, d)
    if name.startswith('F_'): return e.code(int(name[2:], 16))
    seg, off = name[2:].split('_')
    return e.ov(int(seg), int(off, 16))

def longs(e, sp, shape):
    """arguments by shape: 'w' a word, 'l' a long"""
    out, a = [], sp
    for c in shape:
        if c == 'w': out.append(e.r16(a)); a += 2
        else: out.append(e.r32(a)); a += 4
    return out

def stubber(e, addr, name, shape='', ret=False, keep=None, effect=None):
    def argfn(e2, sp):
        v = longs(e2, sp, shape)
        return keep(e2, v) if keep else v
    def fn(e2, sp):
        r = None
        if ret:
            r = e2.script['rets'].pop(0) if e2.script['rets'] else 0
        if effect: effect(e2, sp)
        return r
    e.stub(addr, name, fn=fn, argfn=argfn)

OV = lambda e, off: e.ov(4, off)

def events_emu():
    e = Emu(); e.script = {}
    ovbase = e.ov(4, 0)
    end = lambda e2, sp: e2.w16(e2.g(0x334a), 0)           # a service: no events left, so the rescan ends
    def lock(e2, sp):
        if e2.script['lock70e2']: e2.w8(e2.g(0x70e2), 0xff)
    mine = lambda a: a - ovbase if 0 <= a - ovbase < 0x20000 else a     # an address inside the overlay, as an offset
    loc = lambda a: 1 if 0x500000 <= a < 0x600000 else a                  # a buffer in the stack frame
    def fmt(e2, v):
        d, f = v[0], v[1] - ovbase
        if f == 0xb5cf: return [d, f, mine(v[2]), mine(v[3])]
        if 0 <= f < 0x20000: return [d, f, v[2]]
        return [d, v[1], v[2]]                                             # the event's own string as format
    S = lambda d, name, *a, **k: stubber(e, jt(e, d), name, *a, **k)
    O = lambda off, name, *a, **k: stubber(e, OV(e, off), name, *a, **k)
    S(-0x7c86, 'copy', 'lll', keep=lambda e2, v: [loc(v[0]), v[1], v[2]])
    S(-0x7c56, 'strcpy', 'll', keep=lambda e2, v: [loc(v[0]), mine(v[1])])
    S(-0x7c98, 'format', 'llll', keep=fmt)
    S(-0x7fda, 'close', 'w')
    S(-0x7fe0, 'open', 'wwwwwwwwl')
    S(-0x7fe6, 'print', 'l')
    S(-0x7e4e, 'sound', 'w')
    S(-0x7d82, 'fc934', 'w')
    S(-0x7ef6, 'f794c')
    S(-0x7d58, 'fd1ae')
    S(-0x7d94, 'fc7f8')
    S(-0x7ec6, 'f81a8')
    S(-0x7cc2, 'f12fae')
    S(-0x7f38, 'rand', 'ww', ret=True)
    S(-0x7de8, 'fbef6')
    for d, n in ((-0x7a26, 'svc0'), (-0x79f6, 'svc1'), (-0x7a1e, 'svc2'), (-0x7a0e, 'svc4'), (-0x7a06, 'svc5'),
                 (-0x79fe, 'svc6'), (-0x79d6, 'svc7'), (-0x79de, 'svc8')):
        S(d, n, effect=end)
    S(-0x7a16, 'svc3', ret=True, effect=end)
    S(-0x79ee, 'talk', 'wllww', ret=True, keep=lambda e2, v: [v[0], v[3], v[4]])
    O(0x0, 'redraw')
    O(0x98b4, 'cross')
    O(0x8aee, 'f8aee')
    O(0x97e6, 'loadmap', 'w')
    O(0x60, 'startsq')
    O(0x68e, 'setwall', 'wwww')
    O(0x3da, 'wall', 'www', ret=True)
    O(0x13b36, 'answer', 'wll', ret=True, keep=lambda e2, v: [v[0]])
    O(0x13e14, 'reward')
    O(0xdbba, 'cond', 'wlww', ret=True)
    O(0xcb20, 'take', 'wlwlw', ret=True)
    O(0xd83e, 'set', 'wlw')
    O(0xe16e, 'lock', 'wlwlwlw', ret=True, effect=lock)
    O(0xed8e, 'trap', 'www')
    O(0xebcc, 'ebcc', ret=True)
    O(0xc222, 'pick', ret=True)
    return e

OPS = [0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
       28, 29, 30, 31, 32, 33, 34]
TYPES = [0, 8, 0x10, 0x15, 0x19, 0x22, 0x23, 0x2c, 0x42, 0x43, 0x52, 0x4f, 0x41]

def made_event(rnd, op):
    p = [rnd.choice(TYPES)] + [rnd.choice(TYPES + [1, 2, 3, 7]) for _ in range(14)]
    if op == 0x11: p[0] = rnd.randrange(11)
    if op == 0xf: p[0] = rnd.choice((0, 1, 3, 9))
    if op in (7, 0x1f): p[0] = rnd.choice((0, 5, 5, 9, 0x2a, 0x6a))
    if op == 0x10: p[0] = rnd.randrange(8)
    if op == 0x13: p[2] = rnd.choice((0, 1, 2, 3, 4))
    if op == 0x17: p[1] = rnd.randrange(1, 3)
    if op == 0x18: p[0] = rnd.randrange(4); p[1] = rnd.randrange(34)
    if op in (0x19,): p = [rnd.randrange(2), rnd.randrange(2), rnd.randrange(3)] + p[3:]
    if op == 0x20 or op == 1: p[0] = rnd.randrange(4)
    if op in (0x15, 5): p = [rnd.randrange(4) for _ in range(15)]
    if rnd.random() < .25: p[rnd.randrange(1, 9)] = rnd.randrange(0x80, 0x100)     # bytes the runner reads as negative
    return p

def events_setup(rnd, meta):
    def setup(e):
        g = e.g
        e.uc.mem_write(0x5e0000, bytes(0x10000))          # a clean stack: the runner reads locals it never set
        x, y, face = rnd.randrange(3), rnd.randrange(3), rnd.randrange(4)
        e.w8(g(-0x1667), x); e.w8(g(-0x1666), y); e.w8(g(-0x1668), face)
        count = rnd.choice((1, 3, 6, 8))
        e.w8(g(-0x1672), count)
        buf, sbase = HEAP + 0x100, HEAP + 0x8000
        e.w32(g(0xcb6), buf); e.w32(g(0xcba), sbase); e.w32(g(-0x104e), 0)
        recs, off, line = [], 0, 0
        n = rnd.choice((1, 2, 4, 6, 10))
        for i in range(n):
            here = rnd.random() < .85
            rx, ry = (x, y) if here else (rnd.randrange(3), rnd.randrange(3))
            d = rnd.choice((4, 4, face, rnd.randrange(4)))
            op = rnd.choice(OPS)
            ln = line if rnd.random() < .85 else rnd.randrange(4)
            line += 1 if here else 0
            params = made_event(rnd, op)
            data = [5 + len(params), rx, ry, d, ln, op] + params
            for k, b in enumerate(data): e.w8(buf + off + k, b)
            for k, w in enumerate((rx, ry, d, ln, off)): e.w16(g(0x5c22) + i * 10 + 2 * k, w)
            recs.append(op); off += len(data)
        e.w16(g(0x334a), n)
        for i in range((0x5c22 - 0x5b96) // 2): e.w16(g(0x5b96) + 2 * i, rnd.randrange(0, 0x2000))   # the index follows the table
        obj = rnd.choice((0, 0, 1, 2))
        e.w8(g(-0x1044), obj)
        for i in range(3):
            base = g(-0x1042) + i * 12
            for k in range(0, 12, 2): e.w16(base + k, rnd.choice((0, 1, 4, 5, 12, 18, 20, 23, 33, 38, 40, 0x2d, 0x2e, 0x2f, 0x30, 7)))
        e.w8(g(0x6fdc), rnd.choice((face, rnd.randrange(4))))
        e.w8(g(-0x104a), rnd.choice((1, 9, 0)))
        e.w8(g(0x1f73), 1 if rnd.random() < .03 else 0)
        rew = rnd.random() < .25
        e.w8(g(0x709b), rnd.randrange(3) if rew else 0)
        e.w32(g(0x70a0), rnd.getrandbits(16) if rew and rnd.random() < .5 else 0)
        e.w32(g(0x709c), rnd.getrandbits(8) if rew and rnd.random() < .5 else 0)
        for i in range(60): e.w8(g(0x70a4) + i, rnd.getrandbits(8))
        e.w8(g(-0x3307), 1 if rnd.random() < .04 else 0)
        e.w8(g(0x7163), 0); e.w8(g(0x7159), rnd.choice((0, 1))); e.w8(g(-0x33a8), 1)
        e.w8(g(0x7160), 0); e.w8(g(0x70e2), 0); e.w8(g(0x715f), 0); e.w8(g(-0x32e1), 0); e.w8(g(0x21fa), 1)
        e.w8(g(0x3208), rnd.getrandbits(8)); e.w32(g(0x320e), rnd.getrandbits(8)); e.w32(g(0x320a), rnd.getrandbits(8))
        e.w8(g(0xdb8), rnd.choice((0, 5, 9)))
        # tables the program ships: made-up contents here
        for base in (-0x3dbb, -0x3dae, -0x3dc8):
            for i in range(-1, 32): e.w8(g(base) + i, rnd.choice((0, 0, 3, 7)))
        for i in range(-2, 120): e.w32(g(-0x4946) + 4 * i, HEAP + 0x9000 + 16 * (i + 2))
        for i in range(120): e.w16(g(-0x6120) + 2 * i, rnd.getrandbits(8))
        for i in range(120): e.w8(g(-0x4210) + i, rnd.getrandbits(7) + 1)
        for i in range(16): e.w16(g(0x173a) + 2 * i, rnd.randrange(100))
        e.w32(g(0xc76), rnd.getrandbits(16))
        rets = [rnd.choice((0, 0, 1, 1, 1, 2, 3, 7)) for _ in range(200)]
        meta.update(rets=rets, lock70e2=int(rnd.random() < .2), ops=recs)
        e.script = dict(meta); e.script['rets'] = list(rets)
    return setup

def gen_events(rnd, n):
    e = events_emu(); r = Rec(e); out = []; failed = 0
    stop = OV(e, 0xb302)
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb(); meta = {}
        try:
            v = r.run(OV(e, 0x9b86), setup=events_setup(rnd, meta), stops=(stop,), max_insn=200_000)
        except RuntimeError:
            failed += 1
            if failed > n // 5 + 20: raise
            continue
        v['meta'] = {'rets': meta['rets'], 'lock70e2': meta['lock70e2'], 'ending': int(v.pop('stop', None) is not None), 'ops': meta['ops']}
        v['meta']['used'] = sum(1 for c, _ in v['calls'] if c in ('rand', 'svc3', 'talk', 'wall', 'answer', 'cond', 'take', 'lock', 'ebcc', 'pick'))
        v['meta']['rets'] = meta['rets'][:v['meta']['used'] + 2]
        out.append(v)
    print('events: unfinished runs skipped', failed)
    return out

# ── the three field routines ────────────────────────────────────────────────
def field_emu(which):
    e = Emu(); e.script = {}
    S = lambda d, name, *a, **k: stubber(e, jt(e, d), name, *a, **k)
    O = lambda off, name, *a, **k: stubber(e, OV(e, off), name, *a, **k)
    jname = {}
    for off, name, shape, ret in (
            (0xed8e, 'trap', 'www', False), (0x13c2e, 'yesno', 'w', True), (0x102b6, 'skill', 'w', True),
            (0xc678, 'askNumber', '', True), (0xf08a, 'f08a', 'lw', False), (0xefba, 'efba', 'l', False),
            (0x10386, 'f10386', 'w', False), (0xc1e2, 'fc1e2', 'w', False), (0xfe5c, 'ffe5c', 'w', False), (0xc382, 'fc382', 'w', True)):
        O(off, name, shape, ret=ret)
    return e

def root_stubs(e):
    """the jump-table helpers: their targets are resolved from the program's table by their address in the listing"""
    from emu import jt_target
    want = {0xADE6: ('fade6', 'lw', True), 0xCE8E: ('fce8e', 'lw', True), 0xAD56: ('fad56', 'l', True), 0xAC46: ('fac46', 'l', True),
            0xD064: ('fd064', 'lww', True), 0xC898: ('flagGet', 'lw', True), 0xC8D2: ('flagSet', 'lww', False),
            0x8964: ('pay', 'wlw', True), 0x64D4: ('rand', 'ww', True), 0xB83A: ('fb83a', 'wlw', False), 0xC934: ('fc934', 'w', False)}
    data = e.X['hunks'][1]['data']
    found = set()
    for d in range(-0x7ffe, 0, 2):
        t = jt_target(e.X, d)
        if t.startswith('F_') and int(t[2:], 16) in want:
            a = int(t[2:], 16); name, shape, ret = want[a]
            if a in found: continue
            found.add(a)
            stubber(e, jt(e, d), name, shape, ret=ret, keep=(lambda e2, v: [v[0] >> 8, v[1], v[2]]) if name == 'fb83a' else None)
    assert found == set(want), [hex(a) for a in set(want) - found]

def field_setup(rnd, meta):
    def setup(e):
        for i in range(-1, 9):
            base = e.g(-0xc78) + i * 0x130
            for k in range(0x130): e.w8(base + k, rnd.choice((0, 0, rnd.getrandbits(8), 0xff)) if rnd.random() < .6 else rnd.getrandbits(8))
        for k in range(-0x1672, -0x1300): e.w8(e.g(k), rnd.choice((0, 0, 1, rnd.getrandbits(8))))
        e.w8(e.g(-0x1672), rnd.choice((1, 3, 6, 8)))
        e.w32(e.g(-0x1308), rnd.getrandbits(20)); e.w32(e.g(-0x1304), rnd.getrandbits(10))
        e.w16(e.g(-0x1c6), rnd.randrange(3))
        for k in range(3 * 0x24): e.w8(e.g(-0x427c) + k, rnd.randrange(1, 8))
        for k in (-0x33a8, 0x715f, -0x165d, -0x165e): e.w8(e.g(k), rnd.randrange(2))
        e.w16(e.g(0x7158), rnd.choice((0, 1)))
        rets = [rnd.choice((0, 0, 1, 1, rnd.randrange(16), rnd.randrange(16))) for _ in range(12)]   # small: a typed number indexes arrays
        meta['rets'] = rets
        e.script = {'rets': list(rets)}
    return setup

def small(rnd):
    return rnd.choice((0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 15, 16, 17, 20, 0x49, rnd.getrandbits(8), rnd.getrandbits(24)))

def gen_field(which, rnd, n):
    e = field_emu(which); root_stubs(e); r = Rec(e); out = []
    addr = OV(e, {'cond': 0xdbba, 'take': 0xcb20, 'set': 0xd83e}[which])
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb(); meta = {}
        who = rnd.randrange(8)
        idx = lambda: rnd.choice((len(out) % 0x66, len(out) % 0x66, rnd.randrange(0x66)))
        regs = {}
        if which == 'cond':
            args = [idx(), (small(rnd), 4), rnd.choice((0, 1, 2, 3)), who]
            meta['d4'] = rnd.choice((0, 1, 7, 0x49, rnd.getrandbits(8)))
            regs = {'D4': meta['d4']}
        elif which == 'take':
            a, b = idx() if rnd.random() < .6 else 0, rnd.randrange(0x66) if rnd.random() < .4 else 0
            if len(out) % 2: a, b = b, a
            va = small(rnd); vb = va if rnd.random() < .1 else small(rnd)
            if rnd.random() < .1: b = a
            args = [a, (va, 4), b, (vb, 4), rnd.choice((who, who, who | 8))]
        else:
            args = [idx(), (small(rnd), 4), who]
        # indexed fields stay inside the record
        ids_ = [args[0]] + ([args[2]] if which == 'take' else [])
        for k, i in enumerate(ids_):
            vi = 1 if k == 0 else 3
            if i in (0xd, 0xf, 0x12, 0x17):
                args[vi] = (args[vi][0] % {0xd: 0x12, 0xf: 0x10, 0x12: 0x11, 0x17: 0x20}[i], 4)
        meta['args'] = [a if not isinstance(a, tuple) else a[0] for a in args]
        try:
            v = r.run(addr, args=args, setup=field_setup(rnd, meta), regs=regs, max_insn=100_000)
        except RuntimeError:
            continue
        used = sum(1 for c, _ in v['calls'] if c in ('yesno', 'skill', 'askNumber', 'fc382', 'fade6', 'fce8e', 'fad56', 'fac46', 'fd064', 'flagGet', 'pay', 'rand'))
        meta['rets'] = meta['rets'][:used + 1]
        v['meta'] = meta
        if which == 'set': del v['ret']
        out.append(v)
    return out

def gen_index(rnd, n):
    """OV4+0x8158 on made-up event bytes and text"""
    e = Emu(); r = Rec(e); out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        def setup(e):
            g = e.g
            eb, tb = g(0x334e), g(0x436e)
            e.w32(g(0xcb6), eb); e.w32(g(0xcba), tb)
            off = 0
            for i in range(rnd.randrange(1, 9)):
                size = rnd.randrange(5, 12)
                data = [size] + [rnd.getrandbits(8) for _ in range(size)]
                for k, b in enumerate(data): e.w8(eb + off + k, b)
                off += len(data)
            e.w16(g(0x334c), off)
            t = bytes(rnd.choice((0, 65, 66, 67)) for _ in range(rnd.randrange(1, 80)))
            for k, b in enumerate(t): e.w8(tb + k, b)
            e.w16(g(0x3348), len(t))
        v = r.run(OV(e, 0x8158), setup=setup); del v['ret']
        v['meta'] = {}
        out.append(v)
    return out

GEN = {'index': gen_index, 'events': gen_events, 'cond': lambda r, n: gen_field('cond', r, n), 'take': lambda r, n: gen_field('take', r, n),
       'set': lambda r, n: gen_field('set', r, n)}

def main():
    cmd = sys.argv[1]
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 1000
    if cmd == 'subset':
        v = json.load(open(sys.argv[2]))
        with gzip.GzipFile(sys.argv[3], 'w', mtime=0) as f:
            f.write(json.dumps(v[:n], separators=(',', ':')).encode())
        return
    v = GEN[cmd](random.Random(int.from_bytes(cmd.encode(), 'big') & 0xffffff), n)
    json.dump(v, open(sys.argv[2], 'w'), separators=(',', ':'))
    print(cmd, len(v))

main()
