"""Evil's Doom view oracle: runs a module's (`PRG/<tag>.dat`) own frame routine (gather +0xBFF6, draw-list
builder +0xAB72, draw-list interpreter +0xC4F6/+0xC528) under Unicorn with a software blitter, on a
memory image built like the module's: art loaded by the game's own level routine (its file loader
+0xEB7A is replaced by a copy of the unpacked file). Test oracle only.

Routine addresses and data offsets are written as BEL's. In the other four modules the same code
sits elsewhere: each routine is found by the best match of its first 24 words (unique by a wide
margin), and each A6 variable's offset is read off the module's code at the matching reference.

Needs the unpacked files in build/cache/evilsdoom/unpacked/ (emu/unpack_all.ts) and Unicorn.
"""
import os, re, struct, sys
from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.m68k_const import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../../..'))
DATA = os.path.join(ROOT, 'data/evilsdoom/amigaaga/data')
CACHE = os.path.join(ROOT, 'build/cache/evilsdoom/unpacked')
BASE, CHIP, CHIP_SIZE, STACK, STOP, HW = 0x10000, 0x100000, 0x200000, 0x80000, 0x90000, 0xDFF000
VIEW_W, VIEW_H, ROW, PLANE = 368, 274, 46, 0x313C
BEL_STATE = 0x455C
ROUTINES = {'loader': 0xEB7A, 'mirrorart': 0xD5C4, 'gather': 0xBFF6, 'build': 0xAB72, 'begin': 0xBFB8,
            'swap': 0x51AC, 'interp': 0xC528, 'irq': 0xC4F6, 'toggle': 0x9CE0, 'items': 0xBBEE, 'items2': 0xBBF4,
            'objects': 0xBC3C, 'objects2': 0xBC42, 'monsters': 0xBB50, 'monsters2': 0xBB56, 'eveitem': 0xBCC0}


def unpacked(rel):
    d, f = os.path.split(rel)
    folder = os.path.join(CACHE, d.upper())
    return open(os.path.join(folder, [x for x in os.listdir(folder) if x.upper() == f.upper()][0]), 'rb').read()


def locate(bel, d, off, words=24):
    """address in module `d` of BEL's routine at `off`"""
    want = [bel[off + 2 * i:off + 2 * i + 2] for i in range(words)]
    scored = sorted(((sum(d[p + 2 * i:p + 2 * i + 2] == want[i] for i in range(words)), p)
                     for p in range(0, len(d) - 2 * words, 2) if d[p:p + 2] == want[0] or d[p + 2:p + 4] == want[1]),
                    reverse=True)
    assert scored[0][0] >= 14 and scored[0][0] >= scored[1][0] + 9, (hex(off), scored[:2])
    return scored[0][1]


# A6 offsets (BEL's) of every variable the harness touches
VARIABLES = (2498, 2502, 2518, 2526, 2530, 2550, 2604, 5508, 5512, 6258, 18388, 18390, 18392, 18394)


def map_offset(bel, d, off, refs=8, reach=8):
    """the module's A6 offset for BEL's `off`: the word found where BEL's code holds `off`,
    by the surrounding words, voted over several references"""
    words = lambda m: [m[i:i + 2] for i in range(0, 0xF000 if len(m) > 0xF000 else len(m) & ~1, 2)]
    a, b = words(bel), words(d)
    index = {}
    for i, w in enumerate(b):
        index.setdefault(w, []).append(i)
    want = struct.pack('>H', off)
    votes, used = {}, 0
    for i in (k for k in range(reach, len(a) - reach) if a[k] == want):
        near = [k for k in range(-reach, reach + 1) if k]
        cand = set()
        for k in (-2, -1, 1, 2):
            cand.update(j - k for j in index.get(a[i + k], ()) if len(index[a[i + k]]) < 2000)
        best = max((( sum(b[j + k] == a[i + k] for k in near), j) for j in cand if reach <= j < len(b) - reach), default=(0, 0))
        if best[0] >= reach + 3:
            v = struct.unpack('>H', b[best[1]])[0]
            votes[v] = votes.get(v, 0) + 1
            used += 1
        if used >= refs:
            break
    if not votes:
        return None
    top = max(votes, key=votes.get)
    assert votes[top] * 3 >= used * 2, (off, votes)
    return top


def find_a6(d):
    i = re.search(rb'\x4d\xfa..\x4e\x75', d, re.S).start()
    return i + 2 + struct.unpack_from('>h', d, i + 2)[0]


def state_block(d, tag):
    """(A6 offset, size) of the module's saved state"""
    for m in re.finditer(re.escape(b'\x26\xbc.' + tag.encode()), d):
        i = m.start()
        if d[i - 4:i - 2] == b'\x41\xee' and d[i + 6:i + 8] == b'\x20\x3c':
            return struct.unpack_from('>H', d, i - 2)[0], struct.unpack_from('>I', d, i + 8)[0]
    raise ValueError('no state block')


def level_table(d):
    for r in range(0, len(d) - 40, 2):
        if all(d[r + 4 * k:r + 4 * k + 2] == b'\x60\x00' for k in range(10)):
            t = [r + 4 * k + 2 + struct.unpack_from('>h', d, r + 4 * k + 2)[0] for k in range(10)]
            if d[t[0]] == 0x41 and sum(d[o:o + 2] in (b'\x41\xee', b'\x41\xd6') for o in t) >= 8:
                return t
    raise ValueError('no level table')


def levels_of(d, base=BEL_STATE):
    """the five per-level list offsets (into the state block), by level"""
    out = []
    for i in range(0, len(d) - 40, 2):
        if all(d[i + k * 8:i + k * 8 + 2] == b'\x41\xee' and d[i + k * 8 + 4:i + k * 8 + 6] == b'\x2d\x48' for k in range(5)):
            regs = [struct.unpack_from('>H', d, i + k * 8 + 6)[0] for k in range(5)]
            if all(r == regs[0] + 4 * k for k, r in enumerate(regs)):
                out.append([struct.unpack_from('>H', d, i + k * 8 + 2)[0] - base for k in range(5)])
    # the long form used past 32 KB: LEA (A6),A0 / ADDA.L #off,A0 / MOVE.L A0,ptr(A6)
    for i in range(0, len(d) - 60, 2):
        if all(d[i + k * 12:i + k * 12 + 4] == b'\x41\xd6\xd1\xfc' and d[i + k * 12 + 8:i + k * 12 + 10] == b'\x2d\x48' for k in range(5)):
            out.append([struct.unpack_from('>I', d, i + k * 12 + 4)[0] - base for k in range(5)])
    return out


class Game:
    def __init__(self, tag='BEL', wal='BELCOON', monsters=True):
        mu = self.mu = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        mu.ctl_set_cpu_model(UC_CPU_M68K_M68020)
        mu.mem_map(0, 0x100000)
        mu.mem_map(CHIP, CHIP_SIZE)
        mu.mem_map(HW, 0x1000)
        self.tag = tag
        d = self.module = unpacked('PRG/%s.dat' % tag)
        bel = d if tag == 'BEL' else unpacked('PRG/BEL.dat')
        self.at = dict(ROUTINES) if tag == 'BEL' else {k: locate(bel, d, o) for k, o in ROUTINES.items()}
        self.a6off = find_a6(d)
        self.a6 = BASE + self.a6off
        self.state, self.state_size = state_block(d, tag)
        self.offsets = {v: v if tag == 'BEL' else map_offset(bel, d, v) for v in VARIABLES}
        self.levels = level_table(d)
        mu.mem_write(BASE, d)
        # the two draw-list buffers: whatever the start-up code stores into the two list pointers
        for ptr, buf in ((5508, 2628), (5512, 4068)):
            m = re.search(rb'\x41\xee(..)\x2d\x48' + re.escape(struct.pack('>H', self.offsets[ptr])), d, re.S)
            self.offsets[buf] = struct.unpack('>H', m.group(1))[0]
        self.custom, self.blits, self.loads = {}, 0, []
        mu.hook_add(UC_HOOK_MEM_WRITE, self._hw_write, begin=HW, end=HW + 0xFFF)
        loader = BASE + self.at['loader']
        mu.hook_add(UC_HOOK_CODE, self._load, begin=loader, end=loader)
        # start-up: relocate the code pointers and the chip-memory offsets
        for k in range(10):
            self.w32(self.d(2550 + 4 * k), self.r32(self.d(2550 + 4 * k)) + BASE)
        self.w32(self.a6, CHIP)
        for k in range(13):
            self.w32(self.d(2498 + 4 * k), self.r32(self.d(2498 + 4 * k)) + CHIP)
        self.w32(self.d(5508), self.d(2628))
        self.w32(self.d(5512), self.d(4068))
        for rel, ptr in (('WAL/%s.DT0' % wal, 2526), ('WAL/%s.DT1' % wal, 2530), (self.name(32), 2502)):
            self.load_file(rel.replace('EVIL:', ''), self.r32(self.d(ptr)), None)
        self.call(self.at['mirrorart'])  # mirrored wall art (A6+2534)
        # floor items and objects are not part of the ported view: their list helpers return
        # at once / report nothing
        for k in ('items', 'items2', 'objects', 'objects2') + (() if monsters else ('monsters', 'monsters2')):
            mu.mem_write(BASE + self.at[k], b'\x4e\x75')
        mu.mem_write(BASE + self.at['eveitem'], b'\x70\xff\x4e\x75')

    def d(self, off):
        """address of the datum BEL has at A6+off (an entry of VARIABLES, or one of a run that starts
        at one)"""
        base = max(v for v in self.offsets if v <= off and self.offsets[v] is not None)
        assert off - base < 64, off
        return self.a6 + self.offsets[base] + (off - base)

    # ---- memory ------------------------------------------------------------
    def r16(self, a):
        return struct.unpack('>H', self.mu.mem_read(a, 2))[0]

    def r32(self, a):
        return struct.unpack('>I', self.mu.mem_read(a, 4))[0]

    def w16(self, a, v):
        self.mu.mem_write(a, struct.pack('>H', v & 0xFFFF))

    def w32(self, a, v):
        self.mu.mem_write(a, struct.pack('>I', v & 0xFFFFFFFF))

    # ---- files -------------------------------------------------------------
    def name(self, fid):
        m = re.search(rb'\x41\xee(..)\xe3\x48\xd0\xf0\x00\x00', self.module, re.S)
        t = self.a6off + struct.unpack('>H', m.group(1))[0]
        o = t + struct.unpack_from('>H', self.module, t + 2 * fid)[0]
        return self.module[o:self.module.index(b'\0', o)].decode('latin1')

    def load_file(self, rel, dest, fid):
        data = unpacked(rel)
        self.mu.mem_write(dest, data)
        self.loads.append((fid, rel, dest - CHIP))

    def load(self, fid, dest):
        n = self.name(fid)
        assert n.startswith('EVIL:') and len(n) > 5, (fid, n)
        self.load_file(n[5:], dest, fid)

    def _load(self, mu, addr, size, _):
        self.load(mu.reg_read(UC_M68K_REG_D0) & 0xFFFF, mu.reg_read(UC_M68K_REG_A0))
        sp = mu.reg_read(UC_M68K_REG_A7)
        mu.reg_write(UC_M68K_REG_PC, self.r32(sp))
        mu.reg_write(UC_M68K_REG_A7, sp + 4)

    # ---- blitter -----------------------------------------------------------
    def _hw_write(self, mu, access, addr, size, value, _):
        off = addr - HW
        words = [(off, (value >> 16) & 0xFFFF), (off + 2, value & 0xFFFF)] if size == 4 else [(off, value & 0xFFFF)]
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
        assert not con1 & 0x1D, 'line or fill mode'
        desc = bool(con1 & 2)
        ash, bsh = con0 >> 12, con1 >> 12
        use = [bool(con0 & (0x800 >> i)) for i in range(4)]
        ptr = []
        for hi, mod in ((0x50, 0x64), (0x4C, 0x62), (0x48, 0x60), (0x54, 0x66)):
            m = g(mod)
            ptr.append([((g(hi) << 16) | g(hi + 2)) & 0xFFFFFE, (m - 0x10000 if m & 0x8000 else m) & ~1])
        afwm, alwm, lf = g(0x44), g(0x46), con0 & 0xFF
        step = -2 if desc else 2
        mu = self.mu
        hold = [g(0x74), g(0x72), g(0x70)]
        prev_a = prev_b = 0
        for _y in range(h):
            for x in range(w):
                vals = []
                for i in range(3):
                    if use[i]:
                        vals.append(self.r16(ptr[i][0]))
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
        for i, hi in enumerate((0x50, 0x4C, 0x48, 0x54)):
            c[hi] = (ptr[i][0] >> 16) & 0xFFFF
            c[hi + 2] = ptr[i][0] & 0xFFFF
        self.blits += 1

    # ---- running -----------------------------------------------------------
    def call(self, off, count=20_000_000, **regs):
        mu = self.mu
        self.w32(STACK, STOP)
        mu.reg_write(UC_M68K_REG_A7, STACK)
        mu.reg_write(UC_M68K_REG_A6, self.a6)
        for k, v in regs.items():
            mu.reg_write(globals()['UC_M68K_REG_' + k.upper()], v)
        mu.emu_start(BASE + off, STOP, count=count)
        pc = mu.reg_read(UC_M68K_REG_PC)
        if pc != STOP:
            raise RuntimeError('did not return from +%x, pc=+%x' % (off, pc - BASE))

    def drain(self):
        """Run the blitter-finished handler (+0xC4F6) until the draw list is done."""
        for _ in range(5000):
            if not self.mu.mem_read(self.a6 + 20, 1)[0] & 0x68 or self.mu.mem_read(self.a6 + 28, 1)[0] & 0x10:
                return
            self.call(self.at['irq'])
        raise RuntimeError('draw list does not end')

    def setup(self, level, state=None):
        if state is None:
            state = self.shipped()
        self.mu.mem_write(self.a6 + self.state, state)
        self.w16(self.d(18388), level)
        self.mu.mem_write(self.d(2604), b'\0' * 12)  # "already loaded" file numbers
        self.call(self.levels[level])

    def shipped(self):
        return open(os.path.join(DATA, 'SAVE/Y/.%s' % self.tag), 'rb').read()

    def mirror(self):
        """the game's own swap to the mirrored wall art; call twice to restore"""
        for at, bit in ((20, 2), (21, 0x40)):
            self.mu.mem_write(self.a6 + at, bytes([self.mu.mem_read(self.a6 + at, 1)[0] | bit]))
        self.call(self.at['toggle'])
        self.drain()

    def commands(self):
        """the draw list just built, as tuples of words"""
        a, out = self.r32(self.d(5508)), []
        size = {1: 8, 2: 6, 3: 4, 4: 8, 5: 4, 6: 8, 7: 6, 8: 8, 9: 10}
        while self.r16(a):
            n = size[self.r16(a)]
            out.append([self.r16(a + i) for i in range(0, n, 2)])
            a += n
        return out

    def render(self, level, facing, x, y):
        for off, v in ((18388, level), (18390, facing), (18392, x), (18394, y)):
            self.w16(self.d(off), v)
        screen = self.r32(self.d(2518))
        self.mu.mem_write(screen, b'\0' * (4 * PLANE))
        self.call(self.at['gather'])
        self.call(self.at['build'])
        self.list = self.commands()
        self.call(self.at['begin'])
        self.drain()
        self.call(self.at['swap'])
        self.call(self.at['interp'], a0=self.r32(self.d(5512)))
        self.drain()
        planes = bytes(self.mu.mem_read(screen, 4 * PLANE))
        return chunky(planes)


def chunky(planes):
    out = bytearray(VIEW_W * VIEW_H)
    for p in range(4):
        for y in range(VIEW_H):
            row = planes[p * PLANE + y * ROW:p * PLANE + (y + 1) * ROW]
            for xb in range(ROW):
                v = row[xb]
                if v:
                    for b in range(8):
                        if v & (0x80 >> b):
                            out[y * VIEW_W + xb * 8 + b] |= 1 << p
    return bytes(out)
