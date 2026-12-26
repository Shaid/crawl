"""Pass 11: the monsters' movement (CODE+0x98CA with its wall test OV4+0x3DA). Walls, blocks, monsters and the
movement tables are made up; the two routines of a shot (CODE+0xC522, +0xC5FA) are stubbed and recorded.
Usage: rules11.py OUT.json [--n N]   |   rules11.py subset IN OUT.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from emu import Emu, A4V, CODE_BASE
from harness import Rec

def setup_for(rnd):
    def setup(e):
        g = e.g
        def w8(d, v): e.w8(g(d), v & 255)
        def w16(d, v): e.w16(g(d), v & 0xffff)
        out = rnd.random() < .25
        w8(-0x3305, out)
        w8(-0x33ab, rnd.random() < .05)
        w8(-0x3304, rnd.random() < .9)
        cur = rnd.randrange(4)
        w8(0xdb9, cur)
        maps = rnd.sample(range(0x2d, 0x35) if out else range(1, 9), 4)
        for i in range(4):
            w8(-0x3f2f + i, maps[i]); w8(-0x3da1 + i, rnd.choice((0, 0, 8))); w8(-0x3d9d + i, rnd.choice((0, 0, 8)))
            base = -0xde + i * 0x340
            for c in range(256): w16(base + 2 * c, rnd.randrange(65536) & rnd.randrange(65536) & rnd.randrange(65536))
            w8(base + 0x308, rnd.choice(maps + [0])); w8(base + 0x309, rnd.choice(maps + [0]))
        px, py = rnd.randrange(5, 27), rnd.randrange(5, 27)
        facing = rnd.randrange(4)
        w8(-0x1667, px); w8(-0x1666, py); w8(-0x1668, facing)
        w8(-0x104a, rnd.choice((0, 1, 1, 5)))
        types = 6
        for t in range(types):
            w8(-0x5628 + t, rnd.choice((1, 1, 2, 3))); w8(-0x5c34 + t, rnd.random() < .3)
        for i in range(49):
            w16(-0x55be + 2 * i, rnd.randrange(-1, 2)); w16(-0x555c + 2 * i, rnd.randrange(-1, 2)); w16(-0x54fa + 2 * i, rnd.randrange(-1, 2))
            w8(-0x5498 + i, rnd.randrange(16)); w8(-0x5467 + i, rnd.randrange(16))
        for i in range(16): w16(-0x32fa + 2 * i, 1 << rnd.randrange(16))
        n = rnd.choice((rnd.randrange(1, 6), rnd.randrange(6, 30)))
        w8(0x1f72, n)
        for i in range(n):
            dx, dy = rnd.randrange(-4, 5), rnd.randrange(-4, 5)
            if rnd.random() < .2: dx = 0
            if rnd.random() < .2: dy = 0
            w16(0xf42 + 2 * i, px + dx)
            w16(0xdee + 2 * i, py + dy if rnd.random() > .03 else rnd.choice((32, 128)))
            w16(0x133e + 2 * i, rnd.random() < .8); w16(0x188e + 2 * i, rnd.random() < .15); w16(0x173a + 2 * i, rnd.randrange(types))
        for d in (0x1f73, -0x1ba, -0x1b9): w8(d, rnd.choice((0, rnd.randrange(1, n + 1))))
        w8(-0x32e0, rnd.randrange(4)); w8(-0x330b, rnd.randrange(2))
    return setup

def gen(rnd, n):
    e = Emu()
    shots = []
    def shot(em, sp): shots.append([em.r16(sp + 2 * i) for i in range(3)])
    e.stub(CODE_BASE + 0xc522, 'shot', fn=shot, quiet=True)
    e.stub(CODE_BASE + 0xc5fa, 'missile', quiet=True)
    r = Rec(e); out = []; failed = 0
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb(); shots.clear()
        try:
            v = r.run(CODE_BASE + 0x98ca, setup=setup_for(rnd))
        except Exception as x:
            failed += 1
            assert failed < n // 4, x
            continue
        for k in ('wpre', 'fin'):
            v[k] = {a: x for a, x in v[k].items() if -0x8000 <= int(a) - A4V < 0x7f00}
        del v['wset'], v['calls'], v['ret']
        v['shots'] = list(shots)
        out.append(v)
    print('mmove', len(out), 'left out (no verdict)', failed)
    return out

def main():
    if sys.argv[1] == 'subset':
        v = json.load(open(sys.argv[2])); n = int(sys.argv[sys.argv.index('--n') + 1])
        with gzip.GzipFile(sys.argv[3], 'w', mtime=0) as f:
            f.write(json.dumps(v[:n], separators=(',', ':')).encode())
        return
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 1000
    json.dump(gen(random.Random(11), n), open(sys.argv[1], 'w'), separators=(',', ':'))

if __name__ == '__main__': main()
