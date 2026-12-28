"""AmigaDOS program file -> one relocated memory image. Every hunk starts at the next multiple of 0x100."""
import struct

BASE = 0x100000


def image(path):
    b = open(path, 'rb').read()
    long = lambda p: struct.unpack_from('>I', b, p)[0]
    assert long(0) == 0x3F3 and long(4) == 0
    count = long(8)
    sizes = [(long(20 + 4 * i) & 0x3FFFFFFF) * 4 for i in range(count)]
    p, hunks = 20 + 4 * count, []
    while p < len(b):
        kind = long(p) & 0x3FFFFFFF
        if kind in (0x3E9, 0x3EA):  # code, data
            size = long(p + 4) * 4
            hunks.append((bytearray(b[p + 8:p + 8 + size]), {}))
            p += 8 + size
        elif kind == 0x3EB:  # bss
            hunks.append((bytearray(), {}))
            p += 8
        elif kind == 0x3EC:  # relocations
            p += 4
            while long(p):
                n, target = long(p), long(p + 4)
                hunks[-1][1].setdefault(target, []).extend(struct.unpack_from('>%dI' % n, b, p + 8))
                p += 8 + 4 * n
            p += 4
        elif kind == 0x3F2:  # end
            p += 4
        elif kind == 0x3F0:  # symbols
            p += 4
            while long(p):
                p += 8 + 4 * long(p)
            p += 4
        else:
            raise ValueError('hunk %x at %x' % (kind, p))
    bases, at = [], BASE
    for size in sizes:
        bases.append(at)
        at += (size + 0xFF) & ~0xFF
    memory = bytearray(at - BASE)
    for (data, relocations), base in zip(hunks, bases):
        for target, offsets in relocations.items():
            for o in offsets:
                struct.pack_into('>I', data, o, (long_of(data, o) + bases[target]) & 0xFFFFFFFF)
        memory[base - BASE:base - BASE + len(data)] = data
    return bytes(memory)


def long_of(data, at):
    return struct.unpack_from('>I', data, at)[0]
