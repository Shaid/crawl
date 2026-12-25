"""Gateway to the Savage Frontier (Amiga): the game's own routines under Unicorn.

Loads the user's executable (two code/data hunks plus BSS), applies the hunk
relocations, sets A4 as the C start-up does and calls one routine at a time.
Test oracle only.
"""
import struct
from pathlib import Path

from unicorn import UC_ARCH_M68K, UC_HOOK_CODE, UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE, UC_MODE_BIG_ENDIAN, Uc
from unicorn.m68k_const import UC_CPU_M68K_M68000, UC_M68K_REG_A4, UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_PC

ROOT = Path(__file__).resolve().parents[3]
EXE = ROOT / 'data/ssi/GatewayToSavageFrontier/data/GateWay'
BASE = 0x10000
STACK_TOP = 0x200000
SYN = 0x300000          # synthetic buffers
STOP = 0x2F0000         # return address


def load_hunks(path=EXE):
    """Return [(address, bytearray)] with relocations applied."""
    d = Path(path).read_bytes()
    w = lambda o: struct.unpack_from('>I', d, o)[0]
    assert w(0) == 0x3F3, 'not an AmigaDOS executable'
    assert w(4) == 0
    n, first, last = w(8), w(12), w(16)
    o = 20
    sizes = [(w(o + 4 * i) & 0x3FFFFFFF) * 4 for i in range(n)]
    o += 4 * n
    addr, a = [], BASE
    for s in sizes:
        addr.append(a)
        a = (a + s + 0xF) & ~0xF
    hunks = [bytearray(s) for s in sizes]
    i = 0
    while o < len(d) and i < n:
        kind = w(o) & 0x3FFFFFFF
        o += 4
        if kind in (0x3E9, 0x3EA):      # code, data
            ln = w(o) * 4
            hunks[i][:ln] = d[o + 4:o + 4 + ln]
            o += 4 + ln
        elif kind == 0x3EB:             # bss
            o += 4
        elif kind == 0x3EC:             # reloc32
            while True:
                cnt = w(o)
                o += 4
                if not cnt:
                    break
                target = w(o)
                o += 4
                for _ in range(cnt):
                    at = w(o)
                    o += 4
                    v = struct.unpack_from('>I', hunks[i], at)[0]
                    struct.pack_into('>I', hunks[i], at, (v + addr[target]) & 0xFFFFFFFF)
        elif kind == 0x3F2:             # end
            i += 1
        else:
            raise ValueError(f'hunk block {kind:#x} at {o - 4:#x}')
    return list(zip(addr, hunks))


class Gsf:
    def __init__(self):
        self.hunks = load_hunks()
        self.a4 = self.hunks[1][0] + 0x7FFE
        self.uc = uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        uc.ctl_set_cpu_model(UC_CPU_M68K_M68000)
        end = self.hunks[-1][0] + len(self.hunks[-1][1])
        uc.mem_map(BASE, (end - BASE + 0xFFFF) & ~0xFFFF)
        for a, h in self.hunks:
            if h:
                uc.mem_write(a, bytes(h))
        uc.mem_map(STACK_TOP - 0x10000, 0x10000)
        uc.mem_map(STOP & ~0xFFF, 0x1000)
        uc.mem_map(SYN, 0x40000)
        self.stubs = {}
        self.calls = []

    # ---- memory helpers
    def r(self, a, n):
        return bytes(self.uc.mem_read(a, n))

    def w(self, a, b):
        self.uc.mem_write(a, bytes(b))

    def w8(self, a, v):
        self.w(a, bytes([v & 0xFF]))

    def w16(self, a, v):
        self.w(a, struct.pack('>H', v & 0xFFFF))

    def w32(self, a, v):
        self.w(a, struct.pack('>I', v & 0xFFFFFFFF))

    def r16(self, a):
        return struct.unpack('>H', self.r(a, 2))[0]

    def r32(self, a):
        return struct.unpack('>I', self.r(a, 4))[0]

    # ---- calls
    def jt(self, off):
        """Target of the A4 jump-table entry -off(a4)."""
        at = self.a4 - off
        assert self.r16(at) == 0x4EF9, f'no jump-table entry at -{off:#x}(a4)'
        return self.r32(at + 2)

    def stub(self, off, name, args='', ret=0):
        """Replace the routine behind -off(a4); record (name, args) on call.
        args: one letter per C argument, b byte, w word, l long."""
        self.stub_at(self.jt(off), name, args, ret)

    def stub_at(self, target, name, args='', ret=0):
        def hook(uc, address, size, user):
            sp = uc.reg_read(UC_M68K_REG_A7)
            p, vals = sp + 4, []
            for c in args:
                if c == 'b':
                    vals.append(self.r(p, 1)[0]); p += 2
                elif c == 'w':
                    vals.append(self.r16(p)); p += 2
                else:
                    vals.append(self.r32(p)); p += 4
            self.calls.append((name, *vals))
            uc.reg_write(UC_M68K_REG_D0, ret() if callable(ret) else ret)
            uc.reg_write(UC_M68K_REG_PC, self.r32(sp))
            uc.reg_write(UC_M68K_REG_A7, sp + 4)

        self.stubs[target] = self.uc.hook_add(UC_HOOK_CODE, hook, begin=target, end=target)

    def call(self, addr, *args, count=200000):
        """args: ('b'|'w'|'l', value). Returns d0."""
        blob = b''
        for c, v in args:
            if c == 'b':
                blob += bytes([v & 0xFF, 0])
            elif c == 'w':
                blob += struct.pack('>H', v & 0xFFFF)
            else:
                blob += struct.pack('>I', v & 0xFFFFFFFF)
        sp = STACK_TOP - 0x100 - len(blob) - 4
        self.w(sp, struct.pack('>I', STOP) + blob)
        self.uc.reg_write(UC_M68K_REG_A7, sp)
        self.uc.reg_write(UC_M68K_REG_A4, self.a4)
        self.uc.emu_start(addr, STOP, count=count)
        pc = self.uc.reg_read(UC_M68K_REG_PC)
        assert pc == STOP, f'routine {addr:#x} did not return (pc {pc:#x})'
        return self.uc.reg_read(UC_M68K_REG_D0)
