"""Pass 13: the item screen OV7+0x0F1C(member, mode) with its item command, driven by scripted keys on made-up state. The
drawing, the name formatter and the item's spell (OV7+0x0000, compared in the whole fights of pass 12) are stubbed; the
equip, class, discard, give and use rules run for real. Vectors hold only made-up values; the final state is a hash.
Usage: rules13.py OUT.json[.gz] [--n N] [--full | --pages | --venue]
--venue: the modes of the smithy and of the item spells (1 buy, 2 sell / repair / identify, 4 recharge, 5 duplicate,
6 enchant, 8 making room), with made-up shelves, purses and packs"""
import gzip, hashlib, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_A7
from emu import Emu, A4V, DATA_BASE, DATA_LEN
from harness import Rec
from rules2 import party, sb, sw, CH
from rules3 import UI_QUIET, quiet, R

def jt(e, d): return e.r32(e.g(d) + 2)
# item numbers that reach every worn place, the three special ones and a few beyond
IDS = (1, 2, 0x11, 0x12, 0x1d, 0x1e, 0x21, 0x22, 0x29, 0x2a, 0x2b, 0x2d, 0x2e, 0x2f, 0x30, 0x31, 0x33, 0x34, 0x35, 0x39, 0x3a, 0x3c,
       0x3d, 0x45, 0x46, 0x47, 0x48, 0x49, 0x63, 0x64)
NEEDED = (0x49, 0x50, 5, 0x21)

def script(rnd):
    out = []
    for _ in range(rnd.randrange(3, 40)):
        r = rnd.random()
        if r < .35: out.append(rnd.choice((69, 69, 69, 82, 85, 85, 68, 68, 1, 2, 3, 0)))
        elif r < .7: out.append(rnd.choice((49, 49, 50, 50, 51, 52, 53, 54, 55, 56, 57, 7, 8)))
        elif r < .8: out.append(rnd.choice((201, 201, 202, 202, 203, 208)))
        elif r < .9: out.append(rnd.choice((89, 89, 78, 32, 13)))
        else: out.append(rnd.choice((242, 243, 5, 6, 70, 73, 77, 82, 87, 65, 27, 4)))
    out.append(27)
    return out

def setup_for(rnd, info):
    def setup(e):
        g = e.g
        n = rnd.choice((1, 2, 3, 6, 8)); party(e, rnd, n); sb(e, -0x1672, n)
        for i in range(16): sb(e, -0x55ce + i, NEEDED[i % 4])
        for i in range(0x70): sb(e, -0x26ee + i, rnd.choice((0, 0, 0, rnd.randrange(256))))
        for i in range(8): sb(e, -0x3c92 + i, 1 << i)
        battle = rnd.random() < .3
        sb(e, -0x104a, 2 if battle else 1); sb(e, 0x1f74, rnd.randrange(1, n + 1))
        order = list(range(n)); rnd.shuffle(order)
        for i, v in enumerate((order + [0xff] * 9)[:9]): sb(e, -0xc81 + i, v)
        sb(e, -0x1665, rnd.choice((0, 1, 5, 40))); sb(e, -0x33a5, rnd.choice((0, 0, 0, 1)))
        packs = []
        for _ in range(4):
            packs.append((rnd.choice(IDS), rnd.choice((0, 0, 3)), rnd.choice((0, 5)), rnd.choice((0, 9)), rnd.choice((0, 0, 1, 7, 30, 75))))
        for k in range(8):
            a = CH + 0x130 * k
            e.w8(a + 0x13, rnd.choice((0, 1, 2, 3, 4, 5, 6, 7, 8, 9)))
            for off in range(0x113, 0x123): e.w8(a + off, 0 if rnd.random() < .95 else 1)
            cnt = rnd.choice((0, 1, 3, 6, 9, 10, 17, 18, 18))
            for i in range(19):
                ident = a3 = b6 = c9 = ef = worn = flags = 0
                if i < min(cnt, 18):
                    ident, a3, b6, c9, ef = rnd.choice(packs) if rnd.random() < .2 else (rnd.choice(IDS + tuple(range(3, 70, 7))), rnd.choice((0, 3)), rnd.choice((0, 5)), rnd.choice((0, 9)), rnd.choice((0, 0, 1, 7, 30, 75)))
                    worn = rnd.choice((0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 7, 8, 8, 9, 10, 11, 12, 13))
                    flags = rnd.choice((0, 0, 0, 1, 2, 5, 0x3f, 0x40, 0x80, 0x41))
                for base, v in ((0x7d, worn), (0x90, flags), (0xa3, a3), (0xb6, b6), (0xc9, c9), (0xdc, ident), (0xef, ef)): e.w8(a + base + i, v)
        for d in (-0x33a0, -0x1b8, -0x339e, -0x35a0): sb(e, d, 0)
        sb(e, -0x3309, 0)
        info['member'] = order[rnd.randrange(n)] if battle else rnd.randrange(n)
        info['mode'] = 7 if battle else 0
    return setup

def part(d):
    def r(a, n): return a <= d < a + n
    return r(-0xc78, 8 * 0x130) or r(-0xc81, 9) or d in (-0x104a, -0x3309, 0x1f74, -0x1672)

def build():
    e = Emu()
    for n, a in UI_QUIET.items():
        if n != 'bef6': quiet(e, a, n)
    for d in (-0x7fe6, -0x7e54, -0x7eb4, -0x7ff2, -0x7ff8, -0x7df4, -0x7de2, -0x7e30, -0x7e3c, -0x7e7e, -0x7c56, -0x7f32, -0x7eea, -0x7ef6, -0x7cc2, -0x7b4e, -0x7b56):
        a = e.g(d)
        if e.r16(a) == 0x4ef9 and e.r32(a + 2) not in UI_QUIET.values(): quiet(e, e.r32(a + 2), f'jt{-d:x}')
    quiet(e, e.ov(7, 0x5CC), 'name'); quiet(e, e.ov(7, 0x55D4), 'worncol')
    e.stub(R(0x5EB2), 'load', ret=0x1234, nargs=0, quiet=True)
    e.keys = []; e.done = []; e.uses = []
    def key(e2, sp):
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0)); return e2.done[-1]
    e.stub(R(0x6F46), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    def use(e2, sp):
        sp = e2.uc.reg_read(UC_M68K_REG_A7)
        e2.uses.append([e2.r16(sp + 4), (e2.r32(e2.g(0x3270)) - CH) // 0x130]); return 0
    e.stub(e.ov(7, 0), 'use', fn=use, argfn=lambda e2, sp: [], quiet=True)
    return e

def gen(rnd, n):
    e = build(); Rc = Rec(e); out = []; failed = []; pristine = None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        keys = script(rnd); e.keys[:] = keys; e.done.clear(); e.uses.clear(); info = {}
        setup = setup_for(rnd, info)
        state = rnd.getstate()
        # the member is drawn inside the setup, so run it once to learn the arguments
        e.log.clear(); setup(e); rnd.setstate(state)
        member, mode = info['member'], info['mode']
        try:
            v = Rc.run(e.ov(7, 0xF1C), ((CH + 0x130 * member, 4), mode), setup, ret_bits=32, max_insn=2_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(str(x)[:90]); assert len(failed) < 30 + n // 5, failed[:5]; continue
        moved = [e.r8(e.g(d)) for i in range(8) for d in (-0xc78 + i * 0x130, -0xc78 + i * 0x130 + 0x12f, -0x1670 + i, 0xc29 + 4 * i)]
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        fin = {int(a) - A4V: x for a, x in v['fin'].items() if part(int(a) - A4V)}
        text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
        ret = v['ret']
        out.append({'keys': keys, 'member': member, 'mode': mode, 'used': len(e.done), 'returned': e.stop_pc is None, 'uses': list(e.uses),
                    'ret': None if e.stop_pc is not None else ((ret - CH) // 0x130 if ret else -1), 'own': own, 'ri': sorted(ri),
                    'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16], **({'full': fin} if '--full' in sys.argv else {})})
    print('items', len(out), 'left out (no verdict)', len(failed), sorted(set(failed))[:6])
    print('used', sum(1 for r in out if r['uses']), 'returned', sum(1 for r in out if r['returned']), 'changed', sum(1 for r in out if r['n']))
    return out

VENUE = (1, 2, 3, 4, 5, 6, 8)
def venue_script(rnd, mode):
    act = {3: (0, 1, 2, 3, 82), 1: (87, 65, 77, 0, 1, 2), 2: (83, 70, 73, 0, 1, 2), 4: (82, 1), 5: (68, 1), 6: (69, 1), 8: (68, 3, 27)}[mode]
    out = []
    for _ in range(rnd.randrange(3, 40)):
        r = rnd.random()
        if r < .25: out.append(rnd.choice(act))
        elif r < .55: out.append(rnd.choice((49, 49, 49, 50, 51, 52, 53, 54, 55, 56, 57, 7, 8)))
        elif r < .75: out.append(rnd.choice((89, 89, 0, 78, 32)))
        elif r < .85: out.append(rnd.choice((201, 202, 203, 208)))
        else: out.append(rnd.choice((242, 243, 5, 6, 32, 13, 87, 83, 85, 27)))
    out += [27, 4]
    return out

def venue_setup(rnd, mode, info):
    base = setup_for(rnd, info)
    def setup(e):
        g = e.g
        base(e)
        n = e.r8(g(-0x1672))
        sb(e, 0xdb8, rnd.randrange(1, 6))
        for d in (-0x1308, -0x1304, -0x1310, -0x130c): e.w32(g(d), rnd.choice((0, 0, 5, 500, 5000, 200000, 3_000_000)))
        for table in (-0x165b, -0x15d4, -0x154d, -0x14c6, -0x143f, -0x13b8):
            for i in range(135):
                if table == -0x143f: v = rnd.choice((0, rnd.choice(IDS), rnd.randrange(1, 0x49)))
                elif table == -0x165b: v = rnd.choice((0, 0, 0, 3, 0x80, 0x40))
                else: v = rnd.choice((0, 0, 0, 1, 2, 5, 9, 14))
                e.w8(g(table) + i, v)
        for k in range(8):
            a = CH + 0x130 * k
            e.w8(a + 0x2f, rnd.choice((0, 0, 1))); e.w8(a + 0x23, rnd.choice((1, 5, 12, 33, 60))); e.w8(a + 0x24, 0)
            for i in range(18):
                if e.r8(a + 0xdc + i) and rnd.random() < .35: e.w8(a + 0x90 + i, e.r8(a + 0x90 + i) | 0x80)
                if rnd.random() < .5:
                    for off in (0xa3, 0xb6, 0xc9, 0xef): e.w8(a + off + i, 0)
        for i in range(0x130): e.w8(g(-0x2f8) + i, 0)
        e.w32(g(0x3270), CH)
        info['mode'] = mode
        if rnd.random() < .7: info['member'] = rnd.randrange(n) if e.r8(g(-0x104a)) != 2 else info['member']
    return setup

def venue_part(d):
    def r(a, n): return a <= d < a + n
    if r(-0x2f8 + 0x7d, 19): return False
    return (part(d) or r(-0x1308, 8) or r(-0x1310, 8) or r(-0x165b, 0x32a) or r(-0x2f8, 0x130) or r(0x3270, 4) or r(-0x2104, 4))

def venue(rnd, n):
    e = build(); Rc = Rec(e); out = []; failed = []; pristine = None
    quiet(e, e.ov(7, 0x4E08), 'identifytext')
    # `OV4+0xB6F8` (not enough) runs: its notice waits for a key
    other = {}
    while len(out) < n:
        mode = VENUE[len(out) % len(VENUE)]
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        keys = venue_script(rnd, mode); e.keys[:] = keys; e.done.clear(); e.uses.clear(); info = {}
        setup = venue_setup(rnd, mode, info)
        state = rnd.getstate()
        e.log.clear(); setup(e); rnd.setstate(state)
        member = info['member']
        try:
            v = Rc.run(e.ov(7, 0xF1C), ((CH + 0x130 * member, 4), mode), setup, ret_bits=32, max_insn=2_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(f'{mode}: {str(x)[:90]}'); assert len(failed) < 30 + n // 5, failed[:5]; continue
        moved = [e.r8(e.g(d)) for i in range(8) for d in (-0xc78 + i * 0x130, -0xc78 + i * 0x130 + 0x12f, -0x1670 + i, 0xc29 + 4 * i)]
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        fin = {int(a) - A4V: x for a, x in v['fin'].items() if venue_part(int(a) - A4V)}
        for a in v['fin']:
            d = int(a) - A4V
            if not venue_part(d): other[d] = other.get(d, 0) + 1
        text = ';'.join(f'{d}:{x}' for d, x in sorted(fin.items()))
        ret = v['ret']
        out.append({'keys': keys, 'member': member, 'mode': mode, 'used': len(e.done), 'returned': e.stop_pc is None,
                    'ret': None if e.stop_pc is not None else ((ret - CH) // 0x130 if ret else -1), 'own': own, 'ri': sorted(ri),
                    'n': len(fin), 'fin': hashlib.sha1(text.encode()).hexdigest()[:16], **({'full': fin} if '--full' in sys.argv else {})})
    print('venue', len(out), 'left out (no verdict)', len(failed), sorted(set(failed))[:6])
    for m in VENUE:
        rs = [r for r in out if r['mode'] == m]
        print(' mode', m, len(rs), 'returned', sum(r['returned'] for r in rs), 'changed', sum(1 for r in rs if r['n']))
    print('other bytes written (not compared):', sorted((hex(d), c) for d, c in other.items() if c > 0)[:60])
    return out

# the keys of the member page it can be given: the others open the quick reference or a stat box
PAGE = (201, 201, 202, 203, 204, 208, 73, 73, 20, 70, 65, 49, 32)
SWAPS = PAGE + (69, 69, 69, 69, 22, 23)  # keys under 20 open stat boxes, which wait for keys of their own

def pages(rnd, n, alphabet=PAGE):
    """OV7+0x0A96(n) with the item screen stood in for: each call records its member and returns a scripted one, or none (used)"""
    e = build(); Rc = Rec(e); out = []; pristine = None
    e.back = []; e.seen = []
    def items(e2, sp):
        sp = e2.uc.reg_read(UC_M68K_REG_A7)
        e2.seen.append([(e2.r32(sp + 4) - CH) // 0x130, e2.r16(sp + 8), e2.r8(e2.g(-0x33a5)), e2.r8(e2.g(-0x104a))])
        x = e2.back.pop(0) if e2.back else 0
        return 0 if x < 0 else CH + 0x130 * x
    e.stub(e.ov(7, 0xF1C), 'items', fn=items, argfn=lambda e2, sp: [], quiet=True)
    quiet(e, e.ov(7, 0x1DF2), 'draw'); quiet(e, e.ov(7, 0x2EE2), 'panel'); quiet(e, e.ov(7, 0x2660), 'prompt')
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        keys = [rnd.choice(alphabet) for _ in range(rnd.randrange(0, 12))] + [27] * (1 if alphabet is PAGE else 2)
        back = [rnd.choice((-1, 0, 1, 2)) for _ in keys]
        count = rnd.choice((1, 3, 6, 8)); size = rnd.randrange(1, count + 1); mode = rnd.choice((1, 1, 2))
        order = list(range(count)); rnd.shuffle(order)
        who = rnd.randrange(size if mode == 2 else count)
        def setup(e):
            sb(e, -0x104a, mode); sb(e, -0x1672, count); sb(e, 0x1f74, size)
            for i in range(8):
                sb(e, -0xc78 + i * 0x130, 0x40 + i); sb(e, -0xc78 + i * 0x130 + 0x12f, 0x60 + i); sb(e, -0x1670 + i, 0x10 + i); sb(e, 0xc29 + 4 * i, 0x20 + i)
            for i, v in enumerate((order + [0xff] * 9)[:9]): sb(e, -0xc81 + i, v)
            for d in (-0x339e, -0x35a0, -0x33a5, -0x32e1, -0x1049): sb(e, d, 0)
        e.keys[:] = keys; e.done.clear(); e.seen.clear(); e.back[:] = back
        v = Rc.run(e.ov(7, 0xA96), (who,), setup, max_insn=2_000_000, stops=(0xfffffe,))
        moved = [e.r8(e.g(d)) for i in range(8) for d in (-0xc78 + i * 0x130, -0xc78 + i * 0x130 + 0x12f, -0x1670 + i, 0xc29 + 4 * i)]
        init = {int(a): x for a, x in v['init'].items()}
        init.update({int(a): x for a, x in v['wpre'].items() if int(a) not in init})
        own = {str(a - A4V): x for a, x in init.items() if a - A4V in (-0x104a, -0x1672, 0x1f74, -0x33a5, -0x32e1) or -0xc81 <= a - A4V < -0xc78}
        fin = sorted((int(a) - A4V, x) for a, x in v['fin'].items() if int(a) - A4V in (-0x104a, -0x33a5, -0x32e1))
        out.append({'keys': keys, 'back': back, 'who': who, 'used': len(e.done), 'returned': e.stop_pc is None, 'calls': list(e.seen), 'own': own, 'fin': fin, 'moved': moved})
    print('pages', len(out), 'item screens opened', sum(len(r['calls']) for r in out), 'returned', sum(1 for r in out if r['returned']))
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    out = sys.argv[1]
    unit = (lambda r, k: pages(r, k, SWAPS)) if '--exchange' in sys.argv else pages if '--pages' in sys.argv else venue if '--venue' in sys.argv else gen
    data = json.dumps(unit(random.Random(13), n), separators=(',', ':'))
    if out.endswith('.gz'):
        with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())
    else: open(out, 'w').write(data)

if __name__ == '__main__': main()
