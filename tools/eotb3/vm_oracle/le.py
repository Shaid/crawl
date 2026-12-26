"""Loader for the user's INTERP.EXE (a DOS/4GW "LE" image): the two objects with
their internal fixups applied, at the addresses the file itself declares.
Test tooling only; nothing here is shipped or committed with program bytes."""
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / 'data' / 'eotb3' / 'dosvga'


class LE:
    def __init__(self, path=DATA / 'INTERP.EXE'):
        d = self.d = Path(path).read_bytes()
        le = struct.unpack_from('<I', d, 0x3c)[0]
        g = lambda o: struct.unpack_from('<I', d, le + o)[0]
        self.pagesize, npages, datapages = g(0x28), g(0x14), g(0x80)
        lastpage = g(0x2c)
        objtab, nobj = le + g(0x40), g(0x44)
        fpt, frt = le + g(0x68), le + g(0x6c)
        self.objects = []
        for k in range(nobj):
            vs, base, _fl, first, count, _ = struct.unpack_from('<6I', d, objtab + 24 * k)
            mem = bytearray((max(vs, count * self.pagesize) + 0xfff) & ~0xfff)
            for p in range(count):
                page = first + p  # 1-based logical page == physical page in this image
                n = lastpage if page == npages else self.pagesize
                off = datapages + (page - 1) * self.pagesize
                mem[p * self.pagesize:p * self.pagesize + n] = d[off:off + n]
            self.objects.append((base, vs, first, count, mem))
        self.fixups = 0
        for base, _vs, first, count, mem in self.objects:
            for p in range(count):
                page = first + p
                a, b = struct.unpack_from('<II', d, fpt + 4 * (page - 1))
                i = frt + a
                end = frt + b
                while i < end:
                    src, flags = d[i], d[i + 1]
                    i += 2
                    n = None
                    if src & 0x20:
                        n = d[i]; i += 1
                        offs = []
                    else:
                        offs = [struct.unpack_from('<h', d, i)[0]]; i += 2
                    assert flags & 3 == 0, 'only internal references are handled'
                    if flags & 0x40:
                        obj = struct.unpack_from('<H', d, i)[0]; i += 2
                    else:
                        obj = d[i]; i += 1
                    kind = src & 0x0f
                    if kind == 2:       # 16-bit selector: no target offset
                        target = 0
                    elif flags & 0x10:
                        target = struct.unpack_from('<I', d, i)[0]; i += 4
                    else:
                        target = struct.unpack_from('<H', d, i)[0]; i += 2
                    if n is not None:
                        offs = [struct.unpack_from('<h', d, i + 2 * j)[0] for j in range(n)]
                        i += 2 * n
                    value = self.objects[obj - 1][0] + target
                    for o in offs:
                        at = p * self.pagesize + o
                        if kind == 7:
                            raw = struct.pack('<I', value)
                        elif kind == 8:
                            raw = struct.pack('<i', value - (base + at + 4))
                        elif kind == 2:
                            continue
                        else:
                            raise ValueError(f'fixup kind {kind}')
                        for j, c in enumerate(raw):
                            if 0 <= at + j < len(mem):
                                mem[at + j] = c
                        self.fixups += 1
        self.entry = None

    def mem(self, addr, n):
        for base, _vs, _f, _c, m in self.objects:
            if base <= addr < base + len(m):
                return bytes(m[addr - base:addr - base + n])
        raise ValueError(hex(addr))

    def u32(self, addr):
        return struct.unpack('<I', self.mem(addr, 4))[0]

    def cstr(self, addr, limit=80):
        try:
            b = self.mem(addr, limit)
        except ValueError:
            return None
        return b.split(b'\0')[0].decode('latin1')
