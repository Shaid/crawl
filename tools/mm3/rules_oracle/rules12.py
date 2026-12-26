"""Pass 12: whole made-up fights (R+0x11502) with scripted command codes. The rules run for real (round loop, order,
blows both ways, block, run, turning, monsters' steps and shots, engaged cells); the screen, sounds, the clock, the finds
(OV4+0x13E14) and the volley (+0xC5FA, compared on its own) are stubbed, and the redraw goes straight to the engaged
routine (OV4+0x8AEE). Bytes equal to the program's image are not stored: the test reads them from the user's file, and
the final state is a hash, so a vector holds only made-up values.
Usage: rules12.py OUT.json [--n N] [--full] | subset IN OUT.json.gz --n N"""
import gzip, hashlib, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_PC, UC_M68K_REG_A7
from unicorn import UC_HOOK_CODE
from emu import Emu, A4V, CODE_BASE, DATA_BASE, DATA_LEN
from harness import Rec
from rules2 import party, sb, sw, CH
from rules3 import UI_QUIET, quiet, R, OV4
from emu import load_exe

KEYS = (2, 2, 2, 65, 0, 70, 5, 66, 4, 82, 49, 50, 51, 10, 11, 12, 240, 241)
CASTERS = (1, 2, 3, 4, 8, 9)
USE = (49, 50, 51, 52, 85, 85, 85, 69, 82, 68, 2, 89, 27, 201, 0xc9, 0xca, 1, 0)
# spells the port does not carry out (fight.ts UNPORTED_SPELLS); those that open the item screen are weighted up
SPELLS = [n for n in range(77) if n not in (24, 37)] + [0xff, 3, 5, 10, 46, 49, 63, 64, 68, 75] + [4, 55, 57, 66] * 4

def script(rnd):
    """command codes with the keys of the casting screen, the spell book, the pickers and the quick-action chooser"""
    out = []
    for _ in range(rnd.randrange(2, 30)):
        r = rnd.random()
        if r < .3:
            out.append(rnd.choice((1, 67)))
            if rnd.random() < .4:
                out.append(rnd.choice((1, 78)))
                out += [rnd.choice((0, 1, 2, 2, 4, 4, 5, 11, 14, 49, 50, 48, 222, 223, 242, 243)) for _ in range(rnd.randrange(1, 4))]
                out.append(rnd.choice((13, 15, 83, 83, 27, 12)))
                if out[-1] not in (27, 12): out.append(rnd.choice((27, 12)))   # nothing chosen: the book stays open
            out.append(rnd.choice((0, 0, 0, 67, 2, 27)))
            out += [rnd.choice((0xc9, 0xc9, 0xca, 0xcb, 27, 0, 2, 0x46, 0x41)) for _ in range(rnd.randrange(0, 3))]
        elif r < .4:
            out.append(rnd.choice((6, 79)))
            out += [rnd.choice((1, 78, 0xc9, 0xca, 1)) for _ in range(rnd.randrange(0, 3))]
            out.append(rnd.choice((13, 27)))
        elif r < .55:
            # the use command and the item screen: a row, a command, then on to Esc or whatever the item's spell asks
            out.append(rnd.choice((3, 85)))
            if rnd.random() < .5: out += [rnd.choice((49, 49, 50, 51)), 85]
            else: out += [85, rnd.choice((49, 49, 50, 51))]
            out += [rnd.choice(USE) for _ in range(rnd.randrange(0, 3))]
            out.append(rnd.choice((27, 27, 0, 0xc9)))
        else: out.append(rnd.choice(KEYS))
    return out
MON = (-0x5628, -0x5c34, -0x5fb8, -0x5f5e, -0x5d42, -0x5c8e, -0x56ee)

OUTDOOR = 1 if '--outdoor' in sys.argv else 0      # the fight on an outdoor map, with ground words under it

def jt(e, d): return e.r32(e.g(d) + 2)

def setup_for(rnd):
    def setup(e):
        g = e.g
        n = rnd.choice((1, 2, 3, 4, 6, 6, 8))
        party(e, rnd, n); sb(e, -0x1672, n)
        for k in range(8):
            a = CH + 0x130 * k
            e.w16(a + 0x126, rnd.choice((1, 5, 20, 60, 200, 500)))
            e.w8(a + 0x7c, rnd.choice((0, 0, 1, 1, 2, 3, 5)))
            if rnd.random() < .75:
                e.w8(a + 0x13, rnd.choice(CASTERS)); e.w8(a + 0x7a, 1)
            else: e.w8(a + 0x13, rnd.choice((0, 5, 6, 7))); e.w8(a + 0x7a, 0)   # no spell points, no spell list
            e.w8(a + 0x7b, rnd.choice(SPELLS)); e.w16(a + 0x128, rnd.choice((0, 5, 40, 200, 900, 900)))
            for off in range(0x53, 0x7a): e.w8(a + off, rnd.random() < .5)
            for off in range(0x113, 0x123):
                if rnd.random() < .9: e.w8(a + off, 0)
        # an incapacitated pick is looked up twice over (rules2), which can reach byte 255 of the order list: keep it a roster number
        sb(e, -0xb82, rnd.randrange(8))
        px, py = rnd.randrange(5, 27), rnd.randrange(5, 27)
        sb(e, -0x1667, px); sb(e, -0x1666, py); sb(e, -0x1668, rnd.randrange(4)); sb(e, -0x1665, rnd.randrange(1, 40))
        sb(e, 0xdb9, 0); sb(e, 0x6fdd, 0); sb(e, -0x3305, OUTDOOR); sb(e, -0x3304, 1); sb(e, -0x33ab, 0); sb(e, -0x33a9, 0); sb(e, -0x3307, 0)
        sb(e, -0x3f2f, 1); e.w8(g(-0xde) + 0x307, rnd.choice((0, 30, 70, 101))); e.w8(g(-0xde) + 0x313, rnd.randrange(256))
        e.w8(g(-0xde) + 0x308, 0); e.w8(g(-0xde) + 0x309, 0)
        for c in range(256): sw(e, -0xde + 2 * c, rnd.choice((0, 0, 0x10, 0x25, 0x31, 0x1012, 0x7077)) if OUTDOOR else 0)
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
        for d in (0x709b, 0x1e8c, 0x1e8d, 0x1e8e, -0x33a0, -0x1c4): sb(e, d, 0)
        for d in (0x70a4, 0x70ae, 0x70b8, 0x70c2, 0x70cc, 0x70d6):
            for i in range(10): sb(e, d + i, 0)
        # full packs, now and then, for the hand-out
        full = rnd.random() < .15
        for k in range(8):
            a = CH + 0x130 * k
            cnt = 18 if full else rnd.randrange(0, 6)
            for i in range(18):
                held = i < cnt and i < 4 and rnd.random() < .7
                e.w8(a + 0x7d + i, 1 if held else 0); e.w8(a + 0x90 + i, rnd.choice((1, 2, 5)) if held else rnd.choice((0, 0, 0x40)))
                e.w8(a + 0xdc + i, rnd.randrange(1, 70) if i < cnt else 0); e.w8(a + 0xef + i, rnd.randrange(1, 76) if held else 0)
                for base in (0xa3, 0xb6, 0xc9): e.w8(a + base + i, 0)
            e.w8(a + 0xee, 0)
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
    for n, a in UI_QUIET.items():
        if n != 'bef6': quiet(e, a, n)   # the message of the item screen waits for its key
    quiet(e, R(0x971C), 'cue'); quiet(e, R(0xC5FA), 'volley')
    for d, n in ((-0x7fe6, 'text'), (-0x7cc2, 'msg'), (-0x7ef6, 'f794c'), (-0x7b4e, 'b8fc'), (-0x7b56, 'b8c8')):
        quiet(e, jt(e, d), n)
    quiet(e, R(0x1231A), 'panel'); quiet(e, OV4(0x10386), 'time')
    # sounds, resources, the screens of the casting, the hand-out and the item screen
    for d, n in ((-0x7eea, 'f7abc'), (-0x7ff8, 'mouse'), (-0x7df4, 'be2a'), (-0x7ff2, 'e2'), (-0x79e6, 'number'), (-0x7c56, 'strcpy'),
                 (-0x7e54, 'music'), (-0x7eb4, 'music2'), (-0x7de2, 'bf7e'), (-0x7e30, 'quickref'), (-0x7e3c, 'res'), (-0x7e7e, 'res2'), (-0x7f32, 'snd')):
        a = e.g(d)
        # never twice on one address: a second stub would pop the return twice
        if e.r16(a) == 0x4ef9 and e.r32(a + 2) not in UI_QUIET.values(): quiet(e, e.r32(a + 2), n)
    quiet(e, e.ov(7, 0x5CC), 'name'); quiet(e, e.ov(7, 0x55D4), 'worncol'); quiet(e, e.ov(7, 0xA96), 'member')
    e.stub(R(0x5EB2), 'load', ret=0x1234, nargs=0, quiet=True)
    seen = jt(e, -0x7bae)
    def redraw(uc, a, size, ud): uc.reg_write(UC_M68K_REG_PC, seen)
    e.uc.hook_add(UC_HOOK_CODE, redraw, begin=OV4(0), end=OV4(0))
    e.keys = []; e.done = []; e.at = []; e.said = 0
    def said(uc, a, size, ud): e.said = e.r32(uc.reg_read(UC_M68K_REG_A7))
    e.uc.hook_add(UC_HOOK_CODE, said, begin=R(0xBEF6), end=R(0xBEF6))
    def where(a):
        for name, lo, hi in (('book', e.ov(4, 0xF5B6), e.ov(4, 0xFCA0)), ('spell', e.ov(8, 0x252E), e.ov(8, 0x2D7E)), ('element', e.ov(8, 0x18C), e.ov(8, 0x2E4)),
                             ('member', e.ov(8, 0x2E4), e.ov(8, 0x400)), ('items', e.ov(7, 0xF1C), e.ov(7, 0x55D4)), ('quick', R(0x1235C), R(0x124A4)), ('command', R(0x11502), R(0x11A8C))):
            if lo <= a < hi: return name
        return hex(a)
    def key(e2, sp):
        # the hand-out's last wait for a key takes none of the script's
        # the finds' messages and `OV8+0x0000` (a spell failed) wait for a key that the port does not ask for: not the script's
        at = e2.r32(e2.uc.reg_read(UC_M68K_REG_A7))
        if at == OV4(0x1419C) or (R(0xBEF6) <= at < R(0xBF76) and (OV4(0x13E14) <= e2.said < OV4(0x14348) or e2.said == e2.ov(8, 0xC))): return 32
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0))
        e2.at.append(where(e2.r32(e2.uc.reg_read(UC_M68K_REG_A7))))
        return e2.done[-1]
    e.stub(R(0x6F46), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    return e

def gen(rnd, n):
    e = build(); Rc = Rec(e); out = []; failed = []
    pristine = None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        keys = script(rnd)
        e.keys[:] = keys; e.done.clear(); e.at.clear()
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
                    'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16], **({'full': fin, 'at': list(e.at)} if '--full' in sys.argv else {})})
    print('fight', len(out), 'left out (no verdict)', len(failed), sorted(set(failed))[:6])
    return out

def handout_setup(rnd):
    def setup(e):
        g = e.g
        n = rnd.choice((1, 2, 4, 6, 8)); party(e, rnd, n); sb(e, -0x1672, n)
        needed = [e.r8(g(-0x55ce) + i) for i in range(16)]
        kind = rnd.choice(('room', 'room', 'room', 'full', 'full', 'locked'))
        for k in range(8):
            a = CH + 0x130 * k
            for off in range(0x113, 0x123):
                e.w8(a + off, rnd.choice((0, 0, 0, 0, 0, 0, 1, 3)) if off >= 0x11b else 0)
            cnt = 18 if kind != 'room' else rnd.choice((0, 1, 5, 17, 18))
            for i in range(19):
                e.w8(a + 0x7d + i, rnd.choice((0, 0, 1))); e.w8(a + 0x90 + i, 0x40 if kind == 'locked' else rnd.choice((0, 0, 0x40, 0x80)))
                e.w8(a + 0xdc + i, rnd.choice((rnd.randrange(1, 70), rnd.choice(needed))) if i < cnt else 0)
                for base in (0xa3, 0xb6, 0xc9, 0xef): e.w8(a + base + i, rnd.randrange(20))
        for d in (0x70a4, 0x70ae, 0x70b8, 0x70c2, 0x70cc, 0x70d6):
            for i in range(10): sb(e, d + i, rnd.choice((rnd.randrange(1, 70), rnd.choice(needed))) if d == 0x70ae else rnd.randrange(30))
        sb(e, 0x709b, rnd.choice((0, 1, 2, 3, 10))); e.w32(g(0x70a0), rnd.choice((0, rnd.randrange(10000)))); e.w32(g(0x709c), rnd.choice((0, rnd.randrange(100))))
        for d in RANKS: sb(e, d, 0)
        if rnd.random() < .15: sb(e, rnd.choice(RANKS), rnd.randrange(1, 9))
        sb(e, -0x104a, rnd.choice((1, 2, 2, 9))); sb(e, -0x1044, 0); sb(e, -0x33ab, 1)
        e.w32(g(-0x1308), rnd.randrange(100000)); e.w32(g(-0x1304), rnd.randrange(1000))
        e.w32(g(0xdca), 0)
    return setup

RANKS = [0x1f73, 0x3264, 0x3263, 0x3262, 0x3261, 0x3260, 0x325f, 0x325e, 0x325d, 0x325c, 0x325b, 0x325a,
         -0x1ba, 0x3259, 0x3258, 0x3257, 0x3256, 0x3255, 0x3254, 0x3253, -0x1b9, 0x3252, 0x3251, 0x3250, 0x324f, 0x324e]

def handout(rnd, n):
    e = build(); Rc = Rec(e); out = []
    pristine = None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.keys[:] = [32] * 40; e.done.clear(); e.at.clear()
        v = Rc.run(OV4(0x13E14), (), handout_setup(rnd), max_insn=3_000_000, stops=(0xfffffe,))
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        fin = {int(a) - A4V: x for a, x in v['fin'].items() if part(int(a) - A4V)}
        text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
        out.append({'own': own, 'ri': sorted(ri), 'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16]})
    print('handout', len(out))
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    if sys.argv[1] == 'handout':
        out, rows = sys.argv[2], handout(random.Random(13), n)
    elif sys.argv[1] == 'subset':
        # every k-th fight, without the full final state
        src = json.load(open(sys.argv[2]))
        out, rows = sys.argv[3], [{k: x for k, x in v.items() if k not in ('full', 'at')} for v in src[::max(1, len(src) // n)][:n]]
    else:
        out, rows = sys.argv[1], gen(random.Random(12), n)
    data = json.dumps(rows, separators=(',', ':'))
    if out.endswith('.gz'):
        with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())
    else:
        open(out, 'w').write(data)

if __name__ == '__main__': main()
