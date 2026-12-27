# /// The item screen's messages and questions (R+0xBEF6, R+0x8A40, OV7+0x087A, OV7+0x2764) and the short notices OV4+0xB6F8.
"""The whole item screen of rules13 (own and venue modes) with the window routines recorded instead of silenced and the item
name routine `OV7+0x05CC` run. Every string the windows are composed from is overwritten in the loaded image with a made-up one
of the same length and the same conversions, so neither the vectors nor the port's expected output holds a word of the
program's. `short` runs `OV4+0xB6F8` alone. `rules30.py OUT.json.gz [--n N]`; `EXPLORE=1` prints the windows of a few runs
with the program's own strings (scratch only, never saved)."""
import gzip, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules13 as r13, rules29 as r29
from emu import Emu, A4V, CODE_BASE, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules2 import CH
from rules3 import UI_QUIET, quiet, R

# overlay 7's formats and fixed strings, the root's two window texts, overlay 4's two short notices
OV7S = (0x97c, 0x9a6, 0x9a9, 0x74e, 0x766, 0x767, 0x768, 0x769, 0x774, 0x775, 0x780, 0x781, 0x782, 0x786, 0x787, 0x858, 0x86c, 0x875,
        0x1db5, 0x1dd8, 0x283c, 0x2869, 0x286e, 0x2874, 0x2d5e, 0x4b92, 0x4bad, 0x4bc3, 0x4be6, 0x4c1c, 0x4c5f, 0x4c7f, 0x4ca7, 0x4cbf,
        0x4ce3, 0x4d10, 0x4d26, 0x4d42, 0x4d5b, 0x4d7c, 0x4d95, 0x4daa, 0x4dc2, 0x4dd7, 0x4df0)
ROOTS = (0xbf76, 0x8bf8)
OV4S = (0xb7b6, 0xb7d5)
# the data segment's pointer tables the names come from: (first pointer, how many)
TABLES = ((-0x4e8a, 0x50), (-0x502a, 0x68), (-0x514e, 0x48), (-0x51aa, 0x18), (-0x523e, 0x28), (-0x483e, 10), (-0x478e + 0x40, 4),
          (-0x442a, 4), (-0x52a6, 1), (-0x52aa, 1), (-0x455e, 81))

def original(e, a): return r29.cstr(e, a)

def fake(rnd, text):
    """the same length, the same conversions and control bytes, other letters"""
    keep = set()
    for m in r29.CONV.finditer(text): keep.update(range(m.start(), m.end()))
    return bytes(c if i in keep or c < 32 or c >= 127 else rnd.choice(b'abcdefgh ') for i, c in enumerate(text))

def build():
    e = Emu(); e.shown = []; e.waits = []; e.fmts = []; e.patched = {}
    ours = {R(a) for a in (0x188A, 0x3BC, 0x1B50, 0x13C10, 0x5EB2, 0xBEF6)}
    for n, a in UI_QUIET.items():
        if a not in ours: quiet(e, a, n)
    for d in (-0x7fe6, -0x7e54, -0x7eb4, -0x7ff2, -0x7ff8, -0x7df4, -0x7de2, -0x7e30, -0x7e3c, -0x7e7e, -0x7c56, -0x7f32, -0x7eea, -0x7ef6, -0x7cc2, -0x7b4e, -0x7b56):
        a = e.g(d)
        if e.r16(a) == 0x4ef9 and e.r32(a + 2) not in UI_QUIET.values() and e.r32(a + 2) not in ours: quiet(e, e.r32(a + 2), f'jt{-d:x}')
    quiet(e, e.ov(7, 0x55D4), 'worncol')
    # the class list of an identified item is not ported: a made-up line stands in its buffer
    e.stub(e.ov(7, 0x4E08), 'identifytext', fn=lambda e2, sp: e2.uc.mem_write(A4V + 0x21fe, b'made up\0'), argfn=lambda e2, sp: [], quiet=True)
    e.keys = []; e.done = []; e.uses = []
    def key(e2, sp):
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0)); return e2.done[-1]
    e.stub(R(0x6F46), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    e.stub(e.ov(7, 0), 'use', argfn=lambda e2, sp: [], quiet=True)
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

class Strings:
    """made-up text in the places of the program's, the same for every run of one file"""
    def __init__(self, e, rnd, on=True):
        self.places, self.ov, self.names = [], {}, {}
        if not on: return
        for k, base, list_ in ((7, OV_BASE[7], OV7S), (0, CODE_BASE, ROOTS), (4, OV_BASE[4], OV4S)):
            for at in list_:
                t = fake(rnd, original(e, base + at))
                self.places.append((base + at, t + b'\0'))
                self.ov[f'{k}:{at:x}'] = t.decode('latin1')
        where = {}
        for first, n in TABLES:
            for i in range(n):
                d = first + 4 * i; p = e.r32(A4V + d)
                if not (DATA_BASE <= p < DATA_BASE + 0x20000 or CODE_BASE <= p < CODE_BASE + 0x20000): continue
                if p not in where:
                    where[p] = fake(rnd, original(e, p))
                    self.places.append((p, where[p] + b'\0'))
                self.names[str(d)] = where[p].decode('latin1')
    def write(self, e):
        for a, t in self.places: e.uc.mem_write(a, t)

SPANS = [(CH + 0x130 * k - A4V, 0x130) for k in range(8)] + [(-0x2f8, 0x130), (-0x21fe, 0)]

def gen(rnd, n, explore=False):
    e = build(); r29.record(e); Rc = Rec(e); out = []; failed = []; pristine = None
    words = Strings(e, random.Random(30), not explore)
    modes = (0,) + r13.VENUE
    tries = 0
    while len(out) < n:
        mode = modes[tries % len(modes)]; tries += 1
        e.reset(); e.uc.ctl_flush_tb(); words.write(e)
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        info = {}
        if mode:
            keys = r13.venue_script(rnd, mode); setup = r13.venue_setup(rnd, mode, info)
        else:
            keys = r13.script(rnd); setup = r13.setup_for(rnd, info)
        state = rnd.getstate()
        e.shown.clear(); e.waits.clear(); e.loaded = getattr(e, 'loaded', []); e.loaded.clear(); e.fmts.clear()
        e.log.clear(); words.write(e); setup(e); rnd.setstate(state)
        member, mode = info['member'], info['mode']
        e.shown.clear(); e.waits.clear()
        e.keys[:] = keys; e.done.clear()
        box = {}
        def full(x):
            words.write(x); setup(x)
            for k in range(8): x.uc.mem_write(CH + 0x130 * k, f'{"abcdefgh"[k]}{k}'.encode() + b'\0')
            x.w16(A4V - 0x21fe + 0x4200, 0)
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, size in SPANS for i in range(size)}
        try:
            v = Rc.run(e.ov(7, 0xF1C), ((CH + 0x130 * member, 4), mode), full, ret_bits=32, max_insn=3_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(f'{mode}: {str(x)[:90]}'); assert len(failed) < 30 + n // 3, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box.pop('pre').items(): init.setdefault(A4V + d, x)
        # what was written over without being read may be a message of the run before: only the file's own byte is kept
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            elif DATA_BASE <= a < DATA_BASE + DATA_LEN and str(a - A4V) not in words.names: own[str(a - A4V)] = x
            elif not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            else: own[str(a - A4V)] = x
        out.append({'mode': mode, 'member': member, 'keys': keys, 'used': len(e.done), 'own': own, 'ri': sorted(ri),
                    
                    # the item page's own windows are long; only their place is kept, so a notice put up over one is still caught
                    'waits': [(shown[-1] if shown[-1][0] in (0x2a, 0x32, 0x63) else shown[-1][:8]) if shown else None for _, shown in e.waits]})
    print('item windows', len(out), 'no verdict', len(failed), sorted(set(failed))[:6], 'key waits', sum(len(r['waits']) for r in out))
    return {'ov': words.ov, 'names': words.names, 'runs': out}

def short(rnd, words):
    """`OV4+0xB6F8(what, side, how)` alone"""
    e = build(); r29.record(e); e.loaded = []; out = []
    for what in range(3):
        for side in range(2):
            for how in range(2):
                e.reset(); e.uc.ctl_flush_tb(); words.write(e); e.shown.clear(); e.waits.clear()
                e.keys[:] = [32]; e.done.clear()
                Rec(e).run(e.ov(4, 0xB6F8), (what, side, how), lambda x: words.write(x), max_insn=100_000, stops=(0xfffffe,))
                out.append({'args': [what, side, how], 'waits': [shown[-1] for _, shown in e.waits]})
    return out

def main():
    if os.environ.get('EXPLORE'):
        data = gen(random.Random(3), 60, True)
        seen = set()
        for r in data['runs']:
            for w in r['waits']:
                k = repr(w)
                if w and w[0] != 0xe2 and k not in seen: seen.add(k); print(r['mode'], w[:8], w[8:])
        return
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = gen(random.Random(30), n)
    e = build()
    data['short'] = short(random.Random(30), Strings(e, random.Random(30)))
    data['a4'] = A4V
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(json.dumps(data, separators=(',', ':')).encode())

if __name__ == '__main__': main()
