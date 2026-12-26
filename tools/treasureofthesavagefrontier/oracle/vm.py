"""The computing script commands on Treasures' handlers (dispatcher 0x2A108),
with Gateway's generator and runner and Treasures' addresses. Writes
vectors/vm.json.gz (synthetic values only).

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/vm.py

The operand loader, the reader and the writer run as the game's code. Dice,
saves, attacks, damage, item removal, printing and the allocator are stubs.
"""
import gzip
import importlib.util
import json
import sys
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
import script_mem as sm  # noqa: E402
from harness import SYN  # noqa: E402

OUT = HERE.parent / 'vectors/vm.json.gz'
DISPATCH = 0x2A108
# Gateway's A4 offset -> Treasures' (the pairs the matched routines name)
A4MAP = {0xF6E: 0x21FC, 0xE26: 0x20C0, 0xE1E: 0x20B8, 0xE2E: 0x20C7, 0xE2D: 0x20C6, 0xDE0: 0x207E,
         0x3160: 0x3638, 0x3161: 0x3639, 0xE38: -0x297, 0x316A: 0x3642, 0x2A1E: 0x2A6C, 0x2A1A: 0x2A54}
# Gateway's jump-table offset of a stubbed routine -> Treasures' routine
STUBS = {0x780C: 0x40DE2, 0x7EAE: 0x1D944, 0x7EB4: 0x1D8A0, 0x7EC0: 0x1D758, 0x7EDE: 0x1C198,
         0x7C92: 0x277A6, 0x7AB2: 0x34B4A, 0x7D1C: 0x268B8, 0x7E0C: 0x242D4, 0x7DCA: 0x24EAA,
         0x7DEE: 0x24700, 0x7B72: 0x41980, 0x7A6A: 0x34E72, 0x7860: 0x408F2, 0x7ADC: 0x347E6}


class A4(int):
    def __sub__(self, off):
        return int(self) - A4MAP[off]


class Mem(sm.Mem):
    def __init__(self):
        super().__init__()
        g = self.m
        g.a4 = A4(g.a4)
        g.stub = lambda off, name, args='', ret=0: g.stub_at(STUBS[off], name, args, ret=ret)

    def reset(self, rec):
        g = self.m
        g.w(self.data, self.base_data)
        a4 = int(g.a4)
        for name, size, base, unit, off in sm.BLOCKS:
            g.w(sm.ADDR[name], self.images[name])
            g.w32(a4 - off, sm.ADDR[name] - base * unit)
        self.log.clear()

    def touched(self, kind):
        # byte by byte, under the names Gateway's runner keeps
        kept = {'words': 'words4B', 'engine': 'words7C', 'script': 'ecl'}
        out = {}
        for k, address, size, value in self.log:
            if k != kind:
                continue
            for i in range(size):
                for name, length, *_ in sm.BLOCKS:
                    if sm.ADDR[name] <= address + i < sm.ADDR[name] + length:
                        out[(kept[name], address + i - sm.ADDR[name])] = (value >> (8 * (size - i - 1))) & 0xFF
        return out


# Gateway's oracle module, with our memory under its names (the word region is
# given biased so that its 0x4B00-based sums land at twice the script address)
def load_gateway():
    names = {'words4B': 'words', 'words7C': 'engine', 'ecl': 'script'}
    addr = {k: sm.ADDR[v] for k, v in names.items()}
    addr['words4B'] += 0x4B00 * 2
    sys.modules['gsf'] = types.SimpleNamespace(SYN=SYN)
    fake = types.ModuleType('script_mem')
    fake.__dict__.update(ADDR=addr, BLOCKS=sm.BLOCKS, REC_LEN=sm.REC_LEN, Mem=Mem, Rng=sm.Rng,
                         fill=lambda M: None, record=sm.record)
    sys.modules['script_mem'] = fake
    spec = importlib.util.spec_from_file_location('gsf_vm', ROOT / 'tools/gatewaytothesavagefrontier/oracle/vm.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    sys.modules['script_mem'] = sm
    m.DISPATCH = DISPATCH
    return m


gw = load_gateway()


class Gen(gw.Gen):
    """Operands at addresses this game can read and write."""

    def num(self):
        k = self.n(4)
        if k == 0:
            return [0, self.small()]
        if k == 1:
            v = self.n(16) if self.n(3) else self.n(65536)
            return [2, v & 0xFF, v >> 8]
        a = 0x200 + self.n(16)
        return [1 if k == 2 else 3, a & 0xFF, a >> 8]

    def address(self):
        a = [0x240, 0x300, 0x280, 0x9000, 0x2C0][self.n(5)] + self.n(16)
        return [1, a & 0xFF, a >> 8]

    def textcell(self):
        a = 0x260 + 8 * self.n(2)
        return [0x81, a & 0xFF, a >> 8]


def make_case(op, n):
    g = Gen(op * 1000 + n + 1)
    members = g.members()
    code = [op]
    for o in gw.operands(g, op):
        code += o
    flags = [0] * 6
    if 0x16 <= op <= 0x1B:
        flags = [g.n(2) for _ in range(6)]
        code += [n % 0x45] + [0, 1] * 16    # every command byte is skipped once
    words = [[0x200, [g.n(10) if g.n(4) else g.n(65536) for _ in range(16)]]]
    for base in (0x260, 0x268):
        t = [0x41 + g.n(3) for _ in range(g.n(5))]
        words.append([base, t + [0] * (8 - len(t))])
    return {
        'code': code, 'members': members, 'current': g.n(len(members)), 'flags': flags, 'words': words,
        'stack': [0x8100 + g.n(256) for _ in range(g.n(3))], 'seed': 7 + n, 'leave': g.n(2),
    }


def main():
    vm = gw.Vm()
    cases, failed = [], {}
    for op in gw.OPS:
        for n in range(200 if op == 0x2E else 70 if 0x16 <= op <= 0x1B else 40):
            case = make_case(op, n)
            try:
                case['want'] = vm.run(case)
            except Exception as e:
                failed.setdefault(op, f'{e}'[:80])
                vm = gw.Vm()
                break
            for m in case['members']:
                m['spells'] = [[i, v] for i, v in enumerate(m['spells']) if v]
            cases.append(case)
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(f'{len(cases)} cases over {len(gw.OPS) - len(failed)} commands -> {OUT}')
    for op, e in failed.items():
        print(f'  command {op:#04x} failed in the harness: {e}')


if __name__ == '__main__':
    main()
