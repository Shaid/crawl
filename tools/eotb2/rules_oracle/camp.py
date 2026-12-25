"""Vectors for `../camp.ts`: START.EXE's rest (overlay unit 0x6768) under Unicorn on the made-up state of `strike.py`,
with made-up spell lists and a made-up spell table. Questions and the key are answered from the case; monsters' turns,
things in flight, drawing and messages are stubbed and recorded.

`python3 -I camp.py` writes `vectors/camp.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
ST = local('strike')
UNIT, SPELLS = 0x6768, 0x39a6
REAL = {(0x1e24, 0x6e9), (0x1e24, 0x148), (0x1b54, 0x9c), (0x1b54, 0x82), (0x18d7, 0x505), (0x1e24, 0x1be), (0x1f55, 0x14ac), (0x2a68, 0xfd8)}
SEEN = {(0x31b0, 0x284): None, (0x1997, 0xf1c): ('monsters', 1), (0x27b7, 0x2c1): ('flying', 0), (0x3af4, 0x61): ('dream', 0),
        (0x2c9f, 0xaa): ('sound', 1), (0x20e2, 0xc6d): ('spell.end', 3), (0x20e2, 0x14a7): ('page.close', 0),
        (0x27b7, 0x6b7): ('char.timer', 5), (0x20e2, 0x2afb): ('member.die', 1), (0x2901, 0xaf9): ('char.redraw', 1)}
HOURS, DONE, TEXT, AFTER = UNIT * 16 + 0x98e, UNIT * 16 + 0xd73, UNIT * 16 + 0xb10, UNIT * 16 + 0x1017

# the code the rest runs through: its far call sites are the only places that need a look (much faster than every
# instruction)
RANGES = ((UNIT * 16, 0x14ed), (0x1e240, 0x1500), (0x1b540, 0x900), (0x1f550, 0x2000), (0x2a680, 0x1200))

class Machine(ST.Machine):
    def __init__(self, x, image):
        self.x, self.ds, self.image = x, struct.unpack_from('<H', x.image, 1)[0], image
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in image:
            uc.mem_write(base, b)
        self.data = bytes(uc.mem_read(self.ds * 16, 0x10000))
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=self.ds * 16, end=self.ds * 16 + 0xffff)
        sites = [HOURS, DONE, TEXT, AFTER]
        for base, n in RANGES:
            code = bytes(self.uc.mem_read(base, n))
            sites += [base + i for i in range(n) if code[i] == 0x9a]
        for a in sites:
            uc.hook_add(UC_HOOK_CODE, self._code, begin=a, end=a)

    def run(self, pokes):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.data)
        for o, b in pokes:
            uc.mem_write(self.ds * 16 + o, bytes(b))
        self.calls, self.written = [], set()
        uc.mem_write(S.STACK * 16 + 0xeffc, struct.pack('<HH', S.SENT[1], S.SENT[0]))
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xeffc), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, UNIT), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(UNIT * 16, S.SENT[0] * 16 + S.SENT[1], count=30_000_000)
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != S.SENT[0] * 16 + S.SENT[1]:
            return None
        mem = uc.mem_read(self.ds * 16, 0x10000)
        return [[o, mem[o]] for o in sorted(self.written)]

    def _word(self, uc, k):
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        return struct.unpack('<H', uc.mem_read(sp + 2 * k, 2))[0]

    def _code(self, uc, addr, size, ud):
        if addr in (HOURS, DONE, TEXT, AFTER):                    # near routines of the unit that only draw
            ip, cs, a = self._word(uc, 0), self._word(uc, 1), self._word(uc, 2)
            if addr == HOURS: self.calls.append(['hours', a])
            if addr in (DONE, TEXT): self.calls.append(['camp.message', a])
            if addr == AFTER: self.calls.append(['camp.after'])
            uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
            uc.reg_write(UC_X86_REG_CS, cs)
            uc.reg_write(UC_X86_REG_IP, ip)
            return
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        ax = 0
        if (seg, ofs) == (0x1000, 0x64a1):                        # a message put together: who and what
            fmt, first, second = self._word(uc, 2), self._word(uc, 4), self._word(uc, 6)
            who = (first - 0xe60a) // 0x159
            if fmt == 0x0f3a: self.calls.append(['camp.healed', who, (second - 0xe60a) // 0x159])
            else: self.calls.append(['camp.learnt', who, second & 0xff, 1 if fmt == 0x0f19 else 0])
        elif seg == 0x1000 or (seg, ofs) in REAL:
            return
        elif (seg, ofs) == (0x3ad2, 0x43):
            self.calls.append(['ask', self._word(uc, 0)])
            ax = self.answers.pop(0) if self.answers else 0
        elif (seg, ofs) == (0x3295, 0x41e):
            self.keys -= 1
            ax = 1 if self.keys < 0 else 0
        elif (seg, ofs) == (0x1f55, 0x9fe):
            m = lambda o, n=1: bytes(uc.mem_read(self.ds * 16 + o, n))
            alive = any(m(0xe609 + 0x159 * c)[0] & 1 and struct.unpack('<h', m(0xe623 + 0x159 * c, 2))[0] > 0 and
                        not m(0xe609 + 0x159 * c)[0] & 0xc for c in range(6))
            ax = 0 if alive else 1
        elif (seg, ofs) in SEEN:
            if SEEN[(seg, ofs)]:
                name, n = SEEN[(seg, ofs)]
                self.calls.append([name] + [self._word(uc, k) for k in range(n)])
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

def case(rng):
    mem, c = ST.case(rng, 'hand')
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    r, pick = rng.randrange, rng.choice
    party = mem.get(0x6dd2, 0) | mem.get(0x6dd3, 0) << 8
    w16(0x6dce, pick((1, 2, 4, 3) if r(6) == 0 else (1, 2, 4)))
    w8(0x6de1, 1 if r(25) == 0 else 0)
    for i in range(6): w8(0x0ee8 + i, pick((0, 0x2e, 0x30)))
    for k in range(6): w8(0x3262 + k, pick((1, 2, 4, 0, 0xff)))
    for i in range(30):                                           # mostly nobody near enough to break the camp
        m = 0x6e2a + 30 * i
        w8(m + 8, 8 if r(40) else 0)
    w8(0xf0b0, 0)
    for k in range(16):
        w8(0x71ca + 14 * (20 + k) + 4, 0x1e if k < 8 else 0x1d)
    cures = rng.random() < 0.6
    for c in range(6):
        at = 0xe608 + 0x159 * c
        w8(at + 0x22, r(15))
        w8(at + 1, pick((1, 1, 1, 1, 1, 0, 3, 5)))
        hp = pick((30, 8, 2, 50, 0, -3))
        w16(at + 0x1b, hp & 0xffff); w16(at + 0x1d, 50)
        w8(at + 0x25, pick((100, 100, 40, 3, 0)))
        for i in range(160): w8(at + 0x39 + i, 0)
        for i in range(r(0, 5)):
            w8(at + 0x89 + r(80), pick((3, 16, 20, 5, -3, -16, -5, -9) if cures else (5, -5, -9, 7)))
        for i in range(r(0, 3)):
            w8(at + 0x39 + r(80), pick((3, -3, -7, -15, 9)))
        if r(4) == 0: w8(at + 0x89 + r(10), pick((28, -28)))
        for s in (2, 3):
            w16(at + 0xdd + 2 * s, pick((0, 20 + 2 * c % 8 if False else 20 + r(8), 28 + r(8))))
        w16(at + 0xdd + 4, pick((20 + r(8), 20 + r(8), 0)))
        w16(at + 0xdd + 6, pick((28 + r(8), 28 + r(8), 0)))
    return mem

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    # the spell table's segment, made up: each entry's name pointer is its own number
    table = bytearray(0x700)
    for v in range(33):
        struct.pack_into('<H', table, 25 * v, v)
        struct.pack_into('<H', table, 0x339 + 25 * v, v)
    m = Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    m.uc.mem_write(SPELLS * 16, bytes(table))
    m.unknown = set()
    rng, out, failed = random.Random(7), [], 0
    while len(out) < 160:
        mem = case(rng)
        answers = [1 if rng.random() < 0.85 else 0 for _ in range(12)]
        keys = rng.choice((200, 100, 4, 11, 13, 24, 25, 30, 60))
        m.answers, m.keys = list(answers), keys
        res = m.run(ST.MM.runs(mem))
        if res is None:
            failed += 1
            continue
        out.append(dict(mem=ST.MM.runs(mem), answers=answers, keys=keys, written=res, calls=m.calls, broke=m.uc.reg_read(UC_X86_REG_AX)))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'camp.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed)
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()
