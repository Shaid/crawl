"""Loader for the retail DOS `EOB.EXE` (Borland C++ large model with VROOMM overlays).

Own analysis of the MZ file (docs/eotb/remake-plan.md section 1):
  load module  = file[hdr .. img]; MZ relocations add the load segment.
  overlay data = the `FBOV` block behind the load module (16-byte header: magic, size, ...).
  stub segment = one per overlay unit, in the load module: `CD 3F`, memptr, u32 file offset (from FBOV + 16),
                 u16 code size, u16 fixup bytes, u16 entry count, padded to 32 bytes; then 5-byte entries `CD 3F <ofs> 00`.
  fixups       = u16 offsets into the unit's code, stored behind it; each word is a byte offset into the segment table
                 (index * 8), not a segment.
For the oracle every unit is placed at a fixed segment of its own and each stub entry becomes `JMP FAR unit:ofs`, so the overlay manager never runs.
No retail bytes are stored here: everything is read from the user's file."""
import struct, os

HERE = os.path.dirname(os.path.abspath(__file__))
EXE_PATH = os.environ.get('EOB_EXE', os.path.join(HERE, '..', '..', '..', 'data', 'eotb', 'dosvga', 'EOB.EXE'))
LOAD_SEG = 0x1000
OVL_SEG = 0x6000           # overlay units are laid out from here, paragraph aligned

class Exe:
    def __init__(self, path=EXE_PATH, load=LOAD_SEG):
        d = open(path, 'rb').read()
        h = struct.unpack('<14H', d[:28])
        last, pages, nrel, hdr, relofs = h[1], h[2], h[3], h[4], h[12]
        img_end = (pages - 1) * 512 + (last or 512)
        hs = hdr * 16
        self.load = load
        self.image = bytearray(d[hs:img_end])
        self.relocs = []
        for i in range(nrel):
            off, seg = struct.unpack('<HH', d[relofs + 4 * i:relofs + 4 * i + 4])
            lin = seg * 16 + off
            self.relocs.append(lin)
            v = struct.unpack_from('<H', self.image, lin)[0]
            struct.pack_into('<H', self.image, lin, (v + load) & 0xffff)
        self.segtab = self._segment_table()
        fb = img_end
        while d[fb:fb + 4] != b'FBOV':
            fb += 1
        base = fb + 16
        self.units = []   # dict(stub=seg (relative), seg=absolute unit segment, code=bytearray, entries=[(stub_ofs, unit_ofs)])
        next_seg = OVL_SEG
        for off in range(0, len(self.image) - 32, 16):
            if self.image[off:off + 2] != b'\xcd\x3f':
                continue
            _, fileofs, code_size, fix_size, nent, _ = struct.unpack_from('<HIHHHH', self.image, off + 2)
            if not nent or nent > 200 or fileofs > len(d) or self.image[off + 16:off + 32] != bytes(16):
                continue
            code = bytearray(d[base + fileofs:base + fileofs + code_size])
            fx = base + fileofs + code_size
            fixups = []
            for i in range(fix_size // 2):
                o = struct.unpack_from('<H', d, fx + 2 * i)[0]
                fixups.append(o)
                v = struct.unpack_from('<H', code, o)[0]
                assert v % 8 == 0 and v // 8 < len(self.segtab), 'overlay fixup is not a segment-table index'
                struct.pack_into('<H', code, o, self.segtab[v // 8])
            entries = []
            for i in range(nent):
                e = off + 32 + 5 * i
                assert self.image[e:e + 2] == b'\xcd\x3f'
                target = struct.unpack_from('<H', self.image, e + 2)[0]
                entries.append((32 + 5 * i, target))
                struct.pack_into('<BHH', self.image, e, 0xEA, target, next_seg)
            self.units.append(dict(stub=off // 16, seg=next_seg, code=code, fixups=fixups, file=base + fileofs, entries=entries))
            next_seg += (code_size + 15) // 16 + 1

    def _segment_table(self):
        """Borland __SEGTABLE__: 8-byte records {segment (relocated), max ofs, flags, min ofs}. Found as the run of
        8-spaced MZ relocations naming the most distinct segments."""
        rs = set(self.relocs)
        best = (0, 0, 0)
        for a in rs:
            if a - 8 in rs:
                continue
            n = 0
            while a + 8 * n in rs:
                n += 1
            if n < 20:
                continue
            distinct = len({struct.unpack_from('<H', self.image, a + 8 * k)[0] for k in range(n)})
            if distinct > best[0]:
                best = (distinct, a, n)
        _, a, n = best
        return [struct.unpack_from('<H', self.image, a + 8 * k)[0] for k in range(n)]

    def resolve(self, seg, ofs):
        """absolute seg:ofs -> (absolute seg, ofs) of the real code, following a stub entry"""
        rel = seg - self.load
        for u in self.units:
            if rel == u['stub']:
                for so, target in u['entries']:
                    if so == ofs:
                        return u['seg'], target
        return seg, ofs

    def blocks(self):
        """(linear address, bytes) of everything that goes into the machine"""
        yield self.load * 16, bytes(self.image)
        for u in self.units:
            yield u['seg'] * 16, bytes(u['code'])

    def file_offset(self, seg, ofs):
        for u in self.units:
            if u['seg'] == seg:
                return u['file'] + ofs
        return None
