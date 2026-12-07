#!/usr/bin/env python3
"""MM2 rules vector generators, pass 15: the town services' screens (game-rules section 24).
Usage as rules.py:  rules17.py UNIT OUT.json [--n N]   (`subset` below).  Units merge into rules.UNITS.

Passes 8 and 12 (rules9.py, rules14.py) ran every service of event opcode 0x0E whole with a scripted key stream but with the text layer quiet: the ports
reproduced the state, not the screen.  Here the same routines run whole again with NOTHING of the game quiet but the operating system: the text layer, the
windows, the services' text setup CODE+0x1E8B0 with the str.dat text blocks CODE+0x9666 / 0x976E (the file read is the libc stub, answered from a synthetic
str.dat), the character sheet, the right panel, the number and box routines all run, and the screen is recorded the way passes 9-14 did (rules10.py /
rules11.py / rules13.py): the graphics.library glue (Move, Draw, Text, SetAPen, SetBPen, SetDrMd) and BltBitMap keep the 40 x 24 cell picture of the two
drawing pages, the pop-up windows' save-under is a copy of the covered cells, and the visible page is hashed at every key the routine waits on (`pics`) and at
the end (`rows`, `rows1`).

The remake runs these routines on its own 68000 interpreter (`tools/mm2/m68k.ts`, `cpu.ts`) with the same host stubs; the vectors are its strict test: every
byte read before written is in `init`, every byte written in `wpre` / `fin` / `wset` (nothing is filtered: the text layer's own bytes are part of the routine).

Host stubs (as rules14): the key readers CODE+0x97A2 / 0x1E9CE / 0x22586 / 0x3D8C answer from the script (`keys` = the keys consumed); the typed number
CODE+0x3EE0 from a second script (`nums`); the battle CODE+0x51C2 writes the scripted outcome to A4-30653 (`vict`); logged: the map loader `goto`, `sound`,
`battle`, `control` CODE+0x14EA4, the roster save CODE+0x339C, the roster screen CODE+0x1A1F8, picture blits (driver command 0x13, CODE+0x2367C), save-under
and restore.  OS-level quiet stubs: timed waits, input flush, palette and screen calls.  Inputs are synthetic only (party records, items, monsters, str.dat:
random letters); the executable's own strings are part of the hashes, never stored.

Units: `pic<service>` for every service of rules9 / rules14 (`picinn` ... `picshop`, `pictavern` ... `picquest`).
"""
import json, os, random, struct, sys, gzip
sys.path.insert(0, os.path.dirname(__file__))
import rules, rules9, rules10, rules11, rules14
from rules import *
from emu import Emu, A4V, HEAP, CODE_BASE, DATA_BASE, WIN
from harness import Rec
from rules11 import setup_screen, ESC, LETTERS
from rules13 import MPages
from unicorn import UC_HOOK_CODE

ENTRY = {**{'pic' + k[3:]: v for k, v in rules9.SERVICES.items()}, **{'pic' + k[3:]: v for k, v in rules14.ENTRY.items()}}
KEY_READERS = (0x097A2, 0x1E9CE, 0x22586, 0x03D8C)
OS_QUIET = (0x132E6, 0x06798, 0x22958, 0x22B4A, 0x22B7A, 0x22E3A, 0x23ED2, 0x25470, 0x23EAA, 0x257A8, 0x25842)
STRDAT_LEN = 0x6000
FALLBACK = [0x1B, 0x4E, 0x20, 0x31]

class Stop(Exception): pass

class SPages(MPages):
    def scroll(self, rp, dx, dy, x0, y0, x1, y1):
        """graphics ScrollRaster(rp, dx, dy, xmin, ymin, xmax, ymax) (the text window's scroll, driver CODE+0x232D8): the cells whose top-left pixel lies in the
        rectangle move by (-dx, -dy) / 8 cells inside it; the cells left behind are blank in the rastport's background pen"""
        s = self.s(rp); cells = self.cells[self.page(rp)]
        dx = dx - (1 << 32) if dx & 0x80000000 else dx; dy = dy - (1 << 32) if dy & 0x80000000 else dy
        inside = lambda r, c: x0 <= 8 * c <= x1 and y0 <= 8 * r + 8 <= y1
        snap = [row[:] for row in cells]
        for r in range(24):
            for c in range(40):
                if not inside(r, c): continue
                sr, sc = r + dy // 8, c + dx // 8
                cells[r][c] = snap[sr][sc] if 0 <= sr < 24 and 0 <= sc < 40 and inside(sr, sc) else (0x20, s['b'], s['b'], 1)

def lcg(seed):
    x = seed & 0xFFFFFFFF
    while True:
        x = (x * 1103515245 + 12345) & 0x7FFFFFFF
        yield x >> 8

def synth_strdat(seed, n=STRDAT_LEN):
    """a synthetic str.dat: runs of letters and blanks with a NUL every few to thirty bytes, an occasional line break, stored as the file stores them (byte - 0x1C;
    a NUL as 0x01). The test builds the same bytes from the seed."""
    g_ = lcg(seed ^ 0x5A5A5A5A); out = bytearray()
    while len(out) < n:
        k = next(g_) % 30 + 1
        for _ in range(k):
            r = next(g_) % 16
            ch = 0x20 if r == 0 else 0x0A if r == 1 else LETTERS[next(g_) % 52]
            out.append((ch - 0x1C) & 0xFF)
        out.append(0x01)
    return bytes(out[:n])

def start_cells(seed):
    """the synthetic screen under the service (rules16 start_cells)"""
    g_ = lcg(seed); out = {}
    for pg in (0, 1):
        for r in range(24):
            for c in range(40):
                if next(g_) % 10 < 3: out[(pg, r, c)] = (LETTERS[next(g_) % 52], next(g_) % 32, 0, 1)
    return out

_PRISTINE = {}
def hard_reset(e):
    """e.reset() restores the A4 window only; a routine that writes through a garbage pointer (into its own code, low memory) would leave that to the next
    vector.  Here everything outside the A4 window is put back too: the code and overlay hunks re-written, the rest zero (as the oracle's fresh map)"""
    if not _PRISTINE:
        _PRISTINE['code'] = bytes(e.uc.mem_read(CODE_BASE, 0x2593C)); _PRISTINE['ovl'] = bytes(e.uc.mem_read(0x300000, 0xF2E * 4))
    z = bytes(0x100000)
    for lo, hi in ((0, CODE_BASE), (CODE_BASE + 0x2593C, DATA_BASE), (DATA_BASE + WIN, 0x300000), (0x300000 + 0xF2E * 4, 0x3E0000), (0x400000, 0x800000)):
        a = lo
        while a < hi: n = min(hi - a, len(z)); e.uc.mem_write(a, z[:n]); a += n
    e.uc.mem_write(CODE_BASE, _PRISTINE['code']); e.uc.mem_write(0x300000, _PRISTINE['ovl'])
    e.uc.mem_write(0x3FFF00, b'\x4e\x75')
    e.reset()

def pic_emu(trace=False, real_num=False):
    """real_num: the typed-number reader CODE+0x3EE0 runs as the game's code (rules19.py), its key reader CODE+0x3D8C answering from the key script"""
    e = Emu(); e.stub_libc()
    e.track_reads = True
    st = {'hn': 0, 'saved': {}, 'pg': None, 'keys': [], 'used': [], 'pics': [], 'calls': [], 'fb': 0, 'nums': [], 'nused': [], 'vict': [], 'vused': []}
    def gfx(name):
        def f(e, sp):
            a = [e.r32(sp + 4 * i) for i in range(3)]
            if name == 'Text': a = [a[0], bytes(e.r8(a[1] + i) for i in range(a[2] & 0xFFFF)), a[2]]
            if st['pg']: st['pg'].call(name, a)
        return f
    for off, name in rules10.GFX.items(): e.stub(off, name, fn=gfx(name), quiet=True)
    def blt(e, sp):
        a = [e.r32(sp + 4 * i) for i in range(8)]
        if st['pg']: st['pg'].blit(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7])
    e.stub(0x25728, 'blt', fn=blt, quiet=True)
    def scr(e, sp):
        a = [e.r32(sp + 4 * i) for i in range(7)]
        if st['pg']: st['pg'].scroll(*a)
    e.stub(0x257CC, 'scroll', fn=scr, quiet=True)
    def take(e, sp):
        if st['pg']: st['pics'].append(st['pg'].digest())
        if st['keys']: v = st['keys'].pop(0)
        else: v = FALLBACK[st['fb'] % len(FALLBACK)]; st['fb'] += 1
        st['used'].append(v)
        if len(st['used']) > 300: raise Stop('runaway')
        return v
    for off in KEY_READERS: e.stub(off, 'key', fn=take, quiet=True)
    def num(e, sp):
        v = st['nums'].pop(0) if st['nums'] else 0
        st['nused'].append(v); return v
    if not real_num: e.stub(0x03EE0, 'num', fn=num, quiet=True)
    def log(name, n=0):
        def h(e, sp): st['calls'].append([name, [e.r16(sp + 2 * i) for i in range(n)]])
        return h
    e.stub(0x01B2A, 'goto', fn=log('goto', 3), quiet=True)
    e.stub(0x06FB8, 'sound', fn=log('sound', 1), quiet=True)
    e.stub(0x14EA4, 'control', fn=log('control'), quiet=True)
    e.stub(0x0339C, 'rsave', fn=log('rsave'), quiet=True)
    e.stub(0x1A1F8, 'roster', fn=log('roster'), quiet=True)
    def blit(e, sp):
        st['calls'].append(['blit', [e.r16(sp + 4), e.r16(sp + 6), e.r16(sp + 8)]])
        if 'blits' in st: st['blits'].append([e.r32(sp + 2), e.r16(sp + 6), e.r16(sp + 8), e.r16(sp + 10)])   # rules18: the whole frame (handle, clip, x, y)
    e.stub(0x2367C, 'blit', fn=blit, quiet=True)
    def battle(e, sp):
        st['calls'].append(['battle', [e.r8(g(-4574) + k) for k in range(11)] + [e.r8(g(-30654)), e.r8(g(-31083))]])
        v = st['vict'].pop(0) if st['vict'] else 0
        st['vused'].append(v)
        e.w8(g(-30653), v)
    e.stub(0x051C2, 'battle', fn=battle, quiet=True)
    def save_under(e, sp):
        x0, y0, x1, y1 = (e.r16(sp + 2 + 2 * i) for i in range(4))
        st['hn'] += 1; h = 0x3E0000 + 0x40 * st['hn']
        if st['pg']: st['saved'][h] = st['pg'].save(1 if e.r32(g(-1148)) == rules11.RP1 else 0, x0, y0, x1, y1)
        st['calls'].append(['save', [x0, y0, x1, y1]])
        return h
    def put_back(e, sp):
        h = e.r32(sp + 2)
        if st['pg'] and h in st['saved']: st['pg'].restore(st['saved'].pop(h))
        st['calls'].append(['restore', []])
        return 0
    e.stub(0x2303A, 'save', fn=save_under, quiet=True)
    e.stub(0x231F6, 'restore', fn=put_back, quiet=True)
    e.stub(0x25526, 'availmem', fn=lambda e, sp: 0x80000, quiet=True)
    for off in OS_QUIET: e.stub(off, 'q%x' % off, quiet=True)
    # Unicorn aborts translating the BSET #1,-31056(A4) right after the LINK at CODE+0x14572 (service 204, rules14): executed here instead
    from unicorn.m68k_const import UC_M68K_REG_PC
    def bset(uc, a, size, ud):
        e.w8(g(-31056), e.r8(g(-31056)) | 2); uc.reg_write(UC_M68K_REG_PC, CODE_BASE + 0x14578)
    e.uc.hook_add(UC_HOOK_CODE, bset, begin=CODE_BASE + 0x14572, end=CODE_BASE + 0x14572)
    if trace:
        seen = st.setdefault('seen', set())
        def hk(uc, a, s, d):
            if bytes(uc.mem_read(a, 2)) == b'\x4e\x55': seen.add(a - CODE_BASE)
        e.uc.hook_add(UC_HOOK_CODE, hk, begin=CODE_BASE, end=CODE_BASE + 0x2593C)
    return e, st

def gen_pic(unit, trace=False):
    svc = unit[3:]
    entry = ENTRY[unit]
    old = 'svc' + svc
    def gen(n, rnd):
        e, st = pic_emu(trace); out = []
        for i in range(n):
            seed = rnd.getrandbits(32)
            arg = rnd.randint(0, 2) if svc == 'item' else rnd.randint(0, 1) if svc == 'quest' else None
            def setup(e):
                hard_reset(e); e.heap = 0x400000
                setup_screen(e)
                sl(e, SEED, seed)
                if old in rules9.SERVICES:
                    size = rules9.party_state(e, rnd, old)
                    sb(e, -31218, rnd.choice([0, 1, 2, 3, 4]) if old != 'svctrain' else rnd.randint(0, 9))
                    sw(e, -22386, rnd.choice([0xFFFF, 0xFFFF, rnd.randint(0, 5)])); sw(e, -22384, rnd.choice([0, 0, 1]))
                    sb(e, -31056, rnd.choice([0, 0, 1, 4, rnd.getrandbits(8)]))
                    sb(e, -31134, rnd.choice([0, 0, 0x0F, 0x1E, 0x1F, rnd.randint(0, 31)]))
                    sw(e, -31158, rnd.randint(0, 9)); sw(e, -31198 + 2 * e.r16(g(-31158)), rnd.choice([0, 29, 30, 59, 180, rnd.randint(0, 400)]))
                    if old == 'svcshop':
                        rules9.item_table(e, rnd)
                        sw(e, -23098, rnd.randint(0, 5)); sw(e, -23248, rnd.randint(0, 6)); sw(e, -23096, rnd.randint(0, 1))
                        for k in range(6): sb(e, -23052 + k, rnd.getrandbits(8)); sb(e, -23064 + k, rnd.getrandbits(8)); sb(e, -23070 + k, rnd.getrandbits(8))
                    ks = rules9.keys_for(old, rnd, size)
                else:
                    size = rules14.party(e, rnd, old)
                    rules14.world(e, rnd, old)
                    ks = rules14.keys_for(old, rnd, size)
                rules.synth_monsters(e, rnd)
                sl(e, -3798, 0)                                        # str.dat not resident: the block loader reads the file
                e.files = {nm: synth_strdat(seed) for nm in ('str.dat', 'STR.DAT', 'mm2:str.dat')}
                fname = e.r32(g(-30670))
                if fname:
                    nm = b''
                    while e.r8(fname + len(nm)): nm += bytes([e.r8(fname + len(nm))])
                    e.files[nm.decode('latin1')] = synth_strdat(seed)
                st['keys'] = list(ks); st['used'] = []; st['pics'] = []; st['calls'] = []; st['fb'] = 0
                st['nums'] = [rnd.choice([0, 3, 15, 16, 99, 0xFFFF, rnd.randint(0, 15), rnd.randint(0, 15)]) for _ in range(rnd.randint(1, 4))] + [rnd.randint(0, 15)] * 2
                st['nused'] = []
                st['vict'] = [rnd.choice([0, 1, 1])]; st['vused'] = []
                st['pg'] = SPages(e); st['hn'] = 0; st['saved'] = {}
                for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
                e.uc.mem_write(0x3E0000, bytes(0x10000))                # no stack residue from the set-up (the remake's test starts from a zero stack)
            R = Rec(e)
            ext = {}
            def go():
                try: return e.call(entry, () if arg is None else (arg,), max_insn=40_000_000)
                except Stop as s_: ext['stop'] = str(s_); return 0
                except RuntimeError as x:
                    if isinstance(x.__context__, Stop): ext['stop'] = 'runaway'; return 0
                    if 'UNMAPPED' in str(x): ext['stop'] = 'unmapped'; return 0   # a garbage pointer from a random record past the 8 MB map: not a game state
                    raise
            v = R.run(0, (), setup, call_fn=go)
            if ext.get('stop') in ('runaway', 'unmapped'): st['pg'] = None; continue
            rec = {'seed': seed, 'keys': list(st['used']), 'nums': list(st['nused']), 'vict': list(st['vused']), 'pics': list(st['pics']),
                   'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1), **v, 'calls': list(st['calls']), 'synthetic': True}
            if arg is not None: rec['arg'] = arg
            out.append(rec)
            st['pg'] = None
        if trace: print(sorted('%05x' % a for a in st['seen']))
        return out
    return gen

# ---- the explore commands (game-rules 24.3): the main loop's dispatch CODE+0x1482 calls these for C, D, E, M, Q and a member digit ----------------------------
EXPLORE = {'expopts': 0x13CCE, 'expdismiss': 0x141F4, 'expexchange': 0x20F58, 'expmkey': 0x0223A, 'expsheet': 0x0907A}

def explore_keys(unit, rnd, size):
    dig = lambda: 0x31 + rnd.randrange(max(1, size)) if rnd.random() < .85 else rnd.choice([0x30, 0x39, 0x31 + size])
    if unit == 'expopts': return [rnd.choice([0x31, 0x32, 0x33, 0x34, 0x31, 0x34, 0x35, 0x30, 0x20, 0x41]) for _ in range(rnd.randint(0, 12))] + [ESC]
    if unit == 'expdismiss': return [rnd.choice([dig(), dig(), ESC, 0x59, 0x4E, 0x20]) for _ in range(rnd.randint(1, 4))] + [rnd.choice([0x59, 0x4E]), ESC, ESC]
    if unit == 'expexchange': return [rnd.choice([dig(), dig(), dig(), ESC, 0x20]) for _ in range(rnd.randint(1, 4))] + [ESC, ESC]
    if unit == 'expmkey': return [rnd.choice([dig(), ESC, 0x20, 0x0D, rnd.randint(0x41, 0x5A), rnd.randint(0x41, 0x5A)]) for _ in range(rnd.randint(0, 8))] + [ESC, ESC]
    ks = []
    for _ in range(rnd.randint(0, 8)):
        r = rnd.random()
        if r < .3: ks.append(dig())
        elif r < .8: ks.append(rnd.choice(b'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if rnd.random() < .5 else rnd.choice([0x56, 0x51, 0x47, 0x45, 0x52, 0x54, 0x55, 0x44, 0x43]))
        else: ks.append(rnd.choice([ESC, 0x20, 0x0D, 0x59, 0x4E]))
    return ks + [ESC, ESC]

def gen_explore(unit, trace=False, real_num=False, keys_fn=None, entry=None, extra=None, arg_fn=None, emu_fn=None, drop_ret=False):
    """keys_fn(rnd, size): another key script (rules19.py); entry: another routine (default EXPLORE[unit]); extra(e, rnd): more synthetic set-up after the
    common one (rules21.py); arg_fn(e, rnd): the routine's arguments after `extra` (rules22.py; a (value, 4) tuple is a long); emu_fn(e, st): more host stubs;
    drop_ret: D0 is not recorded (a routine whose callers ignore it)"""
    import rules13, rules16
    entry = EXPLORE[unit] if entry is None else entry
    def gen(n, rnd):
        e, st = pic_emu(trace, real_num); out = []
        if emu_fn: emu_fn(e, st)
        for i in range(n):
            seed = rnd.getrandbits(32); info = {}
            def setup(e):
                hard_reset(e); e.heap = 0x400000
                setup_screen(e)
                idxs, me = rules13.battle_state(e, rnd)
                for k in idxs:
                    a = g(-10814) + 130 * k
                    e.w8(a + 0x0B, rnd.choice([0, 0, 1, 2, 3, 4, 5, rnd.randint(1, 5) | 0x80]))
                    e.w8(a + 0x0C, rnd.randint(0, 1)); e.w8(a + 0x0D, rnd.randint(0, 2)); e.w8(a + 0x0E, rnd.randint(0, 4))
                    e.w8(a + 0x0F, rnd.randint(0, 7)); e.w8(a + 0x6A, rnd.randint(0, 2))
                    e.w8(a + 0x26, rnd.choice([0, 0, 0, 0, 1, 2, 4, 0x40, 0x81, 0xFF, rnd.getrandbits(8)]))
                sl(e, SEED, seed)
                sb(e, -31154, 0)                                       # explore mode
                for d in (-31152, -31151): sb(e, d, rnd.choice([0, 1, 1, rnd.getrandbits(8)]))
                sb(e, -31150, rnd.choice([0, 1, 2, 3, rnd.getrandbits(8)])); sb(e, -31149, rnd.choice([0, 4, 9, rnd.randint(0, 12)]))
                for d in (-31313, -31314, -31308, -31312): sb(e, d, rnd.choice([rnd.randint(0, 31), 0x16, 0x12, 1]))
                sb(e, -31218, rnd.choice([0, 1, 2, 3, 4, rnd.randint(0, 59)])); sb(e, -31209, rnd.choice([0, 0, 1]))
                sw(e, -31158, rnd.randint(0, 9))
                sl(e, -3798, 0)
                e.files = {'str.dat': synth_strdat(seed)}
                fname = e.r32(g(-30670))
                if fname:
                    nm = b''
                    while e.r8(fname + len(nm)): nm += bytes([e.r8(fname + len(nm))])
                    e.files[nm.decode('latin1')] = synth_strdat(seed)
                size = len(idxs)
                info['arg'] = (rnd.choice([0x51, 0x31 + me, 0x31 + rnd.randrange(size)]),) if entry == 0x0907A else ()
                st['keys'] = keys_fn(rnd, size) if keys_fn else explore_keys(unit, rnd, size); st['used'] = []; st['pics'] = []; st['calls'] = []; st['fb'] = 0
                st['nums'] = [rnd.choice([0, 1, 5, 100, rnd.randint(0, 999)]) for _ in range(3)]; st['nused'] = []
                st['vict'] = []; st['vused'] = []
                if extra: extra(e, rnd)
                if arg_fn: info['arg'] = arg_fn(e, rnd)
                st['pg'] = SPages(e); st['hn'] = 0; st['saved'] = {}
                for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
                e.uc.mem_write(0x3E0000, bytes(0x10000))
            R = Rec(e); ext = {}
            def go():
                try: return e.call(entry, info['arg'], max_insn=40_000_000)
                except Stop as s_: ext['stop'] = str(s_); return 0
                except RuntimeError as x:
                    if isinstance(x.__context__, Stop): ext['stop'] = 'runaway'; return 0
                    if 'UNMAPPED' in str(x) or 'UC_ERR_EXCEPTION' in str(x): ext['stop'] = 'unmapped'; return 0
                    raise
            v = R.run(0, (), setup, call_fn=go)
            if ext.get('stop') in ('runaway', 'unmapped'): st['pg'] = None; continue
            rec = {'seed': seed, 'keys': list(st['used']), 'nums': list(st['nused']), 'vict': [], 'pics': list(st['pics']),
                   'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1), **v, 'calls': list(st['calls']), 'synthetic': True}
            if info['arg']: rec['arg'] = info['arg'][0][0] if isinstance(info['arg'][0], tuple) else info['arg'][0]
            if drop_ret: rec.pop('ret', None)
            out.append(rec)
            st['pg'] = None
        if trace: print(sorted('%05x' % a for a in st['seen']))
        return out
    return gen

UNITS17 = {u: gen_pic(u) for u in ENTRY}
UNITS17.update({u: gen_explore(u) for u in EXPLORE})
rules.UNITS.update(UNITS17)

def runs(d):
    """{addr: byte} -> [[start, hex], ...] (consecutive addresses in one run): the committed vectors' compact footprint"""
    out = []
    for a in sorted(int(k) for k in d):
        b = d[str(a)]
        if out and out[-1][0] + len(out[-1][1]) // 2 == a: out[-1][1] += '%02x' % b
        else: out.append([a, '%02x' % b])
    return out

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'trace':
        import collections
        r = (gen_explore if sys.argv[2] in EXPLORE else gen_pic)(sys.argv[2], trace=True)(int(sys.argv[3]), random.Random(5))
        print(collections.Counter(c[0] for v in r for c in v['calls']))
        print(len(r), 'vectors', sum(len(v['keys']) for v in r), 'keys')
    elif len(sys.argv) > 1 and sys.argv[1] == 'pack':
        # pack SRC DST --n N: a subset (the first vector of each host-call sequence kind first, then evenly spaced) with the footprint as runs
        src, dst = sys.argv[2], sys.argv[3]; n = int(sys.argv[sys.argv.index('--n') + 1])
        V = json.load(open(src)); seen = set(); pick = []
        for i, v in enumerate(V):
            k = (tuple(sorted({c[0] for c in v['calls']})), len(v['keys']) > 8, 'stop' in v)
            if k not in seen: seen.add(k); pick.append(i)
        rest = [i for i in range(len(V)) if i not in set(pick)]
        step = max(1, len(rest) // max(1, n - len(pick)))
        pick = sorted(set(pick + rest[::step]))[:n]
        out = []
        for i in pick:
            v = dict(V[i])
            for k in ('init', 'wpre', 'fin'): v[k] = runs(v[k])
            out.append(v)
        with gzip.open(dst, 'wt') as f: json.dump(out, f, separators=(',', ':'))
        print(len(out), 'vectors', os.path.getsize(dst), 'bytes')
    else: rules.main()
