#!/usr/bin/env python3
"""MM2 rules vector generators, pass 13: the endgame and the map loader (game-rules section 22).
Usage as rules.py:  rules15.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

ctlroom   CODE+0x14EA4, the control room the guardians of service 253 lead to (rules14 `svcctl` logs it as the host call `control`), run WHOLE with a
          key script and the text screen recorded as a cell picture on the game's two drawing pages (rules11 / rules13 method).  The routine: a picture
          (endgame.32, loaded through CODE+0x21F9E: a logged host call with the file name's address), a typed word compared with a constant word of the
          executable and a party bit; a wrong word or no member with the bit puts the party at (0, 0) of the screen; else a random letter substitution
          (CODE+0x14D42), lines shown through it, and a timed prompt (CODE+0x14C96 / 0x14C12: a countdown of 900,000 units, 75 per poll of the input
          port) that wants a fixed 8-letter word passed through the same substitution; time out: A4-31210 = 3; the word: every member's experience
          + 50,000,000 once (+0x81 bit 3), the closing screen, the endgame picture's frames until a key, the roster save (CODE+0x339C, host call),
          A4-31210 = 2.
          NEVER RETAIL ANSWERS: both constant words live in the code hunk (CODE+0x15512, 10 bytes; CODE+0x14932, 8 bytes, through the pointer
          A4-27852).  The harness overwrites them in the emulator's copy of the code with synthetic random letters before each run and stores those
          (`word`, `answer`) in the vector; the real ones are never read into a vector, a doc or a test.  The text tables the routine prints (A4-24086,
          -24070, -24014, -23998, -23954: strings of the user's str.dat block 3, loaded by the service before) are synthetic letters in the str.dat
          buffer A4-3794.

          Keys: one raw reader CODE+0x22586 answers from the script.  Two of its callers are polls where 0 means 'no key' (the timed prompt's reader at
          CODE+0x14C20 and the closing animation at CODE+0x15460): there a negative script entry -n stands for n polls with no key (the countdown runs);
          every other read (the line editor CODE+0x3E32 under the cursor reader CODE+0x3D8C) takes the next key.  `keys` = the keys consumed (idle runs
          merged as negative counts), `pics` = the visible page's hash at every key that was taken (not at idle polls), `rows` the final picture.

mlgoto    CODE+0x1B2A(screen, x, y), the map loader, run WHOLE on a coherent world state (a synthetic attrib.dat image in memory at A4-31222, a synthetic
          resident map at A4-4364, synthetic pages).  Real: the area type CODE+0x18AE, the image releases and loads CODE+0x158A / 0x173C / 0x163C (the
          file loads themselves are the host call `load` with the file name's address and return a handle), the attrib record copy CODE+0x923E, the
          page cache CODE+0x2546, the view cells CODE+0x19D6, the dark view / redraw state CODE+0x53A0.  Logged host calls: `load` [address] /
          `free` [handle] (CODE+0x21F9E / 0x21FDE), `anim` [a, b, c] (CODE+0x3266, driver command 0x17; with a = -1 it clears A4-31230), `view`
          [n] (CODE+0x5080, the 3D view redraw), `msg` [address] (CODE+0x54F2, the message line), `evrec` (CODE+0x92F2, the location's event record,
          harness pass 7), `frame` / `status` / `lines` / `panel0` / `panel1` (CODE+0x60F4 / 0x560A / 0x6150 / 0x5D54 / 0x5E28, the explore screen,
          harness pass 9).  Quiet: the text layer, the palette CODE+0x23ED2, the input flush CODE+0x22958, page selects and copies.
"""
import json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules10, rules11, rules13
from rules import *
from emu import Emu, A4V, HEAP, REPO, CODE_BASE, DATA_BASE, WIN
from harness import Rec
from rules11 import Pages, setup_screen, TEXT_LAYER, WINREC, RP0, RP1, LETTERS, ESC
from rules13 import MPages, WIN_POOLS, WIN_BYTES

CTL = 0x14EA4
WORD_AT = 0x15512          # the typed word's constant (10 bytes + NUL) -- overwritten with synthetic letters, never read out
ANSWER_AT = 0x14932        # A4-27852 points here: the timed prompt's 8-letter word -- overwritten with synthetic letters, never read out
POLL_SITES = (0x14C24, 0x15464)   # return addresses of the two polls where 0 = no key
STRBUF = -3794             # str.dat block buffer (0x924 bytes)
TABLES = [(-24086, 4), (-24070, 14), (-24014, 4), (-23998, 11), (-23954, 10)]
PALSTRUCT = HEAP + 0x8000  # what A4-1268 points to: +48 -> +4 -> 32 colour words (the routine copies 14 of them)

class Stop(Exception): pass

def ctl_emu():
    e = Emu(); e.stub_libc()
    st = {'hn': 0, 'saved': {}, 'pg': None, 'keys': [], 'used': [], 'pics': [], 'calls': [], 'answer': None, 'polls': 0}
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
    def note(v):
        if v < 0 and st['used'] and st['used'][-1] < 0: st['used'][-1] += v
        else: st['used'].append(v)
    def take():
        if st['pg']: st['pics'].append(st['pg'].digest())
        if not st['keys']: st['keys'] = [[0x51, 0x0D][st['fb'] % 2]]; st['fb'] += 1    # out of script: a one-letter word and Enter
        v = st['keys'].pop(0)
        if v == 'ANSWER':                  # the timed prompt's word, read from where the routine left it (A4-23888: the synthetic word through the substitution)
            ans = [e.uc.mem_read(g(-23888) + i, 1)[0] for i in range(8)]
            st['keys'] = ans[1:] + [0x0D] + st['keys']; v = ans[0]
        note(v)
        if len(st['used']) > 400: raise Stop('runaway')
        return v
    def raw(e, sp):
        site = e.last_ret - CODE_BASE
        if site in POLL_SITES:
            st['polls'] += 1
            if st['polls'] > 20000: raise Stop('runaway')
            while st['keys'] and isinstance(st['keys'][0], int) and st['keys'][0] < 0:
                if st['keys'][0] == 0: st['keys'].pop(0); continue
                st['keys'][0] += 1
                if st['keys'][0] == 0: st['keys'].pop(0)
                note(-1)
                return 0
            if not st['keys'] and site == 0x14C24:   # out of script at the timed prompt: no key until the time runs out
                note(-1); return 0
            if not st['keys']: st['keys'] = [0x20]
            return take()
        while st['keys'] and isinstance(st['keys'][0], int) and st['keys'][0] < 0: st['keys'].pop(0)
        return take()
    e.stub(0x22586, 'raw', fn=raw, quiet=True)
    def log(name, n=0, f=None):
        def h(e, sp):
            args = [e.r16(sp + 2 * i) for i in range(n)]
            if f: args = f(e, sp)
            st['calls'].append([name, args])
        return h
    def load(e, sp):
        st['calls'].append(['load', [e.r32(sp) - CODE_BASE]]); st['hn'] += 1
        return 0x3C0000 + 0x100 * st['hn']
    e.stub(0x21F9E, 'load', fn=load, quiet=True)
    e.stub(0x21FDE, 'free', fn=log('free', f=lambda e, sp: [(e.r32(sp) - 0x3C0000) >> 8]), quiet=True)
    e.stub(0x2367C, 'blit', fn=log('blit', f=lambda e, sp: [e.r16(sp + 6), e.r16(sp + 8), e.r16(sp + 10)]), quiet=True)   # 0x13 (img.l, clip, x, y)
    e.stub(0x0339C, 'save', fn=log('save'), quiet=True)
    e.stub(0x06FB8, 'sound', fn=log('sound', 1), quiet=True)
    e.stub(0x01E74, 'panel1e74', fn=log('panel1e74'), quiet=True)
    e.stub(0x171AC, 'cleanup', fn=log('cleanup'), quiet=True)     # the end-of-script cleanup (redraws; harnessed with the services, rules10 `cleanup`)
    def save_under(e, sp):
        x0, y0, x1, y1 = (e.r16(sp + 2 + 2 * i) for i in range(4))
        st['hn'] += 1; h = 0x3E0000 + 0x40 * st['hn']
        if st['pg']: st['saved'][h] = st['pg'].save(1 if e.r32(g(-1148)) == RP1 else 0, x0, y0, x1, y1)
        st['calls'].append(['save', [x0, y0, x1, y1]])
        return h
    def put_back(e, sp):
        h = e.r32(sp + 2)
        if st['pg'] and h in st['saved']: st['pg'].restore(st['saved'].pop(h))
        st['calls'].append(['restore', []])
        return 0
    e.stub(0x2303A, 'saveu', fn=save_under, quiet=True)
    e.stub(0x231F6, 'restoreu', fn=put_back, quiet=True)
    e.stub(0x25526, 'availmem', fn=lambda e, sp: 0x80000, quiet=True)
    for off in (0x06798, 0x22958, 0x22B4A, 0x22B7A, 0x22E3A, 0x23ED2, 0x25470, 0x23EAA, 0x257A8, 0x25842):
        e.stub(off, 'q%x' % off, quiet=True)
    return e, st

def word(rnd, n, up=True): return bytes(rnd.choice(LETTERS[:26] if up else LETTERS) for _ in range(n))

def ctl_state(e, rnd):
    size = rnd.choice([1, 2, 3, 4, 5, 6, 6, 7, 8])
    idxs = setup_party(e, rnd, size); sb(e, -31065, size)
    for i in range(size):
        a = g(-10814) + 130 * idxs[i]
        for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .5 else rnd.choice([0, 1, 5, 20, 100, 255]))
        nm = word(rnd, rnd.randint(1, 10), False); e.uc.mem_write(a, nm + b'\0' * (11 - len(nm)))
        e.w8(a + 0x81, rnd.choice([0, 0x20, 0x28, 0x08, rnd.getrandbits(8)]))
        e.w32(a + 0x62, rnd.choice([0, 1000, 0xFFFFFF00, rnd.getrandbits(32), rnd.randint(0, 10**8)]))
    # the str.dat text tables (synthetic letters in the block buffer)
    p = g(STRBUF); end = p + 0x924
    for base, n in TABLES:
        for k in range(n):
            s = word(rnd, rnd.choice([0, 5, 20, 30, rnd.randint(1, 36)]), False)
            if rnd.random() < .3 and s: s = s[:len(s) // 2] + b' ' + s[len(s) // 2:]
            if p + len(s) + 1 > end: s = b''
            e.uc.mem_write(p, s + b'\0'); sl(e, base + 4 * k, p); p += len(s) + 1
    # the palette the routine copies (A4-1268 -> +48 -> +4)
    sl(e, -1268, PALSTRUCT); e.w32(PALSTRUCT + 48, PALSTRUCT + 0x100); e.w32(PALSTRUCT + 0x104, PALSTRUCT + 0x200)
    for i in range(32): e.w16(PALSTRUCT + 0x200 + 2 * i, rnd.getrandbits(12))
    for d in (-31088, -31086): sw(e, d, rnd.choice([0, 1, 9, 999, rnd.getrandbits(16)]))
    sb(e, -31154, rnd.choice([0, 1])); sb(e, -31148, rnd.randint(0, 4)); sb(e, -31218, rnd.randint(0, 59))
    sb(e, -31217, rnd.randint(0, 15)); sb(e, -31216, rnd.randint(0, 15)); sb(e, -31210, rnd.choice([0, 0, 1]))
    for d in (-22034, -22035, -22036, -22037): sb(e, d, rnd.choice([0xFF, rnd.randint(0, 59)]))
    for i in range(256): sb(e, -21946 + i, rnd.getrandbits(8)); sb(e, -21690 + i, rnd.getrandbits(8))
    sb(e, -31153, rnd.choice([0x4E, 0x45, 0x53, 0x57]))
    sb(e, -31056, rnd.choice([0, 0, 1, 4]))
    sw(e, -30644, rnd.randint(0, 7))
    return idxs

def ctl_keys(rnd, word_, ok):
    """the typed word (right, wrong, empty, case and rub-out variants), then the timed prompt (wrong lengths, wrong words, idle runs, the answer or a time out),
    then the closing animation's idle polls and a key"""
    ks = []
    if rnd.random() < .15: ks += [0x0D]                                   # an empty line: asked again
    w = list(word_.rstrip(b' '))
    if not ok:
        r = rnd.random()
        if r < .4: w = list(word(rnd, rnd.randint(1, 10)))
        elif r < .7 and len(w) > 1: w = w[:-1]
        else: w = w + [rnd.choice(LETTERS[:26])]
    if rnd.random() < .3: w = [c | 0x20 if 0x41 <= c <= 0x5A and rnd.random() < .5 else c for c in w]   # lower case: upper-cased by the routine
    if rnd.random() < .2 and w: w = w[:1] + [rnd.choice(LETTERS)] + [0x08] + w[1:]
    if rnd.random() < .1: ks += list(word(rnd, 3)) + [ESC]
    ks += w + [0x0D]
    fate = rnd.random()
    for _ in range(rnd.randint(0, 4)):
        r = rnd.random()
        if r < .3: ks += [-rnd.randint(1, 60)]
        elif r < .55: ks += list(word(rnd, rnd.choice([1, 3, 7, 9]))) + [0x0D]
        elif r < .8: ks += list(word(rnd, 8)) + [0x0D]
        elif r < .9: ks += [0x0D]
        else: ks += list(word(rnd, 4)) + [0x08, 0xF0] + list(word(rnd, 6)) + [ESC]
    if fate < .12: ks += [-13000]                                          # the time runs out
    else:
        if rnd.random() < .3: ks += [-rnd.randint(1, 200)]
        ks += ['ANSWER']
    ks += [-rnd.randint(0, 30), rnd.choice([0x20, 0x41, ESC])]
    return ks

def gen_ctlroom(n, rnd):
    e, st = ctl_emu(); out = []
    for i in range(n):
        seed = rnd.getrandbits(32)
        wl = rnd.randint(1, 10); word_ = word(rnd, wl) + b' ' * (10 - wl)
        answer = word(rnd, 8, rnd.random() < .7)
        ok = rnd.random() < .7
        ks = ctl_keys(rnd, word_, ok)
        def setup(e):
            e.reset(); e.heap = 0x400000
            e.uc.mem_write(CODE_BASE + WORD_AT, word_ + b'\0')
            e.uc.mem_write(CODE_BASE + ANSWER_AT, answer)
            setup_screen(e)
            ctl_state(e, rnd)
            sl(e, SEED, seed)
            st['keys'] = list(ks); st['used'] = []; st['pics'] = []; st['calls'] = []; st['fb'] = 0; st['polls'] = 0
            st['pg'] = MPages(e); st['hn'] = 0; st['saved'] = {}
        R = Rec(e); ext = {}
        def go():
            try: return e.call(CTL, (), max_insn=400_000_000)
            except Stop as s: ext['stop'] = str(s); return 0
            except RuntimeError as x:
                if isinstance(x.__context__, Stop): ext['stop'] = 'runaway'; return 0
                raise
        v = R.run(0, (), setup, call_fn=go)
        keep = lambda a: (DATA_BASE <= a < DATA_BASE + WIN and (a - A4V) not in TEXT_LAYER and not (WIN_POOLS[0] <= a - A4V < WIN_POOLS[1])
                          and (a - A4V) not in WIN_BYTES) or PALSTRUCT <= a < PALSTRUCT + 0x300
        for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
        v['wset'] = [a for a in v['wset'] if keep(a)]
        rec = {'seed': seed, 'word': list(word_), 'answer': list(answer), 'keys': list(st['used']), 'pics': list(st['pics']), 'rows': st['pg'].rows(),
               **v, 'calls': list(st['calls']), 'synthetic': True}
        if 'stop' in ext: rec['stop'] = ext['stop']
        out.append(rec)
        st['pg'] = None
    return out

# ---- the map loader ----------------------------------------------------------------------------------------------------------------------------------------------------
GOTO = 0x1B2A
ATTRIB = HEAP + 0x20000     # a synthetic attrib.dat image (60 x 64 B), resident (A4-31222)
RESMAP = HEAP + 0x30000     # a synthetic resident map (A4-4364), 0x10200 bytes so that a neighbour byte 0xFF (page 0xFE00) is inside
HANDLE = 0x3C0000           # image handles: HANDLE + 0x100 * k, logged as k

def goto_emu():
    e = Emu(); e.stub_libc()
    e.track_reads = True
    st = {'calls': [], 'hn': 0}
    def log(name, n=0, f=None, eff=None):
        def h(e, sp):
            args = [e.r16(sp + 2 * i) for i in range(n)]
            if f: args = f(e, sp)
            st['calls'].append([name, args])
            if eff: eff(e, sp)
        return h
    def load(e, sp):
        st['calls'].append(['load', [e.r32(sp) - CODE_BASE]]); st['hn'] += 1
        return HANDLE + 0x100 * st['hn']
    e.stub(0x21F9E, 'load', fn=load, quiet=True)
    e.stub(0x21FDE, 'free', fn=log('free', f=lambda e, sp: [(e.r32(sp) - HANDLE) >> 8]), quiet=True)
    def anim(e, sp):
        if e.r16(sp) == 0xFFFF: sl(e, -31230, 0)
    e.stub(0x03266, 'anim', fn=log('anim', 3, eff=anim), quiet=True)
    e.stub(0x05080, 'view', fn=log('view', 1), quiet=True)
    e.stub(0x054F2, 'msg', fn=log('msg', f=lambda e, sp: [e.r32(sp) - CODE_BASE]), quiet=True)
    e.stub(0x092F2, 'evrec', fn=log('evrec'), quiet=True)
    e.stub(0x060F4, 'frame', fn=log('frame'), quiet=True)
    e.stub(0x06150, 'lines', fn=log('lines'), quiet=True)
    # the status line and the two panels (drawing harnessed in pass 9) with their state writes as rules12.py has them
    def status(e, sp=None): e.w8(g(-31205), 0)
    def panel(mode):
        def f(e, sp):
            if e.r8(g(-31154)) != mode: status(e); e.w8(g(-31154), mode)
        return f
    e.stub(0x0560A, 'status', fn=log('status', eff=status), quiet=True)
    e.stub(0x05D54, 'panel0', fn=log('panel0', eff=panel(0)), quiet=True)
    e.stub(0x05E28, 'panel1', fn=log('panel1', eff=panel(1)), quiet=True)
    e.stub(0x02ECE, 'draw3d', fn=log('draw3d', f=lambda e, sp: [0]), quiet=True)
    e.stub(0x18870, 'draw3d', fn=log('draw3d', f=lambda e, sp: [1]), quiet=True)
    # text layer and drawing primitives: quiet (the frame's own routines are stubs above; what is left prints the dark message)
    for off in (0x218EA, 0x22108, 0x22376, 0x22088, 0x22076, 0x21B9A, 0x21C1E, 0x2206E, 0x220E2, 0x220BE, 0x042DC, 0x05312, 0x21EAE, 0x22B4A, 0x22E3A,
                0x22EAA, 0x21ED8, 0x21F5E, 0x22958, 0x23ED2, 0x22480, 0x2249C, 0x06798):
        e.stub(off, 'q%x' % off, quiet=True)
    return e, st

def goto_state(e, rnd):
    att = bytearray(rnd.getrandbits(8) for _ in range(60 * 64))
    for k in range(60):
        r = att[64 * k: 64 * k + 64]
        r[4] = (rnd.getrandbits(4) << 4) | rnd.choice([0, 0, 1, 9, 10, 11, 12, rnd.getrandbits(4)])
        for j in range(5, 9): r[j] = rnd.choice([0xFF, rnd.randint(0, 59)])
        att[64 * k: 64 * k + 64] = r
    e.uc.mem_write(ATTRIB, bytes(att)); sl(e, -31222, ATTRIB)
    pal = [rnd.getrandbits(8) for _ in range(6)]
    e.uc.mem_write(RESMAP, bytes(rnd.choice(pal) for _ in range(0x10200))); sl(e, -4364, RESMAP)   # few values: the committed subset stays small
    sb(e, -31218, rnd.choice([rnd.randint(0, 59), rnd.randint(0, 59), 5, 41, 23]))
    sb(e, -31206, rnd.choice([e.r8(g(-31218)), 0xFF, rnd.randint(0, 59)]))
    sb(e, -31203, rnd.randint(0, 7)); sb(e, -31202, rnd.choice([0, 1])); sb(e, -31207, rnd.choice([0, 0, 1]))
    sb(e, -31314, rnd.choice([15, 15, 1, rnd.getrandbits(8)])); sb(e, -31154, rnd.choice([0, 1]))
    sb(e, -30304, rnd.choice([0xFF, 9, 10, 11, 12, rnd.getrandbits(4)]))
    for d in (-31246, -31250, -31254, -31238, -31262, -31266, -31258, -31242):
        sl(e, d, rnd.choice([0, 0, HANDLE + 0x100 * rnd.randint(40, 90)]))
    sb(e, -31153, rnd.choice([0x4E, 0x45, 0x53, 0x57])); sb(e, -21975, rnd.choice([0, 2, 4, 6]))
    for k in range(rnd.randint(1, 8)):
        pass
    size = rnd.choice([1, 2, 4, 6, 8])
    idxs = setup_party(e, rnd, size); sb(e, -31065, size)
    for i in idxs:
        a = g(-10814) + 130 * i
        for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .3 else rnd.choice([0, 1, 3, 0x30, 0x33]))
    sb(e, -31147, rnd.choice([0, 0, 5])); sb(e, -22016, rnd.getrandbits(8))
    sb(e, -31056, rnd.choice([0, 4, 7])); sb(e, -31058, 0); sw(e, -31046, rnd.choice([0, 1, 2])); sw(e, -31060, rnd.getrandbits(16))
    sl(e, -31230, rnd.choice([0, rnd.getrandbits(32)])); sw(e, -31200, rnd.getrandbits(16))
    for k in range(16): sw(e, -30190 + 2 * k, rnd.getrandbits(16))

def gen_goto(n, rnd, retail=False):
    att = open(os.path.join(REPO, 'data', 'mm2', 'amiga', 'data', 'attrib.dat'), 'rb').read() if retail else None
    e, st = goto_emu(); out = []
    for i in range(n):
        seed = rnd.getrandbits(32)
        scr = rnd.choice([rnd.randint(0, 59), rnd.randint(0, 59), 5, 33, 41, 44, 23, 0])
        x, y = (0xFF, 0xFF) if rnd.random() < .4 else (rnd.randint(0, 15), rnd.randint(0, 15))
        def setup(e):
            e.reset(); e.heap = 0x400000
            goto_state(e, rnd)
            if att: e.uc.mem_write(ATTRIB, att[:60 * 64])     # the user's attrib.dat (generated/ only, never committed)
            if rnd.random() < .3: sb(e, -31218, scr)
            sl(e, SEED, seed)
            st['calls'] = []; st['hn'] = 0
        R = Rec(e)
        v = R.run(GOTO, (scr, x, y), setup, max_insn=5_000_000)
        keep = lambda a: (DATA_BASE <= a < DATA_BASE + WIN and (a - A4V) not in TEXT_LAYER) or ATTRIB <= a < ATTRIB + 60 * 64 or RESMAP <= a < RESMAP + 0x10200
        for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
        v['wset'] = [a for a in v['wset'] if keep(a)]
        out.append({'seed': seed, 'args': [scr, x, y], **v, 'calls': list(st['calls']), 'synthetic': not retail})
    return out

UNITS15 = {'ctlroom': gen_ctlroom, 'mlgoto': gen_goto, 'mlgotoretail': lambda n, rnd: gen_goto(n, rnd, True)}
rules.UNITS.update(UNITS15)
if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'subset':
        # subset SRC DST --n N: synthetic vectors only, one of each ending / host-call sequence first, then evenly spaced (committed under vectors/)
        import gzip
        src, dst, n = sys.argv[2], sys.argv[3], int(sys.argv[sys.argv.index('--n') + 1])
        V = [v for v in json.load(open(src)) if v.get('synthetic')]
        A = A4V
        def typed(v):   # the control room: was the first line typed the word (upper-cased)? (with no member's bit it is refused: the party-bit null control needs one)
            k = [c for c in v.get('keys', []) if c >= 0]
            line = bytes(c & 0xff for c in k[:k.index(13)]) if 13 in k else b''
            return 'word' in v and 13 in k and line.upper()[:10].ljust(10) == bytes(v['word'][:10])
        kind = lambda v: (v['fin'].get(str(A - 31210)), tuple(c[0] for c in v['calls']), typed(v))
        seen, pick = set(), []
        for i, v in enumerate(V):
            if kind(v) not in seen and len(pick) < n: seen.add(kind(v)); pick.append(i)
        step = max(1, len(V) // max(1, n - len(pick)))
        for i in range(0, len(V), step):
            if len(pick) >= n: break
            if i not in pick: pick.append(i)
        with gzip.open(dst, 'wt') as f: json.dump([V[i] for i in sorted(pick)], f)
        print(len(pick), 'kept of', len(V))
    elif len(sys.argv) > 1 and sys.argv[1] == 'try':
        import collections, time
        t = time.time()
        r = gen_ctlroom(int(sys.argv[2]), random.Random(int(sys.argv[3]) if len(sys.argv) > 3 else 5))
        print(time.time() - t, 's')
        print(collections.Counter((v.get('stop'), v['fin'].get(str(g(-31210)))) for v in r))
        print(collections.Counter(tuple(c[0] for c in v['calls']) for v in r).most_common(12))
    else: rules.main()
