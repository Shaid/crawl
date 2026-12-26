"""Pass 14: the town services of overlay 5 as whole screens, driven by scripted keys, amounts and answers on made-up state:
bank OV5+0x7B2, smithy +0x219E
(its item screen stood in for: rules13.py compares that), inn +0xEF2, tavern +0x1046, temple +0x174C, training +0x1D9C. Payments, sums, eligibility, the level-up
and the closed doors run for real; drawing, loading, the clock, the messages and the typed-number reader are stubbed and
their order is recorded. Vectors hold only made-up values; the final state is a hash.
Usage: rules14.py OUT.json[.gz] [--n N] [--full]"""
import gzip, hashlib, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_A7
from emu import Emu, A4V, DATA_BASE, DATA_LEN
from harness import Rec
from rules2 import party, sb, sw, CH
from rules3 import quiet, R

SERVICES = {'bank': 0x7B2, 'smithy': 0x219E, 'inn': 0xEF2, 'tavern': 0x1046, 'temple': 0x174C, 'training': 0x1D9C, 'guild': 0xC72, 'jester': 0x27C8, 'restock': None}
# screen, loading and text leaves (root)
UI = (0x3BC, 0x188A, 0x1B50, 0x5EB2, 0xBFDA, 0xBF7E, 0xBFAE, 0xC038, 0xC11E, 0x6346, 0x9CCE, 0x81A8, 0x7940, 0x7EDC, 0xD1AE,
      0x94CC, 0xE2, 0x86A8, 0x971C, 0xC166, 0x13C10, 0x13F02, 0x14DCC, 0xB7F4, 0x945E, 0x1E, 0x6998, 0x6AD4, 0x7712, 0x78D0, 0xC934, 0xBE2A)

def build():
    e = Emu()
    for a in UI: quiet(e, R(a), f'ui{a:x}')
    for d in ((4, 0xB8A2), (4, 0xB8C8), (4, 0xC040), (4, 0x97E6), (4, 0)): quiet(e, e.ov(*d), 'ov')
    quiet(e, R(0x794C), 'ui794c')
    e.uc.mem_write(e.ov(5, 0x27D4), b'\x4e\x71\x4e\x71')      # the joke: one OS library call (WaitTOF) taken out
    e.keys = []; e.nums = []; e.yes = []; e.events = []; e.used = 0
    def stop(e2):
        e2.stop_pc = 1; e2.uc.emu_stop(); return 0
    def key(e2, sp):
        if not e2.keys: return stop(e2)
        e2.used += 1; return e2.keys.pop(0)
    def num(e2, sp):
        e2.events.append('amount'); return e2.nums.pop(0) if e2.nums else stop(e2)
    def yes(e2, sp):
        e2.events.append('confirm'); return e2.yes.pop(0) if e2.yes else stop(e2)
    none = lambda e2, sp: []
    e.stub(R(0x6F46), 'rawkey', fn=key, argfn=none, quiet=True)
    e.back = []
    def items(e2, sp):
        sp = e2.uc.reg_read(UC_M68K_REG_A7)
        e2.events.append(f'items:{(e2.r32(sp + 4) - CH) // 0x130}:{e2.r16(sp + 8)}')
        return CH + 0x130 * (e2.back.pop(0) if e2.back else 0)
    e.stub(e.ov(7, 0xF1C), 'items', fn=items, argfn=none, quiet=True)
    e.stub(e.ov(5, 0xAC), 'key', fn=key, argfn=none, quiet=True)
    e.stub(R(0xB6AA), 'num', fn=num, argfn=none, quiet=True)
    e.stub(e.ov(4, 0x13C2E), 'yes', fn=yes, argfn=none, quiet=True)
    def note(name, arg=False):
        def f(e2, sp):
            sp = e2.uc.reg_read(UC_M68K_REG_A7)
            e2.events.append(f'{name}:{e2.r16(sp + 4)}' if arg else name); return 0
        return f
    for a, name, arg in ((e.ov(4, 0xFE5C), 'time', True), (e.ov(4, 0xB64A), 'effects', True), (e.ov(4, 0x14B04), 'signedin', False),
                         (R(0xBEF6), 'box', False), (e.ov(4, 0xB6F8), 'short', False)):
        e.stub(a, name, fn=note(name, arg), argfn=none, quiet=True)
    return e

def script(rnd, service, n):
    out = [] if rnd.random() < .04 else [rnd.choice((0, 0x59, 0x59, 0, 5, 77))]
    if rnd.random() < .05: out = [rnd.choice((1, 27, 0x4e))]
    if service == 'restock': return []
    if service == 'jester': return [0]
    if service == 'guild':
        pool = (2, 2, 2, 0x42, 3, 0x53, 1, 0x47, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 27, 0x30, 0x31, 0x32, 0x39,
                0x59, 0x59, 0x59, 0x4e, 222, 223, 242, 243, 201, 203, 208)
        out += [rnd.choice(pool) for _ in range(rnd.randrange(0, 40))]
        return out + [27, 27, 27, 27] if rnd.random() < .9 else out
    pool = {'bank': (0, 0, 1, 1, 0x44, 0x57, 0, 1, 0, 1, 0x45, 0x4f, 2, 27, 9),
            'inn': (0, 1),
            'smithy': (2, 2, 3, 3, 0x42, 0x49, 9, 65),
            'tavern': (1, 1, 1, 0x44, 2, 0x46, 3, 3, 3, 0x54, 4, 0x52, 9, 65),
            'temple': (1, 1, 0x48, 2, 2, 2, 0x44, 3, 0x55, 9, 65),
            'training': (1, 1, 1, 1, 0x54, 9, 65)}[service]
    for _ in range(rnd.randrange(0, 40)):
        if rnd.random() < .2 and service not in ('bank', 'inn'): out.append(201 + rnd.randrange(8))
        else: out.append(rnd.choice(pool))
    if rnd.random() < .9: out += [27, 27, 27]
    return out

def setup_for(rnd, service, info):
    def setup(e):
        g = e.g
        n = rnd.choice((1, 1, 2, 3, 6, 8)); party(e, rnd, n); sb(e, -0x1672, n)
        town = rnd.randrange(1, 6)
        sb(e, -0x1665, town); sb(e, 0xdb8, rnd.randrange(1, 6)); sb(e, 0xdb9, rnd.randrange(0, 4))
        sb(e, 0x715e, 1 if rnd.random() < .08 else 0)
        open_at = {'bank': (0x21c, 0x3fc)}.get(service, (0, 1439))
        r = rnd.random()
        sw(e, -0x131a, (rnd.randrange(*open_at) if service != 'tavern' else (rnd.randrange(1080, 1440) if rnd.random() < .5 else rnd.randrange(0, 301))) if r < .85 else rnd.choice((0, 0x12c, 0x12d, 0x21b, 0x21c, 0x3fc, 0x3fd, 0x437, 0x438, 1439)))
        sb(e, -0x1327, rnd.randrange(0, 100))
        for d in (-0x1308, -0x1304, -0x1310, -0x130c):
            e.w32(g(d), rnd.choice((0, 0, 1, 500, 30000, 2_000_000, rnd.randrange(1, 100000))))
        sw(e, -0x1318, rnd.choice((0, 1, 6, 40, 200)))
        sb(e, -0x1668, rnd.randrange(4)); sb(e, -0x1667, rnd.randrange(16)); sb(e, -0x1666, rnd.randrange(16))
        sb(e, -0x1661, rnd.randrange(256)); sb(e, -0x32d8, rnd.randrange(2)); sb(e, -0x104a, rnd.randrange(1, 4))
        sb(e, -0xde + 0x340 * e.r8(g(0xdb9)) + 0x310, rnd.choice((0, 1, 5, 9, 20, 49, 60, 200)))
        e.w32(g(0x2e0), rnd.getrandbits(32)) if False else None
        for k in range(8):
            a = CH + 0x130 * k
            level = rnd.choice((1, 1, 2, 3, 5, 9, 10, 14, 20, 30, 80))
            e.w8(a + 0x23, level); e.w8(a + 0x24, rnd.choice((0, 0, 0, 1, 5)))
            e.w32(a + 0x12c, rnd.choice((0, 100, 2500, 50000, 2_000_000, 90_000_000, rnd.getrandbits(32) >> rnd.randrange(16))))
            e.w16(a + 0x126, rnd.choice((0, 1, 5, 30, 200, 999, 0xfff0)))
            for i in range(18): e.w8(a + 0x90 + i, rnd.choice((0, 0, 0, 0, 0, 1, 0x40, 0x80, 0xc0)))
            for off in range(0x102, 0x113): e.w8(a + off, rnd.choice((0, 0, rnd.randrange(256))))
            if rnd.random() < .4:
                for off in range(0x113, 0x123): e.w8(a + off, 0)
            if rnd.random() < .1: e.w8(a + 0x106, rnd.choice((0xf0, 0xe8, 0xb8, 0x78, 0xf8)))
            e.w8(a + 0x11a, rnd.choice((0, 0, 0, 1, 2)))
            # half the training cases are ready to train: low level, much experience, well
            if service == 'training' and rnd.random() < .5:
                e.w8(a + 0x23, rnd.choice((1, 1, 2, 3))); e.w8(a + 0x24, 0)
                e.w32(a + 0x12c, rnd.choice((100_000, 2_000_000, 90_000_000)))
                for off in range(0x113, 0x123): e.w8(a + off, 0)
        if service == 'guild':
            sb(e, 0x715e, 0 if rnd.random() < .08 else 1)
            for d in (-0x1c4,): sb(e, d, rnd.randrange(2))
            for k in range(8):
                a = CH + 0x130 * k
                e.w8(a + 0x13, rnd.choice((0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 4, 8)))
                for off in range(0x39, 0x3e): e.w8(a + off, rnd.choice((0, 1, 1, 1)))
                e.w8(a + 0x7a, rnd.choice((0, 1, 1, 1)))
                e.w8(a + 0x23, rnd.choice((1, 2, 3, 5, 8, 12, 20, 40, 100)))
                for off in range(0x53, 0x53 + 36): e.w8(a + off, rnd.choice((0, 0, 0, 1, 255)))
                for off in range(0x113, 0x123): e.w8(a + off, 0)
                if rnd.random() < .1: e.w8(a + 0x113 + rnd.randrange(16), rnd.randrange(1, 9))
                e.w8(a + 0x15, 0); e.w8(a + 0x17, 0)
            if rnd.random() < .8: e.w32(g(-0x1308), rnd.choice((2000, 30000, 2_000_000)))
        if service == 'restock':
            e.w32(g(-0x2104), rnd.getrandbits(32))
            for k in range(0x32a):
                sb(e, -0x165b + k, rnd.randrange(256))
        if service == 'training' and rnd.random() < .7: e.w32(g(-0x1308), rnd.choice((40, 100, 30000, 2_000_000)))
    return setup

SEEDS = None
def parts(d):
    def r(a, n): return a <= d < a + n
    return (r(-0xc78, 8 * 0x130) or r(-0x1318, 2) or r(-0x1310, 16) or r(-0x1668, 4) or d in (-0x1661, -0x32d8, -0x104a)
            or r(-0xde, 4 * 0x340) or r(-0x2104, 4) or r(-0x165b, 0x32a))

def gen(rnd, n):
    from emu import load_exe
    e = build(); Rc = Rec(e); out = []; failed = []; pristine = None; other = {}
    names = list(SERVICES)
    while len(out) < n:
        service = names[len(out) % len(names)]
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        keys = script(rnd, service, n); nums = [rnd.choice((0, 1, 10, 500, 501, 99999, 3_000_000)) for _ in range(12)]
        yes = [rnd.choice((1, 1, 0)) for _ in range(12)]
        back = [rnd.randrange(8) for _ in range(60)]
        e.back[:] = back
        e.keys[:] = keys; e.nums[:] = nums; e.yes[:] = yes; e.events.clear(); e.used = 0
        try:
            v = Rc.run(R(0xC1E6) if service == 'restock' else e.ov(5, SERVICES[service]), (), setup_for(rnd, service, {}), ret_bits=16, max_insn=4_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(f'{service}: {str(x)[:90]}'); assert len(failed) < 30 + n // 5, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        fin = {int(a) - A4V: x for a, x in v['fin'].items() if parts(int(a) - A4V)}
        for a in v['fin']:
            d = int(a) - A4V
            if not parts(d): other[d] = other.get(d, 0) + 1
        text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
        done = e.stop_pc is None
        out.append({'service': service, 'keys': keys, 'nums': nums, 'yes': yes, 'back': back, 'used': e.used, 'returned': done,
                    'ret': (1 if v['ret'] else 0) if done and service == 'inn' else None, 'events': list(e.events), 'own': own, 'ri': sorted(ri),
                    'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16], **({'full': fin} if '--full' in sys.argv else {})})
    print('services', len(out), 'left out (no verdict)', len(failed), sorted(set(failed))[:6])
    for s in names:
        rs = [r for r in out if r['service'] == s]
        ev = {}
        for r in rs:
            for x in r['events']: ev[x.split(':')[0]] = ev.get(x.split(':')[0], 0) + 1
        print(s, len(rs), 'returned', sum(r['returned'] for r in rs), 'changed', sum(1 for r in rs if r['n']), ev)
    print('other bytes written (not compared):', sorted((hex(d), c) for d, c in other.items()))
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    out = sys.argv[1]
    data = json.dumps(gen(random.Random(14), n), separators=(',', ':'))
    if out.endswith('.gz'):
        with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())
    else: open(out, 'w').write(data)

if __name__ == '__main__': main()
