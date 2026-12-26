"""Loader for the user's A32ADLIB.DLL, the Miles AIL 32-bit AdLib driver (an OS/2 "LX" image of one object): the
pages with their internal fixups applied, at the base the file declares, and the driver's table of functions.
Tooling only; no byte of the program is kept or committed."""
import struct
from pathlib import Path

DATA = Path(__file__).resolve().parents[3] / 'data' / 'eotb3' / 'dosvga'


class Driver:
    def __init__(self, path=DATA / 'A32ADLIB.DLL'):
        d = Path(path).read_bytes()
        lx = struct.unpack_from('<I', d, 0x3c)[0]
        g = lambda o: struct.unpack_from('<I', d, lx + o)[0]
        npages, pagesize, lastpage, shift, datapages = g(0x14), g(0x28), struct.unpack_from('<I', d, lx + 0x18)[0], g(0x2c), g(0x80)
        vsize, self.base, _flags, first, count, _ = struct.unpack_from('<6I', d, lx + g(0x40))
        assert g(0x44) == 1
        mem = self.mem = bytearray((max(vsize, count * pagesize) + 0xfff) & ~0xfff)
        for p in range(count):
            off, size, _f = struct.unpack_from('<IHH', d, lx + g(0x48) + 8 * (first - 1 + p))
            at = datapages + (off << shift)
            mem[p * pagesize:p * pagesize + size] = d[at:at + size]
        fpt, frt = lx + g(0x68), lx + g(0x6c)
        for p in range(count):
            a, b = struct.unpack_from('<II', d, fpt + 4 * (first - 1 + p))
            i = frt + a
            while i < frt + b:
                src, flags = d[i], d[i + 1]
                i += 2
                assert flags & 3 == 0, 'only internal references are handled'
                if src & 0x20:
                    n, i, offs = d[i], i + 1, None
                else:
                    offs, i = [struct.unpack_from('<h', d, i)[0]], i + 2
                i += 2 if flags & 0x40 else 1
                if src & 0x0f != 2:
                    size = 4 if flags & 0x10 else 2
                    target = int.from_bytes(d[i:i + size], 'little')
                    i += size
                if offs is None:
                    offs = [struct.unpack_from('<h', d, i + 2 * k)[0] for k in range(n)]
                    i += 2 * n
                for o in offs:
                    at = p * pagesize + o
                    if at < 0:
                        continue
                    if src & 0x0f == 7:
                        struct.pack_into('<I', mem, at, self.base + target)
                    elif src & 0x0f == 8:
                        struct.pack_into('<i', mem, at, self.base + target - (self.base + at + 4))
                    else:
                        raise ValueError('fixup of kind %d' % (src & 0x0f))
        # the driver's table of functions: (number, address) pairs after the copyright line, ended by -1
        i, self.functions = mem.index(0x1a) + 1, {}
        while True:
            n, a = struct.unpack_from('<iI', mem, i)
            if n < 0:
                break
            self.functions[n] = a
            i += 8
