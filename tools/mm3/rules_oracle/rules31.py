# /// The item screen's page (OV7+0x0F1C's drawing: the button panel, the list, the arrows OV7+0x0788, the icons' draw lists).
"""The whole item screen of rules13 with the page's own routines run (`strcpy`, the worn code `OV7+0x55D4`) and the window and
icon calls recorded. Every string the page is composed from, every name and the price tables are made up, so the vectors hold
nothing of the program's. `rules31.py OUT.json.gz [--n N]`; `EXPLORE=1` prints a few pages with the program's strings."""
import gzip, json, os, random, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules13 as r13, rules29 as r29, rules30 as r30
from emu import Emu, A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules2 import CH, sb
from rules3 import UI_QUIET, quiet, R

PAGE_STRINGS = (0x1c07, 0x1c0b, 0x1c0c, 0x1c4d, 0x1c32, 0x1c4e, 0x1c88, 0x1cd7, 0x1cd9, 0x1cda, 0x1d27, 0x1d77, 0x1db1)
# conversions the panel's format uses: rules29's pattern knows them all
JT = (-0x7fe6, -0x7e54, -0x7eb4, -0x7ff2, -0x7ff8, -0x7df4, -0x7de2, -0x7e30, -0x7e3c, -0x7e7e, -0x7f32, -0x7eea, -0x7ef6, -0x7cc2, -0x7b4e, -0x7b56)

def build(text=True):
    e = Emu(); e.shown = []; e.waits = []; e.fmts = []; e.patched = {}; e.arrows = []; e.lists = []
    ours = {R(a) for a in (0x188A, 0x3BC, 0x1B50, 0x13C10, 0x5EB2, 0xBEF6, 0x14DCC, 0x945E)}
    for n, a in UI_QUIET.items():
        if a not in ours: quiet(e, a, n)
    for d in JT:
        a = e.g(d)
        if e.r16(a) == 0x4ef9 and e.r32(a + 2) not in UI_QUIET.values() and e.r32(a + 2) not in ours: quiet(e, e.r32(a + 2), f'jt{-d:x}')
    if text: e.stub(e.ov(7, 0x4E08), 'identifytext', fn=lambda e2, sp: e2.uc.mem_write(A4V + 0x21fe, b'made up\0'), argfn=lambda e2, sp: [], quiet=True)
    e.keys = []; e.done = []; e.uses = []
    def key(e2, sp):
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0)); return e2.done[-1]
    e.stub(R(0x6F46), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    e.stub(e.ov(7, 0), 'use', argfn=lambda e2, sp: [], quiet=True)
    def arrow(e2, sp):
        from unicorn.m68k_const import UC_M68K_REG_A7
        sp = e2.uc.reg_read(UC_M68K_REG_A7)
        e2.arrows.append([e2.r16(sp + 8), e2.r16(sp + 10), e2.r16(sp + 12)]); return 0
    e.stub(e.r32(e.g(-0x7e5a) + 2), 'blit', fn=arrow, argfn=lambda e2, sp: [], quiet=True)
    def hook(addr, fn):
        from unicorn import UC_HOOK_CODE
        from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    e.hooks = hook
    return e

LIST = re.compile('\x05([ 0-9a-f]{8})')

def read_list(e, a):
    """a draw list: 0xFFFF and a sheet, entries of x, y, flags, frame, ended by 0xFFFF"""
    out, o = [], 6
    while e.r16(a + o) != 0xffff and len(out) < 12:
        out.append([e.r16(a + o + 2 * i) for i in range(4)]); o += 8
    return out

class Waits(list):
    """at every key: the page as last printed, the row lists it names and the two arrows"""
    def __init__(self, e): super().__init__(); self.e = e
    def pop(self, i=-1):
        e = self.e
        page = [w for w in e.shown if len(w) > 8 and w[0] in (0, 0xe2) and w[3] in (0x2d, 0x6c)]
        seen = None
        if len(page) == 2:
            panel, listw = page
            # the list is reprinted into its window: the last page text and the line after it
            texts = listw[8:]
            text = [t for t in texts if len(t) > 8][-1]
            rows = [read_list(e, int(h.strip(), 16)) for h in LIST.findall(text)]
            seen = {'panel': panel[:8], 'list': listw[:8], 'buttons': LIST.sub('\x05#', panel[8]),
                    'text': LIST.sub('\x05#', text), 'after': texts[-1], 'rows': rows, 'arrows': e.arrows[-2:]}
        e.waits.append(seen)
        return super().pop(i)

class Strings(r30.Strings):
    def __init__(self, e, rnd, on=True):
        super().__init__(e, rnd, on)
        if not on: return
        for at in PAGE_STRINGS:
            t = r30.fake(rnd, r29.cstr(e, OV_BASE[7] + at))
            self.places.append((OV_BASE[7] + at, t + b'\0'))
            self.ov[f'7:{at:x}'] = t.decode('latin1')

# the tables the price is worked out with: made up, so no price in a page comes from the program's numbers
def tables(e, rnd):
    g = e.g
    for i in range(0x54): e.w16(g(-0x293a) + 2 * i, rnd.randrange(1, 4000))
    for i in range(16):
        e.w8(g(-0x299b) + i, rnd.randrange(0, 12)); e.w8(g(-0x2a05) + i, rnd.randrange(0, 60)); e.w8(g(-0x2984) + i, rnd.randrange(0, 60))
    for i in range(0x50): e.w16(g(-0x26a4) + 2 * i, rnd.randrange(0, 2000))
    for i in range(2): e.w8(g(-0x3c95) + i, rnd.choice((1, 2)))

def gen(rnd, n, explore=False):
    e = build(); r29.record(e); e.keys = Waits(e); Rc = Rec(e); out = []; failed = []; pristine = None
    words = Strings(e, random.Random(31), not explore)
    modes = (0,) + r13.VENUE
    tries = 0
    while len(out) < n:
        mode = modes[tries % len(modes)]; tries += 1
        e.reset(); e.uc.ctl_flush_tb(); words.write(e)
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        info = {}
        if mode:
            keys = r13.venue_script(rnd, mode)[:14] + [27, 4]; setup = r13.venue_setup(rnd, mode, info)
        else:
            keys = r13.script(rnd)[:14] + [27]; setup = r13.setup_for(rnd, info)
        state = rnd.getstate()
        e.loaded = []; e.log.clear(); words.write(e); setup(e); rnd.setstate(state)
        member, mode = info['member'], info['mode']
        e.shown.clear(); e.waits.clear(); e.arrows.clear()
        e.keys[:] = keys; e.done.clear()
        box = {}
        tseed = rnd.randrange(1 << 30)
        def full(x):
            words.write(x); setup(x); tables(x, random.Random(tseed))
            for k in range(8): x.uc.mem_write(CH + 0x130 * k, f'{"abcdefgh"[k]}{k}'.encode() + b'\0')
            x.w16(A4V - 0x21fe + 0x4200, 0)
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, size in r30.SPANS for i in range(size)}
        try:
            v = Rc.run(e.ov(7, 0xF1C), ((CH + 0x130 * member, 4), mode), full, ret_bits=32, max_insn=3_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(f'{mode}: {str(x)[:90]}'); assert len(failed) < 30 + n // 3, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box.pop('pre').items(): init.setdefault(A4V + d, x)
        # what was written over without being read may be left from the run before: only the file's own byte is kept
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        waits = [w for _, w in zip(range(len(e.waits)), e.waits)]
        for w in waits:
            if w and w['after'] != words.ov.get('7:1db1') and not explore: w['after'] = None
        out.append({'mode': mode, 'member': member, 'keys': keys, 'used': len(e.done), 'own': own, 'ri': sorted(ri), 'waits': waits})
    print('item pages', len(out), 'no verdict', len(failed), sorted(set(failed))[:6],
          'key waits', sum(len(r['waits']) for r in out), 'with a page', sum(1 for r in out for w in r['waits'] if w))
    return {'ov': words.ov, 'names': words.names, 'runs': out}

DETAIL_STRINGS = (0x528c, 0x5291, 0x5295, 0x529e, 0x52a3, 0x52a8, 0x52ad, 0x52b2, 0x52b7, 0x52bc, 0x52c3, 0x52d1, 0x52d8,
                  0x52e1, 0x52e5, 0x52e9, 0x53ca, 0x53cf, 0x53d4, 0x53d9, 0x53de, 0x53e3)
# the pointer tables the list of powers names things from: (first pointer, how many)
DETAIL_TABLES = ((-0x483e, 10), (-0x433a, 6), (-0x4322, 6), (-0x4a82, 0x50))

def details(rnd, n=300):
    """`OV7+0x4E08(slot, record)`, the text of what an identified item does, on made-up items, tables and words"""
    e = build(False); r29.record(e); e.loaded = []; out = []; ov = {}; names = {}
    for at in DETAIL_STRINGS:
        t = r30.fake(rnd, r29.cstr(e, OV_BASE[7] + at)); ov[f'7:{at:x}'] = t.decode('latin1')
    where = []
    for first, count in DETAIL_TABLES:
        for i in range(count):
            d = first + 4 * i; p = e.r32(A4V + d); t = ''.join(rnd.choice('abcdefgh') for _ in range(rnd.randrange(3, 9)))
            names[str(d)] = t; where.append((d, p, t))
    # one place for every made-up name, past the data segment's strings
    spare = 0x600000 + 0x8000
    pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
    for _ in range(n):
        e.reset(); e.uc.ctl_flush_tb()
        for at in DETAIL_STRINGS: e.uc.mem_write(OV_BASE[7] + at, ov[f'7:{at:x}'].encode('latin1') + b'\0')
        for i, (d, p, t) in enumerate(where):
            e.uc.mem_write(spare + 16 * i, t.encode() + b'\0'); e.w32(A4V + d, spare + 16 * i)
        g = e.g; own = {}
        def put(d, v): e.w8(g(d), v); own[d] = v & 0xff
        slot = rnd.randrange(18); cls_mask = [1 << i for i in range(8)]
        ident = rnd.choice((0, 1, 5, 0x21, 0x22, 0x29, 0x30, 0x46, 0x49, 0x4a, 0x63, 0x64, rnd.randrange(1, 0x70)))
        a3, b6, c9, ef = rnd.randrange(16), rnd.randrange(16), rnd.randrange(16), rnd.randrange(0x50)
        rec = CH + 0x130 * rnd.randrange(8)
        for base, v in ((0xa3, a3), (0xb6, b6), (0xc9, c9), (0xdc, ident), (0xef, ef)): put(rec + base + slot - A4V, v)
        for i in range(8): put(-0x3c92 + i, cls_mask[i])
        put(-0x26ee + ident, rnd.choice((0, 0, 0xff, rnd.randrange(256))))
        for i in range(16): put(-0x55ce + i, rnd.choice((0x49, 5, 0x21, 0x50)))
        put(-0x2780 + ident, rnd.choice((0, 1, 3, 7, 20, 200))); put(-0x2737 + ident, rnd.choice((0, 1, 2, 4, 8)))
        put(-0x27c9 + ident, rnd.choice((0, 0, 1, 5, 40)))
        for table, at in ((-0x29c9, b6), (-0x29e0, b6), (-0x29b2, b6), (-0x2984, c9)): put(table + at, rnd.choice((0, 1, 3, 10, 0xff, 0xf0)))
        put(-0x2a05 + a3, rnd.choice((0, 1, 9, 50))); put(-0x2a2a + a3, rnd.choice((0, 0, 4, 30))); put(-0x3ce1 + ef, rnd.randrange(0x50))
        limits = sorted(rnd.sample(range(1, 15), 5)) + [255]
        for i, v in enumerate(limits): put(-0x53dc + i, v); put(-0x53ec + i, v)
        e.call(e.ov(7, 0x4E08), ((slot, 2), (rec, 4)), max_insn=300_000)
        out.append({'slot': slot, 'record': rec - A4V, 'own': {str(d): v for d, v in own.items()}, 'text': r29.cstr(e, A4V + 0x21fe).decode('latin1')})
    return {'ov': ov, 'names': names, 'runs': out}

def hits(rnd, n=400):
    """the item screen's click places: `R+0x7712` with the pointers the screen sets, on made-up tables"""
    e = build(); out = []
    for _ in range(n):
        e.reset(); e.uc.ctl_flush_tb(); g = e.g; own = {}
        def put8(d, v): e.w8(g(d), v); own[d] = v & 0xff
        def put16(d, v): put8(d, v >> 8); put8(d + 1, v)
        for i in range(5):
            put16(-0x2fe4 + 2 * i, rnd.randrange(0, 260)); put8(-0x2fd8 + i, rnd.randrange(40, 120)); put8(-0x2fd3 + i, rnd.randrange(8, 60)); put8(-0x2fce + i, rnd.randrange(8, 40))
        put16(-0x2fe4 + 10, 0xffff)
        for i in range(11):
            put16(-0x2fc8 + 2 * i, rnd.randrange(0, 100)); put8(-0x2fb0 + i, rnd.randrange(0, 120)); put8(-0x2f9a + i, rnd.randrange(1, 20)); put8(-0x2fa5 + i, rnd.randrange(20, 256))
        put16(-0x2fc8 + 22, 0xffff)
        for d, v in ((-0x1056, -0x2fe4), (-0x1048, -0x2fd8), (-0x1be, -0x2fd3), (-0x1c2, -0x2fce)): e.w32(g(d), A4V + v)
        x, y = rnd.randrange(0, 320), rnd.randrange(0, 127)
        e.w16(g(-0x1c6), x); e.w16(g(-0x1c8), y); e.w8(g(-0x104a), 1)
        got = e.call(R(0x7712), (), max_insn=100_000) & 0xffff
        out.append({'own': {str(d): v for d, v in own.items()}, 'x': x, 'y': y, 'got': got})
    return out

def main():
    if os.environ.get('EXPLORE'):
        data = gen(random.Random(3), 8, True)
        for r in data['runs'][:8]:
            print('mode', r['mode'], r['keys'][:5], repr(r['waits'][:2])[:1400])
        return
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = gen(random.Random(31), n)
    data['a4'] = A4V
    data['details'] = details(random.Random(32))
    data['hits'] = hits(random.Random(33))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(json.dumps(data, separators=(',', ':')).encode())

if __name__ == '__main__': main()
