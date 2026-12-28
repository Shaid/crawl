"""Elvira, Elvira II, Waxworks: the program's own database loader and script interpreter under Unicorn,
compared with horrorsoft-world.ts.

  python world.py GAME load  OURS.json [control]
  python world.py GAME views OURS.json PART PARTS [maze] [control]
  python world.py GAME trials TRIALS.json [control]

OURS.json comes from ours.ts, TRIALS.json from made-up-scripts.ts. Prints counts only.
"""
import json
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hunk import BASE, image  # noqa: E402
from unicorn import UC_ARCH_M68K, UC_HOOK_CODE, UC_HOOK_MEM_INVALID, UC_MODE_BIG_ENDIAN, Uc, UcError  # noqa: E402
from unicorn.m68k_const import (UC_CPU_M68K_M68000, UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_D5,  # noqa: E402
                                UC_M68K_REG_D6, UC_M68K_REG_D7, UC_M68K_REG_PC, UC_M68K_REG_SR)

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..')

# Addresses in the image hunk.py makes (base 0x100000).
GAMES = {
    'elvira': dict(
        fopen=0x101bfc, fclose=0x101dcc, fread=0x101af8, fseek=0x101a4c, ftell=0x1019cc, malloc=0x10164c, free=0x101ad4,
        quiet=(0x10f444, 0x100220, 0x106100, 0x10615c, 0x106f08), pool=0x110500, first=0x1063fc, load=0x10868e,
        dispatch=0x10351a, end=0x1048ce, pointer=0x105a8c, variables=0x105680, find=0x104966, run=0x1032c2,
        me=0x105a84, player=0x109628, subject=0x105a98, object=0x105a9c, base=0x106cac, stride=18, props=16,
        move=0x10709c, slots=0x105400, chain=0x105204, wide=True,
        rooms=(5, 9), draw=224, figure=(226, 227, 228), doubt=(29,), random=(75,)),
    'elvira2': dict(
        fopen=0x101ef0, setbuf=0x101380, fclose=0x1020c0, fread=0x101dec, fseek=0x101d40, ftell=0x101cc0,
        malloc=0x1017e8, free=0x101dc8, quiet=(0x10dc6c, 0x100220, 0x106400, 0x10645c, 0x1070e2, 0x11d6aa, 0x11d694),
        pool=0x10f100, first=0x106726, load=0x1082be, dispatch=0x1036fe, end=0x104a68, pointer=0x10590c, variables=0x10552c,
        find=0x104ad6, run=0x1034aa, me=0x105904, player=0x109624, subject=0x105918, object=0x10591c, base=0x106eb0,
        stride=18, props=16, move=0x107236, slots=0x105400, chain=0x105308, wide=False, cell=0x10632a,
        rooms=(7,), draw=96, figure=(98, 99, 100), doubt=(23, 124, 142), random=(53,)),
    'waxworks': dict(
        fopen=0x101f8c, setbuf=0x1013e4, fclose=0x10215c, fread=0x101e88, fseek=0x101ddc, ftell=0x101d5c,
        malloc=0x101884, free=0x101e64, allocmem=0x121e00, freemem=0x121e18, availmem=0x121e30,
        quiet=(0x10d356, 0x105e00, 0x108b22, 0x11de44, 0x11de2a, 0x100f24), pool=0x10e900, first=0x106078, load=0x1077de,
        dispatch=0x1037d2, end=0x104aae, pointer=0x1057b2, variables=0x10552c, find=0x104abe, run=0x10359a,
        me=0x1057aa, player=0x108e24, subject=0x1057be, object=0x1057c2, base=0x106776, stride=16, props=14,
        move=0x106a6c, slots=0x105400, chain=0x105308, wide=False,
        rooms=(7,), draw=96, figure=(98, 99, 100), doubt=(124, 142), random=(53,), chance=23),
}
BITS, BITS2 = 0x10572A, 0x10574A
# Commands that only show, play or wait; their operands are stepped over.
QUIET_LATER = [62, 63, 64, 68, 73, 74, 75, 76, 97, *range(101, 106), *range(107, 115), 118, 119, 120, 122, 123, 126,
               127, 128, 131, 132, 133, 134, 135, 137, 138, 140, 160, 161, 162, 163, 174, 175, 177, 178]
QUIET = {
    'elvira': [*range(91, 98), 119, 202, 225, *range(229, 243), 254, 255, 256, 258, 262, 263, 264,
               *range(267, 275), 276, 277, 278, 279, 281, 282],
    'elvira2': QUIET_LATER,
    'waxworks': QUIET_LATER + [65, 66, 67, 70, 106, *range(184, 191)],
}
HEAP, STACK, RETURN = 0x300000, 0xFF0000, 0xFF8000
VARIABLES = 512
LIMIT = 25_000_000


class Program:
    def __init__(self, game, shapes):
        self.game, self.a, self.shapes = game, GAMES[game], shapes
        self.folder = os.path.join(ROOT, 'data', game, 'amiga', 'data')
        self.names = {n.lower(): n for n in os.listdir(self.folder)}
        u = self.uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        u.ctl_set_cpu_model(UC_CPU_M68K_M68000)
        u.mem_map(0, 0x1000000)
        u.mem_write(BASE, image(os.path.join(self.folder, 'runit')))
        self.files, self.heap, self.trace, self.patch = {}, HEAP, [], None
        self.doubts, self.limit = set(), 400_000_000
        stubs = {k: getattr(self, k) for k in
                 ('fopen', 'setbuf', 'fclose', 'fread', 'fseek', 'ftell', 'malloc', 'free',
                  'allocmem', 'freemem', 'availmem') if k in self.a}
        for name, stub in stubs.items():
            self.hook(self.a[name], lambda f=stub: self.answer(f()))
        for at in self.a['quiet']:
            self.hook(at, lambda: self.answer(0))
        self.hook(self.a['dispatch'], self.command)
        u.hook_add(UC_HOOK_MEM_INVALID, lambda *_: False)
        self.call(self.a['pool'], 700000)
        self.call(self.a['first'])  # item 1, the player

    def hook(self, at, f):
        self.uc.hook_add(UC_HOOK_CODE, lambda *_: f(), begin=at, end=at)

    def long(self, at):
        return struct.unpack('>I', self.uc.mem_read(at, 4))[0]

    def word(self, at):
        return struct.unpack('>H', self.uc.mem_read(at, 2))[0]

    def put(self, at, value, size=4):
        self.uc.mem_write(at, (value & ((1 << 8 * size) - 1)).to_bytes(size, 'big'))

    def arg(self, n):
        return self.long(self.uc.reg_read(UC_M68K_REG_A7) + 4 + 4 * n)

    def answer(self, value):
        """Return from a stubbed routine."""
        sp = self.uc.reg_read(UC_M68K_REG_A7)
        self.uc.reg_write(UC_M68K_REG_D0, value & 0xFFFFFFFF)
        self.uc.reg_write(UC_M68K_REG_A7, sp + 4)
        self.uc.reg_write(UC_M68K_REG_PC, self.long(sp))

    def call(self, at, *args):
        sp = STACK - 4 * len(args) - 4
        self.uc.mem_write(sp, struct.pack('>%dI' % (len(args) + 1), RETURN, *[a & 0xFFFFFFFF for a in args]))
        self.uc.reg_write(UC_M68K_REG_SR, 0x2700)
        self.uc.reg_write(UC_M68K_REG_A7, sp)
        self.uc.emu_start(at, RETURN, count=self.limit)
        if self.uc.reg_read(UC_M68K_REG_PC) != RETURN:
            raise RuntimeError('did not come back: %x' % self.uc.reg_read(UC_M68K_REG_PC))
        return self.uc.reg_read(UC_M68K_REG_D0)

    # The C library and Exec, as far as the loaders need them.
    def fopen(self):
        name = bytes(self.uc.mem_read(self.arg(0), 40)).split(b'\0')[0].decode('latin1').lower()
        if name not in self.names:
            return 0
        handle = 0x1000 + 0x10 * (len(self.files) + 1)
        data = open(os.path.join(self.folder, self.names[name]), 'rb').read()
        if self.patch and self.patch[0] == name:
            data = data[:self.patch[1]] + bytes([data[self.patch[1]] ^ self.patch[2]]) + data[self.patch[1] + 1:]
        self.files[handle] = [data, 0]
        return handle

    def fread(self):
        to, size, count, handle = (self.arg(i) for i in range(4))
        f = self.files[handle]
        part = f[0][f[1]:f[1] + size * count]
        self.uc.mem_write(to, part)
        f[1] += len(part)
        return len(part) // size if size else 0

    def fseek(self):
        handle, offset, whence = (self.arg(i) for i in range(3))
        f = self.files[handle]
        f[1] = (0, f[1], len(f[0]))[whence] + offset
        return 0

    def ftell(self):
        return self.files[self.arg(0)][1]

    def malloc(self):
        return self.take(self.arg(0))

    def allocmem(self):
        return self.take(self.arg(0))

    def take(self, size):
        at = self.heap
        self.heap += (size + 15) & ~15
        assert self.heap < 0xF00000
        self.uc.mem_write(at, bytes(size))
        return at

    def availmem(self):
        return 0x40000

    def setbuf(self):
        return 0

    fclose = free = freemem = setbuf

    # Commands taken out of the interpreter's hands.
    def variable(self, n):
        return struct.unpack('>h', self.uc.mem_read(self.a['variables'] + 2 * n, 2))[0]

    def operands(self, op):
        at, values = self.long(self.a['pointer']), []
        for letter in self.shapes[op]:
            if letter == 'B' and not self.a['wide']:
                value = self.uc.mem_read(at, 1)[0]
                at += 1
                if value == 255:
                    value = self.variable(self.uc.mem_read(at, 1)[0]) & 0xFFFF
                    at += 1
            else:
                value = self.word(at)
                at += 2
                if letter not in 'ITan' and 30000 <= value < 30512:
                    value = self.variable(value - 30000)
            values.append(value)
        self.put(self.a['pointer'], at)
        return values

    def command(self):
        a = self.a
        op = self.uc.reg_read(UC_M68K_REG_D7) & 0xFFFF
        doubt = op in a['doubt']
        if op == a.get('chance'):
            doubt = self.word(self.long(a['pointer'])) not in (0, 100)
        if not (doubt or op == a['draw'] or op in a['figure'] or op in a['random'] or op in QUIET[self.game]):
            return
        values = self.operands(op)
        negated = self.uc.reg_read(UC_M68K_REG_D5) & 0xFFFF
        result = 1
        if doubt:  # as if the test had failed, which is what ours does
            result = 0 if not negated else 1
            self.doubts.add(op)
        elif op == a['draw']:
            if values[1] == 4:
                self.trace = [('picture', values[0], self.snapshot())]
        elif op == a['figure'][0]:
            self.trace.append(tuple(values))
        elif op == a['figure'][1]:
            for i, t in enumerate(self.trace):
                if t[0] == values[0]:
                    del self.trace[i]
                    break
        elif op == a['figure'][2]:
            self.trace = [t for t in self.trace if t[0] == 'picture']
        elif op in a['random']:
            self.doubts.add(op)
        # At the end of a command D6 (answer) must equal "not negated" to go on.
        self.uc.reg_write(UC_M68K_REG_D6, result)
        self.uc.reg_write(UC_M68K_REG_PC, a['end'])

    def snapshot(self):
        u, a = self.uc, self.a
        size = VARIABLES if a['wide'] else 255
        values = struct.unpack('>%dh' % size, u.mem_read(a['variables'], 2 * size))
        found = {'vars': [[i, v] for i, v in enumerate(values) if v]}
        if not a['wide']:
            words = struct.unpack('>16H', u.mem_read(BITS, 32)), struct.unpack('>16H', u.mem_read(BITS2, 32))
            found['bits'] = [i + 256 * k for k, w in enumerate(words) for i in range(16 * len(w)) if w[i >> 4] >> (i & 15) & 1]
        base, slots = self.long(a['base']), []
        for slot in range(50):
            item = self.long(a['slots'] + 4 * slot)
            if item:
                n = (item - base) // a['stride'] if item >= base else 1
                slots.append([slot, n, self.word(item) // a['stride'], self.word(item + 10)])
        found['slots'] = slots
        return found

    # Whole runs.
    def load(self):
        self.uc.mem_write(0xFE0000, b'gameamiga\0')
        self.call(self.a['load'], 0xFE0000)

    def script(self, number):
        at = self.call(self.a['find'], number)
        if at:
            self.put(self.a['me'], self.long(self.a['player']))
            self.call(self.a['run'], at)
        return at

    def item(self, number):
        return self.long(self.a['base']) + self.a['stride'] * number

    def read_scripts(self, stop=0):
        """The scripts in memory, newest first, as [number, lines of commands]."""
        at, wide, out = self.long(self.a['chain']), self.a['wide'], []
        while at and at != stop:
            number, first = struct.unpack('>hH', self.uc.mem_read(at, 4))
            lines, line = [], at + struct.unpack('>h', struct.pack('>H', first))[0]
            while line != at:
                p, match = line + 2, None
                if number == 0:
                    match = list(struct.unpack('>3h', self.uc.mem_read(p, 6)))
                    p += 6
                commands = []
                while True:
                    op = self.word(p) if wide else self.uc.mem_read(p, 1)[0]
                    p += 2 if wide else 1
                    if op == (10000 if wide else 255):
                        break
                    command = [op]
                    for letter in self.shapes[op]:
                        if letter == 'B' and not wide:
                            value = self.uc.mem_read(p, 1)[0]
                            p += 1
                            if value == 255:
                                value = 30000 + self.uc.mem_read(p, 1)[0]
                                p += 1
                        else:
                            value = self.word(p)
                            p += 2
                            if letter == 'I':
                                value = value - 65536 if value >= 65527 else value // self.a['stride']
                            elif letter == 'T' and value >= 65533:
                                value -= 65536
                        command.append(value)
                    commands.append(command)
                lines.append([match, commands] if stop == 0 else commands)
                line = at + struct.unpack('>h', self.uc.mem_read(line, 2))[0]
            out.append([number & 0xFFFF, lines])
            at = self.long(at + 4)
        return out


def lay_script(p, number, lines):
    """Put a made-up script in front of the program's own."""
    a, wide = p.a, p.a['wide']
    code = bytearray(8)
    last = 0
    for i, commands in enumerate(lines):
        here = len(code)
        struct.pack_into('>H', code, last or 2, here)
        last = here
        code += bytes(2)
        for op, *args in commands:
            code += struct.pack('>H', op) if wide else bytes([op])
            for letter, value in zip(p.shapes[op], args):
                if letter == 'B' and not wide:
                    code += bytes([255, value - 30000]) if value >= 30000 else bytes([value])
                elif letter == 'I':
                    code += struct.pack('>H', value & 0xFFFF if value < 0 else value * a['stride'])
                else:
                    code += struct.pack('>H', value & 0xFFFF)
        code += struct.pack('>H', 10000) if wide else b'\xff'
        code += bytes(len(code) & 1)
    struct.pack_into('>HHI', code, 0, number, struct.unpack_from('>H', code, 2)[0], p.long(a['chain']))
    at = p.take(len(code))
    p.uc.mem_write(at, bytes(code))
    p.put(a['chain'], at)
    return at


def compare_trials(game, data, control):
    p = Program(game, data['shapes'])
    p.load()
    p.script(101)
    a, stride = p.a, p.a['stride']
    count = data['count']
    saved = bytes(p.uc.mem_read(BASE, 0x30000)), bytes(p.uc.mem_read(HEAP - 64, p.heap - HEAP + 64)), p.heap
    base = p.long(a['base'])

    def rows():
        raw = p.uc.mem_read(base, stride * count)
        out = [None]
        for n in range(1, count):
            w = struct.unpack_from('>HHH', raw, stride * n)
            out.append([w[0] // stride, w[1] // stride, w[2] // stride, struct.unpack_from('>h', raw, stride * n + 10)[0],
                        struct.unpack_from('>H', raw, stride * n + 12)[0]])
        return out

    start = rows()
    number = lambda at: (at - base) // stride if at >= base else count if at else 0
    p.limit = LIMIT
    good, kinds, player = 0, {}, p.long(a['player'])
    for i, job in enumerate(data['jobs']):
        p.uc.mem_write(BASE, saved[0])
        p.uc.mem_write(HEAP - 64, saved[1])
        p.heap, p.files, p.trace, p.doubts = saved[2], {}, [], set()
        ats = [lay_script(p, n, lines) for n, lines in job['scripts']]
        p.call(a['move'], player, p.item(job['place']))
        if 'cell' in a:
            p.put(a['cell'], job['cell'], 2)
        p.put(a['variables'] + 300, (8 - 2 * job['facing']) & 7 if a['wide'] else job['facing'], 2)
        if control:  # another number in the last line that counts
            p.put(a['variables'] + 2 * 5, 3, 2)
        p.put(a['me'], player)
        try:
            p.call(a['run'], ats[0])
        except (RuntimeError, UcError) as e:
            kinds.setdefault('stopped: ' + str(e)[:40], []).append(i)
            continue
        found = p.snapshot()
        after, different = job['after'], []
        if found['vars'] != sorted(after['vars']):
            different.append('vars')
        if found.get('bits', []) != after['bits']:
            different.append('bits')
        if 'cell' in a and p.word(a['cell']) != after['cell']:
            different.append('cell')
        if [number(p.long(a[k])) for k in ('subject', 'object')] != [after['subject'], after['object']]:
            different.append('found')
        if [[n, r] for n, r in enumerate(rows()) if n and r != start[n]] != sorted(after['items']):
            different.append('items')
        if (p.trace[0][1] if p.trace else None) != after['picture']:
            different.append('picture')
        if different:
            kinds.setdefault(' '.join(different), []).append(i)
            if 'detail' in sys.argv:
                mine = dict(after['items'])
                print(i, different, 'vars', [v for v in found['vars'] if v not in after['vars']], [v for v in after['vars'] if v not in found['vars']],
                      'items', [(n, r, mine.get(n)) for n, r in enumerate(rows()) if n and r != mine.get(n, start[n])][:4],
                      'found', [number(p.long(a[k])) for k in ('subject', 'object')], after['subject'], after['object'])
        else:
            good += 1
    print(game, 'CONTROL' if control else '', 'made-up scripts equal', good, 'different', sum(map(len, kinds.values())),
          '; commands', data['commands'])
    if not control:
        for k, v in kinds.items():
            print('  ', k, len(v), v[:10])


def property_words(p, at):
    """Type and what ours keeps of a property, item numbers where the program has offsets."""
    kind, wide, stride = p.word(at + 2), p.a['wide'], p.a['stride']
    words = lambda n, start=4: list(struct.unpack('>%dH' % n, p.uc.mem_read(at + start, 2 * n)))
    if kind == 1 and not wide:
        script, mask = words(2)
        exits = iter(words(6, 8))
        sides = [mask >> 2 * i & 3 for i in range(6)]
        return [1, script, *sides, *[next(exits) // stride if s else 0 for s in sides]]
    if kind == 4 and wide:
        return [4, *[w // stride for w in words(6)]]
    if kind == 4:
        script, width, height, levels = words(4)
        cells = p.long(at + 12)
        n = width * height * levels
        return [5, script, width, height, levels, *struct.unpack('>%dH' % n, p.uc.mem_read(cells, 2 * n))]
    if kind == 9:
        return [9, *words(8 if wide else 4)]
    if kind in (8, 255):
        return [kind, words(1)[0] // stride]
    return [kind]


def compare_load(game, ours, control):
    p = Program(game, ours['shapes'])
    if control:  # one bit in the noun of an item in the middle of the file
        size = os.path.getsize(os.path.join(p.folder, 'gameamiga'))
        p.patch = ('gameamiga', size // 2, 1)
    try:
        p.load()
    except (RuntimeError, UcError, AssertionError) as e:
        print(game, 'load', 'CONTROL' if control else '', 'the loader stopped:', type(e).__name__)
        return
    stride, props, base = p.a['stride'], p.a['props'], p.long(p.a['base'])
    good = bad = 0
    for number, parent, child, after, noun, adjective, state, classes, types in ours['items']:
        at = p.item(number)
        w = struct.unpack('>7H', p.uc.mem_read(at, 14))
        found, q = [], p.word(at + props)
        while q:
            found.append(property_words(p, base + q))
            q = p.word(base + q)
        ok = [w[0], w[1], w[2]] == [x * stride for x in (parent, child, after)] and \
            list(w[3:]) == [noun, adjective, state, classes] and found == types
        good, bad = good + ok, bad + (not ok)
    print(game, 'CONTROL' if control else '', 'items equal', good, 'different', bad)
    mine = [[n, [[m, c] for m, c in lines]] for n, lines in ours['scripts']][::-1]
    theirs = p.read_scripts()
    same = sum(a == b for a, b in zip(mine, theirs))
    print(game, 'CONTROL' if control else '', 'database scripts equal', same, 'of', len(mine), 'and', len(theirs))
    if control:
        return
    stop, commands = p.long(p.a['chain']), 0
    for name, scripts in ours['files'].items():
        first = p.call(p.a['find'], scripts[0][0])  # brings the file in
        theirs = p.read_scripts(stop)[::-1]
        same = sum(a == b for a, b in zip(scripts, theirs))
        commands += sum(len(l) for _, lines in scripts for l in lines)
        if same != len(scripts) or len(theirs) != len(scripts):
            print(game, name, 'equal', same, 'of', len(scripts), 'and', len(theirs), bool(first))
    print(game, 'script files compared', len(ours['files']), 'commands', commands)


def compare_views(game, ours, part, parts, maze, control):
    p = Program(game, ours['shapes'])
    p.load()
    p.script(101)
    player = p.long(p.a['player'])
    first = p.word(player) // p.a['stride']
    if part == 0:
        print(game, 'first room', first, 'ours', ours['firstRoom'])
    facing_word = p.a['variables'] + 300
    save = lambda: (bytes(p.uc.mem_read(BASE, 0x30000)), bytes(p.uc.mem_read(HEAP - 64, p.heap - HEAP + 64)), p.heap)
    saved, chain = save(), p.long(p.a['chain'])
    # Script of a room: looked up beforehand, so that its file is read once and not for every view.
    scripts = {i[0]: w[1] for i in ours['items'] for w in i[8] if w[0] in (1, 5) and len(w) > 1}
    jobs = []
    if maze:
        for item, cells in ours['mazes']:
            jobs += [(item, c + 1, f, v) for c, views in enumerate(cells) for f, v in enumerate(views)]
    else:
        jobs = [(room, 0, f, v) for room, views in ours['rooms'] for f, v in enumerate(views)]
    jobs = jobs[part::parts]
    p.limit = LIMIT
    good = undecided = endless = 0
    kinds = {}
    for place, cell, facing, view in jobs:
        p.uc.mem_write(BASE, saved[0])
        p.uc.mem_write(HEAP - 64, saved[1])
        p.heap, p.files = saved[2], {}
        if scripts.get(place):
            p.call(p.a['find'], scripts[place])
            if p.long(p.a['chain']) != chain:
                saved, chain = save(), p.long(p.a['chain'])
        p.trace, p.doubts = [], set()
        p.call(p.a['move'], player, p.item(place))
        if 'cell' in p.a:
            p.put(p.a['cell'], cell, 2)
        turned = (facing + 1) & 3 if control else facing
        p.put(facing_word, (8 - 2 * turned) & 7 if p.a['wide'] else turned, 2)
        try:
            for number in p.a['rooms']:
                p.script(number)
        except (RuntimeError, UcError) as e:
            if view['endless']:
                endless += 1
            else:
                kinds.setdefault('stopped: ' + str(e), []).append((place, cell, facing))
            continue
        picture = next((t for t in p.trace if t[0] == 'picture'), None)
        figures = [list(t) for t in p.trace if t[0] != 'picture']
        different = []
        if (picture[1] if picture else None) != view['picture']:
            different.append('picture')
        elif picture:
            for key in ('vars', 'bits', 'slots'):
                if picture[2].get(key, []) != sorted(view[key]):
                    different.append(key)
                    if 'detail' in sys.argv:
                        a, b = picture[2].get(key, []), sorted(view[key])
                        print(place, cell, facing, key, 'program', [x for x in a if x not in b], 'ours', [x for x in b if x not in a])
        if [f[:5] for f in figures] != view['figures']:
            different.append('figures')
        if different and set(p.doubts) & set(p.a['random']) and not control:
            undecided += 1
        elif different:
            key = ' '.join(different)
            kinds.setdefault(key, []).append((place, cell, facing))
        else:
            good += 1
    print(game, 'maze' if maze else 'rooms', part, '/', parts, 'CONTROL' if control else '', 'views equal', good,
          'different', sum(map(len, kinds.values())), 'undecided', undecided, 'endless in both', endless)
    if not control:
        for k, v in kinds.items():
            print('  ', k, len(v), v[:8])


if __name__ == '__main__':
    name, mode, path = sys.argv[1:4]
    mine = json.load(open(path))
    off = 'control' in sys.argv
    if mode == 'trials':
        compare_trials(name, mine, off)
    elif mode == 'load':
        compare_load(name, mine, off)
    else:
        compare_views(name, mine, int(sys.argv[4]), int(sys.argv[5]), 'maze' in sys.argv, off)
