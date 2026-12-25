"""Vectors for `../scene.ts`: the draw and window calls of `START.EXE`'s object pass (0x60000 / 0x61E44) and compass
(0x61F7A) under Unicorn.

  synthetic  every table it reads replaced by made-up values, shapes are made-up headers -> `vectors/scene.json.gz`
  levels     the program's own level loader with picture cutting recorded instead of done, then the object pass from
             poses that face a door or a decoration; only SHA-256 of the calls goes to `vectors/scene-levels.json`

`python3 scene.py` (needs unicorn and data/eotb2/dosvga)."""
import gzip, hashlib, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)                                 # our level.py before the first game's
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import exe
import level as L

STACK, SENT, SHAPE_SEG, CUT_SEG, UNIT = 0x9800, (0x9f00, 0xfff0), 0x9000, 0x9c00, 0x6000
DRAW = {(0x18d7, 0x6ad): 'draw', (0x18d7, 0x6ee): 'mirror', (0x18d7, 0x72f): 'draw-remap', (0x18d7, 0x770): 'mirror-remap',
        (0x2da3, 0x4a): 'compass'}

class Pass:
    """runs one routine of the object-pass unit on `uc`, recording its draw and window calls"""
    def __init__(self, uc, ds):
        self.uc, self.ds, self.calls, self.on, self.shrunk = uc, ds, [], False, {}
        uc.hook_add(UC_HOOK_CODE, self._code, begin=UNIT * 16, end=UNIT * 16 + 0x2200)

    def _code(self, uc, addr, size, ud):
        if not self.on:
            return
        b = bytes(uc.mem_read(addr, 5))
        if b[0] == 0x9a:
            ofs, seg = struct.unpack_from('<HH', b, 1)
            length = 5
        elif b[0] == 0xff and (b[1] >> 3 & 7) == 3:
            ofs, seg, length = 0, 0, 4 if b[1] >> 6 == 2 or (b[1] & 0xc7) == 6 else 3 if b[1] >> 6 == 1 else 2
        else:
            return
        if seg == 0x1000:
            return
        if b[:4] == b'\xff\x9f\x9e\x04':                        # lcall [bx + 0x49e]: a monster's picture, by kind
            ofs, seg = struct.unpack('<HH', uc.mem_read(self.ds * 16 + 0x49e + uc.reg_read(UC_X86_REG_BX), 4))
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = struct.unpack('<6h', uc.mem_read(sp, 12))
        if (seg, ofs) in DRAW:
            ptr = (a[2] & 0xffff) << 16 | a[1] & 0xffff
            src, times = self.shrunk.get(ptr, (ptr, 0))
            self.calls.append([DRAW[(seg, ofs)], src, a[3], a[4]] + ([times] if times else []))
        elif b[0] == 0xff and b[1:4] == b'\x1e\xce\x65':      # the video overlay's shrink: its header rule, no pixels
            so, ss, do, dseg = (v & 0xffff for v in a[:4])
            src, dst = ss << 16 | so, dseg << 16 | do
            h, w = uc.mem_read(ss * 16 + so + 1, 2)
            uc.mem_write(dseg * 16 + do, bytes([0, (2 * (h + 1) // 3) & 255, ((2 * w + 2) // 3) & 255]))
            base, times = self.shrunk.get(src, (src, 0))
            self.shrunk[dst] = (base, times + 1)
        elif b[0] == 0xff and b[1:4] == b'\x1e\x4e\x65':      # the colour table the next picture is drawn through
            self.calls.append(['remap', a[0] & 0xffff, a[1] & 0xffff])
        elif (seg, ofs) == (0x310c, 9):
            self.calls.append(['clip'] + list(a[1:5]))
            uc.mem_write(self.ds * 16 + 0x1cfc + 16 * a[0], struct.pack('<4h', *a[1:5]))
        uc.reg_write(UC_X86_REG_AX, 0)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + length)

    def run(self, linear, args):
        uc = self.uc
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, UNIT), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        self.on = True
        uc.emu_start(linear, SENT[0] * 16 + SENT[1], count=400_000)
        self.on = False
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != SENT[0] * 16 + SENT[1]:
            raise RuntimeError('did not return')

    def view(self, block, d):
        """the calls of one view: blocks set up, side and parity as 0x604BA sets them, then the main loop"""
        mem = lambda o, n: bytes(self.uc.mem_read(self.ds * 16 + o, n))
        self.uc.mem_write(self.ds * 16 + 0x9444, mem(0x22b8 + d, 1))
        self.uc.mem_write(self.ds * 16 + 0xe54c, struct.pack('<H', ((block >> 5) + (block & 31) + d) & 1))
        self.run(0x60000, [block, d])
        self.calls, self.shrunk = [], {}
        self.run(0x61e44, [0])
        return narrowed(self.calls)

def narrowed(calls):
    """without the window calls that set the window already in force. The item routine makes some: it re-applies the
    clip when a byte of its stack frame that it has not set yet (left from an earlier call) says so, which happens for
    an item behind the block's middle that comes first in the list"""
    out, last = [], None
    for c in calls:
        if c[0] == 'clip':
            if c == last:
                continue
            last = c
        out.append(c)
    return out

# ---- made-up views ----
def case(r, items=False, monsters=False, flying=False):
    mem = {}
    def put(o, *b):
        for i, v in enumerate(b):
            mem[o + i] = v & 255
    words = lambda o, vals: put(o, *[b for v in vals for b in (v & 255, v >> 8 & 255)])
    far = lambda o, ofs, seg: words(o, [ofs, seg])
    shape = lambda: (8 * r.randrange(64), SHAPE_SEG)
    script = bytearray(0x400)
    for i in range(64):
        script[8 * i:8 * i + 3] = bytes([0, r.randrange(1, 100), r.randrange(1, 12)])
    block, d, ds = r.randrange(1024), r.randrange(4), None
    offs = [r.randint(-100, 100) for _ in range(72)]
    put(0x22c4, *offs)
    put(0x22b8, *[r.randrange(4) for _ in range(4)])
    cells = [(block + o) & 0x3ff for o in offs[d * 18:d * 18 + 18]]
    order = list(range(18))
    r.shuffle(order)
    put(0x711, *order)
    walls = list(range(1, 30)) + [74]
    for w in [0] + walls:
        put(0x2178 + w, r.choice([0, 1, 2]) if w else 0)
        put(0x21c8 + w, r.choice([0, 0, 1, 2, 3, 4, 5, 255]) if w else 0)
        put(0x2218 + w, r.choice([0, 0, 5]))
        put(0x2268 + w, r.choice([0, 0, 0, 1, 8, 8, 0x18]) if 0 < w < 30 else 0)
    for w in range(30):
        put(0x620 + w, r.randrange(3))
        put(0x5eb + w, r.randrange(30))
    for b in set(cells):
        put(0xa360 + 10 * b, *[r.choice(walls + [0, 0]) for _ in range(4)], 0, 0, 0, 0, 0, 0)
    for t in range(36):
        if r.random() < 0.7:
            far(0x50b + 4 * t, 0x9446 - 0x40 + (t & 3), r.choice([0x3b16]))
            put(0x9446 - 0x40 + (t & 3), r.randrange(4))
        else:
            far(0x50b + 4 * t, 0, 0)
    put(0x59b, *[r.choice([1, -1]) * r.randrange(1, 11) for _ in range(36)])
    words(0x5bf, [r.randint(-160, 160) for _ in range(18)])
    words(0x23ec, [r.randint(-150, 150) for _ in range(180)])
    put(0x92, *[r.choice([0, 3, 8, 15, 22, -5, -12, -40, -41 if r.random() < 0.03 else 5]) for _ in range(324)])
    put(0x1d6, *[v for _ in range(324) for v in (r.randrange(0, 8), r.randrange(10, 23))])
    put(0x45e, *[r.randrange(0, 60) for _ in range(4)], *[r.randrange(60, 120) for _ in range(4)])
    put(0x2330, *[r.randrange(3) for _ in range(18)])
    words(0x9366, [r.randrange(3) for _ in range(4)])
    words(0xee34, [r.choice([0, 0, 1]) for _ in range(4)])
    for i in range(-3, 20):
        far(0xef06 + 4 * i, *shape())
    for i in range(-1, 12):
        far(0x931e + 6 * i, *shape())
        put(0x931e + 6 * i + 4, r.randrange(256), r.randrange(256))
    put(0x5e3, *[r.randint(-20, 100) for _ in range(8)])
    put(0x655, *[r.randint(-6, 6) for _ in range(4)])
    put(0x65d, *[r.randint(-6, 6) for _ in range(4)])
    put(0x661, *[r.randint(-20, 20) for _ in range(12)])
    for i in range(24):
        far(0xdf50 + 4 * i, *shape())
    for i in range(8):
        rec = [r.choice([255, r.randrange(24)]) for _ in range(10)] + [r.choice([0, 0, i + 2 if i < 6 else 0]), r.choice([0, 1, 2, 4, 5])]
        put(0xd1cc + 52 * i, *rec)
        words(0xd1cc + 52 * i + 12, [r.randint(-60, 200) for _ in range(20)])
    for a in range(3):
        put(0x6fd + a, r.randrange(1, 4))
        put(0x700 + a, r.randrange(1, 4))
        put(0x703 + a, r.randrange(0, 60))
        put(0x706 + a, r.choice([0, 2, 4]))
    words(0x6d9, [r.randint(-60, 200) for _ in range(18)])
    words(0x6d7e, [r.randrange(2)])
    for i in range(6):
        far(0xcc40 + 4 * i, *shape())
    words(0x1cfc + 80, [r.randrange(20), r.randrange(60), r.randrange(1, 22), r.randrange(1, 120)])
    if items:
        put(0x2352, *[r.randrange(4) for _ in range(16)])
        words(0x6dd4, [d])
        words(0x230c, [r.randint(-60, 200) for _ in range(18)])
        words(0x488, [r.randrange(120) for _ in range(3)])
        put(0x478, *[r.choice([-1, 0, 0, 1, 2]) for _ in range(12)])
        put(0x466, *[r.choice([255, r.randrange(18)]) for _ in range(18)])
        words(0x48e, [r.randint(-6, 6) for _ in range(8)])
        for i in range(12):
            put(0x2590 + i, r.randrange(24))
        for i in range(24):
            far(0xde20 + 4 * i, *shape())
        ids = list(range(1, 60))
        r.shuffle(ids)
        for b in sorted(set(cells)):
            if r.random() < 0.6:
                chain = [ids.pop() for _ in range(min(len(ids), r.choice([1, 1, 2, 3])))]
                if not chain:
                    continue
                words(0xa360 + 10 * b + 6, [chain[0]])
                for k, i in enumerate(chain):
                    put(0x71ca + 14 * i + 3, r.randrange(12))
                    put(0x71ca + 14 * i + 5, r.choice([0, 1, 2, 3, 3, 8, 5]))
                    words(0x71ca + 14 * i + 8, [chain[(k + 1) % len(chain)]])
    if monsters:
        put(0x4ae, *[r.choice([0, 0, 1, 2]) for _ in range(3)])
        for base in (0x4b1, 0x4d1):
            put(base, *[r.choice([1, -1]) * r.randrange(1, 5) for _ in range(32)])
        put(0x4f1, *[v for _ in range(4) for v in r.sample(range(5), 5)])
        put(0x505, *[r.randint(-10, 20) for _ in range(6)])
        words(0x6dd4, [d])
        words(0x6ddc, [r.choice([0, 0, 0x20, 0x200])])
        far(0x9318, 0x100, SHAPE_SEG)
        for i, ofs in enumerate((0x6ad, 0x6ee, 0x72f, 0x770)):     # the program's four drawing routines (code addresses)
            far(0x49e + 4 * i, ofs, 0x18d7)
        for i in range(36):
            far(0xa2d0 + 4 * i, *shape())
        for i in range(36 + 18):
            if r.random() < 0.8:
                far(0x936c + 6 * i, *shape())
            else:
                far(0x936c + 6 * i, 0, 0)
            put(0x936c + 6 * i + 4, r.randint(-40, 40), r.randint(-40, 40))
        for t in range(4):
            put(0xcd1a + 46 * t, *[0] * 46)
            words(0xcd1a + 46 * t + 0x12, [r.choice([0, 0, 2, 0x100, 0x102])])
            put(0xcd1a + 46 * t + 0x1e, r.choice([0, 0, 1, 2]))
            put(0xcd1a + 46 * t + 0x2b, *[r.choice([0, 0, 1, 2]) for _ in range(3)])
        for i in range(30):
            put(0x6e2a + 30 * i, *[0] * 30)
        spots = sorted(set(cells))
        for i in range(r.randrange(1, 12)):
            b, at = r.choice(spots), 0x6e2a + 30 * i
            put(at, r.randrange(4))
            words(at + 2, [b])
            put(at + 4, r.randrange(5), r.randrange(4), r.randrange(2), r.choice([0, 0, 1]))
            put(at + 0xa, r.choice([0, 0, 0xfe, 0xff]))
            put(at + 0x16, r.choice([0, 0, 0, 2, 0x20, 4]), r.choice([0, 0, r.randrange(256)]))
            put(at + 0x1a, r.choice([0, 1, 2]))
            put(0xa360 + 10 * b + 4, r.randrange(1, 5))
    if flying:                                                     # things in the air, over the cells of the view
        words(0x6dd4, [d])
        for w in [0] + walls:                                      # mostly open: a wall hides what flies over its square
            put(0x2178 + w, r.choice([0, 0, 0, 0, 1]))
        put(0x6af, *[v for _ in range(4) for v in r.sample(range(5), 5)])
        put(0x667, *[r.choice([-1, 0, 0, 1, 2]) for _ in range(72)])
        put(0x2352, *[r.randrange(4) for _ in range(16)])
        words(0x23ec, [r.randint(-150, 150) for _ in range(180)])
        put(0x2590, *[r.randrange(24) for _ in range(12)])
        put(0x2601, *[r.choice([-1, 1, 3, 5]) for _ in range(24)])
        put(0x6c3, *[r.randrange(2) for _ in range(20)])
        for i in range(12):
            far(0xe404 + 4 * i, *shape())
        for i in range(24):
            far(0xde20 + 4 * i, *shape())
        spots = sorted(set(cells))
        for i in range(10):
            o, item = 0xcc5c + 18 * i, 60 + i
            put(o, *[0] * 18)
            if r.random() < 0.8:
                put(o, r.choice([1, 1, 1, 2]))
                words(o + 4, [r.choice(spots)])
                put(o + 6, r.randrange(4), r.randrange(4))
                words(o + 8, [item])
                put(o + 0xa, r.randrange(12))
                put(o + 0xc, r.choice([0, 0, 0x40]))
                put(0x71ca + 14 * item + 3, r.randrange(12))
    return mem, bytes(script), block, d

def runs(mem):
    out = []
    for o in sorted(mem):
        if out and out[-1][0] + len(out[-1][1]) == o:
            out[-1][1].append(mem[o])
        else:
            out.append([o, [mem[o]]])
    return [[o, bytes(b).hex()] for o, b in out]

def machine(x):
    ds = struct.unpack_from('<H', x.image, 1)[0]
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    for base, b in x.blocks():
        uc.mem_write(base, b)
    return Pass(uc, ds)

def synthetic(x, count):
    m = machine(x)
    ds = m.ds
    r = random.Random('eotb2 scene')
    out = []
    for n in range(count):
        mem, script, block, d = case(r, items=n % 2 == 1, monsters=n % 3 != 0, flying=n % 4 == 2)
        assert ds == 0x3b16
        pokes = runs(mem)
        m.uc.mem_write(ds * 16, bytes(0x10000))
        m.uc.mem_write(SHAPE_SEG * 16, script)
        for o, h in pokes:
            m.uc.mem_write(ds * 16 + o, bytes.fromhex(h))
        calls = m.view(block, d)
        # the compass: its own made-up tables
        comp = [[0x92a8, b''.join(struct.pack('<HH', 8 * r.randrange(64), SHAPE_SEG) for _ in range(12)).hex()],
                [0x723, struct.pack('<6h', *[r.randrange(0, 300) for _ in range(6)]).hex()], [0x6dd4, struct.pack('<H', d).hex()]]
        for o, h in comp:
            m.uc.mem_write(ds * 16 + o, bytes.fromhex(h))
        m.calls = []
        m.run(0x61f7a, [1])
        out.append(dict(block=block, dir=d, pokes=pokes + comp, script=script.hex(), calls=calls,
                        compass=[c for c in m.calls if c[0] == 'compass']))
    path = os.path.join(HERE, 'vectors', 'scene.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('synthetic', len(out), 'views', sum(len(v['calls']) for v in out), 'calls', os.path.getsize(path), 'bytes', flush=True)

# ---- the user's levels ----
class Cutting(L.Loader):
    """the level loader, with every cut from a picture page answered by a made-up pointer and written down"""
    def load(self, level, sub=0):
        self.cuts, self.page, self.done, self.sets = {}, '', False, []
        ds = super().load(level, sub)
        self.done = True                                       # the object pass has its own stubs
        return ds

    def monsters(self):
        """the picture sets the load asked for (through the table at DS:125A), by the program's own three routines"""
        uc, base = self.uc, self.ds * 16
        uc.mem_write(base + 0xa2d0, bytes(4 * 36))
        uc.mem_write(base + 0x936c, bytes(6 * 36 * 6))
        uc.mem_write(base + 0xcbc4, struct.pack('<HH', 0, 0x9d00))  # the buffer a `.DCR` file is read into
        self.done = False
        for kind, o, s, first, flag in self.sets:
            seg, ofs = self.cs_of((0x6a19a, 0x6a238, 0x6a2d6)[kind])
            uc.mem_write(STACK * 16 + 0xf000, struct.pack('<6H', SENT[1], SENT[0], o, s, first, flag))
            for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_CS, seg), (UC_X86_REG_DS, self.ds)):
                uc.reg_write(reg, val)
            uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=2_000_000)
            assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1]
        self.done = True

    def _code(self, uc, addr, size, ud):
        if self.done:
            return
        b = bytes(uc.mem_read(addr, 5))
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        if b[0] == 0x9a and struct.unpack_from('<HH', b, 1) == (0x9b6, 0x2dce):   # is there such a file?
            o, s = struct.unpack('<HH', uc.mem_read(sp, 4))
            name = bytes(uc.mem_read(s * 16 + o, 16)).split(b'\0')[0].decode('latin1').upper()
            uc.reg_write(UC_X86_REG_AX, int(name in self.names))
            uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)
            return
        if b[:4] == b'\xff\x9f\x5a\x12':                        # lcall [bx + 0x125a]: a monster picture set
            self.sets.append((uc.reg_read(UC_X86_REG_BX) >> 2,) + struct.unpack('<4H', uc.mem_read(sp, 8)))
        if b[0] == 0x9a and struct.unpack_from('<HH', b, 1) == (0x657, 0x18d7):
            o, s = struct.unpack('<HH', uc.mem_read(sp, 4))
            self.page = bytes(uc.mem_read(s * 16 + o, 16)).split(b'\0')[0].decode('latin1').upper().split('.')[0]
        if b[:4] == b'\xff\x1e\x8e\x65':
            n = len(self.cuts) + 1
            x, y, w, h = struct.unpack('<4H', uc.mem_read(sp, 8))
            self.cuts[CUT_SEG << 16 | 8 * n] = '%s,%d,%d,%d,%d' % (self.page, x, y, w, h)
            uc.mem_write(CUT_SEG * 16 + 8 * n, bytes([0, h & 255, w & 255]))
            uc.reg_write(UC_X86_REG_AX, 8 * n)
            uc.reg_write(UC_X86_REG_DX, CUT_SEG)
            uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 4)
            return
        super()._code(uc, addr, size, ud)

def named(calls, cuts, palettes=0):
    return [c if c[0] == 'clip' else ['remap', (c[1] - palettes) & 0xffff] if c[0] == 'remap'
            else [c[0], cuts.get(c[1], '?%x' % c[1])] + c[2:] for c in calls]

def hits(x, count):
    """the click rectangles: 0x24FC8 (a decoration chain) and 0x25568 (a door's button), as handed to the rectangle test"""
    ds = struct.unpack_from('<H', x.image, 1)[0]
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    for base, b in x.blocks():
        uc.mem_write(base, b)
    rects = []
    def code(u, addr, size, ud):
        b = bytes(u.mem_read(addr, 5))
        if b[0] != 0x9a or struct.unpack_from('<H', b, 3)[0] == 0x1000:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        if (seg, ofs) in ((0x18d7, 0xad7), (0x3269, 0x213)):
            sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
            rects.append(list(struct.unpack('<4h', u.mem_read(sp, 8))))
        u.reg_write(UC_X86_REG_AX, 0)
        u.reg_write(UC_X86_REG_DX, 0)
        u.reg_write(UC_X86_REG_IP, u.reg_read(UC_X86_REG_IP) + 5)
    uc.hook_add(UC_HOOK_CODE, code, begin=0x24ec0, end=0x27000)
    r = random.Random('eotb2 hits')
    def run(linear, args):
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, ds), (UC_X86_REG_ES, ds),
                         (UC_X86_REG_CS, 0x24ec), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        del rects[:]
        uc.emu_start(linear, SENT[0] * 16 + SENT[1], count=20_000)
        assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1]
        return [list(q) for q in rects]
    out = []
    for _ in range(count):
        mem, script, block, d = case(r)
        for w in range(30):
            mem[0x5a55 + w] = r.randrange(12)
        mem.update({0x2500: r.randrange(200), 0x2501: 0, 0xdf4c: 0x40, 0xdf4d: 0})
        wall = r.randrange(1, 30)
        # the record of the block ahead (view cell 13), which 0x604BA leaves a pointer to, and the side seen
        rec = 0xa360 + 10 * block
        mem.update({0xdf10: rec & 255, 0xdf11: rec >> 8, 0xdf12: ds & 255, 0xdf13: ds >> 8, 0x9444: d})
        for k in range(4):
            mem[rec + k] = wall
        mem[0x2268 + wall] = 0x28
        pokes = runs(mem)
        uc.mem_write(ds * 16, bytes(0x10000))
        uc.mem_write(SHAPE_SEG * 16, script)
        for o, h in pokes:
            uc.mem_write(ds * 16 + o, bytes.fromhex(h))
        first = r.randrange(1, 8)
        decor = run(0x24fc8, [first])
        button = run(0x25568, [block, d])[:1]
        out.append(dict(pokes=pokes, script=script.hex(), wall=wall, first=first, decor=decor, button=button))
    path = os.path.join(HERE, 'vectors', 'hits.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('hits', len(out), 'cases', os.path.getsize(path), 'bytes', sum(1 for v in out if v['button']), 'buttons')

def fixed(l):
    """the start-up cuts from DECORATE (0x69047): which rectangles the wall of force and the compass are"""
    ds = l.load(1)
    uc, base = l.uc, l.ds * 16
    l.cuts, l.done = {}, False
    uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HH', SENT[1], SENT[0]))
    seg, ofs = l.cs_of(0x69047)
    for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_CS, seg)):
        uc.reg_write(reg, val)
    uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=400_000)
    mem = bytes(uc.mem_read(base, 0x10000))
    named = lambda at: l.cuts.get(struct.unpack_from('<I', mem, at)[0], '?')
    out = dict(force=[named(0xcc40 + 4 * i) for i in range(6)], compass=[named(0x92a8 + 4 * i) for i in range(12)])
    # 0x68CF7: the item pictures (ITEML1, ITEMS1; DS:DE20 on)
    l.cuts = {}
    uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HH', SENT[1], SENT[0]))
    seg, ofs = l.cs_of(0x68cf7)
    for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_CS, seg)):
        uc.reg_write(reg, val)
    uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=400_000)
    mem = bytes(uc.mem_read(base, 0x10000))
    l.item_cuts = {i: l.cuts[p] for i in range(41) for p in [struct.unpack_from('<I', mem, 0xde20 + 4 * i)[0]] if p in l.cuts}
    out['items'] = [l.item_cuts.get(i, '?') for i in range(41)]
    return out

def link(l, uc, base):
    uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HH', SENT[1], SENT[0]))
    seg, ofs = l.cs_of(0x6a6c9)
    for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_CS, seg), (UC_X86_REG_DS, l.ds), (UC_X86_REG_ES, l.ds)):
        uc.reg_write(reg, val)
    uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=2_000_000)
    assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1]

def levels():
    l = Cutting()
    start = hashlib.sha256(json.dumps(fixed(l), separators=(',', ':')).encode()).hexdigest()[:16]
    out = []
    for level in range(1, 17):
        if 'LEVEL%d.INF' % level not in l.names:
            continue
        l.load(level)
        uc, base = l.uc, l.ds * 16
        l.monsters()
        for at, b in l.x.blocks():                               # the program again: the loader's scratch writes land in code
            low, high = max(0, base - at), max(0, base + 0x10000 - at)
            uc.mem_write(at, b[:low])
            if high < len(b):
                uc.mem_write(at + high, b[high:])
        # the user's items, as the program's own loader and linker leave them on this level
        items = open(os.path.join(L.DATA, 'ITEM.DAT'), 'rb').read()
        n = struct.unpack_from('<H', items)[0]
        uc.mem_write(base + 0x71ca, b''.join(b'\0' * 6 + b'\xff\xff' + b'\0' * 6 for _ in range(600)))
        uc.mem_write(base + 0x71ca, items[2:2 + 14 * n])
        for o in range(0xa360, 0xa360 + 10240, 10):
            uc.mem_write(base + o + 6, b'\0\0')
        uc.mem_write(base + 0x6dce, struct.pack('<H', level))
        link(l, uc, base)
        for i, name in l.item_cuts.items():                        # the start-up cuts, under made-up pointers
            y, p = name.split(','), CUT_SEG << 16 | 8 * (1100 + i)
            l.cuts[p] = name
            uc.mem_write(CUT_SEG * 16 + 8 * (1100 + i), bytes([0, int(y[4]), int(y[3])]))
            uc.mem_write(base + 0xde20 + 4 * i, struct.pack('<I', p))
        ds = bytes(uc.mem_read(base, 0x10000))
        step = [-32, 1, 32, -1]
        faced = lambda b, d: ds[0xa360 + 10 * b + ((d + 2) & 3)]
        heads = [b for b in range(1024) if ds[0xa366 + 10 * b] | ds[0xa367 + 10 * b]]
        lying = [((b - step[d] * k) & 1023, d) for b in heads for d in range(4) for k in (0, 1, 2)]
        random.Random(level + 100).shuffle(lying)
        poses = [(b, d) for b in range(1024) for d in range(4)
                 if any(faced((b + step[d] * k) & 1023, d) and (ds[0x21c8 + faced((b + step[d] * k) & 1023, d)] or ds[0x2268 + faced((b + step[d] * k) & 1023, d)] & 8) for k in (1, 2, 3))]
        random.Random(level).shuffle(poses)
        uc.mem_write(0x61c31, b'\xcb')                             # the teleporter's sparkle: random, not ported
        uc.mem_write(0, bytes(64))                                  # what a null shape pointer reads
        uc.mem_write(base + 0xcbc4, struct.pack('<HH', 0, 0x9d00))   # the buffer the shrunk copies are built in
        # the wall of force's six pictures are cut at start-up, not per level (checked in `fixed`)
        for i in range(6):
            x, y, w, h = ds[0xfd6 + 6 * i:0xfd6 + 6 * i + 4]
            p = CUT_SEG << 16 | 8 * (1000 + i)
            l.cuts[p] = 'DECORATE,%d,%d,%d,%d' % (x, y, w, h)
            uc.mem_write(CUT_SEG * 16 + 8 * (1000 + i), bytes([0, h, w]))
            uc.mem_write(base + 0xcc40 + 4 * i, struct.pack('<I', p))
        m = Pass(uc, l.ds)
        rows, total = [], 0
        image = bytes(uc.mem_read(base, 0x10000))
        # and poses that face a monster, one to three squares off
        stands = [struct.unpack_from('<H', ds, 0x6e2a + 30 * i + 2)[0] for i in range(30)]
        facing = [((b - step[d] * k) & 1023, d) for b in sorted(set(stands)) if b for d in range(4) for k in (1, 2, 3)]
        random.Random(level + 200).shuffle(facing)
        palettes = struct.unpack_from('<H', ds, 0x9318)[0]
        for b, d in poses[:40] + lying[:40] + facing[:40]:
            uc.mem_write(base, image)
            calls = named(m.view(b, d), l.cuts, palettes)
            total += sum(1 for c in calls if c[0] != 'clip')
            rows.append([b, d, hashlib.sha256(json.dumps(calls, separators=(',', ':')).encode()).hexdigest()[:16]])
        if os.environ.get('DUMP', '').startswith('%d:' % level):
            b, d = [int(v) for v in os.environ['DUMP'].split(':')[1:]]
            uc.mem_write(base, image)
            print('DUMP', json.dumps(named(m.view(b, d), l.cuts, palettes)))
        out.append(dict(level=level, poses=rows))
        print('level', level, len(rows), 'poses', total, 'shapes drawn', len(l.cuts), 'cuts', flush=True)
    json.dump(dict(fixed=start, levels=out), open(os.path.join(HERE, 'vectors', 'scene-levels.json'), 'w'), separators=(',', ':'))

def main():
    x = exe.Exe(os.path.join(L.HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga', 'START.EXE'))
    synthetic(x, 330)
    hits(x, 100)
    levels()

if __name__ == '__main__':
    main()
