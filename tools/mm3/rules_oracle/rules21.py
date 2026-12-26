"""The inn's roster screen (OV3+0x776) and character creation (OV6+0xA1C), each run whole with scripted keys on made-up
state. Drawing, files and sound are stubbed; what the screens ask for (messages by the place of their format string,
confirms, sounds, the list on view, the member page, the saving of the roster) is recorded, and the state they leave.

  rules21.py OUT.json.gz [--n 300] [--full]
"""
import gzip, hashlib, json, random, struct, sys
from unicorn.m68k_const import UC_M68K_REG_A5, UC_M68K_REG_A7, UC_M68K_REG_D7
from emu import Emu, A4V, DATA_BASE, DATA_LEN, HEAP, load_exe
from harness import Rec
from rules2 import party, sb, sw, CH
from rules3 import quiet, R

ROSTER = HEAP + 0x2000
SIZE = 0x130

def none(e, sp): return []

def build(unit):
    e = Emu()
    e.keys = []; e.yes = []; e.events = []; e.used = 0; e.name = []; e.picks = []
    def stop(e2):
        e2.stop_pc = 1; e2.uc.emu_stop(); return 0
    def arg(e2, k, n=2):
        sp = e2.uc.reg_read(UC_M68K_REG_A7)
        return e2.r16(sp + 4 + k) if n == 2 else e2.r32(sp + 4 + k)
    def stub(addr, name, fn=None): e.stub(addr, name, fn=(lambda e2, sp: fn(e2)) if fn else None, argfn=none, quiet=True)
    def key(e2):
        if not e2.keys: return stop(e2)
        e2.used += 1; return e2.keys.pop(0)
    stub(R(0x6F46), 'rawkey', key)
    ov = lambda d: e.ov(*d)
    ovbase = {3: e.ov(3, 0), 6: e.ov(6, 0)}
    def fmt(e2, k):
        # a format string is told by where it lies in its overlay, never by its words
        a = arg(e2, k, 4)
        for seg, base in ovbase.items():
            if base <= a < base + 0x4000: return f'{a - base:x}'
        return '?'
    def note(name, f=None):
        def g(e2):
            e2.events.append(name if f is None else f'{name}:{f(e2)}'); return 0
        return g
    stub(R(0x13C10), 'sprintf', note('text', lambda e2: fmt(e2, 4)))
    stub(R(0x14DCC), 'strf', note('word', lambda e2: fmt(e2, 4)))
    stub(R(0xBEF6), 'box', note('box'))
    stub(R(0x971C), 'sound', note('sound', lambda e2: arg(e2, 0)))
    def yes(e2):
        e2.events.append('confirm'); return e2.yes.pop(0) if e2.yes else stop(e2)
    stub(R(0x8A40), 'confirm', yes)
    stub(R(0x5EB2), 'load', lambda e2: ROSTER)
    stub(R(0x5F8E), 'load2', lambda e2: ROSTER)
    stub(R(0x6762), 'alloc', lambda e2: ROSTER)
    for a in (0x81A8, 0x94CC, 0x5756, 0x86A8, 0xC5E8, 0x7F3E, 0xC0F0, 0x8C00, 0x6550, 0x794C, 0xC038, 0xBFDA, 0xBE2A, 0xC096, 0x3BC, 0x1B50, 0x12FAE,
              0x1D6, 0x6106, 0x9322, 0xE2, 0x7940, 0xAA80, 0x945E):
        stub(R(a), f'ui{a:x}')
    stub(R(0x188A), 'window', note('window', lambda e2: fmt(e2, 16)))
    stub(R(0x7B0E), 'store', note('store'))
    stub(e.ov(4, 0xB6F8), 'short', note('short'))
    def name(e2):
        sp = e2.uc.reg_read(UC_M68K_REG_A7)
        e2.events.append('name')
        if e2.name is None: return stop(e2)
        e2.uc.mem_write(e2.r32(sp + 4), bytes(e2.name) + b'\0')
        return len(e2.name)
    stub(R(0xB5CE), 'name', name)
    if unit == 'roster':
        stub(e.ov(3, 0x15FA), 'list', note('list', lambda e2: f'{arg(e2, 0)}:' + bytes(e2.uc.mem_read(arg(e2, 2, 4), 30)).hex()))
        stub(ov((7, 0xA96)), 'member', note('member', lambda e2: arg(e2, 0)))
        stub(ov((6, 0xA1C)), 'create', note('create'))
        for d in ((4, 0xB8C8),): stub(ov(d), 'ov')
    else:
        def pick(e2):
            a5 = e2.uc.reg_read(UC_M68K_REG_A5)
            get = lambda off, n: bytes(e2.uc.mem_read(a5 - off, n))
            at = get(0x55, 1)[0]
            cls, align = get(0x33, 1)[0], e2.uc.reg_read(UC_M68K_REG_D7) & 0xff
            return f'{arg(e2, 2)}.{arg(e2, 0)}:{get(0x1ed, 7).hex()}:{get(0x1f7, 10).hex()}:{cls}.{align}.{get(0x53 - at, 1)[0]}'
        stub(e.ov(6, 0x9B0), 'highlight', note('pick', pick))
    return e

def character(e, rnd, i, town):
    a = ROSTER + i * SIZE
    e.uc.mem_write(a, bytes(SIZE))
    if rnd.random() < (.35 if i < 20 else .5): return
    n = bytes(rnd.choice(b'ABCDEFGHIJKLMNOPQRSTUVWXYZ') for _ in range(rnd.randrange(1, 9)))
    e.uc.mem_write(a, n)
    e.w8(a + 0x10, rnd.randrange(2)); e.w8(a + 0x11, rnd.randrange(5)); e.w8(a + 0x13, rnd.randrange(10))
    e.w8(a + 0x23, rnd.choice((1, 2, 5, 9, 30))); e.w8(a + 0x24, rnd.choice((0, 0, 1)))
    e.w16(a + 0x124, town if rnd.random() < .75 else rnd.randrange(1, 6))
    for k in range(18): e.w8(a + 0xdc + k, rnd.choice((0,) * 30 + (rnd.randrange(1, 60),)))
    e.w16(a + 0x126, rnd.randrange(200))

def roster_keys(rnd):
    out = []
    pool = (7, 8, 9, 10, 49, 50, 51, 52, 7, 8, 9, 10, 0, 1, 242, 243, 2, 68, 3, 82, 4, 67, 6, 201, 202, 203, 208, 99)
    for _ in range(rnd.randrange(1, 30)):
        k = rnd.choice(pool)
        out.append(k)
        if k in (2, 68): out.append(rnd.choice((49, 49, 50, 51, 52, 27, 53)))
        if k in (3, 82): out.append(rnd.choice((201, 201, 202, 203, 204, 205, 208, 27, 49)))
    if rnd.random() < .8: out.append(rnd.choice((5, 27, 32, 69, 88)))
    return out

def roster_setup(rnd):
    def setup(e):
        town = rnd.randrange(1, 6)
        for i in range(30): character(e, rnd, i, town)
        sb(e, -0x1661, town)
        sb(e, -0x1665, 0)
        n = rnd.choice((0, 0, 1, 2, 4, 6, 6, 7, 8))
        party_list = rnd.sample(range(30), n)
        if rnd.random() < .5: party_list = rnd.sample(range(20), min(n, 20))
        sb(e, -0x1672, n); sb(e, -0x1671, n)
        for i in range(8): sb(e, -0x1670 + i, party_list[i] if i < n else 0xff)
        for k in range(n): e.uc.mem_write(CH + SIZE * k, bytes(e.uc.mem_read(ROSTER + SIZE * party_list[k], SIZE)))
        for i in range(10): sb(e, -0x1331 + i, rnd.randrange(2))
        sw(e, -0x131a, rnd.choice((0, 100, 299, 300, 800, 1200)))
        e.w32(e.g(-0x1308), rnd.choice((0, 50, 500, 5000, 2_000_000)))
        e.w32(e.g(-0x198), ROSTER)
        sb(e, -0x2a2b, rnd.choice((0, 0xff)))
        sb(e, -0x104a, rnd.randrange(1, 4))
        e.w32(e.g(0xd40), 1)
    return setup

def create_keys(rnd):
    out = []
    pool = (32, 82, 0, 1, 67, 3, 4, 242, 243, 9, 13, 13, 13, 240, 241, 240, 241, 65, 69, 73, 76, 77, 80, 83, 86, 99, 13, 13, 67)
    for _ in range(rnd.randrange(1, 40)):
        k = rnd.choice(pool)
        if rnd.random() < .12: out += [13, 13, 67]
        out.append(k)
        if k in (65, 69, 73, 76, 77, 80, 83): out.append(rnd.choice((27, 65, 69, 73, 76, 77, 80, 83, 99)))
    if rnd.random() < .85: out += [27, 27]
    return out

def create_setup(rnd):
    def setup(e):
        town = rnd.randrange(1, 6)
        full = rnd.random() < .06
        for i in range(30):
            character(e, rnd, i, town)
            if i < 20 and full and not e.r8(ROSTER + i * SIZE): e.w8(ROSTER + i * SIZE, 65)
        e.w32(e.g(-0x198), ROSTER)
        sb(e, -0x1661, town); sb(e, -0x1327, rnd.randrange(100)); sw(e, -0x1326, rnd.randrange(1000, 1300))
        sb(e, -0x104a, rnd.randrange(1, 4))
        e.w32(e.g(-0x35b2), rnd.getrandbits(32))
        # made-up lines to click (20 of them, then the terminator) and the pointer mostly on one of them
        lines = [(rnd.randrange(0, 280), rnd.randrange(0, 190), rnd.randrange(8, 40), rnd.randrange(5, 10)) for _ in range(20)]
        for k, (x, y, w, h) in enumerate(lines):
            sw(e, -0x2f72 + 2 * k, x); sb(e, -0x2f48 + k, y); sb(e, -0x2f34 + k, w); sb(e, -0x2f20 + k, h)
        sw(e, -0x2f72 + 40, 0xffff)
        x, y, w, h = rnd.choice(lines)
        sw(e, -0x1c6, x + rnd.randrange(0, w + 3)); sw(e, -0x1c8, y + rnd.randrange(0, h + 1))
    return setup

def keep(unit, d, a):
    if ROSTER <= a < ROSTER + 30 * SIZE: return True
    if unit == 'roster':
        return (-0xc78 <= d < -0xc78 + 8 * SIZE) or (-0x1672 <= d < -0x1668) or d in (-0x1665, -0x33a7, -0x104a) or (-0x1308 <= d < -0x1304)
    return d == -0x104a or -0x35b2 <= d < -0x35ae

def gen(rnd, n):
    out = []; failed = []
    for unit in ('roster', 'create'):
        e = build(unit); Rc = Rec(e); pristine = None
        want = n if unit == 'roster' else n
        got = 0
        while got < want:
            e.reset(); e.uc.ctl_flush_tb()
            if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
            keys = (roster_keys if unit == 'roster' else create_keys)(rnd)
            yes = [rnd.choice((1, 1, 0)) for _ in range(20)]
            name = [] if rnd.random() < .15 else [rnd.choice(b'ABCDEFGHIJ') for _ in range(rnd.randrange(1, 11))]
            e.keys[:] = keys; e.yes[:] = yes; e.name = name; e.events.clear(); e.used = 0
            entry = e.ov(3, 0x776) if unit == 'roster' else e.ov(6, 0xA1C)
            try:
                v = Rc.run(entry, (), (roster_setup if unit == 'roster' else create_setup)(rnd), ret_bits=16, max_insn=6_000_000, stops=(0xfffffe,))
            except Exception as x:
                failed.append(f'{unit}: {str(x)[:120]}'); assert len(failed) < 20 + n // 5, failed[:8]; continue
            init = {int(a): x for a, x in v['init'].items()}
            init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
            own, ri = {}, []
            for a, x in init.items():
                if DATA_BASE <= a < DATA_BASE + DATA_LEN:
                    if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
                    else: own[str(a - A4V)] = x
                elif ROSTER <= a < ROSTER + 30 * SIZE and x: own[f'r{a - ROSTER}'] = x
            fin = {}
            for a, x in v['fin'].items():
                a = int(a); d = a - A4V
                if keep(unit, d, a): fin[f'r{a - ROSTER}' if ROSTER <= a < ROSTER + 30 * SIZE else str(d)] = x
            text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
            out.append({'unit': unit, 'keys': keys, 'yes': yes, 'name': name, 'used': e.used, 'returned': e.stop_pc is None,
                        'events': list(e.events), 'own': own, 'ri': sorted(ri), 'n': len(fin),
                        'fin': hashlib.sha1(text.encode()).hexdigest()[:16], **({'full': fin} if '--full' in sys.argv else {})})
            got += 1
        rs = [r for r in out if r['unit'] == unit]
        ev = {}
        for r in rs:
            for x in r['events']: ev[x.split(':')[0]] = ev.get(x.split(':')[0], 0) + 1
        print(unit, len(rs), 'returned', sum(r['returned'] for r in rs), 'changed', sum(1 for r in rs if r['n']), ev)
    print('left out (no verdict)', len(failed), sorted(set(failed))[:6])
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    out = sys.argv[1]
    data = json.dumps(gen(random.Random(21), n), separators=(',', ':'))
    if out.endswith('.gz'):
        with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())
    else: open(out, 'w').write(data)

if __name__ == '__main__': main()
