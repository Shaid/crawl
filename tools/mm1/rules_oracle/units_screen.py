"""The MM1 screen in the remake (`mm1-runtime-puts`, docs/mm1/remake-plan.md round 3): the game's own text and screen routines run in Unicorn with
EGA video memory (A000), the back buffer and the shape segments mapped, in the EGA configuration the game's own start-up sets (adapter 3:
`scrnset_` CODE+0x4D0 = `egainit`, scr_seg A000, `setegabl` line tables, grmovax / grmovsw), recorded so the remake's interpreter
(x86.ts segments / ports) and EGA model (tools/mm1/remake/video.ts) replay them strictly.

  rtscreen  one of: `puts` 0xBCC (random cursor, screen flag 0 / 2 / 4, a synthetic string with CRs and inverse bytes), the printers over it
            (cout 0x3FFF, ptext 0x4009, ph1one / ph1 / ph2one / ph2 / 0x40E9 / 0x40F4), the clears (home, clrall7, clr1719b, clr40, clr13to19,
            clrbtm2, clrtext4, clr2024, clrp2, scrn), outline, the party lines (pnames, pnames2, namestxt), the command list pcomand, escbtm,
            settext / colorset, setgraph -> to_ega, and `draw` 0xF45 itself (the cell loader, `scrn`, the wall `plot`s from the shape
            buffers, `setgraph`) up to `stclr` 0x11D3 / the dark branch 0x11F8, on a random overlay screen and square.

Video memory is filled from a recorded seed (the same LCG as video.ts `lcgFill`) so clears and copies show. Recorded: the DS footprint (Rec), the
call log, every `out` (port, byte), every `int` (number, AH), and SHA-1 hashes of the four planes (first 0x2000 bytes each) and of the back buffer
(first 0x8000 bytes) after the run; no plane write may land past 0x2000. No retail text or art enters a vector: both fonts (DS:0x48FC..0x4F14, 65 glyphs each: codes above 0x60 index the tables after them), the
strings the routines print (the command table DS:0x1DD2, fixed message pointers) and the party names are overwritten with synthetic bytes first."""
import hashlib, random
from units_runtime import *
from unicorn import UC_HOOK_MEM_WRITE, UC_HOOK_MEM_READ, UC_HOOK_INSN, UC_HOOK_INTR
from unicorn.x86_const import UC_X86_INS_OUT, UC_X86_REG_AX

VRAM, BACK, SHP = 0xa000, 0x5000, (0x6000, 0x6600, 0x6c00)
VN, BN = 0x2000, 0x8000

# the routines the remake now runs for real instead of stubbing (tools/mm1/remake/runtime.ts DRAWN)
DRAWN = {'clrbtm2', 'clrall7', 'setgraph', 'pnames', 'clrtext4', 'clr13to19', 'clr40', 'namestxt', 'clr2024', 'clrp2', 'pcomand', 'pnames2',
         'escbtm', 'settext', 'scrn', 'notparty', 'btmview'}
OPS = {
    'puts': 0xbcc, 'cout': 0x3fff, 'ptext': 0x4009, 'ph1one': 0x40c3, 'ph1': 0x40ce, 'ph2one': 0x40d6, 'ph2': 0x40e1, 'ph3one': 0x40e9, 'ph3': 0x40f4,
    'home': 0x43e6, 'clrall7': 0x4361, 'clr1719b': 0x4377, 'clr40': 0x4384, 'clr13to19': 0x439b, 'clrbtm2': 0x43a8, 'clrtext4': 0x43ba,
    'clr2024': 0x43c7, 'clrp2': 0x42ca, 'scrn': 0x120d, 'outline': 0x445e, 'pnames': 0x4118, 'pnames2': 0x418f, 'namestxt': 0x83f0,
    'pcomand': 0x4200, 'escbtm': 0x5c98, 'settext': 0xdbe8, 'colorset': 0xdbfe, 'setgraph': 0x43fd, 'draw': 0xf45,
    'notparty': 0x6a6c, 'btmview': 0x6cfd,
}
DRAW_STOPS = [0x11d3, 0x11f8]
STR = 0xe000

def lcg(seed, n):
    x = seed & 0x7fffffff; out = bytearray(n)
    for i in range(n):
        x = (x * 1103515245 + 12345) & 0x7fffffff; out[i] = (x >> 16) & 255
    return bytes(out)

class Video:
    """A000 as four planes behind the sequencer map mask (the CPU side runs in Unicorn; the plane store is the EGA's documented behaviour)"""
    def __init__(self, e):
        self.e = e; uc = e.uc
        uc.mem_map(0x60000, 0x20000); uc.mem_map(0xa0000, 0x10000)
        self.reset(0)
        uc.hook_add(UC_HOOK_INSN, self.out, None, 1, 0, UC_X86_INS_OUT)
        uc.hook_add(UC_HOOK_INTR, self.intr)
        uc.hook_add(UC_HOOK_MEM_WRITE, self.vw, None, 0xa0000, 0xaffff)
        uc.hook_add(UC_HOOK_MEM_READ, self.vr, None, 0xa0000, 0xaffff)
    def reset(self, seed):
        self.planes = [bytearray(lcg(seed + p, VN)) for p in range(4)]
        self.mask = 0xf; self.idx = 0; self.ports = []; self.ints = []; self.over = 0; self.reads = 0; self.on = False
        uc = self.e.uc
        uc.mem_write(0xa0000, bytes(self.planes[0]) + bytes(0x10000 - VN))
        uc.mem_write(BACK * 16, lcg(seed + 7, BN) + bytes(0x10000 - BN))
        for k, s in enumerate(SHP): uc.mem_write(s * 16, lcg(seed + 11 + k, 0x5780))     # synthetic shapes (the real ones come from WALLPIX.DTA)
    def out(self, uc, port, size, value, ud):
        for k in range(size):
            p, v = (port + k) & 0xffff, (value >> (8 * k)) & 255
            if self.on: self.ports.append([p, v])
            if p == 0x3c4: self.idx = v
            elif p == 0x3c5 and self.idx == 2: self.mask = v & 15
    def intr(self, uc, n, ud):
        if self.on: self.ints.append([n, (uc.reg_read(UC_X86_REG_AX) >> 8) & 255])
    def vw(self, uc, access, addr, size, value, ud):
        for k in range(size):
            o = addr - 0xa0000 + k; v = (value >> (8 * k)) & 255
            if o >= VN: self.over += 1; continue
            for p in range(4):
                if self.mask & (1 << p): self.planes[p][o] = v
    def vr(self, uc, access, addr, size, value, ud):
        self.reads += 1
        for k in range(size):       # read map 0: the CPU sees plane 0
            o = addr - 0xa0000 + k
            if o < VN: uc.mem_write(addr + k, bytes([self.planes[0][o]]))
    def result(self):
        back = bytes(self.e.uc.mem_read(BACK * 16, BN))
        return {'vh': hashlib.sha1(b''.join(bytes(p) for p in self.planes)).hexdigest(), 'bh': hashlib.sha1(back).hexdigest(),
                'ports': self.ports, 'ints': self.ints, 'over': self.over, 'reads': self.reads}

def ega_setup(e):
    """the game's EGA start-up branch: adapter 3 (`scrnset_` sets adapter6 = 6 * adapter), CODE+0x4D0 (egainit, scr_seg A000, setegabl, the
    EGA movers, int 10h mode 0Dh), the segments `getseg_` would allocate (the engine's values)"""
    e.wb(0xb7, 3); e.ww(0xb8, 18)
    e.call(0x4d0)
    e.ww(0x9c, BACK); e.ww(0x9e, SHP[0]); e.ww(0xa0, SHP[1]); e.ww(0xa2, SHP[2])

def syn_text(e, a, n=80):
    """overwrite a NUL-terminated string at DS:a with synthetic letters (control bytes and bit 7 kept)"""
    for i in range(n):
        c = e.rb(a + i)
        if c == 0: return
        if (c & 0x7f) >= 0x20: e.wb(a + i, (c & 0x80) | (0x41 + (a + i) % 26))

def syn_fonts(e):
    for i in range(0x48fc, 0x4f14): e.wb(i, (i * 37 + 11) & 255)      # CGA font 65 x 16, narrow (EGA) font 65 x 8: codes 0x20..0x60

def syn_string(r, a):
    s = []
    for _ in range(r.choice([0, 1, 3, 8, 15, 30, 45, 70])):
        c = r.choice([r.randint(0x20, 0x5f)] * 8 + [r.randint(0x20, 0x7f), 0x0d, r.randint(0xa0, 0xdf)])
        s.append(c)
    return s + [0]

def party(e, r):
    k = r.randint(0, 6)
    for i in range(6):
        a = 0x45fc + 0x80 * i; e.ww(0x3ca8 + 2 * i, a)
        mkchar(e, r, a)
        e.wbytes(a, [0x41 + r.randint(0, 25) for _ in range(r.randint(1, 15))] + [0])
    e.wb(0x3bc0, k)

def letter_runs(init):
    """addresses of the footprint that belong to runs of >= 3 letters / blanks (text the routine printed): synthesized before the recorded run"""
    out = []; run = []
    for a in sorted(init) + [None]:
        c = None if a is None else init[a] & 0x7f
        if c is not None and (0x41 <= c <= 0x5a or 0x61 <= c <= 0x7a or c == 0x20) and (not run or run[-1] == a - 1): run.append(a); continue
        if sum(1 for x in run if init[x] & 0x7f != 0x20) >= 3: out += [x for x in run if init[x] & 0x7f != 0x20]
        run = [a] if c is not None and (0x41 <= c <= 0x5a or 0x61 <= c <= 0x7a or c == 0x20) else []
    return out

def screen_leaves(e):
    for off, n in RT_LEAVES.items():
        if n in DRAWN: continue
        if n == 'noises': a = (lambda e: [e.regs()['ax'] & 255])
        elif n in ('treaspix', 'monstpix', 'delay', 'dl1'): a = (lambda e: [e.regs()['bx']])
        else: a = None
        e.stub(off, n, None, a)
    e.stub(0x197b, 'noteoff', None, None)          # the speaker-off sound leaf (the remake's video stub set, runtime.ts)
    kb = KbHit(e, 1); e.stub(0x306, 'mykbhit', kb.fn, kb.args)
    w = WaitKeys(e, [], tail=(0x1b,)); e.stub(0x4582, 'wait_', w.fn, w.args)

@unit('rtscreen')
def _(n, rnd):
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    names = list(OPS)
    while len(out) < n:
        op = names[len(out) % len(names)] if rnd.random() < 0.5 else rnd.choice(names)
        seed = rnd.getrandbits(31); s2 = rnd.getrandbits(32)
        box = {}
        def setup(e):
            r = random.Random(s2)
            if op == 'draw':
                ov = Ovr(r.choice(OVR_NAMES)); ov_state(e, r, ov)
                e.wb(0x3c38, r.randint(0, 15)); e.wb(0x3c39, r.randint(0, 15)); e.wb(0x3c9c, r.choice([0, 0, 1, 5]))
                e.wb(0x3c10, 0)
            ega_setup(e); e.log.clear()
            syn_fonts(e)
            for i in range(16): syn_text(e, e.rw(0x1dd2 + 2 * i))      # pcomand's command names
            for a in (0x220c, 0x279b, 0x21ae, 0x1ee0, 0x2116): syn_text(e, a)
            party(e, r)
            e.wbytes(STR, syn_string(r, STR)); e.ww(0x3bd4, STR)
            e.ww(0x10f, r.choice([r.randint(0, 39), r.randint(0, 45)])); e.ww(0x111, r.randint(0, 24))
            e.wb(0x10e, r.choice([0, 2, 4]))
            e.wb(0x3bdc, r.randint(0, 39)); e.wb(0x3bdd, r.randint(0, 24))
            e.wb(0x3bc3, r.randint(0, 24)); e.wb(0x3bc4, r.randint(0, 39))
            e.wb(0x3bb9, r.randint(0, 24)); e.wb(0x3bba, r.randint(0, 255))
            box['regs'] = {'ax': r.choice([r.randint(0x20, 0x7f), r.randint(0xa0, 0xfe)])}
            if op in ('notparty', 'btmview'):
                syn_items(e); e.ww(0x3bd6, 0x45fc + 0x80 * r.randint(0, 5)); e.wb(0x3bdc, 0); e.wb(0x3bdd, r.randint(0, 3))
            for a in box.get('syn', ()): e.wb(a, (e.rb(a) & 0x80) | (0x41 + a % 26))
            e.stubs.clear(); screen_leaves(e); e.scratch.clear()
            vid.reset(seed); vid.on = True
        try:
            # two passes: the first finds the text the routine reads (game strings: class names, labels), the second runs with it synthesized
            stops = DRAW_STOPS if op == 'draw' else ()
            v = Rc.run(OPS[op], None, setup, regs_fn=lambda: box['regs'], max_insn=3_000_000, stops=stops)
            box['syn'] = [a for a in letter_runs({int(k): x for k, x in v['init'].items()}) if a < 0xe000]
            if box['syn']:
                v = Rc.run(OPS[op], None, setup, regs_fn=lambda: box['regs'], max_insn=3_000_000, stops=stops)
        except Exception as ex:
            vid.on = False; continue
        vid.on = False
        if e.scratch.get('abort'): continue
        res = vid.result()
        if res['over'] or res['reads']: continue
        v['args'] = {'op': op, 'entry': OPS[op], 'seed': seed, 'stops': DRAW_STOPS if op == 'draw' else []}
        v['video'] = res
        # the committed subset carries every op at least twice and a dozen whole `draw`s
        if sum(1 for o in out if o['args']['op'] == op) < (12 if op == 'draw' else 2): v['keep'] = True
        out.append(v)
    return out
