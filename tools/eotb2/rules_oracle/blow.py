"""Vectors for `../blow.ts`: a monster's attack on the party (START.EXE 997:153D) under Unicorn, on made-up members,
types and tables. The special touches, the disarm, a death's clearing, sounds, redraws and timers are stubbed and
recorded. `python3 -I blow.py` writes `vectors/blow.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn.x86_const import *
import exe
import script as S
import importlib.util
spec = importlib.util.spec_from_file_location("eotb2_monsters", os.path.join(HERE, "monsters.py"))
MM = importlib.util.module_from_spec(spec)
spec.loader.exec_module(MM)

REAL = {(0x1cbe, 5), (0x1997, 0x153d), (0x1997, 0x1337), (0x1997, 0x139a), (0x1f55, 0x14ac), (0x1e24, 0x6e9), (0x1b54, 0x5d3), (0x18d7, 0x505)}
# (memory segment, offset): name, words recorded
SEEN = {(0x1cbe, 0x5d1): ('member.disarm', 1), (0x31b0, 0x284): (None, 0), (0x1f55, 0x15d6): ('member.special', 2), (0x20e2, 0x2afb): ('member.die', 1),
        (0x2c9f, 0xaa): ('sound', 1), (0x20e2, 0xc6d): ('armor.end', 2), (0x20e2, 0x14a7): ('page.close', 0),
        (0x27b7, 0x6b7): ('char.timer', 5), (0x2901, 0xaf9): (None, 0), (0x2901, 0x5aa): (None, 0),
        (0x338b, 0x30f): (None, 0), (0x338b, 0x33a): (None, 0)}

class Machine(MM.Machine):
    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        if seg == 0x1000 or (seg, ofs) in REAL:
            return
        if (seg, ofs) not in SEEN:
            self.unknown.add('%04x:%04x' % (seg, ofs))
        name, n = SEEN.get((seg, ofs), (None, 0))
        if name:
            sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
            self.calls.append([name] + list(struct.unpack('<%dH' % n, uc.mem_read(sp, 2 * n))))
        uc.reg_write(UC_X86_REG_AX, 0)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

def case(rng):
    mem = {}
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    r, pick = rng.randrange, rng.choice
    for i in range(16):
        w8(0x3096 + i, r(4)); w8(0x30d6 + i, r(2))
    for k in range(4):
        order = rng.sample(range(6), 6) + rng.sample(range(6), 6)
        for i, c in enumerate(order[:12]):
            w8(0x30a6 + 12 * k + i, c)
    w16(0x6dd4, r(4)); w16(0x6962, r(0x10000)); w16(0x6964, r(0x10000))
    w16(0x6ddc, pick((0, 0, 0x8000))); w8(0xee3a, pick((0, 0, 1))); w8(0xe441, pick((0, 1))); w8(0xd0b0, r(6))
    t = r(8)
    at = 0xcd1a + 46 * t
    for k in range(46): w8(at + k, 0)
    w8(at + 1, r(8, 24)); w8(at + 6, pick((1, 1, 2, 3)))
    for i in range(3):
        w8(at + 7 + 3 * i, r(1, 4)); w8(at + 8 + 3 * i, r(1, 13)); w8(at + 9 + 3 * i, pick((0, 0, 2, 5, -3, 20)))
    w16(at + 0x12, pick((0, 0, 0x80, 0x10, 0x20, 0x8000, 0x4000, 0x4010, 0x4080)))
    m = 0x6e2a + 30 * r(30)
    for k in range(30): w8(m + k, 0)
    w8(m, t); w8(m + 4, r(5)); w8(m + 5, r(4))
    for c in range(6):
        b = 0xe608 + 0x159 * c
        for k in (0x148, 0x145, 0x14d, 0x25): w8(b + k, 0)
        w8(b + 1, pick((1, 1, 1, 1, 0, 9, 3)))
        w16(b + 0x1b, pick((60, 9, 3, 0, -3, -9, -10, 25)))
        w8(b + 0x1f, r(-10, 11)); w8(b + 0x25, r(100))
        w8(b + 0x145, pick((0, 0, 4, 30))); w8(b + 0x148, pick((0, 0, 4, 30)))
        w16(b + 0x149, pick((0, 0, 0x800, 0x10, 0x100, 0x40, 0x2000, 0x2950)))
        for s in rng.sample(range(27), r(4)):                      # things that may be knocked away
            w16(b + 0xdd + 2 * s, r(1, 9))
    for i in range(1, 9):
        w8(0x71ca + 14 * i + 4, r(1, 5))
    for k in range(1, 5):
        w16(0x946e + 16 * k + 14, pick((0, 1, 0x80, 0x81)))
    return mem, m

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    mach = Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    mach.unknown = set()
    rng, out, failed = random.Random(11), [], 0
    while len(out) < 600:
        mem, m = case(rng)
        res = mach.call(MM.runs(mem), (0x1997, 0x153d), [m, mach.ds])
        if res is None:
            failed += 1
            continue
        out.append(dict(mem=MM.runs(mem), monster=(m - 0x6e2a) // 30, written=res, calls=mach.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'blow.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled calls', sorted(mach.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()
