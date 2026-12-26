"""Pass 12: whole made-up fights (R+0x11502) with scripted command codes. The rules run for real (round loop, order,
blows both ways, block, run, turning, monsters' steps and shots, engaged cells); the screen, sounds, the clock, the finds
(OV4+0x13E14) and the volley (+0xC5FA, compared on its own) are stubbed, and the redraw goes straight to the engaged
routine (OV4+0x8AEE). Bytes equal to the program's image are not stored: the test reads them from the user's file, and
the final state is a hash, so a vector holds only made-up values.
Usage: rules12.py OUT.json [--n N] [--full] | subset IN OUT.json.gz --n N"""
import gzip, hashlib, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_PC
from unicorn import UC_HOOK_CODE
from emu import Emu, A4V, CODE_BASE, DATA_BASE, DATA_LEN
from harness import Rec
from rules2 import party, sb, sw, CH
from rules3 import UI_QUIET, quiet, R, OV4

KEYS = (2, 2, 2, 65, 0, 70, 5, 66, 4, 82, 49, 50, 51, 10, 11, 12, 240, 241)
MON = (-0x5628, -0x5c34, -0x5fb8, -0x5f5e, -0x5d42, -0x5c8e, -0x56ee)

def jt(e, d): return e.r32(e.g(d) + 2)

def setup_for(rnd):
    def setup(e):
        g = e.g
        n = rnd.choice((1, 2, 3, 4, 6, 6, 8))
        party(e, rnd, n); sb(e, -0x1672, n)
        for k in range(8):
            a = CH + 0x130 * k
            e.w16(a + 0x126, rnd.choice((1, 5, 20, 60, 200, 500)))
            e.w8(a + 0x7c, rnd.choice((0, 0, 0, 2, 3, 5)))   # the quick action of casting (1) is not ported
            for off in range(0x113, 0x123):
                if rnd.random() < .9: e.w8(a + off, 0)
        # an incapacitated pick is looked up twice over (rules2), which can reach byte 255 of the order list: keep it a roster number
        sb(e, -0xb82, rnd.randrange(8))
        px, py = rnd.randrange(5, 27), rnd.randrange(5, 27)
        sb(e, -0x1667, px); sb(e, -0x1666, py); sb(e, -0x1668, rnd.randrange(4)); sb(e, -0x1665, rnd.randrange(1, 40))
        sb(e, 0xdb9, 0); sb(e, 0x6fdd, 0); sb(e, -0x3305, 0); sb(e, -0x3304, 1); sb(e, -0x33ab, 0); sb(e, -0x33a9, 0); sb(e, -0x3307, 0)
        sb(e, -0x3f2f, 1); e.w8(g(-0xde) + 0x307, rnd.choice((0, 30, 70, 101))); e.w8(g(-0xde) + 0x313, rnd.randrange(256))
        e.w8(g(-0xde) + 0x308, 0); e.w8(g(-0xde) + 0x309, 0)
        for c in range(256): sw(e, -0xde + 2 * c, 0)
        sb(e, -0x3da1, 0); sb(e, -0x3d9d, 0)
        for d in list(range(0x325e - 16, 0x3265)) + list(range(0x6fde, 0x709b)): sb(e, d, 0)
        types = rnd.sample(range(90), 4)
        for t in types:
            for d, v in ((-0x5628, rnd.choice((1, 1, 2))), (-0x5c34, rnd.random() < .15), (-0x5fb8, rnd.randrange(1, 4)),
                         (-0x5f5e, rnd.randrange(1, 13)), (-0x5d42, rnd.choice((0, 0, 0, 1, 2, 5))), (-0x5c8e, rnd.choice((0, 0, 0, 1, 2, 12, 15))),
                         (-0x56ee, rnd.choice((0, 0, 50)))):
                sb(e, d + t, int(v))
            sw(e, -0x6120 + 2 * t, rnd.choice((1, 4, 12, 40, 200)))
        m = rnd.choice((1, 1, 2, 3, 4, 6, 8))
        sb(e, 0x1f72, m)
        for i in range(m):
            t = rnd.choice(types)
            here = i == 0 or rnd.random() < .5
            sw(e, 0xf42 + 2 * i, px if here else px + rnd.randrange(-2, 3)); sw(e, 0xdee + 2 * i, py if here else py + rnd.randrange(-2, 3))
            sw(e, 0x173a + 2 * i, t); sw(e, 0x1492 + 2 * i, rnd.choice((1, 3, 10, 30, 150)))
            sw(e, 0x188e + 2 * i, rnd.choice((0, 0, 0, 0, 1, 3))); sw(e, 0x133e + 2 * i, 1); sw(e, 0x11ea + 2 * i, 0); sw(e, 0x1096 + 2 * i, 0)
        # the three engaged, as the redraw left them
        ofs = e.r8(g(-0x25e4)), e.r8(g(-0x252c))
        on = [i + 1 for i in range(m) if e.r16(g(0xf42) + 2 * i) == px and e.r16(g(0xdee) + 2 * i) == py][:3]
        for d, v in zip((0x1f73, -0x1ba, -0x1b9), on + [0, 0, 0]): sb(e, d, v)
        sb(e, -0x104a, 1); sb(e, -0x32e0, rnd.choice((0, 0, 2))); sb(e, -0x3308, 0xff); sb(e, -0x3309, 0xff)
        for d in (0x709b, 0x1e8c, 0x1e8d, 0x1e8e): sb(e, d, 0)
        for d in (0x709c, 0x70a0): e.w32(g(d), 0)
        e.w32(g(-0x1308), rnd.randrange(100000)); e.w32(g(-0x1304), rnd.randrange(1000))
        e.w32(g(-0x32c2), rnd.getrandbits(32))
        for d in (-0x1322, -0x1320, -0x131e, -0x131c): sw(e, d, rnd.choice((0, 0, 5)))
    return setup

def part(d):
    def r(a, n): return a <= d < a + n
    return (r(-0xc78, 8 * 0x130) or r(-0xc81, 9) or any(r(a, 32) for a in (0xf42, 0xdee, 0x11ea, 0x1096, 0x188e, 0x133e, 0x1492, 0x173a))
            or d in (-0x104a, -0x3307, -0x3308, -0x3309, -0x33a9, -0x32e0, -0x3f2b, 0x715c, 0x1f73, -0x1ba, -0x1b9, 0x1f74, 0x709b)
            or r(0x331e, 12) or r(0x3312, 12) or r(0x1f76, 12) or r(-0x1668, 3) or r(-0x1308, 8) or r(0x709c, 8) or r(-0x32c2, 4)
            or r(0x70a4, 60) or r(0x1f4e, 36) or r(0x21e8, 16) or r(0x1e8c, 12) or r(0x713c, 6) or r(0x1e98, 6))

def build():
    e = Emu()
    for n, a in UI_QUIET.items(): quiet(e, a, n)
    quiet(e, R(0x5EB2), 'load'); quiet(e, R(0x971C), 'cue'); quiet(e, R(0xC5FA), 'volley')
    for d, n in ((-0x7fe6, 'text'), (-0x7cc2, 'msg'), (-0x7ef6, 'f794c'), (-0x7b4e, 'b8fc'), (-0x7b56, 'b8c8')):
        quiet(e, jt(e, d), n)
    quiet(e, R(0x1231A), 'panel'); quiet(e, OV4(0x13E14), 'finds'); quiet(e, OV4(0x10386), 'time')
    seen = jt(e, -0x7bae)
    def redraw(uc, a, size, ud): uc.reg_write(UC_M68K_REG_PC, seen)
    e.uc.hook_add(UC_HOOK_CODE, redraw, begin=OV4(0), end=OV4(0))
    e.keys = []; e.done = []
    def key(e2, sp):
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0)); return e2.done[-1]
    e.stub(R(0x6F46), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    return e

def gen(rnd, n):
    e = build(); Rc = Rec(e); out = []; failed = []
    pristine = None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        keys = [rnd.choice(KEYS) for _ in range(rnd.randrange(2, 30))]
        e.keys[:] = keys; e.done.clear()
        try:
            v = Rc.run(R(0x11502), (), setup_for(rnd), max_insn=3_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(str(x)[:80])
            assert len(failed) < 40 + n // 3, failed[:5]
            continue
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        fin = {int(a) - A4V: x for a, x in v['fin'].items() if part(int(a) - A4V)}
        text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
        out.append({'keys': keys, 'used': len(e.done), 'returned': e.stop_pc is None, 'own': own, 'ri': sorted(ri),
                    'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16], **({'full': fin} if '--full' in sys.argv else {})})
    print('fight', len(out), 'left out (no verdict)', len(failed), sorted(set(failed))[:6])
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    if sys.argv[1] == 'subset':
        # every k-th fight, without the full final state
        src = json.load(open(sys.argv[2]))
        out, rows = sys.argv[3], [{k: x for k, x in v.items() if k != 'full'} for v in src[::max(1, len(src) // n)][:n]]
    else:
        out, rows = sys.argv[1], gen(random.Random(12), n)
    data = json.dumps(rows, separators=(',', ':'))
    if out.endswith('.gz'):
        with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())
    else:
        open(out, 'w').write(data)

if __name__ == '__main__': main()
