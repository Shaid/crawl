"""Pass 9: the routines the remake's main loop needs around the map loader. All state is made up.
  recover  OV4+0x14AB4  the monsters' held states wear off after a command
  effects  OV4+0xB64A   the party's lasting effects end at dawn
  skymap   OV4+0x10346  which maps swap their sky between day and night
  ahead    OV4+0x8460   only the object on the party's square (A4-0x1044, what a chest's lock names) and its cue
Usage: rules9.py UNIT OUT.json [--n N]   |   rules9.py subset IN OUT.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from emu import Emu, A4V
from harness import Rec

OV = lambda e, off: e.ov(4, off)
def jt(e, d):
    a = e.g(d)
    assert e.r16(a) == 0x4ef9, hex(d)
    return e.r32(a + 2)

def fresh(e):
    e.reset(); e.uc.ctl_flush_tb()

def gen_recover(rnd, n):
    e = Emu(); r = Rec(e); out = []
    for _ in range(n):
        fresh(e)
        def setup(e):
            g = e.g
            k = rnd.randrange(0, 12)
            e.w8(g(0x1f72), k)
            for i in range(k):
                e.w16(g(0x188e) + 2 * i, rnd.choice((0, 1, 2, 0x8000)))
                e.w16(g(0x173a) + 2 * i, rnd.choice((0, 1, rnd.randrange(0, 90), 200)))
            e.w32(g(-0x2104), rnd.getrandbits(32))
        v = r.run(OV(e, 0x14ab4), setup=setup); del v['ret'], v['calls']
        out.append(v)
    return out

OFFS = (0x112, 0x110, 0x10e, 0x10c, 0x10a, 0x108, 0x105, 0x104, 0x103, 0x102, 0x22, 0x24, 0x21, 0x1f, 0x1d, 0x1b, 0x19, 0x17, 0x15)

def gen_effects(rnd, n):
    e = Emu(); r = Rec(e); out = []
    e.stub(jt(e, -0x7fda), 'f1b50', argfn=lambda e2, sp: [e2.r16(sp)])
    for _ in range(n):
        fresh(e)
        arg = rnd.choice((0, 1))
        def setup(e):
            g = e.g
            k = rnd.randrange(0, 9)
            e.w8(g(-0x1672), k)
            for i in range(k):
                for off in OFFS + (0x13, 0x101, 0x106, 0x114):
                    e.w8(g(-0xc78) + i * 0x130 + off, rnd.randrange(256))
            for d in (-0x131c, -0x131e, -0x1320, -0x1322, -0x1324): e.w16(g(d), rnd.getrandbits(16))
            for d in (-0x165e, -0x1660, -0x165d): e.w8(g(d), rnd.randrange(256))
            e.w8(g(0x21fc), rnd.choice((0, 1)))
        v = r.run(OV(e, 0xb64a), (arg,), setup=setup); del v['ret']
        v['arg'] = arg
        out.append(v)
    return out

def gen_skymap(rnd, n):
    e = Emu(); r = Rec(e); out = []
    for m in range(256):
        fresh(e)
        v = r.run(OV(e, 0x10346), setup=lambda e: e.w8(e.g(-0x1665), m))
        del v['calls']; out.append(v)
    return out

def gen_ahead(rnd, n):
    e = Emu(); r = Rec(e); out = []
    e.stub(jt(e, -0x7e4e), 'cue', argfn=lambda e2, sp: [e2.r16(sp)])
    keep = {A4V - 0x1044, A4V - 0x339f}
    while len(out) < n:
        fresh(e)
        def setup(e):
            g = e.g
            for d in range(0x6fde, 0x709a + 1): e.w8(g(d), 0)
            x, y, f = rnd.randrange(16), rnd.randrange(16), rnd.randrange(4)
            e.w8(g(-0x1667), x); e.w8(g(-0x1666), y); e.w8(g(-0x1668), f)
            off = {}
            for k in range(4 * 0x2e):
                dx, dy = rnd.choice((-1, 0, 0, 1)), rnd.choice((-1, 0, 0, 1))
                e.w8(g(-0x25e4) + k, dx & 255); e.w8(g(-0x252c) + k, dy & 255); off[k] = (dx, dy)
            dx, dy = off[f * 0x2e + 2]
            k = rnd.randrange(0, 7)
            e.w8(g(0x3344), k)
            for i in range(k):
                rec = g(-0x1042) + 12 * i
                near = rnd.random() < .4
                e.w16(rec, (y + dy if near else y + rnd.randrange(-2, 3)) & 0xffff)
                e.w16(rec + 2, (x + dx if near else x + rnd.randrange(-2, 3)) & 0xffff)
                e.w16(rec + 4, 0); e.w16(rec + 6, 0)
                e.w16(rec + 8, rnd.choice((0x15, 0x38, 1, 2)))
                e.w16(rec + 10, 0)
            e.w8(g(-0x32e1), rnd.choice((0, 1, 1)))
            e.w8(g(-0x339f), rnd.choice((0, 1)))
            e.w8(g(-0x1044), rnd.randrange(256))
        v = r.run(OV(e, 0x8460), setup=setup); del v['ret']
        for part in ('wpre', 'fin'):
            v[part] = {a: b for a, b in v[part].items() if int(a) in keep}
        v['wset'] = [a for a in v['wset'] if a in keep]
        v['calls'] = [c for c in v['calls'] if c[0] == 'cue']
        out.append(v)
    return out

GEN = {'recover': gen_recover, 'effects': gen_effects, 'skymap': gen_skymap, 'ahead': gen_ahead}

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
