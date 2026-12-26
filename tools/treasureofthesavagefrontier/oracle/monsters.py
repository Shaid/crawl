"""Stored monsters and the script command that loads them, on made-up files:
the converters 0x2EF28 (character) and 0x2F52A (item), and command 0x0B
(0x27FA6) with the loader under it. File reads, pictures, allocation and the
operand reader are stubbed; stubs are named by what the oracle feeds them,
others by address. The case generators are Gateway's. Writes
vectors/monsters.json.gz and vectors/addmonsters.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/monsters.py
"""
import base64
import gzip
import importlib.util
import json
import random
import sys
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from harness import SYN, Tsf  # noqa: E402

VECTORS = HERE.parent / 'vectors'
CHARACTER, ITEM, ADD = 0x2EF28, 0x2F52A, 0x27FA6
WORDS = SYN + 0x4000


def gateway_loader():
    """Gateway's addmonsters oracle (its Loader class), without its harness."""
    saved = sys.modules.get('gsf')
    sys.modules['gsf'] = types.SimpleNamespace(SYN=SYN, Gsf=Tsf)
    spec = importlib.util.spec_from_file_location('gsf_add', ROOT / 'tools/gatewaytothesavagefrontier/oracle/addmonsters.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    if saved:
        sys.modules['gsf'] = saved
    return m


gw = gateway_loader()


class Loader(gw.Loader):
    def __init__(self):
        self.g = g = Tsf()
        self.files, self.ops, self.top = {}, [0, 0, 0], gw.HEAP
        self.data = g.hunks[1][0]
        self.base = g.r(self.data, len(g.hunks[1][1]))
        g.stub_at(0x1A6CC, 'skip', 'b')
        g.stub_at(0x1AF60, 'operand', 'b', ret=lambda: self.ops[g.calls[-1][1] - 1])
        for at in (0x3493C, 0x4CB82, 0x3BCA6, 0x3CEB0):
            g.stub_at(at, f'sub_{at:x}')
        g.stub_at(0x348C4, 'format', 'llll', ret=self._format)
        g.stub_at(0x2395C, 'read', 'llbll', ret=self._read)
        g.stub_at(0x347E6, 'alloc', 'lwl', ret=self._alloc)

    def run(self, files, commands, difficulty, state=0):
        g = self.g
        self.files, self.top = files, gw.HEAP
        # a fresh data hunk: the picture slots start over (9, as command 0x1C sets it)
        g.w(self.data, self.base)
        g.w8(g.a4 - 0x20C2, 9)
        g.w32(g.a4 - 0x2A40, gw.AREA)
        g.w16(gw.AREA + 0x99E8, difficulty)
        # the script words (A4-0x2A5A); word 0x44 sets the state the monsters come in
        g.w32(g.a4 - 0x2A5A, WORDS)
        g.w16(WORDS + 0x88, state)
        g.w(gw.HEAD, bytes(0x1B2))
        g.w32(g.a4 - 0x2A6C, gw.HEAD)
        g.w32(g.a4 - 0x2A54, gw.HEAD)
        g.w8(g.a4 - 0x363E, 0)
        g.w8(g.a4 - 0x20A2, 8)
        for c in commands:
            self.ops = list(c)
            g.calls.clear()
            g.call(ADD, count=20_000_000)
        out = []
        p = g.r32(gw.HEAD + 0x18E)
        while p:
            r = bytearray(g.r(p, 0x1B2))
            word = lambda o: int.from_bytes(r[o:o + 4], 'big')
            nxt, items, effects = word(0x18E), word(0x152), word(0xF2)
            for o in (0xF2, 0x152, 0x18E, 0x192):
                r[o:o + 4] = bytes(4)
            out.append([bytes(r), self.chain(items, 0x42, 0x2A), self.chain(effects, 10, 6)])
            p = nxt
        return out


def converters():
    g, r = Tsf(), random.Random(7)
    src, dst = SYN + 0x1000, SYN + 0x3000
    out = {'records': [], 'items': []}
    for kind, at, size, to, top, count in (('records', CHARACTER, 422, 0x1B2, 16, 60), ('items', ITEM, 63, 0x42, 0x29, 120)):
        for _ in range(count):
            stored = bytearray(r.randrange(256) for _ in range(size))
            stored[0] = r.randrange(top)
            g.w(src, bytes(stored))
            g.w(dst, bytes(to))
            g.call(at, ('l', src), ('w', 0), ('l', dst), count=4_000_000)
            out[kind].append([bytes(stored).hex(), g.r(dst, to).hex()])
    write('monsters', out)
    print(len(out['records']), 'records,', len(out['items']), 'items')


def write(name, value):
    (VECTORS / f'{name}.json.gz').write_bytes(gzip.compress(json.dumps(value, separators=(',', ':')).encode(), mtime=0))


def loading():
    lo, r, cases = Loader(), random.Random(11), []
    for _ in range(80):
        files = {'cha': {}, 'itm': {}, 'spc': {}}
        commands = []
        for ident in range(1, r.randrange(2, 7)):
            s = bytearray(r.randrange(256) for _ in range(422))
            s[0] = r.randrange(0, 15)
            files['cha'][ident] = s
            if r.random() < 0.5:
                files['itm'][ident] = b''.join(bytes([r.randrange(0x29)]) + bytes(r.randrange(256) for _ in range(62)) for _ in range(r.randrange(1, 4)))
            if r.random() < 0.5:
                files['spc'][ident] = bytes(r.randrange(256) for _ in range(9 * r.randrange(1, 4)))
            commands.append((ident, r.choice([0, 1, 2, 5, 40]), r.choice([1, 2, 3, 4, 5, 6, r.randrange(1, 200)])))
        difficulty = r.choice([0, 1, 2, 3, 4, 5, 9])
        for st in files['cha'].values():
            if r.random() < 0.8:
                st[0x197] = 1
            if r.random() < 0.3:
                st[0xF7] = 0x80
        state = r.choice([0, 0, 0, 1, 5, 9, 10, 300])
        out = lo.run(files, commands, difficulty, state)
        cases.append({
            'files': {k: {str(i): base64.b64encode(bytes(v)).decode() for i, v in f.items()} for k, f in files.items()},
            'commands': commands, 'difficulty': difficulty, 'state': state, 'out': gw.pack(out),
        })
    write('addmonsters', cases)
    print(len(cases), 'cases,', sum(len(c['out']) for c in cases), 'monsters')


if __name__ == '__main__':
    converters()
    loading()
