"""Unicorn set-up for single routines of the user's WIZARD.EXE (offline tool and test
oracle only; nothing here runs in play). Needs `unicorn`, e.g. the venv of
tools/mm2/rules_oracle. All data is read from the user's files at run time."""

import struct
from pathlib import Path

from unicorn import UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32, Uc
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_EIP,
                               UC_X86_REG_ESP)

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / 'data/wizardry7/gold'
ASSETS = ROOT / 'public/assets/wizardry7/pc'

# code
SET_ENVIRONMENT = 0x486A16
# the run of picture loads in the start-up routine (a stretch of 0x40BA47, not a whole routine)
LOAD_COMMON, LOAD_COMMON_END = 0x40BAE5, 0x40BD95
# screen loading and drawing inside that stretch
COMMON_OTHER = (0x408E72, 0x40CC18, 0x40C6EB)
LOAD_SET = 0x4869F9
LOAD_PICTURE = 0x46B135
DRAW_VIEW = 0x480523
READ_RECORD = 0x468023  # record of a SCENARIO section, by number (through DISK.HDR)
LOAD_PICTURE_FILE = 0x40C9FF
SKY_COLOUR = 0x414182
RANDOM = 0x468233
DRAW_PIECE = 0x4271BB
DRAW_PIECE_BMP = 0x427764
DRAW_PICTURE = 0x42853A
FILL = 0x402130
WALL_VALUE = 0x416137
# calls made by the view routines that do not draw the view
SILENT = (0x46B3FA, 0x468E00)

# data
MAZE_PTR, SPEC_PTR, SCREEN_PTR = 0x4ADD04, 0x4B0EF8, 0x4A7100
LEVEL, BLOCK, COL, ROW, GX, GY = 0x4A0FF0, 0x4A1004, 0x4A0FFC, 0x4A1000, 0x4A0FF4, 0x4A0FF8
FACING, ENV_TYPE, MODE = 0x4A1008, 0x4A0FDC, 0x4A0F94
SHADE_LIMIT = 0x49FC30
TIME, PHASE, EVENT_LEVEL, OUTDOOR = 0x4A104C, 0x4A1200, 0x4A1034, 0x4A2B08
MASTER_AT, DISK_AT, SLOT_NUMBERS, ANCHORS = 0x4B0520, 0x4B0B60, 0x4B0690, 0x4AEC80
MESSAGE_HANDLE, SCENARIO_HANDLE = 0x4A0B64, 0x4A0B68
MESSAGE_INDEX, MESSAGE_BLOCK_NUMBER, MESSAGE_MISSING, READ_MESSAGE = 0x4B10A0, 0x4A0F74, 0x4A0F78, 0x467E33
# import table entries the record and message readers use
IAT_SET_FILE_POINTER, IAT_READ_FILE = 0x6AE45C, 0x6AE460
SEEK_AT, READ_AT = 0x8F0000, 0x8F0100

MAZE_AT, SPEC_AT, SCREEN_AT, STACK_AT, RETURN_AT = 0x800000, 0x810000, 0x840000, 0x8E0000, 0x8F8000


class Game:
    def __init__(self):
        self.exe = (DATA / 'WIZARD.EXE').read_bytes()
        self.scenario = (DATA / 'SCENARIO.GLD').read_bytes()
        master = (DATA / 'MASTER.HDR').read_bytes()
        sizes = struct.unpack_from('<10H', master, 0)
        counts = struct.unpack_from('<10H', master, 20)
        self.sections, at = [], 0
        for size, count in zip(sizes, counts):
            self.sections.append((at, size, count))
            at += size * count

        mu = self.mu = Uc(UC_ARCH_X86, UC_MODE_32)
        mu.mem_map(0x400000, 0x300000)
        pe = struct.unpack_from('<I', self.exe, 0x3C)[0]
        n_sections = struct.unpack_from('<H', self.exe, pe + 6)[0]
        table = pe + 24 + struct.unpack_from('<H', self.exe, pe + 20)[0]
        self.pe_sections = []
        for i in range(n_sections):
            vsize, va, rsize, raw = struct.unpack_from('<4I', self.exe, table + 40 * i + 8)
            n = min(vsize, rsize)
            self.pe_sections.append((0x400000 + va, raw, n))
            if 0x400000 + va + n <= 0x700000:
                mu.mem_write(0x400000 + va, self.exe[raw:raw + n])
        mu.mem_map(0x800000, 0x100000)
        self.hooks = {}
        self._files(master)

    def _files(self, master):
        """What the program's record reader needs: the two headers it keeps in memory and
        the two Windows calls it makes, served from SCENARIO.GLD."""
        mu = self.mu
        mu.mem_write(MASTER_AT, master)
        mu.mem_write(DISK_AT, (DATA / 'DISK.HDR').read_bytes())
        at = [0]

        def leave(n, value):
            sp = mu.reg_read(UC_X86_REG_ESP)
            back = struct.unpack('<I', mu.mem_read(sp, 4))[0]
            mu.reg_write(UC_X86_REG_ESP, sp + 4 + 4 * n)  # stdcall
            mu.reg_write(UC_X86_REG_EIP, back)
            mu.reg_write(UC_X86_REG_EAX, value)

        def seek(*_):
            at[0] = self.args(2)[1]
            leave(4, at[0])

        self.w32(MESSAGE_HANDLE, 1)
        self.w32(SCENARIO_HANDLE, 2)
        files = {1: (DATA / 'MSG.GLD').read_bytes(), 2: self.scenario}

        def read(*_):
            _file, dest, n, done = [a & 0xFFFFFFFF for a in self.args(4)]
            data = files[_file][at[0]:at[0] + n]
            mu.mem_write(dest, data)
            mu.mem_write(done, struct.pack('<I', len(data)))
            leave(5, 1)

        for iat, addr, fn in ((IAT_SET_FILE_POINTER, SEEK_AT, seek), (IAT_READ_FILE, READ_AT, read)):
            self.w32(iat, addr)
            mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

    def bytes_at(self, va, n):
        for v, raw, size in self.pe_sections:
            if v <= va < v + size:
                return self.exe[raw + va - v:raw + va - v + n]
        raise ValueError(hex(va))

    # -- registers, memory -------------------------------------------------------------
    def w16(self, a, v):
        self.mu.mem_write(a, struct.pack('<H', v & 0xFFFF))

    def w32(self, a, v):
        self.mu.mem_write(a, struct.pack('<I', v))

    def r16(self, a):
        return struct.unpack('<h', self.mu.mem_read(a, 2))[0]

    def args(self, n):
        sp = self.mu.reg_read(UC_X86_REG_ESP)
        return list(struct.unpack('<%di' % n, self.mu.mem_read(sp + 4, 4 * n)))

    def args16(self, n):
        return [((a & 0xFFFF) ^ 0x8000) - 0x8000 for a in self.args(n)]

    def ret(self, value=0):
        sp = self.mu.reg_read(UC_X86_REG_ESP)
        back = struct.unpack('<I', self.mu.mem_read(sp, 4))[0]
        self.mu.reg_write(UC_X86_REG_ESP, sp + 4)
        self.mu.reg_write(UC_X86_REG_EIP, back)
        self.mu.reg_write(UC_X86_REG_EAX, value)

    def stub(self, addr, fn=None):
        """Replace the routine at `addr` with `fn(game)` (or nothing)."""
        def hook(_mu, _a, _s, _u):
            if fn:
                fn(self)
            self.ret(0)
        if addr in self.hooks:
            self.mu.hook_del(self.hooks[addr])
        self.hooks[addr] = self.mu.hook_add(UC_HOOK_CODE, hook, begin=addr, end=addr)

    def unstub(self, addr):
        self.mu.hook_del(self.hooks.pop(addr))

    def call(self, addr, *args, count=5_000_000):
        sp = STACK_AT + 0x10000
        self.mu.mem_write(sp, struct.pack('<I', RETURN_AT) + b''.join(struct.pack('<i', a) for a in args))
        self.mu.reg_write(UC_X86_REG_ESP, sp)
        self.mu.reg_write(UC_X86_REG_EBP, sp)
        self.mu.emu_start(addr, RETURN_AT, count=count)
        if self.mu.reg_read(UC_X86_REG_EIP) != RETURN_AT:
            raise RuntimeError('routine %#x did not return' % addr)
        return self.mu.reg_read(UC_X86_REG_EAX)

    # -- game state ----------------------------------------------------------------------
    def record(self, section, index):
        at, size, _count = self.sections[section]
        return self.scenario[at + size * index:at + size * (index + 1)]

    def load_level(self, level):
        self.mu.mem_write(MAZE_AT, self.record(2, level))
        self.mu.mem_write(SPEC_AT, self.record(3, level))
        self.w32(MAZE_PTR, MAZE_AT)
        self.w32(SPEC_PTR, SPEC_AT)
        self.w16(LEVEL, level)
        self.w16(MODE, 0)

    def environment(self, level):
        """Run the game's set-up for `level`: (type, {slot: set file}, {slot: MON number}).
        Each picture loaded also gets its record of SCENARIO section 8 (where it stands on
        the screen) read by the program's own routines."""
        sets, pics = {}, {}

        def load_set(g):
            name_at, slot = g.args(2)
            name = bytes(g.mu.mem_read(name_at, 16)).split(b'\0')[0].decode('ascii')
            sets[slot] = name

        def load_picture_file(g):
            name_at, slot = g.args(2)
            name = bytes(g.mu.mem_read(name_at, 16)).split(b'\0')[0].decode('ascii')
            pics[slot & 0xFFFF] = int(name[3:5])

        self.load_level(level)
        self.w16(ENV_TYPE, 0)
        self.mu.mem_write(SLOT_NUMBERS, b'\xff' * 16)
        self.mu.mem_write(ANCHORS, bytes(16 * 350))
        self.stub(LOAD_SET, load_set)
        self.stub(LOAD_PICTURE_FILE, load_picture_file)
        for a in SILENT + COMMON_OTHER:
            self.stub(a)
        # one set is loaded once at start-up: `push slot; push name` at CODE 0x40B832
        push = self.bytes_at(0x40B832, 7)
        name_at = struct.unpack_from('<I', push, 3)[0]
        sets[push[1]] = self.bytes_at(name_at, 16).split(b'\0')[0].decode('ascii')
        self.mu.reg_write(UC_X86_REG_ESP, STACK_AT + 0x8000)
        self.mu.reg_write(UC_X86_REG_EBP, STACK_AT + 0x8100)
        self.mu.emu_start(LOAD_COMMON, LOAD_COMMON_END, count=100_000)
        self.call(SET_ENVIRONMENT)
        self.unstub(LOAD_SET)
        self.unstub(LOAD_PICTURE_FILE)
        # no event has happened yet: the looked-at-square record names no level
        self.w16(EVENT_LEVEL, -1)
        return self.r16(ENV_TYPE), sets, pics

    def clock(self, time, phase=0):
        """Set the game clock and animation phase; the program chooses the sky colour."""
        self.w32(TIME, time)
        self.w16(PHASE, phase)
        self.call(SKY_COLOUR)

    def place(self, level_record, x, y, facing):
        """Put the party at global (x,y); False if no block holds the square."""
        for b in range(16):
            ox, oy = level_record[0x490 + b], level_record[0x4A0 + b]
            if ox <= x < ox + 8 and oy <= y < oy + 8:
                break
        else:
            return False
        for a, v in ((BLOCK, b), (COL, x - ox), (ROW, y - oy), (GX, x), (GY, y), (FACING, facing)):
            self.w16(a, v)
        return True

    def fixed_random(self, value):
        """Make the program's random(n) answer `value`."""
        def hook(_mu, _a, _s, _u):
            self.ret(value)
        if RANDOM in self.hooks:
            self.mu.hook_del(self.hooks[RANDOM])
        self.hooks[RANDOM] = self.mu.hook_add(UC_HOOK_CODE, hook, begin=RANDOM, end=RANDOM)

    def capture_view(self):
        """Run the game's view routine with its three drawing routines recorded."""
        ops = []

        def fill(g):
            ops.append([0, *g.args16(5)])

        def piece(g):
            ops.append([1, *g.args16(4)])

        def picture(g):
            a = g.args(11)
            slot, x, y, x0, x1, y0, y1, mirror = [((v & 0xFFFF) ^ 0x8000) - 0x8000 for v in a[:8]]
            frames = []
            for b in bytes(g.mu.mem_read(a[8] & 0xFFFFFFFF, 64)):
                if not b:
                    break
                frames.append(b)
            scale = a[10] & 0xFFFF
            ops.append([2, slot, x, y, x0, x1, y0, y1, 1 if mirror else 0, scale, *frames])

        self.mu.mem_write(SLOT_NUMBERS + 13, b'\xff')
        self.stub(FILL, fill)
        self.stub(DRAW_PIECE, piece)
        self.stub(DRAW_PICTURE, picture)
        for a in SILENT:
            self.stub(a)
        self.call(DRAW_VIEW)
        for a in (FILL, DRAW_PIECE, DRAW_PICTURE):
            self.unstub(a)
        return ops
