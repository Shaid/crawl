"""The program's sprite painter R+0x2398 (single-sprite entry R+0x249A) on made-up sheets, with our own model of the
area blitter (what the painter asks of it: A/B/C/D, any minterm, shifts, first/last masks, modulos, ascending).
Usage: paint.py cases OUT.json [--n N]   |   paint.py subset IN OUT.gz"""
import base64, gzip, hashlib, json, random, struct, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_MEM_WRITE
from emu import Emu, DATA_BASE, CODE_BASE

CHIP = 0x600000
SCREEN, BITMAP, TEMP, SHEET = CHIP, CHIP + 0xC000, CHIP + 0x10000, CHIP + 0x40000
ROW, ROWS, PLANE = 40, 200, 40 * 200

class Blitter:
    def __init__(self, uc):
        self.uc = uc
        self.reg = {}
        self.blits = 0
        uc.mem_map(0xDFF000, 0x1000)
        uc.hook_add(UC_HOOK_MEM_WRITE, self.write, begin=0xDFF040, end=0xDFF075)
    def write(self, uc, access, addr, size, value, ud):
        o = addr - 0xDFF000
        if size == 4:
            self.reg[o] = (value >> 16) & 0xffff; self.reg[o + 2] = value & 0xffff
        else:
            self.reg[o] = value & 0xffff
        if o == 0x58: self.blit()
    def word(self, a):
        return struct.unpack('>H', self.uc.mem_read(a & 0xfffffe, 2))[0]
    def blit(self):
        r = lambda o: self.reg.get(o, 0)
        con0, con1, size = r(0x40), r(0x42), r(0x58)
        assert not con1 & 0x1d, 'line or fill mode'
        h, w = (size >> 6) or 1024, (size & 63) or 64
        ptr = {k: ((r(o) << 16) | r(o + 2)) & 0xfffffe for k, o in (('c', 0x48), ('b', 0x4c), ('a', 0x50), ('d', 0x54))}
        s = lambda v: (v & ~1) - (0x10000 if v & 0x8000 else 0)
        mod = {'c': s(r(0x60)), 'b': s(r(0x62)), 'a': s(r(0x64)), 'd': s(r(0x66))}
        use = {'a': con0 & 0x800, 'b': con0 & 0x400, 'c': con0 & 0x200, 'd': con0 & 0x100}
        desc = con1 & 2
        step = -2 if desc else 2
        ash, bsh, mt = con0 >> 12, con1 >> 12, con0 & 0xff
        prev = {'a': 0, 'b': 0}
        def shift(k, v, n):
            out = ((((v << 16) | prev[k]) >> (16 - n)) if desc else (((prev[k] << 16) | v) >> n)) & 0xffff
            prev[k] = v
            return out
        for _ in range(h):
            for i in range(w):
                a = self.word(ptr['a']) if use['a'] else r(0x74)
                b = self.word(ptr['b']) if use['b'] else r(0x72)
                c = self.word(ptr['c']) if use['c'] else r(0x70)
                if i == 0: a &= r(0x44)
                if i == w - 1: a &= r(0x46)
                a, b = shift('a', a, ash), shift('b', b, bsh)
                d = 0
                for bit, (x, y, z) in enumerate(((0, 0, 0), (0, 0, 1), (0, 1, 0), (0, 1, 1), (1, 0, 0), (1, 0, 1), (1, 1, 0), (1, 1, 1))):
                    if mt >> bit & 1:
                        d |= (a if x else a ^ 0xffff) & (b if y else b ^ 0xffff) & (c if z else c ^ 0xffff)
                if use['d']: self.uc.mem_write(ptr['d'] & 0xfffffe, struct.pack('>H', d))
                for k in 'abcd':
                    if use[k]: ptr[k] += step
            for k in 'abcd':
                if use[k]: ptr[k] += -mod[k] if desc else mod[k]
        for k, o in (('c', 0x48), ('b', 0x4c), ('a', 0x50), ('d', 0x54)):
            self.reg[o] = ptr[k] >> 16 & 0xffff; self.reg[o + 2] = ptr[k] & 0xffff
        self.blits += 1

class Painter:
    def __init__(self):
        self.e = e = Emu()
        self.blt = Blitter(e.uc)
        e.uc.mem_write(DATA_BASE + 0x6572, struct.pack('>I', TEMP))
        bm = struct.pack('>HHBBH', ROW, ROWS, 0, 5, 0) + b''.join(struct.pack('>I', SCREEN + i * PLANE) for i in range(8))
        e.uc.mem_write(BITMAP, bm)
    def clear(self, fill=0):
        self.e.uc.mem_write(SCREEN - 0x2000, bytes(0x2000))
        for p in range(5):
            self.e.uc.mem_write(SCREEN + p * PLANE, bytes([0xff if fill >> p & 1 else 0]) * PLANE)
    def draw(self, frame, x, y, flags):
        e = self.e
        e.call(CODE_BASE + 0x249a, ((SHEET, 4), (frame, 4), (x & 0xffffffff, 4), (y & 0xffffffff, 4), (flags, 4), (BITMAP, 4)), max_insn=20_000_000)
    def load(self, sheet):
        self.e.uc.mem_write(SHEET, sheet)
    def screen(self):
        b = bytes(self.e.uc.mem_read(SCREEN, 5 * PLANE))
        px = bytearray(64000)
        for p in range(5):
            plane = b[p * PLANE:(p + 1) * PLANE]
            for i, v in enumerate(plane):
                if v:
                    for k in range(8):
                        if v & (0x80 >> k): px[i * 8 + k] |= 1 << p
        return bytes(px)

# ── made-up sheets ──────────────────────────────────────────────────────────
def cell(rnd, x, y, h, w, kind):
    """kind: 'raw' six planes, 'row' one mask row and five planes, 'rle' run-length of the six planes"""
    row = 2 * ((w + 15) // 16)
    def plane(mask):
        out = bytearray()
        for _ in range(h if not mask or kind != 'row' else 1):
            bits = rnd.getrandbits(8 * row) | (rnd.getrandbits(8 * row) if mask else 0)
            bits &= ((1 << w) - 1) << (8 * row - w)        # nothing right of the width
            out += bits.to_bytes(row, 'big')
        return out
    mask = plane(True)
    colours = [plane(False) for _ in range(5)]
    if kind != 'rle':
        body = bytes(mask) + b''.join(bytes(p) for p in colours)
    else:
        words = []
        data = bytes(mask) + b''.join(bytes(p) for p in colours)
        i = 0
        while i < len(data):
            n = min(rnd.randrange(1, 9), (len(data) - i) // 2)
            if rnd.random() < .3:
                words.append(0xffff & ~n)                 # skip n words (left clear)
            else:
                words.append(n)
                words += struct.unpack('>%dH' % n, data[i:i + 2 * n])
            i += 2 * n
        words.append(0xffff)
        body = struct.pack('>%dH' % len(words), *words)
    return struct.pack('>HHHH', x, y, h, w) + body

def sheet(rnd, cells):
    """frame table of [first, second] offsets after a 2-byte head"""
    out = bytearray(2 + 8 * len(cells))
    for i, (a, b) in enumerate(cells):
        off1 = len(out); out += a
        off2 = 0
        if b: off2 = len(out); out += b
        struct.pack_into('>II', out, 2 + 8 * i, off1, off2)
    return bytes(out)

MODES = ('raw', 'row', 'rle0', 'rle1', 'rle2', 'rle3')
HIGH = {'raw': 0x80, 'row': 0x40, 'rle0': 0, 'rle1': 1, 'rle2': 2, 'rle3': 3}

def case(rnd, mode=None):
    mode = mode or rnd.choice(MODES)
    kind = 'rle' if mode.startswith('rle') else mode
    w = rnd.choice((16, 32, 48, 64, rnd.randrange(1, 200), rnd.randrange(8, 100)))
    h = rnd.randrange(1, 40)
    cx, cy = rnd.choice((0, rnd.randrange(0, 20))), rnd.choice((0, rnd.randrange(0, 12)))
    a = cell(rnd, cx, cy, h, w, kind)
    b = cell(rnd, cx, cy, h, w, kind) if kind == 'rle' and rnd.random() < .25 else b''
    x = rnd.choice((rnd.randrange(-60, 260), rnd.randrange(0, 100), rnd.choice((0, 7, 8, 9, 160, 200))))
    y = rnd.randrange(0, 120)
    low = rnd.choice((0, 1, 2, 3))
    if not low: x = abs(x)                                  # unclipped, a negative column lands elsewhere in memory
    if mode == 'rle3' and h < 4 or mode == 'rle1' and h < 2: return case(rnd, mode)   # no rows left: the program's loop runs away
    return {'mode': mode, 'sheet': sheet(rnd, [(a, b)]), 'x': x, 'y': y, 'flags': HIGH[mode] << 8 | low, 'fill': rnd.choice((0, 0, 31, 10))}

def off_window(c):
    """a clipped sprite wholly outside columns 8..223 makes the program blit with width 0 (= 64 words): not ported"""
    high, low = c['flags'] >> 8, c['flags'] & 0x7f
    if not low: return False
    at = struct.unpack_from('>I', c['sheet'], 2)[0]
    ox, _, h, w = struct.unpack_from('>hhHH', c['sheet'], at)
    row = 2 * ((w + 15) // 16)
    if high == 1: row = row // 4 * 3 + (2 if row % 4 else 0); ox = ((ox & 0xffff) * 3 & 0xffff) >> 2
    elif high == 2: row //= 2; ox = (ox + 1) >> 1
    elif high == 3: row = row // 4 + (1 if row % 4 else 0); ox = ox >> 2
    stride = row + (row & 1)
    x = c['x'] + ox
    if low & 1 and high != 0x40: x -= stride * 8 - w
    return x >= 224 or x + stride * 8 <= 8

def narrow_34(c):
    """3/4 size on a cell of 16 columns or fewer: the table index keeps high bits and reads past the tables, into bytes
    that depend on where the program sits in memory"""
    at = struct.unpack_from('>I', c['sheet'], 2)[0]
    return c['flags'] >> 8 == 1 and struct.unpack_from('>H', c['sheet'], at + 6)[0] <= 16

def run(p, c):
    p.clear(c.get('fill', 0)); p.load(c['sheet']); p.draw(0, c['x'], c['y'], c['flags'])
    return p.screen()

def pack(px):
    """the painted picture as its bounding box, so vectors stay small"""
    ys = [i // 320 for i, v in enumerate(px) if v]
    if not ys: return None
    xs = [i % 320 for i, v in enumerate(px) if v]
    x0, x1, y0, y1 = min(xs), max(xs) + 1, min(ys), max(ys) + 1
    return {'box': [x0, y0, x1 - x0, y1 - y0], 'sha': hashlib.sha1(px).hexdigest()[:16]}

# ── the user's maps: the program composes a view and paints it; hashes only ────
def views(path, outdoor=False, flying=False):
    """needs `npm run mm3:extract`: the picture files and maze records come from its output"""
    import rules7 as V
    from emu import load_exe
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
    base = os.path.join(repo, 'public', 'assets', 'mm3', 'amiga', 'engine')
    world, sheets = (json.load(open(os.path.join(base, f))) for f in ('world.json', 'sheets.json'))
    files = {k: base64.b64decode(v) for k, v in sheets['files'].items()}
    series = lambda m: world['series'].get(str(world['seriesOfMap'][m - 1]), 'twn')
    p = Painter()
    e = p.e
    ENTRY = 0x5068 if outdoor else 0
    GROUND = tuple(range(0xc6a, 0xc86, 4)) + (0xc8a,)
    for name, d in V.VIEW_STUBS.items():
        if name in ('groups', 'views', 'near', 'far'): continue   # the object and monster routines run
        e.stub(V.jt(e, d), name, nargs=0, quiet=True)
    FILES = 0x800000                                     # their own block: the sets do not fit beside the screen
    e.uc.mem_map(FILES, 0x400000)
    where, at = {}, FILES
    for k, b in files.items():
        where[k] = at; e.uc.mem_write(at, b); at += (len(b) + 1) & ~1
    maze = lambda i: base64.b64decode(world['mazes'][str(i)]) if str(i) in world['mazes'] else None
    rnd, out, skipped = random.Random(10), [], 0
    for mid in range(41, 65) if outdoor else range(1, 41):
        if maze(mid) is None or not outdoor and str(mid) not in world['seriesOfMap'] and mid > len(world['seriesOfMap']): continue
        rec = maze(mid)
        s = '' if outdoor else series(mid)
        if not outdoor and f'{s}wl1.vga' not in where: continue
        ground = [world['outdoorSheets'].get(str(b), '') for b in rec[0x300:0x307]]
        ground = [n + '.vga' if n else '' for n in ground] + ['water.vga']
        bin_ = base64.b64decode(world['bins'].get(str(mid), ''))
        picks, objects = [0xff] * 5, []
        if bin_:
            at = 0
            while bin_[at] != 0xff: at += 3
            picks = list(bin_[at + 1:at + 6])
            objects = [tuple(struct.unpack('>bbb', bin_[i:i + 3])) for i in range(at + 6, len(bin_) - 2, 3)]
        names = [world['pictures'].get(str(v), '') for v in picks]
        monsters = [] if not bin_ else [tuple(bin_[i:i + 3]) for i in range(0, bin_.index(0xff), 3)]
        mnames = [world['monsterPictures'].get(str(e.r8(e.g(-0x3e9b) + (mid - 1) * 3 + i)), '') for i in range(3)]
        for turn in range((16 if outdoor else 10) if flying else 36):
            x, y, f = rnd.randrange(16), rnd.randrange(16), rnd.randrange(4)
            things = [(o[0], o[1]) for o in (objects if turn % 2 else []) or monsters or objects]
            if things and turn % 3:                             # up to three steps short of an object or monster, facing it
                ox, oy = rnd.choice(things)
                dx, dy = ((0, 1), (0, -1), (1, 0), (-1, 0))[f]
                back = rnd.randrange(4)
                x, y = (ox - dx * back) & 15, (oy - dy * back) & 15
            night = rnd.randrange(2)
            e.uc.mem_write(e.g(V.MAZE), rec + bytes(V.BLOCK * 3))
            sky = where['night.vga' if night else 'day.vga']
            sheets = [(d, where.get(n, 0)) for d, n in zip(GROUND, ground)] if outdoor else [(d, where[f'{s}wl{n}.vga']) for n, d in zip((1, 2, 3, 4), V.SHEETS)]
            for d, v in sheets + [(0xc86, sky)]: e.w32(e.g(d), v)
            for d in (0x1f72, 0x3344, 0x1f73, 0xdb9, 0x21fb): e.w8(e.g(d), 0)
            for d, v in ((-0x1667, x), (-0x1666, y), (-0x1668, f), (-0x3305, 1 if outdoor else 0), (-0x32e1, 0), (-0x104a, 0), (-0x32e0, 0)): e.w8(e.g(d), v)
            e.w16(e.g(-0x1324), 1)
            e.w32(e.g(0xdca), 0)
            for i in range(8): e.w8(e.g(0x21e8) + i, 0)
            missile = None
            if flying:
                # some slots mid-flight with a picture loaded, going either way, arrows or not
                pows = sorted(int(k[3:-4]) for k in where if k.startswith('pow') and k.endswith('.icn') and k[3:-4].isdigit())
                # as the program pairs them: arrows with `pow11` / `pow12`, the other missiles with the rest
                arrows = rnd.choice((0, 0, 1))
                n = rnd.choice([k for k in pows if (k in (11, 12)) == bool(arrows)])
                for i in range(8): e.w8(e.g(0x21e8) + i, rnd.choice((0, 1, 2, 3, 4, 1, 2)))
                e.w8(e.g(-0x33a9), rnd.choice((0, 1))); e.w16(e.g(-0x351a), arrows); e.w8(e.g(-0x33a6), rnd.choice((0, 1)))
                e.w32(e.g(0xdca), where['pow%d.icn' % n])
                missile = [where['pow%d.icn' % n], n]
            e.w8(e.g(0x1f72), len(monsters))
            for i, (mx, my, b) in enumerate(monsters):
                slot, kind = b & 3, (b >> 2) + 0x28 if b >> 2 else e.r8(e.g(-0x3e9b) + (mid - 1) * 3 + (b & 3))
                for d, v in ((0xf42, mx), (0xdee, my), (0x11ea, slot), (0x173a, kind), (0x1096, rnd.randrange(max(1, e.r8(e.g(-0x4210) + kind)))), (0x188e, 0), (0x133e, 0)):
                    e.w16(e.g(d) + 2 * i, v & 0xffff)
            for i, name in enumerate(mnames): e.w32(e.g(0xc5e) + 4 * i, where.get(name, 0))
            e.w32(e.g(0xcaa), where['charpow.icn'])
            for d in (-0x332b, -0x332a, -0x3329): e.w8(e.g(d), rnd.randrange(12))
            for k in range(12):                                 # some of the hits and misses showing
                e.w8(e.g(0x1e8c) + k, rnd.choice((0, 0, 3))); e.w8(e.g(0x713c) + k, rnd.choice((0, 1, 2))); e.w8(e.g(0x1e98) + k, rnd.choice((0, 1, 2)))
            for d in (0x7124, 0x7126, 0x7128, 0x710c, 0x710e, 0x7110): e.w16(e.g(d), rnd.choice((0, 1, 2)))
            e.w8(e.g(0x3344), len(objects))
            for i, (ox, oy, kind) in enumerate(objects):
                rec_at = e.g(-0x1042) + 12 * i
                slot = picks[kind] if 0 <= kind < 5 else 0
                period = e.r8(e.g(-0x3eda) + picks[kind]) if 0 <= kind < 5 and picks[kind] != 0xff else 1
                for off, v in ((0, oy), (2, ox), (4, kind), (6, rnd.randrange(max(1, period))), (8, picks[kind] if 0 <= kind < 5 else 0), (10, 0)): e.w16(rec_at + off, v & 0xffff)
            for i, name in enumerate(names): e.w32(e.g(0xc4a) + 4 * i, where.get(name, 0))
            e.w8(e.g(0x6fdc), rnd.choice((f, f, (f + 1) % 4)))
            e.w16(e.g(-0x35a8), 0)
            try:
                e.call(e.ov(4, ENTRY), max_insn=5_000_000)
                p.clear(0)
                e.uc.mem_write(DATA_BASE + 0x1426, bytes(4)); e.uc.mem_write(DATA_BASE + 0x1486, bytes(1))
                e.call(CODE_BASE + 0x2398, ((V.A4V + 0x21fe, 4), (BITMAP, 4)), max_insn=50_000_000)
            except Exception as ex:
                if skipped < 24: print('no verdict: map', mid, 'at', hex(e.uc.reg_read(17)), str(ex)[:80])
                skipped += 1; continue
            lst = bytes(e.uc.mem_read(e.g(0x21fe), 0x900))
            shown = sum(1 for d in list(range(0x3265, 0x3270)) + [-0x1044] if e.r8(e.g(d)))
            seen = sum(1 for d in list(range(0x324e, 0x3265)) + [0x1f73, -0x1ba, -0x1b9] if e.r8(e.g(d)))
            near = sum(1 for d in (0x1f73, -0x1ba, -0x1b9) if e.r8(e.g(d)))
            slots = [e.r8(e.g(0x21e8) + i) for i in range(8)]
            out.append({'missile': missile, 'slots': slots, 'withMonsters': seen, 'engaged': near, 'monsters': [where.get(n, 0) for n in mnames], 'splats': where['charpow.icn'],
                        'pictures': names + mnames, 'objects': [where.get(n, 0) for n in names], 'withObjects': shown, 'map': mid, 'x': x, 'y': y, 'f': f, 'night': night, 'series': s,
                        'marks': {str(d): v for d, v in sheets if v}, 'ground': ground if outdoor else None,
                        'skyAt': sky, 'list': base64.b64encode(lst).decode(),
                        'sha': hashlib.sha1(p.screen()).hexdigest()[:16]})
    json.dump(out, open(path, 'w'), separators=(',', ':'))
    print('views', len(out), 'with objects', sum(1 for v in out if v['withObjects']), 'with monsters', sum(1 for v in out if v['withMonsters']),
          'engaged', sum(1 for v in out if v['engaged']), 'no verdict', skipped)

def lists(path, n):
    """made-up draw lists through R+0x2398: two made-up sheets, headers with no, one or two items, and the reuse bit"""
    from emu import A4V
    rnd, out = random.Random(2398), []
    p = Painter(); e = p.e
    marks = (0x00aa0c4a, 0x00aa0c4e)                      # the engine's names for two object pictures
    at = (SHEET, SHEET + 0x8000)
    while len(out) < n:
        sheets = [sheet(rnd, [(cell(rnd, rnd.randrange(8), rnd.randrange(8), rnd.randrange(8, 33), rnd.randrange(17, 49), 'rle'), None) for _ in range(3)]) for _ in range(2)]
        mine, theirs, drawn, last = bytearray(), bytearray(), 0, 0
        for _ in range(rnd.randrange(3, 9)):
            k = last if rnd.random() < .6 else 1 - last
            last = k
            mine += struct.pack('>HI', 0xffff, marks[k]); theirs += struct.pack('>HI', 0xffff, at[k])
            for _ in range(rnd.choice((0, 0, 1, 1, 2))):
                flags = (0x80 if drawn and rnd.random() < .7 else 0)
                item = struct.pack('>hhHH', rnd.randrange(16, 140), rnd.randrange(16, 90), flags, rnd.randrange(3))
                mine += item; theirs += item; drawn += 1
        end = struct.pack('>HI', 0xffff, 0)
        mine += end; theirs += end
        for a, b in zip(at, sheets): e.uc.mem_write(a, b)
        e.uc.mem_write(e.g(0x21fe), bytes(theirs))
        p.clear(0)
        e.uc.mem_write(DATA_BASE + 0x1426, bytes(4)); e.uc.mem_write(DATA_BASE + 0x1486, bytes(1))
        e.call(CODE_BASE + 0x2398, ((A4V + 0x21fe, 4), (BITMAP, 4)), max_insn=20_000_000)
        out.append({'list': base64.b64encode(mine).decode(), 'sheets': [base64.b64encode(s).decode() for s in sheets], 'sha': hashlib.sha1(p.screen()).hexdigest()[:16]})
    with gzip.GzipFile(path, 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('lists', len(out))

def main():
    cmd = sys.argv[1]
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 600
    if cmd == 'lists':
        lists(sys.argv[2], n); return
    if cmd == 'views':
        views(sys.argv[2]); return
    if cmd == 'outviews':
        views(sys.argv[2], outdoor=True); return
    if cmd in ('missileviews', 'missileoutviews'):
        views(sys.argv[2], outdoor=cmd == 'missileoutviews', flying=True); return
    if cmd == 'subset':
        v = json.load(open(sys.argv[2]))
        with gzip.GzipFile(sys.argv[3], 'w', mtime=0) as f:
            f.write(json.dumps(v[:n], separators=(',', ':')).encode())
        return
    rnd = random.Random(2398)
    p = Painter(); out = []; skipped = 0
    while len(out) < n:
        c = case(rnd)
        if off_window(c) or narrow_34(c): skipped += 1; continue
        try: px = run(p, c)
        except Exception as ex:
            skipped += 1
            p = Painter()
            continue
        out.append({**{k: c[k] for k in ('mode', 'x', 'y', 'flags', 'fill')}, 'sheet': base64.b64encode(c['sheet']).decode(),
                    'sha': hashlib.sha1(px).hexdigest()[:16]})
    json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'))
    print(cmd, len(out), 'left out', skipped)

if __name__ == '__main__': main()
