"""Unicorn harness for Abandoned Places 1 (Amiga): runs the game's own `module` code.

The `module` file is one relocated hunk; it is loaded at address 0, so every
address equals the hunk offset used in the spec. The kernel is replaced by stubs:
trap #2 (file load) copies the unpacked files from build/cache, the kernel jump
table returns at once, and blitter writes to BLTSIZE are executed in Python.
Nothing from the user's files is written out; callers hash or render in memory.
Spec: docs/abandonedplaces/amiga/data-structure.md.
"""
import struct
from pathlib import Path

import unicorn
from unicorn import m68k_const as R

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / 'build/cache/abandonedplaces'
BUF0 = 0x1000000      # one region per kernel buffer slot
SLOT = 0x40000
KERNEL = 0x3000000
STACK = 0x3100000
STOP = 0x3200000
CUSTOM = 0xDFF000
PLANE = 0x1EF0        # bytes per screen bitplane (40 x 198)


class Machine:
    def __init__(self):
        self.files = {p.name.lower(): p.read_bytes() for p in CACHE.iterdir() if p.is_file()}
        mod = self.files['module']
        n = struct.unpack_from('>I', mod, 0x14)[0] * 4
        mu = unicorn.Uc(unicorn.UC_ARCH_M68K, unicorn.UC_MODE_BIG_ENDIAN)
        mu.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
        mu.mem_map(0, 0x3300000)
        mu.mem_write(0, mod[0x20:0x20 + n])   # relocations against base 0 are identity
        self.mu = mu
        slots = range(0x148, 0x230, 4)
        for i, a in enumerate(slots):
            self.w32(a, BUF0 + i * SLOT)
        for off in range(0, 0x200, 2):
            mu.mem_write(KERNEL + off, b'\x4e\x75')
        self.w32(0x116, KERNEL)
        # routines that drive the kernel music player and wait for the vertical blank
        for a in (0x1295C, 0x12976, 0x129AE):
            mu.mem_write(a, b'\x4e\x75')
        self.loaded = []          # (name, address)
        self.blits = 0
        self.log_blits = None     # optional list of register snapshots
        self.hw = {}
        mu.hook_add(unicorn.UC_HOOK_INTR, self._intr)
        mu.hook_add(unicorn.UC_HOOK_MEM_WRITE, self._hw_write, begin=CUSTOM, end=CUSTOM + 0x1FF)

    # memory helpers
    def r8(self, a): return self.mu.mem_read(a, 1)[0]
    def r16(self, a): return struct.unpack('>H', self.mu.mem_read(a, 2))[0]
    def r32(self, a): return struct.unpack('>I', self.mu.mem_read(a, 4))[0]
    def w8(self, a, v): self.mu.mem_write(a, bytes([v & 0xFF]))
    def w16(self, a, v): self.mu.mem_write(a, struct.pack('>H', v & 0xFFFF))
    def w32(self, a, v): self.mu.mem_write(a, struct.pack('>I', v & 0xFFFFFFFF))
    def cstr(self, a):
        out = bytearray()
        while True:
            c = self.r8(a); a += 1
            if not c: return out.decode('latin1'), a
            out.append(c)

    def _intr(self, mu, intno, _u):
        pc = mu.reg_read(R.UC_M68K_REG_PC)
        op = self.r16(pc - 2) if self.r16(pc) & 0xFFF0 != 0x4E40 else self.r16(pc)
        if intno == 34:       # trap #2: load files named at a0 to the pointers listed at a1
            a0 = mu.reg_read(R.UC_M68K_REG_A0)
            a1 = mu.reg_read(R.UC_M68K_REG_A1)
            while True:
                name, a0 = self.cstr(a0)
                if not name: break
                dst = self.r32(a1); a1 += 4
                data = self.files[name.lower()]
                mu.mem_write(dst, data)
                self.loaded.append((name, dst))
        if self.r16(pc) == 0x4E40 + intno - 32:
            mu.reg_write(R.UC_M68K_REG_PC, pc + 2)

    def _hw_write(self, mu, access, addr, size, value, _u):
        off = addr - CUSTOM
        v = value & ((1 << (size * 8)) - 1)
        if size == 4:
            self.hw[off] = v >> 16; self.hw[off + 2] = v & 0xFFFF
        else:
            self.hw[off] = v
        if off == 0x58:
            self._blit()

    def _blit(self):
        h = self.hw
        size = h[0x58]
        rows = (size >> 6) or 1024
        words = (size & 63) or 64
        con0, con1 = h.get(0x40, 0), h.get(0x42, 0)
        if con1 & 0x0003:
            raise RuntimeError(f'blit mode con1={con1:04x} not supported')
        desc = -2 if con1 & 2 else 2
        ash, bsh = con0 >> 12, con1 >> 12
        use = [bool(con0 & 0x800), bool(con0 & 0x400), bool(con0 & 0x200), bool(con0 & 0x100)]
        lf = con0 & 0xFF
        ptr = {k: ((h.get(o, 0) << 16) | h.get(o + 2, 0)) & 0xFFFFFFE for k, o in
               (('c', 0x48), ('b', 0x4C), ('a', 0x50), ('d', 0x54))}
        s16 = lambda v: v - 0x10000 if v & 0x8000 else v
        mod = {'c': s16(h.get(0x60, 0)) & ~1, 'b': s16(h.get(0x62, 0)) & ~1,
               'a': s16(h.get(0x64, 0)) & ~1, 'd': s16(h.get(0x66, 0)) & ~1}
        fw, lw = h.get(0x44, 0xFFFF), h.get(0x46, 0xFFFF)
        dat = {'a': h.get(0x74, 0), 'b': h.get(0x72, 0), 'c': h.get(0x70, 0)}
        self.blits += 1
        if self.log_blits is not None:
            self.log_blits.append(dict(size=size, con0=con0, con1=con1, fw=fw, lw=lw,
                                       ptr=dict(ptr), mod=dict(mod)))
        mu = self.mu
        preva = prevb = 0
        for _ in range(rows):
            for x in range(words):
                val = {}
                for k, u in zip('abc', use):
                    if u:
                        val[k] = int.from_bytes(mu.mem_read(ptr[k], 2), 'big'); ptr[k] += desc
                    else:
                        val[k] = dat[k]
                a = val['a']
                if x == 0: a &= fw
                if x == words - 1: a &= lw
                sa = ((preva << 16) | a) >> ash & 0xFFFF
                sb = ((prevb << 16) | val['b']) >> bsh & 0xFFFF
                preva, prevb = a, val['b']
                c = val['c']
                d = 0
                for m in range(8):
                    if lf >> m & 1:
                        d |= (sa if m & 4 else ~sa) & (sb if m & 2 else ~sb) & (c if m & 1 else ~c)
                if use[3]:
                    mu.mem_write(ptr['d'], (d & 0xFFFF).to_bytes(2, 'big')); ptr['d'] += desc
            for k, u in zip('abcd', use):
                if u:
                    ptr[k] += mod[k] if desc > 0 else -mod[k]
        for k, o in (('c', 0x48), ('b', 0x4C), ('a', 0x50), ('d', 0x54)):
            h[o] = ptr[k] >> 16; h[o + 2] = ptr[k] & 0xFFFF

    def call(self, addr, count=20_000_000, **regs):
        mu = self.mu
        mu.reg_write(R.UC_M68K_REG_SR, 0x2700)
        mu.reg_write(R.UC_M68K_REG_A7, STACK)
        mu.mem_write(STACK, struct.pack('>I', STOP))
        for k, v in regs.items():
            mu.reg_write(getattr(R, 'UC_M68K_REG_' + k.upper()), v & 0xFFFFFFFF)
        mu.emu_start(addr, STOP, count=count)
        if mu.reg_read(R.UC_M68K_REG_PC) != STOP:
            raise RuntimeError(f'routine 0x{addr:X} did not return (pc 0x{mu.reg_read(R.UC_M68K_REG_PC):X})')

    # ---- game set-up ----
    def load_level(self, dungeon, level, area=0, record=None, pose=(1, 1, 0)):
        """dungeon 1..3, level 1..12; `record` replaces the level's 10,916 bytes (synthetic tests)."""
        data = bytearray(self.files[f'dungeon{dungeon}'])
        if record is not None:
            data[(level - 1) * 0x2AA4:level * 0x2AA4] = record
        base = 0x2000000
        self.mu.mem_write(base, bytes(data))
        self.w32(0x112, base)
        self.w16(0x104, dungeon)
        self.w16(0x10c, level)
        self.set_pose(*pose)
        self.call(0x10654)
        self.w16(0x1101C, 0)
        self.call(0x10D76, d4=level)
        self.load_area(area)

    def load_area(self, area):
        self.call(0x1150A, d4=area)

    def set_pose(self, x, y, facing):
        self.w16(0x1072E, x); self.w16(0x10730, y); self.w16(0x10732, facing)

    def screen(self):
        return bytes(self.mu.mem_read(self.r32(0x174), PLANE * 5))

    def view(self):
        """Draw backdrop + view list; returns the 144x96 window as palette indices."""
        self.call(0xDDE4)
        self.call(0xAE3A)
        return window(self.screen())


def window(scr):
    out = bytearray(144 * 96)
    for y in range(96):
        for x in range(144):
            sx, sy = x + 32, y + 4
            bi, bit = sy * 40 + (sx >> 3), 0x80 >> (sx & 7)
            c = 0
            for p in range(5):
                if scr[p * PLANE + bi] & bit: c |= 1 << p
            out[y * 144 + x] = c
    return bytes(out)
