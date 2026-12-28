# /// Windows of the town services (overlay 5 and OV4+0xF5B6): what stands on the screen at every wait.
"""The whole screens of rules14 run again with the window routines recorded instead of silenced: the open `R+0x188A`, the
prints `R+0x3BC`, the close `R+0x1B50` and `sprintf` (`R+0x13C10`, emulated). Every format string of the overlays and every
string a data-segment pointer table names is replaced by a made-up one with the same conversions before a run, so neither the
vectors nor the port's expected output holds a word of the program's. `rules29.py OUT.json.gz [--n N]`; `EXPLORE=service`
prints one run with the program's own formats (scratch only, never saved)."""
import gzip, json, os, random, re, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
from unicorn import UC_HOOK_CODE
import rules14 as r14
from emu import A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R
from rules2 import CH

CONV = re.compile(rb'%(\+?-?\d*)(l?)([sudxc])')

def cstr(e, a):
    out = bytearray()
    while len(out) < 4000:
        c = e.uc.mem_read(a, 1)[0]
        if not c: break
        out.append(c); a += 1
    return bytes(out)

def sprintf(e, sp):
    dest, fmt = e.r32(sp), cstr(e, e.r32(sp + 4)); p = [sp + 8]
    def one(m):
        width, long_, kind = m[1].decode(), m[2], m[3]
        # the program is compiled with 32-bit `int`: every argument of its `sprintf` is a long
        v = e.r32(p[0]); p[0] += 4
        if kind == b's': v = cstr(e, e.patched.get(v, v))
        elif kind == b'c': v = bytes([v & 255])
        elif kind == b'x': v = f'{v:x}'.encode()
        else:
            n = v - (1 << 32) if kind == b'd' and v >= 1 << 31 else v
            v = (('+' if width.startswith('+') and n >= 0 else '') + str(n)).encode()
        w = int(width.lstrip('+') or 0)
        return v.ljust(-w) if w < 0 else v.rjust(w)
    out = CONV.sub(one, fmt)
    e.uc.mem_write(dest, out + b'\0')
    return dest

def build():
    e = r14.build(); e.shown = []; e.screen = []; e.waits = []; e.fmts = []; e.patched = {}
    none = lambda e2, sp: []
    def hook(addr, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    e.hooks = hook
    return e

r14.UI = tuple(a for a in r14.UI if a not in (0x3BC, 0x188A, 0x1B50, 0x13C10, 0x5EB2, 0x13F02, 0x14DCC))

class Waits(list):
    """a queue of answers that notes what is on screen each time one is taken"""
    def __init__(self, e, what): super().__init__(); self.e, self.what = e, what
    def pop(self, i=-1):
        self.e.waits.append((self.what, [list(w) for w in self.e.shown]))
        return super().pop(i)

def record(e, own_sprintf=True):
    e.keys = Waits(e, 'key'); e.nums = Waits(e, 'num'); e.yes = Waits(e, 'yes')
    def opened(sp):
        a = [e.r16(sp + 2 * i) for i in range(8)]
        p = e.r32(sp + 16)
        e.shown.append(a + [cstr(e, e.patched.get(p, p)).decode('latin1')]); return 0
    def printed(sp):
        p = e.r32(sp); s = cstr(e, e.patched.get(p, p)).decode('latin1')
        if e.shown: e.shown[-1].append(s)
        else: e.shown.append([s])
        return 0
    def closed(sp):
        n = e.r16(sp)
        if n: del e.shown[max(0, len(e.shown) - n):]
        return 0
    def fmt(sp):
        at = e.r32(sp + 4)
        if at in e.patched: e.uc.mem_write(sp + 4, struct.pack('>I', e.patched[at])); at = e.patched[at]
        f = cstr(e, at).decode('latin1')
        where = next((f'ov{k} {at - b:x}' for k, b in OV_BASE.items() if 0 <= at - b < 0x20000), f'data {at - A4V:x}')
        vals = []; p = sp + 8
        for m in CONV.finditer(f.encode('latin1')):
            v = e.r32(p); p += 4
            vals.append(cstr(e, v)[:24].decode('latin1') if m[3] == b's' else v)
        e.fmts.append((where, f, vals))
        return sprintf(e, sp)
    e.loaded = []
    def load(sp):
        e.loaded.append(cstr(e, e.r32(sp)).decode('latin1'))
        return 0x500000 + 0x100 * len(e.loaded)
    e.hooks(R(0x5EB2), load)
    def lists():
        out = {}
        for d in (-0x3b64, 0xcbe, -0x2a56, -0x3196, -0x31e2, -0x31b2):
            o, got = d, []
            for _ in range(8):
                w = [e.r16(A4V + o + 2 * i) for i in range(4)]
                if w[0] == 0xffff:
                    ptr = (w[1] << 16) | w[2]
                    if not ptr: break
                    got.append(e.loaded[(ptr - 0x500000) // 0x100 - 1] if 0x500000 < ptr <= 0x500000 + 0x100 * len(e.loaded) else hex(ptr)); o += 6
                else: got.append(tuple(w)); o += 8
            out[hex(d)] = got
        return out
    e.lists = lists
    for a, fn in ((0x188A, opened), (0x3BC, printed), (0x1B50, closed)): e.hooks(R(a), fn)
    # without it the program's own `sprintf` runs
    if own_sprintf: e.hooks(R(0x13C10), fmt)

def explore(service, keys):
    e = build(); record(e); Rc = Rec(e)
    e.reset()
    e.keys[:] = keys; e.nums[:] = [5] * 8; e.yes[:] = [1] * 8; e.back[:] = [0] * 20
    rnd = random.Random(int(os.environ.get('SEED', '3')))
    def setup(x):
        r14.setup_for(rnd, service, {})(x)
        x.w8(A4V + 0x715e, 1 if service == 'guild' else 0); x.w16(A4V - 0x131a, 700 if service != 'tavern' else 1200)
    Rc.run(e.ov(5, r14.SERVICES[service]), (), setup, max_insn=4_000_000, stops=(0xfffffe,))
    for f in e.fmts: print('F', f[0], repr(f[1]), f[2])
    if os.environ.get('FMT'): print('loaded', e.loaded); print(e.lists()); return
    last = None
    for what, shown in e.waits:
        if shown != last: print('--', what); [print('  ', w) for w in shown]
        else: print('--', what, '(same)')
        last = shown

AT5 = (0x163d, 0x209d, 0x1d20, 0x1d46, 0x1d67, 0x16b2, 0x2f56, 0x2124, 0x1006, 0x15e3, 0x1622, 0x1646, 0xa26, 0xab9, 0x706, 0x757, 0x76b, 0x25ea, 0x2847, 0x2662, 0x266a)
TABLES = (-0x434e, -0x434a, -0x4346)          # deposit, withdraw, the tavern's page
FAKE = 0xa00000

def made_up(rnd, conv):
    """a short string of our own with the given conversions in order"""
    w = lambda: ''.join(rnd.choice('abcdefgh ') for _ in range(rnd.randrange(1, 4)))
    return ''.join(w() + c for c in conv) + w()

def patch(e, rnd):
    """replace the strings the screens are composed from; give them back as the port is to be told them"""
    ov, names = {}, {}
    base = OV_BASE[5]
    orig = {at: cstr(e, base + at) for at in AT5}
    for k, at in enumerate(AT5):
        conv = [m[0].decode() for m in CONV.finditer(orig[at])]
        text = made_up(rnd, conv)
        if at in (0x2662, 0x266a): text = rnd.choice('xyz') + conv[0]      # the program's buffers for a sum hold ten bytes
        where = FAKE + 0x100 * k
        if at == 0xab9: text = ov[0xa26]               # the same words in the program's two places
        e.uc.mem_write(where, text.encode() + b'\0')
        ov[at] = text
    # the formats are reached by address, so the reads are turned to our copies
    e.patched = {base + at: FAKE + 0x100 * k for k, at in enumerate(AT5)}
    for k, d in enumerate(TABLES):
        text = made_up(rnd, ['%8x', '%s', '%s', '%s'] if d == -0x4346 else [])
        where = FAKE + 0x8000 + 0x100 * k
        e.uc.mem_write(where, text.encode() + b'\0')
        e.w32(A4V + d, where); names[d] = text
    return ov, names

def gen(rnd, n):
    e = build(); record(e); Rc = Rec(e); out = []; failed = []; pristine = None
    e.uc.mem_map(FAKE, 0x10000)
    services = ['training', 'temple', 'smithy', 'bank', 'tavern', 'jester']
    while len(out) < n:
        service = services[len(out) % len(services)]
        e.reset(); e.uc.ctl_flush_tb(); e.shown.clear(); e.waits.clear(); e.loaded.clear(); e.fmts.clear()
        keys = r14.script(rnd, service, n)
        # a drink, then a tip: chance alone rarely puts the two in this order
        if service == 'tavern' and len(out) % 12 == 4: keys = [0, 1, 13, 3, 13, 1, 13, 3, 13] + keys[1:]
        nums = [rnd.choice((0, 1, 10, 500)) for _ in range(12)]; yes = [rnd.choice((1, 0)) for _ in range(12)]
        e.keys[:] = keys; e.nums[:] = nums; e.yes[:] = yes
        e.back[:] = [0] * 40; e.events.clear(); e.used = 0
        box = {}
        def setup(x):
            r14.setup_for(rnd, service, {})(x)
            for k in range(8): x.uc.mem_write(CH + 0x130 * k, f'{"abcdefgh"[k]}{rnd.randrange(1000)}'.encode() + b'\0')
            x.w8(A4V + 0x715e, 1 if rnd.random() < .05 else 0)
            x.w16(A4V - 0x131a, rnd.randrange(1100, 1400) if service == 'tavern' else rnd.randrange(600, 900))
            box['ov'], box['names'] = patch(x, rnd)
            # the square's strings and the two text files: offsets into made-up text
            x.w32(A4V + 0xcba, FAKE + 0x9000)
            for i in range(8):
                x.w16(A4V + 0x5b96 + 2 * i, 16 * i); x.uc.mem_write(FAKE + 0x9000 + 16 * i, f'sq{i}{rnd.randrange(99)}'.encode() + b'\0')
            # the tavern's and the jester's text file, which the program finds through a pointer and 16-bit places
            x.w32(A4V + 0x1f8c, FAKE + 0xa000)
            for i in range(200):
                x.w16(A4V + 0x1f90 + 2 * i, 8 * i); x.uc.mem_write(FAKE + 0xa000 + 8 * i, f'tv{i}'.encode() + b'\0')
            # the counts of tips given out stay inside that file, as the program's own do
            for i in range(7): x.w8(A4V - 0x3b32 + i, x.r8(A4V - 0x3b32 + i) % 20)
            for i in range(4): x.w8(A4V - 0xde + 0x340 * i + 0x310, x.r8(A4V - 0xde + 0x340 * i + 0x310) % 100)
            # what the port reads to fill the strings (the emulated `sprintf` reads past the recorder)
            spans = [(CH + 0x130 * k - A4V, 25) for k in range(8)] + [(CH + 0x130 * k + 0x23 - A4V, 1) for k in range(8)] + [(-0x1310, 16)]
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, n in spans for i in range(n)}
            box['square'] = [cstr(x, FAKE + 0x9000 + 16 * i).decode() for i in range(8)]
        try:
            v = Rc.run(e.ov(5, r14.SERVICES[service]), (), setup, max_insn=4_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(f'{service}: {str(x)[:80]}'); assert len(failed) < 30 + n // 3, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box.pop('pre').items(): init.setdefault(A4V + d, x)
        if pristine is None: pristine = bytes(e.pristine)
        # what stood where the run writes without having read: only its place matters, and it may be left over from the run
        # before, a message composed from the program's own format among it, so it is kept as 0 unless it is the file's byte
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        out.append({'service': service, 'own': own, 'ri': sorted(ri), 'keys': keys, 'used': e.used, 'nums': nums, 'yes': yes, 'waits': [[what, shown] for what, shown in e.waits], **box})
    print('windows', len(out), 'no verdict', len(failed), sorted(set(failed))[:6])
    return out

if __name__ == '__main__':
    if os.environ.get('EXPLORE'):
        explore(os.environ['EXPLORE'], [int(k) for k in os.environ.get('KEYS', '0,27,27').split(',')])
    else:
        n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
        data = json.dumps({'a4': A4V, 'runs': gen(random.Random(29), n)}, separators=(',', ':'))
        with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
