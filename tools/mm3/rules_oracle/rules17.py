"""Pass 17: the party strip's draw list (R+0xD1AE), the two hit tests of the key wait (R+0x7712, R+0x78D0) and the
portraits' names (R+0x8C20). Party state, tables and names are made up. Usage: rules17.py OUT.json.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_D0
from emu import Emu

CHARS, SIZE = -0xc78, 0x130
SLOTS = [0xc26 + 4 * i for i in range(8)] + [0xc46, 0xcb2, 0xcae, 0xca6]
XT, YT, WT, HT = -0x1056, -0x1048, -0x1be, -0x1c2

def main():
    rnd = random.Random(17)
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 500
    e = Emu()
    names = []
    tops = [0] * 8
    base = e.g(CHARS)
    e.stub(0xad56 + 0x100000, 'maximum', nargs=0, quiet=True, fn=lambda e2, sp: tops[(e2.r32(sp) - base) // SIZE])
    e.stub(0x3bc + 0x100000, 'text', nargs=0, quiet=True)
    e.stub(0x13c10 + 0x100000, 'sprintf', nargs=0, quiet=True, argfn=lambda e2, sp: names.append([e2.r32(sp + 4), e2.r32(sp + 8), e2.r32(sp + 12)]) or ())
    e.stub(0x5eb2 + 0x100000, 'load', nargs=0, quiet=True)
    out = {'strip': [], 'hit': [], 'face': []}
    while len(out['strip']) < n:
        e.reset(); e.uc.ctl_flush_tb()
        put = []
        def w(disp, bytes_):
            e.uc.mem_write(e.g(disp), bytes(bytes_)); put.append([disp, bytes(bytes_).hex()])
        count = rnd.randrange(0, 9)
        fight = rnd.random() < .35
        w(-0x1672, [count]); w(0x1f74, [rnd.randrange(0, 9)]); w(-0x104a, [2 if fight else 1])
        order = list(range(8)); rnd.shuffle(order); w(-0x0c81, order)
        w(-0x2ff4, b''.join(rnd.randrange(1, 400).to_bytes(2, 'big') for _ in range(8)))
        w(-0x568c, [rnd.randrange(8) for _ in range(17)])
        for s in SLOTS: w(s, (0 if s == 0xca6 and rnd.random() < .15 else 0x00aa0000 + s).to_bytes(4, 'big'))
        w(0xd40, (rnd.choice((0, 0, 0x1234))).to_bytes(4, 'big'))
        for i in range(8):
            rec = bytearray(rnd.randrange(256) if rnd.random() < .5 else rnd.randrange(8) for _ in range(SIZE))
            rec[0x102:0x106] = bytes(rnd.choice((0, 0, 1, 9)) for _ in range(4))
            cond = bytearray(16)
            for _ in range(rnd.choice((0, 0, 1, 2))): cond[rnd.randrange(16)] = rnd.randrange(1, 90)
            rec[0x113:0x123] = cond
            rec[0x10] = rnd.randrange(10); rec[0x11] = rnd.randrange(10)
            rec[0x25] = rnd.randrange(60)
            w(CHARS + i * SIZE, rec)
        try:
            # the maximum is the program's own routine, ported and checked elsewhere; here its result is made up,
            # and the current points sit on the bar's boundaries around it
            tops[:] = [rnd.choice((0, 1, 3, 4, 7, 100, 999, rnd.randrange(400))) for _ in range(8)]
            for i, top in enumerate(tops):
                now = rnd.choice((0, -1, top, top + 1, top >> 2, (top >> 2) - 1, rnd.randrange(-20, 400), top - 1))
                w(CHARS + i * SIZE + 0x126, (now & 0xffff).to_bytes(2, 'big'))
            e.call(0xd1ae + 0x100000, ())
        except Exception as err:
            out.setdefault('failed', []).append(str(err))
            if len(out['failed']) > 3: raise
            continue
        at = e.g(0x21fe); raw = bytes(e.uc.mem_read(at, 2048))
        out['strip'].append({'mem': put, 'tops': list(tops), 'list': raw})
    # trim each list at its terminator (a header whose sheet is 0)
    for v in out['strip']:
        raw, i = v['list'], 0
        while i + 6 <= len(raw) and not (raw[i:i+2] == b'\xff\xff' and raw[i+2:i+6] == bytes(4)): i += 2
        v['list'] = raw[:i+6].hex()
    for k in range(1500):
        e.reset()
        rows = rnd.randrange(1, 14)
        xs = [rnd.randrange(300) for _ in range(rows)]; ys = [rnd.randrange(200) for _ in range(rows)]
        ws = [rnd.randrange(80) for _ in range(rows)]; hs = [rnd.randrange(40) for _ in range(rows)]
        base = e.g(0x4000)
        e.uc.mem_write(base, b''.join(v.to_bytes(2, 'big') for v in xs) + b'\xff\xff')
        e.uc.mem_write(base + 0x100, bytes(ys)); e.uc.mem_write(base + 0x200, bytes(ws)); e.uc.mem_write(base + 0x300, bytes(hs))
        for d, a in ((XT, base), (YT, base + 0x100), (WT, base + 0x200), (HT, base + 0x300)): e.w32(e.g(d), a)
        j = rnd.randrange(rows)
        x = xs[j] + rnd.choice((-1, 0, 1, ws[j], ws[j] + 1, rnd.randrange(-20, 90)))
        y = ys[j] + rnd.choice((-1, 0, 1, hs[j], hs[j] + 1, rnd.randrange(-20, 50)))
        count = rnd.randrange(0, 9); cols = [rnd.randrange(290) for _ in range(8)]
        px, py = x, y
        if k % 2:
            m = rnd.randrange(8)
            px = cols[m] + rnd.choice((-1, 0, 0x1f, 0x20, rnd.randrange(32))); py = rnd.choice((0x94, 0x95, 0xb4, 0xb5, rnd.randrange(0x95, 0xb5)))
        e.w8(e.g(-0x1672), count); e.w8(e.g(-0x1b8), 1)
        e.uc.mem_write(e.g(-0x2ff4), b''.join(v.to_bytes(2, 'big') for v in cols))
        res = []
        for fn, ax, ay in ((0x7712, x, y), (0x78d0, px, py)):
            e.w16(e.g(-0x1c6), ax & 0xffff); e.w16(e.g(-0x1c8), ay & 0xffff)
            e.call(fn + 0x100000, ())
            res.append(e.uc.reg_read(UC_M68K_REG_D0) & 0xffff)
        out['hit'].append({'x': xs, 'y': ys, 'w': ws, 'h': hs, 'at': [x, y], 'button': res[0], 'count': count, 'cols': cols, 'p': [px, py], 'portrait': res[1]})
    # the name table's five pointers lead to made-up strings; the format arguments are what is checked
    for r in range(30):
        e.reset(); e.uc.ctl_flush_tb()
        for k in range(5): e.w32(e.g(-0x43fa) + 4 * k, 0x1000 + k)
        e.w8(e.g(-0x1670), r)
        names.clear()
        e.call(0x8c20 + 0x100000, (), regs={"D4": 0, "D5": 0, "D6": 1}, stops=(0x8cd2 + 0x100000, 0x8cec + 0x100000))
        hire = names[0]
        out['face'].append({'roster': r, 'args': hire})
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('frame strip', len(out['strip']), 'failed', len(out.get('failed', [])), 'hit', len(out['hit']), 'face', len(out['face']))

main()
