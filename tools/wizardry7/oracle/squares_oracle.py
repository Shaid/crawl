#!/usr/bin/env python3
"""Ground truth for squares.ts: the game's record dispatch (CODE 0x478599), its step
(0x415ECA) and its turn condition, run under Unicorn with drawing, sound and party screens
recorded or left out.

  <venv>/bin/python tools/wizardry7/oracle/squares_oracle.py retail OUT.json
  <venv>/bin/python tools/wizardry7/oracle/squares_oracle.py synthetic OUT.json

`retail` runs every square that has a record, and every square and direction for steps, of
the user's levels; only hashes of the results are written. `synthetic` runs made-up maps and
records and writes them with their results. Party state, flags and random answers are made up
in both."""

import base64
import hashlib
import json
import random
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from unicorn import UC_HOOK_CODE  # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP  # noqa: E402

from w7 import (BLOCK, COL, ENV_TYPE, FACING, GX, GY, LEVEL, MAZE_AT, MAZE_PTR, MODE, RANDOM, ROW,  # noqa: E402
                SPEC_AT, SPEC_PTR, TIME, Game)

FLAGS, KEEP, PASS = 0x4AD630, 0x4B4840, 0x4ADD58
CURSOR, GATE, ARRIVED, AGAIN, LAST, DOOR, PARTY = 0x4A1058, 0x4A103C, 0x4A2B10, 0x4A27AC, 0x4A0FEC, 0x4A1210, 0x4A1078
VISITED_A, VISITED_B = 0x4AD1B0, 0x4B099C
SCRATCH = 0x870000
# in a committed made-up record, this destination stands for the program's 'not a level' operand
NOWHERE = 254
NUMBER_AT = 0x4B0EF0  # pointer the fight and meeting records write their picture number through
STEP, TURN_REDRAW, DISPATCH = 0x415ECA, 0x415E47, 0x478599
TEXT, LINE, SEARCH, FIGHT, LOAD_LEVEL = 0x4782A6, 0x486FFD, 0x478FF0, 0x413CA6, 0x4140A3
WATER, HAZARD_CASE = 0x416510, 0x416386
# handlers that need a party (or are not ported), by record kind
UNPORTED = {0x47A4AA: 6, 0x47A694: 14, 0x479932: 21, 0x479F48: 22}
FLAG_OR_NPC = 0x47A6F4
# drawing, sound, waits, the change log, the party screens
SILENT = (0x485F69, 0x4175AA, 0x4021E0, 0x4682A4, 0x4681E8, 0x46B2F4, 0x46B1F1, 0x401A8C, 0x43908E,
          0x477A6B, 0x437ADC, 0x413BFE, 0x426CC7, 0x40BD9A, 0x4132DE, 0x4676EE)
IMPORT_TICKS, TICKS_AT = 0x6AE46C, 0x8F0200


class Squares:
    def __init__(self):
        g = self.g = Game()
        self.events, self.rolls, self.world = [], None, {}
        for a in SILENT:
            g.stub(a)
        g.stub(TEXT, lambda g: self.events.append(['text', g.args16(1)[0]]))
        g.stub(LINE, lambda g: self.events.append(['line', g.args16(1)[0]]))
        g.stub(SEARCH, lambda g: self.events.append(['search']))
        g.stub(WATER, lambda g: self.events.append(['water']))

        def fight(g):
            g.w16(MODE, self.modes['fight'])
        g.stub(FIGHT, fight)
        for address, kind in UNPORTED.items():
            g.stub(address, lambda g, kind=kind: self.events.append(['unported', kind]))
        g.stub(LOAD_LEVEL, lambda g: self.load(g.r16(LEVEL)))
        g.mu.hook_add(UC_HOOK_CODE, self.npc_variant, begin=FLAG_OR_NPC, end=FLAG_OR_NPC)
        g.mu.hook_add(UC_HOOK_CODE, lambda *a: self.events.append(['hazard']), begin=HAZARD_CASE, end=HAZARD_CASE)

        def roll(_mu, _a, _s, _u):
            n = g.args16(1)[0]
            g.ret(self.rolls.randrange(n) if n > 0 else 0)
        g.mu.hook_add(UC_HOOK_CODE, roll, begin=RANDOM, end=RANDOM)
        g.w32(IMPORT_TICKS, TICKS_AT)
        g.stub(TICKS_AT)
        g.w32(VISITED_A, SCRATCH)
        g.w32(VISITED_B, SCRATCH + 0x8000)
        g.w32(NUMBER_AT, SCRATCH + 0x10000)

        # the program's screen numbers, read from the instructions that set them
        def at(va):
            code = g.bytes_at(va, 9)
            assert code[:2] == b'\x66\xc7', hex(va)
            return struct.unpack_from('<H', code, 7)[0]
        self.modes = {'walk': at(0x414095), 'dead': at(0x4143E9), 'leave': at(0x413E6B), 'fight': at(0x413D6E),
                      'meeting': at(0x47991D), 'treasure': at(0x478FE2), 'screen9': at(0x4786DB),
                      'screen12': at(0x4786FD)}
        self.names = {v: k for k, v in self.modes.items()}
        # the environment type of each level record, from the program's own set-up
        self.types = [environment_type(level) for level in range(32)]

    def npc_variant(self, *_):
        """Kind 24 asks either a flag (ported) or a person (not ported)."""
        g = self.g
        i = g.r16(CURSOR)
        if (struct.unpack('<H', g.mu.mem_read(SPEC_AT + 0x3C0 + 2 * i, 2))[0] >> 2) & 1:
            self.events.append(['unported', 24])
            g.ret(0)

    def load(self, level):
        """Stands for the program's level load: the maze and records of `level`."""
        g = self.g
        maze, spec = self.world[level]
        g.mu.mem_write(MAZE_AT, bytes(maze))
        g.mu.mem_write(SPEC_AT, bytes(spec))
        g.w32(MAZE_PTR, MAZE_AT)
        g.w32(SPEC_PTR, SPEC_AT)
        self.loaded = level
        b, c, r = g.r16(BLOCK), g.r16(COL), g.r16(ROW)
        g.w16(GX, maze[0x490 + b] + c)
        g.w16(GY, maze[0x4A0 + b] + r)

    def prepare(self, world, case):
        """`case`: level, block, col, row, facing, time, seed (flags, rolls), pass."""
        g = self.g
        self.world = world
        level, block, col, row = case['level'], case['block'], case['col'], case['row']
        for a, v in ((LEVEL, level), (BLOCK, block), (COL, col), (ROW, row), (FACING, case['facing']),
                     (MODE, self.modes['walk']), (GATE, -1), (ARRIVED, 0), (AGAIN, 0), (LAST, block),
                     (DOOR, 0), (PARTY, 0)):
            g.w16(a, v)
        self.load(level)
        g.w16(ENV_TYPE, self.types[level])
        g.w32(TIME, case['time'])
        flags, keep = flag_bytes(case['seed'], case['density'])
        g.mu.mem_write(FLAGS, flags)
        g.mu.mem_write(KEEP, keep)
        for d in range(4):
            g.w16(PASS + 2 * d, case['pass'][d])
        g.w16(CURSOR, world[level][1][0xB40 + block])
        self.rolls = Rolls(case['seed'])
        self.events = []

    def result(self):
        g = self.g
        level = g.r16(LEVEL)
        maze = bytes(g.mu.mem_read(MAZE_AT, 2768))
        state = [level, g.r16(BLOCK), g.r16(COL), g.r16(ROW), g.r16(GX), g.r16(GY), g.r16(FACING),
                 self.names[g.r16(MODE)], g.r16(CURSOR), g.r16(GATE), [g.r16(PASS + 2 * d) for d in range(4)],
                 sha(bytes(g.mu.mem_read(FLAGS, 512)) + bytes(g.mu.mem_read(KEEP, 544))), sha(maze)]
        return state + [self.events]

    def dispatch(self, world, case):
        self.prepare(world, case)
        self.g.w16(ARRIVED, 1)
        self.g.call(DISPATCH)
        return self.result()

    def step(self, world, case, rel):
        """A step, then what the main loop does with a party that has arrived."""
        g = self.g
        self.prepare(world, case)
        doors = []
        # the redraw with a door frame up is the door being opened
        g.stub(0x485F69, lambda g: doors.append(g.r16(DOOR)))
        g.call(STEP, rel)
        g.stub(0x485F69)
        if doors and 1 in doors:
            self.events.insert(0, ['door'])
        if g.r16(ARRIVED) and g.r16(MODE) == self.modes['walk']:
            g.call(DISPATCH)
        return self.result()


_types = {}


def environment_type(level):
    if level not in _types:
        _types[level] = Game().environment(level)[0]
    return _types[level]


class Rolls:
    """The same made-up answers on both sides (squares.test.ts has the twin)."""

    def __init__(self, seed):
        self.x = (seed * 2654435761 + 1) & 0xFFFFFFFF

    def randrange(self, n):
        self.x = (self.x * 1103515245 + 12345) & 0xFFFFFFFF
        return (self.x >> 16) % n


def flag_bytes(seed, density):
    """density 0: all clear, 1: a few set, 2: half set."""
    rolls = Rolls(seed ^ 0x5A5A5A5A)

    def byte():
        if density == 0:
            return 0
        v = rolls.randrange(256)
        if density == 1:
            v &= rolls.randrange(256) & rolls.randrange(256)
        return v
    return bytes(byte() for _ in range(512)), bytes(byte() for _ in range(544))


def sha(b):
    return hashlib.sha1(b).hexdigest()[:16]


def digest(result):
    return sha(json.dumps(result, separators=(',', ':')).encode())


def made_up_world(seed, levels):
    r = random.Random(seed)
    world = {}
    for level in levels:
        maze = bytearray(2768)
        # sixteen blocks on a 4x4 grid with a gap, so that steps also fall off
        for b in range(16):
            maze[0x490 + b] = 10 + 9 * (b % 4) - (b % 4 == 2)
            maze[0x4A0 + b] = 10 + 8 * (b // 4)
        for i in range(512):
            maze[0x90 + i] = r.choice((0, 0, 0, r.randrange(256)))
            maze[0x290 + i] = r.choice((0, 0, 0, r.randrange(256)))
        for base in (0x8B0, 0x930, 0x9B0):
            for i in range(128):
                maze[base + i] = r.choice((0, 0, 0, 0, r.randrange(256) & r.randrange(256)))
        spec = bytearray(2896)
        places = [(r.randrange(16), r.randrange(8), r.randrange(8)) for _ in range(40)]
        records = sorted((places[r.randrange(40)] for _ in range(150)), key=lambda p: p[0])
        for i in range(240):
            spec[0x870 + i] = 255
        for i, (block, col, row) in enumerate(records):
            kind = r.randrange(1, 26)
            a, b, bits, arg = r.randrange(1, 2000), r.randrange(0, 128), r.randrange(65536), r.randrange(256)
            if kind == 1:
                a, arg = r.randrange(0, 8), r.choice((level, level, r.choice(levels), NOWHERE))
            if kind == 2:
                a, bits, arg = r.choice((0, a)), (bits & 0xFF00) | r.randrange(0, 4) | 0x100 << r.randrange(4), r.choice((0, 1, 2))
            if kind in (3, 8):
                a = r.choice((0, a))
            if kind == 10:
                b = r.randrange(65536)
            if kind in (11, 13, 14, 24):
                a, b = r.randrange(0, 128), r.randrange(0, 128)
            if kind == 17:
                bits = (bits & 0xFF00) | r.randrange(0, 100)  # stay within one level's flags
            if kind == 11:
                bits = (bits & 0xE0FF) | r.choice(levels) << 8
            struct.pack_into('<H', spec, 2 * i, a & 0xFFFF)
            struct.pack_into('<H', spec, 0x1E0 + 2 * i, b & 0xFFFF)
            struct.pack_into('<H', spec, 0x3C0 + 2 * i, bits)
            for base, v in ((0x5A0, kind), (0x690, col), (0x780, row), (0x870, block),
                            (0x960, r.choice((0, r.randrange(1, 128)))), (0xA50, arg)):
                spec[base + i] = v
        for block in range(16):
            spec[0xB40 + block] = next((i for i, p in enumerate(records) if p[0] == block), 255)
        world[level] = (maze, spec)
    return world, places


def case_for(r, level, block, col, row, facing=None):
    return {'level': level, 'block': block, 'col': col, 'row': row,
            'facing': r.randrange(4) if facing is None else facing, 'time': r.randrange(20000),
            'seed': r.randrange(1 << 30), 'density': r.choice((0, 0, 1, 2)), 'pass': [0, 0, 0, 0]}


def pack(b):
    return base64.b64encode(zlib.compress(bytes(b), 9)).decode('ascii')


def synthetic(out):
    squares = Squares()
    worlds, cases = [], []
    failed = 0
    level_sets = ((2, 7), (9, 26), (14, 17), (19, 22), (25, 30), (1, 12))
    for w, levels in enumerate(level_sets):
        world, places = made_up_world(1000 + w, levels)
        worlds.append({str(k): [pack(m), pack(s)] for k, (m, s) in world.items()})
        nowhere = squares.g.bytes_at(0x478DB4, 3)[2]
        for _maze, spec in world.values():
            for i in range(240):
                if spec[0x5A0 + i] == 1 and spec[0xA50 + i] == NOWHERE:
                    spec[0xA50 + i] = nowhere
        r = random.Random(w)
        for n in range(240):
            level = r.choice(levels)
            if n < 160:
                block, col, row = places[r.randrange(40)]
                case = case_for(r, level, block, col, row)
                run = ['square', None]
            else:
                case = case_for(r, level, r.randrange(16), r.randrange(8), r.randrange(8))
                case['pass'] = [r.choice((0, 0, 0, 1, 2, 3)) for _ in range(4)]
                run = ['step', r.choice((0, 0, 0, 1, 2, 3))]
            try:
                got = squares.dispatch(world, case) if run[0] == 'square' else squares.step(world, case, run[1])
            except Exception:  # noqa: BLE001 - counted and reported
                failed += 1
                squares = Squares()
                continue
            cases.append([w, run[0], run[1], case, got])
    Path(out).write_text(json.dumps({'worlds': worlds, 'cases': cases, 'failed': failed}, separators=(',', ':')))
    print(f'{len(cases)} cases, {failed} without verdict', file=sys.stderr)


def retail(out):
    squares = Squares()
    base = Game()
    world = {level: (bytearray(base.record(2, level)), bytearray(base.record(3, level))) for level in range(32)}
    result, failed = [], 0

    def one(level, kind, rel, case):
        nonlocal squares, failed
        try:
            got = squares.dispatch(world, case) if kind == 'square' else squares.step(world, case, rel)
        except Exception:  # noqa: BLE001 - counted and reported
            failed += 1
            squares = Squares()
            return
        result.append([level, kind, rel, case, digest(got)])

    for level in range(32):
        maze, spec = world[level]
        r = random.Random(level)
        places = sorted({(spec[0x870 + i], spec[0x690 + i], spec[0x780 + i])
                         for i in range(240) if spec[0x5A0 + i] and spec[0x870 + i] < 16})
        for block, col, row in places:
            for facing in range(4):
                for density in (0, 2):
                    case = case_for(r, level, block, col, row, facing)
                    case['density'] = density
                    one(level, 'square', None, case)
        for block in range(16):
            if maze[0x490 + block] == 0 and maze[0x4A0 + block] == 0 and block:
                continue  # unused blocks
            for cell in range(64):
                for rel in range(4):
                    case = case_for(r, level, block, cell % 8, cell // 8)
                    case['pass'] = [r.choice((0, 0, 0, 1, 2, 3)) for _ in range(4)]
                    one(level, 'step', rel, case)
        Path(out).write_text(json.dumps({'cases': result, 'failed': failed}, separators=(',', ':')))
        print(f'level {level}: {len(result)} cases, {failed} without verdict', file=sys.stderr, flush=True)


if __name__ == '__main__':
    {'retail': retail, 'synthetic': synthetic}[sys.argv[1]](sys.argv[2])
