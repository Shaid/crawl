"""The 3D view and the map queries: Treasures' composer and wall routines on the
same synthetic maps and wall definitions as Gateway's oracle. Writes
vectors/view.json.gz. A tile is bank * 256 + index here (banks: 0 universal,
1..3 the wall slots); the sun, moon and third picture are ['sky', col, row, n].

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/view.py
"""
import gzip
import hashlib
import importlib.util
import json
import sys
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
GSF = ROOT / 'tools/gatewaytothesavagefrontier'
sys.path.insert(0, str(HERE))
from harness import SYN, Tsf  # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7  # noqa: E402

sys.modules['gsf'] = types.SimpleNamespace(SYN=SYN, Gsf=Tsf)
_spec = importlib.util.spec_from_file_location('gsf_view', GSF / 'oracle/view.py')
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)
OUT = HERE.parent / 'vectors/view.json.gz'

base.COMPOSE, base.WALL, base.DOOR, base.SQUARE = 0x3EA7E, 0x3E3B6, 0x3E946, 0x3E4B4
IMAGE, FILL, LOADER = 0x27004, 0x27270, 0x3F22C
# the script words the composer reads; the rest of Gateway's numbers have no use here
OUTDOOR, LIT, HOUR = 0x40, 0x13, 8
GEO, WALLS, WORDS = base.GEO, base.WALLS, base.AREA


class View(base.View):
    def __init__(self):
        self.g = g = Tsf()
        # a tile: (x, y, first word of the bank's image data, index), places in quarter cells from 8000
        g.stub_at(g.jt(0x76F8), 'tile', 'wwww')
        for bank in range(5):
            data = SYN + 0x7000 + 16 * bank
            g.w16(data, 1000 * (bank + 1))
            g.w32(g.a4 + 0xA0C + 4 * bank, data)
        g.stub_at(IMAGE, 'image', 'wwbbl')
        g.stub_at(FILL, 'fill', 'wwwwb')
        for target in (0x26B50, 0x10056, 0x26B70, 0x4098E):
            g.stub_at(target, 'x', '')
        g.w32(g.a4 + 0x512, GEO)
        g.w32(g.a4 + 0x516, WALLS)
        g.w32(g.a4 - 0x2A5A, WORDS)
        # the program's own words keep Gateway's numbers (door rule: 0x4BE6)
        g.w32(g.a4 - 0x2A40, WORDS + 0x1000 - 2 * 0x4B00)

    def word(self, addr, value):
        self.g.w16(WORDS + 2 * addr, value)

    def set(self, c, lit=1, outdoor=0, hour_word=None):
        g, a4 = self.g, self.g.a4
        g.w(GEO, base.planes(c['map'], c['density']))
        g.w(WALLS, base.walls(c['map']))
        g.w8(a4 + 0x2A0, c['level'])
        self.word(OUTDOOR, outdoor)
        self.word(LIT, lit)
        self.word(HOUR, c['hour'])
        g.w8(a4 - 0x2A33, 5)
        g.w8(a4 - 0x2A32, 0)
        g.w16(WORDS + 0x1000 + 2 * (0x4BE6 - 0x4B00), 1)
        g.w8(a4 + 0x510, c['sky'])
        g.w8(a4 - 0x2A34, 8)
        for slot in range(1, 4):
            g.w8(a4 - 0x3102 + slot, c['large'][slot - 1])

    def compose(self, c, **how):
        g, a4 = self.g, self.g.a4
        self.set(c, **how)
        g.w8(a4 - 0x2A3B, c['x'])
        g.w8(a4 - 0x2A39, c['y'])
        g.w8(a4 - 0x2A38, c['facing'])
        g.calls.clear()
        g.call(base.COMPOSE, ('b', c['x']), ('b', c['y']), ('b', c['facing']), count=3000000)
        ops = []
        for name, *a in g.calls:
            if name == 'tile':
                # one number for a tile here: bank * 256 + index
                ops.append(['tile', (a[1] - 8004) // 4, (a[0] - 8004) // 4, (a[2] // 1000 - 1) * 256 + a[3]])
            elif name == 'image':
                ops.append(['sky', a[0], a[1], a[2]])
            elif name == 'fill':
                ops.append(['fill', a[0] * 8, a[1], a[2] * 8, a[3], a[4]])
        return ops


def load_cases():
    """the wall set loader (0x3F22C) with the disk read stubbed by synthetic blocks"""
    v = View()
    g = v.g
    blocks = {}

    def read():
        sp = g.uc.reg_read(UC_M68K_REG_A7)
        length_at, dest = g.r32(sp + 14), g.r32(sp + 18)
        g.w(dest, blocks['data'])
        g.w16(length_at, len(blocks['data']))
        return 0

    g.stub_at(g.jt(0x7E4E), 'read', '', ret=read)
    g.stub_at(g.jt(0x7950), 'tiles', 'bb')
    for name, off in (('fail', 0x790E), ('open', 0x7A5E), ('name', 0x7A70), ('free', 0x7D04)):
        g.stub_at(g.jt(off), name, '')
    out = []
    for n in range(240):
        r = base.Rng(n * 31 + 11)
        slot = 1 + n % 3
        parts = 1 + (r.next() % (4 - slot) if n % 4 == 0 else 0)
        set_id = [1, 2, 9, 15, 18, 19, 25, 29, 30, 36][r.next() % 10]
        blocks['data'] = base.walls(n)[:780 * parts]
        g.w(WALLS, bytes(3 * 780))
        v.word(OUTDOOR, 0)
        g.w(g.a4 - 0x3102, bytes(4))
        g.w32(g.a4 - 0x642E, 0)
        g.calls.clear()
        g.call(LOADER, ('b', set_id), ('b', slot), count=3000000)
        out.append({'seed': n, 'parts': parts, 'set': set_id, 'slot': slot,
                    'tiles': [[c[1], c[2]] for c in g.calls if c[0] == 'tiles'],
                    'flags': list(g.r(g.a4 - 0x3101, 3)), 'sha': hashlib.sha256(g.r(WALLS, 3 * 780)).hexdigest()})
    return out


def main():
    # the same cases as Gateway's vectors
    ref = json.loads(gzip.decompress((GSF / 'vectors/view.json.gz').read_bytes()))
    v = View()
    views = []
    for n in range(len(ref['views'])):
        c = base.case(n)
        c['ops'] = v.compose(c)
        views.append(c)
    # nothing is drawn while word 0x13 is 0
    dark = v.compose(base.case(1), lit=0)
    queries = []
    for q in ref['queries']:
        c = {k: val for k, val in q.items() if k != 'results'}
        queries.append({**c, 'results': v.queries(c)})
    OUT.write_bytes(gzip.compress(json.dumps({'views': views, 'queries': queries, 'unlit': dark, 'loads': load_cases()}, separators=(',', ':')).encode(), mtime=0))


if __name__ == '__main__':
    main()
