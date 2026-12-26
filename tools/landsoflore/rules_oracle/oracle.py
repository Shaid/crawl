"""Unicorn 16-bit oracle for single routines of Lands of Lore's `MAIN.EXE`.

  <python with unicorn> tools/landsoflore/rules_oracle/oracle.py [group ...]     -> vectors/*.json.gz

The program's image (data segment included) is loaded as it is, so constants such as the direction table stay the
user's; every state field a routine reads is then overwritten with made-up values, and a vector records those values,
the arguments, the calls out and the bytes that changed. No byte of the user's files is in a vector. Calls into code
that is not ported are stubs: they log their arguments and may return a value or poke state (both recorded).
A run that does not return inside the instruction budget, or faults, gives no vector (counted and printed)."""
import gzip
import json
import random
import struct
import sys
from pathlib import Path

from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import (UC_X86_REG_AX, UC_X86_REG_BP, UC_X86_REG_CS, UC_X86_REG_DS, UC_X86_REG_DX,
                               UC_X86_REG_ES, UC_X86_REG_IP, UC_X86_REG_SP, UC_X86_REG_SS)

from exe import Exe

HERE = Path(__file__).resolve().parent
X = Exe()
FAR = 0x2803 + X.load           # the far data segment: monsters, items, wall tables, level script data
DS = X.dgroup
STACK, SENTSEG, SENT = 0x9000, 0x9800, 0xfff0
BUF = 0x8000                    # scratch segment for structures passed by far pointer
SEGS = {'ds': DS, 'fs': FAR, 'buf': BUF,
        # the view's tables, each in its own segment
        'y': 0x2494 + X.load, 't': 0x27d5 + X.load, 'z': 0x24dc + X.load, 'x': 0x244c + X.load}


def addr(spec):
    """'seg:ofs' with the segment relative to the load module -> (absolute CS, IP) of the real code"""
    s, o = (int(v, 16) for v in spec.split(':'))
    return X.resolve(s + X.load, o)


def unit(stub, ofs):
    """an offset inside the overlay unit whose stub segment is `stub`"""
    u = next(u for u in X.units if u['stub'] == stub)
    return u['seg'], ofs


class Emu:
    def __init__(self):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in X.blocks():
            uc.mem_write(base, b)
        self.pristine = {n: bytes(uc.mem_read(s * 16, 0x10000)) for n, s in SEGS.items()}
        self.stubs = {}
        self.hooks = {}
        for n, s in (('ds', DS), ('fs', FAR), ('buf', BUF)):
            # the far segment is 0x3885 bytes long; the default data segment begins inside its 64 KiB window
            size = 0x3885 if n == 'fs' else 0x10000
            uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=s * 16, end=s * 16 + size - 1, user_data=n)

    def stub(self, where, name, nargs, effect=None):
        """`where` is 'seg:ofs' or (seg, ofs) absolute"""
        s, o = addr(where) if isinstance(where, str) else where
        a = s * 16 + o
        self.stubs[a] = (name, nargs, effect)
        if a not in self.hooks:
            self.hooks[a] = self.uc.hook_add(UC_HOOK_CODE, self._stub, begin=a, end=a)

    def unstub(self):
        for h in self.hooks.values():
            self.uc.hook_del(h)
        self.hooks, self.stubs = {}, {}

    def w(self, a):
        return struct.unpack('<H', self.uc.mem_read(a, 2))[0]

    def poke(self, seg, ofs, data):
        """made-up input: written and recorded"""
        data = bytes(data)
        self.uc.mem_write(SEGS[seg] * 16 + ofs, data)
        self.inputs.append([seg, ofs, data.hex()])

    def poke16(self, seg, ofs, v):
        self.poke(seg, ofs, struct.pack('<H', v & 0xffff))

    def _write(self, uc, access, a, size, value, seg):
        for i in range(size):
            self.written.setdefault((seg, a - SEGS[seg] * 16 + i), None)

    def _stub(self, uc, a, size, ud):
        name, nargs, effect = self.stubs[a]
        ssp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
        args = [self.w(ssp + 4 + 2 * i) for i in range(nargs)]
        ax = effect(self, args) if effect else 0
        if name is not None:
            self.calls.append([name, args])
            self.answers.append((ax or 0) & 0xffffffff)
        uc.reg_write(UC_X86_REG_AX, (ax or 0) & 0xffff)
        uc.reg_write(UC_X86_REG_DX, ((ax or 0) >> 16) & 0xffff)
        ip, cs = self.w(ssp), self.w(ssp + 2)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def reset(self):
        for n, s in SEGS.items():
            self.uc.mem_write(s * 16, self.pristine[n])
        self.inputs, self.calls, self.answers, self.written, self.stub_pokes = [], [], [], {}, []

    def run(self, where, args, count=200000):
        """far call; returns AX, or None when the run gave no verdict"""
        cs, ip = addr(where) if isinstance(where, str) else where
        uc = self.uc
        sp = 0xf000 - 2 * len(args) - 4
        frame = struct.pack('<HH', SENT, SENTSEG) + b''.join(struct.pack('<H', v & 0xffff) for v in args)
        uc.mem_write(STACK * 16 + sp, frame)
        for reg, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, DS),
                       (UC_X86_REG_ES, DS), (UC_X86_REG_CS, cs), (UC_X86_REG_IP, ip)):
            uc.reg_write(reg, v)
        self.written = {}
        try:
            uc.emu_start(cs * 16 + ip, SENTSEG * 16 + SENT, count=count)
        except UcError:
            return None
        if uc.reg_read(UC_X86_REG_CS) * 16 + uc.reg_read(UC_X86_REG_IP) != SENTSEG * 16 + SENT:
            return None
        return uc.reg_read(UC_X86_REG_AX)

    def changes(self):
        """the final value of every byte written in the three segments, as [segment, offset, hex] runs"""
        out = []
        for seg, o in sorted(self.written):
            v = self.uc.mem_read(SEGS[seg] * 16 + o, 1).hex()
            if out and out[-1][0] == seg and out[-1][1] + len(out[-1][2]) // 2 == o:
                out[-1][2] += v
            else:
                out.append([seg, o, v])
        return out


def vector(e, unit_name, where, args, ret_used=True, **extra):
    ax = e.run(where, args)
    if ax is None:
        return None
    v = dict(u=unit_name, a=[a & 0xffff for a in args], i=e.inputs, c=e.calls, w=e.changes(), **extra)
    if ret_used:
        v['r'] = ax
    if any(e.answers):
        v['x'] = e.answers
    if e.stub_pokes:
        v['p'] = e.stub_pokes
    return v


def save(name, vectors, lost):
    out = HERE / 'vectors' / f'{name}.json.gz'
    out.parent.mkdir(exist_ok=True)
    data = json.dumps(vectors, separators=(',', ':')).encode()
    out.write_bytes(gzip.compress(data, 9, mtime=0))
    print(f'{name}: {len(vectors)} vectors, {lost} without verdict, {out.stat().st_size} bytes')


# ---- made-up state ----------------------------------------------------------------------------------------------
# offsets (the program's own, from its code)
SEED, BLOCKS, FLAGS, SHAPE, SPECIAL, AUTOMAP = 0x3e0c, 0x8203, 0x531e, 0x536e, 0x56, 0x3835
PARTY, LASTDIR, PARTYX, PARTYY, DIR, REDRAW = 0x7fd0, 0x7fd8, 0x7fd2, 0x7fd4, 0x7fdf, 0x7fdc
PFLAGS, UPDATE, DOORS = 0x7fda, 0x8094, 0x4ed0
ITEMS, MONSTERS = 0x1cfd, 0x15fa
rnd = random.Random(20261226)


def rb(n):
    return bytes(rnd.getrandbits(8) for _ in range(n))


def wall_tables(e, walls=range(0, 40)):
    for w in walls:
        e.poke('ds', FLAGS + w, [rnd.choice([0, 0, 1, 2, 8, 0x10, 0x20, 9, rnd.getrandbits(8)])])


def block_record(e, b, walls=None, assigned=0, flags=None):
    walls = walls if walls is not None else [rnd.randrange(40) if rnd.random() < 0.7 else 0 for _ in range(4)]
    rec = bytes(walls) + struct.pack('<HH', assigned, 0) + bytes([rnd.getrandbits(8),
                                                                   flags if flags is not None else rnd.choice([0, 0, 0, 0x10, 7])])
    e.poke('ds', BLOCKS + 10 * b, rec)


def objects(e, b):
    """a chain of made-up objects on block b; returns the head word"""
    head, prev = 0, None
    for k in range(rnd.choice([0, 0, 0, 1, 2, 3])):
        monster = rnd.random() < 0.3
        oid = (0x8000 | rnd.randrange(30)) if monster else rnd.randrange(1, 200)
        if prev is None:
            head = oid
        else:
            e.poke16('fs', prev, oid)
        prev = (MONSTERS + 0x2e * (oid & 0x7fff)) if monster else ITEMS + 16 * oid
        e.poke16('fs', prev, 0)
        if monster:
            break
    return head


# ---- groups -----------------------------------------------------------------------------------------------------
def g_dice(e):
    out, lost = [], 0
    for k in range(260):
        e.reset()
        e.poke('ds', SEED, rb(4))
        out.append(vector(e, 'rand', '0000:0a6a', []))
    for k in range(700):
        e.reset()
        e.poke('ds', SEED, rb(4))
        times = rnd.choice([0, 1, 2, 3, 5, 20, -1, 200])
        pips = rnd.choice([0, 1, 2, 4, 6, 10, 20, 100, 127, 200, 1000, 32000, -3])
        out.append(vector(e, 'roll', '0845:0636', [times, pips]))
    return [v for v in out if v], sum(v is None for v in out)


def g_block(e):
    out = []
    for k in range(180):
        e.reset()
        out.append(vector(e, 'newBlock', '09aa:0183', [rnd.randrange(0x400), k & 3]))
    for k in range(600):
        e.reset()
        wall_tables(e)
        b = rnd.randrange(0x400)
        block_record(e, b)
        d = rnd.choice([0, 1, 2, 3, -1])
        out.append(vector(e, 'testWall', '0845:0cf7', [b, d, rnd.choice([1, 1, 2, 8, 0x10, 0x20, 0x100, 0xff])]))
    for k in range(700):
        e.reset()
        wall_tables(e)
        b = rnd.randrange(0x400)
        block_record(e, b, assigned=objects(e, b))
        out.append(vector(e, 'passable', '09aa:0404', [b, rnd.randrange(4), rnd.getrandbits(1)]))
    for k in range(200):
        e.reset()
        b, ox, oy = rnd.randrange(0x400), rnd.getrandbits(8), rnd.getrandbits(8)
        out.append(vector(e, 'coords', '1aff:030e', [0x10, BUF, 0x12, BUF, b, ox, oy], ret_used=False))
    return [v for v in out if v], sum(v is None for v in out)


def move_stubs(e):
    def script(emu, args):
        # a level script may move the party or forbid what follows the step
        roll = rnd.random()
        poke = []
        if roll < 0.08:
            poke = [['ds', UPDATE, struct.pack('<H', 0x200).hex()]]
        elif roll < 0.14:
            poke = [['ds', PARTY, struct.pack('<H', rnd.randrange(0x400)).hex()]]
        elif roll < 0.18:
            poke = [['ds', REDRAW, '00']]
        for seg, o, h in poke:
            emu.uc.mem_write(SEGS[seg] * 16 + o, bytes.fromhex(h))
            emu._write(None, 0, SEGS[seg] * 16 + o, len(h) // 2, 0, seg)
        emu.stub_pokes.append(poke)
        return 0

    e.stub('09aa:0007', 'highlight', 2)
    e.stub((0x9aa + X.load, 0x3c3), 'blocked', 1)
    e.stub('0845:13d6', 'script', 2, script)
    e.stub('0845:114d', 'environment', 1)
    for where, name, n in (('0acb:001e', 'animForward', 1), ('0acb:032e', 'animBack', 1), ('0acb:07a7', 'animLeft', 1),
                           ('0acb:089c', 'animRight', 1), ('0acb:0461', 'animTurnLeft', 1),
                           ('0acb:0604', 'animTurnRight', 1)):
        e.stub(where, name, n)
    e.stub('0845:15d9', 'draw', 1)
    e.stub((0x9aa + X.load, 0x5b3), 'mapBlock', 1)


def move_state(e, open_bias):
    wall_tables(e)
    b = rnd.randrange(0x400)
    d = rnd.randrange(4)
    e.poke16('ds', PARTY, b)
    e.poke16('ds', DIR, d)
    e.poke('ds', LASTDIR, rb(1))
    e.poke('ds', REDRAW, rb(1))
    e.poke('ds', PARTYX, rb(4))
    e.poke16('ds', PFLAGS, rnd.choice([0, 4, rnd.getrandbits(16)]))
    e.poke16('ds', UPDATE, rnd.choice([0, 0x200, rnd.getrandbits(16)]))
    e.poke16('ds', 0x806a, 0)
    for nd in range(4):
        n = (b + [-32, 1, 32, -1][nd]) & 0x3ff
        walls = [0, 0, 0, 0] if rnd.random() < open_bias else None
        if rnd.random() < 0.08:
            walls = [0x1a] + [rnd.randrange(1, 30) for _ in range(3)]
            e.poke('ds', FLAGS + 0x1a, [0])
        block_record(e, n, walls, assigned=objects(e, n) if rnd.random() < 0.4 else 0,
                     flags=0 if walls is not None else None)
    return b, d


def button(e):
    """a made-up button record at BUF:0100; returns the far pointer arguments"""
    e.poke16('buf', 0x100 + 0x2e, rnd.choice([0, 0x1080, 0x80, 0x1000, rnd.getrandbits(16)]))
    e.poke16('buf', 0x100 + 0x38, rnd.choice([0, 0, 1]))
    return [0x100, BUF]


def g_move(e):
    out = []
    handlers = [('forward', '09aa:0197'), ('back', '09aa:01e4'), ('left', '09aa:0219'), ('right', '09aa:026a'),
                ('turnLeft', '09aa:02bb'), ('turnRight', (0x9aa + X.load, 0x33f))]
    for k in range(1500):
        e.reset()
        e.unstub()
        move_stubs(e)
        move_state(e, 0.6)
        name, where = handlers[k % 6]
        out.append(vector(e, name, where, button(e)))
    for k in range(600):
        e.reset()
        e.unstub()
        move_stubs(e)
        _, d = move_state(e, 0.6)
        out.append(vector(e, 'move', (0x9aa + X.load, 0x458),
                          [rnd.randrange(4), rnd.getrandbits(1), rnd.randrange(5), rnd.choice([0, 0x50, 0x54])]))
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


def door_stubs(e, visible):
    e.stub('0bbc:070e', 'timer', 2)
    e.stub('0845:046c', 'visible', 1, lambda emu, a: visible)
    e.stub('067a:02f5', 'soundAt', 2)
    e.stub('067a:026b', 'redraw', 1)
    e.stub('067a:0401', 'sound', 2)


def door_block(e, b):
    """a block with made-up door wall numbers 40..63 whose flag bytes step from shut (0x20) to open (0x10)"""
    base = rnd.choice([40, 48, 56])
    for k in range(8):
        e.poke('ds', FLAGS + base + k, [rnd.choice([0x21, 0x29]) if k == 0 else rnd.choice([0x10, 0x18]) if k == 4
                                        else rnd.choice([0, 1, 8, 9])])
    stage = rnd.choice([0, 0, 4, 4, 1, 2, 3])
    plain = rnd.randrange(1, 30)
    e.poke('ds', FLAGS + plain, [rnd.choice([0, 1, 8, 9])])
    pair = [base + stage, plain]
    if rnd.random() < 0.5:
        pair.reverse()
    walls = [pair[0], pair[1], pair[0], pair[1]]
    assigned = rnd.choice([0, 0, 0, 0x8000 | 3, 7])
    block_record(e, b, walls, assigned=assigned, flags=0)


def door_list(e, b):
    for k in range(3):
        used = rnd.choice([0, 0, 1, 2])
        blk = b if used == 1 and k == 1 else (rnd.randrange(1, 0x400) if used else 0)
        e.poke('ds', DOORS + 4 * k, struct.pack('<Hbb', blk, rnd.choice([0, 1]), rnd.choice([1, -1])))


def g_door(e):
    out = []
    for k in range(900):
        e.reset()
        e.unstub()
        door_stubs(e, rnd.getrandbits(1))
        wall_tables(e)
        b = rnd.randrange(1, 0x400)
        door_block(e, b)
        door_list(e, b)
        e.poke16('ds', PARTY, rnd.choice([b, (b + 1) & 0x3ff, rnd.randrange(0x400)]))
        e.poke16('ds', 0x7fd6, rnd.choice([0, 1]))
        e.poke16('ds', 0x7fb6, 0)
        if k % 3 == 0:
            out.append(vector(e, 'doorSwitch', '13e8:0358', [b, rnd.getrandbits(16), rnd.choice([0, 0, 1, -1])],
                              ret_used=False))
        elif k % 3 == 1:
            out.append(vector(e, 'doorStart', '13e8:03e9', [b, rnd.choice([1, -1])], ret_used=False))
        else:
            # the timer: three entries, each on a door block of its own
            for i in range(3):
                blk = 100 + 7 * i
                door_block(e, blk)
                side = rnd.choice([0, 1])
                e.poke('ds', DOORS + 4 * i, struct.pack('<Hbb', blk if rnd.random() < 0.7 else 0, side,
                                                        rnd.choice([1, -1])))
            out.append(vector(e, 'doorTimer', '0bbc:004a', [0x10], ret_used=False))
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


def g_click(e):
    out = []
    handlers = [(1, 'wallScript', 0xd4), (2, 'leverOn', 0x11c), (3, 'leverOff', 0x17c), (4, 'niche', 0x1dc),
                (5, 'doorButton', 0x1f1)]
    for k in range(1000):
        e.reset()
        e.unstub()
        door_stubs(e, rnd.getrandbits(1))
        hit = rnd.getrandbits(1)
        e.stub((0x13e8 + X.load, 0x5), 'hitTest', 1, lambda emu, a, h=hit: h)
        e.stub('154c:000f', 'pointer', 1)

        def script(emu, args, mode=rnd.choice([0, 0, 1])):
            poke = [['ds', 0x4be0, '0100']] if mode else []
            for seg, o, h in poke:
                emu.uc.mem_write(SEGS[seg] * 16 + o, bytes.fromhex(h))
                emu._write(None, 0, SEGS[seg] * 16 + o, len(h) // 2, 0, seg)
            emu.stub_pokes.append(poke)
            return 0

        e.stub('0845:13d6', 'script', 2, script)
        e.stub('2120:0007', 'delay', 1)
        e.stub((0x13e8 + X.load, 0x358), 'doorSwitch', 3)
        b = rnd.randrange(1, 0x400)
        side = rnd.randrange(4)
        wall_tables(e)
        walls = [rnd.randrange(1, 40) for _ in range(4)]
        block_record(e, b, walls)
        for w in walls:
            e.poke('ds', SHAPE + w, [rnd.choice([0, 1, 5, 200])])
        e.poke16('ds', 0x7fb6, 0)
        e.poke16('ds', 0x4be0, rnd.getrandbits(16))
        kind, name, ofs = handlers[k % 5]
        out.append(vector(e, name, (0x13e8 + X.load, ofs), [b, side]))
    # the dispatcher: the wall the party faces picks its handler by the wall's special type
    table = {1: 0xd4, 2: 0x11c, 3: 0x17c, 4: 0x1dc, 5: 0x1f1, 6: 0x261}
    for k in range(600):
        e.reset()
        e.unstub()
        for kind, ofs in table.items():
            e.stub((0x13e8 + X.load, ofs), f'special{kind}', 2, lambda emu, a: rnd.getrandbits(1))
        e.stub('2169:062e', None, 0)
        b, d = rnd.randrange(0x400), rnd.randrange(4)
        e.poke16('ds', PARTY, b)
        e.poke16('ds', DIR, d)
        n = (b + [-32, 1, 32, -1][d]) & 0x3ff
        walls = [rnd.randrange(1, 40) for _ in range(4)]
        block_record(e, n, walls)
        for w in walls:
            e.poke('fs', SPECIAL + w, [rnd.choice([0, 1, 2, 3, 4, 5, 6])])
        out.append(vector(e, 'clickAhead', (0x13e8 + X.load, 0x2fa), []))
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


def g_wll(e):
    """the wall-table loader over a made-up file"""
    out = []
    for k in range(80):
        e.reset()
        e.unstub()
        n = rnd.choice([1, 2, 5, 20, 60])
        records = [struct.pack('<6H', rnd.randrange(1, 80), rnd.getrandbits(8),
                               rnd.choice([0, 1, 3, 0x20, 0xffff, rnd.randrange(1, 60)]), rnd.randrange(8),
                               rnd.getrandbits(8), rnd.getrandbits(8)) for _ in range(n)]
        data = struct.pack('<H', rnd.randrange(10)) + b''.join(records)
        pos = [0]

        def read(emu, a, data=data, pos=pos):
            # (handle, buffer offset, buffer segment, size, size high)
            chunk = data[pos[0]:pos[0] + a[3]]
            pos[0] += len(chunk)
            emu.uc.mem_write(a[2] * 16 + a[1], chunk)
            return len(chunk)

        e.stub('0000:4b99', None, 0)
        e.stub('1809:0000', None, 0, lambda emu, a: 5)
        e.stub('1809:084d', None, 5, read)
        e.stub('1809:058d', None, 0)
        e.stub(unit(0x2d2c, 0x130), None, 0)
        e.stub(unit(0x2d2c, 0x35c), None, 0)
        e.stub(unit(0x2d2c, 0x21a), 'decoration', 1, lambda emu, a: (a[0] * 3 + 1) & 0xff)
        flag = rnd.choice([0, 1, 1])
        v = vector(e, 'loadWalls', unit(0x2d2c, 0x14a0), [rnd.randrange(1, 29), flag], ret_used=False, f=data.hex())
        out.append(v)
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


# ---- the script interpreter --------------------------------------------------------------------------------------
NATIVE_SEG = 0xa000


def emc_program(length):
    """made-up code, mostly well formed, so that runs get somewhere"""
    words = []
    for _ in range(length):
        op = rnd.choice([0, 1, 2, 2, 3, 3, 3, 3, 3, 4, 5, 5, 6, 7, 8, 8, 9, 10, 11, 12, 13, 14, 14, 15, 16, 16,
                         17, 17, 17, 17, 18])
        if op == 0:
            words.append(0x8000 | rnd.randrange(length))
            continue
        small = rnd.randrange(-4, 6)
        if op in (2, 8):
            small = rnd.choice([0, 0, 1, 1, 1, 2])
        elif op in (5, 9):
            small = rnd.randrange(32)
        elif op == 16:
            small = rnd.choice([0, 1, 2, 2, 3])
        elif op == 17:
            small = rnd.choice(list(range(18)) * 3 + [18])
        elif op in (12, 13):
            small = rnd.randrange(3)
        elif op == 14:
            small = rnd.randrange(192)
        if op == 15:
            words.append(0x2000 | op << 8)
            words.append(rnd.choice([0, 0x8000]) | rnd.randrange(length))
        elif op == 3 and rnd.random() < 0.3:
            words.append(0x2000 | op << 8)
            words.append(rnd.choice([0, 1, 2, 0x10, 0x8000, 0xffff, 0x7fff, rnd.getrandbits(16)]))
        else:
            words.append(0x4000 | op << 8 | (small & 0xff))
    return words


def g_emc(e):
    out, lost = [], 0

    def native(emu, a):
        r = rnd.choice([0, 1, rnd.getrandbits(16)])
        return r

    for k in range(256):
        e.uc.mem_write(NATIVE_SEG * 16 + 4 * k, b'\xcb')
        e.stub((NATIVE_SEG, 4 * k), f'n{k}', 0, native)
    for k in range(1100):
        e.reset()
        words = emc_program(rnd.choice([8, 30, 120, 300]))
        code = struct.pack(f'>{len(words)}H', *words)
        order = [rnd.randrange(max(1, len(words) // 2)), 0xffff]
        e.poke('buf', 0x1000, code)
        e.poke('buf', 0x3000, struct.pack('<2H', *order))
        e.poke('buf', 0x404, struct.pack('<HH', 0x1000, BUF))          # data
        e.poke('buf', 0x408, struct.pack('<HH', 0x3000, BUF))          # function starts
        e.poke('buf', 0x40e, struct.pack('<HH', 0x600, BUF))           # natives
        e.uc.mem_write(BUF * 16 + 0x600, b''.join(struct.pack('<HH', 4 * i, NATIVE_SEG) for i in range(256)))
        garbage = rb(0xf6)
        e.poke('buf', 0, garbage)
        if e.run('0f28:032c', [0, BUF, 0x400, BUF]) is None:
            lost += 1
            continue
        fn = 1 if k % 25 == 0 else 0
        if e.run('0f28:035f', [0, BUF, fn]) is None:
            lost += 1
            continue
        e.poke('buf', 0x0e, rb(20))                                     # variables, as a caller sets them
        steps, ok = 0, True
        while steps < 300:
            r = e.run('0f28:04a0', [0, BUF])
            if r is None:
                ok = False
                break
            steps += 1
            if not r:
                break
            at = e.w(BUF * 16)                                          # a jump out of the code runs memory: no verdict
            sp = e.w(BUF * 16 + 0xc)                                    # an underflow reads past the record
            if not 0x1000 <= at < 0x1000 + len(code) or 102 < sp < 0x8000:
                ok = False
                break
        if not ok:                                                      # a division by zero stops the machine
            lost += 1
            continue
        state = bytes(e.uc.mem_read(BUF * 16, 0x100))
        ip, seg = struct.unpack_from('<HH', state)
        out.append(dict(u='emc', fn=fn, code=code.hex(), order=order, i=[p for p in e.inputs if p[1] in (0, 0xe)],
                        c=[[n, []] for n, _ in e.calls], x=e.answers, steps=steps,
                        ip=(ip - 0x1000) // 2 if seg else -1, s=state[8:0xf6].hex()))
    e.unstub()
    return out, lost


# ---- native functions of the scripts --------------------------------------------------------------------------
NATIVE_TABLE = 0x2494          # ds: 192 far pointers, read by the script loader


def native_addr(k):
    a = DS * 16 + NATIVE_TABLE + 4 * k
    off, seg = struct.unpack('<HH', bytes(X.image[a - X.load * 16:a - X.load * 16 + 4]))
    return X.resolve(seg, off)


def g_natives(e):
    out = []
    for k in range(1400):
        e.reset()
        e.unstub()
        for where, name, n in (('0845:046c', 'visible', 1), ('09aa:05b3', 'mapBlock', 1), ('0845:0acf', 'setHand', 1),
                               ('0bbc:058a', 'timerOn', 1), ('231c:0048', 'timerOff', 1), ('231c:0008', 'timerStop', 1),
                               ('13e8:0358', 'doorSwitch', 3), ('0845:155d', 'killMonsters', 1)):
            e.stub(where, name, n)
        e.stub((0x9aa + X.load, 7), 'highlight', 2)
        wall_tables(e)
        b = rnd.randrange(0x400)
        block_record(e, b)
        wall = rnd.randrange(40)
        e.poke('fs', AUTOMAP + wall, [rnd.choice([0, 0x11, 0x11, rnd.getrandbits(8)])])
        nat = [0, 1, 3, 7, 8, 28, 48, 49, 83][k % 9]
        side = rnd.randrange(4)
        flag = rnd.randrange(-20, 1200)
        args = {0: [b, rnd.choice([side, -1]), wall], 1: [b, rnd.getrandbits(16)],
                3: [rnd.randrange(5), rnd.randrange(1, 30)], 7: [flag, rnd.getrandbits(1)], 8: [flag],
                48: [rnd.choice([0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13]), rnd.randrange(8),
                     rnd.choice([0, 1, rnd.randrange(0x400)])], 49: [b, rnd.choice([0, 1, -1])]}.get(nat, [])
        if nat in (7, 8):
            word = (flag & 0xffff) >> 4 if nat == 7 else flag >> 4
            e.poke('ds', (0x804c + 2 * word) & 0xffff, rb(2))
        e.poke16('ds', PARTY, rnd.randrange(0x400))
        e.poke16('ds', DIR, rnd.randrange(4))
        e.poke16('ds', 0x8048, rnd.getrandbits(8))
        e.poke('ds', SEED, rb(4))
        e.poke('ds', 0x81fe, [rnd.choice([0, 1])])
        e.poke('fs', 0x45, [rnd.choice([0, 2])])
        sp = 100 - len(args)
        e.poke16('buf', 0xc, sp)
        for i, v in enumerate(args):
            e.poke16('buf', 0x2c + 2 * (sp + i), v)
        v = vector(e, f'native{nat}', native_addr(nat), [0, BUF], n=[a & 0xffff for a in args])
        out.append(v)
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


# ---- round 2: more script functions and the level change -------------------------------------------------------
def emc_args(e, args):
    sp = 100 - len(args)
    e.poke16('buf', 0xc, sp)
    for i, v in enumerate(args):
        e.poke16('buf', 0x2c + 2 * (sp + i), v)


def g_natives2(e):
    out = []
    for k in range(1200):
        e.reset()
        e.unstub()
        e.stub('0845:0ac7', None, 0, lambda emu, a: emu.w(DS * 16 + 0x8048))     # "the item in hand": the real read
        nat = [35, 45, 46, 47, 71, 124, 21, 24, 53, 54][k % 10]
        for at in (PARTY, DIR, 0x7fe5, 0x81dc, 0x81e0, 0x7fd6, 0x81dd, REDRAW, 0x7fdd, 0x7fde, 0x81ff, 0xabb8, 0x8048,
                   0x20d7):
            e.poke('ds', at, rb(2))
        for i in range(16):
            e.poke('ds', 0x81e2 + 2 * i, rb(2))
            e.poke('ds', 0x8114 + 2 * i, rb(2))
        if nat == 35:
            args = [rnd.randrange(4), rnd.randrange(8)] + [rnd.getrandbits(16) for _ in range(8)]
        elif nat == 45:
            args = [rnd.randrange(16)]
        elif nat == 46:
            args = [rnd.randrange(16), rnd.getrandbits(16)]
        elif nat == 47:
            args = [rnd.randrange(16), rnd.randrange(16)]
        elif nat == 71:
            v = rnd.getrandbits(16)
            e.poke16('ds', 0x81e0, rnd.choice([v, v + 1, v - 1, rnd.getrandbits(16)]))
            args = [v]
        elif nat in (21, 24):
            args = [rnd.randrange(8), rnd.randrange(8), rnd.randrange(8), rnd.getrandbits(1), rnd.getrandbits(1)]
            if nat == 24:
                wall_tables(e, range(3, 23))
            table = 0x3000
            e.poke('buf', table, struct.pack('<8H', *[rnd.randrange(256) for _ in range(8)]))
            e.poke('buf', 0x3100, struct.pack('<HH', table, BUF))          # the script's text table
            e.poke('buf', 4, struct.pack('<HH', 0x3100, BUF))
            swap = lambda emu, a: ((a[0] << 8) | (a[0] >> 8)) & 0xffff
            e.stub('2315:0018', None, 1, swap)
            e.stub(unit(0x2d2c, 0x130), 'decoSet', 5)
            e.stub('2d46:0020', 'doorFile', 3)
            e.stub(unit(0x2d2c, 0x20c1), 'doorShape', 3, lambda emu, a: rnd.getrandbits(32))
        elif nat == 53:
            args = [rnd.randrange(40)]
            e.stub(unit(0x2d2c, 0x21a), 'decoration', 1, lambda emu, a: rnd.randrange(30))
        else:
            args = [rnd.getrandbits(16)]
        emc_args(e, args)
        v = vector(e, f'native{nat}', native_addr(nat), [0, BUF], n=[a & 0xffff for a in args])
        if v and nat in (21, 24):                                     # the port passes the script's text numbers
            v['c'] = [[n, v['n'][:2] if n == 'decoSet' else v['n'][:1] if n == 'doorFile' else a[1:2]] for n, a in v['c']]
        if v and nat == 24:
            v['x'] = [0, *v['x'][1:]]
        out.append(v)
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


def g_change(e):
    """native 60, the level change: the level loader (2d2c:11d6) is a stub that logs the level asked for"""
    out = []
    for k in range(300):
        e.reset()
        e.unstub()
        for where, name, n in (('0845:03d4', 'wait', 1), ('1ebc:00e7', 'pointerOff', 0), ('1e59:001d', 'clearView', 4),
                               ('1ebc:00fe', 'pointerOn', 0), ('231c:0048', 'timerOff', 1), ('0b6b:0272', 'effectOff', 5),
                               ('231c:0008', 'timerStop', 1)):
            e.stub(where, name, n)
        e.stub(unit(0x2d2c, 0x2278), 'clearMonsters', 0)
        e.stub((0x2d3c + X.load, 0x20), 'keepLevel', 0)
        e.stub(unit(0x2d2c, 0x11d6), 'loadLevel', 1)
        e.poke('ds', 0x4dcc, bytes(0x11 * 8))
        args = [rnd.randrange(1, 30), rnd.randrange(0x400), rnd.randrange(4)]
        e.poke16('buf', 0, 0x1234)
        e.poke16('buf', 2, BUF)
        emc_args(e, args)
        e.poke16('ds', PARTY, rnd.randrange(0x400))
        e.poke16('ds', DIR, rnd.randrange(4))
        out.append(vector(e, 'native60', native_addr(60), [0, BUF], n=args))
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


# ---- the view (overlay unit 2cda) -------------------------------------------------------------------------------
YSEG, TSEG, SSEG, XSEG = (v + X.load for v in (0x2494, 0x27d5, 0x24dc, 0x244c))
VMP_AT, SHAPES_AT = 0x1000, 0x6000
VCN_WIN = 13


def vmp_word(i, seed):
    """the made-up wall-set map, the same on both sides: every third word empty"""
    v = ((i + seed) * 2654435761) & 0xffffffff
    return 0 if v % 3 == 0 else (v >> 9) & 0x7fff


def words(vals):
    return struct.pack(f'<{len(vals)}H', *[v & 0xffff for v in vals])


def view_state(e, k):
    """made-up geometry tables, walls, decorations and shapes: everything the renderer reads"""
    r = rnd
    e.poke('ds', 0x94, [r.randrange(4) for _ in range(12)])
    e.poke('ds', 0xa0, [r.randrange(4) for _ in range(18)])
    e.poke('ds', 0xb2, words([r.choice([0x100, 0x80, 0xc0, 0x60]) for _ in range(8)]))
    e.poke('ds', 0xc2, words([r.randrange(0, 9) for _ in range(20)]))
    e.poke('ds', 0xea, words([r.randrange(-20, 20) for _ in range(5)]))
    e.poke('ds', 0x12b, [r.randrange(0, 23) for _ in range(9)])
    sparse = r.random() < 0.5                       # half the states keep most slots open
    e.poke('ds', 0x133, bytes(r.choice([0] * (8 if sparse else 2) + [r.randrange(-22, 23), -40, -41 if not sparse else 0]) & 0xff
                              for _ in range(18 * 18)))
    e.poke('ds', 0x277, [r.choice([0, 0, r.randrange(23)]) if i % 2 == 0 else r.choice([22, 22, r.randrange(23)])
                         for i in range(18 * 18 * 2)])
    e.poke('ds', 0x547, [r.randrange(4) for _ in range(36)])
    e.poke('ds', 0x56b, bytes(r.randrange(-9, 10) & 0xff for _ in range(36)))
    e.poke('ds', 0x58f, [r.choice([0, 1, 1, 2, 3, 4, 5, 9]) for _ in range(10)])
    e.poke('ds', 0x599, words([r.choice([0, 0x100, 0x100, 0x80, 0xa0]) for _ in range(36)]))
    e.poke('ds', 0x5e1, words([r.choice([0, 0x100, 0x100, 0x80, 0xa0]) for _ in range(36)]))
    e.poke('ds', 0x629, words([r.randrange(-100, 101) for _ in range(36)]))
    e.poke('ds', 0x671, bytes(r.randrange(-40, 80) & 0xff for _ in range(36)))
    order = list(range(18))
    if r.random() < 0.5:
        r.shuffle(order)
    e.poke('ds', 0x695, order)
    nw = 24
    e.poke('ds', 0x53be, [r.choice([0, 1, 1, 2, 3]) for _ in range(nw)])
    e.poke('ds', 0x531e, [r.choice([0, 0, 0, 1, 8, 8, 0x18, 0x80, 0x10]) for _ in range(nw)])
    e.poke('ds', 0x536e, [r.choice([0, 1, 2, 3, 4, 5, 6]) for _ in range(nw)])
    e.poke('ds', 0x6a7, [r.randrange(nw) for _ in range(nw)])
    e.poke('ds', 0x6be, [r.randrange(4) for _ in range(nw)])
    e.poke('ds', 0x1f3b, words([0] * (8 * VCN_WIN) + [r.randrange(0, 40), 0, r.randrange(1, 121)]))
    for i in range(1, 7):                              # decoration records: ten pictures, flags, x and y, chain
        rec = (words([r.choice([0xffff, r.randrange(24), r.randrange(24), r.randrange(24)]) for _ in range(10)])
               + bytes(r.choice([0, 0, 1, 1]) for _ in range(10))
               + words([r.randrange(-60, 60) for _ in range(10)]) + words([r.randrange(-40, 60) for _ in range(10)])
               + bytes([r.randrange(i + 1, 7) if i < 6 and r.random() < 0.3 else 0,
                        r.choice([0, 0, 1, 2, 4, 8, 3, 5, 9])]))
        e.poke('ds', 0x5a52 + 0x48 * i, rec)
    ptrs = b''
    for i in range(28):
        hdr = bytes([0, 0, r.randrange(1, 121)]) + struct.pack('<H', r.randrange(1, 177)) + bytes(3)
        e.poke('buf', SHAPES_AT + 16 * i, hdr)
        ptrs += struct.pack('<HH', SHAPES_AT + 16 * i, BUF)
    e.poke('ds', 0x5412, ptrs[:24 * 4])
    e.poke('fs', 0x58a, ptrs[24 * 4:])
    e.poke('ds', 0x7c72, words([r.getrandbits(16) for _ in range(18)]))
    e.poke('ds', 0x4d72, words([r.choice([0, 2])]))
    e.poke('y', 0, words([r.randrange(-30, 60) for _ in range(0x240)]))
    e.poke('t', 0, bytes(r.randrange(0, 25) for _ in range(128)))
    e.poke('z', 0, words([r.choice([0, 0x40, 0x80, 0x100, 0x140]) for _ in range(0x140)]))
    e.poke('x', 0, words([r.randrange(-60, 120) for _ in range(0x240)]))


def shape_call(emu, a):
    """1fd6:000a: the arguments that count, by the flags word (7th)"""
    return 0


def window_call(emu, a):
    """1e9a:000b(window, column, row, columns, rows): it writes the window table, which the view reads back"""
    emu.uc.mem_write(DS * 16 + 0x1f3b + 16 * a[0], struct.pack('<4H', *a[1:]))


def shape_args(a):
    f = a[6]
    return a[:7 + (2 if f & 0x8000 else 0) + (3 if f & 0x100 else 0) + (2 if f & 0x1000 else 0) + 2]


def g_view(e):
    out = []
    offsets = DS * 16 + 0x2083
    seed = 7
    e.uc.mem_write(BUF * 16 + VMP_AT, words([vmp_word(i, seed) for i in range(330 + 431 * 3)]))
    for k in range(260):
        e.reset()
        e.unstub()
        e.uc.mem_write(BUF * 16 + VMP_AT, words([vmp_word(i, seed) for i in range(330 + 431 * 3)]))
        e.stub('1fd6:000a', 'shape', 16, shape_call)
        e.stub('1e9a:000b', 'clip', 5, window_call)
        e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
        e.stub('0845:0631', None, 0)
        e.stub(unit(0x2cda, 0x22ae), 'things', 2)
        e.stub(unit(0x2cda, 0x1655), 'items', 1)
        e.poke('ds', 0x7fc8, struct.pack('<HH', VMP_AT, BUF))
        view_state(e, k)
        dirn = rnd.randrange(4)
        facing = dirn if k % 5 else rnd.randrange(4)
        e.poke16('ds', DIR, facing)
        square = rnd.randrange(0x400)
        table = bytes(rnd.choice([0, 1, -1, 32, -32, 33, -31, 2, -2, 64, -64, 31, -33, 96, -96, 34, -30, 63]) & 0xff
                      for _ in range(18))
        e.poke('ds', 0x2083 + 18 * dirn, table)
        for off in sorted({(square + ((t ^ 0x80) - 0x80)) & 0x3ff for t in table}):
            walls = bytes(rnd.choice([0, 0, 0, rnd.randrange(24)]) for _ in range(4))
            e.poke('ds', BLOCKS + 10 * off, walls + struct.pack('<HH', rnd.choice([0, 0, 5]), 0))
        for at in (0x3ffa, 0x3ffc):
            e.poke('ds', at, words([0x100]))
        if e.run(unit(0x2cda, 0x472), [square, dirn]) is None:
            out.append(None)
            continue
        first = e.changes()
        v = vector(e, 'view', unit(0x2cda, 0x1d49), [square, dirn], ret_used=False, seed=seed)
        if v:
            v['c'] = [[n, shape_args(a) if n == 'shape' else a] for n, a in v['c']]
            v['w0'] = [w for w in first if w[0] == 'ds' and w[1] < 0x4600 and w[1] >= 0x4000]
            v['w'] = [w for w in v['w'] if w[0] == 'ds' and 0x4000 <= w[1] < 0x4b00]
        out.append(v)
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


def g_deco_click(e):
    out = []
    for k in range(180):
        e.reset()
        e.unstub()
        view_state(e, k)
        ans = [rnd.choice([0, 0, 1]) for _ in range(8)]
        e.stub('0845:03b4', 'inside', 4, lambda emu, a, ans=ans: ans[len(emu.calls) - 1])
        e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
        out.append(vector(e, 'decoClick', '13e8:0005', [rnd.choice([0, 1, 2, 3, 4, 5, 6])]))
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


def g_deco(e):
    out = []
    for k in range(200):
        e.reset()
        e.unstub()
        records = rnd.randrange(3, 12)
        dat = b''
        for i in range(records):
            rec = words([rnd.choice([0xffff, 0xffff, rnd.randrange(30)]) for _ in range(10)])
            rec += rb(0x46 - 20) + bytes([rnd.randrange(i + 1, records) if i + 1 < records and rnd.random() < 0.4 else 0, rnd.getrandbits(8)])
            dat += rec
        e.poke('buf', 0x1000, dat)
        e.poke('ds', 0x4b4a, struct.pack('<HH', 0x1000, BUF))
        cache = bytearray(0x1388)
        if rnd.random() < 0.3:                          # something already cached
            struct.pack_into('<H', cache, 2 * rnd.randrange(30), rnd.randrange(1, 5))
        if rnd.random() < 0.2:
            struct.pack_into('<H', cache, 0xfa0 + 2 * 1, 3)
        e.poke('buf', 0x4000, cache)
        e.poke('ds', 0x4edc, struct.pack('<HH', 0x4000, BUF))
        e.poke('ds', 0x4b46, words([rnd.randrange(1, 8), rnd.randrange(1, 40)]))
        e.stub('215f:0003', None, 1)
        e.stub(unit(0x2d2c, 0x1f87), 'shape', 2, lambda emu, a: (rnd.randrange(1, 0xffff) | (BUF << 16)))
        v = vector(e, 'deco', unit(0x2d2c, 0x21a), [rnd.choice([1, 1, 2, rnd.randrange(records)])])
        if v:
            v['c'] = [[n, [a[1]]] for n, a in v['c']]
            v['w'] = [w for w in v['w'] if not (w[0] == 'ds' and 0x4000 <= w[1] < 0x4100)]
        out.append(v)
    e.unstub()
    return [v for v in out if v], sum(v is None for v in out)


GROUPS = {'deco': g_deco, 'view': g_view, 'decoClick': g_deco_click, 'natives2': g_natives2, 'change': g_change, 'dice': g_dice, 'block': g_block, 'move': g_move, 'door': g_door, 'click': g_click, 'walls': g_wll, 'emc': g_emc, 'natives': g_natives}

if __name__ == '__main__':
    emu = Emu()
    for group in sys.argv[1:] or GROUPS:
        rnd.seed(f'lol {group}')
        emu.unstub()
        save(group, *GROUPS[group](emu))
