"""Vectors of the camp's windows (unit 62a9): the program's own menu builder (1153 / 1551), message (13f7), yes-or-no
(243a), spell line (0881), memorising window (097a, up to its first press) and member choice (0416, the same) run with
the primitives replaced by recorders: page copy, shape, text (182c:0898, [80ca]), framed box (182c:09d5) and fill
([806a]). Every table, word and member is made up (`camp.party` and below), so no byte of the executable's is in a vector."""
import gzip, json, random, struct, sys
from unicorn.x86_const import *
from oracle import Emu, DS, lin, poke, w16
from camp import party

FAR, ALLOC = 0x9a00, 0x9b00
STRINGS = 0x30030          # the block of messages the program loads (segment 3003)

def le16(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])

class Screen(Emu):
    def __init__(self):
        super().__init__()
        self.handlers = {
            lin('29f3:000e'): ('copy', 8), lin('2a29:000f'): ('shape', 6), lin('182c:0898'): ('text', 6),
            lin('182c:09d5'): ('box', 7), FAR * 16 + 0x10: ('plain', 6), FAR * 16 + 0x20: ('fill', 5),
            lin('26a5:005a'): ('input', 2), lin('29bc:0007'): ('alloc', 3),
        }
        for a, n in (('2bbe:0307', 0), ('2bbe:0332', 0), ('2bbe:01fe', 4), ('2bbe:02c2', 0), ('1d1c:0454', 1), ('2aad:0480', 0),
                     ('277d:0070', 1), ('2a16:000b', 1), ('2aad:038e', 0), ('2a47:0169', 2), ('1000:71ee', 2), ('24ef:00e1', 6),
                     ('2547:0991', 1), ('1d1c:035a', 1), ('1d1c:0583', 0)):
            self.handlers[lin(a)] = ('nothing', n)
        self.stubs = {}
        # nothing of the program's data but the C library's table of format characters: what a routine reads and no
        # poke set is 0, so no table of the game's can reach a vector
        self.ds0 = bytes(0x883e) + self.ds0[0x883e:0x889e] + bytes(0x10000 - 0x889e)
        self.script, self.ops = [], []

    def text_at(self, seg, ofs):
        s = bytes(self.uc.mem_read(seg * 16 + ofs, 80))
        return s[:s.index(0)].decode('latin1')

    def _code(self, uc, addr, size, ud):
        self.count += 1
        h = self.handlers.get(addr)
        if h is None:
            return
        name, n = h
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = [self.rw(sp + 4 + 2 * i) for i in range(n)]
        s16 = lambda v: v - 0x10000 if v & 0x8000 else v
        page = self.rw(DS * 16 + 0x8115)
        ax, dx = 0, 0
        if name == 'copy':
            self.ops.append(['copy'] + [s16(v) for v in a])
        elif name == 'shape':
            self.ops.append(['shape', a[0], 'mask', 0, s16(a[3]), s16(a[4])])
        elif name in ('text', 'plain'):
            self.ops.append([name, page, self.text_at(a[1], a[0]), s16(a[2]), s16(a[3]), a[4] & 255, a[5] & 255])
        elif name == 'box':
            self.ops.append(['box', page] + [s16(v) for v in a[:4]] + [a[4] & 255, a[5] & 255, -1 if a[6] & 255 == 255 else a[6] & 255])
        elif name == 'fill':
            self.ops.append(['fill', page] + [s16(v) for v in a[:4]] + [a[4] & 255])
        elif name == 'input':
            if not self.script:
                uc.emu_stop()
                self.stopped = True
                return
            ax = self.script.pop(0) & 0xffff
        elif name == 'alloc':
            self.next += 0x40
            ax, dx = self.next, ALLOC
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, dx)
        ip, cs = self.rw(sp), self.rw(sp + 2)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def screen(self, addr, args, case, script=(), **run):
        self.ops, self.script, self.next, self.stopped = [], list(script), 0, False
        uc = self.uc
        uc.mem_write(0x308e0, b''.join(bytes(r) for r in case['tables']['buttons']))
        uc.mem_write(STRINGS, b''.join(s.encode() + b'\0' for s in case['strings']).ljust(0x680, b'\0')[:0x680])
        uc.mem_write(ALLOC * 16, bytes(0x2000))
        try:
            self.run(addr, args, case['pokes'], **run)
        except RuntimeError:
            if not self.stopped:
                raise
        return self.ops

def words(r, lo=2, hi=9):
    return ''.join(r.choice('ABCDEFGHJKLMNPRSTUVW') for _ in range(r.randint(lo, hi)))

def scene(r):
    """made-up windows, menus, buttons, colours, words and a party"""
    pokes = party(r)
    pokes += [w16(0x80ca, 0x10), w16(0x80cc, FAR), w16(0x806a, 0x20), w16(0x806c, FAR), w16(0x8102, 4), w16(0x8115, 0),
              w16(0x811f, 0), w16(0xfec0, 1), w16(0xfe50, 0), w16(0xfe52, 0), w16(0x814a, r.randrange(2)), w16(0xfd98, 0)]
    for o in (0xf57e, 0xfb4c, 0xf53a):
        pokes.append(poke(o, r.randint(1, 254)))
    windows = []
    for w in range(16):
        windows.append([r.randrange(0, 4), r.randrange(0, 40), r.randint(8, 24), r.randint(30, 160), r.randint(1, 15), r.randint(1, 250), 0, 0])
    pokes.append(poke(0x9f, *le16(*[v for win in windows for v in win])))
    counts = [7, 5, 5, 7, 8, 2, 2]
    menus, first = [], 0
    for m, c in enumerate(counts):
        menus.append([r.choice([0, r.randrange(1, 60)]), r.choice([10, 11, 12]), first, c, r.randint(1, 15)])
        first += c
    pokes.append(poke(0x628c, *[v for m in menus for v in m]))
    pokes += [poke(0x62f2, *[r.randrange(1, 30) for _ in range(6)]), poke(0x62f8, *[r.randrange(1, 150) for _ in range(6)])]
    for i, word in ((0x645b, '%-8s %1d'), (0x6465, '%d qz %d wx.')):
        pokes.append(poke(i, *word.encode(), 0))
    # spell names: far pointers to made-up words inside the data segment
    at = 0x7000
    for base in (0x1278, 0x12e0):
        ptrs = []
        for s in range(26):
            w = words(r, 3, 9)
            pokes.append(poke(at, *w.encode(), 0))
            ptrs += [at, DS]
            at += len(w) + 1
        pokes.append(poke(base, *le16(*ptrs)))
    buttons = []
    for i in range(48):
        flags = r.choice([1, 3, 3, 5, 7, 0])
        text = r.choice([0, r.randrange(1, 60), r.randrange(1, 60)])
        buttons.append([text, r.randrange(0, 30), r.randrange(0, 180), r.randint(2, 20), r.randint(6, 20), r.randrange(100), 0, flags, 0])
    return dict(pokes=pokes, strings=[''] + [words(r) for _ in range(63)], tables=dict(buttons=buttons))

def unit(addr, make, script=None):
    def run(r, e):
        case = scene(r)
        args, extra = make(r)
        case['pokes'] += extra.pop('pokes', [])
        codes = script(r) if script else []
        ops = e.screen(addr, args, case, codes)
        return dict(args=args, ops=ops, script=codes[:len(codes) - len(e.script)], **extra, **case)
    return run

def ask_codes(r):
    return [r.choice([0x5c, 0x66]) for _ in range(r.randrange(4))] + [r.choice([0x8021, 0x8022, 0x2b])]

def line_args(r):
    spell = r.choice([0, r.randrange(1, 25)])
    return [spell, r.randrange(-1, 8), r.randrange(2), r.randrange(2), r.randrange(2)], {}

def u_memorise(r, e):
    """the window for a member who has the class for it: the game opens it for no other (a mage's book and a priest's
    spell mask are not set up then)"""
    while True:
        case = scene(r)
        ch, cleric = r.randrange(6), r.randrange(2)
        cls = next(int(h[:2], 16) for o, h in reversed(case['pokes']) if o == 0xf580 + 0xf3 * ch + 0x20) \
            if any(o == 0xf580 + 0xf3 * ch + 0x20 for o, _ in case['pokes']) else None
        if cls is None:
            d = {}
            for o, h in case['pokes']:
                b = bytes.fromhex(h)
                for i, v in enumerate(b):
                    d[o + i] = v
            cls = d.get(0xf580 + 0xf3 * ch + 0x20, 0)
        places = [e.run('1a72:007b', [k, cls], case['pokes'])[0] for k in ((2, 4) if cleric else (1,))]
        if any(p != 0xffff for p in places):
            break
    ops = e.screen('62a9:097a', [ch, cleric], case)
    return dict(args=[ch, cleric], ops=ops, script=[], **case)

def u_scribe(r, e):
    """one member present, so the game takes him without asking; he has a mage's class"""
    case = scene(r)
    ch = r.randrange(6)
    for c in range(6):
        case['pokes'].append(poke(0xf580 + 0xf3 * c + 1, 1 if c == ch else 0))
    case['pokes'] += [poke(0x1231, *[2] * 16), poke(0xf580 + 0xf3 * ch + 0x1b, 20), poke(0xf580 + 0xf3 * ch + 0x23, 50),
                      poke(0xf580 + 0xf3 * ch + 0x73, *struct.pack('<I', r.getrandbits(32) & r.getrandbits(32)))]
    ops = e.screen('62a9:1691', [], case)
    return dict(args=[ch], ops=ops, script=[], **case)

def u_bars(r, e):
    """the hit points (play screen or character page) and the page's food bar, with synthetic places, colours and words"""
    case = scene(r)
    ch = r.randrange(6)
    o = 0xf580 + 0xf3 * ch
    hp_max = r.randint(1, 90)
    back = r.randint(1, 200)
    page = r.randrange(2)
    case['pokes'] += [poke(o + 1, 1), poke(o + 0x1b, r.choice([hp_max, r.randint(-9, hp_max), 0, 1]) & 255), poke(o + 0x1c, hp_max),
                      poke(o + 0x23, r.choice([0, 1, 19, 20, 32, 33, 100, r.randint(0, 100)])), w16(0xfb44, page), poke(0xa99a, ch),
                      poke(0xf43c, r.randrange(2)), poke(0xfb7a, back), poke(0x5d1c, *[r.randint(1, 250) for _ in range(3)]),
                      poke(0x5d29, *[r.randint(1, 250) for _ in range(3)]), poke(0x5d55, *b'%d; %d', 0), poke(0x5d52, *b'QZ', 0),
                      poke(0x5d24, *[r.randint(20, 60) for _ in range(2)]), poke(0x5d26, *[r.randint(20, 120) for _ in range(3)]),
                      w16(0x8115, r.choice([0, 0, 2]))]
    ops = e.screen('2547:033f', [ch], case)
    if page:
        ops += e.screen('2547:04a0', [ch], case)
    return dict(args=[ch, back, page], ops=ops, script=[], **case)

def u_info(r, e):
    """the second side of the character page: the stretch 0x189C5-0x18D28 of the page routine, with the character's far
    pointer in its frame; labels, names, formats, places and the member are made up"""
    case = scene(r)
    ch = r.randrange(6)
    o = 0xf580 + 0xf3 * ch
    at = [0x7000]
    def word(w):
        here = at[0]
        case['pokes'].append(poke(here, *w.encode(), 0))
        at[0] += len(w) + 1
        return here
    def far(table, n):
        case['pokes'].append(poke(table, *le16(*[v for _ in range(n) for v in (word(words(r, 3, 9)), DS)])))
    for table, n in ((0x11dd, 15), (0x1240, 9), (0x11ad, 12), (0x1195, 6), (0x1219, 6)):
        far(table, n)
    for label in (0x5dbd, 0x5dcc, 0x5dd8, 0x5ddc):
        case['pokes'].append(poke(label, *words(r, 3, 6).encode(), 0))
    case['pokes'] += [poke(0x36a4, *b'%d;%02d', 0), poke(0x36ac, *b'<%d>', 0), w16(0xfb7b, r.randint(1, 250)),
                      poke(0x5d39, *le16(*[r.randrange(1, 300) for _ in range(3)])), poke(0x5d42, *le16(*[r.randrange(1, 300) for _ in range(3)])),
                      poke(0x5d3f, *[r.randrange(1, 190) for _ in range(3)]), poke(0x5d48, *[r.randrange(1, 190) for _ in range(3)])]
    case['pokes'].append(poke(0x35d4, *[r.choice([0, 1, 2, 4, 0xff, 0xff]) for _ in range(64)]))
    case['pokes'] += [poke(o + 1, 1), poke(o + 0x1f, r.randrange(12), r.randrange(15), r.randrange(9))]
    pct = r.choice([0, 0, 1, 50, 100, 7])
    case['pokes'] += [poke(o + 0xd, r.randrange(3, 25)), poke(o + 0xf, pct), poke(o + 0x1d, r.randrange(-10, 11) & 255)]
    for k in (0x11, 0x13, 0x15, 0x17, 0x19):
        case['pokes'].append(poke(o + k, r.randrange(3, 25)))
    for i in range(3):
        case['pokes'] += [poke(o + 0x24 + i, r.randrange(1, 20)), poke(o + 0x27 + 4 * i, *struct.pack('<I', r.choice([0, 9, 2500, 100000, 1234567])))]
    stretch = lambda f: 0x10000 + f - 0x2800
    lin0, end = stretch(0x189c5), stretch(0x18d28)
    ops = e.screen('%x:%x' % (lin0 >> 4, lin0 & 15), [], case, until=end, bp=0xf100, stack=((0xf0fc, le16(o, DS)),))
    return dict(args=[ch], ops=ops, script=[], **case)

UNITS = {
    'info': (u_info, 60),
    'menu': (unit('62a9:1153', lambda r: ([r.randrange(7)], {})), 60),
    'message': (unit('62a9:13f7', lambda r: ([r.randrange(1, 60)], {})), 20),
    'ask': (unit('62a9:243a', lambda r: ([r.randrange(1, 60)], {}), ask_codes), 30),
    'line': (unit('62a9:0881', line_args), 60),
    'memorise': (u_memorise, 40),
    'scribe': (u_scribe, 40),
    'bars': (u_bars, 60),
    'who': (unit('62a9:0416', lambda r: ([r.choice([0x17, 0x1a, 0x31, 0x35])], {})), 40),
}

if __name__ == '__main__':
    out = {}
    for name, (fn, n) in UNITS.items():
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        r = random.Random(sum(map(ord, name)) * 977)
        e, got, failed = Screen(), [], 0
        for i in range(n):
            try:
                got.append(fn(r, e))
            except Exception as x:
                failed += 1
                if failed == 1:
                    print(name, 'failed:', repr(x), file=sys.stderr)
                e = Screen()
        print(name, len(got), 'failed', failed, 'ops', sum(len(c['ops']) for c in got), file=sys.stderr)
        out[name] = got
    if not sys.argv[1:]:
        with gzip.GzipFile(__file__.rsplit('/', 1)[0] + '/vectors/camp-screen.json.gz', 'wb', mtime=0) as f:
            f.write(json.dumps(out, separators=(',', ':')).encode())
