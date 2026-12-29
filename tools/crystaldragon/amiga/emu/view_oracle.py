"""Crystal Dragon view oracle: runs the game's own first-person view builder and renderer
(`Crystal_Dragon` hunk 0 +0x1DFE0) and its move routine under Unicorn, with a software blitter.

Memory is set up the way the game's loader does it (level file -> world buffer, +0x2EF0..+0x2FF8 and
+0x3D2E; graphic sets -> pointer tables 2340/3340(A5)). The decoded sets are read from
build/cache/crystaldragon/sets/<id>.bin (the TypeScript `unSA`, itself checked against the game's
`Unpack`). Nothing here is used by the remake: it is a test oracle.

Write the sets first: `npx tsx tools/crystaldragon/amiga/emu/dump_sets.ts`.
Run with tools/mm2/rules_oracle/.venv/bin/python (Unicorn).
"""
import os, struct, sys
from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UC_HOOK_MEM_WRITE, UC_HOOK_MEM_READ
from unicorn.m68k_const import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../../..'))
DATA = os.path.join(ROOT, 'data/crystaldragon/amiga/data')
SETS = os.path.join(ROOT, 'build/cache/crystaldragon/sets')
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from cdlib.sf import unsf  # noqa: E402

BASE = 0x10000
A5 = BASE + 0x229E4
VIEW_FN = BASE + 0x1DFE0
WORLD = 0x200000
SETMEM = 0x400000
SCREEN = 0x600000
ITEMS = 0x6C0000
CHIP = 0x700000
ZERO = 0x780000
STACK = 0x7F0000
HW = 0xDFF000
STOP = 0x7E0000
PLANE = 8000


def file_name(i):
    return ('1' if i >= 0x100 else '') + '%02x' % (i & 255)


def read(name):
    with open(os.path.join(DATA, name), 'rb') as f:
        return f.read()


def load_flat():
    d = read('Crystal_Dragon')
    p = 0

    def u():
        nonlocal p
        v = struct.unpack_from('>I', d, p)[0]
        p += 4
        return v
    assert u() == 0x3F3 and u() == 0
    u(); first = u(); last = u()
    sizes = [u() & 0x3FFFFFFF for _ in range(last - first + 1)]
    bases, b = [], BASE
    for s in sizes:
        bases.append(b)
        b = (b + s * 4 + 7) & ~7
    img = bytearray(b - BASE)
    h, relocs = -1, []
    while p < len(d):
        t = u() & 0x3FFFFFFF
        if t in (0x3E9, 0x3EA):
            h += 1
            n = u()
            img[bases[h] - BASE:bases[h] - BASE + n * 4] = d[p:p + n * 4]
            p += n * 4
        elif t == 0x3EB:
            h += 1
            u()
        elif t == 0x3EC:
            while True:
                c = u()
                if not c:
                    break
                th = u()
                for _ in range(c):
                    relocs.append((h, u(), th))
        elif t != 0x3F2:
            break
    for h_, o, th in relocs:
        a = bases[h_] - BASE + o
        v = struct.unpack_from('>I', img, a)[0]
        struct.pack_into('>I', img, a, (v + bases[th]) & 0xFFFFFFFF)
    return img, bases


# world-buffer offsets of the pointers the loader builds (+0x2EF0..+0x2FF8)
def world_pointers():
    w = {2244: 0xA00, 2240: 0x4000, 2448: 0x8000}
    off = 0x8000
    for var, step in [(2452, 0x800), (2460, 0x800), (2464, 0x200), (2456, 0x200), (2468, 0x400), (2472, 0x100),
                      (2292, 0x20), (2296, 0x190), (2300, 0x30), (2304, 0xC0), (2308, 0x80), (2312, 0x1F0),
                      (2316, 0x174), (2320, 0xC0), (2324, 0x80), (2328, 0x7E0), (2332, 0x3F4), (2336, 0x32),
                      (1768, 0x114)]:
        off += step
        w[var] = off
    return w


class Game:
    def __init__(self):
        img, self.bases = load_flat()
        self.img = bytes(img)
        mu = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        mu.ctl_set_cpu_model(UC_CPU_M68K_M68000)
        self.mu = mu
        mu.mem_map(0, 0x800000)
        mu.mem_map(HW & ~0xFFF, 0x1000)
        mu.mem_write(BASE, self.img)
        self.custom = {}
        self.blits = 0
        h1 = self.bases[1]
        mu.hook_add(UC_HOOK_CODE, self._copy, begin=h1, end=BASE + len(self.img) - 1)
        mu.hook_add(UC_HOOK_MEM_WRITE, self._hw_write, begin=HW, end=HW + 0x1FF)
        mu.ctl_flush_tb()
        ptr = world_pointers()
        assert ptr[1768] == 0x8000 + 0x313E - 0x360
        self.ptr = ptr
        self.sets = {}
        self.names = self._names()
        self.loaded_level = None

    def _names(self):
        out, p = {}, BASE + 0x25176
        blob = self.img[0x25176:0x25176 + 0x800]
        q = 0
        for i in range(0x1C, 0x88, 2):
            e = blob.index(b'\0', q)
            out[blob[q:e].decode('latin1').lower()] = i
            q = e + 1
        return out

    def _copy(self, mu, addr, size, _):
        # hunk 1 holds the unrolled longword copy loop the game builds at run time
        d0 = mu.reg_read(UC_M68K_REG_D0) & 0xFFFF
        d2 = mu.reg_read(UC_M68K_REG_D2) & 0x3F
        n = d0 * 64 + d2 + 1
        a4 = mu.reg_read(UC_M68K_REG_A4)
        a3 = mu.reg_read(UC_M68K_REG_A3)
        mu.mem_write(a3, bytes(mu.mem_read(a4, n * 4)))
        mu.reg_write(UC_M68K_REG_A4, a4 + n * 4)
        mu.reg_write(UC_M68K_REG_A3, a3 + n * 4)
        mu.reg_write(UC_M68K_REG_D0, (mu.reg_read(UC_M68K_REG_D0) & 0xFFFF0000) | 0xFFFF)
        sp = mu.reg_read(UC_M68K_REG_A7)
        ret = struct.unpack('>I', mu.mem_read(sp, 4))[0]
        mu.reg_write(UC_M68K_REG_A7, sp + 4)
        mu.reg_write(UC_M68K_REG_PC, ret)

    # ---- blitter -----------------------------------------------------------
    def _hw_write(self, mu, access, addr, size, value, _):
        off = addr - HW
        if size == 4:
            words = [(off, (value >> 16) & 0xFFFF), (off + 2, value & 0xFFFF)]
        else:
            words = [(off, value & 0xFFFF)]
        for o, v in words:
            self.custom[o] = v
            if o == 0x58:
                self._blit(v)

    def _blit(self, bltsize):
        c = self.custom
        g = lambda o: c.get(o, 0)
        h = (bltsize >> 6) or 1024
        w = (bltsize & 63) or 64
        con0, con1 = g(0x40), g(0x42)
        assert not con1 & 1, 'line mode not modelled'
        desc = bool(con1 & 2)
        assert not con1 & 0x1C, 'fill mode not modelled'
        ash, bsh = con0 >> 12, con1 >> 12
        use = [bool(con0 & (0x800 >> i)) for i in range(4)]  # A B C D
        ptr = {}
        for i, (hi, mod) in enumerate([(0x50, 0x64), (0x4C, 0x62), (0x48, 0x60), (0x54, 0x66)]):
            p = ((g(hi) << 16) | g(hi + 2)) & 0xFFFFFE
            m = g(mod)
            if m & 0x8000:
                m -= 0x10000
            ptr[i] = [p, m & ~1]
        afwm, alwm = g(0x44), g(0x46)
        lf = con0 & 0xFF
        step = -2 if desc else 2
        mu = self.mu
        hold = [g(0x74), g(0x72), g(0x70)]
        prev_a = prev_b = 0
        for _y in range(h):
            for x in range(w):
                vals = []
                for i in range(3):
                    if use[i]:
                        vals.append(struct.unpack('>H', mu.mem_read(ptr[i][0], 2))[0])
                        ptr[i][0] += step
                    else:
                        vals.append(hold[i])
                a, b, cc = vals
                if x == 0:
                    a &= afwm
                if x == w - 1:
                    a &= alwm
                if desc:
                    sa = (((a << 16) | prev_a) >> (16 - ash)) & 0xFFFF
                    sb = (((b << 16) | prev_b) >> (16 - bsh)) & 0xFFFF
                else:
                    sa = (((prev_a << 16) | a) >> ash) & 0xFFFF
                    sb = (((prev_b << 16) | b) >> bsh) & 0xFFFF
                prev_a, prev_b = a, b
                d = 0
                for bit in range(8):
                    if lf >> bit & 1:
                        d |= (sa if bit & 4 else sa ^ 0xFFFF) & (sb if bit & 2 else sb ^ 0xFFFF) & (cc if bit & 1 else cc ^ 0xFFFF)
                if use[3]:
                    mu.mem_write(ptr[3][0], struct.pack('>H', d))
                    ptr[3][0] += step
            for i in range(4):
                if use[i]:
                    ptr[i][0] += -ptr[i][1] if desc else ptr[i][1]
        for i, hi in enumerate([0x50, 0x4C, 0x48, 0x54]):
            c[hi] = (ptr[i][0] >> 16) & 0xFFFF
            c[hi + 2] = ptr[i][0] & 0xFFFF
        self.blits += 1

    # ---- loading -----------------------------------------------------------
    def w16(self, a, v):
        self.mu.mem_write(a, struct.pack('>H', v & 0xFFFF))

    def w32(self, a, v):
        self.mu.mem_write(a, struct.pack('>I', v & 0xFFFFFFFF))

    def r16(self, a):
        return struct.unpack('>H', self.mu.mem_read(a, 2))[0]

    def var(self, off, v, size=2):
        (self.w16 if size == 2 else self.w32)(A5 + off, v)

    def rvar(self, off):
        return self.r16(A5 + off)

    def new_game(self):
        """c4 (the new game state): `DUNG`, long, level, area, x, y, 32 KB object data."""
        d = unsf(read('c4'))[0]
        assert d[:4] == b'DUNG'
        level, area, x, y = struct.unpack_from('>4H', d, 8)
        return dict(level=level, area=area, x=x, y=y, objects=d[16:16 + 0x8000])

    def load_level(self, level, lv=None, objects=None):
        """lv: decoded level (or a synthetic one); objects: the 32 KB block loaded to 2248(A5)."""
        mu = self.mu
        mu.mem_write(A5 - 0x8000, self.img[0x229E4 - 0x8000:0x229E4 + 0x8000])
        lv = lv if lv is not None else unsf(read(file_name(level * 9 + 0xCC)))[0]
        if objects is None:
            objects = self.new_game()['objects']
        mu.mem_write(WORLD, objects)
        for var, off in self.ptr.items():
            self.var(var, WORLD + off, 4)
        self.var(2248, WORLD, 4)
        mu.mem_write(A5 + 2476, bytes(lv[:0x360]))
        mu.mem_write(WORLD + 0x8000, bytes(lv[0x360:0xB140]))
        t = lv[0xB140:]
        mu.mem_write(A5 + 3880, bytes(t[:24]))
        p = 24
        mu.mem_write(A5 + 3944, bytes(t[p:p + 226])); p += 226
        mu.mem_write(A5 + 502, bytes(t[p:p + 14])); p += 14
        mu.mem_write(A5 + 756, bytes(t[p:p + 2])); p += 2
        mu.mem_write(A5 - 868, bytes(t[p:p + 100])); p += 100
        mu.mem_write(A5 - 768, bytes(t[p:p + 512]))
        self.var(4308, level)
        self.load_sets(lv)
        self.load_items()
        self.loaded_level = level

    def load_items(self):
        """File 14 (item graphics, `SA`) at 1812(A5), file 15 (y table) at L1700, as +0x1182A does
        (file 13, loaded first, only leaves its frame count at 1864(A5))."""
        with open(os.path.join(SETS, '14.bin'), 'rb') as f:
            s = f.read()
        with open(os.path.join(SETS, '13.bin'), 'rb') as f:
            icons = f.read()
        self.mu.mem_write(ITEMS, s)
        self.var(1812, ITEMS, 4)
        # 1864(A5) = frame count, 4448.. the held item: none
        self.var(1864, (struct.unpack_from('>I', icons, 2)[0] >> 2) - 2)
        self.mu.mem_write(BASE + 0x22280, read('15'))

    def load_sets(self, lv):
        addr = SETMEM
        seen = {}
        for k in range(27):
            name = bytes(lv[32 * k:32 * k + 32]).split(b'\0')[0].decode('latin1').lower()
            sp = tp = 0
            if name:
                sid = self.names[name]
                if sid not in seen:
                    with open(os.path.join(SETS, file_name(sid) + '.bin'), 'rb') as f:
                        s = f.read()
                    table = read(file_name(sid + 1))
                    a = addr
                    self.mu.mem_write(a, s)
                    addr += (len(s) + 15) & ~15
                    b = addr
                    self.mu.mem_write(b, table)
                    addr += (len(table) + 15) & ~15
                    seen[sid] = (a, b)
                sp, tp = seen[sid]
            self.var(2340 + 4 * k, sp, 4)
            if k < 23:
                self.var(3340 + 4 * k, tp, 4)
            else:  # decorations and locks: pointer + entry count, 6 bytes each (+0x4346..)
                self.var(3432 + 6 * (k - 23), tp, 4)
        assert addr < SCREEN

    # ---- running -----------------------------------------------------------
    def call(self, addr, count=4_000_000, **regs):
        mu = self.mu
        sp = STACK - 4
        self.w32(sp, STOP)
        mu.reg_write(UC_M68K_REG_A7, sp)
        mu.reg_write(UC_M68K_REG_A5, A5)
        mu.reg_write(UC_M68K_REG_A6, HW)
        for k, v in regs.items():
            mu.reg_write(globals()['UC_M68K_REG_' + k.upper()], v)
        mu.emu_start(addr, STOP, count=count)
        pc = mu.reg_read(UC_M68K_REG_PC)
        if pc != STOP:
            raise RuntimeError('did not return, pc=%x (+%x)' % (pc, pc - BASE))

    def render(self, area, x, y, facing, frame=0, patches=(), light=100):
        """The dungeon view; returns the five 8000-byte screen planes."""
        mu = self.mu
        self.custom = {}
        mu.mem_write(SCREEN, b'\0' * (PLANE * 5))
        mu.mem_write(ZERO, b'\0' * 0x4000)
        self.var(1150, SCREEN, 4)
        self.var(1784, CHIP, 4)
        self.var(5388, ZERO, 4)
        self.var(4310, area)
        self.var(4312, x)
        self.var(4314, y)
        self.var(2176, facing)
        self.var(42, frame)
        self.var(2194, light & 0xFFFF)  # light level; negative = darkness (view cleared)
        for a, b in patches:
            mu.mem_write(BASE + a, b)
        mu.ctl_flush_tb()
        self.call(VIEW_FN)
        return bytes(mu.mem_read(SCREEN, PLANE * 5))


def chunky(planes, x0=89, y0=1, w=146, h=116):
    out = bytearray(w * h)
    for y in range(h):
        row = (y + y0) * 40
        for x in range(w):
            sx = x + x0
            byte, bit = row + (sx >> 3), 7 - (sx & 7)
            c = 0
            for p in range(5):
                c |= ((planes[p * PLANE + byte] >> bit) & 1) << p
            out[y * w + x] = c
    return bytes(out)
