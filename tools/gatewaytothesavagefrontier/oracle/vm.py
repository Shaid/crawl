"""The script commands that compute, branch or move values: the game's own
handlers (dispatcher 0x2E71C) on synthetic scripts and parties. Writes
vectors/vm.json.gz (synthetic values only).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/vm.py

The operand loader, the reader and the writer run as the game's code. Dice,
saves, attacks, damage, item removal, printing and the allocator are stubs that
record their arguments.
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN  # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_D0  # noqa: E402
from script_mem import ADDR, BLOCKS, REC_LEN, Mem, Rng, fill, record  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/vm.json.gz'
DISPATCH, PC0 = 0x2E71C, 0x8100
MEMBERS = SYN + 0x10000      # 0x400 apart
ITEMS = SYN + 0x18000        # 0x40 apart
EFFECTS = SYN + 0x1A000      # 0x10 apart
HEAP = SYN + 0x20000


class Vm:
    # run before each dispatch, for a routine that needs a table the game builds
    prepare = None

    def __init__(self):
        self.M = M = Mem()
        g = M.m
        g.stubs.clear()
        self.seq = None
        self.members = []
        for off, name, args in ((0x780C, 'random', 'w'), (0x7EAE, 'dice', 'bb'), (0x7EB4, 'save', 'lbb'),
                                (0x7EC0, 'attack', 'lb'), (0x7EDE, 'harm', 'wl'), (0x7C92, 'print', 'bbbbbbbl'),
                                (0x7AB2, 'free', 'lwl'), (0x7D1C, 'leave', 'bb'), (0x7E0C, 'status', 'l'),
                                (0x7DCA, 'removeItem', 'll'), (0x7DEE, 'recalc', 'l'), (0x7B72, 'key', ''),
                                (0x7A6A, 'sleep', 'w'), (0x7860, 'x4680a', '')):
            g.stub(off, name, args, ret=self._ret(name))
        self.heap = HEAP
        g.stub(0x7ADC, 'alloc', 'lwl', ret=self._alloc)

    def _ret(self, name):
        def value():
            if name in ('random', 'dice', 'save', 'attack'):
                v = self.seq.next()
                args = self.M.m.calls[-1]
                if name == 'random':
                    v = v % max(1, args[1])
                elif name == 'dice':
                    v = args[1] + v % (args[1] * max(0, args[2] - 1) + 1)
                else:
                    v = v & 1
                self.M.m.calls[-1] = (*args, v & 0xFF)
                return v & 0xFF
            return 0
        return value

    def _alloc(self):
        _, ptr, size, _pool = self.M.m.calls.pop()
        g = self.M.m
        g.w32(ptr, self.heap)
        g.w(self.heap, bytes(size))
        self.heap += (size + 15) & ~15
        return 0

    def index(self, ptr):
        return (ptr - MEMBERS) // 0x400 if MEMBERS <= ptr < ITEMS else -1

    def run(self, case):
        M, g = self.M, self.M.m
        M.reset(bytes(REC_LEN))
        if self.prepare:
            self.prepare()
        fill(M)
        for base, values in case['words']:
            g.w(ADDR['words4B'] + (base - 0x4B00) * 2, b''.join(v.to_bytes(2, 'big') for v in values))
        g.w(ADDR['ecl'] + (PC0 - 0x8000), bytes(case['code']))
        g.w16(ADDR['words7C'] + 0x33E * 2, len(case['members']))
        ni = ne = 0
        for i, m in enumerate(case['members']):
            at = MEMBERS + 0x400 * i
            rec = record(m['seed'])
            rec[0x1E:0x1E + 0x54] = bytes(m['spells'])
            rec[0x19B] = m['able']
            for off, value in m.get('rec', []):
                rec[off] = value
            for field, value in ((0x18E, at + 0x400 if i + 1 < len(case['members']) else 0), (0xF2, 0), (0x152, 0)):
                rec[field:field + 4] = value.to_bytes(4, 'big')
            link = 0x152
            prev = None
            for it in m['items']:
                p = ITEMS + 0x40 * ni
                ni += 1
                cell = bytearray(0x40)
                cell[0x2E:0x2E + len(it)] = bytes(it)
                g.w(p, cell)
                if prev is None:
                    rec[link:link + 4] = p.to_bytes(4, 'big')
                else:
                    g.w32(prev + 0x2A, p)
                prev = p
            prev = None
            for eff in m['effects']:
                p = EFFECTS + 0x10 * ne
                ne += 1
                # a number, or (number, the data byte)
                ident, data = eff if isinstance(eff, list) else (eff, 0)
                g.w(p, bytes([ident, 0, 0, 0, data]) + bytes(11))
                if prev is None:
                    rec[0xF2:0xF6] = p.to_bytes(4, 'big')
                else:
                    g.w32(prev + 6, p)
                prev = p
            g.w(at, rec)
        a4 = g.a4
        cur = MEMBERS + 0x400 * case['current']
        g.w32(a4 - 0x2A1E, MEMBERS)
        g.w32(a4 - 0x2A1A, cur)
        g.w32(a4 - 0x316A, cur)
        self.heap = HEAP
        head = 0
        for pc in case['stack']:
            node = self.heap
            self.heap += 16
            g.w16(node, pc)
            g.w32(node + 2, head)
            head = node
        g.w32(a4 - 0xE26, head)
        g.w16(a4 - 0xF6E, PC0)
        g.w8(a4 - 0xDE0, case['code'][0])
        for i, f in enumerate(case['flags']):
            g.w8(a4 - 0xE1E + i, f)
        g.w8(a4 - 0xE2E, case['leave'])
        g.w8(a4 - 0xE2D, case['leave'])
        self.seq = Rng(case['seed'])
        g.calls.clear()
        M.log.clear()
        # fixed registers: the two prefix tests of a string compare read a
        # register they have not set when the tested string is the longer one;
        # not zero here, which gives the plain prefix meaning
        for n in range(1, 8):
            g.uc.reg_write(UC_M68K_REG_D0 + n, 0x01010101)
        g.call(DISPATCH, count=2000000)
        writes = [[r, o, v] for (r, o), v in sorted(M.touched('w').items()) if r in ('words4B', 'words7C', 'words7A', 'ecl')]
        stack, node = [], g.r32(a4 - 0xE26)
        while node:
            stack.insert(0, g.r16(node))
            node = g.r32(node + 2)
        calls = []
        for name, *args in g.calls:
            if name == 'random':
                calls.append([name, args[0], args[1]])
            elif name == 'dice':
                calls.append([name, args[0], args[1], args[2]])
            elif name == 'save':
                calls.append([name, self.index(args[0]), args[1], args[2], args[3]])
            elif name == 'attack':
                calls.append([name, self.index(args[0]), args[1], args[2]])
            elif name == 'harm':
                calls.append([name, self.index(args[1]), args[0]])
            elif name == 'removeItem':
                calls.append([name, self.index(args[0]), (args[1] - ITEMS) // 0x40])
            elif name == 'recalc':
                calls.append([name, self.index(args[0])])
        return {
            'pc': g.r16(a4 - 0xF6E), 'stack': stack,
            'flags': list(g.r(a4 - 0xE1E, 6)), 'stopped': g.r(a4 - 0x3160, 1)[0],
            'restart': g.r(a4 - 0x3161, 1)[0] if case['code'][0] == 0x20 else 0,
            'current': self.index(g.r32(a4 - 0x2A1A)), 'missed': g.r(a4 - 0xE38, 1)[0],
            'writes': writes, 'calls': calls,
        }


class Gen:
    def __init__(self, seed):
        self.r = Rng(seed)

    def n(self, k):
        return self.r.next() % k

    def small(self):
        return self.n(8) if self.n(4) else self.n(256)

    def num(self):
        k = self.n(4)
        if k == 0:
            return [0, self.small()]
        if k == 1:
            v = self.n(16) if self.n(3) else self.n(65536)
            return [2, v & 0xFF, v >> 8]
        a = 0x4C00 + self.n(16)       # cells the case fills with small numbers
        return [1 if k == 2 else 3, a & 0xFF, a >> 8]

    def byte(self, v):
        return [0, v & 0xFF]

    def address(self):
        lo, hi = [(0x4C40, 16), (0x7E00, 16), (0x7A10, 16), (0x9000, 16), (0x7C20, 16)][self.n(5)]
        a = lo + self.n(hi)
        return [1, a & 0xFF, a >> 8]

    def target(self):
        a = 0x8100 + self.n(512)
        return [1, a & 0xFF, a >> 8]

    def text(self):
        chars = [self.n(3) + 1 if self.n(2) else 32 + self.n(3) for _ in range(self.n(6))]
        # six-bit packing: codes 1..31 stand for 0x41.., 32..63 for themselves
        bits = ''.join(format(c, '06b') for c in chars)
        bits += '0' * (-len(bits) % 8)
        data = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
        return [0x80, len(data), *data]

    def textcell(self):
        a = 0x4C60 + 8 * self.n(2)
        return [0x81, a & 0xFF, a >> 8]

    def members(self):
        out = []
        for _ in range(1 + self.n(5)):
            spells = [self.n(12) if self.n(8) == 0 else 0 for _ in range(0x54)]
            out.append({
                'seed': 1 + self.n(9999), 'spells': spells, 'able': self.n(2),
                'items': [[self.n(4), 0, self.n(2), self.n(2), self.n(2)] for _ in range(self.n(3))],
                'effects': [self.n(6) for _ in range(self.n(3))],
            })
        return out


def operands(g, op):
    if op in (0x00, 0x0D, 0x13, 0x31) or 0x16 <= op <= 0x1B:
        return []
    if op in (0x01, 0x02):
        return [g.target()]
    if op == 0x03:
        if g.n(2):
            return [g.num(), g.num()]
        return [g.text() if g.n(2) else g.textcell() for _ in range(2)]
    if op in (0x04, 0x05, 0x07):
        return [g.num(), g.num(), g.address()]
    if op == 0x06:
        return [g.num(), [0, 1 + g.n(9)], g.address()]
    if op == 0x08:
        return [g.num(), g.address()]
    if op == 0x09:
        return [g.num() if g.n(3) else g.text(), g.address()]
    if op == 0x0A:
        return [g.byte(g.n(7) | (0x80 if g.n(2) else 0))]
    if op == 0x14:
        return [g.byte(g.n(3)) for _ in range(4)]
    if op in (0x25, 0x26):
        count = 1 + g.n(4)
        return [g.byte(g.n(6)), g.byte(count), *[g.target() for _ in range(count)]]
    if op == 0x2A:
        return [g.address(), g.byte(g.n(12)), g.address()]
    if op == 0x2E:
        flags = g.n(8) if g.n(3) == 0 else (0x80 | (g.n(8) << 4) & 0x70 | g.n(8))
        return [g.byte(flags), g.byte((1 + g.n(3)) | (0x80 if g.n(2) else 0)), g.byte(2 + g.n(7)),
                g.byte(g.n(5)), g.byte(g.n(8) | (0x80 if g.n(3) == 0 else 0))]
    if op in (0x2F, 0x30):
        return [g.num(), g.num(), g.address()]
    if op in (0x32, 0x40):
        named = g.n(2) == 0
        return [g.byte(g.n(4)), g.byte(1 if named else 0), g.byte(g.n(2)), g.byte(g.n(2))]
    if op == 0x35:
        return [g.num(), g.address(), g.num()]
    if op == 0x3B:
        return [g.byte(1 + g.n(11)), g.address(), g.address()]
    if op == 0x3F:
        return [g.byte(g.n(6))]
    raise ValueError(op)


OPS = [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0D, 0x13, 0x14,
       0x16, 0x17, 0x18, 0x19, 0x1A, 0x1B, 0x25, 0x26, 0x2A, 0x2E, 0x2F, 0x30, 0x31, 0x32, 0x35,
       0x3B, 0x3F, 0x40]


def make_case(op, n):
    g = Gen(op * 1000 + n + 1)
    members = g.members()
    code = [op]
    for o in operands(g, op):
        code += o
    flags = [0] * 6
    if 0x16 <= op <= 0x1B:
        flags = [g.n(2) for _ in range(6)]
        skipped = n % 0x41                      # every command byte is skipped once
        code += [skipped] + [0, 1] * 16
    words = [[0x4C00, [g.n(10) if g.n(4) else g.n(65536) for _ in range(16)]]]
    for base in (0x4C60, 0x4C68):
        t = [0x41 + g.n(3) for _ in range(g.n(5))]
        words.append([base, t + [0] * (8 - len(t))])
    return {
        'code': code, 'members': members, 'current': g.n(len(members)), 'flags': flags, 'words': words,
        'stack': [0x8100 + g.n(256) for _ in range(g.n(3))], 'seed': 7 + n, 'leave': g.n(2),
    }


def generate():
    vm = Vm()
    cases = []
    for op in OPS:
        for n in range(400 if op == 0x2E else 65 * 2 if 0x16 <= op <= 0x1B else 40):
            case = make_case(op, n)
            case['want'] = vm.run(case)
            for m in case['members']:
                m['spells'] = [[i, v] for i, v in enumerate(m['spells']) if v]
            cases.append(case)
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(f'{len(cases)} cases over {len(OPS)} commands -> {OUT}')


if __name__ == '__main__':
    generate()
