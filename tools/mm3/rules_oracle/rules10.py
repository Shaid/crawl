"""Pass 10: the whole indoor view with objects in it (OV4+0x0000: sampler, object places, composer, object layers).
Monsters stay out (their routine OV4+0x8AEE is stubbed, no monster flags). Offset tables, walls, objects are made up.
Usage: rules10.py OUT.json [--n N]   |   rules10.py subset IN OUT.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from emu import A4V
from harness import Rec
import rules7 as V

def setup_for(rnd):
    base = V.view_setup(rnd)
    def setup(e):
        base(e)
        g = e.g
        f = e.r8(g(-0x1668)); x, y = e.r8(g(-0x1667)), e.r8(g(-0x1666))
        off = []
        for k in range(4 * 0x2e):
            dx, dy = rnd.randrange(-3, 4), rnd.randrange(-3, 4)
            e.w8(g(-0x25e4) + k, dx & 255); e.w8(g(-0x252c) + k, dy & 255); off.append((dx, dy))
        k = rnd.randrange(0, 12)
        e.w8(g(0x3344), k)
        for i in range(k):
            rec = g(-0x1042) + 12 * i
            dx, dy = off[f * 0x2e + rnd.choice((2, 7, 5, 9, 14, 12, 16, 27, 25, 23, 29, 31))]
            e.w16(rec, (y + dy) & 0xffff); e.w16(rec + 2, (x + dx) & 0xffff)
            e.w16(rec + 4, rnd.randrange(5))
            kind = rnd.randrange(8)
            e.w16(rec + 8, kind); e.w16(rec + 6, rnd.randrange(8)); e.w16(rec + 10, rnd.choice((0, 0, 1)))
        for kind in range(8): e.w8(g(-0x3eda) + kind, rnd.randrange(1, 9))
        for i in range(8): e.w8(g(-0x331d) + i, rnd.randrange(16))
        for i in range(5): e.w32(g(0xc4a) + 4 * i, 0x00bb0000 + i)
        e.w8(g(0x6fdc), rnd.choice((f, f, (f + 1) % 4)))
        e.w8(g(-0x104a), rnd.choice((0, 1, 7)))
        e.w8(g(-0x339f), rnd.choice((0, 1)))
        for d in range(0x324e, 0x3265): e.w8(g(d), 0)
        for d in (-0x1ba, -0x1b9, 0x1f73): e.w8(g(d), 0)
        e.w16(g(-0x35a8), 0)
    return setup

def part(addr):
    d = addr - A4V
    return V.view_part(addr) or 0x3265 <= d <= 0x326f or d in (-0x1044, -0x35a8, -0x35a7, -0x339f) or -0x1042 <= d < -0x1042 + 12 * 16

def gen(rnd, n):
    e = V.view_emu()
    r = Rec(e); out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        v = r.run(e.ov(4, 0), setup=setup_for(rnd))
        v['wpre'] = {k: x for k, x in v['wpre'].items() if part(int(k))}
        v['fin'] = {k: x for k, x in v['fin'].items() if part(int(k))}
        del v['wset'], v['calls'], v['ret']
        out.append(v)
    return out

def main():
    if sys.argv[1] == 'subset':
        v = json.load(open(sys.argv[2])); n = int(sys.argv[sys.argv.index('--n') + 1])
        with gzip.GzipFile(sys.argv[3], 'w', mtime=0) as f:
            f.write(json.dumps(v[:n], separators=(',', ':')).encode())
        return
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 1000
    # the three are left out of the stubs before the emulator is built
    keep = {k: V.VIEW_STUBS.pop(k) for k in ('groups', 'near', 'far')}
    v = gen(random.Random(10), n)
    V.VIEW_STUBS.update(keep)
    json.dump(v, open(sys.argv[1], 'w'), separators=(',', ':'))
    print('objview', len(v))

if __name__ == '__main__': main()
