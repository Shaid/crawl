"""Pass 19: missiles in the two view composers. The made-up views of rules7.py (indoors) and rules15.py (out of doors)
with eight made-up missile slots (the indoor setup is rules10.py's), places, directions and a made-up picture pointer.
Usage: rules19.py OUT.json.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_D0
from harness import Rec
from emu import A4V
import rules7 as V
import rules10 as O
import rules15 as W

SHEET = 0xdca

def slots(base, rnd):
    def setup(e):
        base(e)
        g = e.g
        for i in range(8):
            e.w8(g(0x21e8) + i, rnd.choice((0, 1, 2, 3, 4, 1, 2)))
        for i in range(0x48):
            e.w8(g(-0x3397) + i, rnd.randrange(200))
        e.w16(g(-0x351a), rnd.choice((0, 0, 1)))
        e.w8(g(-0x33a9), rnd.choice((0, 0, 1)))
        e.w8(g(-0x33a6), rnd.choice((0, 1)))
        e.w8(g(-0x33ab), 1)
        e.w32(g(SHEET), rnd.choice((0x00AA0000 + SHEET,) * 5 + (0,)))
    return setup

def extra(d):
    return 0x21e8 <= d < 0x21f0 or SHEET <= d < SHEET + 4 or d == -0x33ab

def gen(rnd, n, e, entry, setup_of, part):
    def free(e2, sp):
        e2.w32(e2.r32(sp), 0)
        return 0
    r = Rec(e); out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        v = r.run(e.ov(4, entry), setup=slots(setup_of(rnd), rnd))
        keep = lambda k: part(int(k)) or extra(int(k) - A4V)
        v['wpre'] = {k: x for k, x in v['wpre'].items() if keep(k)}
        v['fin'] = {k: x for k, x in v['fin'].items() if keep(k)}
        v['init'] = {k: x for k, x in v['init'].items() if not 0x333a <= int(k) - A4V < 0x3342}
        # `R+0x971C`: a flight that is stopped asks for a sound
        v['sounds'] = [a[0] for name, a in v['calls'] if name == 'sound']
        del v['wset'], v['calls'], v['ret']
        out.append(v)
    return out

def with_free(e):
    jt = V.jt
    def free(e2, sp):
        e2.w32(e2.r32(sp), 0)
        return 0
    e.stub(jt(e, -0x7e4e), 'sound', nargs=1)
    e.stub(jt(e, -0x7ec6), 'free2', fn=free, nargs=1, quiet=True)
    return e

def main():
    rnd = random.Random(19)
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    del V.VIEW_STUBS['free'], V.VIEW_STUBS['cue']
    indoor = gen(rnd, n, with_free(W.emu()), 0, O.setup_for, O.part)
    outdoor = gen(rnd, n, with_free(W.emu()), W.ENTRY, W.setup_for, W.part)
    # item power 76 (`OV8+0x2518`): one byte of the user of the item
    e = V.Emu(); power = []
    for _ in range(12):
        e.reset(); e.uc.ctl_flush_tb()
        at = e.g(-0xc78) + rnd.randrange(8) * 0x130
        was = rnd.randrange(256)
        e.w8(at + 0x15, was); e.w32(e.g(0x3270), at)
        e.call(e.ov(8, 0x2518))
        power.append({'at': at - V.A4V, 'was': was, 'now': e.r8(at + 0x15)})
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f:
        f.write(json.dumps({'indoor': [V.scrub(x) for x in indoor], 'outdoor': [V.scrub(x) for x in outdoor], 'power': power}, separators=(',', ':')).encode())
    print('missiles', len(indoor), len(outdoor))

if __name__ == '__main__': main()
