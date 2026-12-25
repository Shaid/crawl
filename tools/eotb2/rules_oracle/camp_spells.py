"""Vectors for `../camp-spells.ts`: START.EXE's memorise, pray and scribe (overlay unit 0x6502) under Unicorn on made-up
members, items, slot tables and spell levels, driven by made-up key presses. Drawing is stubbed, messages recorded.

`python3 -I camp_spells.py` writes `vectors/camp-spells.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import exe
import script as S

UNIT = 0x6502
CHOOSE, WINDOW, SCRIBE = 0x3e4, 0x9df, 0x176c
DRAWN = (0x8de, 0x1228, 0x1627, 0x15e9)
MESSAGE = 0x14c2
RANGES = ((UNIT * 16, 0x2650), (0x1e240, 0x400), (0x1b540, 0x200))
REAL = {(0x1b54, 0x9c), (0x1b54, 0x82), (0x1e24, 0x6e9), (0x1e24, 0x1be), (0x1e24, 0x148)}

class Machine:
    def __init__(self, x, image):
        self.ds = struct.unpack_from('<H', x.image, 1)[0]
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in image:
            uc.mem_write(base, b)
        uc.mem_write(0x500, b'\xcb')                              # drawing called through pointers: just return
        for at in (0x65f2, 0x65d2, 0x657a, 0x6542):
            uc.mem_write(self.ds * 16 + at, struct.pack('<HH', 0, 0x50))
        self.data = bytes(uc.mem_read(self.ds * 16, 0x10000))
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=self.ds * 16, end=self.ds * 16 + 0xffff)
        sites = [UNIT * 16 + o for o in DRAWN + (MESSAGE,)]
        for base, n in RANGES:
            code = bytes(uc.mem_read(base, n))
            sites += [base + i for i in range(n) if code[i] == 0x9a]
        for a in sites:
            uc.hook_add(UC_HOOK_CODE, self._code, begin=a, end=a)

    def _write(self, uc, access, addr, size, value, ud):
        self.written.update(range(addr - self.ds * 16, addr - self.ds * 16 + size))

    def _word(self, k):
        uc = self.uc
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        return struct.unpack('<H', uc.mem_read(sp + 2 * k, 2))[0]

    def _code(self, uc, addr, size, ud):
        ofs = addr - UNIT * 16
        if ofs in DRAWN or ofs == MESSAGE:                        # far routines of the unit (`push cs; call`)
            ip, cs = self._word(0), self._word(1)
            if ofs == MESSAGE: self.messages.append(self._word(2))
            uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
            uc.reg_write(UC_X86_REG_CS, cs)
            uc.reg_write(UC_X86_REG_IP, ip)
            uc.reg_write(UC_X86_REG_AX, 0)
            uc.reg_write(UC_X86_REG_DX, 0)
            return
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        o, seg = struct.unpack_from('<HH', b, 1)
        if seg == 0x1000 or (seg, o) in REAL:
            return
        ax = 0
        if o == 0x4e and seg == 0x2f86:                            # the key wait
            if self.keys: ax = self.keys.pop(0)
            else:
                ax = 0x6e
                self.idle += 1
                if self.idle > 3: uc.emu_stop()
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

    def run(self, mem, entry, args, keys):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.data)
        for o, b in mem:
            uc.mem_write(self.ds * 16 + o, bytes(b))
        self.written, self.messages, self.keys, self.idle = set(), [], list(keys), 0
        uc.mem_write(S.STACK * 16 + 0xe000, struct.pack('<HH%dH' % len(args), S.SENT[1], S.SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, self.ds),
                         (UC_X86_REG_ES, self.ds), (UC_X86_REG_CS, UNIT), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        try:
            uc.emu_start(UNIT * 16 + entry, S.SENT[0] * 16 + S.SENT[1], count=2_000_000)
        except Exception as e:
            print('fault at', hex((uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP)), e, 'si', uc.reg_read(UC_X86_REG_SI))
            return None
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != S.SENT[0] * 16 + S.SENT[1]:
            return None
        m = uc.mem_read(self.ds * 16, 0x10000)
        return [[o, m[o]] for o in sorted(self.written)], uc.reg_read(UC_X86_REG_AX)

def runs(mem):
    out = []
    for o in sorted(mem):
        if out and o == out[-1][0] + len(out[-1][1]): out[-1][1].append(mem[o])
        else: out.append([o, [mem[o]]])
    return out

def case(rng):
    mem, r, pick = {}, rng.randrange, rng.choice
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    for o in range(14 * 40): w8(0x71ca + o, 0)
    for k in range(1, 40):                                        # books, scrolls, rings, anything
        at = 0x71ca + 14 * k
        w8(at + 4, pick((0x1d, 0x22, 0x22, 0x2f, 5)))
        w8(at + 13, pick((1, 1, 2, 3, 5, 9, 12, 20)) if mem[at + 4] != 0x2f else pick((1, 2)))
        w16(at + 6, r(1024))
    for i in range(32): w8(0x0bbb + i, 49)
    for base in (0x0bbb, 0x0bdc):                                 # made-up levels, one byte a spell
        for i in range(32): w8(base + i, pick((1, 1, 2, 3, 4, 5, 6, 8)))
        w8(base + 32, 0)
    for base, rows in ((0x0c05, 16), (0x0c8d, 8), (0x0ccd, 16), (0x0d55, 16)):
        for i in range(rows * 8): w8(base + i, pick((0, 1, 1, 2, 3)) if base != 0x0c8d else pick((0, 0, 1)))
    for k in range(16): w8(0x1f9a + k, pick((2, 4, 6, 1, 0x14, 0x12, 0)))
    for k in range(48): w8(0x3262 + k, pick((1, 2, 4, 0, 0xff)))
    for c in range(6):
        at = 0xe608 + 0x159 * c
        for i in range(0x159): w8(at + i, 0)
        w8(at + 1, pick((1, 1, 1, 1, 0, 3, 9)))
        w16(at + 0x1b, pick((30, 30, 30, 0, -3)) & 0xffff)
        w8(at + 0x13, r(3, 19))
        w8(at + 0x22, r(12))
        w8(at + 0x25, pick((100, 100, 100, 0)))
        for k in range(3): w8(at + 0x26 + k, r(1, 15))
        for i in range(4): w8(at + 0xd9 + i, r(256))
        for i in range(r(0, 9)):
            w8(at + pick((0x39, 0x89)) + r(80), pick((1, 2, 3, 5, 9, -1, -2, -3, -7, -12, 29, 20, -20)))
        for s in (2, 3, 4, 9, 25, 26):
            if r(2): w16(at + 0xdd + 2 * s, r(1, 40))
    mode = r(10)
    if mode < 3:                                                  # nobody fit, or hardly anybody of the class
        for c in range(6):
            at = 0xe608 + 0x159 * c
            if mode == 0 or c != 2: w8(at + 0x25, 0)
            elif mode == 1: w8(at + 0x22, 1)
    if mode == 1:
        for k in range(16): w8(0x1f9a + k, 0x14 if k == 1 else 0)
        for k in range(48): w8(0x3262 + k, 4)
    if mode == 2:
        for k in range(16): w8(0x1f9a + k, 2)
        if r(2):
            for k in range(1, 40):
                if mem[0x71ca + 14 * k + 4] == 0x22: w8(0x71ca + 14 * k + 4, 5)
    if mode == 3:
        for c in range(6):
            for i in range(4): w8(0xe608 + 0x159 * c + 0xd9 + i, 0xff)
    w8(0x6655, 1)
    w8(0x6d42, 0)
    return mem

KEYS = (0x5b, 0x5c, 0x5d, 0x60, 0x61, 0x61, 0x61, 0x62, 0x62, 0x66, 0x69, 0x2b, 0x3d, 0x0c, 0x0d, 0x42, 0x6a,
        0x8017, 0x8019, 0x801a, 0x801b, 0x801c, 0x801d, 0x801e, 0x8021)

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    m = Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    rng, out, dropped = random.Random(11), [], 0
    want = dict(choose=250, window=350, scribe=250)
    for kind, n in want.items():
        done = 0
        while done < n:
            mem = runs(case(rng))
            if kind == 'choose':
                ask, k = rng.choice((0x17, 0x1a, 0x31, 0x35)), rng.randrange(6)
                # the digit keys are not used: left and right move the choice, 0x2b takes it
                keys = [rng.choice((0x66, 0x5c)) for _ in range(k % 3)] + [0x2b]
                res = m.run(mem, CHOOSE, [ask], keys)
                v = dict(ask=ask, keys=keys)
            elif kind == 'window':
                c, priest = rng.randrange(6), rng.randrange(2)
                # the window is only opened for a member of the class (the chooser sees to it)
                flat = {o + i: b for o, bs in mem for i, b in enumerate(bs)}
                cls = flat.get(0xe608 + 0x159 * c + 0x22, 0)
                flat[0x3262 + 3 * cls + rng.randrange(3)] = rng.choice((2, 4, 4)) if priest else 1
                mem = runs(flat)
                keys = [rng.choice(KEYS) for _ in range(rng.randrange(1, 40))] + [rng.choice((0x6e, 0x8018))]
                res = m.run(mem, WINDOW, [c, priest], keys)
                v = dict(member=c, priest=priest, keys=keys)
            else:
                keys = [0x2b] + [rng.choice((0x2b, 0x62, 0x60, 0x3d, 0x61)) for _ in range(rng.randrange(1, 8))] + [0x6e]
                res = m.run(mem, SCRIBE, [], keys)
                v = dict(keys=keys)
            if res is None:
                dropped += 1
                assert dropped < 5, kind
                continue
            written, ax = res
            out.append(dict(v, kind=kind, mem=mem, written=written, messages=m.messages, ax=ax))
            done += 1
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'camp-spells.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('vectors', len(out), 'dropped', dropped, 'messages', sorted({x for v in out for x in v['messages']}))

if __name__ == '__main__':
    main()
