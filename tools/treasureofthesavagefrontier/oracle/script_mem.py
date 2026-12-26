"""The script address space: the game's classifier, read, write and string
routines on synthetic memory. Writes vectors/script-mem.json (synthetic only).

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/script_mem.py

Every one of the 65,536 addresses is classified, read and written once; what the
routine touched is recorded, so the map is what it did.
"""
import json
import sys
from pathlib import Path

from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE
from unicorn.m68k_const import UC_M68K_REG_D2

sys.path.insert(0, str(Path(__file__).parent))
from harness import SYN, Tsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/script-mem.json'
CLASSIFY, READ, WRITE, STR_WRITE, STR_READ = 0x1A4E4, 0x1ADB4, 0x1B7FA, 0x1B984, 0x1A56E
NONE = 0xBEEF

# name, region bytes, script address of element 0, bytes per address, a4 pointer offset
BLOCKS = [
    ('words', 0x1000, 0, 2, 0x2A5A),        # 1..0x334
    ('engine', 0x800, 0x7C00, 2, 0x2A70),   # not a script range: the program's own words
    ('script', 0x3700, 0x8000, 1, 0x21FA),  # 0x8000..0xB6B0
]
ADDR = {'words': SYN, 'engine': SYN + 0x2000, 'script': SYN + 0x3000}
REC, OTHER, REC_LEN = SYN + 0x8000, SYN + 0x9000, 0x1B2
SRC = SYN + 0xA000
CURRENT, HEAD = 0x2A54, 0x2A6C
NEXT, EFFECTS = 0x18E, 0xF2
POINTERS = {o + i for o in (0x2A5A, 0x2A70, 0x21FA, CURRENT, HEAD) for i in range(4)}


class Rng:
    def __init__(self, seed):
        self.s = seed

    def next(self):
        self.s = (self.s * 1103515245 + 12345) & 0x7FFFFFFF
        return self.s >> 16


def record(seed):
    r = Rng(seed)
    out = bytearray(r.next() & 0xFF for _ in range(REC_LEN))
    for o in range(0x10A, 0x11A):
        out[o] = r.next() % 4
    for o in (0x19A, 0x19B, 0x19C):
        out[o] = r.next() % 3
    out[0:8] = b'abcdefg\0'
    out[NEXT:NEXT + 4] = bytes(4)
    out[EFFECTS:EFFECTS + 4] = bytes(4)
    return out


def word_at(a):
    return (a * 31 + 5) & 0xFFFF


def byte_at(a):
    return (a * 13 + 1) & 0xFF


class Mem:
    def __init__(self):
        self.m = g = Tsf()
        g.stub(0x7C92, 'print', 'bbbbl')
        g.stub(0x7902, 'redraw', '')
        self.data = g.hunks[1][0]
        self.end = g.hunks[2][0] + len(g.hunks[2][1])
        self.log = []
        for lo, hi in ((self.data, self.end - 1), (SYN, SYN + 0xFFFF)):
            g.uc.hook_add(UC_HOOK_MEM_READ, self._hook, 'r', begin=lo, end=hi)
            g.uc.hook_add(UC_HOOK_MEM_WRITE, self._hook, 'w', begin=lo, end=hi)
        self.base_data = g.r(self.data, self.end - self.data)
        self.images = {}
        for name, size, base, unit, _ in BLOCKS:
            first = base
            if unit == 2:
                self.images[name] = b''.join(word_at(first + i).to_bytes(2, 'big') for i in range(size // 2))
            else:
                self.images[name] = bytes(byte_at(first + i) for i in range(size))

    def _hook(self, uc, access, address, size, value, kind):
        self.log.append((kind, address, size, value & ((1 << (8 * size)) - 1)))

    def reset(self, rec, who=1):
        """who: 0 the record is first in the party, 1 second, 2 not in it."""
        g = self.m
        g.w(self.data, self.base_data)
        for name, size, base, unit, off in BLOCKS:
            g.w(ADDR[name], self.images[name])
            g.w32(g.a4 - off, ADDR[name] - base * unit)
        g.w(REC, bytes(rec))
        g.w(OTHER, bytes(0x400))
        g.w32(g.a4 - CURRENT, REC)
        g.w32(g.a4 - HEAD, REC if who == 0 else OTHER)
        g.w32(OTHER + NEXT, REC if who == 1 else OTHER + 0x200)
        g.calls.clear()
        self.log.clear()

    def where(self, a):
        for name, size, *_ in BLOCKS:
            if ADDR[name] <= a < ADDR[name] + size:
                return name, a - ADDR[name]
        if SYN + 0xB000 <= a < SYN + 0xC000:
            return 'effect', a - SYN - 0xB000
        if REC <= a < REC + REC_LEN:
            return 'rec', a - REC
        if OTHER <= a < OTHER + 0x400:
            return 'other', a - OTHER
        if SRC <= a < SRC + 0x100:
            return 'src', a - SRC
        if self.data <= a < self.end:
            return 'a4', self.m.a4 - a
        raise AssertionError(f'access outside the model: {a:#x}')

    def writes(self):
        out = {}
        for k, a, n, v in self.log:
            if k != 'w':
                continue
            region, off = self.where(a)
            if region == 'a4' and off in POINTERS:
                continue
            for i in range(n):
                out[(region, off - i if region == 'a4' else off + i)] = (v >> (8 * (n - 1 - i))) & 0xFF
        return [[r, o, v] for (r, o), v in sorted(out.items())]

    def read(self, addr):
        self.log.clear()
        self.m.uc.reg_write(UC_M68K_REG_D2, NONE)
        v = self.m.call(READ, ('w', addr)) & 0xFFFF
        return None if v == NONE else v

    def write(self, addr, value):
        self.log.clear()
        self.m.calls.clear()
        self.m.call(WRITE, ('w', addr), ('w', value))
        return self.writes()


def class_of(addr):
    return 3 if 0x8000 <= addr <= 0xB6B0 else 5 if 1 <= addr <= 0x334 else 6 if 0x401 <= addr <= 0x800 else 4


def plain_read(addr):
    c = class_of(addr)
    return word_at(addr) if c == 5 else byte_at(addr) if c == 3 else 0 if c == 6 else None


def plain_write(addr, value):
    c = class_of(addr)
    if c == 5:
        return [['words', 2 * addr, value >> 8], ['words', 2 * addr + 1, value & 0xFF]]
    if c == 3:
        return [['script', addr - 0x8000, value & 0xFF]]
    return []


VALUES = [0, 1, 2, 3, 4, 7, 0x12, 0x7F, 0x80, 0x81, 0xB3, 0xFF, 0x1234]


def main():
    M = Mem()
    g = M.m
    rec0 = record(1)
    M.reset(rec0)

    def restore():
        g.w(M.data, M.base_data)
        for name, _, base, unit, off in BLOCKS:
            g.w(ADDR[name], M.images[name])
            g.w32(g.a4 - off, ADDR[name] - base * unit)
        g.w32(g.a4 - CURRENT, REC)
        g.w32(g.a4 - HEAD, OTHER)
        g.w(REC, bytes(rec0))

    classes = []
    for addr in range(0x10000):
        classes.append(g.call(CLASSIFY, ('w', addr)) & 0xFF)
    g.calls.clear()
    special = set()
    for addr in range(0x10000):
        if M.read(addr) != plain_read(addr):
            special.add(addr)
        eff = M.write(addr, 0x1234)
        if eff != plain_write(addr, 0x1234):
            special.add(addr)
        if eff:
            restore()
    for addr in list(range(1, 0x335)) + list(range(0x401, 0x801)):
        for value in VALUES:
            eff = M.write(addr, value)
            if eff:
                restore()
            if eff != plain_write(addr, value):
                special.add(addr)
                break
    special = sorted(special)

    cases = []
    for i, addr in enumerate(special):
        for n in range(8):
            seed, who = 100 + n, n % 3
            rec = record(seed)
            M.reset(rec, who)
            got = M.read(addr)
            value = VALUES[(n + i) % len(VALUES)]
            M.reset(rec, who)
            cases.append([addr, seed, who, got, value, M.write(addr, value)])

    # who has an effect: three members, each with a list of effect numbers and an "able" byte
    effects = []
    rng = Rng(7)
    for n in range(120):
        people = [{'able': rng.next() % 2, 'effects': [[5, 0x13, 1, 0x20][rng.next() % 4] for _ in range(rng.next() % 3)]} for _ in range(3)]
        got = {}
        for addr in (0x10, 0x51, 0x0D):
            M.reset(rec0, 1)
            at = [OTHER, REC, OTHER + 0x200]
            g.w32(g.a4 - HEAD, at[0])
            for i, p in enumerate(people):
                g.w32(at[i] + NEXT, at[i + 1] if i < 2 else 0)
                g.w8(at[i] + 0x19B, p['able'])
                nodes = [SYN + 0xB000 + 0x40 * i + 0x10 * k for k in range(len(p['effects']))]
                g.w32(at[i] + EFFECTS, nodes[0] if nodes else 0)
                for k, e in enumerate(p['effects']):
                    g.w(nodes[k], bytes([e, 0, 0, 0, 0, 0]))
                    g.w32(nodes[k] + 6, nodes[k + 1] if k + 1 < len(nodes) else 0)
            M.log = []
            g.uc.reg_write(UC_M68K_REG_D2, NONE)
            got[addr] = g.call(READ, ('w', addr)) & 0xFFFF
        effects.append({'people': people, 'held': got[0x10], 'first': got[0x51], 'current': got[0x0D]})

    # 0x1A clears a flag of the program's when it is set and the value is not 0
    flagged = []
    for value in (0, 1, 0x1234):
        M.reset(rec0)
        g.w8(g.a4 - 0x2A32, 1)
        flagged.append([0x1A, value, M.write(0x1A, value)])

    strings = []
    starts = [1, 0x11, 0x200, 0x330, 0x401, 0x402, 0x500, 0x8000, 0x8123, 0xB690]
    texts = [b'', b'A', b'Ab C', b'synthetic', bytes([0x41, 0x80, 0xFE, 0x20])]
    for addr in starts:
        for text in texts:
            M.reset(rec0)
            g.w(SRC, text + b'\0')
            M.log.clear()
            g.call(STR_WRITE, ('w', addr), ('l', SRC))
            strings.append({'op': 'write', 'addr': addr, 'text': list(text), 'writes': M.writes()})
        for text in texts[:4]:
            M.reset(rec0)
            c = class_of(addr)
            if c == 5:
                g.w(ADDR['words'] + 2 * addr, b''.join(bytes([0, x]) for x in text + b'\0'))
            elif c == 3:
                g.w(ADDR['script'] + addr - 0x8000, text + b'\0')
            M.log.clear()
            g.call(STR_READ, ('b', 1), ('w', addr))
            # where it was put is found from the writes, not assumed
            out = [(a4, v) for r, a4, v in M.writes() if r == 'a4']
            buf = bytes(v for _, v in sorted(out, reverse=True))
            strings.append({'op': 'read', 'addr': addr, 'text': list(text), 'result': list(buf.split(b'\0')[0])})

    ranges = []
    for addr, c in enumerate(classes):
        if ranges and ranges[-1][2] == c:
            ranges[-1][1] = addr
        else:
            ranges.append([addr, addr, c])
    OUT.write_text(json.dumps({'classes': ranges, 'special': special, 'cases': cases, 'strings': strings, 'effects': effects, 'flagged': flagged},
                              separators=(',', ':')) + '\n')
    print('classes', [[hex(a), hex(b), c] for a, b, c in ranges])
    print(len(special), 'special:', [hex(a) for a in special])


if __name__ == '__main__':
    main()
