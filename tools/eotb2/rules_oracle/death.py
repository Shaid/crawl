"""The monster's death (`START.EXE` 0x1AABE) under Unicorn on made-up records, for the last level's two-stage rule: what
becomes of the record, and whether the monster leaves the map, rises again or the game ends. Dice, items, the reward,
the relocation, the alarm, the picture effect and the ending's routines are answered here and recorded.
`python3 -I death.py` writes `vectors/death.json` (needs unicorn and data/eotb2/dosvga)."""
import json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import eotb2_map as E, exe

X = exe.Exe(E.EOB2)
DS = struct.unpack_from('<H', X.image, 1)[0]
SENTSEG, SENT, STACK = 0x9800, 0xfff0, 0x9000
MONSTERS, TYPES = 0x6e2a, 0xcd2c - 0x12

def linear(seg, ofs):
    s, o = X.resolve(seg, ofs)
    return s * 16 + o

# address -> what it is; the far ones by their run-time segment:offset
STUBS = {linear(0x1cbe, 0x092b): 'item', linear(0x1cbe, 0x01d4): 'place', linear(0x1f55, 0x0c0f): 'reward',
         0x19e5a: 'relocate', 0x19bac: 'alarm', linear(0x3ad7, 0x0039): 'reborn', linear(0x3b10, 0x0034): 'ending',
         linear(0x3b10, 0x0025): 'ending', linear(0x315f, 0x0000): 'ending', linear(0x1000, 0x5a8d): 'exit'}

class M:
    def __init__(self):
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in X.blocks():
            uc.mem_write(base, b)
        self.data = bytes(uc.mem_read(DS * 16, 0x10000))
        for a in STUBS:
            uc.hook_add(UC_HOOK_CODE, self._code, begin=a, end=a)

    def _code(self, uc, addr, size, ud):
        name = STUBS[addr]
        self.calls.append(name)
        if name == 'exit':
            return uc.emu_stop()
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        ip, cs = struct.unpack('<HH', uc.mem_read(sp, 4))
        uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)
        uc.reg_write(UC_X86_REG_AX, 0)

    def run(self, level, sub, index, record, flags):
        uc, m = self.uc, MONSTERS + 30 * index
        uc.mem_write(DS * 16, self.data)
        uc.mem_write(DS * 16 + 0x6dce, struct.pack('<HH', level, sub))
        uc.mem_write(DS * 16 + m, bytes(record))
        uc.mem_write(DS * 16 + TYPES + 46 * record[0] + 0x12, struct.pack('<H', flags))
        self.calls = []
        uc.mem_write(STACK * 16 + 0xe000, struct.pack('<HHHHH', SENT, SENTSEG, m, DS, 1))
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_DS, DS), (UC_X86_REG_ES, DS),
                     (UC_X86_REG_CS, 0x1997), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(r, v)
        uc.emu_start(0x1aabe, SENTSEG * 16 + SENT, count=20000)
        return list(uc.mem_read(DS * 16 + m, 30))

def main():
    m, r, out = M(), random.Random(1616), []
    for _ in range(300):
        level = r.choice([16, 16, 16, r.randrange(1, 16)])
        sub = r.choice([1, 1, 1, 0])
        index = r.randrange(30)
        rec = [r.randrange(256) for _ in range(30)]
        rec[0] = r.choice([0, 0, 1, 2, 3])
        rec[4] = r.randrange(4)
        rec[0x12] = rec[0x13] = rec[0x14] = rec[0x15] = 0        # nothing carried: the drops are not at issue
        flags = r.choice([4, 4 | r.randrange(0x2000), r.randrange(0x2000) & ~4])
        after = m.run(level, sub, index, rec, flags)
        out.append(dict(level=level, sub=sub, index=index, record=rec, flags=flags, after=after,
                        calls=[c for c in m.calls if c in ('relocate', 'reborn', 'ending', 'exit')]))
    path = os.path.join(HERE, 'vectors', 'death.json')
    json.dump(out, open(path, 'w'), separators=(',', ':'))
    kinds = {}
    for c in out:
        kinds[','.join(c['calls'])] = kinds.get(','.join(c['calls']), 0) + 1
    print(len(out), kinds, os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()
