"""Vectors for `../spells.ts`: START.EXE's spell book, cast, effect and end of a spell (segment 0x20E2), the member
timers that end them and the armour class, under Unicorn on made-up members, items and lists. The spell table, the class
tables and the data segment are the executable's. Drawing is stubbed; strings, sounds and script runs are recorded as
numbers. The book's drawing calls are recorded in cases of their own.

`python3 -I spells.py` writes `vectors/spells.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import exe
import script as S

SEG = 0x20e2
ENTRY = {'open': (SEG, 0x21d16), 'tab': (SEG, 0x22326), 'line': (SEG, 0x22ad1), 'page': (SEG, 0x22428), 'close': (SEG, 0x222c7),
         'choose': (SEG, 0x215ff), 'end': (SEG, 0x21a8d), 'armor': (0x1f55, 0x20247), 'expire': (0x27b7, 0x283f5),
         'draw': (SEG, 0x21f47)}
# near routines of the unit that only draw or change the input list
QUIET_NEAR = (0x21385, 0x2140a, 0x20e26, 0x21f47)
# far calls that run as they are; every other far call is stubbed
REAL_SEG = {0x1000, 0x18d7, 0x1cbe, 0x1e24, 0x1f55, 0x1b54, SEG, 0x27b7}
QUIET = {(0x1e24, 0x686), (0x1e24, 0x352), (SEG, 0x1127), (0x18d7, 0xa45), (0x18d7, 0xb2f)}
SAID = {(0x18d7, 0xbe6), (0x31b0, 0x284)}
SOUND, SCRIPT, SPRINTF = (0x2c9f, 0xaa), (0x24ec, 0x2be9), (0x1000, 0x64a1)
# how many strings each format takes
ARGS = {0x5817: 2, 0x582a: 2, 0x5859: 1, 0x574e: 2, 0x58e2: 1, 0x5966: 1}
BUFFER = 0xf16e
# not part of the rules: the message buffer, code and record pointers, the page drawn on
SKIP = [(BUFFER, BUFFER + 0x100), (0xdf2e, 0xdf32), (0xe5a8, 0xe5ac), (0x62a5, 0x62a6), (0xeee0, 0xeee4)]
BUTTON = 0xf000                                               # a made-up button record for the handlers
# pointer calls of the drawing: (data offset of the pointer, name, words taken)
DRAWN = ((0x65f2, 'text', 5), (0x657a, 'fill', 5), (0x6566, 'line', 5), (0x65b2, 'dot', 3))
MAGE = [1, 3, 5, 7, 9, 10, 12, 14, 16, 21, 22, 28]
PRIEST = [1, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 16, 17, 18, 20, 22, 26, 28, 31]
ASKS = [1, 10, 21, 22, 28] + [33 + n for n in (3, 5, 6, 9, 16, 17, 20, 22, 26, 28)]
ENDED = [1, 3, 5, 7, 10, 14, 16, 21] + [33 + n for n in (1, 4, 5, 6, 9, 12, 13, 18, 31)]


class Machine:
    def __init__(self, x, image):
        self.ds = struct.unpack_from('<H', x.image, 1)[0]
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in image:
            uc.mem_write(base, b)
        for i, (at, _, _) in enumerate(DRAWN):
            uc.mem_write(0x500 + i, b'\xcb')
            uc.mem_write(self.ds * 16 + at, struct.pack('<HH', i, 0x50))
            uc.hook_add(UC_HOOK_CODE, self._pointer, begin=0x500 + i, end=0x500 + i)
        for at in (0x65d2, 0x6546):
            uc.mem_write(0x510, b'\xcb')
            uc.mem_write(self.ds * 16 + at, struct.pack('<HH', 0x10, 0x50))
        self.data = bytes(uc.mem_read(self.ds * 16, 0x10000))
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=self.ds * 16, end=self.ds * 16 + 0xffff)
        sites = []
        for base, n in ((0x1cbe0, 0x1d40), (0x1f550, 0x1200), (0x20e20, 0x4200), (0x27b70, 0x1000), (0x18d70, 0x1000), (0x1e240, 0x500), (0x1b540, 0x300)):
            code = bytes(uc.mem_read(base, n))
            sites += [base + i for i in range(n) if code[i] == 0x9a]
        for a in sorted(set(sites)):
            uc.hook_add(UC_HOOK_CODE, self._code, begin=a, end=a)
        for a in QUIET_NEAR:
            uc.hook_add(UC_HOOK_CODE, self._near, begin=a, end=a)

    def _write(self, uc, access, addr, size, value, ud):
        self.written.update(range(addr - self.ds * 16, addr - self.ds * 16 + size))

    def _words(self, k, n=1):
        uc = self.uc
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        return list(struct.unpack('<%dH' % n, uc.mem_read(sp + 2 * k, 2 * n)))

    def _pointer(self, uc, addr, size, ud):
        _, name, n = DRAWN[addr - 0x500]
        w = self._words(2, n + 1 if name == 'text' else n)
        if name == 'text':
            w = [w[0]] + w[2:]                                  # the string's segment is left out
        self.drawn.append([name] + w)

    def _near(self, uc, addr, size, ud):
        if addr == 0x21f47 and self.drawing:
            return
        ip, cs = self._words(0, 2)                              # `push cs; call`: a far return
        uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        call = (seg, ofs)
        if call == SPRINTF:
            fmt = self._words(2)[0]
            self.formatted = [fmt] + [self._words(4 + 2 * i)[0] for i in range(ARGS[fmt])]
        elif call in SAID:
            at = self._words(0)[0]
            if at == BUFFER:
                self.calls.append(['say'] + self.formatted)
            elif at == 0x5966:
                self.calls.append(['say', at, self._words(2)[0]])
            else:
                self.calls.append(['say', at])
        elif call == SOUND:
            self.calls.append(['sound', self._words(0)[0] & 0xff])
        elif call == SCRIPT:
            self.calls.append(['script'] + self._words(0, 2) + [struct.unpack('<H', uc.mem_read(self.ds * 16 + 0xcd18, 2))[0]])
        elif self.drawing and call == (0x18d7, 0xa45):
            self.drawn.append(['box'] + self._words(0, 7))
        elif self.drawing and seg == 0x3060 and ofs == 0xe:
            self.drawn.append(['number'] + self._words(0, 5))
        elif self.drawing and call == (0x2da3, 0x4a):
            w = self._words(0, 6)
            self.drawn.append(['shape', w[1], w[3], w[4]])
        elif seg in REAL_SEG and call not in QUIET:
            return
        uc.reg_write(UC_X86_REG_AX, 0)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

    def run(self, mem, name, args, record=None):
        uc = self.uc
        seg, at = ENTRY[name]
        uc.mem_write(self.ds * 16, self.data)
        for o, b in mem:
            uc.mem_write(self.ds * 16 + o, bytes(b))
        # the far pointers the book keeps from its opening: the member's list and the names
        g = lambda o: uc.mem_read(self.ds * 16 + o, 1)[0]
        priest, who = g(0xe4c6), g(0xd0b0)
        uc.mem_write(self.ds * 16 + 0xcc2a, struct.pack('<HH', 0xe608 + 0x159 * who + (0x89 if priest else 0x39), self.ds))
        uc.mem_write(self.ds * 16 + 0xdf46, struct.pack('<HH', 0x2065 if priest else 0x1fe1, self.ds))
        if record is not None:
            uc.mem_write(self.ds * 16 + BUTTON, bytes(0x38) + struct.pack('<H', record & 0xffff) + bytes(4))
            args = [BUTTON, self.ds]
        self.written, self.calls, self.drawn, self.formatted = set(), [], [], None
        self.drawing = name == 'draw'
        uc.mem_write(S.STACK * 16 + 0xe000, struct.pack('<HH%dH' % len(args), S.SENT[1], S.SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, self.ds),
                         (UC_X86_REG_ES, self.ds), (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.reg_write(UC_X86_REG_IP, at - seg * 16)
        try:
            uc.emu_start(at, S.SENT[0] * 16 + S.SENT[1], count=3_000_000)
        except Exception as e:
            print('fault', name, args, hex((uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP)), e)
            return None
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != S.SENT[0] * 16 + S.SENT[1]:
            return None
        m = uc.mem_read(self.ds * 16, 0x10000)
        return [[o, m[o]] for o in sorted(self.written) if not any(a <= o < b for a, b in SKIP)]


def runs(mem):
    out = []
    for o in sorted(mem):
        if out and o == out[-1][0] + len(out[-1][1]): out[-1][1].append(mem[o])
        else: out.append([o, [mem[o]]])
    return out


def packed(mem):
    return [[o, bytes(b).hex()] for o, b in runs(mem)]


def state(rng, kind):
    mem, r, pick = {}, rng.randrange, rng.choice
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    def w32(o, v): w16(o, v & 0xffff); w16(o + 2, v >> 16)
    clock = r(1000, 200000)
    caster = r(6)
    w32(0x6684, clock)
    w32(0x6962, r(1 << 31))                                     # the dice's seed
    for i in range(1, 31):
        o = 0x71ca + 14 * i
        for k in range(14): w8(o + k, 0)
        w8(o + 2, pick((0, 0x20, 0x40, 0x60, r(256))))
        w8(o + 4, r(1, 12))
        w8(o + 13, pick((0, 0, 1, 2, 0xff)))
    for t in range(1, 12):
        o = 0x9372 + 16 * t
        for k in range(16): w8(o + k, pick((0, 1, 2, 3, 0x0f, 0xff)) if k in (4, 5, 6, 14) else 0)
    for c in range(6):
        o = 0xe608 + 0x159 * c
        for k in range(0x159): w8(o + k, 0)
        w8(o + 1, pick((1, 1, 1, 1, 1, 0, 3, 5, 9, r(16))))
        for k in range(3): w8(o + 2 + k, 0x41 + c)
        for k in (0x0d, 0x0e, 0x0f, 0x10, 0x13, 0x15): w8(o + k, r(3, 19))
        maximum = r(4, 120)
        w16(o + 0x1d, maximum)
        w16(o + 0x1b, pick((maximum, r(1, maximum + 1), r(1, maximum + 1), 0, -5, -10)) & 0xffff)
        w8(o + 0x1f, pick((10, 8, 4, 0, -4, r(-10, 12))))
        w8(o + 0x20, pick((0, 0, 0, 0, 1, 4)))
        w8(o + 0x21, r(12)); w8(o + 0x22, r(15)); w8(o + 0x25, r(101))
        for k in range(3): w8(o + 0x26 + k, pick((1, 3, 5, 7, 9, 10, r(1, 16))))
        for base, top in ((0x39, 32), (0x89, 29)) if c == caster else ():
            for level in range(6):
                for k in range(9):
                    good = MAGE if base == 0x39 else PRIEST
                    v = pick((0, 0, 1, 1, -1)) * pick(good)
                    w8(o + base + 10 * level + k, v)
        for k in range(27): w16(o + 0xdd + 2 * k, pick((0, 0, 0, r(1, 31))))
        w8(o + 0x145, pick((0, 0, 9, 12))); w8(o + 0x148, pick((0, 0, 3, 8)))
        w32(o + 0x149, pick((0, 0, 0x40, 8, 1, 0x800, 0x1000, 0x2000, 0x4000, 0x10000, r(1 << 17), r(1 << 17))) )
        w8(o + 0x150, r(7)); w8(o + 0x151, r(6)); w8(o + 0x152, pick((0, 0, 6)))
        # the member's waiting things and the timer that wakes for them
        for k in range(10):
            what = 0
            if rng.random() < 0.15: what = pick((-pick(ENDED), -pick(ENDED), 6, 11, 0, 1))
            due = clock + r(-500, 500) if what else 0
            w32(o + 0x113 + 4 * k, due); w8(o + 0x13b + k, what)
        t = 0x5bfc + 16 * (c + 6)
        for k in range(16): w8(t + k, 0)
        w32(t + 4, r(1000)); w32(t + 8, clock + r(-100, 1000)); w8(t + 15, pick((0, 1, 1)))
    w32(0x6ddc, pick((0, 0, 2, 0x400, 0x8000, 0x200, r(1 << 18))))
    w16(0x6dd2, r(1024)); w16(0x6dd4, r(4))
    w16(0x71c8, 0)
    # the book
    w8(0xe441, pick((0, 1, 1)))
    w8(0xd0b0, caster); w8(0xe4c6, r(2)); w8(0xcd16, r(6)); w8(0x936a, pick((r(6), r(6), 6))); w8(0xd0ab, pick((0, 0, 6)))
    w8(0xcbc2, r(6)); w8(0xdf2a, pick(ASKS))
    return mem


def case(rng, kind):
    mem = state(rng, kind)
    c = mem[0xd0b0]
    args, record, extra = [], None, {}
    if kind == 'open':
        who, priest = c, rng.randrange(2)
        args, extra = [who, priest], dict(member=who, priest=priest)
    elif kind in ('tab', 'line', 'page', 'close'):
        arg = rng.randrange(6) if kind == 'tab' else rng.choice((0, 0, 1, 2, 3, 4, 5, 7)) if kind == 'line' else 0
        record, extra = arg, dict(arg=arg)
        if kind == 'line':
            # the pressed line holds a spell, more often than not
            base = 0xe608 + 0x159 * c + (0x89 if mem[0xe4c6] else 0x39) + 10 * mem[0xcd16]
            at = mem[0xd0ab] + (arg if arg < 6 else mem[0x936a])
            if at < 9 and rng.random() < 0.9:
                mem[base + at] = rng.choice(PRIEST if mem[0xe4c6] else MAGE)
            if rng.random() < 0.8:
                mem[0xe608 + 0x159 * c + 0x20] = 0
    elif kind == 'choose':
        who = rng.choice((-1, 0, 1, 2, 3, 4, 5, 0, 1, 2))
        record, extra = who, dict(arg=who)
    elif kind == 'end':
        n, who, said = rng.choice(ENDED), rng.randrange(6), rng.randrange(2)
        args, extra = [n, who, said], dict(spell=n, member=who, said=said)
    elif kind in ('armor', 'expire'):
        who = rng.randrange(6)
        if kind == 'armor' and rng.random() < 0.7:
            o = 0xe608 + 0x159 * who
            mem[o + 0x149], mem[o + 0x14a] = rng.choice((0, 8)), rng.choice((0x40, 0x40, 0))
        args, extra = [who], dict(member=who)
    return mem, args, record, extra


def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    m = Machine(x, S.image_of(x))
    out = []
    for kind, count in (('open', 120), ('tab', 80), ('page', 60), ('close', 10), ('line', 420), ('choose', 260), ('end', 200),
                        ('armor', 120), ('expire', 160), ('draw', 100)):
        rng = random.Random('eotb2 spells ' + kind)
        done = dropped = 0
        while done < count:
            mem, args, record, extra = case(rng, kind)
            written = m.run(runs(mem), kind, args, record)
            if written is None:
                dropped += 1
                assert dropped < 3, kind
                continue
            v = dict(extra, kind=kind, mem=packed(mem), written=packed(dict(written)), calls=m.calls)
            if kind == 'draw':
                v['drawn'] = m.drawn
            out.append(v)
            done += 1
        print(kind, done, 'dropped', dropped, flush=True)
    path = os.path.join(HERE, 'vectors', 'spells.json.gz')
    with gzip.GzipFile(path, 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('vectors', len(out), os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()
