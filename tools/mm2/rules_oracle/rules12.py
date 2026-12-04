#!/usr/bin/env python3
"""MM2 rules vector generators, pass 11: the main loop and the world round (game-rules section 20).
Usage as rules.py:  rules12.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

The explore-mode main loop CODE+0xF1C is run WHOLE from its key read (LAB_010F, CODE+0x1288) with a scripted key stream, through as many turns of the
loop as the script has keys, and stopped at the first key read the script cannot answer: every key's dispatch (steps, turns, the other commands), the
step handler with its passability test and the per-step tick, the redraw bookkeeping, the wandering-encounter roll, the overland water hazard, the event
re-run and the found-item check of the loop's head all run for real.  The routines that are their own screens are logged host calls here and units of
their own below (the rest command, the search / chest screen); the battle routine CODE+0x51C2, the event interpreter CODE+0x175E2 (harnessed in pass 7),
the map loader CODE+0x1B2A and the other commands' routines are logged host calls.  Text, windows and the view drawing are quiet.

Units (CODE offsets of the root hunk):
  mlpass    0x9424  passability of the step ahead (indoor wall code, overland terrain classes with the mountaineering / pathfinding / walk-on-water rules)
  mlcells   0x19D6  the view-cell refresh (three rows of four visual bytes around the party, across the neighbour pages, and the collision byte)
  mlpages   0x2546  the page cache: the screen's collision and visual pages and the four neighbours' visual pages from the resident map
  mlrest    0x19E20 the rest command whole (the no-rest square, Y / N, the hirelings' pay, the ambush roll, the rest itself with the clock and the era return)
  mlchest   0x4800  search: nothing found, or the chest screen CODE+0x1B19C (trap level, open / disarm / detect / leave, the trap, the hand-over of the found
                    gold, gems and items) or the found-item hand-over
  mainloop  0x1288  the main loop from its key read, K keys
"""
import json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules
from rules import *
from emu import Emu, A4V, HEAP, REPO, CODE_BASE, STACK_TOP
from harness import Rec
from unicorn import UcError
from unicorn.m68k_const import *

# the view / text layer (quiet): windows, text, numbers, the frame, status, party lines, panels, page copies, blits, the indoor / outdoor view drawing
QUIET12 = (0x218EA, 0x22108, 0x22376, 0x22088, 0x22076, 0x21B9A, 0x21C1E, 0x2206E, 0x220E2, 0x220BE, 0x042DC, 0x043A8, 0x05312, 0x054F2, 0x21EAE,
           0x06D86, 0x044E0, 0x22B4A, 0x04032, 0x04088, 0x0425A, 0x06150, 0x060F4, 0x22E3A, 0x22EAA, 0x21ED8, 0x21F5E, 0x05080, 0x01E74,
           0x02ECE, 0x18870, 0x22958, 0x23ED2, 0x06DA6, 0x22480, 0x2249C, 0x05030, 0x03266, 0x06798)   # 0x6798: the timed wait (polls keys; UI)
WINPTR = 0x3E8000

def ml_emu(extra_logged=(), fallback=None):
    e = Emu(); R = Rec(e)
    e.track_reads = True
    for off in QUIET12: e.stub(off, 'q%x' % off, nargs=0, quiet=True)
    e.stub(0x21624, 'win', nargs=0, quiet=True, fn=lambda e, sp: WINPTR)
    # the status line and the two right panels are drawing (harnessed as pictures in pass 9, `uiscreen`); their state writes, as that unit verified:
    # CODE+0x560A clears A4-31205; the options panel CODE+0x5D54 redraws the status line and sets the mode A4-31154 = 0 when it was not 0,
    # the protection panel CODE+0x5E28 the same with mode 1
    def status(e, sp=None): e.w8(g(-31205), 0)
    def panel(mode):
        def f(e, sp):
            if e.r8(g(-31154)) != mode: status(e); e.w8(g(-31154), mode)
        return f
    e.stub(0x0560A, 'status', nargs=0, quiet=True, fn=status)
    e.stub(0x05D54, 'options', nargs=0, quiet=True, fn=panel(0))
    e.stub(0x05E28, 'protection', nargs=0, quiet=True, fn=panel(1))
    st = {'keys': [], 'used': [], 'stop': False, 'fb': 0}
    def key(e, sp):
        if not st['keys']:
            if fallback:
                v = fallback[st['fb'] % len(fallback)]; st['fb'] += 1; st['used'].append(v); return v
            st['stop'] = True; e.uc.emu_stop(); return 0
        v = st['keys'].pop(0); st['used'].append(v); return v
    for off in (0x097A2, 0x1E9CE, 0x22586, 0x03E02): e.stub(off, 'key', nargs=0, quiet=True, fn=key)
    def keyrange(e, sp):          # CODE+0x42AA(lo, hi): a key in lo..hi (or Esc); the scripts hold only such keys
        return key(e, sp)
    e.stub(0x042AA, 'key', nargs=0, quiet=True, fn=keyrange)
    e.stub(0x0428A, 'waitkey', nargs=0, quiet=True)   # CODE+0x428A(k): waits for k (no key of the script)
    def toupper(e, sp):
        c = e.r16(sp) & 0xff
        return c - 32 if 0x61 <= c <= 0x7a else c
    e.stub(0x2408E, 'toupper', quiet=True, fn=toupper)
    e.stub(0x06FB8, 'sound', nargs=1)
    e.stub(0x01B2A, 'goto', nargs=3)
    e.stub(0x0316E, 'pic', nargs=1)
    def battle_args(e):
        return [e.r8(g(-4574) + k) for k in range(11)] + [e.r8(g(-30654)), e.r8(g(-31083))]
    e.stub(0x051C2, 'battle', nargs=0, argfn=battle_args)
    for off, name, n in extra_logged: e.stub(off, name, nargs=n)
    return e, R, st

def run_loop(e, st, start, frame, max_insn):
    """run from `start` on a fake frame of the main loop until the key stub stops the emulation (script exhausted)"""
    uc = e.uc
    a5 = STACK_TOP - 0x1000
    uc.mem_write(a5 - 0x200, bytes(0x300))
    for off, (val, sz) in frame.items():
        uc.mem_write(a5 + off, struct.pack('>H' if sz == 2 else '>B', val & (0xffff if sz == 2 else 0xff)))
    uc.reg_write(UC_M68K_REG_A5, a5); uc.reg_write(UC_M68K_REG_A7, a5 - 0x200); uc.reg_write(UC_M68K_REG_A4, A4V)
    for r in (UC_M68K_REG_D0, UC_M68K_REG_D1, UC_M68K_REG_D2, UC_M68K_REG_D3, UC_M68K_REG_A0, UC_M68K_REG_A1, UC_M68K_REG_A2):
        uc.reg_write(r, 0)
    try:
        uc.emu_start(CODE_BASE + start, 0, count=max_insn)
    except UcError as ex:
        raise RuntimeError(f'{ex} pc=CODE+{uc.reg_read(UC_M68K_REG_PC) - CODE_BASE:#x}')
    if not st['stop']: raise RuntimeError('loop did not stop at a key read (insn cap)')
    return 0

FACE = {'N': (0xC0, 6), 'E': (0x30, 4), 'S': (0x0C, 2), 'W': (0x03, 0)}

def world_state(e, rnd, outdoor=None):
    """a random but coherent explore state: party, position, facing, pages, the attrib record's bytes, protections, flags"""
    size = rnd.choice([1, 2, 3, 4, 5, 6, 6])
    setup_party(e, rnd, size)
    for k in range(size):
        if rnd.random() < .15: sw(e, -31082 + 2 * k, rnd.randint(24, 47))
        a = g(-10814) + 130 * e.r16(g(-31082) + 2 * k)
        for q in range(130): e.w8(a + q, rnd.getrandbits(8) if rnd.random() < .4 else rnd.choice([0, 1, 5, 20]))
        e.w8(a + 38, rnd.choice([0, 0, 0, 0, 0, 1, 4, 0x10, 0x20, 0x40, 0x80, 0x81, rnd.getrandbits(8)]))
        e.w8(a + 0x50, rnd.choice([0, 0xB0, 0x0B, 0xBD, 0xDB, 0x0D, 0xD0, 0x3C, 0x03, 0x0C, 0xC0, rnd.getrandbits(8)]))
        e.w32(a + 0x66, rnd.choice([0, 5, 100, 5000, rnd.getrandbits(32), rnd.randint(0, 3000)]))
        e.w8(a + 37, rnd.choice([0, 0, 1, 5, 40, rnd.getrandbits(8)]))
    if not any(e.r8(g(-10814) + 130 * e.r16(g(-31082) + 2 * k) + 38) & 0xE0 == 0 for k in range(size)):
        e.w8(g(-10814) + 130 * e.r16(g(-31082)) + 38, 0)
    od = rnd.choice([0, 0, 1, 1, 1]) if outdoor is None else outdoor
    sb(e, -31202, od)
    sb(e, -31218, rnd.randint(0, 59))
    f = rnd.choice('NESW'); sb(e, -31153, ord(f)); sb(e, -21976, FACE[f][0]); sb(e, -21975, FACE[f][1])
    sb(e, -31217, rnd.choice([0, 15, rnd.randint(0, 15), rnd.randint(0, 15)])); sb(e, -31216, rnd.choice([0, 15, rnd.randint(0, 15), rnd.randint(0, 15)]))
    for base in (-21946, -21690, -20922, -20666, -21434, -21178):
        for i in range(256):
            if base == -21690:
                v = rnd.choice([0, 0, 0, rnd.getrandbits(8) & 0x7F, rnd.getrandbits(8) & 0x55, rnd.getrandbits(8)])
            else:
                v = rnd.choice([0, rnd.getrandbits(8), rnd.randint(0, 31), rnd.getrandbits(8) & 0xE4 | 4])
            e.w8(g(base) + i, v)
    p = g(-21690) + e.r8(g(-31216)) * 16 + e.r8(g(-31217))
    sb(e, -21974, e.r8(p))
    for i in range(12): sb(e, -21972 + i, rnd.getrandbits(8))
    sb(e, -22033, rnd.choice([1, 1, 2, 3, 5, 10, 20, 50, 255, rnd.randint(1, 255)]))
    for d in (-22034, -22035, -22036, -22037): sb(e, d, rnd.choice([0xFF, rnd.randint(0, 59), rnd.randint(0, 59)]))
    sb(e, -22028, rnd.getrandbits(8))
    sb(e, -30304, rnd.choice([10, 10, rnd.randint(0, 12), 0xFF]))
    for d in (-31142, -31143, -31144): sb(e, d, rnd.choice([0, 0, 0, 1, rnd.getrandbits(8)]))
    for d in (-31135, -31136): sb(e, d, rnd.choice([0, 0, 1, 2, rnd.getrandbits(8)]))
    sb(e, -31147, rnd.choice([0, 0, 1, rnd.getrandbits(8)])); sb(e, -22016, rnd.choice([0, 0, 0x80, rnd.getrandbits(8)]))
    sb(e, -31154, rnd.choice([0, 1, 1, 2])); sb(e, -31205, rnd.choice([0, 1])); sb(e, -31056, rnd.choice([0, 0, 0, 1, 4, 7]))
    sb(e, -31058, rnd.choice([0, 1])); sb(e, -31052, rnd.choice([0, 0, 0xFE, 0xFF, rnd.getrandbits(8)])); sb(e, -31204, rnd.choice([0, 1, 2]))
    sw(e, -20302, rnd.choice([0, 0, 1])); sb(e, -30653, rnd.choice([0, 0, 1])); sw(e, -29752, rnd.choice([0, 1]))
    sw(e, -31158, rnd.choice([9, 9, rnd.randint(0, 9)])); sw(e, -31156, rnd.choice([0, 200, 255, rnd.randint(0, 255)]))
    for i in range(10): sw(e, -31198 + 2 * i, rnd.choice([1, 180, rnd.randint(1, 180)])); sw(e, -31178 + 2 * i, rnd.randint(0, 999))
    sb(e, -31084, rnd.choice([0, 0, 1])); sb(e, -31203, rnd.randint(0, 6))   # 7 and up: the chest picture is an uninitialised local in the game
    for i in range(3):
        sb(e, -16156 + i, rnd.choice([0, 0, rnd.randint(1, 255)])); sb(e, -16153 + i, rnd.choice([0, rnd.getrandbits(8)])); sb(e, -16150 + i, rnd.choice([0, rnd.getrandbits(8)]))
    sl(e, -16144, rnd.choice([0, 0, rnd.randint(1, 5000), rnd.getrandbits(32)])); sw(e, -16146, rnd.choice([0, 0, rnd.randint(1, 100)]))
    return size

# ---- small units ------------------------------------------------------------------------------------------------------------------------------------------------------------
def gen_pass(n, rnd):
    e, R, st = ml_emu(); out = []
    for i in range(n):
        def setup(e):
            world_state(e, rnd)
            sb(e, -21974, rnd.choice([0, rnd.getrandbits(8), 0x55, 0xFF, rnd.getrandbits(8) & 0x55]))
            for k in range(2): sb(e, -21972 + k, rnd.choice([rnd.getrandbits(8), rnd.randint(0, 31), rnd.getrandbits(8) & 0x1F | 0x40]))
        out.append({**R.run(0x9424, (), setup), 'synthetic': True})
    return out

def gen_cells(n, rnd):
    e, R, st = ml_emu(); out = []
    for i in range(n):
        def setup(e):
            world_state(e, rnd)
        out.append({**R.run(0x19D6, (), setup), 'synthetic': True})
    return out

MAPBUF = HEAP + 0x1000
def gen_pages(n, rnd):
    e, R, st = ml_emu(); out = []
    for i in range(n):
        def setup(e):
            world_state(e, rnd)
            e.uc.mem_write(MAPBUF, bytes(rnd.getrandbits(8) for _ in range(60 * 512)))
            sl(e, -4364, MAPBUF)
            sb(e, -31206, rnd.choice([e.r8(g(-31218)), rnd.randint(0, 59), 0xFF]))
            for d in (-22034, -22035, -22036, -22037): sb(e, d, rnd.randint(0, 59))
        out.append({**R.run(0x2546, (), setup), 'synthetic': True})
    return out

# ---- whole screens with keys ------------------------------------------------------------------------------------------------------------------------------------------------
def tweak_rest(e, rnd):
    if rnd.random() < .8: sb(e, -21974, e.r8(g(-21974)) & 0xF7)
    if rnd.random() < .5:   # hirelings that cost little, so the pay goes through
        for k in range(e.r16(g(-31066))):
            if e.r16(g(-31082) + 2 * k) >= 24: e.w32(g(-10814) + 130 * e.r16(g(-31082) + 2 * k) + 0x66, rnd.randint(0, 50))

def tweak_chest(e, rnd):
    if rnd.random() < .6: sb(e, -31052, 0)
    if rnd.random() < .7: sb(e, -16156, rnd.randint(1, 255))

def gen_screen(entry, keysfn, fallback, tweak=None):
    def gen(n, rnd):
        e, R, st = ml_emu((), fallback); out = []
        i = 0
        while len(out) < n:
            i += 1
            seed = rnd.getrandbits(32); ks = []
            def setup(e):
                sl(e, SEED, seed)
                world_state(e, rnd)
                if tweak: tweak(e, rnd)
                ks[:] = keysfn(rnd)
                st['keys'] = list(ks); st['used'] = []; st['stop'] = False; st['fb'] = 0
            try:
                v = R.run(0, (), setup, call_fn=lambda: e.call(entry, (), max_insn=20_000_000))
            except RuntimeError:
                continue
            out.append({'seed': seed, 'keys': list(st['used']), 'stopped': st['stop'], **v, 'synthetic': True})
        return out
    return gen

def rest_keys(rnd):
    return rnd.choice([[0x59], [0x59], [0x79], [0x4E], [0x41, 0x59], [0x31, 0x6E], [0x59, 0x20]]) + [0x20] * rnd.randint(0, 2)

def chest_keys(rnd):
    ks = []
    for _ in range(rnd.randint(1, 5)):
        k = rnd.choice([0x31, 0x31, 0x32, 0x32, 0x33, 0x34])
        ks.append(k)
        if k in (0x31, 0x32): ks.append(rnd.choice([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x1B, 0x31]))
    return ks + [0x34] + [0x20, 0x20]

# ---- the main loop ----------------------------------------------------------------------------------------------------------------------------------------------------------
LOGGED_ML = ((0x175E2, 'events', 0), (0x05376, 'gameover', 0), (0x19E20, 'rest', 0), (0x04800, 'search', 0), (0x09B48, 'bash', 0), (0x20CA2, 'unlock', 0),
             (0x13CCE, 'controls', 0), (0x141F4, 'dismiss', 0), (0x20F58, 'exchange', 0), (0x0223A, 'mkey', 0), (0x0907A, 'view', 1))
KEYS_ML = [0xF2, 0xF2, 0xF2, 0xF2, 0xF3, 0xF0, 0xF1, 0xF0, 0xF1, 0x52, 0x72, 0x53, 0x73, 0x42, 0x55, 0x43, 0x44, 0x45, 0x4D, 0x4F, 0x50, 0x51,
           0x31, 0x32, 0x36, 0x38, 0x39, 0x58, 0x20, 0x5A]

def gen_mainloop(n, rnd):
    e, R, st = ml_emu(LOGGED_ML); out = []
    while len(out) < n:
        seed = rnd.getrandbits(32); ks = []
        def setup(e):
            sl(e, SEED, seed)
            world_state(e, rnd)
            ks[:] = [rnd.choice(KEYS_ML) for _ in range(rnd.randint(1, 12))]
            st['keys'] = list(ks); st['used'] = []; st['stop'] = False
        try:
            v = R.run(0, (), setup, call_fn=lambda: run_loop(e, st, 0x1288, {-2: (0, 2), -4: (1, 2), -6: (0, 2)}, 3_000_000))
        except RuntimeError:
            continue
        out.append({'seed': seed, 'keys': list(st['used']), **v, 'synthetic': True})
    return out

def rare_tags(v):
    """the branches a committed subset must keep (the first few vectors of each are flagged `keep`)"""
    t = set()
    if 'ret' in v and v['ret'] in (1, 2, 5, 6) and not v.get('keys'): t.add('ret%d' % v['ret'])
    for c in v.get('calls', []):
        if c[0] in ('battle', 'goto', 'events', 'search', 'rest', 'pic', 'gameover'): t.add(c[0])
        if c[0] == 'sound' and c[1] == [1]: t.add('trap')
    return t

def with_keep(gen):
    def g2(n, rnd):
        out = gen(n, rnd); seen = {}
        for v in out:
            for t in rare_tags(v):
                if seen.get(t, 0) < 3: seen[t] = seen.get(t, 0) + 1; v['keep'] = True
        return out
    return g2

UNITS12 = {'mlpass': gen_pass, 'mlcells': gen_cells, 'mlpages': gen_pages,
           'mlrest': gen_screen(0x19E20, rest_keys, [0x4E, 0x20], tweak_rest), 'mlchest': gen_screen(0x04800, chest_keys, [0x34, 0x1B, 0x20], tweak_chest), 'mainloop': gen_mainloop}
UNITS12 = {k: with_keep(v) for k, v in UNITS12.items()}
rules.UNITS.update(UNITS12)
if __name__ == '__main__': rules.main()
