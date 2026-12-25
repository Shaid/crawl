"""Vectors of EOB2's character creation screens (START.EXE unit 0x62150): the program's own routines run with the
drawing, sound and keyboard calls replaced by recorders, `sprintf` and `strlen` done here, and every table, word and
member made up, so that no byte of the executable reaches `vectors/create-screen.json.gz`."""
import gzip, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import exe
import level as L

UNIT, DS, STACK, SENT = 0x6215, 0x3b16, 0x9800, (0x9f00, 0xfff0)
FAR = 0x9a00                                                    # recorders reached by pointer, made-up records
HITS, RECTS, BUTTONS = 0x3413, 0x3428, 0x342c
REAL_SEG = (UNIT, 0x1b54, 0x28a8)                                # this unit, the class sums, the list unit

def le16(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])
s16 = lambda v: v - 0x10000 if v & 0x8000 else v

class Stop(Exception):
    pass

class Screen:
    def __init__(self, x):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in x.blocks():
            uc.mem_write(base, bytes(b))
        uc.hook_add(UC_HOOK_CODE, self._code)
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=DS * 16, end=DS * 16 + 0xffff)

    def _write(self, uc, access, addr, size, value, ud):
        if not (0xf16e <= addr - DS * 16 < 0xf16e + 100 or 0xef20 <= addr - DS * 16 < 0xef30):    # sprintf buffers
            self.written.update(range(addr - DS * 16, addr - DS * 16 + size))

    def rw(self, at):
        return struct.unpack('<H', self.uc.mem_read(at, 2))[0]

    def text_at(self, seg, ofs):
        s = bytes(self.uc.mem_read(seg * 16 + ofs, 100))
        return s[:s.index(0)].decode('latin1')

    def sprintf(self, sp):
        a = lambda i: self.rw(sp + 2 * i)
        fmt, i, out, at = self.text_at(a(3), a(2)), 4, '', 0
        import re
        for m in re.finditer(r'%(0?)(\d*)([sd])', fmt):
            out += fmt[at:m.start()]
            at = m.end()
            if m.group(3) == 's':
                v, i = self.text_at(a(i + 1), a(i)), i + 2
            else:
                v, i = str(s16(a(i))), i + 1
            out += v.rjust(int(m.group(2) or 0), '0' if m.group(1) else ' ')
        self.uc.mem_write(a(1) * 16 + a(0), (out + fmt[at:]).encode('latin1') + b'\0')

    def _code(self, uc, addr, size, ud):
        cs = uc.reg_read(UC_X86_REG_CS)
        if addr == UNIT * 16 + 0x11b6 and not self.spin_live:   # the turning stars: not part of another routine's list
            sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
            uc.reg_write(UC_X86_REG_IP, self.rw(sp))
            uc.reg_write(UC_X86_REG_CS, self.rw(sp + 2))
            uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
            return
        b = bytes(uc.mem_read(addr, 5))
        if b[0] == 0x9a:
            ofs, seg = struct.unpack_from('<HH', b, 1)
            length = 5
        elif b[0] == 0xff and (b[1] >> 3 & 7) == 3 and (b[1] & 0xc7) == 6:    # through a pointer in the data segment
            ofs, seg = struct.unpack('<HH', uc.mem_read(DS * 16 + (b[2] | b[3] << 8), 4))
            length = 4
        else:
            return
        if seg in REAL_SEG and (seg, ofs) != (0x28a8, 0x27e):    # the list's own input loop is played by the recorder
            return
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = [self.rw(sp + 2 * i) for i in range(8)]
        page = self.rw(DS * 16 + 0x62a5)
        ax, dx = 0, 0
        key = (seg, ofs)
        if key == (0x2d92, 0xa):
            self.ops.append(['copy'] + [s16(v) for v in a])
        elif key == (0x2da3, 0x4a):                             # page, far pointer, x, y: the pointers name themselves
            kind = {0x7100: 'button', 0x7200: 'face', 0x7300: 'anim', 0x7400: 'member'}.get(a[2])
            if kind:
                self.ops.append(['shape', a[0], kind, a[1], s16(a[3]), s16(a[4])])
        elif key == (0x18d7, 0x908):
            self.ops.append(['text', page, self.text_at(a[1], a[0]), s16(a[2]), s16(a[3]), a[4], a[5]])
        elif key == (FAR, 0x10):
            self.ops.append(['plain', page, self.text_at(a[1], a[0]), s16(a[2]), s16(a[3]), a[4], a[5]])
        elif key == (0x18d7, 0x571):
            self.ops.append(['fill'] + a[:5])
        elif key == (0x3166, 0xa):                              # the small font (DS:9342) or the one there was
            self.ops.append(['font', 1 if a[0] == 0x1111 else 0])
        elif key == (0x1000, 0x85ff):                           # the C library's long shift left: dx:ax <<= cl
            v = ((uc.reg_read(UC_X86_REG_DX) << 16 | uc.reg_read(UC_X86_REG_AX)) << (uc.reg_read(UC_X86_REG_CX) & 0xff)) & 0xffffffff
            ax, dx = v & 0xffff, v >> 16
        elif key == (0x1000, 0x64a1):
            self.sprintf(sp)
        elif key == (0x1000, 0x7599):
            ax = len(self.text_at(a[1], a[0]))
        elif key == (0x2f86, 0x4e):                             # the next key or press of the script
            if not self.script:
                raise Stop
            ax = self.script.pop(0)
        elif key == (0x2d3d, 0x1d2):                            # the record of press box n of the list
            n = self.first + a[2] - 1
            box = self.boxes[n] if 0 <= n < len(self.boxes) else [0, 0, 0, 0, 0]
            uc.mem_write(FAR * 16 + 0x100 + 0x1e, le16(box[0] * 8, box[1], box[2], box[3]))
            ax, dx = 0x100, FAR
        elif key == (0x28a8, 0x27e):
            ax = 0
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, dx)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + length)

    def screen(self, off, args, case, script=(), first=0x1f, spin=False):
        """one call of the unit's routine at `off`; returns (returned?, writes, ops)"""
        uc = self.uc
        uc.mem_write(DS * 16, bytes(0x10000))
        for o, h in case['pokes']:
            uc.mem_write(DS * 16 + o, bytes.fromhex(h))
        t = case['tables']
        uc.mem_write(BUTTONS * 16, b''.join(bytes(r) for r in t['buttons']))
        uc.mem_write(RECTS * 16, b''.join(bytes(r) for r in t['rects']))
        uc.mem_write(HITS * 16, b''.join(bytes(r) + bytes(3) for r in t['hits']))
        self.boxes, self.first, self.spin_live = t['hits'], first, spin
        self.ops, self.script, self.written = [], list(script), set()
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, DS), (UC_X86_REG_ES, DS),
                         (UC_X86_REG_CS, UNIT), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        returned = True
        try:
            uc.emu_start(UNIT * 16 + off, SENT[0] * 16 + SENT[1], count=3_000_000)
        except Stop:
            returned = False
            uc.emu_stop()
        else:
            if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != SENT[0] * 16 + SENT[1]:
                raise RuntimeError('did not return')
        mem, writes = uc.mem_read(DS * 16, 0x10000), []
        for o in sorted(self.written):
            if writes and o == writes[-1][0] + len(writes[-1][1]) // 2:
                writes[-1][1] += '%02x' % mem[o]
            else:
                writes.append([o, '%02x' % mem[o]])
        return returned, writes, self.ops

def poke(o, *b):
    return [o, bytes(v & 0xff for v in b).hex()]
def w16(o, *v):
    return [o, le16(*v).hex()]
def words(r, n=8):
    return ''.join(r.choice('ABCDEFGHJKLMNPRSTUVW') for _ in range(r.randint(2, n)))

def scene(r, ch):
    """made-up tables, words and four members"""
    pokes, at = [], [0x7000]
    def put(s):
        o = at[0]
        pokes.append(poke(o, *s.encode(), 0))
        at[0] += len(s) + 1
        return o
    for base, n in ((0x1f16, 12), (0x1f46, 15), (0x1fa9, 9)):
        pokes.append(w16(base, *[v for _ in range(n) for v in (put(words(r, 10)), DS)]))
    pokes.append(w16(0x1ec6 + 4 * 8, *[v for _ in range(6) for v in (put(words(r, 3)), DS)]))
    for o, s in ((0x9c3, 'DONE'), (0xa12, '  '), (0xa1d, 'L;M'), (0xa27, '%s;%d;%d;%d;%d;%d'), (0xa39, '%d|%d'), (0xa3f, '%d'),
                 (0xa42, '%d-%d'), (0xa48, '%d-%d-%d'), (0xa51, 'PICK'), (0xa8d, '%s'), (0xa90, '%d'), (0xa93, '%s'), (0xa96, '%d'),
                 (0xa99, '%d'), (0xa9c, '%d'), (0xa9f, '%s'), (0xaa2, '%d'), (0xaa5, 'R?'), (0xab2, 'C?'), (0xac0, 'A?'),
                 (0x34f6, '%d/%02d'), (0x34fe, '%d')):
        pokes.append(poke(o, *s.encode(), 0))
    for o in (0x732, 0x73a, 0x742, 0x74a):
        pokes.append(w16(o, *[r.randrange(0, 200) for _ in range(4)]))
    pokes.append(poke(0x967, *[r.randrange(0, 120) for _ in range(8)]))
    pokes.append([0x96f, struct.pack('<6I', *[r.getrandbits(15) | 1 for _ in range(6)]).hex()])
    pokes.append([0x987, struct.pack('<15I', *[r.getrandbits(9) | 1 for _ in range(15)]).hex()])
    # windows and lists; the current window (DS:F104, F106) as the program's window call would leave it
    wx, wy = r.randrange(18, 22), r.randrange(50, 70)
    pokes += [w16(0x1cfc + 32, wx, wy, r.randrange(30, 40), r.randrange(30, 90), r.randrange(1, 6), r.randrange(1, 9), 0, 0), w16(0xf104, wx, wy)]
    for n, count in ((1, 12), (2, 0), (3, 0)):
        pokes.append(w16(0x1e2c + 16 * n, r.randrange(3), r.randrange(20), r.randint(8, 24), count, 0, r.randint(1, 15), r.randint(1, 15), 0))
    pokes += [poke(0x6288, r.choice([6, 8]), 8), w16(0x628a, 0xffff), w16(0x62a5, 0), w16(0xcb78, ch), w16(0x9342, 0x1111, 0),
              w16(0x65f2, 0x10, FAR), w16(0x6655, 0)]
    for base, seg, n in ((0x752, 0x7100, 17), (0xd0b2, 0x7200, 44), (0xd17a, 0x7300, 10)):
        pokes.append(w16(base, *[v for i in range(n) for v in (i, seg)]))
    # classes: what the sheet and the hit point limits read
    for cls in range(15):
        pokes.append(poke(0x3262 + 3 * cls, r.randrange(6), r.choice([0xff, r.randrange(6)]), r.choice([0xff, 0xff, r.randrange(6)])))
    pokes.append(poke(0x1ec8, *[r.choice([1, 1, 2, 3]) for _ in range(15)]))
    pokes.append(poke(0x1f9a, *[r.randrange(1, 64) for _ in range(15)]))
    pokes += [poke(0x319a, *[r.randrange(2, 11) for _ in range(6)]), poke(0x31a0, *[r.randrange(5, 12) for _ in range(6)]),
              poke(0x31a6, *[r.randrange(1, 4) for _ in range(6)]), poke(0x3319, *[r.randrange(-2, 5) for _ in range(20)])]
    pokes.append(w16(0x32e8, *[r.randrange(-4, 5) for _ in range(20)]))
    faces = r.sample(range(44), 4)
    pokes.append(poke(0x79a, *faces))
    named = [r.random() < 0.6 for _ in range(4)]
    for c in range(4):
        o = 0xe608 + 0x159 * c
        ab = [r.randint(3, 18), r.randint(3, 18), r.randint(3, 18), r.randint(3, 18), r.randint(3, 18), r.randint(3, 18)]
        pct = r.choice([0, 0, r.randint(1, 100)])
        hp = r.randint(1, 60)
        pokes += [poke(o, c, 1), poke(o + 2, *((words(r, 9).encode() + bytes(11))[:11] if named[c] else bytes(11))),
                  poke(o + 0x0d, ab[0], ab[0], pct, pct, *[x for v in ab[1:] for x in (v, v)]),
                  w16(o + 0x1b, hp, hp), poke(o + 0x1f, r.randint(0, 10)),
                  poke(o + 0x21, r.randrange(12), r.randrange(15), r.randrange(9), faces[c]),
                  poke(o + 0x26, r.randint(1, 9), r.choice([0, 0, 1, 2]), r.choice([0, 0, 1])),
                  w16(o + 0x35, c, 0x7400)]
    # limits of the abilities, as the roll leaves them
    pokes += [w16(0xcc18, *[r.randint(3, 10) for _ in range(6)]), w16(0xcb64, *[r.choice([17, 18, 19]) for _ in range(6)])]
    buttons = [[r.randrange(20), r.randrange(200), r.randint(1, 6), r.randint(4, 16), r.randrange(30), r.randrange(8), r.randrange(0, 15), r.randint(16, 34), r.randint(64, 180)] for _ in range(17)]
    for b in buttons:
        b[2] = r.choice([0, b[2], b[2]])
    rects = [[r.randrange(30), r.randrange(180), r.randint(1, 8), r.randint(4, 20)] for _ in range(16)]                  # the table ends where the buttons' begins
    hits = [[r.randrange(18, 34), r.randrange(70, 180), r.randint(2, 40), r.randint(6, 16), r.randrange(100)] for _ in range(42)]
    return dict(pokes=pokes, tables=dict(buttons=buttons, rects=rects, hits=hits))

def plain_unit(off, make_args):
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(r, ch)
        args = make_args(r, ch)
        _, w, ops = e.screen(off, args, case)
        return dict(ch=ch, args=args, ops=ops, writes=w, **case)
    return unit

def u_slots(r, e):
    ch = r.randrange(4)
    case = scene(r, ch)
    if r.random() < 0.5:
        case['pokes'] += [poke(0xe60a + 0x159 * c, 65, 0) for c in range(4)]
    _, w, ops = e.screen(0x4c9, [], case)
    return dict(ch=ch, args=[], ops=ops, writes=w, **case)

def u_list(off, kind):
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(r, ch)
        arg = ch if kind == 'race' else r.randrange(12 if kind == 'class' else 15)
        marked = r.random() < 0.5
        case['pokes'].append(w16(0x6655, int(marked)))
        # the loop polls the list until something is picked; the recorder picks the first line at once
        _, w, ops = e.screen(off, [] if kind == 'race' else [arg], case)
        return dict(ch=ch, args=[arg], marked=marked, ops=ops, writes=w, **case)
    return unit

def scripted(off, codes, keys_flag, args_of=lambda ch: [], first=0x1f):
    """a press loop: run with a script of presses until it returns or the script runs out"""
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(r, ch)
        sex = r.randrange(2)
        keys = keys_flag and r.random() < 0.4
        case['pokes'] += [w16(0x6c72, sex), w16(0x6655, int(keys)), poke(0xe60a + 0x159 * ch, 0)]
        script = codes(r)
        closed, w, ops = e.screen(off, args_of(ch), case, script, first=first)
        return dict(ch=ch, args=[], sex=sex, keys=keys, script=script[:len(script) - len(e.script)], closed=closed, ops=ops, writes=w, **case)
    return unit

def face_codes(r):
    out = [r.choice([0x5c, 0x66, 0x8001, 0x8002, 0x5c, 0x66]) for _ in range(r.randrange(14))]
    return out + ([r.choice([0x8003 + r.randrange(4), 0x61, 0x2b])] if r.random() < 0.7 else [])

def editor_codes(r):
    up, down = [0x66, 0x0d, 0x6a, 0x8008], [0x0c, 0x5c, 0x69, 0x8009]
    out = []
    for _ in range(r.randrange(2, 9)):
        out.append(r.choice([0x60, 0x62, 1 + r.randrange(7), 0x8001 + r.randrange(7)]))
        side = r.choice([up, down])
        out += [r.choice(side) for _ in range(r.randrange(0, 9))]
    return out + ([r.choice([0x61, 0x6e, 0x800a])] if r.random() < 0.6 else [])

def u_spin(r, e):
    ch, frame = r.randrange(4), r.randrange(10)
    case = scene(r, ch)
    # the last frame drawn differs from this one, and the clock has not reached the next
    case['pokes'] += [poke(0x79e, ch), poke(0x6c6c, frame, (frame + 5) % 10), w16(0x6c6e, 1, 0), w16(0x667c, 0, 0)]
    _, w, ops = e.screen(0x11b6, [], case, spin=True)
    return dict(ch=ch, args=[], frame=frame, ops=ops, writes=w, **case)

def u_view(r, e):
    """the screen of a member already made: its Delete button (press box 6) or OK (5)"""
    ch = r.randrange(4)
    case = scene(r, ch)
    code = r.choice([0x8006, 0x8007, 0x2b])
    case['pokes'] += [poke(0xe60a + 0x159 * ch, 65, 66, 0)]
    closed, w, ops = e.screen(0xed3, [], case, [code], first=0)
    return dict(ch=ch, args=[code], closed=closed, ops=ops, writes=w, **case)

UNITS = {
    'button': (plain_unit(0xe3, lambda r, ch: [r.randrange(19), r.randrange(2), r.choice([0, 0, 2])]), 40),
    'press': (plain_unit(0x335, lambda r, ch: [r.randrange(17)]), 6),
    'slots': (u_slots, 12),
    'slotName': (plain_unit(0x581, lambda r, ch: [ch, r.randrange(11), r.randrange(16)]), 12),
    'sheet': (plain_unit(0x624, lambda r, ch: [ch, r.randint(1, 4)]), 30),
    'spin': (u_spin, 8),
    'prompt': (plain_unit(0x1077, lambda r, ch: []), 6),
    'slotPicture': (plain_unit(0x114b, lambda r, ch: [r.choice([ch, 0x32 + r.randrange(16)])]), 8),
    'race': (u_list(0x1eed, 'race'), 8),
    'class': (u_list(0x2007, 'class'), 16),
    'alignment': (u_list(0x21dd, 'alignment'), 16),
    'faces': (scripted(0xa2a, face_codes, True, first=0x15), 25),
    'editor': (scripted(0x1a8a, editor_codes, False), 40),
    'view': (u_view, 9),
}

def main():
    x = exe.Exe(os.path.join(L.DATA, 'START.EXE'))
    out, e = {}, Screen(x)
    for name, (fn, n) in UNITS.items():
        r = random.Random(sum(map(ord, name)) * 991)
        got, failed = [], 0
        for i in range(n):
            try:
                got.append(fn(r, e))
            except (UcError, RuntimeError) as err:
                failed += 1
                if failed == 1:
                    print(name, 'failed:', repr(err), hex(e.uc.reg_read(UC_X86_REG_CS)), hex(e.uc.reg_read(UC_X86_REG_IP)), file=sys.stderr)
                e = Screen(x)
        print(name, len(got), 'failed', failed, 'calls', sum(len(c['ops']) for c in got), file=sys.stderr)
        out[name] = got
    path = os.path.join(HERE, 'vectors', 'create-screen.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print(os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()
