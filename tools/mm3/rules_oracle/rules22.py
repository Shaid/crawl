"""Pass 20: smaller routines a player meets, on made-up state.

  gate      OV4+0xEBCC   the ending's item test
  score     OV4+0xB324..0xB3C6  the ending's score
  pay       OV4+0xC704   hirelings' pay at dawn
  save      OV4+0x14B04(1)  what saving puts into the roster
  hall      OV4+0x13D44(second, group)  the guarded halls' next wave
  identify  OV8+0xCB0    spell 24
  detect    OV8+0x140A   spell 37
  statbox   OV7+0x2F42(k, char)  the member page's stat boxes

Drawing, files and messages are stubbed; what the text routine is asked to print is recorded (the format by its place in
the overlay, never its words). Every table of pointers or strings is overwritten with made-up values first.
Usage: rules22.py OUT.json[.gz] [--n N] [--full]"""
import gzip, hashlib, json, random, sys, os, struct
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_A5, UC_M68K_REG_A7
from unicorn import UC_HOOK_CODE
from emu import Emu, A4V, DATA_BASE, DATA_LEN, HEAP, STACK_TOP, OV_BASE
from harness import Rec
from rules2 import party, sb, sw, CH
from rules3 import quiet, R

ROSTER, BLOCK, AWARDS = HEAP + 0x1000, HEAP + 0x4000, HEAP + 0x5000
STRINGS = [(4, 0xC963), (4, 0xC96A), (4, 0xC96F), (7, 0x3C10), (7, 0x3C89), (7, 0x3DA3), (7, 0x3DA4), (7, 0x3DAE), (7, 0x3E94), (7, 0x3F00),
           (7, 0x3F46), (7, 0x3F4F), (7, 0x3F50), (7, 0x3F51), (7, 0x3F52), *[(7, a) for a in range(0x3E7C, 0x3E94)]]
UNITS = ('gate', 'score', 'pay', 'save', 'hall', 'identify', 'detect', 'statbox', 'arena')

def signed(v): return v - 0x10000 if v & 0x8000 else v

def build():
    e = Emu()
    for a in (0x3BC, 0x188A, 0x1B50, 0x5EB2, 0xBFDA, 0xBF7E, 0xBFAE, 0xC038, 0xC11E, 0x6346, 0x9CCE, 0x81A8, 0x794C, 0x7940,
              0xD1AE, 0x94CC, 0xE2, 0x971C, 0xC166, 0xBE2A, 0xBEF6, 0xB7F4, 0x7F3E, 0x7B0E, 0x5756, 0x8518, 0xFE38, 0x7EDC,
              0x945E, 0x12EEE if False else 0x86A8):
        quiet(e, R(a), f'ui{a:x}')
    e.events = []; e.keys = []
    none = lambda e2, sp: []
    e.stub(e.ov(4, 0x14992), 'mapstate', argfn=none, quiet=True)
    e.stub(R(0x6F46), 'rawkey', fn=lambda e2, sp: 27, argfn=none, quiet=True)
    e.stub(R(0x6900), 'time', fn=lambda e2, sp: e2.seconds, argfn=none, quiet=True)
    allocs = lambda e2, sp: (lambda n: ROSTER if n == 0x23a0 else BLOCK)(e2.r32(sp))
    e.stub(R(0x6762), 'alloc', fn=allocs, argfn=none, quiet=True)
    def arg(addr, a5):
        if STACK_TOP - 0x4000 <= addr < STACK_TOP: return f'b{a5 - addr}'
        # only the overlays' own strings that these routines pass (a number can fall anywhere)
        for seg, off in STRINGS:
            if addr == OV_BASE[seg] + off: return '' if e.r8(addr) == 0 else f'o{off}'
        if A4V - 0x1a86 == addr: return 'out'
        if A4V - 0x1154 == addr or A4V + 0x21fe <= addr < A4V + 0x2600: return f'g{addr - A4V}'
        return addr
    def dest(addr, a5):
        v = arg(addr, a5); return v if isinstance(v, str) else f'?{v - A4V}'
    def fmtstr(a):
        return bytes(e.uc.mem_read(a, 200)).split(b'\0')[0]
    def sprintf(e2, sp):
        a5 = e2.uc.reg_read(UC_M68K_REG_A5)
        d, f = e2.r32(sp), e2.r32(sp + 4)
        if STACK_TOP - 0x4000 <= f < STACK_TOP:   # the format is an award's name
            e2.events.append([dest(d, a5), 'awardfmt', arg(e2.r32(sp + 8), a5)]); return 0
        s = fmtstr(f)
        n = s.replace(b'%%', b'').count(b'%')
        e2.events.append([dest(d, a5), f - e2.ov(7, 0) if f >= e2.ov(7, 0) and f < e2.ov(7, 0) + 0x8000 else 'fmt', *[arg(e2.r32(sp + 8 + 4 * i), a5) for i in range(n)]])
        return 0
    e.stub(R(0x13C10), 'sprintf', fn=sprintf, argfn=none, quiet=True)
    def strcpy(e2, sp):
        a5 = e2.uc.reg_read(UC_M68K_REG_A5)
        e2.events.append([dest(e2.r32(sp), a5), 'copy', arg(e2.r32(sp + 4), a5)]); return 0
    e.stub(R(0x14DCC), 'strcpy', fn=strcpy, argfn=none, quiet=True)
    def award(u, a, size, d):
        sp = u.reg_read(UC_M68K_REG_A7)
        k = e.r16(sp + 4 + 4); buf = e.r32(sp + 4 + 6)
        e.events.append([dest(buf, 0), 'award', k])
    e.uc.hook_add(UC_HOOK_CODE, award, begin=e.ov(7, 0x2D86), end=e.ov(7, 0x2D86))
    # the arena: its door answers what the case says, leaving a map and going to the entrance are only noted
    def note(name): return lambda u, a, size, d: e.events.append([name])
    e.stub(e.ov(5, 0x206), 'door', fn=lambda e2, sp: e2.door, argfn=none, quiet=True)
    for a in (0x23B2, 0xAC):
        quiet(e, e.ov(5, a), f'ov5_{a:x}')
    for n, at in (('loadMap', (4, 0x97E6)), ('entrance', (4, 0x60))):
        e.stub(e.ov(*at), n, fn=(lambda name: lambda e2, sp: e2.events.append([name]) or 0)(n), argfn=none, quiet=True)
    quiet(e, e.ov(4, 0), 'redraw'); quiet(e, e.ov(4, 0xB8C8), 'b8c8')
    quiet(e, R(0xC934), 'c934')
    return e

def chars(e, rnd, n, unit):
    for k in range(8):
        a = CH + 0x130 * k
        e.w8(a + 0x23, rnd.choice((1, 1, 2, 3, 5, 9, 12, 13, 20, 40, 100)))
        e.w8(a + 0x24, rnd.choice((0, 0, 1, 5)))
        e.w8(a + 0x13, rnd.randrange(10))
        for off in range(0x113, 0x123): e.w8(a + off, 0)
        if rnd.random() < .35:
            for _ in range(rnd.randrange(1, 4)): e.w8(a + 0x113 + rnd.randrange(16), rnd.randrange(1, 5))
        for off in range(0x102, 0x113): e.w8(a + off, rnd.choice((0, 0, rnd.randrange(60))))
        e.w32(a + 0x12c, rnd.choice((0, 100, 2500, 50000, 2_000_000, 90_000_000, rnd.getrandbits(28))))
        e.w16(a + 0x126, rnd.choice((0, 5, 200, 999, 0xfff0)))
        e.w16(a + 0x128, rnd.choice((0, 5, 200, 999)))

def setup_for(rnd, unit, info):
    def setup(e):
        g = e.g
        n = rnd.choice((1, 2, 3, 6, 6, 8)); party(e, rnd, n); sb(e, -0x1672, n)
        chars(e, rnd, n, unit)
        sb(e, -0x104a, rnd.choice((0, 1, 1, 2, 9)) if unit == 'pay' else 1)
        for k in range(8): sb(e, -0x1670 + k, rnd.randrange(30) if unit != 'save' else rnd.sample(range(30), 8)[k])
        if unit == 'gate':
            ids = rnd.sample(range(1, 250), 6)
            for i, v in enumerate(ids): sb(e, -0x3d99 + i, v)
            # how many of the six are about: near the limit
            have = rnd.choice((0, 3, 5, 5, 5, 5, 6, 6, 7, 12))
            for k in range(8):
                for s in range(18): e.w8(CH + 0x130 * k + 0xdc + s, rnd.choice((0, 0, 251, 252)))
            for _ in range(have):
                e.w8(CH + 0x130 * rnd.randrange(8) + 0xdc + rnd.randrange(18), rnd.choice(ids))
        if unit == 'score':
            for i in range(10): sw(e, -0x3fca + 2 * i, rnd.randrange(500, 3000))
            e.seconds = info['seconds']
        if unit == 'pay':
            for k in range(8): sb(e, -0x1670 + k, rnd.choice((rnd.randrange(20), 20 + rnd.randrange(10))))
            e.w32(g(-0x1308), rnd.choice((0, 20, 500, 2000, 30000, 2_000_000)))
            for k in range(8): e.w8(CH + 0x130 * k + 0x23, rnd.choice((1, 2, 5, 10, 30)))
        if unit == 'save':
            sb(e, -0x1671, rnd.choice((n, n, n + 1, n + 2, 8)) if n < 7 else 8)
            sb(e, -0x1661, rnd.randrange(1, 6)); sb(e, -0x2a2b, 0); e.w32(g(0xc6a), 0); e.w32(g(-0x198), ROSTER)
            e.uc.mem_write(ROSTER, bytes((i * 7 + info['seconds']) & 0xff for i in range(0x23a0)))
        if unit == 'hall':
            for i in range(146):
                sw(e, 0x11ea + 2 * i, rnd.choice((0, 1, 2, 3)))
                sw(e, 0x173a + 2 * i, rnd.randrange(90))
            for i in range(3): sb(e, -0x3dce + i, rnd.randrange(90)); sb(e, -0x3dcb + i, rnd.randrange(90))
            for i in range(90): sb(e, -0x4210 + i, rnd.randrange(200)); sw(e, -0x6120 + 2 * i, rnd.randrange(65000))
            e.w32(g(-0x2104), rnd.getrandbits(32))
        if unit == 'arena':
            count = rnd.choice((0, rnd.randrange(1, 12)))
            sb(e, 0x1f72, count)
            alive = rnd.random() < .2
            for i in range(count):
                gone = not alive or rnd.random() < .5
                sw(e, 0xf42 + 2 * i, 0x80 if gone else rnd.randrange(16)); sw(e, 0xdee + 2 * i, 0x80 if gone else rnd.randrange(16))
            for k in range(8):
                e.w8(CH + 0x130 * k + 0x4e, rnd.choice((0, 0, 1, 7, 40, 255)) if k else rnd.randrange(40))
                e.w32(CH + 0x130 * k + 0x12c, rnd.randrange(1 << 24))
            for i in range(0x52): sb(e, -0x2184 + i, rnd.randrange(90))
            for i in range(90):
                sb(e, -0x4210 + i, rnd.randrange(200)); sw(e, -0x6120 + 2 * i, rnd.randrange(65000))
                e.w32(g(-0x4d2e + 4 * i), 0x73000000 + i)
            sb(e, -0x1665, rnd.randrange(1, 6)); sb(e, -0x1668, rnd.randrange(4))
            sb(e, -0x104a, rnd.randrange(3))
            for i in range(160): sb(e, -0x3beb - 10 + i, rnd.randrange(16))
            e.w32(g(-0x2104), rnd.getrandbits(32))
            e.door = info['door']
        if unit == 'identify':
            count = rnd.randrange(1, 30); sb(e, 0x1f72, count)
            for d in (0x1f73, -0x1ba, -0x1b9): sb(e, d, rnd.choice((0, 1 + rnd.randrange(count))))
            if rnd.random() < .5: sb(e, 0x1f73, 1 + rnd.randrange(count))
            for i in range(count): sw(e, 0x173a + 2 * i, rnd.randrange(90)); sw(e, 0x1492 + 2 * i, rnd.randrange(65000))
            for i in range(90):
                sb(e, -0x606c + i, rnd.randrange(256)); sb(e, -0x5f04 + i, rnd.randrange(256)); sb(e, -0x5c8e + i, rnd.randrange(20))
                e.w32(g(-0x4bea + 4 * i), 0x70000000 + rnd.randrange(1 << 16))
            for i in range(20): e.w32(g(-0x45a2 + 4 * i), 0x71000000 + rnd.randrange(1 << 16))
        if unit == 'detect':
            x, y = rnd.randrange(2, 30), rnd.randrange(2, 30)
            sb(e, -0x1667, x); sb(e, -0x1666, y); sb(e, -0x1668, rnd.randrange(4))
            count = rnd.randrange(0, 40); sb(e, 0x1f72, count)
            for i in range(count):
                near = rnd.random() < .7
                sw(e, 0xf42 + 2 * i, (x + rnd.randrange(-4, 5) if near else rnd.choice((0x80, rnd.randrange(32)))) & 0xffff)
                sw(e, 0xdee + 2 * i, (y + rnd.randrange(-4, 5) if near else rnd.choice((0x80, rnd.randrange(32)))) & 0xffff)
                if i and rnd.random() < .4:
                    sw(e, 0xf42 + 2 * i, e.r16(g(0xf42))); sw(e, 0xdee + 2 * i, e.r16(g(0xdee)))
        if unit == 'statbox':
            ptr = lambda: 0x72000000 + rnd.randrange(1 << 20)
            for d, c in ((-0x478e, 20), (-0x44aa, 24), (-0x473e, 18), (-0x47d2, 16), (-0x4d46, 3), (-0x483e, 10), (-0x4792, 1)):
                for i in range(c): e.w32(g(d + 4 * i), ptr())
            for i in range(10): sb(e, -0x3d13 + i, rnd.randrange(1, 9)); sw(e, -0x3fca + 2 * i, rnd.randrange(500, 3000))
            for i in range(3): sb(e, -0x3c8a + i, rnd.randrange(200))
            for i in range(32): sb(e, -0x12fc + i, rnd.getrandbits(8))
            for d in (-0x1308, -0x1304, -0x1310, -0x130c): e.w32(g(d), rnd.choice((0, 1, 500, 2_000_000, rnd.getrandbits(30))))
            sw(e, -0x1318, rnd.choice((0, 1, 5, 18, 24, 200, 2000)))
            sw(e, -0x1326, rnd.randrange(500, 900))
            e.w32(g(0x1f8c), AWARDS)
            e.uc.mem_write(AWARDS, b''.join(bytes([65 + i % 26, 48 + i % 10, 0]) for i in range(32)))
            for i in range(32): sw(e, 0x1f90 + 2 * i, 3 * i)
            for k in range(8):
                a = CH + 0x130 * k
                for off in range(0x14, 0x23): e.w8(a + off, rnd.choice((0, 1, 5, 12, 18, 30, 60)))
                e.w8(a + 0x11, rnd.randrange(5)); e.w8(a + 0x10, rnd.randrange(2)); e.w8(a + 0x25, rnd.randrange(100))
                e.w16(a + 0x12a, rnd.randrange(400, 900))
                for off in range(0x27, 0x39): e.w8(a + off, rnd.choice((0, 0, 0, 1)))
                if rnd.random() < .15:
                    for off in range(0x27, 0x39): e.w8(a + off, 0)
                for off in range(0x39, 0x51): e.w8(a + off, rnd.choice((0, 0, 0, 1, 3, 200)))
                for s in range(18):
                    e.w8(a + 0xdc + s, rnd.choice((0, 1, rnd.randrange(72)))); e.w8(a + 0x7d + s, rnd.choice((0, 1, 2)))
                    e.w8(a + 0x90 + s, rnd.choice((0, 0, 0x40, 0x80))); e.w8(a + 0xa3 + s, rnd.choice((0, 0, rnd.randrange(37))))
                    e.w8(a + 0xb6 + s, rnd.choice((0, 0, rnd.randrange(30)))); e.w8(a + 0xc9 + s, rnd.choice((0, 0, rnd.randrange(75)))); e.w8(a + 0xef + s, 0)
    return setup

def parts(d):
    def r(a, n): return a <= d < a + n
    return r(-0xc78, 8 * 0x130) or r(-0x1672, 10) or d == -0x1308 or r(-0x1308, 4) or r(0x173a, 0x400) or r(0xf42, 0x154) or r(0xdee, 0x154) or r(0x11ea, 0x154) or d == 0x1f72 or r(-0x1668, 4) or d == -0x104a or r(-0x2104, 4) or r(0x1096, 0x154) or r(0x188e, 0x400) or r(0x133e, 0x154) or r(0x1492, 0x2a8)

def gen(rnd, n):
    e = build(); Rc = Rec(e); out = []; failed = []; pristine = None
    while len(out) < n:
        unit = (UNITS + ('statbox', 'statbox'))[len(out) % (len(UNITS) + 2)]
        e.reset(); e.uc.ctl_flush_tb(); e.events = []; e.seconds = 0
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        info = {'k': rnd.choice(list(range(20)) + [13, 14, 14, 19, 19, 19]), 'who': rnd.randrange(8), 'second': rnd.randrange(2), 'group': rnd.randrange(3),
                'door': rnd.choice((0, 1, 1, 1)), 'seconds': rnd.choice((0, 59, 3599, 3600, rnd.randrange(400000)))}
        c = CH + 0x130 * info['who']
        regs = None
        if unit == 'gate': addr, args = e.ov(4, 0xEBCC), ()
        elif unit == 'score': addr, args = e.ov(4, 0xB324), ()
        elif unit == 'pay': addr, args = e.ov(4, 0xC704), ()
        elif unit == 'save': addr, args = e.ov(4, 0x14B04), (1,)
        elif unit == 'hall': addr, args = e.ov(4, 0x13D44), (info['second'], info['group'])
        elif unit == 'identify': addr, args = e.ov(8, 0xCB0), ()
        elif unit == 'detect': addr, args = e.ov(8, 0x140A), ()
        elif unit == 'arena': addr, args = e.ov(5, 0x2858), ()
        else: addr, args = e.ov(7, 0x2F42), (info['k'], (c, 4))
        stops = (0xfffffe,)
        if unit == 'score':
            stops = (e.ov(4, 0xB3C6),); regs = {'A5': STACK_TOP - 0x8000}
        setup = setup_for(rnd, unit, info)
        roster_before = b''
        def full_setup(e2):
            nonlocal roster_before
            setup(e2); roster_before = bytes(e2.uc.mem_read(ROSTER, 0x23a0))
        try:
            v = Rc.run(addr, args, full_setup, ret_bits=16, max_insn=3_000_000, regs=regs, stops=stops)
        except Exception as x:
            failed.append(f'{unit}: {str(x)[:90]}'); assert len(failed) < 30, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN:
                if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
                else: own[str(a - A4V)] = x
        row = {'unit': unit, **info, 'events': e.events, 'ret': None}
        if unit == 'gate': row['ret'] = 1 if v['ret'] else 0
        if unit == 'score': row['ret'] = e.r32(e.g(-0x35a6))
        if unit == 'detect':
            words = []
            for i in range(7, 307):   # seven words of header come first
                w = e.r16(e.g(0x21fe + 2 * i)); words.append(w)
                if w == 0xffff: break
            row['words'] = words
        fin = {int(a) - A4V: x for a, x in v['fin'].items() if DATA_BASE <= int(a) < DATA_BASE + DATA_LEN and parts(int(a) - A4V)}
        if unit == 'score': fin = {}
        if unit == 'identify' or unit == 'detect' or unit == 'statbox': fin = {}
        if unit == 'save':
            after = bytes(e.uc.mem_read(ROSTER, 0x23a0))
        text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
        row.update({'own': own, 'ri': sorted(ri), 'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16]})
        if unit == 'save':
            # the roster is made up: only what the routine read or was to overwrite is kept, the rest is zero in the replay
            row['roster'] = hashlib.sha1(after).hexdigest()[:16]
        out.append(row)
    print('pass20', len(out), 'left out (no verdict)', len(failed), sorted(set(failed))[:6])
    for u in UNITS:
        rs = [r for r in out if r['unit'] == u]
        print(u, len(rs), 'changed', sum(1 for r in rs if r['n']), 'ret', sum(1 for r in rs if r['ret']), 'events', sum(len(r['events']) for r in rs))
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 400
    out = sys.argv[1]
    rows = gen(random.Random(20), n)
    data = json.dumps(rows, separators=(',', ':'))
    if out.endswith('.gz'):
        with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())
    else: open(out, 'w').write(data)

if __name__ == '__main__': main()
