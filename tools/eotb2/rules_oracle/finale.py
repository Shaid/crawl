"""The end of the game (overlay unit at 0x7107, routine +0x1326) under Unicorn, with everything below the unit's own
helpers stubbed and recorded: page copies, shapes cut and drawn, text printed, palettes, sounds, waits and the music's
beat. The routine takes no input from the game's state apart from which members stand, so there is one run; its record
is kept as hashes only.
`python3 -I finale.py [--dump PATH]` writes `vectors/finale.json` (needs unicorn and data/eotb2/dosvga); `--dump` also
writes the record itself, which holds the game's text: under build/ only."""
import hashlib, json, os, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import eotb2_map as E, exe

X = exe.Exe(E.EOB2)
DS = struct.unpack_from('<H', X.image, 1)[0]
UNIT = next(u['seg'] for u in X.units if (u['file'] and u['seg'] * 16 == 0x71070))
SENTSEG, SENT, STACK, DRV, HEAP = 0x9800, 0xfff0, 0x9000, 0x9900, 0xa000
CLOCK = 0x667c
# the unit's own routines that are answered here (offsets)
CLOCKED, FADE_TICK = 0x718d5 - 0x71070, 0x72324 - 0x71070
UPLOAD, FADE, FADE_ONE, START_FADE = 0x71a7b - 0x71070, 0x72103 - 0x71070, 0x72060 - 0x71070, 0x722d5 - 0x71070
# C library routines that run as they are (run-time segment 0x1000)
REAL = {0x7599, 0x7503, 0x64a1, 0x70e3, 0x712b}
POINTERS = {0x654a: 'copy.page', 0x655a: 'vsync', 0x658e: 'shape.a', 0x6592: 'shape.b', 0x65e2: 'colours', 0x65f2: 'print'}

class M:
    def __init__(self):
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in X.blocks():
            uc.mem_write(base, b)
        for i, at in enumerate(POINTERS):
            uc.mem_write(DS * 16 + at, struct.pack('<HH', 16 * (i + 1), DRV))
            uc.mem_write(DRV * 16 + 16 * (i + 1), b'\xcb')
        uc.hook_add(UC_HOOK_CODE, self._code)
        self.heap, self.shape, self.log = HEAP, 0xb000, []

    def word(self, o):
        return struct.unpack('<H', self.uc.mem_read(DS * 16 + o, 2))[0]

    def put(self, o, v):
        self.uc.mem_write(DS * 16 + o, struct.pack('<H', v & 0xffff))

    def cstr(self, seg, ofs):
        b = bytes(self.uc.mem_read(seg * 16 + ofs, 400))
        return b[:b.index(0)]

    def clock(self):
        return struct.unpack('<I', self.uc.mem_read(DS * 16 + CLOCK, 4))[0]

    def set_clock(self, v):
        self.uc.mem_write(DS * 16 + CLOCK, struct.pack('<I', v))

    def pal(self, ofs, seg):
        """a palette buffer by name: the current one, the scratch one, or one of the eight read from files"""
        if (seg, ofs) == (self.word(0xf16a), self.word(0xf168)): return 'cur'
        for i in range(8):
            o, s = struct.unpack('<HH', self.uc.mem_read(0x3675 * 16 + 4 * i, 4))
            if (s, o) == (seg, ofs): return i
        return 'other'

    def far(self, args, ret=True):
        uc = self.uc
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        return list(struct.unpack('<%dH' % args, uc.mem_read(sp, 2 * args)))

    def ret(self, uc, ax=0, dx=0, near=False):
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        if near:
            ip = struct.unpack('<H', uc.mem_read(sp, 2))[0]
            uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 2)
        else:
            ip, cs = struct.unpack('<HH', uc.mem_read(sp, 4))
            uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
            uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)
        uc.reg_write(UC_X86_REG_AX, ax & 0xffff)
        uc.reg_write(UC_X86_REG_DX, dx & 0xffff)

    def stack(self, n, skip):
        uc = self.uc
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP) + skip
        return list(struct.unpack('<%dH' % n, uc.mem_read(sp, 2 * n)))

    def _code(self, uc, addr, size, ud):
        log = self.log
        if UNIT * 16 <= addr < UNIT * 16 + 0x2400:
            o = addr - UNIT * 16
            if o in (CLOCKED, FADE_TICK, UPLOAD, FADE, FADE_ONE, START_FADE):
                a = self.stack(8, 4)                              # push cs; call: a far return
                if o == CLOCKED:
                    until = a[0] | a[1] << 16
                    log.append(['wait', max(0, until - self.clock())])
                    self.set_clock(max(until, self.clock()))
                elif o == FADE_TICK:
                    self.set_clock(self.clock() + 1)
                elif o == UPLOAD:
                    log.append(['palette', self.pal(a[0], a[1])])
                elif o == FADE:
                    log.append(['fade', self.pal(a[0], a[1]), self.pal(a[2], a[3]), a[4]])
                elif o == FADE_ONE:
                    log.append(['fade.colour', a[0] & 0xff, a[1] & 0xff])
                else:
                    log.append(['fade.start', self.pal(a[0], a[1]), a[2]])
                self.ret(uc)
            return
        if addr >= DRV * 16 and addr < DRV * 16 + 0x200:
            name = list(POINTERS.values())[(addr - DRV * 16) // 16 - 1]
            a = self.stack(8, 4)
            if name in ('shape.a', 'shape.b'):
                rect = [a[0] & 0xff, a[1] & 0xff, a[2] & 0xff, a[3] & 0xff]
                log.append(['shape.cut'] + rect)
                self.shape += 1
                uc.mem_write(self.shape * 16, bytes([0, rect[3], rect[2], rect[3]] + rect))
                return self.ret(uc, 0, self.shape)
            if name == 'print':
                log.append(['print', self.cstr(a[1], a[0]).decode('latin1')] + a[2:5])
            elif name == 'copy.page':
                log.append(['copy.page'] + a[:4])
            elif name == 'colours':
                log.append(['colours', a[2], a[3]])
            return self.ret(uc)
        # a far routine of the program, entered through its own address (stubs of other units already lead there)
        seg = uc.reg_read(UC_X86_REG_CS)
        ofs = addr - seg * 16
        if seg == UNIT or seg * 16 + ofs != addr or addr not in self.entries:
            return
        name, n = self.entries[addr]
        a = self.stack(n, 4) if n else []
        ax, dx = 0, 0
        if name == 'alloc':
            self.heap += 0x40
            ax, dx = 0, self.heap
        elif name == 'open':
            ax = 5
        elif name == 'write':                                     # the program writes its own credits out to CREDITS.TXT
            pass
        elif name == 'beat':
            ax = 99
        elif name == 'present':
            ax = 1
        elif name == 'key':
            ax = 0x1b
        elif name == 'load.picture':
            log.append(['load', self.cstr(a[1], a[0]).decode('latin1'), a[2], a[3]])
        elif name == 'load.pal':
            pass
        elif name == 'load.sounds':
            log.append(['sounds', self.cstr(a[1], a[0]).decode('latin1')])
        elif name == 'sound':
            log.append(['sound', a[0] & 0xff])
        elif name == 'copy':
            log.append(['copy'] + a[:8])
        elif name == 'copy.wipe':
            log.append(['copy.wipe'] + a[:8])
        elif name == 'draw':
            rect = list(uc.mem_read(a[2] * 16 + a[1] + 4, 4)) if a[2] else [0, 0, 0, 0]
            log.append(['draw', a[0]] + rect + [a[3], a[4], a[5]])
        elif name == 'window':
            self.window(a[0] & 0xff)
        elif name == 'copy.pal':
            log.append(['palette.copy', self.pal(a[0], a[1]), self.pal(a[2], a[3])])
        elif name == 'clear':                                     # 31b0:01f2 selects the window and clears it
            self.window(a[0] & 0xff)
            log.append(['clear', a[0] & 0xff])
        elif name in ('page', 'screen', 'free', 'close', 'font', 'mouse', 'set.palette', 'keys'):
            pass
        self.ret(uc, ax, dx)

    def window(self, n):
        x, y, w, h = struct.unpack('<4H', self.uc.mem_read(DS * 16 + 0x1cfc + 16 * n, 8))
        for o, v in ((0x636f, n), (0xf104, x), (0xf106, y), (0xf102, w), (0xf100, h)):
            self.put(o, v)

    def run(self):
        uc = self.uc
        # run-time segment:offset of the routines below the unit, and how many argument words each is asked for
        table = {(0x2d0e, 0x000b): ('alloc', 3), (0x1000, 0x7ff2): ('free', 2), (0x2dce, 0x0107): ('open', 3),
                 (0x2dce, 0x05de): ('write', 5), (0x2dce, 0x0406): ('close', 1), (0x3069, 0x0000): ('load.pal', 4),
                 (0x3095, 0x0264): ('load.picture', 7), (0x3111, 0x000d): ('set.palette', 2), (0x2c9f, 0x0009): ('load.sounds', 2),
                 (0x2c9f, 0x00aa): ('sound', 1), (0x2d92, 0x000a): ('copy', 8), (0x3b00, 0x0020): ('copy.wipe', 8),
                 (0x2da3, 0x004a): ('draw', 6), (0x31b0, 0x0133): ('window', 1), (0x31b0, 0x01f2): ('clear', 1),
                 (0x3374, 0x0004): ('copy.pal', 5), (0x310b, 0x0001): ('page', 1), (0x3166, 0x000a): ('font', 2),
                 (0x1000, 0x0251): ('beat', 0), (0x1e24, 0x06e9): ('present', 2), (0x3295, 0x05d0): ('key', 0),
                 (0x3295, 0x0516): ('keys', 0), (0x338b, 0x030f): ('mouse', 0), (0x338b, 0x033a): ('mouse', 0),
                 (0x2d9b, 0x0021): ('screen', 0), (0x338b, 0x02ca): ('screen', 0)}
        self.entries = {X.resolve(s, o)[0] * 16 + X.resolve(s, o)[1]: v for (s, o), v in table.items()}
        for o, v in ((0x628a, 3), (0x638a, 1), (0x1b1e, 0), (0x6288, 8), (0xf168, 0), (0xf16a, 0x8f00)):
            self.put(o, v)
        self.set_clock(1000)
        uc.mem_write(STACK * 16 + 0xe000, struct.pack('<HH', SENT, SENTSEG))
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, DS),
                     (UC_X86_REG_ES, DS), (UC_X86_REG_CS, UNIT), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(r, v)
        uc.emu_start(UNIT * 16 + 0x1326, SENTSEG * 16 + SENT, count=60_000_000)
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != SENTSEG * 16 + SENT:
            raise RuntimeError('did not return: cs:ip %04x:%04x after %d ops' % (uc.reg_read(UC_X86_REG_CS), uc.reg_read(UC_X86_REG_IP), len(self.log)))
        return self.log

def digest(rows):
    return hashlib.sha256('\n'.join(json.dumps(r, separators=(',', ':')) for r in rows).encode()).hexdigest()[:24]

def main():
    m = M()
    try:
        log = m.run()
    except Exception:
        for r in m.log[-12:]:
            print(r[0], r[-3:] if r[0] != 'print' else r[2:])
        uc = m.uc
        print('at %04x:%04x' % (uc.reg_read(UC_X86_REG_CS), uc.reg_read(UC_X86_REG_IP)), len(m.log))
        raise
    if '--dump' in sys.argv:
        with open(sys.argv[sys.argv.index('--dump') + 1], 'w') as f:
            f.write('\n'.join(json.dumps(r, separators=(',', ':')) for r in log))
    kinds = {}
    for r in log:
        kinds[r[0]] = kinds.get(r[0], 0) + 1
    out = dict(rows=len(log), kinds=kinds, hash=digest(log), blocks=[digest(log[i:i + 200]) for i in range(0, len(log), 200)])
    json.dump(out, open(os.path.join(HERE, 'vectors', 'finale.json'), 'w'), separators=(',', ':'))
    print(len(log), kinds)

if __name__ == '__main__':
    main()
