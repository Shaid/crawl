"""Load the user's `zombi` executable (AmigaOS hunks) at fixed bases, relocations applied.

Hunk n is placed at 0x100000 + n * 0x10000; hunk 0 is code, hunk 4 the data hunk that A4 points at.
"""
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
EXE = ROOT / 'data/zombi/amiga/data/zombi'


def load(path=EXE):
    raw = path.read_bytes()
    p = 0

    def long():
        nonlocal p
        v = struct.unpack('>I', raw[p:p + 4])[0]
        p += 4
        return v

    if long() != 0x3F3 or long() != 0:
        raise ValueError('not a hunk executable')
    count = long()
    long()
    long()
    sizes = [(long() & 0x3FFFFFFF) * 4 for _ in range(count)]
    hunks, cur = [], None
    while p < len(raw):
        kind = long() & 0x3FFFFFFF
        if kind in (0x3E9, 0x3EA):
            n = long() * 4
            cur = dict(data=bytearray(raw[p:p + n]), rel=[])
            p += n
        elif kind == 0x3EB:
            long()
            cur = dict(data=bytearray(), rel=[])
        elif kind == 0x3EC:
            while True:
                n = long()
                if not n:
                    break
                target = long()
                for _ in range(n):
                    cur['rel'].append((long(), target))
        elif kind == 0x3F0:  # symbols: skipped
            while True:
                n = long()
                if not n:
                    break
                p += n * 4 + 4
        elif kind == 0x3F2:
            hunks.append(cur)
            cur = None
        else:
            raise ValueError(f'hunk type {kind:#x}')
    bases = [0x100000 + i * 0x10000 for i in range(len(hunks))]
    out = []
    for i, h in enumerate(hunks):
        d = h['data']
        d.extend(bytes(sizes[i] - len(d)))
        for off, target in h['rel']:
            v = (struct.unpack('>I', d[off:off + 4])[0] + bases[target]) & 0xFFFFFFFF
            d[off:off + 4] = struct.pack('>I', v)
        out.append((bases[i], bytes(d)))
    return out
