"""Amiga hunk loader: code, data and bss hunks laid out contiguously from `base`, relocations applied."""
import struct


def load(path, base=0x1000):
    d = open(path, "rb").read()
    p = 0

    def u32():
        nonlocal p
        v = struct.unpack(">I", d[p:p + 4])[0]
        p += 4
        return v

    assert u32() == 0x3F3
    while u32():
        pass
    n = u32()
    u32()
    u32()
    sizes = [(u32() & 0x3FFFFFFF) * 4 for _ in range(n)]
    bases, a = [], base
    for s in sizes:
        bases.append(a)
        a += s
    img = bytearray(a - base)
    kinds, relocs = [], []
    i = 0
    while i < n:
        t = u32() & 0x3FFFFFFF
        if t in (0x3E9, 0x3EA):
            ln = u32() * 4
            img[bases[i] - base:bases[i] - base + ln] = d[p:p + ln]
            p += ln
            kinds.append(t)
        elif t == 0x3EB:
            u32()
            kinds.append(t)
        elif t == 0x3EC:
            while True:
                c = u32()
                if not c:
                    break
                h = u32()
                for _ in range(c):
                    relocs.append((i, u32(), h))
        elif t == 0x3F2:
            i += 1
        elif t == 0x3F0:
            while True:
                c = u32()
                if not c:
                    break
                p += c * 4 + 4
        elif t == 0x3F1:
            p += u32() * 4
        else:
            raise ValueError(hex(t))
    for i, off, h in relocs:
        o = bases[i] - base + off
        v = struct.unpack(">I", img[o:o + 4])[0]
        struct.pack_into(">I", img, o, v + bases[h])
    return img, bases, sizes, kinds, relocs
