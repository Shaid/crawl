"""Pass 37: the arena `OV5+0x2858` as its windows: the door (`+0x206`, kind 7), the answer after it, and the two speaker
windows (`+0x23B2`) after a fight. The routine, the door and the speaker run whole on the made-up state of rules22's arena;
drawing, files and the map change are stubbed. At every key wait the windows, the draw list of the picture and the click
tables in force are recorded. Every format string, name, square text and the list's places are made up first.
Also `packs`: the two routines a square's script changes a pack with, on made-up records.
Usage: rules43.py OUT.json[.gz] [--n N]"""
import gzip, hashlib, json, random, struct, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_PC
from emu import Emu, A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import quiet, R
from rules29 import CONV, cstr, made_up, FAKE
import rules22 as r22

AT5 = (0x4b4, 0x4bb, 0x4d5, 0x4de, 0x4eb, 0x25c2, 0x25cd, 0x25db, 0x25e5, 0x25ea, 0x2604, 0x2611, 0x2ecc, 0x2ed6, 0x2ee0, 0x2eeb, 0x2ef2, 0x2ef9, 0x2f00, 0x4d0)
PICTURE, NAMES, SQUARE = -0x3b64, -0x436e, 0x5b96
CLICKS = (-0x1056, -0x1048, -0x1be, -0x1c2)

def build():
    e = Emu(); e.shown = []; e.waits = []; e.loaded = []; e.patched = {}; e.keys = []; e.seen = []
    for a in (0x81A8, 0xBF7E, 0xC11E, 0x6346, 0x9CCE, 0xE2, 0x86A8, 0x971C, 0xC166, 0x7940, 0x794C, 0xBFAE, 0xC934): quiet(e, R(a), f'ui{a:x}')
    for d in ((4, 0xB8A2), (4, 0xB8C8), (4, 0xC040), (4, 0)): quiet(e, e.ov(*d), 'ov')
    def hook(addr, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            uc.reg_write(UC_M68K_REG_D0, (r or 0) & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    text = lambda p: cstr(e, e.patched.get(p, p)).decode('latin1')
    def opened(sp): e.shown.append([[e.r16(sp + 2 * i) for i in range(8)], text(e.r32(sp + 16))])
    def printed(sp):
        if e.shown: e.shown[-1].append(text(e.r32(sp)))
        else: e.seen.append('print')            # the view's return in five steps, into no window
    def closed(sp):
        n = e.r16(sp)
        if n: del e.shown[max(0, len(e.shown) - n):]
    def fmt(uc, a, size, ud):
        # the program's own `sprintf` runs; only the overlay's strings are turned to our copies
        sp = uc.reg_read(UC_M68K_REG_A7) + 4
        n = len(CONV.findall(cstr(e, e.patched.get(e.r32(sp + 4), e.r32(sp + 4)))))
        for p in range(sp + 4, sp + 8 + 4 * n, 4):
            if e.r32(p) in e.patched: uc.mem_write(p, struct.pack('>I', e.patched[e.r32(p)]))
    e.uc.hook_add(UC_HOOK_CODE, fmt, begin=R(0x13C10), end=R(0x13C10))
    def load(sp):
        e.loaded.append(text(e.r32(sp))); return 0x500000 + 0x100 * len(e.loaded)
    def key(sp):
        lst = []
        at = lambda o: e.r16(A4V + PICTURE + o)
        for item in (0, 14):
            ptr = e.r32(A4V + PICTURE + item + 2)
            lst.append([e.loaded[(ptr - 0x500000) // 0x100 - 1], *[at(item + 6 + 2 * i) for i in range(4)]])
        e.waits.append({'windows': [list(w) for w in e.shown], 'list': lst, 'clicks': [((e.r32(A4V + d) - A4V) & 0xffffffff) - (1 << 32) if e.r32(A4V + d) < A4V else e.r32(A4V + d) - A4V for d in CLICKS]})
        return e.keys.pop(0) if e.keys else 0
    for a, fn in ((0x188A, opened), (0x3BC, printed), (0x1B50, closed), (0x5EB2, load)): hook(R(a), fn)
    hook(e.ov(5, 0xAC), key)
    hook(e.ov(4, 0x97E6), lambda sp: e.seen.append('loadMap'))
    hook(e.ov(4, 0x60), lambda sp: e.seen.append('entrance'))
    return e

def patch(e, rnd):
    ov, base = {}, OV_BASE[5]
    for k, at in enumerate(AT5):
        conv = [m[0].decode() for m in CONV.finditer(cstr(e, base + at))]
        ov[at] = made_up(rnd, conv)
        e.uc.mem_write(FAKE + 0x100 * k, ov[at].encode() + b'\0')
    e.patched = {base + at: FAKE + 0x100 * k for k, at in enumerate(AT5)}
    name = made_up(rnd, [])
    e.uc.mem_write(FAKE + 0x8000, name.encode() + b'\0'); e.w32(A4V + NAMES + 28, FAKE + 0x8000)
    for i in range(90): e.w32(A4V - 0x4d2e + 4 * i, FAKE + 0x8000)      # the monsters' names
    square = [made_up(rnd, ['%u', '%u'] if i == 3 else []) + str(i) for i in range(5)]
    e.w32(A4V + 0xcba, FAKE + 0x9000)
    for i, s in enumerate(square):
        e.w16(A4V + SQUARE + 2 * i, 0x100 * i); e.uc.mem_write(FAKE + 0x9000 + 0x100 * i, s.encode() + b'\0')
    place = [rnd.randrange(200) for _ in range(8)]
    for i, d in enumerate((6, 8, 10, 12, 20, 22, 24, 26)): e.w16(A4V + PICTURE + d, place[i])
    return ov, name, square, place

def gen(rnd, n):
    e = build(); Rc = Rec(e); out = []; failed = []; pristine = bytes(e.pristine)
    e.uc.mem_map(FAKE, 0x10000)
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        for q in (e.shown, e.waits, e.loaded, e.seen): q.clear()
        # keys that mean nothing at the door come before the one that does; the last one answers what follows
        keys = [rnd.choice((2, 13, 65, 99)) for _ in range(rnd.choice((0, 0, 1, 3)))] + [rnd.choice((0, 0x59, 0, 1, 27, 0x4e)), 13]
        e.keys[:] = keys
        box = {}
        def setup(x):
            r22.setup_for(rnd, 'arena', {'door': 0})(x)
            box['ov'], box['name'], box['square'], box['place'] = patch(x, rnd)
        try: v = Rc.run(e.ov(5, 0x2858), (), setup, max_insn=4_000_000)
        except Exception as x:
            failed.append(str(x)[:80]); assert len(failed) < 20, failed[:4]; continue
        own, ri = {}, []
        for a, x in ((int(a), x) for a, x in v['init'].items()):
            if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        # what the rules write without reading, by place only (the text buffers are the windows' business)
        wr = sorted(d for d in (int(a) - A4V for a in v['wpre']) if not (-0x1a86 <= d < -0x1a86 + 400 or -0x1280 <= d < -0x1280 + 400 or 0x31e0 <= d < 0x3260))
        out.append({'own': own, 'wr': wr, 'ri': sorted(ri), 'keys': keys, 'waits': json.loads(json.dumps(e.waits)), 'seen': list(e.seen),
                    'ov': {str(k): s for k, s in box['ov'].items()}, 'name': box['name'], 'square': box['square'], 'place': box['place']})
    kinds = {}
    for v in out: k = tuple(len(w['windows']) for w in v['waits']); kinds[k] = kinds.get(k, 0) + 1
    print('arena windows', len(out), 'waits', sum(len(v['waits']) for v in out), 'no verdict', len(failed), failed[:3], kinds)
    return out

def packs(rnd, n):
    """`OV4+0xF08A(member, place)` and `OV4+0xEFBA(member)`, what a square's script does to a pack"""
    e = Emu(); out = []; at = A4V - 0xc78
    for k in range(n):
        e.reset(); e.uc.ctl_flush_tb()
        rec = bytes(rnd.randrange(256) if i < 0x7d or i >= 0x102 or not 0xdc <= i < 0xef else rnd.choice((0, 0, rnd.randrange(1, 256))) for i in range(0x130))
        slot = rnd.randrange(18)
        e.uc.mem_write(at, rec)
        e.call(e.ov(4, 0xF08A), ((at, 4), slot)); one = bytes(e.uc.mem_read(at, 0x130))
        e.uc.mem_write(at, rec); e.call(e.ov(4, 0xEFBA), ((at, 4),)); two = bytes(e.uc.mem_read(at, 0x130))
        out.append({'rec': rec.hex(), 'slot': slot, 'removed': hashlib.sha256(one).hexdigest()[:16], 'packed': hashlib.sha256(two).hexdigest()[:16]})
    return out

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    data = json.dumps({'a4': A4V, 'runs': gen(random.Random(43), n), 'packs': packs(random.Random(44), n)}, separators=(',', ':'))
    if sys.argv[1].endswith('.gz'):
        with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
    else: open(sys.argv[1], 'w').write(data)
