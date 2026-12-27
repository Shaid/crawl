# /// The member page (OV7+0x0A96) with its stat boxes and the exchange of places, as the windows standing at every key.
"""The page's own routine with the value routines, the stat boxes, the exchange and the program's `sprintf` run; the window
open `R+0x188A`, print `R+0x3BC`, close `R+0x1B50`, the strip's mark `R+0xC166` and the sprite blit `R+0x945E` are recorded.
Every format string and every name is made up (same conversions and control bytes), so the vectors hold none of the
program's words. `rules32.py OUT.json.gz [--n N]`; `EXPLORE=1` prints one run."""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
import rules22 as r22, rules29 as r29, rules30 as r30
from emu import Emu, A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R, UI_QUIET, quiet
from rules2 import CH, sb

PAGE = (0xe14, 0x22ee, 0x249e, 0x24a4, 0x24aa, 0x24b0, 0x274e)
BOXES = (0x3c10, 0x3c12, 0x3c4d, 0x3c8a, 0x3cca, 0x3cf6, 0x3d23, 0x3d91, 0x3d9b, 0x3da4, 0x3daf, 0x3de5, 0x3e94, 0x3ea2, 0x3ea6,
         0x3ed9, 0x3f01, 0x3f2f, 0x3f3e, 0x3f47, 0x3f53, 0x3f67, 0x3f80, 0x3f97, 0x3fab)
# the pointer tables the page, the boxes and the exchange take words from: (first pointer, how many)
TABLES = ((-0x478e, 20), (-0x44aa, 24), (-0x473e, 18), (-0x47d2, 16), (-0x4d46, 3), (-0x483e, 10), (-0x4792, 1),
          (-0x4812, 6), (-0x47fa, 3), (-0x47ee, 7), (-0x4342, 2), (-0x46b6, 2))
SPARE = 0x608000

def build():
    e = Emu(); e.shown = []; e.marks = []; e.waits = []
    ours = {R(x) for x in (0x188A, 0x3BC, 0x1B50, 0x13C10, 0x945E, 0xC166, 0x5EB2)}
    for name, x in UI_QUIET.items():
        if x not in ours: quiet(e, x, name)
    for d in (-0x7fe6, -0x7e54, -0x7eb4, -0x7ff2, -0x7ff8, -0x7df4, -0x7de2, -0x7e3c, -0x7e7e, -0x7f32, -0x7eea, -0x7ef6, -0x7cc2, -0x7b4e, -0x7b56, -0x7b16):
        t = e.g(d)
        # `-0x7df4` sets the click places of a box: harmless, and the rest is screen work
        if e.r16(t) == 0x4ef9 and e.r32(t + 2) not in UI_QUIET.values() and e.r32(t + 2) not in ours: quiet(e, e.r32(t + 2), f'jt{-d:x}')
    # the awards box frees and loads its names' file: the made-up block stands
    quiet(e, R(0xB7F4), 'award_file')
    e.keys = []; e.done = []
    def key(e2, sp):
        if not e2.keys:
            e2.stop_pc = 1; e2.uc.emu_stop(); return 0
        e2.done.append(e2.keys.pop(0)); return e2.done[-1]
    e.stub(R(0x6F46), 'key', fn=key, argfn=lambda e2, sp: [], quiet=True)
    def hook(addr, fn):
        def h(uc, at, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    e.hooks = hook
    def opened(sp):
        e.shown.append([e.r16(sp + 2 * i) for i in range(8)] + [r29.cstr(e, e.r32(sp + 16)).decode('latin1')]); return 0
    def printed(sp):
        s = r29.cstr(e, e.r32(sp)).decode('latin1')
        if e.shown: e.shown[-1].append(s)
        return 0
    def closed(sp):
        n = e.r16(sp)
        if n: del e.shown[max(0, len(e.shown) - n):]
        return 0
    def mark(sp): e.marks.append(e.r16(sp)); return 0
    def blit(sp): e.blits.append([e.r32(sp) - A4V, e.r16(sp + 4), e.r16(sp + 6), e.r16(sp + 8), e.r16(sp + 10)]); return 0
    loads = []
    def load(sp):
        loads.append(r29.cstr(e, e.r32(sp)).decode('latin1')); return 0x500000 + 0x100 * len(loads)
    for a, fn in ((0x188A, opened), (0x3BC, printed), (0x1B50, closed), (0xC166, mark), (0x945E, blit), (0x5EB2, load)): e.hooks(R(a), fn)
    e.hooks(e.ov(7, 0xF1C), lambda sp: e.acts.append('items') or e.r32(sp))
    e.hooks(R(0xA698), lambda sp: e.acts.append('quick') or 0)
    e.loads = loads
    return e

class Waits(list):
    def __init__(self, e): super().__init__(); self.e = e
    def pop(self, i=-1):
        e = self.e
        # places of icons and cursor stay out: they are the program's tables, and the port reads them from the user's file
        e.waits.append({'windows': [list(w) for w in e.shown], 'mark': e.marks[-1] if e.marks else None, 'acts': list(e.acts)})
        return super().pop(i)

class Words:
    def __init__(self, e, rnd, on=True):
        self.places, self.ov, self.names, self.tables = [], {}, {}, []
        if not on: return
        for at in PAGE + BOXES:
            t = r30.fake(rnd, r29.cstr(e, OV_BASE[7] + at))
            self.places.append((OV_BASE[7] + at, t + b'\0')); self.ov[f'{at:x}'] = t.decode('latin1')
        k = 0
        for first, count in TABLES:
            for i in range(count):
                d = first + 4 * i
                t = ''.join(rnd.choice('abcdefgh') for _ in range(rnd.randrange(2, 8)))
                self.names[str(d)] = t; self.places.append((SPARE + 16 * k, t.encode() + b'\0')); self.tables.append((d, SPARE + 16 * k)); k += 1
    def write(self, e):
        for a, t in self.places: e.uc.mem_write(a, t)
        for d, p in self.tables: e.w32(A4V + d, p)

def script(rnd, n):
    out = []
    for _ in range(rnd.randrange(3, 12)):
        r = rnd.random()
        if r < .55:
            k = rnd.choice((rnd.randrange(20), 13, 14, 19))
            out += [k, rnd.choice((13, 27, 32))]          # a stat box and the key that closes it
        elif r < .72: out.append(201 + rnd.randrange(8))
        elif r < .84:
            out.append(rnd.choice((69, 22)))
            for _ in range(rnd.randrange(0, 2)): out.append(rnd.choice((5, 209, 208)))
            out.append(rnd.choice((27, 6, 201 + rnd.randrange(max(1, n)))))
        elif r < .9: out.append(rnd.choice((73, 20)))
        elif r < .95: out.append(rnd.choice((81, 21)))
        else: out.append(rnd.choice((5, 40, 99)))
    out.append(rnd.choice((27, 23)))
    return out

def gen(rnd, n, explore=False):
    e = build(); Rc = Rec(e); out = []; failed = []; pristine = None
    e.acts = []; e.blits = []
    words = Words(e, random.Random(32))
    e.keys = Waits(e)
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        # the file's own bytes, before any made-up word stands in them
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        words.write(e)
        info = {}
        sseed = rnd.randrange(1 << 30)
        def setup(x):
            words.write(x)
            r = random.Random(sseed)
            r22.setup_for(r, 'statbox', {})(x)
            # `setup_for` points the name tables at nowhere: the made-up names again
            for d, p in words.tables: x.w32(A4V + d, p)
            count = x.r8(x.g(-0x1672))
            sb(x, 0x1f74, count)
            order = list(range(count)); r.shuffle(order)
            for i in range(8): sb(x, -0xc81 + i, order[i] if i < count else 0)
            for k in range(8):
                x.uc.mem_write(CH + 0x130 * k, f'{"abcdefgh"[k]}{k}'.encode() + b'\0')
                c = CH + 0x130 * k
                x.w8(c + 0x10, r.randrange(2)); x.w8(c + 0x11, r.randrange(3)); x.w8(c + 0x12, r.randrange(3))
                x.w32(c + 0x12c, r.choice((0, 100, 2500, 2_000_000, r.getrandbits(28))))
            mode = r.choice((1, 1, 1, 2, 0))
            sb(x, -0x104a, mode); info['mode'] = mode
            info['count'] = count
            sb(x, -0x1049, 0)
        state = random.Random(sseed ^ 1)
        e.shown.clear(); e.waits.clear(); e.marks.clear(); e.blits.clear(); e.acts.clear(); e.done.clear(); e.loads.clear()
        # the count is drawn inside the setup; the keys take the same draw
        probe = random.Random(sseed); count = probe.choice((1, 2, 3, 6, 6, 8))
        # every box is opened by some run
        keys = [len(out) % 20, 27] + script(state, count)
        info['who'] = state.randrange(count)
        if explore: keys = [0, 13, 7, 13, 13, 13, 14, 13, 19, 13, 22, 201, 27]
        e.keys[:] = keys
        box = {}
        def full(x):
            setup(x)
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, size in ((CH - A4V, 8 * 0x130), (-0x1670, 8), (0xc26, 32)) for i in range(size)}
        try:
            v = Rc.run(e.ov(7, 0xA96), (info['who'],), full,
                       ret_bits=32, max_insn=3_000_000, stops=(0xfffffe,))
        except Exception as x:
            if explore:
                from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_A0, UC_M68K_REG_A1
                sp = e.uc.reg_read(UC_M68K_REG_A7)
                print('A0', hex(e.uc.reg_read(UC_M68K_REG_A0)), 'A1', hex(e.uc.reg_read(UC_M68K_REG_A1)), [hex(e.r32(sp + 4 * i)) for i in range(16)]); raise
            failed.append(str(x)[:120]); assert len(failed) < 30 + n // 4, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box.pop('pre').items(): init.setdefault(A4V + d, x)
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        fin = {str(int(a) - A4V): x for a, x in v['fin'].items() if CH <= int(a) < CH + 8 * 0x130 or A4V - 0x1670 <= int(a) < A4V - 0x1668 or A4V + 0xc26 <= int(a) < A4V + 0xc46}
        out.append({**info, 'keys': keys, 'used': len(e.done), 'own': own, 'ri': sorted(ri), 'fin': fin, 'waits': list(e.waits)})
    print('member pages', len(out), 'no verdict', len(failed), sorted(set(failed))[:6], 'key waits', sum(len(r['waits']) for r in out))
    return {'ov': words.ov, 'names': words.names, 'ptr': {str(d): p for d, p in words.tables}, 'a4': A4V, 'runs': out}

def main():
    if os.environ.get('EXPLORE'):
        data = gen(random.Random(int(os.environ.get('SEED', '3'))), 1, True)
        for w in data['runs'][0]['waits']: print(w['mark'], w['acts'], repr(w['windows'])[:1500])
        return
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = gen(random.Random(32), n)
    text = json.dumps(data, separators=(',', ':'))
    if not sys.argv[1].endswith('.gz'): open(sys.argv[1], 'w').write(text); return
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(text.encode())

if __name__ == '__main__': main()
