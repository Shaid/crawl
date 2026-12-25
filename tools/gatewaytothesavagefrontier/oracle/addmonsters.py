"""The script command addMonsters (0x2CCCA) whole, with the game's monster
loader 0x334E6 under it: only file reads, pictures, allocation and the operand
reader are stubbed. Writes vectors/addmonsters.json.gz (made-up monsters).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/addmonsters.py
    ... --stored FILE OUT   (FILE: json of {cha,itm,spc: {id: base64}}; output
                             goes to OUT and holds the user's data: keep it in /tmp)
"""
import base64
import gzip
import json
import random
import struct
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A7

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/addmonsters.json.gz'
AREA, HEAD, HEAP, NAME = SYN + 0x2000, SYN + 0x200, SYN + 0x10000, SYN + 0x100


class Loader:
    def __init__(self):
        self.g = g = Gsf()
        self.files, self.ops, self.top = {}, [0, 0, 0], HEAP
        g.stub(0x7F56, 'skip', 'b')
        g.stub(0x7F44, 'operand', 'b', ret=lambda: self.ops[g.calls[-1][1] - 1])
        for off, name in ((0x7AC4, 'dir'), (0x74A6, 'x74a6'), (0x79B6, 'picture'), (0x7968, 'release')):
            g.stub(off, name)
        g.stub(0x7AD6, 'format', 'llll', ret=self._format)
        g.stub(0x7E4E, 'read', 'llbll', ret=self._read)
        g.stub(0x7ADC, 'alloc', 'lwl', ret=self._alloc)

    def _format(self):
        # args: format, "Mon", "Cha"/"Spc"/"Itm", directory
        kind = self.g.r(self.g.calls[-1][3], 3).decode().lower()
        self.g.w(NAME, kind.encode() + b'\0')
        return NAME

    def _read(self):
        _, name, _zero, ident, length, buf = self.g.calls[-1]
        data = self.files[self.g.r(name, 3).decode()].get(ident, b'')
        self.g.w16(length, len(data))
        if data:
            self.g.w(buf, data)
        return 0

    def _alloc(self):
        _, at, size, _pool = self.g.calls[-1]
        p = self.top
        self.top += (size + 15) & ~15
        self.g.w(p, bytes(size))
        self.g.w32(at, p)
        return p

    def chain(self, p, size, link):
        out = []
        while p:
            b = bytearray(self.g.r(p, size))
            p = struct.unpack_from('>I', b, link)[0]
            b[link:link + 4] = bytes(4)
            out.append(bytes(b))
        return out

    def run(self, files, commands, difficulty):
        """commands: [(id, count, picture)] as the script words give them"""
        g = self.g
        self.files, self.top = files, HEAP
        g.w32(g.a4 - 0x2A26, AREA)
        g.w16(AREA + 0x99E8, difficulty)
        g.w(HEAD, bytes(0x1B2))
        g.w32(g.a4 - 0x2A1E, HEAD)
        g.w32(g.a4 - 0x2A1A, HEAD)
        g.w8(g.a4 - 0x3166, 0)
        g.w8(g.a4 - 0xE28, 8)
        for c in commands:
            self.ops = list(c)
            g.calls.clear()
            g.call(0x2CCCA, count=20_000_000)
        out = []
        p = g.r32(HEAD + 0x18E)
        while p:
            r = bytearray(g.r(p, 0x1B2))
            word = lambda o: struct.unpack_from('>I', r, o)[0]
            nxt, items, effects = word(0x18E), word(0x152), word(0xF2)
            for o in (0xF2, 0x152, 0x18E, 0x192):
                r[o:o + 4] = bytes(4)
            out.append([bytes(r), self.chain(items, 0x42, 0x2A), self.chain(effects, 10, 6)])
            p = nxt
        return out


def pack(people):
    return [[r.hex(), [i.hex() for i in items], [e.hex() for e in effects]] for r, items, effects in people]


def main():
    lo = Loader()
    if len(sys.argv) > 1 and sys.argv[1] == '--stored':
        js = json.loads(Path(sys.argv[2]).read_text())
        files = {k: {int(i): base64.b64decode(v) for i, v in js[k].items()} for k in ('cha', 'itm', 'spc')}
        cases = []
        for ident in sorted(files['cha']):
            for d in range(5):
                cases.append({'id': ident, 'count': 2, 'difficulty': d, 'out': pack(lo.run(files, [(ident, 2, 1)], d))})
        Path(sys.argv[3]).write_text(json.dumps(cases))
        print(len(cases), 'cases')
        return
    r = random.Random(11)
    cases = []
    for n in range(80):
        files = {'cha': {}, 'itm': {}, 'spc': {}}
        commands = []
        for ident in range(1, r.randrange(2, 4)):
            s = bytearray(r.randrange(256) for _ in range(422))
            s[0] = r.randrange(0, 15)
            files['cha'][ident] = s
            if r.random() < 0.5:
                files['itm'][ident] = b''.join(bytes([r.randrange(0x29)]) + bytes(r.randrange(256) for _ in range(62)) for _ in range(r.randrange(1, 4)))
            if r.random() < 0.5:
                files['spc'][ident] = bytes(r.randrange(256) for _ in range(9 * r.randrange(1, 4)))
            commands.append((ident, r.choice([0, 1, 2, 5, 40]), r.randrange(1, 200)))
        difficulty = r.choice([0, 1, 2, 3, 4, 5, 9])
        for st in files['cha'].values():
            if r.random() < 0.8:
                st[0x197] = 1                       # record byte 0x19C: the other side
            if r.random() < 0.3:
                st[0xF7] = 0x80
        out = lo.run(files, commands, difficulty)
        cases.append({
            'files': {k: {str(i): base64.b64encode(bytes(v)).decode() for i, v in f.items()} for k, f in files.items()},
            'commands': commands, 'difficulty': difficulty, 'out': pack(out),
        })
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'cases,', sum(len(c['out']) for c in cases), 'monsters;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
