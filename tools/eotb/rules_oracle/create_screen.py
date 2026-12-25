"""Vectors of the character creation screens (unit 6000): the program's own drawing and press routines run with the
primitives replaced by recorders (page copy 29f3:000e, shape 2a29:000f, text 182c:0898 and [80ca], fill 182c:04c4) and
with every table, word and member made up, so that no byte of the executable reaches a vector."""
import gzip, json, random, struct, sys
from unicorn.x86_const import *
from oracle import Emu, DS, lin, poke, w16
from chargen import tables

STR_SEG_AT = 0x7000          # made-up strings in the data segment
FAR = 0x9a00                 # a segment for the recorders that are reached by far pointer, and for made-up records

def le16(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])

class Screen(Emu):
    def __init__(self):
        super().__init__()
        u = '6000'
        self.handlers = {
            lin('29f3:000e'): ('copy', 8), lin('2a29:000f'): ('shape', 6), lin('182c:0898'): ('text', 6),
            lin('182c:04c4'): ('fill', 5), FAR * 16 + 0x10: ('plain', 6), lin('2a47:0169'): ('font', 2),
            lin('26a5:005a'): ('input', 2), lin(u + ':042f'): ('boxes', 2), lin('2658:01a2'): ('record', 3),
            lin('1a72:0468'): ('ability', 2), lin('24ef:0274'): ('menu', 0), lin(u + ':1224'): ('spin', 0),
        }
        for a, n in (('2bbe:0307', 0), ('2bbe:0332', 0), ('2bbe:01fe', 4), ('2bbe:02c2', 0), ('1d1c:0454', 1), ('2aad:0480', 0),
                     ('277d:0070', 1), ('2a16:000b', 1), ('2ba8:0006', 6), ('2aad:0471', 0), ('2aad:05d3', 0), ('2aad:038e', 0),
                     ('2a72:02a6', 4)):
            self.handlers[lin(a)] = ('nothing', n)
        self.stubs = {}
        # nothing of the program's data but the C library's table of format characters: what a routine reads and no
        # poke set is 0, so no table of the game's can reach a vector
        self.ds0 = bytes(0x883e) + self.ds0[0x883e:0x889e] + bytes(0x10000 - 0x889e)
        self.script, self.ops, self.spin_live = [], [], False

    def text_at(self, seg, ofs):
        s = bytes(self.uc.mem_read(seg * 16 + ofs, 80))
        return s[:s.index(0)].decode('latin1')

    def _code(self, uc, addr, size, ud):
        self.count += 1
        h = self.handlers.get(addr)
        if h is None:
            return
        name, n = h
        if name == 'spin' and self.spin_live:
            return
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = [self.rw(sp + 4 + 2 * i) for i in range(n)]
        s16 = lambda v: v - 0x10000 if v & 0x8000 else v
        page = self.rw(DS * 16 + 0x8115)
        ax, dx = 0, 0
        if name == 'copy':
            self.ops.append(['copy'] + [s16(v) for v in a])
        elif name == 'shape':                      # page, far pointer, x, y, flags: the pointers are made up and name themselves
            kind = {0x7100: 'button', 0x7200: 'face', 0x7300: 'anim', 0x7400: 'member'}[a[2]]
            self.ops.append(['shape', a[0], kind, a[1], s16(a[3]), s16(a[4])])
        elif name in ('text', 'plain'):
            self.ops.append([name, page, self.text_at(a[1], a[0]), s16(a[2]), s16(a[3]), a[4], a[5]])
        elif name == 'fill':
            self.ops.append(['fill'] + a)
        elif name == 'font':
            self.ops.append(['font', 1 if a[0] == 0x1111 else 0])
        elif name == 'input':
            if not self.script:
                raise StopIteration
            ax = self.script.pop(0) & 0xffff
        elif name == 'record':                     # the press box of a field: +1e x, +20 y, +24 height, in pixels
            box = self.boxes[0x1f + a[2] - 1]
            uc.mem_write(FAR * 16 + 0x100 + 0x1e, le16(box[0] * 8, box[1], box[2], box[3]))
            ax, dx = 0x100, FAR
        elif name == 'ability':                    # 1a72:0468 (str, percentile) as the port writes it
            st, pct = s16(a[0] | (0xff00 if a[0] & 0x80 else 0)) if a[0] & 0x80 else a[0] & 0xff, a[1] & 0xff
            pct = pct - 256 if pct & 0x80 else pct
            text = '%d/%02d' % (st, pct % 100) if pct > 0 else '%d' % st
            uc.mem_write(FAR * 16 + 0x200, text.encode() + b'\0')
            ax, dx = 0x200, FAR
        elif name == 'menu':
            ax = 0
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, dx)
        ip, cs = self.rw(sp), self.rw(sp + 2)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def screen(self, addr, args, case, script=()):
        """one call; returns (ax or None if it stopped at an empty script, writes, ops)"""
        self.ops, self.script = [], list(script)
        for seg, table in ((0x3084, case['tables']['buttons']), (0x3080, case['tables']['rects']), (0x306b, case['tables']['hits'])):
            flat = b''.join(bytes(r) + (bytes(8 - len(r)) if seg == 0x306b else b'') for r in table)
            self.uc.mem_write(seg * 16, flat)
        self.boxes = case['tables']['hits']
        ax, w, _ = self.run(addr, args, case['pokes'])
        return ax, w, self.ops

def words(r, n=8):
    return ''.join(r.choice('ABCDEFGHJKLMNPRSTUVW') for _ in range(r.randint(2, n)))

def scene(r, ch):
    """made-up tables, words and four members"""
    pokes = tables(r)
    strings, at = {}, [STR_SEG_AT]
    def put(s):
        o = at[0]
        pokes.append(poke(o, *s.encode(), 0))
        at[0] += len(s) + 1
        return o
    def fixed(o, s):
        pokes.append(poke(o, *s.encode(), 0))
    for base, n in ((0x11ad, 12), (0x11dd, 15), (0x1240, 9)):
        pokes.append(poke(base, *b''.join(le16(put(words(r, 10)), DS) for _ in range(n))))
    pokes.append(poke(0x115d + 4 * 8, *b''.join(le16(put(words(r, 3)), DS) for _ in range(6))))
    # each word keeps inside the room the program's own leaves it: the number formats lie three bytes apart
    for o, s in ((0x613d, 'DONE'), (0x618c, '  '), (0x6197, 'L;M'), (0x61a1, '%s;%d;%d;%d;%d;%d'), (0x61b3, '%d|%d'), (0x61b9, '%d'),
                 (0x61bc, '%d-%d'), (0x61c2, '%d-%d-%d'), (0x61cb, 'PICK'), (0x6207, 'WAIT'), (0x6227, '%s'), (0x622a, '%d'),
                 (0x622d, '%s'), (0x6230, '%d'), (0x6233, '%d'), (0x6236, '%d'), (0x6239, '%s'), (0x623c, '%d'),
                 (0x623f, 'R?'), (0x624c, 'C?'), (0x625a, 'A?')):
        fixed(o, s)
    for o in (0x5e44, 0x5e4c, 0x5e54, 0x5e5c):
        pokes.append(poke(o, *le16(*[r.randrange(0, 200) for _ in range(4)])))
    pokes.append(poke(0x6079, *[r.randrange(0, 120) for _ in range(8)]))
    masks = [[r.getrandbits(15) | 1 for _ in range(12)], [r.getrandbits(9) | 1 for _ in range(15)]]
    pokes.append(poke(0x6081, *struct.pack('<12I', *[m | (r.getrandbits(1) << 2) for m in masks[0]])))
    pokes.append(poke(0x6099, *struct.pack('<15I', *masks[1])))
    for n, count in ((1, 12), (2, 0), (3, 0)):
        pokes.append(poke(0x17f + 16 * n, *le16(r.randrange(3), r.randrange(20), r.randint(8, 24), count, 0, r.randint(1, 15), r.randint(1, 15), 0)))
    pokes += [w16(0xfe64, r.randrange(18, 22)), w16(0xfe66, r.randrange(50, 70)), poke(0x8100, 6, 8), w16(0x8102, 0xffff),
              w16(0x80ca, 0x10), w16(0x80cc, FAR), w16(0xa9c0, 0x1111), w16(0xa9c2, 0), w16(0xfe50, 0x2222), w16(0xfe52, 0),
              w16(0x814a, 0), w16(0x5d1a, 0), w16(0x8115, 0), w16(0xdcb0, ch)]
    # shape pointers: each names its array and number
    for base, seg, n in ((0x5e64, 0x7100, 17), (0xfc8c, 0x7200, 44), (0xfd54, 0x7300, 10)):
        pokes.append(poke(base, *b''.join(le16(i, seg) for i in range(n))))
    faces = r.sample(range(44), 4)
    pokes.append(poke(0x5eac, *faces))
    named = [r.random() < 0.6 for _ in range(4)]
    for c in range(4):
        o = 0xf580 + 0xf3 * c
        con, dex, pct = r.randint(3, 18), r.randint(3, 18), r.choice([0, 0, r.randint(1, 100)])
        ab = [r.randint(3, 18), r.randint(3, 18), r.randint(3, 18), dex, con, r.randint(3, 18)]
        pokes += [poke(o, c, 1), poke(o + 2, *((words(r, 9).encode() + bytes(11))[:11] if named[c] else bytes(11))),
                  poke(o + 0xd, ab[0], ab[0], pct, pct, *[x for v in ab[1:] for x in (v, v)]),
                  poke(o + 0x1b, r.randint(1, 60), r.randint(1, 60), r.randint(0, 10)),
                  poke(o + 0x1f, r.randrange(12), r.randrange(15), r.randrange(9), faces[c]),
                  poke(o + 0x24, r.randint(1, 3), r.choice([0, 0, 1, 2]), r.choice([0, 0, 1])),
                  poke(o + 0x33, *le16(c, 0x7400))]
    # limits of the abilities, as the roll leaves them
    pokes += [poke(0xdd04, *le16(*[r.randint(3, 10) for _ in range(6)])), poke(0xdc98, *le16(*[r.choice([17, 18, 19]) for _ in range(6)]))]
    buttons = [[r.randrange(20), r.randrange(200), r.randint(1, 6), r.randint(4, 16), r.randrange(30), r.randrange(8), r.randrange(0, 15), r.randint(16, 34), r.randint(64, 180)] for _ in range(17)]
    for b in buttons:
        b[2] = r.choice([0, b[2], b[2]])
    rects = [[r.randrange(30), r.randrange(180), r.randint(1, 8), r.randint(4, 20)] for _ in range(16)]
    hits = [[r.randrange(18, 34), r.randrange(70, 180), r.randint(2, 40), r.randint(6, 16), r.randrange(100)] for _ in range(42)]
    return dict(pokes=pokes, tables=dict(buttons=buttons, rects=rects, hits=hits))

def plain_unit(addr, make_args):
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(r, ch)
        args, extra = make_args(r, ch)
        case['pokes'] += extra.pop('pokes', [])
        ax, w, ops = e.screen(addr, args, case)
        return dict(ch=ch, args=args, ops=ops, writes=w, **extra, **case)
    return unit

def u_slots_all(r, e):
    ch = r.randrange(4)
    case = scene(r, ch)
    case['pokes'] += [poke(0xf582 + 0xf3 * c, 65, 0) for c in range(4)] if r.random() < 0.5 else []
    ax, w, ops = e.screen('6000:0504', [], case)
    return dict(ch=ch, args=[], ops=ops, writes=w, **case)

def u_menu(addr, kind):
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(r, ch)
        arg = r.randrange(12 if kind == 'class' else 15)
        args = [] if kind == 'race' else [arg]
        highlight = r.random() < 0.5
        case['pokes'].append(w16(0x814a, int(highlight)))
        e.script = []
        # these three poll the list until something is picked; the poll recorder picks the first line at once
        ax, w, ops = e.screen(addr, args, case)
        return dict(ch=ch, args=args, highlight=highlight, ops=ops, writes=w, **case)
    return unit

def scripted(addr, codes, keys_flag, arg_of=lambda ch: []):
    """a press loop: run with a script of presses until it returns or the script runs out"""
    def unit(r, e):
        ch = r.randrange(4)
        case = scene(r, ch)
        sex = r.randrange(2)
        keys = keys_flag and r.random() < 0.4
        case['pokes'] += [w16(0xfc8a, sex), w16(0x814a, int(keys)), poke(0xf582 + 0xf3 * ch, 0)]
        script = codes(r)
        e.ops, e.script = [], list(script)
        try:
            ax, w, ops = e.screen(addr, arg_of(ch), case, script)
            stopped = False
        except StopIteration:
            e.uc.emu_stop()
            stopped, ops = True, e.ops
            base = DS * 16
            after = bytes(e.uc.mem_read(base, 0x10000))
            w = []
            for o in sorted(e.written):
                if w and o == w[-1][0] + len(w[-1][1]) // 2:
                    w[-1][1] += '%02x' % after[o]
                else:
                    w.append([o, '%02x' % after[o]])
        used = script[:len(script) - len(e.script)]
        return dict(ch=ch, args=[], sex=sex, keys=keys, script=used, closed=not stopped, ops=ops, writes=w, **case)
    return unit

def face_codes(r):
    out = [r.choice([0x5c, 0x66, 0x8001, 0x8002, 0x5c, 0x66]) for _ in range(r.randrange(14))]
    return out + ([0x8003 + r.randrange(4)] if r.random() < 0.7 else [])

def editor_codes(r):
    up, down = [0x66, 0x0d, 0x6a, 0x8008], [0x0c, 0x5c, 0x69, 0x8009]
    out = []
    for _ in range(r.randrange(2, 9)):
        move = r.choice([0x60, 0x62, 1 + r.randrange(7), 0x8001 + r.randrange(7)])
        out.append(move)
        side = r.choice([up, down])
        out += [r.choice(side) for _ in range(r.randrange(0, 9))]
    return out + ([r.choice([0x61, 0x6e, 0x800a])] if r.random() < 0.6 else [])

UNITS = {
    'button': (plain_unit('6000:0128', lambda r, ch: ((lambda a: (a, {}))([r.randrange(19), r.randrange(2), r.choice([0, 0, 2])]))), 50),
    'press': (plain_unit('6000:037a', lambda r, ch: ([r.randrange(17)], {})), 8),
    'slots': (u_slots_all, 20),
    'slotName': (plain_unit('6000:05ba', lambda r, ch: ([ch, r.randrange(11), r.randrange(16)], {})), 20),
    'sheet': (plain_unit('6000:065b', lambda r, ch: ([ch, r.randint(1, 4)], {})), 45),
    'spin': (None, 40),
    'prompt': (plain_unit('6000:1071', lambda r, ch: ([], {})), 6),
    'entering': (plain_unit('6000:10f6', lambda r, ch: ([], {})), 3),
    'slotPicture': (plain_unit('6000:11ba', lambda r, ch: ([r.choice([ch, 0x32 + r.randrange(16)])], {})), 12),
    'race': (u_menu('6000:1f66', 'race'), 8),
    'class': (u_menu('6000:207a', 'class'), 24),
    'alignment': (u_menu('6000:2238', 'alignment'), 20),
    'faces': (scripted('6000:0a5e', face_codes, True), 25),
    'editor': (scripted('6000:1add', editor_codes, False), 40),
}

def u_spin(r, e):
    ch, frame = r.randrange(4), r.randrange(10)
    case = scene(r, ch)
    case['pokes'] += [poke(0x5eb0, ch), poke(0xfc84, frame, (frame + 5) % 10), poke(0xfc86, 0, 0, 1, 0), poke(0x848a, 0, 0, 0, 0)]
    e.spin_live = True
    ax, w, ops = e.screen('6000:1224', [], case)
    e.spin_live = False
    return dict(ch=ch, args=[], frame=frame, ops=ops, writes=w, **case)
UNITS['spin'] = (u_spin, 10)

if __name__ == '__main__':
    out = {}
    for name, (fn, n) in UNITS.items():
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        r = random.Random(sum(map(ord, name)) * 991)
        e, got, failed = Screen(), [], 0
        for i in range(n):
            try:
                got.append(fn(r, e))
            except StopIteration:
                raise
            except Exception as x:
                failed += 1
                if failed == 1:
                    print(name, 'failed:', repr(x), file=sys.stderr)
                e = Screen()
        print(name, len(got), 'failed', failed, 'ops', sum(len(c['ops']) for c in got), file=sys.stderr)
        out[name] = got
    if not sys.argv[1:]:
        with gzip.GzipFile(__file__.rsplit('/', 1)[0] + '/vectors/create-screen.json.gz', 'wb', mtime=0) as f:
            f.write(json.dumps(out, separators=(',', ':')).encode())
