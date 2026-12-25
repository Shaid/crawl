"""The 3D view and the map queries: the game's own composer (0x442FA) on
synthetic maps and wall definitions, with the three blitters stubbed. Writes
vectors/view.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/view.py
"""
import gzip
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/view.json.gz'
COMPOSE, WALL, DOOR, SQUARE, TILE = 0x442FA, 0x43BE0, 0x441C2, 0x43CF0, 0x40BEE
GEO, WALLS, AREA = SYN, SYN + 0x1000, SYN + 0x4000


class Rng:
    def __init__(self, seed):
        self.s = seed

    def next(self):
        self.s = (self.s * 1103515245 + 12345) & 0x7FFFFFFF
        return self.s >> 16


def planes(seed, density):
    """1,024 bytes; a wall nibble is set with probability density / 8."""
    r = Rng(seed)

    def nibble():
        return 1 + r.next() % 15 if r.next() % 8 < density else 0

    out = bytearray(nibble() << 4 | nibble() for _ in range(512))
    out += bytearray(r.next() % 256 for _ in range(512))
    return bytes(out)


def walls(seed):
    r = Rng(seed + 77)
    return bytes(0 if r.next() % 3 == 0 else 1 + r.next() % 255 for _ in range(3 * 780))


class View:
    def __init__(self):
        self.g = g = Gsf()
        g.stub_at(TILE, 'tile', 'bbwbb')
        g.stub_at(0x2B964, 'image', 'wwbbl')
        g.stub_at(0x2BB70, 'fill', 'wwwwb')
        for target in (0x2B544, 0x100EC, 0x2B564):
            g.stub_at(target, 'x', '')
        a4 = g.a4
        g.w32(a4 - 0x7F6, GEO)
        g.w32(a4 - 0x7F2, WALLS)
        g.w32(a4 - 0x2A26, AREA - 0x9600)

    def area(self, addr, value):
        self.g.w16(AREA + (addr - 0x4B00) * 2, value)

    def set(self, c):
        g, a4 = self.g, self.g.a4
        g.w(GEO, planes(c['map'], c['density']))
        g.w(WALLS, walls(c['map']))
        g.w8(a4 - 0x9CC, c['level'])
        self.area(0x4BC5, 1)
        self.area(0x4BE6, 1)
        self.area(0x4BC9, c['hour'])
        g.w8(a4 - 0x17A4, 0)
        g.w8(a4 - 0x17A6, c['sky'])
        g.w8(a4 - 0x17A5, 8)
        for slot in range(1, 4):
            g.w8(a4 - 0x3028 + slot, c['large'][slot - 1])

    def compose(self, c):
        self.set(c)
        # the backdrop reads the party's position and facing from their globals
        g, a4 = self.g, self.g.a4
        g.w8(a4 - 0x2805, c['x'])
        g.w8(a4 - 0x2803, c['y'])
        g.w8(a4 - 0x2802, c['facing'])
        self.g.calls.clear()
        self.g.call(COMPOSE, ('b', c['x']), ('b', c['y']), ('b', c['facing']), count=3000000)
        ops = []
        for name, *a in self.g.calls:
            if name == 'tile':
                ops.append(['tile', a[0], a[1], a[2]])
            elif name == 'image':
                ops.append(['sky', a[0], a[1], a[2]])
            elif name == 'fill':
                ops.append(['fill', a[0] * 8, a[1], a[2] * 8, a[3], a[4]])
        return ops

    def queries(self, c):
        """wall, door and square at every square of the map and its rim"""
        self.set(c)
        out = []
        for y in (-2, -1, 0, 1, 7, 14, 15, 16, 17):
            for x in (-2, -1, 0, 1, 7, 14, 15, 16, 17):
                for f in (0, 2, 4, 6):
                    args = (('b', x & 0xFF), ('b', y & 0xFF), ('b', f))
                    out.append([x, y, f, self.g.call(WALL, *args) & 0xFF, self.g.call(DOOR, *args) & 0xFF])
                out.append([x, y, self.g.call(SQUARE, ('b', x & 0xFF), ('b', y & 0xFF)) & 0xFF])
        return out


def tile_table():
    """[tile, bank, index] for every tile number: the drawer itself, not stubbed"""
    g = Gsf()
    g.stub_at(0x2B964, 'image', 'wwbbl')
    for bank in range(5):
        g.w32(g.a4 - 0x2FE + 4 * bank, 0x1000 * (bank + 1))
    out = []
    for tile in range(1, 0x428):
        g.calls.clear()
        g.call(TILE, ('b', 3), ('b', 4), ('w', tile), ('b', 1), ('b', 1))
        _, col, row, index, _, ptr = g.calls[0]
        assert (col, row) == (3, 4)
        out.append([tile, ptr // 0x1000 - 1, index])
    return out


def load_cases():
    """the wall set loader (0x44AE8) with the disk read stubbed by synthetic blocks"""
    g = Gsf()
    g.w32(g.a4 - 0x7F2, WALLS)
    g.w32(g.a4 - 0x2A26, AREA - 0x9600)
    blocks = {}

    def read():
        sp = g.uc.reg_read(UC_M68K_REG_A7)
        length_at, dest = g.r32(sp + 14), g.r32(sp + 18)
        g.w(dest, blocks['data'])
        g.w16(length_at, len(blocks['data']))
        return 0

    g.stub_at(0x22AC0, 'read', 'llbll', ret=read)
    g.stub_at(0x40B6E, 'tiles', 'bb')
    g.stub_at(0x41922, 'fail', '')
    out = []
    for n in range(240):
        r = Rng(n * 31 + 11)
        slot = 1 + n % 3
        parts = 1 + (r.next() % (4 - slot) if n % 4 == 0 else 0)
        set_id = [1, 2, 9, 15, 18, 19, 25, 29, 30, 36][r.next() % 10]
        dungeon = int(n % 5 != 0)
        blocks['data'] = walls(n)[:780 * parts]
        g.w(WALLS, bytes(3 * 780))
        g.w16(AREA + (0x4BE6 - 0x4B00) * 2, dungeon)
        g.w(g.a4 - 0x3028, bytes(4))
        g.calls.clear()
        g.call(0x44AE8, ('b', set_id), ('b', slot), count=3000000)
        tiles = [[c[1], c[2]] for c in g.calls if c[0] == 'tiles']
        flags = list(g.r(g.a4 - 0x3027, 3))
        data = g.r(WALLS, 3 * 780)
        out.append({'seed': n, 'parts': parts, 'set': set_id, 'slot': slot, 'dungeon': dungeon,
                    'tiles': tiles, 'flags': flags, 'sha': hashlib.sha256(data).hexdigest()})
    return out


def case(n):
    r = Rng(n * 7919 + 3)
    return {
        'map': n % 40 + 1, 'density': 1 + r.next() % 6, 'level': [0, 10, 5, 33][r.next() % 4],
        'x': r.next() % 16, 'y': r.next() % 16, 'facing': 2 * (r.next() % 4), 'hour': r.next() % 24,
        'sky': [9, 9, 15, 6][r.next() % 4], 'large': [int(r.next() % 6 == 0) for _ in range(3)],
    }


def generate():
    v = View()
    views = []
    for n in range(1200):
        c = case(n)
        c['ops'] = v.compose(c)
        views.append(c)
    queries = []
    for level in (0, 10, 5):
        c = {**case(1), 'level': level, 'density': 5}
        queries.append({**c, 'results': v.queries(c)})
    OUT.write_bytes(gzip.compress(json.dumps({'views': views, 'queries': queries, 'tiles': tile_table(), 'loads': load_cases()}, separators=(',', ':')).encode(), mtime=0))
    print(f"{len(views)} views, {sum(len(c['ops']) for c in views)} draw operations -> {OUT}")


if __name__ == '__main__':
    generate()
