"""Runs the interpreter core of the user's INTERP.EXE under Unicorn on made-up
classes, objects and messages (test tooling only).

The core at 0x1c2f4 (object, message, vector) reads only the structures built
here: an object table, one data block per object, and per class one "thunk"
block (merged handler table, one descriptor and import area per class of the
chain).  Three calls leave the core and are replaced: 0x10be0 / 0x10ca0 (lock
and unlock of a code resource; both made a bare `ret`, their results are not
used) and the runtime functions, which are our recording stubs.  0x11190 (the
fatal-error printer) stops the run.  Nothing else of the program runs, so the
program's loader (inheritance, static layout, import binding) is NOT tested.
"""
import struct
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_ESP, UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_EBP, UC_X86_REG_GDTR,
                               UC_X86_REG_CS, UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS)

from le import LE

CORE = 0x1c2f4
DISPATCH = 0x1d0d8
G_CUR, G_MGR, G_TOP, G_OBJTAB = 0x1c10c, 0x1c110, 0x1c118, 0x1c11c
LOCK, UNLOCK, FATAL = 0x10be0, 0x10ca0, 0x11190
HEAP, HEAP_LEN = 0x100000, 0x100000
VSTACK, VSTACK_TOP = 0x200000, 0x20f000
CSTACK, CSTACK_TOP = 0x300000, 0x30f000
STUBS, END = 0x400000, 0x500000
NOBJ = 4096


class Machine:
    def __init__(self):
        self.le = LE()
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_32)
        uc.mem_map(0x10000, 0x20000)
        uc.mem_map(0x30000, 0x20000)
        for base, _vs, _f, _c, mem in self.le.objects:
            uc.mem_write(base, bytes(mem))
        for at, n in ((HEAP, HEAP_LEN), (VSTACK, 0x10000), (CSTACK, 0x10000), (STUBS, 0x1000), (END, 0x1000)):
            uc.mem_map(at, n)
        uc.mem_write(STUBS, b'\xc3' * 0x1000)
        uc.mem_write(LOCK, b'\xc3')
        uc.mem_write(UNLOCK, b'\xc3')
        self._segments()
        self.handlers = {}
        for op in range(88):
            self.handlers.setdefault(self.le.u32(DISPATCH + 4 * op), op)
        self.reached = set()
        self.calls = []
        self.fatal = False
        for addr in self.handlers:
            uc.hook_add(UC_HOOK_CODE, self._op, None, addr, addr)
        uc.hook_add(UC_HOOK_CODE, self._stub, None, STUBS, STUBS + 0xfff)
        uc.hook_add(UC_HOOK_CODE, self._fatal, None, FATAL, FATAL)

    def _segments(self):
        """Flat 32-bit segments: the core's `pop es` otherwise leaves Unicorn
        with a 16-bit stack."""
        uc = self.uc
        gdt = 0x600000
        uc.mem_map(gdt, 0x1000)

        def entry(access):
            return struct.pack('<HHBBBB', 0xffff, 0, 0, access, 0xcf, 0)
        uc.mem_write(gdt, b'\0' * 8 + entry(0x9b) + entry(0x93))
        uc.reg_write(UC_X86_REG_GDTR, (0, gdt, 0x17, 0))
        for reg in (UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS):
            uc.reg_write(reg, 0x10)
        uc.reg_write(UC_X86_REG_CS, 0x08)

    # -- hooks -------------------------------------------------------------
    def _op(self, uc, addr, size, _):
        self.reached.add(self.handlers[addr])

    def _fatal(self, uc, addr, size, _):
        self.fatal = True
        uc.emu_stop()

    def rd32(self, a):
        return struct.unpack('<i', bytes(self.uc.mem_read(a, 4)))[0]

    def _stub(self, uc, addr, size, _):
        """A runtime function: cdecl f(argc, a1, ...).  Kind 1 ('peek') reads a
        dword through its first argument; every other returns a fixed mix."""
        fn = (addr - STUBS) // 4
        sp = uc.reg_read(UC_X86_REG_ESP)
        argc = self.rd32(sp + 4)
        args = [self.rd32(sp + 8 + 4 * i) for i in range(argc)]
        if fn == 1:
            val = self.rd32(args[0] & 0xffffffff)
            self.calls.append([fn, [val] + args[1:]])
        else:
            val = fn * 1000 + argc
            for i, a in enumerate(args):
                val = (val * 31 + a + i) & 0xffffffff
            val &= 0x7fff
            self.calls.append([fn, args])
        uc.reg_write(UC_X86_REG_EAX, val & 0xffffffff)

    # -- world --------------------------------------------------------------
    def build(self, case):
        """case: {classes: [{id,parent,staticSize,code(bytes),handlers{msg:off},
        imports{operand:['x',class,off] | ['r',fn]}}], objects:[{index,cls,statics(bytes)}]}"""
        uc = self.uc
        self.brk = HEAP

        def alloc(data):
            at = self.brk
            uc.mem_write(at, bytes(data))
            self.brk = (at + len(data) + 15) & ~15
            assert self.brk < HEAP + HEAP_LEN
            return at

        def cell(value):
            return alloc(struct.pack('<I', value))

        classes = {c['id']: c for c in case['classes']}

        def chain(k):
            out = []
            while k >= 0:
                out.append(classes[k])
                k = classes[k]['parent']
            return out

        def base_of(k):
            return sum(c['staticSize'] for c in chain(k)[1:])

        code_handle = {k: cell(alloc(c['code'])) for k, c in classes.items()}
        thunk_handle = {}
        for k in classes:
            ch = chain(k)
            entries = sorted(((int(m), d, off) for d, c in enumerate(ch) for m, off in c['handlers'].items()))
            table_at = 8
            table_end = table_at + 8 * len(entries)
            descs_at = table_end + 8          # sentinel entry after the table
            imports_at = descs_at + 16 * len(ch)
            area = [0x200 if c['imports'] else 0 for c in ch]
            blob = bytearray(imports_at + sum(area))
            struct.pack_into('<HHH', blob, 0, table_at, len(entries), table_end)
            struct.pack_into('<HIH', blob, table_end, 0x7fff, 0, 0)
            at = imports_at
            ext_base = []
            for i, c in enumerate(ch):
                ext_base.append(at if c['imports'] else 0)
                for operand, imp in c['imports'].items():
                    operand = int(operand)
                    if imp[0] == 'r':
                        struct.pack_into('<I', blob, at + operand, STUBS + 4 * imp[1])
                    else:
                        struct.pack_into('<H', blob, at + operand, 4 + base_of(imp[1]) + imp[2])
                at += area[i]
                struct.pack_into('<I', blob, descs_at + 16 * i, code_handle[c['id']])
                struct.pack_into('<HH', blob, descs_at + 16 * i + 8, 4 + base_of(c['id']), ext_base[i])
            for j, (msg, d, off) in enumerate(entries):
                struct.pack_into('<HIH', blob, table_at + 8 * j, msg, off, descs_at + 16 * d)
            thunk_handle[k] = cell(alloc(blob))

        objtab = alloc(b'\xff' * 4 * NOBJ)
        self.data = {}
        for o in case['objects']:
            size = sum(c['staticSize'] for c in chain(o['cls']))
            st = bytearray(size)
            st[:len(o['statics'])] = o['statics']
            d = alloc(struct.pack('<I', thunk_handle[o['cls']]) + st + b'\0' * 8)
            uc.mem_write(objtab + 4 * o['index'], struct.pack('<I', cell(d)))
            self.data[o['index']] = (d + 4, size)
        uc.mem_write(G_OBJTAB, struct.pack('<I', objtab))
        uc.mem_write(G_MGR, struct.pack('<I', 0))

    def send(self, obj, msg, args, limit=2_000_000):
        uc = self.uc
        uc.mem_write(VSTACK, b'\0' * 0x10000)
        top = VSTACK_TOP - 4 * len(args)
        uc.mem_write(top, b''.join(struct.pack('<i', a) for a in args) or b'')
        uc.mem_write(G_TOP, struct.pack('<I', top))
        sp = CSTACK_TOP - 16
        uc.mem_write(sp, struct.pack('<IIII', END, obj & 0xffffffff, msg, 0xffffffff))
        uc.reg_write(UC_X86_REG_ESP, sp)
        uc.reg_write(UC_X86_REG_EBP, 0)
        self.calls = []
        self.fatal = False
        uc.ctl_flush_tb()
        try:
            uc.emu_start(CORE, END, count=limit)
        except UcError as e:
            return {'fault': str(e)}
        if self.fatal:
            return {'fault': 'fatal'}
        if uc.reg_read(UC_X86_REG_EIP) != END:
            return {'fault': 'no return'}
        v = uc.reg_read(UC_X86_REG_EAX)
        return {'ret': v - (1 << 32) if v & 0x80000000 else v}

    def statics(self):
        return {i: bytes(self.uc.mem_read(at, n)) for i, (at, n) in self.data.items()}
