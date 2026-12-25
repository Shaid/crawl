"""Unicorn oracle for the LCW decompressor of the retail DOS `EOB.EXE` -> vectors for tools/eotb/lcw.ts.

The routine is root code at segment 1d9a, offset 0x13 (relative to the load module):
  far unpack(source far pointer, destination far pointer, size) -> ax = bytes written
Source and destination are cleared before every run, so a read outside the stream or the output gives 0.

  PY=../../mm2/rules_oracle/.venv/bin/python
  $PY lcw.py synth                       random streams (no byte of any game file) -> vectors/lcw-synth.json.gz
  $PY lcw.py files NAME DIR [DIR ...]    every compressed file below the DIRs (PAK entries too) as hashes only
                                         -> vectors/lcw-files-NAME.json.gz
"""
import gzip, hashlib, json, os, random, struct, sys
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
from unicorn.x86_const import *

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, os.path.join(HERE, '..', 'rules_oracle'))
from exe import Exe

X = Exe()
SEG, OFS = X.load + 0x1d9a, 0x13
SRC, DST, STACK, SENTSEG = 0x8000, 0x9000, 0xa000, 0xb000


class Oracle:
    def __init__(self):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in X.blocks():
            uc.mem_write(base, b)

    def run(self, src, size):
        uc = self.uc
        assert len(src) <= 0x10000 and 0 <= size <= 0xffff
        uc.mem_write(SRC * 16, bytes(src).ljust(0x10000, b'\0'))
        uc.mem_write(DST * 16, bytes(0x10000))
        sp = 0xfff0
        frame = struct.pack('<7H', 0, SENTSEG, 0, SRC, 0, DST, size)
        sp -= len(frame)
        uc.mem_write(STACK * 16 + sp, frame)
        for reg, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_CS, SEG),
                       (UC_X86_REG_DS, SRC), (UC_X86_REG_ES, DST), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, v)
        uc.emu_start(SEG * 16 + OFS, SENTSEG * 16, count=20_000_000)
        assert uc.reg_read(UC_X86_REG_CS) == SENTSEG, 'routine did not return'
        n = uc.reg_read(UC_X86_REG_AX)
        return bytes(uc.mem_read(DST * 16, n))


def synth_stream(rng):
    """A random stream. Offsets are mostly inside the output so far, sometimes not; some streams are cut short."""
    out = bytearray()
    length = 0
    kinds = ['lit', 'rel', 'abs', 'fill', 'long']
    for _ in range(rng.randint(1, 14)):
        k = rng.choice(kinds)
        wild = rng.random() < 0.06
        if k == 'lit':
            n = rng.choice([1, 2, 3, rng.randint(1, 63), 63])
            out.append(0x80 | n)
            out += bytes(rng.randrange(256) for _ in range(n))
        elif k == 'rel':
            n = rng.randint(3, 10)
            back = rng.randint(length + 1, length + 40) if wild else rng.randint(0 if wild else 1, max(1, min(length, 4095)))
            if rng.random() < 0.03:
                back = 0
            out.append(((n - 3) << 4) | (back >> 8 & 15))
            out.append(back & 255)
        else:
            pos = rng.randint(length, length + 40) if wild else rng.randint(0, max(0, length - 1))
            if k == 'abs':
                n = rng.choice([3, 4, rng.randint(3, 64)])
                n = min(n, 0x3d + 3)
                out.append(0xc0 | (n - 3))
                out += struct.pack('<H', pos)
            elif k == 'fill':
                n = rng.choice([0, 1, 5, rng.randint(1, 400)])
                out += struct.pack('<BHB', 0xfe, n, rng.randrange(256))
            else:
                n = rng.choice([0, 1, 70, rng.randint(1, 400)])
                out += struct.pack('<BHH', 0xff, n, pos)
        length += n
    if rng.random() < 0.85:
        out.append(0x80)
    if rng.random() < 0.08 and len(out) > 2:
        del out[-rng.randint(1, 3):]
    if rng.random() < 0.1:
        out += bytes(rng.randrange(256) for _ in range(3))
    r = rng.random()
    size = length if r < 0.45 else rng.randint(0, length) if r < 0.75 else length + rng.randint(1, 50)
    return bytes(out), size


def dump(name, obj):
    path = os.path.join(HERE, 'vectors', name)
    with open(path, 'wb') as f:
        f.write(gzip.compress(json.dumps(obj, separators=(',', ':')).encode(), mtime=0))
    print(path, os.path.getsize(path), 'bytes')


def pak_entries(d):
    """Westwood PAK: u32 offset, then (name NUL, u32 next offset) ...; None if this is not a PAK."""
    if len(d) < 8:
        return None
    start = first = struct.unpack_from('<I', d, 0)[0]
    pos, out = 4, []
    while pos < len(d):
        if start < pos or start > len(d):
            return None
        e = d.find(b'\0', pos)
        name = d[pos:e].decode('latin-1')
        pos = e + 1
        if not name:
            break
        end = struct.unpack_from('<I', d, pos)[0]
        pos += 4
        if not end or pos == first:
            end = len(d)
        if end != start:
            out.append((name.upper(), start, end))
        if end == len(d):
            break
        start = end
    return out


def body_of(d):
    """(body offset, unpacked size) of a file with the 10-byte compressed header, method 4; else None."""
    if len(d) < 11:
        return None
    total, method, size, pal = struct.unpack_from('<HHIH', d, 0)
    if method != 4 or 10 + pal >= len(d) or not 0 < size <= 0xffff or total not in (len(d) & 0xffff, (len(d) - 2) & 0xffff):
        return None
    return 10 + pal, size


def files(name, dirs):
    o = Oracle()
    vectors, skipped = [], []
    for top in dirs:
        for folder, subdirs, names in os.walk(top):
            subdirs.sort()
            for fn in sorted(names):
                path = os.path.join(folder, fn)
                d = open(path, 'rb').read()
                rel = os.path.relpath(os.path.abspath(path), ROOT)
                items = [(None, 0, d)]
                if fn.upper().endswith('.PAK'):
                    items = [(n, a, d[a:b]) for n, a, b in pak_entries(d) or []]
                for entry, at, blob in items:
                    hit = body_of(blob)
                    if not hit:
                        if len(blob) >= 10 and struct.unpack_from('<H', blob, 2)[0] == 4:
                            skipped.append((rel, entry, len(blob), struct.unpack_from('<HHIH', blob, 0)))
                        continue
                    out = o.run(blob[hit[0]:], hit[1])
                    vectors.append(dict(file=rel, entry=entry, body=hit[0], size=hit[1], length=len(out),
                                        sha=hashlib.sha256(out).hexdigest()))
    print(len(vectors), 'compressed bodies;', sum(v['length'] != v['size'] for v in vectors), 'shorter than declared;',
          sum(v['length'] for v in vectors), 'bytes out')
    for s in skipped[:10]:
        print('  method word 4 but not this header:', s)
    print(len(skipped), 'such')
    dump(f'lcw-files-{name}.json.gz', vectors)


def synth():
    o = Oracle()
    rng = random.Random(1991)
    vectors = []
    for _ in range(1500):
        src, size = synth_stream(rng)
        vectors.append([src.hex(), size, o.run(src, size).hex()])
    dump('lcw-synth.json.gz', vectors)


if __name__ == '__main__':
    if sys.argv[1] == 'synth':
        synth()
    else:
        files(sys.argv[2], sys.argv[3:])
