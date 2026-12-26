"""Vectors for `../remake/chargen.ts`: the character maker's rules as CHARGEN/CHGEN.EXE runs them, on made-up tables in
a blank data segment, so that no byte of the program's data reaches a vector. The program's code runs; the menu, file
and screen routines are stubs. The overlay loader is tools/eotb/rules_oracle/exe.py (read, not changed).

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/chargen_oracle/chargen.py
"""
import gzip
import json
import os
import random
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'eotb' / 'rules_oracle'))
import exe  # noqa: E402
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE  # noqa: E402
from unicorn.x86_const import *  # noqa: E402,F403

STACK, SENT = 0x9000, (0x8000, 0)
REC, RECORDS, ITEMS_AT, TYPES = 0x159, 0x5912, 0x3527, 0x311b
XP, GEAR = 0x7000, 0x7800       # where the made-up experience tables and gear packages lie (in the data segment)
MENU, OPEN, WRITE, CLOSE = 0x1b9b1, 0x1dd8d, 0x1e264, 0x1e08c
SCREEN = (0x23125, 0x1827b)


class Machine:
    def __init__(self):
        self.x = exe.Exe(str(ROOT / 'data' / 'eotb3' / 'dosvga' / 'CHARGEN' / 'CHGEN.EXE'))
        self.ds = struct.unpack_from('<H', self.x.image, 1)[0]
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in self.x.blocks():
            uc.mem_write(base, b)
        base = self.ds * 16
        uc.hook_add(UC_HOOK_MEM_WRITE, lambda u, a, addr, size, v, d: self.written.update(range(addr - base, addr - base + size)), begin=base, end=base + 0xffff)
        self.menu, self.files = None, []
        for a in (MENU, OPEN, WRITE, CLOSE) + SCREEN:
            uc.hook_add(UC_HOOK_CODE, self._stub, None, a, a)

    def _stub(self, uc, addr, size, _):
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        ip, cs, *a = struct.unpack('<8H', uc.mem_read(sp, 16))
        ax, dx = 0, 0
        if addr == MENU:                      # the menu: its count and the mask of lines shown
            self.menu = [a[0], a[1] | a[2] << 16]
            uc.emu_stop()
            return
        if addr == OPEN:
            ax = 2
        if addr == WRITE:                     # handle, far pointer, long length
            off, seg, lo, hi = a[1], a[2], a[3], a[4]
            self.files.append(bytes(uc.mem_read(seg * 16 + off, lo | hi << 16)))
            ax, dx = lo, hi
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, dx)
        uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def seg_of(self, linear):
        for u in self.x.units:
            if u['seg'] * 16 <= linear < u['seg'] * 16 + len(u['code']):
                return u['seg']
        return max(s for s in set(self.x.segtab) if s * 16 <= linear)

    def reset(self, pokes):
        self.uc.mem_write(self.ds * 16, bytes(0x10000))
        for o, h in pokes:
            self.uc.mem_write(self.ds * 16 + o, bytes.fromhex(h))
        self.written, self.menu, self.files = set(), None, []

    def run(self, linear, args=()):
        uc = self.uc
        seg = self.seg_of(linear)
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *[a & 0xffff for a in args]))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(linear, SENT[0] * 16 + SENT[1], count=2_000_000)
        assert self.menu or (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1], 'no return from %x' % linear
        return uc.reg_read(UC_X86_REG_AX)

    def writes(self):
        mem = self.uc.mem_read(self.ds * 16, 0x10000)
        out = []
        for o in sorted(self.written):
            if out and out[-1][0] + len(out[-1][1]) // 2 == o:
                out[-1][1] += '%02x' % mem[o]
            else:
                out.append([o, '%02x' % mem[o]])
        return out


def words(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])


def poke(o, b):
    return [o, bytes(b).hex()]


def tables(r, ds):
    """every table the rules read, made up"""
    die = []
    for _ in range(15):
        row = [r.randrange(6), r.choice([0xff, 0xff, r.randrange(6)]), 0xff]
        if row[1] != 0xff and r.random() < 0.4:
            row[2] = r.randrange(6)
        die += row
    p = [poke(0x186, [x for i in range(15) for x in (r.randint(1, 9), 0 if die[3 * i + 1] == 0xff else r.randint(1, 12),
                                                     0 if die[3 * i + 2] == 0xff else r.randint(1, 12), 1)]),
         poke(0x16a0, die),
         poke(0x252, words(*[r.randint(3, 13) for _ in range(90)])), poke(0x1c2, words(*[r.randint(3, 11) for _ in range(36)])),
         poke(0x20a, words(*[r.choice([17, 18, 18, 19, 16]) for _ in range(36)])),
         poke(0x13e, words(*[r.choice([0, 0, 1, 2, -1, -2]) for _ in range(36)])),
         poke(0x877, [r.choice([0, 0, 1]) for _ in range(16)]),
         poke(0x1726, words(*[r.randint(-4, 4) for _ in range(32)])),
         poke(0x1757, [r.choice([0, 1, 2, 3, 4, -1, -2]) & 255 for _ in range(30)]),
         poke(0x93a, [r.randrange(64) for _ in range(16)]),
         poke(0x15d8, [r.choice([4, 6, 8, 10]) for _ in range(6)]),
         poke(0x15de, [r.choice([3, 8, 10]) for _ in range(6)]),
         poke(0x15e4, [r.randint(1, 3) for _ in range(6)]),
         poke(0x868, [r.randint(1, 3) for _ in range(16)])]
    xp = b''.join(struct.pack('<I', r.getrandbits(24)) for _ in range(6 * 16))
    p.append(poke(XP, xp))
    p.append(poke(0x1888, b''.join(words(XP + 64 * i, ds) for i in range(6))))
    return p


def roll_case(r, ds):
    ch = r.randrange(6)
    o = RECORDS + REC * ch
    return ch, tables(r, ds) + [poke(0x6168, words(ch)), poke(0x1ca6, struct.pack('<I', r.getrandbits(32))),
                                poke(o + 0x21, [r.randrange(12), r.randrange(15)])]


def gear_case(r, ds):
    p = tables(r, ds) + [poke(0x1ca6, struct.pack('<I', r.getrandbits(32))), poke(0x600, [17, 0, 1, 18] if r.random() < 0.5 else r.sample(range(20), 4))]
    for c in range(4):
        rec = bytearray(REC)
        rec[2] = 65
        rec[0x21], rec[0x22] = r.randrange(12), r.randrange(15)
        for k in (0xd, 0xf, 0x11, 0x13, 0x15, 0x17, 0x19):
            rec[k], rec[k + 1] = r.randint(3, 18), r.randint(3, 18)
        rec[0x1b:0x1f] = words(r.randint(1, 90), r.randint(1, 90))
        for s in (0, 1, 2, 17, 25, 26):
            if r.random() < 0.15:
                rec[0xdd + 2 * s] = r.randrange(1, 99)
        p.append(poke(RECORDS + REC * c, rec))
    for i in range(4):                        # four packages of two (prototype, value, slot)
        at = GEAR + 0x80 * i
        n = r.randint(1, 3)
        body = bytes([n, r.randrange(256)])
        for _ in range(n):
            for k in range(2):
                body += words(-1 if k and r.random() < 0.3 else r.randint(1, 40), r.choice([-1, 0, 1, 4]), r.choice([0, 1, 2, 3, 16]))
        p += [poke(at, body), poke(0x496 + 4 * i, words(at, ds))]
    p.append(poke(0x4a6, words(*[r.randrange(4) for _ in range(15)])))
    used = {10, 0x18, 7, 0x15, 0x1b, 8, 0x14, 6, 0x5d, 3, 4, 5, 0x16, 0x1a, 0x22}
    items = bytearray()
    for i in range(600):
        if 0 < i < 100 and (i in used or r.random() < 0.9):
            items += bytes([r.randrange(4), r.randrange(4), r.choice([0, 1]), r.randrange(8), r.choice([r.randrange(8), 0x1b, 0x39]), 0]) + words(0xfffe, 0, 0) + bytes([0, r.choice([0, 1, 2])])
        else:
            items += bytes(6) + b'\xff\xff' + bytes(6)
    p.append(poke(ITEMS_AT, items))
    for t in (0, 1, 2, 3, 4, 5, 6, 7, 0x1b, 0x39):
        p.append(poke(TYPES + 16 * t, [r.choice([0, 1, 3, 250]), r.randrange(64), r.choice([0, 1, 2]), 0, 0, 0, 0, 0, 0, 0, r.choice([0, 0, 1, 3, 4, 0x81, 9]), 0]))
    return p


def menu_case(r, kind):
    p = [poke(0x30e, struct.pack('<6I', *[r.randrange(1 << 15) for _ in range(6)])),
         poke(0x326, struct.pack('<15I', *[r.randrange(1 << 9) for _ in range(15)]))]
    for c in range(4):
        o = RECORDS + REC * c
        p += [poke(o + 2, [r.choice([0, 65])]), poke(o + 0x22, [r.choice([2, r.randrange(15)]), r.randrange(9)])]
    return p, r.randrange(12) if kind == 'classes' else r.randrange(15)


def main():
    m = Machine()
    r = random.Random('eotb3 chargen')
    ds = m.ds
    out = dict(seg=ds, roll=[], gear=[], menus=[], bounds=[], files=[])
    for _ in range(300):
        ch, p = roll_case(r, ds)
        m.reset(p)
        m.run(0x61bcd, [ch])
        out['roll'].append(dict(ch=ch, pokes=p, writes=m.writes()))
    for _ in range(120):
        p = gear_case(r, ds)
        m.reset(p)
        for at in (0x629cc, 0x62cb4, 0x62d14):
            m.run(at)
        out['gear'].append(dict(pokes=p, writes=m.writes()))
    for _ in range(200):
        kind = r.choice(['classes', 'alignments'])
        p, arg = menu_case(r, kind)
        m.reset(p)
        m.run(0x62037 if kind == 'classes' else 0x6220e, [arg])
        out['menus'].append(dict(kind=kind, arg=arg, pokes=p, menu=m.menu))
    p = tables(r, ds)
    m.reset(p)
    calls = []
    for _ in range(600):
        cls, con = r.randrange(15), r.randrange(3, 19)
        levels = [r.randrange(14) for _ in range(3)]
        most = r.random() < 0.5
        calls.append([cls, con, levels, most, m.run(0x1b3a3 if most else 0x1b45e, [cls, con, *levels])])
    out['bounds'] = dict(pokes=p, calls=calls)
    for _ in range(12):
        p = [poke(o, bytes(r.randrange(256) for _ in range(n))) for o, n in ((0x62e, 20), (RECORDS, REC * 6), (0x58b6, 0x5c), (ITEMS_AT, 200))]
        m.reset(p)
        m.run(0x636ed)
        out['files'].append(dict(pokes=p, lengths=[len(f) for f in m.files], data=b''.join(m.files[:4]).hex()))
    path = HERE / 'vectors' / 'chargen.json.gz'
    path.parent.mkdir(exist_ok=True)
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print({k: len(out[k]) for k in ('roll', 'gear', 'menus', 'files')}, len(calls), 'bounds;', out['files'][0]['lengths'], os.path.getsize(path), 'bytes')


main()
