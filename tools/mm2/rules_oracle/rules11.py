#!/usr/bin/env python3
"""MM2 rules vector generators, pass 10: the front end (game-rules section 19).
Usage as rules.py:  rules11.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

Every unit runs a front-end routine WHOLE with a scripted key stream, the way pass 8 ran the town services, and records the screen the way pass 9 did
(rules10.py): the graphics.library glue (Move, Draw, Text, SetAPen, SetBPen, SetDrMd) is a recorder that keeps the 40 x 24 cell picture.  The game draws
on two pages (the graphics driver CODE+0x22C24: command 1 selects the page the text layer draws on, 8 copies a rectangle and 9 a whole page from one page
to the other through BltBitMap); the driver runs for real and only BltBitMap (CODE+0x25728) is modelled, as a copy of the cells it covers.  At every
key read (CODE+0x22586, the one raw reader under the game's key routines CODE+0x42AA / 0x3D8C / OVL+0x10D4) the visible page's picture is hashed:
`pics` = one FNV-1a hash per wait (codes, pens and draw modes of the 960 cells), so a port has to reproduce the screen the player sees at every key,
not only at the end.  `rows` is the final visible picture per row (rules10's digest), `keys` the keys consumed, `calls` the logged host calls (the
roster save CODE+0x339C, the spell book CODE+0x6732, quit CODE+0x5360, picture blits 0x13 with clip / x / y, clip save / free 0x0B / 0x0C, the tune's
notes CODE+0x77AA, the menu routines), and `init` / `wpre` / `fin` the read and write footprint over the A4 window and the globe.32 text buffer
(rules harness convention), without the text layer's own bookkeeping bytes (TEXT_LAYER below).

Inputs are synthetic only: roster records with names of random letters, item records with random-letter names, the globe.32 text replaced by random
letters (the real file is the user's: XOR-packed strings unpacked at start-up, OVL+0x7F4, into pointer tables at A4-4288 ...).  The executable's own
strings and tables are part of the hashes, never stored.

Units (overlay offsets are OVL+, root offsets CODE+):
  feroster   CODE+0x826   the roster screen (party picking in a town: A-X view, Ctrl-A..X add / remove, Space other page, 1-5 town, Z go,
                          Esc quit prompt) with the character preview CODE+0x398C
  feinn      CODE+0x1A1F8 the inn's hand-over: the roster screen, then the explore frame and the message
  fecreate   OVL+0x277E   the character creation screen (roll, exchange A-G, class 1-8, race / alignment / sex / name, Space / Enter reroll, Esc)
  feview     OVL+0x37FE   the menu's roster viewer (A-X view, Ctrl-D delete with Y / N, Ctrl-N rename, Space other page)
  femenu     OVL+0x2DDA   the title's menu loop: the menu picks are scripted (the Intuition menu reader OVL+0x282C), the six handlers logged
  fetext     OVL+0x3550 / 0x3AD2 / 0x3BDE the three text pages of the menu
  feintro    OVL+0x2AC0   the title animation: the tune (mode 0) and N animation steps (mode 1) with the clip scripts
  feglobe    OVL+0x7F4..0x9A2 the start-up's globe.32 unpack (XOR with the 5-byte key, seven pointer tables of 104 strings)
"""
import json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules10
from rules import *
from emu import Emu, A4V, HEAP, REPO, CODE_BASE, OVL_REL, OVL_BASE, DATA_BASE, WIN
from harness import Rec
from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE

RP0, RP1 = 0x500000, 0x501000           # the two rastports (A4-1152 page 0, A4-1004 page 1); A4-1148 = the current one
BM0, BM1 = 0x502000, 0x503000           # their bitmaps (rastport +4)
GLOBE = 0x4F0000                        # where the synthetic globe.32 buffer is placed (the game allocates it, OVL+0x7C2; inside the recorded heap range)
GLOBE_LEN = 0xBE1
# the text layer's own bytes (window bookkeeping, pen caches): written by every Text() / putc and not part of a routine's footprint
TEXT_LAYER = {-853, -854, -24966, -24965, -24984, -24983, -24982, -24981, -24988, -24987, -24986, -24985, -1148, -1147, -1146, -1145}
WINREC = 0x14                           # a window record (CODE+0x21624 / 0x2145E take them from a pool in the A4 window); its bytes are the text layer's too
LETTERS = b'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
ESC = 0x1B

def fnv(bs):
    h = 0x811C9DC5
    for b in bs: h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h

class Stop(Exception): pass

class Pages:
    """two cell pictures; the rastport a graphics call names picks the page"""
    def __init__(self, e):
        self.e = e
        self.cells = [[[None] * 40 for _ in range(24)] for _ in range(2)]
        self.st = {}
        self.pos = {}
    def page(self, rp): return 1 if rp == RP1 else 0
    def s(self, rp):
        if rp not in self.st:
            self.st[rp] = {'a': self.e.r8(self.e.r32(self.e.g(-24988)) + 18), 'b': self.e.r8(self.e.g(-854)), 'm': 1}
        return self.st[rp]
    def call(self, name, a):
        rp = a[0]; s = self.s(rp); cells = self.cells[self.page(rp)]
        if name == 'APen': s['a'] = a[1] & 0xFF
        elif name == 'BPen': s['b'] = a[1] & 0xFF
        elif name == 'DrMd': s['m'] = a[1] & 0xFF
        elif name == 'Move': self.pos[rp] = (a[1], a[2])
        elif name == 'Draw':
            x0, y = self.pos.get(rp, (0, 0)); x1 = a[1]
            if (y - 8) % 8 == 7:
                r = (y - 8) // 8
                for c in range(min(x0, x1) // 8, max(x0, x1) // 8 + 1):
                    if 0 <= r < 24 and 0 <= c < 40: cells[r][c] = (0x20, s['a'], s['a'], 1)
            self.pos[rp] = (x1, y)
        elif name == 'Text':
            x, y = self.pos.get(rp, (0, 0))
            assert (y - 14) % 8 == 0 and x % 8 == 0, (x, y)
            r, c = (y - 14) // 8, x // 8
            for i, ch in enumerate(a[1]):
                if 0 <= r < 24 and 0 <= c + i < 40: cells[r][c + i] = (ch, s['a'], s['b'], s['m'])
            self.pos[rp] = (x + 8 * len(a[1]), y)
    def blit(self, src, sx, sy, dst, dx, dy, w, h):
        """BltBitMap between the two page bitmaps: the cells whose top-left pixel lies in the source rectangle (cell rows start at y = 8)"""
        S = self.cells[0 if src == BM0 else 1]; D = self.cells[0 if dst == BM0 else 1]
        snap = [row[:] for row in S]
        for r in range(24):
            y = 8 * r + 8
            if not (sy <= y < sy + h): continue
            for c in range(40):
                x = 8 * c
                if sx <= x < sx + w:
                    rr, cc = r + (dy - sy) // 8, c + (dx - sx) // 8
                    if 0 <= rr < 24 and 0 <= cc < 40: D[rr][cc] = snap[r][c]
    def digest(self, page=0):
        b = bytearray()
        for row in self.cells[page]:
            for c in row:
                if c: b += bytes([c[0] & 0xFF, c[1] & 0xFF, c[2] & 0xFF, c[3] & 7])
                else: b += b'\x20\xff\xff\xff'
        return fnv(b)
    def rows(self, page=0):
        out = []
        hx = lambda v: '%x' % (v & 0xF) if v < 16 else '+'
        for row in self.cells[page]:
            ch = bytes(c[0] if c else 0x20 for c in row)
            out.append([fnv(ch), ''.join(hx(c[1]) if c else '.' for c in row), ''.join(hx(c[2]) if c else '.' for c in row),
                        ''.join(str(c[3] & 7) if c else '.' for c in row)])
        return out

def fe_emu():
    """the emulator, the recorder, the key script and the host-call stubs shared by every unit"""
    e = Emu(); e.stub_libc()
    st = {'pg': None, 'keys': [], 'used': [], 'pics': [], 'fb': 0, 'calls': [], 'menu': [], 'wait': 0}
    def gfx(name):
        def f(e, sp):
            a = [e.r32(sp + 4 * i) for i in range(3)]
            if name == 'Text': a = [a[0], bytes(e.uc.mem_read(a[1], a[2] & 0xFFFF)), a[2]]
            if st['pg']: st['pg'].call(name, a)
        return f
    for off, name in rules10.GFX.items(): e.stub(off, name, fn=gfx(name), quiet=True)
    def blt(e, sp):
        a = [e.r32(sp + 4 * i) for i in range(8)]
        if st['pg']: st['pg'].blit(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7])
    e.stub(0x25728, 'blt', fn=blt, quiet=True)
    def key(e, sp):
        if st['pg']:
            st['pics'].append(st['pg'].digest())
            if os.environ.get('MM2FE_DUMP'): st.setdefault('dump', []).append([[list(c) if c else None for c in row] for row in st['pg'].cells[0]])
        if st['keys']: v = st['keys'].pop(0)
        else:
            fb = st.get('fbk') or [ESC]
            v = fb[st['fb'] % len(fb)]; st['fb'] += 1
        st['used'].append(v)
        if len(st['used']) > 400: raise Stop('runaway')
        return v
    e.stub(0x22586, 'key', fn=key, quiet=True)
    def log(name, n=0, f=None):
        def h(e, sp):
            args = [e.r16(sp + 2 * i) for i in range(n)]
            if f: args = f(e, sp)
            st['calls'].append([name, args])
        return h
    e.stub(0x0339C, 'save', fn=log('save'), quiet=True)
    e.stub(0x06732, 'spellbook', fn=log('spellbook', f=lambda e, sp: [(e.r32(sp) - g(-10814)) // 130]), quiet=True)
    def quit_(e, sp): st['calls'].append(['quit', []]); raise Stop('quit')
    e.stub(0x05360, 'quit', fn=quit_, quiet=True)
    e.stub(0x06FB8, 'sound', fn=log('sound', 1), quiet=True)
    e.stub(0x077AA, 'note', fn=log('note', 2), quiet=True)
    e.stub(0x01B2A, 'goto', fn=log('goto', 3), quiet=True)
    # graphics driver commands that draw pictures (not text): logged with their numbers, the image pointer dropped
    e.stub(0x2367C, 'blit', fn=log('blit', f=lambda e, sp: [e.r16(sp + 6), e.r16(sp + 8), e.r16(sp + 10)]), quiet=True)   # 0x13 (img.l, clip, x, y)
    hs = {'n': 0}
    def save_clip(e, sp):
        hs['n'] += 1; h = 0x3E0000 + 0x40 * hs['n']; st['calls'].append(['clip', [e.r16(sp + 2 + 2 * i) for i in range(4)] + [h >> 16, h & 0xFFFF]]); return h
    e.stub(0x2303A, 'clip', fn=save_clip, quiet=True)                                  # 0x0B (x0, y0, x1, y1) -> a saved region
    e.stub(0x231F6, 'unclip', fn=log('unclip', f=lambda e, sp: [e.r32(sp + 2) >> 16, e.r32(sp + 2) & 0xFFFF]), quiet=True)   # 0x0C (region): put back and freed
    for off in (0x22B4A, 0x22B7A, 0x22E3A, 0x23ED2, 0x25470, 0x23EAA, 0x257A8, 0x25842, 0x22958, 0x0158A, 0x21FDE):
        e.stub(off, 'q%x' % off, quiet=True)
    return e, st

def setup_screen(e):
    """the two pages and the start-up windows (OVL+0x618..0x65E: text window (0, 0)-(39, 23) A4-31302, pixel window (0, 0)-(319, 191) A4-31294)"""
    for d, v in ((-1152, RP0), (-1004, RP1), (-1148, RP0)): sl(e, d, v)
    e.w32(RP0 + 4, BM0); e.w32(RP1 + 4, BM1)
    w = e.call(0x21624, (0, 0, 0x27, 0x17)); sl(e, -31302, w)
    gw = e.call(0x2145E, (0, 0, 0x13F, 0xBF)); sl(e, -31294, gw)
    e.call(0x21B1E, ((gw, 4),)); e.call(0x21B9A, ((w, 4),))

def word(rnd, n): return bytes(rnd.choice(LETTERS) for _ in range(n))

def synth_roster(e, rnd, w):
    """48 roster records with every field the screens print in range of its table; returns the record indices in use"""
    def put(a, bs):
        for i, b in enumerate(bs): e.w8(a + i, b)
    for k in range(48):
        a = g(-10814) + 130 * k
        put(a, bytes(rnd.getrandbits(8) if rnd.random() < .6 else rnd.choice([0, 1, 9, 10, 99, 100, 255]) for _ in range(130)))
        n = rnd.choice([0, 1, 4, 10, 10, rnd.randint(1, 10)])
        put(a, word(rnd, n) + b'\0' * (11 - n))
        e.w8(a + 0x0B, rnd.choice([0, 0, 1, 2, 3, 4, 5, rnd.randint(1, 5), rnd.randint(1, 5) | 0x80]))
        e.w8(a + 0x0C, rnd.randint(0, 1)); e.w8(a + 0x0D, rnd.randint(0, 2)); e.w8(a + 0x0E, rnd.randint(0, 4))
        e.w8(a + 0x0F, rnd.randint(0, 7)); e.w8(a + 0x6A, rnd.randint(0, 2))
        e.w8(a + 0x26, rnd.choice([0, 0, 0, 1, 2, 4, 0x40, 0x81, 0x82, 0x83, 0xFF, rnd.getrandbits(8)]))
        for f in (0x28, 0x3A): put(a + f, bytes(rnd.choice([0, 0, rnd.randint(1, 255)]) for _ in range(6)))
    for i in range(256):
        a = g(-16126) + 20 * i; n = rnd.randint(1, 12)
        put(a, word(rnd, n) + b'\0' * (13 - n))
    flags = [rnd.choice([0, 0, 1]) for _ in range(24)]
    for i, f in enumerate(flags): sb(e, -31115 + i, f)
    size = rnd.choice([0, 0, 1, 3, 5, 6, 7, 8, rnd.randint(0, 8)])
    pool = list(range(48)); rnd.shuffle(pool)
    for k in range(8): sw(e, -31082 + 2 * k, pool[k] if k < size else 0xFFFF)
    sw(e, -31066, size)

def synth_globe(e, rnd):
    """104 synthetic strings in a buffer at GLOBE with the seven pointer tables the start-up fills (14, 18, 7, 15, 17, 10, 23)"""
    p = GLOBE
    for base, n in GLOBE_TABLES:
        for k in range(n):
            s = bytearray()
            for line in range(rnd.choice([1, 1, 1, 2, 3])):
                if line: s.append(0x0A)
                s += word(rnd, rnd.choice([0, 3, 12, 20, rnd.randint(1, 36)]))
            e.uc.mem_write(p, bytes(s) + b'\0'); sl(e, base + 4 * k, p); p += len(s) + 1
GLOBE_TABLES = [(-4288, 14), (-4232, 18), (-4160, 7), (-4132, 15), (-4072, 17), (-4004, 10), (-3964, 23)]

def run_unit(e, st, entry, args, setup, absolute=False):
    """one whole run with the footprint recorder; the footprint is cut to the A4 window and the globe buffer, without the text layer's bytes"""
    R = Rec(e)
    ext = {}
    def go():
        try: return e.call(entry, args, max_insn=60_000_000, absolute=absolute)
        except Stop as s: ext['stop'] = str(s); return 0
        except RuntimeError as x:
            if 'Stop' in str(x) or isinstance(x.__context__, Stop): ext['stop'] = 'quit'; return 0
            raise
    v = R.run(0, (), setup, call_fn=go)
    wins = [e.r32(g(-31302)), e.r32(g(-31294))]
    keep = lambda a: (DATA_BASE <= a < DATA_BASE + WIN and (a - A4V) not in TEXT_LAYER and not any(w <= a < w + WINREC for w in wins)) or GLOBE <= a < GLOBE + 0x2000
    for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
    v['wset'] = [a for a in v['wset'] if keep(a)]
    v['calls'] = list(st['calls'])
    if 'stop' in ext: v['stop'] = ext['stop']
    return v

def reset_st(st, keys):
    st['keys'] = list(keys); st['used'] = []; st['pics'] = []; st['fb'] = 0; st['calls'] = []

def finish(st, v, extra):
    if 'dump' in st: extra = {**extra, 'dump': st.pop('dump')}
    out = {**extra, 'keys': list(st['used']), 'pics': list(st['pics']), 'rows': st['pg'].rows(), **v, 'synthetic': True}
    out['ret'] = v['ret']
    return out

# ---- the roster screen ---------------------------------------------------------------------------------------------------------------------------------
def roster_keys(rnd):
    ks = []
    for _ in range(rnd.randint(1, 14)):
        r = rnd.random()
        if r < .25: ks.append(rnd.randint(1, 24))                     # Ctrl-A..X add / remove
        elif r < .45: ks += [rnd.randint(0x41, 0x58)] + rnd.choice([[ESC], [0x56, ESC], [0x76, ESC], [0x20, ESC], [ESC]])
        elif r < .55: ks.append(0x20)
        elif r < .65: ks.append(rnd.randint(0x31, 0x35))
        elif r < .72: ks.append(rnd.choice([0x5A, 0x7A]))
        elif r < .80: ks += [ESC, rnd.choice([0x4E, 0x6E, 0x41, 0x4E])]
        else: ks.append(rnd.choice([0x61, 0x78, 0x30, 0x36, 0x0D, 0x7B, rnd.randint(0x19, 0x7A)]))
    return ks + rnd.choice([[0x5A], [ESC, 0x59], [0x5A, ESC, 0x59], [ESC, 0x4E, 0x5A]])

def gen_roster_unit(entry):
    def gen(n, rnd):
        e, st = fe_emu(); out = []
        for i in range(n):
            seed = rnd.getrandbits(32); ks = roster_keys(rnd)
            info = {}
            def setup(e):
                e.reset(); e.heap = 0x400000
                setup_screen(e); synth_roster(e, rnd, None)
                sl(e, SEED, seed)
                sb(e, -31218, rnd.randint(0, 4)); sb(e, -31202, rnd.choice([0, 0, 0, 2]))
                st['fbk'] = [0x5A, ESC, 0x59]      # a script that runs out: Z goes (with a party), else Esc and Y quit
                reset_st(st, ks); st['pg'] = Pages(e)
            v = run_unit(e, st, entry, (), setup)
            out.append(finish(st, v, {'entry': entry, 'seed': seed}))
            st['pg'] = None
        return out
    return gen

# ---- the creation screen --------------------------------------------------------------------------------------------------------------------------------
def create_keys(rnd):
    ks = []
    for _ in range(rnd.randint(1, 10)):
        r = rnd.random()
        if r < .2: ks += [rnd.randint(0x41, 0x47), rnd.choice([rnd.randint(0x41, 0x47), rnd.randint(0x61, 0x67), ESC, 0x48, 0x5A])]
        elif r < .5:
            ks += [rnd.randint(0x31, 0x38)]
            ks += [rnd.choice([rnd.randint(0x31, 0x35), 0x36, ESC])][:1]
            ks += [rnd.choice([rnd.randint(0x31, 0x33), ESC, 0x34])]
            ks += [rnd.choice([0x31, 0x32, ESC, 0x33])]
            name = list(word(rnd, rnd.choice([0, 1, 5, 10, 12])))
            if rnd.random() < .3 and name: name.insert(rnd.randrange(len(name)), 0x08)
            ks += name + [rnd.choice([0x0D, 0x0D, ESC])]
        elif r < .65: ks.append(0x0D)
        elif r < .75: ks.append(0x20)
        else: ks.append(rnd.choice([0x39, 0x30, 0x48, 0x61, 0x7A, rnd.randint(0x20, 0x7A)]))
    return ks + [ESC]

def gen_create(n, rnd):
    e, st = fe_emu(); out = []
    st['fbk'] = [ESC]
    for i in range(n):
        seed = rnd.getrandbits(32); ks = create_keys(rnd)
        def setup(e):
            e.reset(); e.heap = 0x400000
            setup_screen(e); synth_roster(e, rnd, None)
            if rnd.random() < .15:
                for k in range(24): e.w8(g(-10814) + 130 * k + 11, rnd.randint(1, 5))   # a full roster
            sl(e, SEED, seed); sw(e, -31054, rnd.choice([0x8B, 0x152, rnd.getrandbits(16)]))
            sl(e, -31282, 0x3E8000)            # the throw.32 picture (A4-31282): only its pointer is passed on
            reset_st(st, ks); st['pg'] = Pages(e)
        v = run_unit(e, st, OVL_REL + 0x277E, (), setup)
        out.append(finish(st, v, {'seed': seed}))
        st['pg'] = None
    return out

# ---- the roster viewer ------------------------------------------------------------------------------------------------------------------------------------
def view_keys(rnd):
    ks = []
    for _ in range(rnd.randint(1, 8)):
        r = rnd.random()
        if r < .55:
            ks.append(rnd.randint(0x41, 0x58))
            for _ in range(rnd.randint(0, 2)):
                q = rnd.random()
                if q < .35: ks += [0x04, rnd.choice([0x59, 0x4E, 0x79, 0x41, 0x4E])]
                elif q < .7:
                    ks += [0x0E] + list(word(rnd, rnd.choice([0, 1, 4, 10, 12]))) + [rnd.choice([0x0D, 0x0D, ESC])]
                else: ks.append(rnd.choice([0x05, 0x41, 0x20]))
            ks.append(ESC)
        elif r < .75: ks.append(0x20)
        else: ks.append(rnd.choice([0x30, 0x59, 0x61, rnd.randint(0x20, 0x7A)]))
    return ks + [ESC]

def gen_view(n, rnd):
    e, st = fe_emu(); out = []
    st['fbk'] = [ESC, ESC, 0x4E]       # Esc leaves the viewer and its character page; N answers the delete prompt
    for i in range(n):
        seed = rnd.getrandbits(32); ks = view_keys(rnd)
        def setup(e):
            e.reset(); e.heap = 0x400000
            setup_screen(e); synth_roster(e, rnd, None); synth_globe(e, rnd)
            sl(e, SEED, seed); sw(e, -31054, rnd.choice([0x8B, 0x152]))
            reset_st(st, ks); st['pg'] = Pages(e)
        v = run_unit(e, st, OVL_REL + 0x37FE, (), setup)
        out.append(finish(st, v, {'seed': seed}))
        st['pg'] = None
    return out

# ---- the menu loop, the text pages, the title animation, the globe unpack -----------------------------------------------------------------------------------
MENU_HANDLERS = {0x3550: 'about', 0x3AD2: 'backups', 0x3BDE: 'ram', 0x37FE: 'roster', 0x3AC6: 'create', 0x2AC0: 'anim', 0x299A: 'strip', 0x28DC: 'unstrip'}

def gen_menu(n, rnd):
    e, st = fe_emu()
    for off, name in MENU_HANDLERS.items():
        e.stub(OVL_REL + off, name, fn=(lambda name: lambda e, sp: st['calls'].append([name, [e.r16(sp)] if name == 'anim' else []]))(name), quiet=True)
    def pick(e, sp):
        v = st['menu'].pop(0) if st['menu'] else 0x0020
        st['used'].append(v); return v
    e.stub(OVL_REL + 0x282C, 'pick', fn=pick, quiet=True)
    out = []
    for i in range(n):
        picks = []
        for _ in range(rnd.randint(0, 12)):
            r = rnd.random()
            if r < .4: picks.append(0xFFFF)
            elif r < .9: picks.append(rnd.randint(0, 2) | (rnd.randint(0, 1) << 5))
            else: picks.append(rnd.choice([3, 0x40, 0x41, 0x7E0 | 1, rnd.getrandbits(16)]))
        picks.append(0x0020)
        def setup(e):
            e.reset(); e.heap = 0x400000
            sw(e, -31304, rnd.choice([0, 28, 27, 29, 560, rnd.getrandbits(16)]))
            reset_st(st, []); st['menu'] = list(picks)
        v = run_unit(e, st, OVL_REL + 0x2DDA, (), setup)
        out.append({'picks': list(st['used']), **v, 'synthetic': True})
    return out

def gen_text(n, rnd):
    e, st = fe_emu()
    e.stub(OVL_REL + 0x28CC, 'wait', fn=lambda e, sp: st['pics'].append(st['pg'].digest()), quiet=True)
    out = []
    for i in range(n):
        entry = rnd.choice([0x3550, 0x3AD2, 0x3BDE])
        def setup(e):
            e.reset(); e.heap = 0x400000
            setup_screen(e); synth_globe(e, rnd)
            reset_st(st, []); st['pg'] = Pages(e)
        v = run_unit(e, st, OVL_REL + entry, (), setup)
        out.append(finish(st, v, {'entry': entry}))
        st['pg'] = None
    return out

def gen_intro(n, rnd):
    e, st = fe_emu()
    stp = {'n': 0, 'stop': 0}
    def poll(e, sp):
        stp['n'] += 1; return 1 if stp['n'] == stp['stop'] else 0
    e.stub(OVL_REL + 0x2876, 'poll', fn=poll, quiet=True)
    out = []
    for i in range(n):
        seed = rnd.getrandbits(32); steps = rnd.choice([1, 5, 20, 60, rnd.randint(1, 120)])
        stop = rnd.choice([0, 0, rnd.randint(1, 120)]); end = rnd.random() < .3
        def call_fn():
            e.call(OVL_REL + 0x2AC0, (0,), max_insn=20_000_000)
            for _ in range(steps): e.call(OVL_REL + 0x2AC0, (1,), max_insn=20_000_000)
            if end: e.call(OVL_REL + 0x2AC0, (2,), max_insn=20_000_000)
            return 0
        def setup(e):
            e.reset(); e.heap = 0x400000
            setup_screen(e)                    # the clip blits clamp through the pixel window (CODE+0x21728)
            sl(e, SEED, seed); sw(e, -31212, rnd.choice([0, 1, 7]))
            reset_st(st, []); stp['n'] = 0; stp['stop'] = stop
        R = Rec(e)
        v = R.run(0, (), setup, call_fn=call_fn)
        wins = [e.r32(g(-31302)), e.r32(g(-31294))]
        keep = lambda a: DATA_BASE <= a < DATA_BASE + WIN and (a - A4V) not in TEXT_LAYER and not any(w <= a < w + WINREC for w in wins)
        for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
        v['wset'] = [a for a in v['wset'] if keep(a)]
        out.append({'seed': seed, 'steps': steps, 'stop': stop, 'end': end, **v, 'calls': list(st['calls']), 'synthetic': True})
    return out

def gen_globe(n, rnd):
    e, st = fe_emu(); out = []
    for i in range(n):
        raw = bytes(rnd.choice(LETTERS + b'\0\0\0\n') for _ in range(GLOBE_LEN))
        def setup(e):
            e.reset(); e.heap = 0x400000
            e.uc.mem_write(GLOBE, raw)
        def call_fn():
            return e.call_range(OVL_REL + 0x7F4, OVL_REL + 0x9A2, frame={-0x6A: (GLOBE, 4)}, max_insn=5_000_000)
        R = Rec(e)
        # the fragment reads the buffer pointer from A4-31290 at OVL+0x7F4
        def setup2(e): setup(e); sl(e, -31290, GLOBE)
        v = R.run(0, (), setup2, call_fn=call_fn)
        keep = lambda a: DATA_BASE <= a < DATA_BASE + WIN or GLOBE <= a < GLOBE + 0x1000
        for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
        v['wset'] = [a for a in v['wset'] if keep(a)]
        out.append({**v, 'synthetic': True})
    return out

UNITS11 = {'feroster': gen_roster_unit(0x826), 'feinn': gen_roster_unit(0x1A1F8), 'fecreate': gen_create, 'feview': gen_view,
           'femenu': gen_menu, 'fetext': gen_text, 'feintro': gen_intro, 'feglobe': gen_globe}
rules.UNITS.update(UNITS11)
if __name__ == '__main__': rules.main()
