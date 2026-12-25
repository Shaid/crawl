"""The sound call 0x3B82E with the sample player 0x50126, run whole: the
requests made of audio.device. The library is made up (vectors in full) or the
user's Sounds.glb (hashes only). Writes vectors/sound.json.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/sound.py
"""
import hashlib
import json
import random
import struct
import sys
from pathlib import Path

from unicorn import UC_HOOK_MEM_WRITE

sys.path.insert(0, str(Path(__file__).parent))
from gsf import ROOT, SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/sound.json'
LIB, BUF, REQ0, REQ1 = SYN, SYN + 0x20000, SYN + 0x30000, SYN + 0x30100
WAVES = [SYN + 0x31000, SYN + 0x31100, SYN + 0x31200]
CUSTOM = 0xDFF000


class Sound:
    def __init__(self):
        g = self.g = Gsf()
        self.out = []
        g.uc.mem_map(CUSTOM, 0x1000)

        def wait():
            g.calls.pop()
            return 0

        def waited():
            _, req = g.calls.pop()
            if req == REQ0:
                self.out.append(['wait'])
            return 0

        def begin():
            _, req = g.calls.pop()
            data, length = g.r32(req + 0x22), g.r32(req + 0x26)
            assert data == BUF
            self.out.append(['write', 0 if req == REQ0 else 1, length, g.r16(req + 0x2A), g.r16(req + 0x2C), g.r16(req + 0x2E)])
            return 0

        g.stub_at(0x522F0, 'wait', 'l', ret=waited)
        g.stub_at(0x51E2E, 'begin', 'l', ret=begin)
        g.stub_at(0x46DFC, 'break', ret=wait)

        def pause():
            _, n = g.calls.pop()
            self.out.append(['pause', n * 7])
            return 0

        g.stub_at(0x46EA0, 'pause', 'w', ret=pause)
        # the voices' registers: where the wave is, its words, period and volume
        g.uc.hook_add(UC_HOOK_MEM_WRITE, self.register, begin=CUSTOM + 0xA0, end=CUSTOM + 0xDF)
        # the copy to chip memory is the game's own; what it copies is noted
        g.uc.hook_add(1 << 2, self.copied, begin=0x4E0BE, end=0x4E0BE)
        # the voices switched off (0x4FD3E writes DMACON last)
        g.uc.hook_add(UC_HOOK_MEM_WRITE, lambda uc, access, address, size, value, user: self.voices(value), begin=CUSTOM + 0x96, end=CUSTOM + 0x97)
        self.regs = {}

    def copied(self, uc, address, size, user):
        g = self.g
        sp = uc.reg_read(__import__('unicorn').m68k_const.UC_M68K_REG_A7)
        src, dst, n = g.r32(sp + 4), g.r32(sp + 8), g.r16(sp + 12)
        if dst == BUF:
            self.copy = (src, n)
            self.out.append(['copy', n])

    def register(self, uc, access, address, size, value, user):
        at = address - CUSTOM - 0xA0
        self.regs.setdefault(at >> 4, {})[at & 15] = value

    def voices(self, value):
        """a write of DMACON: voices started (bit 15) or stopped"""
        if not value & 0x8000:
            if value == 0x0F:
                self.out.append(['silence'])
            else:
                self.out.append(['off', value.bit_length() - 1])
            return
        v = (value & 0x0F).bit_length() - 1
        r = self.regs[v]
        self.out.append(['tone', v, WAVES.index(r[0]), r[6], r[8], r[4]])

    def reset(self, lib):
        g = self.g
        g.w(LIB, lib)
        g.w32(g.a4 - 0x30B6, LIB)
        g.w32(g.a4 - 0x2A38, BUF)
        g.w32(g.a4 - 0x45BE, REQ0)
        g.w32(g.a4 - 0x45B6, REQ1)
        g.w8(g.a4 - 0x2A4C, 1)
        g.w8(g.a4 - 0x459E, 0)
        for off, at in zip((0x2A3E, 0x2A42, 0x2A46), WAVES):
            g.w32(g.a4 - off, at)

    def call(self, n):
        g = self.g
        self.out, self.copy = [], None
        g.call(0x3B82E, ('w', n), count=20_000_000)
        out = self.out
        for row in out:
            if row[0] == 'copy':
                src, length = self.copy
                row.append(hashlib.sha1(g.r(BUF, length)).hexdigest())
                assert g.r(BUF, length) == g.r(src, length)
        return {'n': n, 'out': out, 'on': g.r(g.a4 - 0x2A4C, 1)[0] != 0, 'busy': g.r(g.a4 - 0x459E, 1)[0] != 0}


def library(rows):
    head = 16 + 4 * (len(rows) + 1)
    blobs, offsets = b'', []
    for rate, data in rows:
        offsets.append(head + len(blobs))
        blobs += struct.pack('>HI', rate, len(data)) + data
        if len(blobs) & 1:
            blobs += b'\0'
    offsets.append(head + len(blobs))
    return b'GLIB' + struct.pack('>IHH', head + len(blobs), len(rows), 0) + b'DIG8' + b''.join(struct.pack('>I', o) for o in offsets) + blobs


def main():
    s = Sound()
    r = random.Random(3)
    out = {'synthetic': [], 'tones': [], 'retail': None, 'tune': None}
    s.reset(library([(8000, b'\0')] * 11))
    for case in range(600):
        voice = r.choice([0, 1, 2, 3, r.randrange(-3, 8)])
        period = r.choice([0, 1, 0x176, 0x177, 0x2ED, 0x2EE, 0xFFFF, r.randrange(0x10000), r.randrange(0x1000)])
        volume = r.choice([0, 1, 7, 8, 0x3F, 0x7F, r.randrange(0, 0x80)])
        on = case % 50 != 7
        s.g.w8(s.g.a4 - 0x2A4C, on)
        s.out, s.regs = [], {}
        s.g.call(0x4FDA0, ('w', voice), ('w', period), ('w', volume))
        out['tones'].append({'on': on, 'in': [voice, period, volume], 'out': s.out})
    for case in range(60):
        rows = [(r.choice([4000, 7418, 8000, 11025, 16000, 22050, r.randrange(2000, 30000)]), bytes(r.randrange(256) for _ in range(r.randrange(1, 40))))
                for _ in range(11)]
        if case == 0:
            rows[3] = (8000, bytes((i * 7 + i // 256) & 255 for i in range(0x8100)))
        lib = library(rows)
        s.reset(lib)
        seq = [r.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 255, 19, 40]) for _ in range(30)]
        if case == 0:
            seq[0] = 5
        out['synthetic'].append({'samples': [[rate, data.hex() if len(data) < 100 else len(data)] for rate, data in rows],
                                 'lib': lib.hex() if len(lib) < 2000 else None, 'calls': [s.call(n) for n in seq]})
    glb = ROOT / 'data/ssi/GatewayToSavageFrontier/data/DiskA/Sounds.glb'
    if glb.exists():
        s.reset(glb.read_bytes())
        calls = [s.call(n) for n in [*range(2, 13), 12, 2]]
        out['retail'] = hashlib.sha1(json.dumps(calls, separators=(',', ':')).encode()).hexdigest()
        s.reset(glb.read_bytes())
        out['tune'] = hashlib.sha1(json.dumps(s.call(14), separators=(',', ':')).encode()).hexdigest()
    OUT.write_text(json.dumps(out, separators=(',', ':')))
    print(len(out['synthetic']), 'synthetic cases; retail', bool(out['retail']), OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
