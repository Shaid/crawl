"""Movement, doors and the clock: the game's own routines on synthetic maps and
parties (drawing, sound, the menu and the dice stubbed). Writes
vectors/move.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/move.py
"""
import functools
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7  # noqa: E402
from view import Rng  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/move.json.gz'
FORWARD, PREVIEW, CLOCK, AGE = 0x38BD8, 0x387AC, 0x1298C, 0x12702
GEO, AREA, PARTY, RECORDS = SYN, SYN + 0x2000, SYN + 0x4000, SYN + 0x6000
RECORD = 0x200
STEP = {0: (0, -1), 2: (1, 0), 4: (0, 1), 6: (-1, 0)}


class Move:
    def __init__(self):
        self.g = g = Gsf()
        self.dice, self.key, self.able, self.log = [], 0, [], []
        g.stub_at(0x1E8C0, 'dice', 'bb', ret=self.roll)
        g.stub_at(0x35F12, 'menu', 'll', ret=self.menu)
        g.stub_at(0x46008, 'able', 'l', ret=self.is_able)
        g.stub_at(0x3B82E, 'sound', 'w')
        g.stub_at(0x395AE, 'delay', 'w')
        g.stub_at(0x44E10, 'ahead', '')
        g.stub_at(0x2ABD8, 'status', '')
        a4 = g.a4
        g.w32(a4 - 0x7F6, GEO)
        g.w32(a4 - 0x2A26, AREA - 2 * 0x4B00)
        g.w32(a4 - 0x29E8, PARTY - 2 * 0x7C00)

    def unstub(self, target):
        hook = self.g.stubs.pop(target, None)
        if hook is not None:
            self.g.uc.hook_del(hook)

    def arg(self, offset, size):
        sp = self.g.uc.reg_read(UC_M68K_REG_A7)
        return int.from_bytes(self.g.r(sp + 4 + offset, size), 'big')

    def roll(self):
        n, sides = self.arg(0, 1), self.arg(2, 1)
        value = 1 + (self.dice.pop(0) if self.dice else 0) % sides
        self.log.append(['roll', n, sides])
        return value

    def menu(self):
        # the second argument is the option line; only which words it has is kept
        p = self.arg(4, 4)
        text = bytes(self.g.r(p, 40)).split(b'\0')[0]
        self.log.append(['menu', [int(w in text) for w in (b'Bash', b'Pick', b'Knock')]])
        return self.key

    def is_able(self):
        return self.able[(self.arg(0, 4) - RECORDS) // RECORD]

    def cell(self, addr, value=None):
        base = AREA - 2 * 0x4B00 if addr < 0x7C00 else PARTY - 2 * 0x7C00
        if value is None:
            return self.g.r16(base + 2 * addr)
        self.g.w16(base + 2 * addr, value)

    def party(self, members):
        g = self.g
        g.w32(g.a4 - 0x2A1E, RECORDS if members else 0)
        self.able = [m['able'] for m in members]
        for i, m in enumerate(members):
            r = RECORDS + i * RECORD
            g.w(r, bytes(RECORD))
            g.w8(r + 0x11, m['strength'])
            g.w8(r + 0x1C, m['exceptional'])
            g.w(r + 0x1E, bytes(m['memorised']))
            g.w8(r + 0xEB, m['pick'])
            g.w8(r + 0x110, m['thief'] & 0xFF)
            g.w8(r + 0x118, m['thiefOld'] & 0xFF)
            g.w8(r + 0x19A, m['awake'])
            g.w16(r + 0x76, m['age'])
            g.w32(r + 0x18E, r + RECORD if i + 1 < len(members) else 0)

    def forward(self, c):
        g, a4 = self.g, self.g.a4
        planes = bytearray(base_map(c['base']))
        for i, v in c['patch']:
            planes[i] = v
        g.w(GEO, planes)
        self.party(c['members'])
        g.w16(a4 - 0x2806, c['x'])
        g.w16(a4 - 0x2804, c['y'])
        g.w8(a4 - 0x2802, c['facing'])
        g.w8(a4 - 0x9CC, c['level'])
        g.w8(a4 - 0x29D6, 4)
        self.cell(0x4BE6, 1)
        self.cell(0x7EC9, c['blocked'])
        self.cell(0x7ECA, c['search'])
        self.cell(0x7ED5, 0)
        for i, off in enumerate((0x9BB, 0x9BA, 0x9B9)):
            g.w8(a4 - off, c['offers'][i])
        self.dice, self.key, self.log = list(c['dice']), c['key'], []
        self.unstub(CLOCK)
        self.unstub(AGE)
        g.stub_at(CLOCK, 'clock', 'bb')
        g.calls.clear()
        g.call(PREVIEW)
        leaving = self.cell(0x7ED5)
        g.calls.clear()
        try:
            g.call(FORWARD, count=300000)
        except AssertionError:
            return {'hang': True}
        plane = g.r(GEO + 0x300, 0x100)
        return {
            'leaving': leaving,
            'x': g.r16(a4 - 0x2806), 'y': g.r16(a4 - 0x2804),
            'doors': [[i, plane[i]] for i in range(256) if plane[i] != planes[0x300 + i]],
            'offers': [g.r(a4 - off, 1)[0] for off in (0x9BB, 0x9BA, 0x9B9)],
            'blocked': self.cell(0x7EC9),
            'spent': [[i, k] for i, m_ in enumerate(c['members'])
                      for k, v in enumerate(g.r(RECORDS + i * RECORD + 0x1E, 54)) if v != m_['memorised'][k]],
            'log': self.log,
            'moved': [list(c) for c in g.calls if c[0] in ('sound', 'clock')],
        }

    def clock(self, c):
        g = self.g
        self.unstub(CLOCK)
        self.unstub(AGE)
        g.stub_at(AGE, 'age', 'bb')
        self.party(c['members'])
        for i, v in enumerate(c['clock']):
            self.cell(0x4BC6 + i, v)
        g.calls.clear()
        g.call(CLOCK, ('b', c['count']), ('b', c['digit']), count=3000000)
        return {
            'clockAfter': [self.cell(0x4BC6 + i) for i in range(7)],
            'ages': [g.r16(RECORDS + i * RECORD + 0x76) for i in range(len(c['members']))],
        }


def member(r):
    memorised = [0] * 54
    for _ in range(r.next() % 4):
        memorised[r.next() % 54] = [0x1F, 0x1F, 3, 0x41, 0x9F][r.next() % 5]
    return {
        'strength': [3, 7, 8, 15, 16, 17, 18, 18, 18, 19, 20, 21, 22, 23, 24, 25, 2, 26][r.next() % 18],
        'exceptional': [0, 1, 50, 51, 75, 90, 91, 98, 99, 100, 101][r.next() % 11],
        'memorised': memorised, 'pick': [0, 30, 60, 99, 100, 200][r.next() % 6],
        'thief': [0, 0, 3, -1][r.next() % 4], 'thiefOld': [0, 0, 0, 2][r.next() % 4],
        'able': int(r.next() % 4 != 0), 'awake': int(r.next() % 5 != 0), 'age': r.next() % 60,
    }


BASES = 8


@functools.lru_cache(maxsize=None)
def base_map(k):
    r = Rng(k + 500)
    return bytes(r.next() % 256 for _ in range(1024))


def case(n):
    r = Rng(n * 104729 + 5)
    x, y, facing = r.next() % 16, r.next() % 16, 2 * (r.next() % 4)
    if n % 4 == 0:  # at an edge, facing out
        if facing in (0, 4):
            y = 0 if facing == 0 else 15
        else:
            x = 0 if facing == 6 else 15
    planes = bytearray(base_map(n % BASES))
    at = y * 16 + x
    wall_at = (0 if facing < 4 else 0x100) + at
    shift = 4 if facing in (0, 4) else 0
    if r.next() % 5:  # mostly a wall with a door code ahead
        planes[wall_at] |= 1 << shift
        planes[0x300 + at] = planes[0x300 + at] & ~(3 << facing) | ([0, 1, 2, 2, 3, 3][r.next() % 6] << facing)
    else:
        planes[wall_at] &= ~(0xF << shift) & 0xFF
    return {
        'base': n % BASES, 'patch': [[i, v] for i, v in enumerate(planes) if v != base_map(n % BASES)[i]], 'x': x, 'y': y, 'facing': facing, 'level': 5,
        'members': [member(r) for _ in range(r.next() % 4)],
        'blocked': [0, 0, 0, 0, 0, 0xFF, 1, 0x100][r.next() % 8], 'search': r.next() % 4,
        'offers': [int(r.next() % 6 != 0) for _ in range(3)],
        'key': [0x42, 0x42, 0x50, 0x4B, 0x45][r.next() % 5],
        'dice': [r.next() % 100 for _ in range(6)],
    }


def clock_case(n):
    r = Rng(n * 7907 + 1)
    limits = [10, 10, 6, 24, 30, 12, 256]
    near = r.next() % 2
    return {
        'clock': [(lim - 1 - r.next() % 2) % lim if near else r.next() % lim for lim in limits],
        'count': [0, 1, 1, 2, 5, 10, 30, 60][r.next() % 8], 'digit': 1 + r.next() % 3,
        'members': [member(r) for _ in range(1 + r.next() % 3)],
    }


def generate():
    m = Move()
    moves = []
    for n in range(2500):
        c = case(n)
        c['out'] = m.forward(c)
        moves.append(c)
    clocks = []
    m = Move()
    for n in range(600):
        c = clock_case(n)
        c['out'] = m.clock(c)
        clocks.append(c)
    OUT.write_bytes(gzip.compress(json.dumps({'moves': moves, 'clocks': clocks}, separators=(',', ':')).encode(), mtime=0))
    opened = sum(1 for c in moves if c['out'].get('doors'))
    print(f"{len(moves)} moves ({opened} open a door, {sum(1 for c in moves if c['out'].get('moved'))} step, {sum(1 for c in moves if c["out"].get("hang"))} never return), {len(clocks)} clock cases -> {OUT}")


if __name__ == '__main__':
    generate()
