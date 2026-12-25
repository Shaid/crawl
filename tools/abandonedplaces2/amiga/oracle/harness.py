"""Unicorn harness for Abandoned Places 2 (Amiga): runs the game's own `main`.

`main` is one hunk, loaded at address 0 (relocations against base 0 are identity). The game's own
start-up (0x1B0 up to the theme load), theme loader (0x12214), level parser (0x949A) and view
renderer (0x66CC) run; the kernel is replaced:
  - its buffer table (the list of allocations the header of `main` asks for) by one region each;
  - trap #3 (load a queued list of files) by copies from build/cache;
  - trap #4 (operating system calls) by the file-size query only, the level file being placed by us;
  - kernel jump tables by RTS.
Blitter writes are executed by the Abandoned Places 1 harness's blitter.
Nothing from the user's files is written out.
"""
import struct
import sys
from pathlib import Path

import unicorn
from unicorn import m68k_const as R

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / 'tools/abandonedplaces/amiga/oracle'))
import harness as ap1  # noqa: E402

CACHE = ROOT / 'build/cache/abandonedplaces2'
KERNEL = 0x3000000      # jump-table stubs
STRUCTS = 0x3010000     # the kernel structures the start-up reads
STACK = 0x3100000
STOP = 0x3200000
BUFS = 0x1000000
HEAP = 0x4000000


class Machine(ap1.Machine):
    def __init__(self):
        self.files = {p.name.lower(): p.read_bytes() for p in CACHE.iterdir() if p.is_file()}
        main = self.files['main']
        n = struct.unpack_from('>I', main, 0x14)[0] * 4
        mu = unicorn.Uc(unicorn.UC_ARCH_M68K, unicorn.UC_MODE_BIG_ENDIAN)
        mu.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
        mu.mem_map(0, 0x8000000)
        mu.mem_write(0, main[0x20:0x20 + n])
        self.mu = mu
        self.hw = {}
        self.blits = 0
        self.log_blits = None
        self.loaded = {}
        self.heap = HEAP
        for off in range(0, 0x400, 2):
            mu.mem_write(KERNEL + off, b'\x4e\x75')
        table, second = STRUCTS + 0x100, STRUCTS + 0x800      # two lists of allocations (0x3F84)
        self.w32(STRUCTS + 0x20, table)
        self.w32(STRUCTS + 0x24, second)
        for i in range(0x90):
            self.w32(table + i * 4, BUFS + i * 0x20000)
        for i in range(0x60):
            self.w32(second + i * 4, BUFS + (0x90 + i) * 0x20000)
        self.w32(second + 4, KERNEL)
        self.w32(second + 8, KERNEL + 0x200)
        # waits on the vertical blank (0x34F6 frame count, 0x493A palette fade)
        for a in (0x34F6, 0x493A):
            mu.mem_write(a, b'\x4e\x75')
        mu.mem_write(0x13DEA, b'\x70\x7f\x4e\x75')     # raster position: always mid-screen
        mu.hook_add(unicorn.UC_HOOK_INTR, self._intr)
        mu.hook_add(unicorn.UC_HOOK_MEM_WRITE, self._hw_write, begin=ap1.CUSTOM, end=ap1.CUSTOM + 0x1FF)
        # a resource whose buffer variable is still empty gets its own region
        mu.hook_add(unicorn.UC_HOOK_CODE, self._queue, begin=0x1251A, end=0x1251A)
        self.run(0x1B0, 0x25A, a0=STRUCTS)

    def _blit(self):
        # line and fill blits are only used for panel decoration, never for the view
        if self.hw.get(0x42, 0) & 0x1B:
            return
        super()._blit()

    def _queue(self, mu, addr, size, _u):
        if mu.reg_read(R.UC_M68K_REG_A1) == 0:
            var = self.r32(mu.reg_read(R.UC_M68K_REG_A2) - 4)
            self.w32(var, self.alloc())
            mu.reg_write(R.UC_M68K_REG_A1, self.r32(var))

    def alloc(self, size=0x20000):
        a = self.heap
        self.heap += size
        return a

    def _intr(self, mu, intno, _u):
        pc = mu.reg_read(R.UC_M68K_REG_PC)
        g = lambda r: mu.reg_read(getattr(R, 'UC_M68K_REG_' + r))
        if intno == 35:
            a0, a1 = g('A0'), g('A1')
            while True:
                name, a0 = self.cstr(a0)
                if not name:
                    break
                dst = self.r32(a1); a1 += 4
                data = self.files.get(name.lower())
                if data is not None:
                    mu.mem_write(dst, data)
                    self.loaded[name.lower()] = dst
        elif intno == 36 and g('D2') & 0xFFFF == 3:
            name, _ = self.cstr(g('A1'))
            data = self.files.get(name.lower())
            mu.reg_write(R.UC_M68K_REG_D0, 0 if data is None else (len(data) + 3) & ~3)
        elif intno == 38:
            mu.reg_write(R.UC_M68K_REG_D0, KERNEL)
        if self.r16(pc) == 0x4E40 + intno - 32:
            mu.reg_write(R.UC_M68K_REG_PC, pc + 2)

    def run(self, addr, stop, count=20_000_000, **regs):
        mu = self.mu
        mu.reg_write(R.UC_M68K_REG_SR, 0x2700)
        mu.reg_write(R.UC_M68K_REG_A7, STACK)
        mu.mem_write(STACK, struct.pack('>I', STOP))
        for k, v in regs.items():
            mu.reg_write(getattr(R, 'UC_M68K_REG_' + k.upper()), v & 0xFFFFFFFF)
        mu.emu_start(addr, stop, count=count)
        if mu.reg_read(R.UC_M68K_REG_PC) != stop:
            raise RuntimeError(f'0x{addr:X} stopped at 0x{mu.reg_read(R.UC_M68K_REG_PC):X}')

    def call(self, addr, count=20_000_000, **regs):
        self.run(addr, STOP, count, **regs)

    # ---- game set-up ----
    def load_level(self, n, data=None):
        """Theme files of level n, then the level file (`data` replaces it) parsed by 0x949A."""
        self.w16(0x8B40, n)
        self.call(0x12214)
        if not hasattr(self, 'level_buf'):
            self.level_buf = self.alloc(0x80000)
        self.mu.mem_write(self.level_buf, data or self.files[f'dng_{n:02d}.dat'])
        self.w32(0x96CE, self.level_buf)
        # item instances and descriptions of a new game (the game copies them in from the disk)
        self.mu.mem_write(self.r32(0x96CA), self.files['item.dat'])
        self.mu.mem_write(self.r32(0x96C6), self.files['itemdesc.dat'])
        for a in (0x949A, 0x9402, 0xB486, 0x93CC):
            self.call(a)
        self.w16(0x52D8, 1)     # no copy of the finished view to the visible screen

    def view(self, x, y, facing):
        """The game's 192x135 view buffer (6 planes, 24 bytes each, interleaved) as values 0..63."""
        self.w16(0x8B3A, x); self.w16(0x8B3C, y); self.w16(0x8B38, facing)
        self.w16(0x34F4, 0)      # start of the pseudo-random sequence (fire flicker)
        buf = self.view_buffer
        self.mu.mem_write(buf, bytes(VIEW_STRIDE * 135))
        self.call(0x66CC, d0=x, d1=y, d2=facing)
        raw = bytes(self.mu.mem_read(buf, VIEW_STRIDE * 135))
        out = bytearray(192 * 135)
        for py in range(135):
            for p in range(6):
                row = raw[py * VIEW_STRIDE + p * 24:py * VIEW_STRIDE + p * 24 + 24]
                for bx, v in enumerate(row):
                    if v:
                        for k in range(8):
                            if v & (0x80 >> k):
                                out[py * 192 + bx * 8 + k] |= 1 << p
        return bytes(out)

    @property
    def view_buffer(self):
        return self.r32(0x52EE)


VIEW_STRIDE = 144
