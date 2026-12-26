"""Vectors for `../remake/maker-draw.ts`: the screens of CHARGEN/CHGEN.EXE. The program's own routines run with the
drawing, sound, mouse and keyboard calls replaced by recorders, `sprintf` and `strlen` done here, and every table, word
and member made up, so that no byte of the program reaches `vectors/screens.json.gz`. Stubs that hand something back
to their caller: the key / press reader (the next code of the script), the list's input (the script), the box record of
a press list (the made-up box), the sprintf and strlen.

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/chargen_oracle/screens.py
"""
import gzip
import json
import random
import re
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'eotb' / 'rules_oracle'))
import exe  # noqa: E402
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE  # noqa: E402
from unicorn.x86_const import *  # noqa: E402,F403

STACK, SENT, FAR = 0x9800, (0x9f00, 0xfff0), 0x9a00
BUTTONS, RECTS, HITS = 0x2367, 0x2363, 0x234e
BUF, BUF2 = 0xaada, 0xa7f0                      # sprintf's buffers: not part of the compared writes

PRIM = {0x1d8d0: 'copy', 0x1da20: 'shape', 0x1acad: 'text', 0x1a912: 'fill', 0x60000: 'face', 0x20ac0: 'font',
        0x137e1: 'sprintf', 0x138f9: 'strlen', 0x1f4f9: 'input', 0x1d548: 'box', 0x1bb20: 'list',
        0x611a6: 'spin', 0x630cd: 'blink',
        0x23125: 'mouse', 0x23150: 'mouse', 0x2301c: 'mouse', 0x230e0: 'mouse', 0x1d959: 'delay', 0x223cc: 'flush',
        0x604ab: 'presses', 0x1d37f: 'mouse', 0x223bd: 'none', 0x22523: 'none', 0x21e09: 'none', 0x222d4: 'none'}

s16 = lambda v: v - 0x10000 if v & 0x8000 else v
le16 = lambda *v: struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])


class Stop(Exception):
    pass


class Screen:
    def __init__(self):
        x = self.x = exe.Exe(str(ROOT / 'data' / 'eotb3' / 'dosvga' / 'CHARGEN' / 'CHGEN.EXE'))
        self.ds = struct.unpack_from('<H', x.image, 1)[0]
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in x.blocks():
            uc.mem_write(base, bytes(b))
        base = self.ds * 16
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=base, end=base + 0xffff)
        for a in list(PRIM) + [FAR * 16 + 0x10]:
            uc.hook_add(UC_HOOK_CODE, self._stub, None, a, a)
        self.reached = {}

    def _write(self, uc, access, addr, size, value, ud):
        o = addr - self.ds * 16
        if not (BUF <= o < BUF + 100 or BUF2 <= o < BUF2 + 16):
            self.written.update(range(o, o + size))

    def rw(self, at):
        return struct.unpack('<H', self.uc.mem_read(at, 2))[0]

    def text_at(self, seg, ofs):
        s = bytes(self.uc.mem_read(seg * 16 + ofs, 120))
        return s[:s.index(0)].decode('latin1')

    def sprintf(self, a):
        fmt, i, out, at = self.text_at(a(3), a(2)), 4, '', 0
        for m in re.finditer(r'%(0?)(\d*)([sd])', fmt):
            out += fmt[at:m.start()]
            at = m.end()
            if m.group(3) == 's':
                v, i = self.text_at(a(i + 1), a(i)), i + 2
            else:
                v, i = str(s16(a(i))), i + 1
            out += v.rjust(int(m.group(2) or 0), '0' if m.group(1) else ' ')
        self.uc.mem_write(a(1) * 16 + a(0), (out + fmt[at:]).encode('latin1') + b'\0')

    def _stub(self, uc, addr, size, _):
        kind = PRIM.get(addr, 'plain')
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = lambda i: self.rw(sp + 4 + 2 * i)
        ax, dx = 0, 0
        page = self.rw(self.ds * 16 + 0x1e97)
        if kind == 'spin' and self.spin_live:
            return
        self.reached[kind] = self.reached.get(kind, 0) + 1
        if kind == 'copy':
            self.ops.append(['copy'] + [s16(a(i)) for i in range(8)])
        elif kind == 'shape':                        # page, far pointer, x, y: the pointers name themselves
            what = {0x7100: 'button', 0x7300: 'anim'}[a(2)]
            self.ops.append(['shape', a(0), what, a(1), s16(a(3)), s16(a(4))])
        elif kind in ('text', 'plain'):
            self.ops.append([kind, page, self.text_at(a(1), a(0)), s16(a(2)), s16(a(3)), a(4), a(5)])
        elif kind == 'fill':
            self.ops.append(['fill'] + [a(i) for i in range(5)])
        elif kind == 'face':                         # page, portrait, x, y
            self.ops.append(['face', a(0), s16(a(1)), s16(a(2)), s16(a(3))])
        elif kind == 'font':
            self.ops.append(['font', 1 if a(0) == 0x1111 else 0])
        elif kind == 'sprintf':
            self.sprintf(a)
        elif kind == 'strlen':
            ax = len(self.text_at(a(1), a(0)))
        elif kind in ('input', 'list'):
            if not self.script:
                raise Stop
            ax = self.script.pop(0)
        elif kind == 'box':                          # the record of press box n of the list
            n = self.first + a(2) - 1
            box = self.boxes[n] if 0 <= n < len(self.boxes) else [0, 0, 0, 0, 0]
            uc.mem_write(FAR * 16 + 0x100 + 0x1e, le16(box[0] * 8, box[1], box[2], box[3]))
            ax, dx = 0x100, FAR
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, dx)
        uc.reg_write(UC_X86_REG_IP, self.rw(sp))
        uc.reg_write(UC_X86_REG_CS, self.rw(sp + 2))
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)

    def seg_of(self, linear):
        for u in self.x.units:
            if u['seg'] * 16 <= linear < u['seg'] * 16 + len(u['code']):
                return u['seg']
        return max(s for s in set(self.x.segtab) if s * 16 <= linear)

    def screen(self, at, args, case, script=(), first=0x1f, spin=False):
        """one call of the routine at linear `at`; returns (returned?, writes, ops)"""
        uc, ds = self.uc, self.ds
        uc.mem_write(ds * 16, bytes(0x10000))
        for o, h in case['pokes']:
            uc.mem_write(ds * 16 + o, bytes.fromhex(h))
        t = case['tables']
        uc.mem_write(BUTTONS * 16, b''.join(bytes(r) for r in t['buttons']))
        uc.mem_write(RECTS * 16, b''.join(bytes(r) for r in t['rects']))
        uc.mem_write(HITS * 16, b''.join(bytes(r) + bytes(3) for r in t['hits']))
        self.boxes, self.first, self.spin_live = t['hits'], first, spin
        self.ops, self.script, self.written = [], list(script), set()
        seg = self.seg_of(at)
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *[v & 0xffff for v in args]))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, ds), (UC_X86_REG_ES, ds),
                         (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        returned = True
        try:
            uc.emu_start(at, SENT[0] * 16 + SENT[1], count=3_000_000)
        except Stop:
            returned = False
            uc.emu_stop()
        else:
            if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != SENT[0] * 16 + SENT[1]:
                raise RuntimeError('did not return')
        mem, writes = uc.mem_read(ds * 16, 0x10000), []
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


def scene(e, r, ch):
    """made-up tables, words and four members"""
    ds = e.ds
    pokes, at = [], [0x7000]

    def put(s):
        o = at[0]
        pokes.append(poke(o, *s.encode(), 0))
        at[0] += len(s) + 1
        return o
    for base, n in ((0x8b6, 12), (0x8e6, 15), (0x949, 9)):
        pokes.append(w16(base, *[v for _ in range(n) for v in (put(words(r, 10)), ds)]))
    pokes.append(w16(0x866 + 4 * 8, *[v for _ in range(6) for v in (put(words(r, 3)), ds)]))
    for o, s in ((0x362, 'DONE'), (0x3b1, '  '), (0x3bc, 'L;M'), (0x3c6, '%s;%d;%d;%d;%d;%d'), (0x3d8, '%d|%d'), (0x3de, '%d'),
                 (0x3e1, '%d-%d'), (0x3e7, '%d-%d-%d'), (0x3f0, 'PICK'), (0x42c, '%s'), (0x42f, '%d'), (0x432, '%s'), (0x435, '%d'),
                 (0x438, '%d'), (0x43b, '%d'), (0x43e, '%s'), (0x441, '%d'), (0x444, 'R?'), (0x451, 'C?'), (0x45f, 'A?'),
                 (0x1934, '%d/%02d'), (0x193c, '%d')):
        pokes.append(poke(o, *s.encode(), 0))
    for o in (0x94, 0x9c, 0xa4, 0xac):
        pokes.append(w16(o, *[r.randrange(0, 200) for _ in range(4)]))
    pokes.append(poke(0x306, *[r.randrange(0, 120) for _ in range(8)]))
    pokes.append([0x30e, struct.pack('<6I', *[r.getrandbits(15) | 1 for _ in range(6)]).hex()])
    pokes.append([0x326, struct.pack('<15I', *[r.getrandbits(9) | 1 for _ in range(15)]).hex()])
    pokes += [poke(0xb4, *r.sample(range(90), 39)), poke(0xdb, *r.sample(range(90), 26))]
    # the current text window (DS:AA70, AA72) and the three lists' records
    pokes.append(w16(0xaa70, r.randrange(18, 22), r.randrange(50, 70)))
    for n, count in ((1, 12), (2, 0), (3, 0)):
        pokes.append(w16(0x7cc + 16 * n, r.randrange(3), r.randrange(20), r.randint(8, 24), count, 0, r.randint(1, 15), r.randint(1, 15), 0))
    pokes += [poke(0x1e7a, r.choice([6, 8]), 8), w16(0x1e7c, 0xffff), w16(0x1e97, 0), w16(0x6168, ch), w16(0xa719, 0x1111, 0),
              w16(0x252a, 0x10, FAR), w16(0x258d, 0), w16(0x25fc, 0)]
    pokes.append(w16(0xf5, *[v for i in range(17) for v in (i, 0x7100)]))
    pokes.append(w16(0x2855, *[v for i in range(10) for v in (i, 0x7300)]))
    for cls in range(15):
        pokes.append(poke(0x16a0 + 3 * cls, r.randrange(6), r.choice([0xff, r.randrange(6)]), r.choice([0xff, 0xff, r.randrange(6)])))
    pokes.append(poke(0x868, *[r.choice([1, 1, 2, 3]) for _ in range(15)]))
    pokes.append(poke(0x93a, *[r.randrange(1, 64) for _ in range(15)]))
    pokes += [poke(0x15d8, *[r.randrange(2, 11) for _ in range(6)]), poke(0x15de, *[r.randrange(5, 12) for _ in range(6)]),
              poke(0x15e4, *[r.randrange(1, 4) for _ in range(6)]), poke(0x1757, *[r.randrange(-2, 5) for _ in range(20)])]
    pokes.append(w16(0x1726, *[r.randrange(-4, 5) for _ in range(20)]))
    named = [r.random() < 0.6 for _ in range(4)]
    for c in range(4):
        o = 0x5912 + 0x159 * c
        ab = [r.randint(3, 18) for _ in range(6)]
        pct = r.choice([0, 0, r.randint(1, 100)])
        hp = r.randint(1, 60)
        pokes += [poke(o, c, 1), poke(o + 2, *((words(r, 9).encode() + bytes(11))[:11] if named[c] else bytes(11))),
                  poke(o + 0x0d, ab[0], ab[0], pct, pct, *[x for v in ab[1:] for x in (v, v)]),
                  w16(o + 0x1b, hp, hp), poke(o + 0x1f, r.randint(0, 10)),
                  poke(o + 0x21, r.randrange(12), r.randrange(15), r.randrange(9), r.randrange(90)),
                  poke(o + 0x26, r.randint(1, 9), r.choice([0, 0, 1, 2]), r.choice([0, 0, 1]))]
    # limits of the abilities, as the roll leaves them
    pokes += [w16(0x6148, *[r.randint(3, 10) for _ in range(6)]), w16(0x6128, *[r.choice([17, 18, 19]) for _ in range(6)])]
    buttons = [[r.randrange(20), r.randrange(200), r.randint(1, 6), r.randint(4, 16), r.randrange(30), r.randrange(8),
                r.randrange(0, 15), r.randint(16, 34), r.randint(64, 180)] for _ in range(17)]
    for b in buttons:
        b[2] = r.choice([0, b[2], b[2]])
    rects = [[r.randrange(30), r.randrange(180), r.randint(1, 8), r.randint(4, 20)] for _ in range(16)]
    hits = [[r.randrange(18, 34), r.randrange(70, 180), r.randint(2, 40), r.randint(6, 16), r.randrange(100)] for _ in range(42)]
    return dict(pokes=pokes, tables=dict(buttons=buttons, rects=rects, hits=hits))


def plain_unit(at, make_args):
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(e, r, ch)
        args = make_args(r, ch)
        _, w, ops = e.screen(at, args, case)
        return dict(ch=ch, args=args, ops=ops, writes=w, **case)
    return unit


def u_slots(r, e):
    ch = r.randrange(4)
    case = scene(e, r, ch)
    if r.random() < 0.5:
        case['pokes'] += [poke(0x5914 + 0x159 * c, 65, 0) for c in range(4)]
    _, w, ops = e.screen(0x60578, [], case)
    return dict(ch=ch, args=[], ops=ops, writes=w, **case)


def u_list(at, kind):
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(e, r, ch)
        arg = ch if kind == 'race' else r.randrange(12 if kind == 'class' else 15)
        marked = r.random() < 0.5
        case['pokes'].append(w16(0x258d, int(marked)))
        # the loop polls the list until something is picked; the recorder picks at once
        _, w, ops = e.screen(at, [] if kind == 'race' else [arg], case, [0])
        return dict(ch=ch, args=[arg], marked=marked, ops=ops, writes=w, **case)
    return unit


def scripted(at, codes, keys_flag, first=0x1f):
    """a press loop: run with a script of presses until it returns or the script runs out"""
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(e, r, ch)
        sex = r.randrange(2)
        keys = keys_flag and r.random() < 0.4
        case['pokes'] += [w16(0x25fc, sex), w16(0x258d, int(keys)), poke(0x5914 + 0x159 * ch, 0)]
        script = codes(r)
        closed, w, ops = e.screen(at, [], case, script, first=first)
        return dict(ch=ch, args=[], sex=sex, keys=keys, script=script[:len(script) - len(e.script)], closed=closed, ops=ops, writes=w, **case)
    return unit


def face_codes(r):
    out = [r.choice([0x5c, 0x66, 0x8001, 0x8002, 0x5c, 0x66]) for _ in range(r.randrange(30))]
    return out + ([r.choice([0x8003 + r.randrange(4), 0x61, 0x2b])] if r.random() < 0.7 else [])


def editor_codes(r):
    up, down = [0x66, 0x0d, 0x6a, 0x8008], [0x0c, 0x5c, 0x69, 0x8009]
    out = []
    for _ in range(r.randrange(2, 9)):
        out.append(r.choice([0x60, 0x62, 0x8001 + r.randrange(7), 0x8001 + r.randrange(7)]))
        side = r.choice([up, down])
        out += [r.choice(side) for _ in range(r.randrange(0, 9))]
    return out + ([r.choice([0x61, 0x6e, 0x800a])] if r.random() < 0.6 else [])


def u_spin(r, e):
    ch, frame = r.randrange(4), r.randrange(10)
    case = scene(e, r, ch)
    case['pokes'] += [poke(0x13d, ch), poke(0x25f2, frame, (frame + 5) % 10), w16(0x25f4, 1, 0), w16(0x25b0, 0, 0)]
    _, w, ops = e.screen(0x611a6, [], case, spin=True)
    return dict(ch=ch, args=[], frame=frame, ops=ops, writes=w, **case)


def u_view(r, e):
    """the screen of a member already made: its Delete button or OK"""
    ch = r.randrange(4)
    case = scene(e, r, ch)
    code = r.choice([0x8006, 0x8007, 0x2b])
    case['pokes'] += [poke(0x5914 + 0x159 * ch, 65, 66, 0)]
    closed, w, ops = e.screen(0x60ec6, [], case, [code], first=0)
    return dict(ch=ch, args=[code], closed=closed, ops=ops, writes=w, **case)


UNITS = {
    'button': (plain_unit(0x60191, lambda r, ch: [r.randrange(19), r.randrange(2), r.choice([0, 0, 2])]), 40),
    'press': (plain_unit(0x603e1, lambda r, ch: [r.randrange(17)]), 6),
    'slots': (u_slots, 12),
    'slotName': (plain_unit(0x60635, lambda r, ch: [ch, r.randrange(11), r.randrange(16)]), 12),
    'sheet': (plain_unit(0x606d9, lambda r, ch: [ch, r.randint(1, 4)]), 30),
    'spin': (u_spin, 8),
    'prompt': (plain_unit(0x61065, lambda r, ch: []), 6),
    'slotPicture': (plain_unit(0x6113d, lambda r, ch: [r.choice([ch, 0x32 + r.randrange(16)])]), 8),
    'race': (u_list(0x61f0f, 'race'), 8),
    'class': (u_list(0x62037, 'class'), 16),
    'alignment': (u_list(0x6220e, 'alignment'), 16),
    'faces': (scripted(0x60ae7, face_codes, True, first=0x15), 30),
    'editor': (scripted(0x61a83, editor_codes, False), 40),
    'view': (u_view, 9),
}


def main():
    out, e = {}, Screen()
    for name, (fn, n) in UNITS.items():
        r = random.Random(sum(map(ord, name)) * 991)
        got, failed = [], 0
        for i in range(n):
            try:
                got.append(fn(r, e))
            except (UcError, RuntimeError, KeyError) as err:
                failed += 1
                if failed == 1:
                    print(name, 'failed:', repr(err), hex(e.uc.reg_read(UC_X86_REG_CS)), hex(e.uc.reg_read(UC_X86_REG_IP)), file=sys.stderr)
                e = Screen()
        print(name, len(got), 'failed', failed, 'calls', sum(len(c['ops']) for c in got), file=sys.stderr)
        out[name] = got
    out['dataSegment'] = e.ds
    path = HERE / 'vectors' / 'screens.json.gz'
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print(path.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
