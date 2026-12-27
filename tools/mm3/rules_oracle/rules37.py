# /// The casting screen OV8+0x252E(0) run whole with scripted keys, the list OV4+0xF5B6 and the spells' own windows.
"""What stands on the screen at every key wait, in a fight and out of one. The windows are recorded as rules29 records
them; the number entry `R+0xB6AA` runs for real with its character reader fed from the same keys. The spell handlers run;
the hit engine, the item screen, map changes and the redraw are stubbed. Every string composed from is overwritten by
made-up text of the same length with the same conversions and control bytes, and every name a data pointer reaches is
made up. `rules37.py OUT.json.gz [--n N]`; `WHY=1` prints why runs have no verdict."""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules3
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
import rules12 as r12, rules29 as r29, rules30 as r30
from emu import Emu, A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R, OV4, UI_QUIET, quiet
from rules2 import CH

SPARE = 0x608000
OVERLAY = {8: (0x294, 0x3ae, 0x44e, 0x514, 0xe22, 0xe44, 0x1297, 0x1629, 0x1aaa, 0x1d50, 0x2d87, 0x2e21),
           4: (0xf572, 0xf582, 0xf59f, 0xfcab, 0xfccb, 0xfda5), 0: (0xbf76, 0xb7c2, 0xb7d0, 0xb7e0)}
# pointer tables of the data segment: where the pointers stand, and whether the text is a format
POINTED = {'spell': [-0x4a82 + 4 * n for n in range(78)], 'cost': [-0x45aa, -0x45a6], 'direction': [-0x47e2 + 4 * n for n in range(4)],
           'place': [-0x4946 + 4 * n for n in range(110)], 'monster': [-0x4bea + 4 * n for n in range(90)],
           'special': [-0x45a2 + 4 * n for n in range(40)], 'failed': [-0x52a6], 'blocked': [-0x52aa]}
OURS = {R(a) for a in (0x188A, 0x3BC, 0x1B50, 0x13C10, 0x5EB2, 0xBEF6, 0x14DCC)}

def addr(overlay, at): return OV_BASE[overlay] + at if overlay else R(at)

def build():
    e = Emu(); e.shown = []; e.waits = []; e.fmts = []; e.patched = {}
    for n, a in UI_QUIET.items():
        if a not in OURS: quiet(e, a, n)
    quiet(e, R(0x971C), 'cue')
    for d, n in ((-0x7cc2, 'msg'), (-0x7ef6, 'f794c'), (-0x7b4e, 'b8fc'), (-0x7b56, 'b8c8'), (-0x7eea, 'f7abc'), (-0x7ff8, 'mouse'),
                 (-0x7df4, 'be2a'), (-0x7ff2, 'e2'), (-0x7e54, 'music'), (-0x7eb4, 'music2'), (-0x7de2, 'bf7e'), (-0x7e3c, 'res'),
                 (-0x7e7e, 'res2'), (-0x7f32, 'snd')):
        a = e.g(d)
        if e.r16(a) == 0x4ef9 and e.r32(a + 2) not in UI_QUIET.values() and e.r32(a + 2) not in OURS: quiet(e, e.r32(a + 2), n)
    for a, n in ((OV4(0), 'redraw'), (OV4(0xE6EA), 'engine'), (OV4(0x98B4), 'entered'), (OV4(0x97E6), 'tomap'), (OV4(0x60), 'entrance'),
                 (R(0xFEA6), 'rest'), (e.ov(7, 0xF1C), 'items')):
        quiet(e, a, n)
    e.walks = []
    e.stub(OV4(0x3DA), 'walk', fn=lambda e2, sp: e2.walks.pop(0) if e2.walks else 0, argfn=lambda e2, sp: [], quiet=True)
    def hooks(at, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=at, end=at)
    e.hooks = hooks
    e.keys = []; e.done = []
    def key(e2, sp):
        e2.waits.append([list(w) for w in e2.shown])
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0)); return e2.done[-1]
    for at in (0x6F46, 0x799C):
        e.stub(R(at), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    return e

class Words:
    """the made-up strings and names; `write` puts them where the program looks"""
    def __init__(self, e, rnd):
        self.places, self.ov, self.names, self.ptrs = [], {}, {}, []
        real = [r29.cstr(e, addr(8, 0x2d87))]
        for overlay, ats in OVERLAY.items():
            for at in ats:
                # the casting screen's format stands twice in the overlay, byte for byte: one made-up text for both
                t = bytes.fromhex(self.ov['8:2d87'].encode('latin1').hex()) if (overlay, at) == (8, 0x2e21) else r30.fake(rnd, r29.cstr(e, addr(overlay, at)))
                if (overlay, at) == (0, 0xb7e0):
                    assert r29.cstr(e, addr(0, 0xb7d0)) == r29.cstr(e, addr(0, 0xb7e0))
                    t = self.ov['0:b7d0'].encode('latin1')
                if (overlay, at) == (8, 0x2e21): assert r29.cstr(e, addr(8, 0x2d87)) == real[0] == r29.cstr(e, addr(8, 0x2e21))
                self.places.append((addr(overlay, at), t + b'\0')); self.ov[f'{overlay}:{at:x}'] = t.decode('latin1')
        word = lambda lo, hi: ''.join(rnd.choice('abcdefgh') for _ in range(rnd.randrange(lo, hi)))
        spare = SPARE
        for kind, ds in POINTED.items():
            for d in ds:
                # a few names long enough to run a row of Identify Monster into the next
                t = word(30, 44) if kind == 'monster' and rnd.random() < .08 else word(2, 9)
                if kind == 'blocked': t = word(2, 5) + ' %s ' + word(2, 5)
                self.names[str(d)] = t; self.places.append((spare, t.encode() + b'\0')); self.ptrs.append((d, spare)); spare += 48
    def write(self, e):
        for a, t in self.places: e.uc.mem_write(a, t)
        for d, p in self.ptrs: e.w32(A4V + d, p)

# spells with windows of their own, weighted up
WINDOWS = (45, 53, 33, 24, 37, 15, 5, 49, 68, 2, 7, 26, 59, 60, 70, 17, 41, 42, 50, 61, 23, 0, 3, 8, 4, 57, 75)
BOOK_KEYS = (0, 1, 1, 2, 3, 4, 4, 5, 6, 8, 11, 12, 13, 14, 15, 27, 48, 49, 50, 53, 57, 83, 222, 223, 242, 243, 201, 202, 203, 208, 9, 7)
PICK_KEYS = (0xc9, 0xc9, 0xca, 0xcb, 0xd0, 27, 0, 1, 2, 3, 0x46, 0x45, 0x43, 0x41, 82, 83, 49, 50, 53, 54, 57, 48, 13, 13, 8, 32)

def script(rnd):
    out = []
    for _ in range(rnd.randrange(1, 8)):
        r = rnd.random()
        if r < .5:
            out.append(rnd.choice((0, 67)))
            out += [rnd.choice(PICK_KEYS) for _ in range(rnd.randrange(0, 5))]
        elif r < .8:
            out.append(rnd.choice((1, 78)))
            out += [rnd.choice(BOOK_KEYS) for _ in range(rnd.randrange(1, 7))]
            out.append(rnd.choice((13, 15, 83, 27, 12)))
        elif r < .92: out.append(rnd.choice((201, 202, 203, 204, 208)))
        else: out.append(rnd.choice((2, 27, 5, 65, 13)))
    return out

def setup_for(rnd, words):
    fight = r12.setup_for(rnd)
    def setup(e):
        fight(e)
        g = e.g
        n = e.r8(g(-0x1672))
        e.w8(g(-0x104a), rnd.choice((1, 1, 2)))
        order = list(range(n)); rnd.shuffle(order)
        for i, v in enumerate(order + [0] * (9 - n)): e.w8(g(-0xc81) + i, v)
        e.w8(g(-0x3309), rnd.randrange(n)); e.w8(g(-0x33a4), rnd.choice((0xff, 0, 1, n - 1, n)))
        e.w8(g(-0x1c4), 1 if rnd.random() < .05 else 0)
        e.w8(g(-0xde) + 0x310, rnd.choice((0, 0, 1))); e.w8(g(-0x3305), 0)
        for off in range(0x314, 0x31b): e.w8(g(-0xde) + off, rnd.random() < .75)
        for k in range(8):
            a = CH + 0x130 * k
            name = f'{"abcdefgh"[k]}{rnd.randrange(1000)}'.encode() + b'\0'
            e.uc.mem_write(a, name)
            if rnd.random() < .7:
                e.w8(a + 0x7b, rnd.choice(WINDOWS)); e.w16(a + 0x128, rnd.choice((0, 3, 200, 900, 900, 900)))
            elif rnd.random() < .1: e.w8(a + 0x7b, 0xff)
            e.w8(a + 0x77, rnd.choice((0, 1, 2, 30))); e.w8(a + 0x78, rnd.randrange(16)); e.w8(a + 0x79, rnd.randrange(16))
            if rnd.random() < .12: e.w8(a + 0x113 + rnd.choice((8, 11, 12, 13, 15)), 1)
        # out of a fight the program looks for the last member with spell points; with none it takes the record before the first
        if not any(e.r8(CH + 0x130 * k + 0x7a) for k in range(n)):
            e.w8(CH + 0x130 * (n - 1) + 0x13, 3); e.w8(CH + 0x130 * (n - 1) + 0x7a, 1)
        e.w32(g(-0x1304), rnd.choice((0, 2, 1000, 100000)))
        e.walks[:] = [rnd.choice((0, 0, 0x1111, 0x22)) for _ in range(6)]
        words.write(e)
    return setup

FINAL = [(CH + 0x130 * k + off - A4V) for k in range(8) for off in (0x7b, 0x128, 0x129)] + [-0x33a4] + list(range(-0x1304, -0x1300))

def gen(rnd, n):
    e = build(); r29.record(e, own_sprintf=False); words = Words(e, random.Random(37)); Rc = Rec(e)
    e.keys = []
    e.hooks(R(0x13C10), lambda sp: r29.sprintf(e, sp))
    out, failed, pristine = [], [], None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.shown.clear(); e.waits.clear(); e.done.clear()
        keys = script(rnd) + [27] * 3
        e.keys[:] = keys
        box = {}
        def setup(x):
            setup_for(rnd, words)(x)
            box['walks'] = list(x.walks)
            # the names are read by the harness's own `sprintf`, which the recorder does not see
            names = [CH + 0x130 * k - A4V + i for k in range(8) for i in range(8)]
            box['pre'] = {d: x.uc.mem_read(A4V + d, 1)[0] for d in FINAL + names}
        try:
            v = Rc.run(e.ov(8, 0x252E), (0,), setup, max_insn=4_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(str(x)[:100]); assert len(failed) < 30 + n // 3, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box['pre'].items(): init.setdefault(A4V + d, x)
        # a byte written without having been read may be left from the run before: kept as 0 unless it is the file's
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        for d, _ in words.ptrs:
            for i in range(4): own.pop(str(d + i), None)
        fin = {int(a) - A4V: x for a, x in v['fin'].items()}
        out.append({'own': own, 'ri': sorted(ri), 'keys': keys, 'used': len(e.done), 'returned': e.stop_pc is None, 'walks': box['walks'],
                    'waits': [[w[:8] + w[8:] for w in shown if isinstance(w[0], int)] for shown in e.waits],
                    'fin': [fin.get(d, box['pre'][d]) for d in FINAL], **({'ret': v['ret']} if e.stop_pc is None else {})})
    kinds = {}
    for r in out:
        for w in r['waits']:
            if w: kinds[tuple(w[-1][:4])] = kinds.get(tuple(w[-1][:4]), 0) + 1
    print('casting screens', len(out), 'no verdict', len(failed), sorted(set(failed))[:6] if os.environ.get('WHY') else '', 'key waits', sum(len(r['waits']) for r in out))
    print(' windows at a wait:', kinds)
    return {'ov': words.ov, 'names': words.names, 'a4': A4V, 'final': FINAL, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = json.dumps(gen(random.Random(37), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
