"""The script address space: the game's own read / write routines on synthetic
memory. Writes vectors/script-mem.json (synthetic values only).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/script_mem.py

Every one of the 65,536 addresses is read once and written once. For each the
memory the routine touched is recorded, so the map is what the routine did, not
what its listing suggests.
"""
import json
import sys
from pathlib import Path

from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE
from unicorn.m68k_const import UC_M68K_REG_D2

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, STACK_TOP, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/script-mem.json'
READ, WRITE, STR_WRITE, STR_READ = 0x1C1AC, 0x1CB7A, 0x1CD2C, 0x1B9F4

# name, size, script address of element 0, bytes per address, a4 pointer offset
BLOCKS = [
    ('words4B', 0x800, 0x4B00, 2, 0x2A26),
    ('words7C', 0x800, 0x7C00, 2, 0x29E8),
    ('words7A', 0x400, 0x7A00, 2, 0x0F68),
    ('ecl', 0x1E00, 0x8000, 1, 0x0F6C),
]
ADDR = {'words4B': SYN, 'words7C': SYN + 0x1000, 'words7A': SYN + 0x2000, 'ecl': SYN + 0x3000}
REC, OTHER, REC_LEN = SYN + 0x6000, SYN + 0x7000, 0x1B2
STRBUF, SRC = 0x17A2, SYN + 0x8000


class Mem:
    def __init__(self):
        self.m = g = Gsf()
        for name, size, base, unit, off in BLOCKS:
            g.w32(g.a4 - off, ADDR[name] - base * unit)
        g.w32(g.a4 - 0x2A1A, REC)
        g.w32(g.a4 - 0x2A1E, OTHER)     # party list head: OTHER, then REC
        g.stub(0x7E48, 'jt7e48', 'b')
        g.stub(0x78C6, 'jt78c6', 'bb')
        self.data = g.hunks[1][0]
        self.data_end = g.hunks[-1][0] + len(g.hunks[-1][1])
        self.log = []
        for lo, hi in ((self.data, self.data_end - 1), (SYN, SYN + 0xFFFF)):
            g.uc.hook_add(UC_HOOK_MEM_READ, self._hook, 'r', begin=lo, end=hi)
            g.uc.hook_add(UC_HOOK_MEM_WRITE, self._hook, 'w', begin=lo, end=hi)
        self.base_data = g.r(self.data, self.data_end - self.data)

    def _hook(self, uc, access, address, size, value, kind):
        self.log.append((kind, address, size, value & ((1 << (8 * size)) - 1)))

    def where(self, a):
        for name, size, *_ in BLOCKS:
            if ADDR[name] <= a < ADDR[name] + size:
                return name, a - ADDR[name]
        # a string write to 0x7A00..0x7BFF also runs the byte loop of the
        # script block with that address: 0x600 bytes before the block
        if ADDR['ecl'] - 0x600 <= a < ADDR['ecl'] - 0x400:
            return 'preEcl', a - (ADDR['ecl'] - 0x600)
        if REC <= a < REC + REC_LEN:
            return 'rec', a - REC
        if OTHER <= a < OTHER + REC_LEN:
            return 'other', a - OTHER
        if SRC <= a < SRC + 0x100:
            return 'src', a - SRC
        g = self.m
        if self.data <= a < self.data_end:
            off = g.a4 - a
            if 0 <= STRBUF - off < 0x700:
                return 'str', STRBUF - off
            return 'a4', off
        raise AssertionError(f'access outside the model: {a:#x}')

    def reset(self, record=None):
        g = self.m
        for name, size, *_ in BLOCKS:
            g.w(ADDR[name], bytes(size))
        g.w(REC, record if record is not None else bytes(REC_LEN))
        g.w(OTHER, bytes(REC_LEN))
        g.w32(OTHER + 0x18E, REC)
        g.w(self.data, self.base_data)
        for _, _, base, unit, off in BLOCKS:
            pass
        for name, size, base, unit, off in BLOCKS:
            g.w32(g.a4 - off, ADDR[name] - base * unit)
        g.w32(g.a4 - 0x2A1A, REC)
        g.w32(g.a4 - 0x2A1E, OTHER)
        g.calls.clear()
        self.log.clear()

    def touched(self, kind):
        """Merged byte writes (or reads) outside the pointer cells."""
        out = {}
        for k, a, n, v in self.log:
            if k != kind:
                continue
            region, off = self.where(a)
            if region == 'a4' and off in (0x2A26, 0x29E8, 0x0F68, 0x0F6C, 0x2A1A, 0x2A1E, 0x2A19):
                continue
            for i in range(n):
                out[(region, off - i if region == 'a4' else off + i)] = (v >> (8 * (n - 1 - i))) & 0xFF
        return out

# ---- synthetic contents (the same formulas are in __tests__/script-mem.test.ts)

def word_at(addr):
    return (addr * 31 + 5) & 0xFFFF


def byte_at(addr):
    return (addr * 13 + 1) & 0xFF


class Rng:
    def __init__(self, seed):
        self.s = seed

    def next(self):
        self.s = (self.s * 1103515245 + 12345) & 0x7FFFFFFF
        return self.s >> 16


def record(seed):
    """A record of small and large values, so level tests go both ways."""
    r = Rng(seed)
    out = bytearray(r.next() & 0xFF for _ in range(REC_LEN))
    for o in range(0x10A, 0x11A):
        out[o] = r.next() % 4 if o < 0x112 else r.next() % 6
    out[0xE6] = r.next() % 6
    out[0x74] = 7 if r.next() & 1 else r.next() % 8
    for o in (0x197, 0x19B, 0x19C, 0x19D):
        out[o] = r.next() % 3
    out[0x1B] = 3 + r.next() % 23
    out[0:8] = b'abcdefg\0'[:8]
    out[0x18E:0x192] = bytes(4)
    return out


def fill(M):
    g = M.m
    for name, size, base, unit, _ in BLOCKS:
        if unit == 2:
            g.w(ADDR[name], b''.join(word_at(base + i).to_bytes(2, 'big') for i in range(size // 2)))
        else:
            g.w(ADDR[name], bytes(byte_at(base + i) for i in range(size)))


def party(M, kind):
    """0: record is first; 1: second; 2: not in the list (which then has two)."""
    g = M.m
    g.w32(g.a4 - 0x2A1E, REC if kind == 0 else OTHER)
    g.w32(OTHER + 0x18E, REC if kind == 1 else OTHER + 0x1000)
    g.w32(OTHER + 0x1000 + 0x18E, 0)
    g.w32(REC + 0x18E, 0)


NONE = 0xBEEF


def read(M, addr):
    M.log.clear()
    M.m.uc.reg_write(UC_M68K_REG_D2, NONE)
    return M.m.call(READ, ('w', addr)) & 0xFFFF


def effects(M):
    """Writes, as [region, offset, byte] with script-visible offsets."""
    return [[r, o, v] for (r, o), v in sorted(M.touched('w').items())]


def write(M, addr, value):
    M.log.clear()
    M.m.calls.clear()
    M.m.call(WRITE, ('w', addr), ('w', value))
    return effects(M), [list(c) for c in M.m.calls]


def kind_of(addr):
    for name, size, base, unit, _ in BLOCKS:
        if base <= addr < base + size // unit:
            return name
    return None


def default_read(addr):
    k = kind_of(addr)
    if k is None:
        return NONE
    return byte_at(addr) if k == 'ecl' else word_at(addr)


def default_write(addr, value):
    k = kind_of(addr)
    if k is None:
        return [], []
    for name, size, base, unit, _ in BLOCKS:
        if name == k:
            off = (addr - base) * unit
            data = [value >> 8, value & 0xFF] if unit == 2 else [value & 0xFF]
            return [[k, off + i, b] for i, b in enumerate(data)], []


PROBE_VALUES = [0, 1, 2, 3, 4, 7, 0x12, 0x7F, 0x80, 0x81, 0x87, 0x88, 0xB2, 0xB3, 0xFF, 0x1234]


def generate():
    M = Mem()
    g = M.m
    rec0 = record(1)

    def fresh(rec=rec0, who=1):
        M.reset(bytes(rec))
        fill(M)
        party(M, who)

    # 1. every address, read and written
    fresh()
    base_mem = [(ADDR[n], g.r(ADDR[n], s)) for n, s, *_ in BLOCKS]
    base_data = g.r(M.data, M.data_end - M.data)

    def restore():
        for a, b in base_mem:
            g.w(a, b)
        g.w(REC, bytes(rec0))
        g.w(M.data, base_data)

    reads, writes = [], []
    for addr in range(0x10000):
        v = read(M, addr)
        if v != default_read(addr):
            reads.append(addr)
    for addr in range(0x10000):
        eff, calls = write(M, addr, 0x1234)
        if eff or calls:
            restore()
        if (eff, calls) != tuple(default_write(addr, 0x1234)):
            writes.append(addr)
    special = sorted(set(reads) | set(writes))
    # class 4 and record addresses also differ only for some values
    probe = set(special)
    for addr in list(range(0x200)) + list(range(0x300, 0x400)) + list(range(0x4BE0, 0x4C00)) \
            + list(range(0x7C00, 0x7F80)) + list(range(0xC040, 0xC070)):
        for value in PROBE_VALUES:
            restore()
            eff, calls = write(M, addr, value)
            if (eff, calls) != tuple(default_write(addr, value)):
                probe.add(addr)
                break
    special = sorted(probe)

    # 2. the special addresses over several records, party places and values
    cases = []
    for i, addr in enumerate(special):
        for n in range(8):
            seed, who = 100 + n, n % 3
            rec = record(seed)
            fresh(rec, who)
            v = read(M, addr)
            value = PROBE_VALUES[(n + i) % len(PROBE_VALUES)] if n >= 4 else [0, 0x80, 0x87, 0x1234][n]
            eff, calls = write(M, addr, value)
            cases.append([addr, seed, who, None if v == NONE else v, value, eff, calls])
        for value in PROBE_VALUES:
            fresh(record(100), 1)
            eff, calls = write(M, addr, value)
            cases.append([addr, 100, 1, 'w', value, eff, calls])

    # 3. the record byte at +0x1B, all 256 values, through its one address
    table1b = []
    for addr in special:
        fresh()
        M.log.clear()
        read(M, addr)
        if ('rec', 0x1B) in M.touched('r'):
            for b in range(256):
                rec = record(1)
                rec[0x1B] = b
                fresh(rec)
                v = read(M, addr)
                table1b.append([addr, b, None if v == NONE else v])

    # 4. strings
    strings = []
    starts = [0x4B00, 0x4B10, 0x4EF0, 0x7A00, 0x7A33, 0x7C00, 0x7C01, 0x7F00, 0x8000, 0x8123, 0x9DF0]
    texts = [b'', b'A', b'Ab C', b'synthetic', bytes([0x41, 0x80, 0xFE, 0x20])]
    for addr in starts:
        for text in texts:
            fresh()
            g.w(SRC, text + b'\0')
            M.log.clear()
            g.call(STR_WRITE, ('w', addr), ('l', SRC))
            strings.append({'op': 'write', 'addr': addr, 'text': list(text), 'writes': effects(M)})
    for addr in starts:
        for text in texts[:4]:
            fresh()
            for name, size, base, unit, _ in BLOCKS:
                if base <= addr < base + size // unit:
                    off = (addr - base) * unit
                    cells = b''.join(bytes([0, c]) if unit == 2 else bytes([c]) for c in text + b'\0')
                    g.w(ADDR[name] + off, cells[:size - off])
            slot_at = g.a4 - STRBUF + 100
            g.call(STR_READ, ('b', 1), ('w', addr))
            got = g.r(slot_at, 100).split(b'\0')[0]
            strings.append({'op': 'read', 'addr': addr, 'text': list(text), 'result': list(got)})

    OUT.write_text(json.dumps({
        'readExceptions': reads, 'writeExceptions': writes, 'special': special,
        'cases': cases, 'table1b': table1b, 'strings': strings,
    }, separators=(',', ':')) + '\n')
    print(f'{len(special)} special addresses, {len(cases)} cases, {len(strings)} string cases -> {OUT}')


if __name__ == '__main__':
    generate()
