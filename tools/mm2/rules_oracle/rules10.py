#!/usr/bin/env python3
"""MM2 rules vector generators, pass 9: the play screen as the game draws it (docs/mm2/amiga/game-rules.md section 18).
Usage as rules.py:  rules10.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

The draw routines run whole; the graphics.library glue stubs (Move, Text, SetAPen, SetBPen, SetDrMd, Draw: the SAS/C stubs CODE+0x257BA ...
0x25828 the routines reach through the A4 jump table) are replaced by a recorder that keeps a 40 x 24 cell picture of the text screen: the
character code, the foreground and background pen and the draw mode of every cell a Text() call wrote, and the cells a Move/Draw fill cleared.
A cell's pixel position is the game's own: Text() at Move(8 * col, 8 * row + 14) with the font's baseline 6, so a cell's top row is 8 * row + 8
on the 320 x 200 screen (the 192-row pixel window starts at y = 8).  The windows are made as the overlay's start-up makes them
(OVL+0x618: text window (0, 0)-(39, 23) = A4-31302, pixel window (0, 0)-(319, 191) = A4-31294).

Vectors hold only synthetic inputs (party slots, names made of random letters, hit points, conditions, the clock, the mode and protection
bytes) and the recorded picture as numbers: per row an FNV-1a hash of the 40 character codes and the pens as hex digits.  The strings the
routines print from the executable (the option labels, the status line words) are part of the hash, never stored; the TypeScript port
(`tools/mm-classic/mm2/screen.ts`) reads them from the user's `mm2` at the same addresses and the test (`screen.test.ts`) needs the user's
executable.

Units:
  uiscreen   CODE+0x60F4 frame, 0x560A status line, 0x6150 party lines, then 0x5D54 options panel (mode != 1) or 0x5E28 protection panel
             (its picture CODE+0x1E74 / 0x21ED8 / 0x22E3A is a stub: the protection picture is open); in 30% of the vectors CODE+0x54F2
             then centres a synthetic message on the status row
"""
import json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules
from rules import *
from emu import Emu, A4V, CODE_BASE

GFX = {0x257BA: 'Move', 0x25778: 'Draw', 0x25828: 'Text', 0x257E8: 'APen', 0x257F8: 'BPen', 0x25808: 'DrMd'}
RP_TEXT, RP_OTHER = 0x500000, 0x501000

def fnv(bs):
    h = 0x811C9DC5
    for b in bs: h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h

class Screen:
    """the recorder: graphics calls on the text rastport -> cells"""
    def __init__(self, e):
        self.e = e
        self.cells = [[None] * 40 for _ in range(24)]
        self.rp = {}
        self.pos = (0, 0)
    def st(self, rp):
        if rp not in self.rp: self.rp[rp] = {'a': self.e.r8(self.e.r32(self.e.g(-24988)) + 18), 'b': self.e.r8(self.e.g(-854)), 'm': 1}
        return self.rp[rp]
    def call(self, name, a):
        rp = a[0]
        s = self.st(rp)
        if name == 'APen': s['a'] = a[1] & 0xFF
        elif name == 'BPen': s['b'] = a[1] & 0xFF
        elif name == 'DrMd': s['m'] = a[1] & 0xFF
        elif name == 'Move': self.pos = (a[1], a[2])
        elif name == 'Draw':
            if rp != RP_TEXT: return
            x0, y = self.pos; x1 = a[1]
            if (y - 8) % 8 == 7:                       # the last pixel line of a cell row: the fill covered the whole cell
                r = (y - 8) // 8
                for c in range(min(x0, x1) // 8, max(x0, x1) // 8 + 1):
                    if 0 <= r < 24 and 0 <= c < 40: self.cells[r][c] = (0x20, s['a'], s['a'], 1)
            self.pos = (x1, y)
        elif name == 'Text':
            if rp != RP_TEXT: return
            x, y = self.pos
            assert (y - 14) % 8 == 0 and x % 8 == 0, (x, y)
            r, c = (y - 14) // 8, x // 8
            for i, ch in enumerate(a[1]):
                if 0 <= r < 24 and 0 <= c + i < 40: self.cells[r][c + i] = (ch, s['a'], s['b'], s['m'])
            self.pos = (x + 8 * len(a[1]), y)
    def rows(self):
        out = []
        for row in self.cells:
            ch = bytes(c[0] if c else 0x20 for c in row)
            hx = lambda v: '%x' % (v & 0xF) if v < 16 else '+'
            out.append([fnv(ch), ''.join(hx(c[1]) if c else '.' for c in row), ''.join(hx(c[2]) if c else '.' for c in row),
                        ''.join(str(c[3] & 7) if c else '.' for c in row)])
        return out

def ui_emu():
    e = Emu(); e.stub_libc()
    scr = {'s': None}
    for off, name in GFX.items():
        def f(e, sp, name=name):
            a = [e.r32(sp + 4 * i) for i in range(3)]
            if name == 'Text': a = [a[0], bytes(e.uc.mem_read(a[1], a[2] & 0xFFFF)), a[2]]
            if scr['s']: scr['s'].call(name, a)
        e.stub(off, name, fn=f, quiet=True)
    for off in (0x22586, 0x097A2): e.stub(off, 'key', quiet=True, fn=lambda e, sp: 0x1B)
    for off in (0x06FB8, 0x22958, 0x01E74, 0x21ED8, 0x22E3A): e.stub(off, 'q%x' % off, quiet=True)
    return e, scr

def setup_windows(e):
    for d, v in ((-1152, RP_TEXT), (-1004, RP_OTHER), (-1148, RP_TEXT)): sl(e, d, v)
    w = e.call(0x21624, (0, 0, 0x27, 0x17)); sl(e, -31302, w)
    gw = e.call(0x2145E, (0, 0, 0x13F, 0xBF)); sl(e, -31294, gw)
    e.call(0x21B1E, ((gw, 4),)); e.call(0x21B9A, ((w, 4),))

LETTERS = b'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz -'

def synth(e, rnd):
    """the bytes the four routines read (footprints taken with harness.Rec), random but in the ranges the game produces, plus edges"""
    w = {}
    def put(d, bs):
        for i, b in enumerate(bs): e.w8(g(d + i), b); w[d + i] = b & 0xFF
    size = rnd.choice([1, 2, 3, 4, 5, 6, 6, 6, 7, 8])
    slots = list(range(48)); rnd.shuffle(slots)
    used = [slots[k] if k < size else 0xFFFF for k in range(8)]
    if rnd.random() < 0.15: used[rnd.randrange(8)] = 0xFFFF          # a hole
    for k in range(8): put(-31082 + 2 * k, [used[k] >> 8, used[k] & 0xFF])
    for k in range(8):
        if used[k] == 0xFFFF: continue
        base = -10814 + 130 * used[k]
        n = rnd.choice([0, 1, 5, 9, 10, 10, 10, rnd.randint(0, 10)])
        nm = [rnd.choice(LETTERS) for _ in range(n)] + [0] + [rnd.choice(LETTERS + b'\0') for _ in range(10 - n)]
        put(base, nm[:11])
        put(base + 38, [rnd.choice([0, 0, 0, 1, 4, 0x10, 0x40, 0x80, 0x81, 0xFF, rnd.getrandbits(8)])])
        hp = rnd.choice([0, 1, 9, 10, 99, 100, 999, 1000, 65535, rnd.randint(0, 300), rnd.getrandbits(16)])
        put(base + 94, [hp >> 8, hp & 0xFF])
    idx = rnd.randint(0, 9)
    put(-31158, [0, idx])
    day = rnd.choice([1, 9, 10, 99, 100, 180, rnd.randint(0, 999)]); yr = rnd.choice([900, 999, 1000, 9999, rnd.randint(0, 2000)])
    put(-31198 + 2 * idx, [day >> 8, day & 0xFF]); put(-31178 + 2 * idx, [yr >> 8, yr & 0xFF])
    put(-31154, [rnd.choice([0, 0, 1, 1, 2, rnd.getrandbits(8)])])
    put(-31153, [rnd.choice(b'NESW')])
    put(-31202, [rnd.choice([0, 1, 1, 2])])
    put(-31147, [rnd.choice([0, 1, 9, 10, 99, 100, 255, rnd.getrandbits(8)]) for _ in range(3)])
    put(-31144, [rnd.choice([0, 0, 1, rnd.getrandbits(8)]) for _ in range(3)])
    return w

def gen_uiscreen(n, rnd):
    e, scr = ui_emu(); out = []
    for i in range(n):
        e.reset(); e.heap = 0x400000
        setup_windows(e)
        w = synth(e, rnd)
        mode = e.r8(g(-31154))
        seq = [0x60F4, 0x560A, 0x6150, 0x5E28 if mode == 1 else 0x5D54]
        msg = None
        if rnd.random() < 0.3:      # CODE+0x54F2: a message centred on the status row
            msg = [rnd.choice(LETTERS) for _ in range(rnd.choice([0, 1, 9, 10, 38, 39, rnd.randint(0, 40)]))]
            sb(e, -31205, rnd.choice([0, 0, 1])); w[-31205] = e.r8(g(-31205))
        scr['s'] = Screen(e)
        for f in seq: e.call(f, (), max_insn=3_000_000)
        if msg is not None:
            buf = e.alloc(64); e.uc.mem_write(buf, bytes(msg) + b'\0'); e.call(0x54F2, ((buf, 4),), max_insn=3_000_000); seq = seq + [0x54F2]
        rows = scr['s'].rows(); scr['s'] = None
        out.append({'seq': seq, 'w': {str(k): v for k, v in sorted(w.items())}, **({'msg': msg} if msg is not None else {}), 'mode_after': e.r8(g(-31154)), 'rows': rows, 'synthetic': True})
    return out

UNITS10 = {'uiscreen': gen_uiscreen}
rules.UNITS.update(UNITS10)
if __name__ == '__main__': rules.main()
