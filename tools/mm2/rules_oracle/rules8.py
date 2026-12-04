#!/usr/bin/env python3
"""MM2 rules vector generators, pass 7: the event.dat script interpreter (game-rules section 16).
Usage as rules.py:  rules8.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

Unit `evcell`: CODE+0x175E2 `run_cell_events()` (the main loop calls it while the party's cell byte A4-21974 has bit 7 and the re-run flag A4-31058 is set).
It parses the event record held in the buffer A4-18376 (CODE+0x1754A, when A4-31060 == 0xFFFF), walks the triplet table for the party's cell
((y << 4) | x) and facing bit, runs the matching handler through CODE+0x17262 (skip `handler` 0xFF-terminated segments, the era gate, the
opcode loop with the 51-entry jump table at CODE+0x17494) and every opcode routine (CODE+0x155BE..0x171AA), a deferred handler of a
location 60..70 record (opcode 0x0E's else branch loads it through the real CODE+0x92F2 from the resident event file at A4-4360), and the
no-match path (an event cell without a triplet: clear the monster slots and call the battle routine).

Real callees: char_ptr 0x477E, damage_char 0x4952, party able 0x47A2 / 0x47EC, title count 0x4614, pack remove 0x46F0, pay gold / gems
0x6ACE / 0x6B9A, in_range 0x63CC, rand 0x22BC6, record load 0x92F2.  Logged stubs (the engine's host calls): keys (0x97A2, 0x1E9CE, 0x22586,
answers stored in the vector), line input 0x3E32 (writes the scripted answer), sound 0x6FB8, audio wait 0x6798, sign pictures 0x3266 /
0x316E, map transition 0x1B2A, battle 0x51C2 (writes the scripted victory latch A4-30653 and A4-20302), the town services of opcode 0x0E.
Text, windows and redraws are quiet stubs.  `synthetic` vectors (committed subset) use generated records only; the retail vectors (generated/
only, never committed) run every triplet of the user's event.dat."""
import json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules
from rules import *
from emu import Emu, A4V, HEAP, REPO, CODE_BASE
from harness import Rec

ARGC = {0: 0, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 0, 8: 0, 9: 0, 10: 0, 11: 2, 12: 2, 13: 1, 14: 1, 15: 0, 16: 1, 17: 1, 18: 12, 19: 10, 20: 0,
        21: 3, 22: 2, 23: 2, 24: 4, 25: 4, 26: 2, 27: 1, 28: 1, 29: 1, 30: 1, 31: 6, 32: 6, 33: 3, 34: 2, 35: 2, 36: 2, 37: 2, 38: 0, 39: 0, 40: 2,
        41: 0, 42: 14, 43: 1, 44: 1, 45: 2, 46: 2, 47: 0, 48: 10, 49: 3, 50: 1}
SELECTORS = [1, 2, 3, 4, 5, 6, 7, 8, 100, 126, 127, 128, 129, 130, 131, 201, 202, 203, 204, 205, 206, 207, 226, 253]
VARS = list(range(24)) + [0x23, 0x2B, 0x2C, 0x32, 0x33, 0x27, 0x28, 0x29, 0x2A, 0x3B, 0x3C, 0x3D, 0x3E, 0x80, 0x81, 0x82, 0x83, 0x84]
QUIET = (0x218EA, 0x22108, 0x22376, 0x22088, 0x22076, 0x21B9A, 0x21C1E, 0x2206E, 0x220E2, 0x042DC, 0x043A8, 0x05312, 0x054F2, 0x21EAE,
         0x06D86, 0x044E0, 0x22B4A, 0x04032, 0x0560A, 0x06150, 0x053A0, 0x22E3A, 0x21ED8, 0x05080)
WINPTR = 0x3E8000            # the window allocator's answer (outside the recorded ranges: its +8 write is UI)
KEYCYCLE = [0x20, 0x59, 0x1B, 0x31]   # fallback when a script runs out: ends a space wait, a Y/N, a member pick

def setup_stubs(e, st):
    for off in QUIET: e.stub(off, 'q%x' % off, nargs=0, quiet=True)
    e.stub(0x21624, 'win', nargs=0, quiet=True, fn=lambda e, sp: WINPTR)
    e.stub(0x24022, 'strlen', nargs=0, quiet=True)
    def key(which):
        def f(e, sp):
            v = st['keys'].pop(0) if st['keys'] else KEYCYCLE[st['kc'] % 4]
            if not st['keys']: st['kc'] += 1
            e.log.append(('key', (which, v)))
            return v
        return f
    for off, w in ((0x097A2, 0), (0x1E9CE, 1), (0x22586, 2)): e.stub(off, 'key', quiet=True, fn=key(w))
    def toupper(e, sp):
        c = e.r16(sp) & 0xff
        return c - 32 if 0x61 <= c <= 0x7a else c
    e.stub(0x2408E, 'toupper', quiet=True, fn=toupper)
    def line(e, sp):
        buf = e.r32(sp); s = st['line'] or [0x41]
        for i, c in enumerate(s): e.w8(buf + i, c)
        e.log.append(('line', tuple(s)))
        return len(s)
    e.stub(0x03E32, 'line', quiet=True, fn=line)
    e.stub(0x06FB8, 'sound', nargs=1)
    e.stub(0x06798, 'tune', nargs=1)
    e.stub(0x03266, 'sign', nargs=3)
    e.stub(0x0316E, 'signpic', nargs=1)
    e.stub(0x01B2A, 'goto', nargs=3)
    def battle(e, sp):
        e.w8(g(-30653), st['victory']); e.w16(g(-20302), st['w20302'])
    e.stub(0x051C2, 'battle', nargs=0, fn=battle)
    # opcode 0x0E services (each its own name; 0x14940 = LAB_0D0D also answers the abort byte A4-31210 that the selector reads back)
    for off, name in st['svc'].items():
        if name == 'svc253':
            e.stub(off, name, nargs=0, fn=lambda e, sp: e.w8(g(-31210), st['abort253']))
        elif name == 'svc129':
            e.stub(off, name, nargs=1)
        else:
            e.stub(off, name, nargs=0)

def find_services():
    """the 0x0E selector's JSR targets: label -> CODE offset, from the listing's own JSR sites (CODE+0x160E4..0x161E4)"""
    b = open(os.path.join(REPO, 'data', 'mm2', 'amiga', 'data', 'mm2'), 'rb').read()
    e = Emu()
    names = {}
    sites = {0x160EA: 'svc1', 0x160F2: 'svc2', 0x160FA: 'svc3', 0x16102: 'svc4', 0x1610A: 'svc5', 0x16112: 'svc6', 0x1611A: 'svc7', 0x16122: 'svc8',
             0x1612A: 'svc100', 0x16132: 'svc126', 0x1613A: 'svc127', 0x16142: 'svc128', 0x1614C: 'svc129', 0x16172: 'svc201', 0x1617A: 'svc202',
             0x16182: 'svc203', 0x1618A: 'svc204', 0x16192: 'svc205', 0x1619A: 'svc206', 0x161A2: 'svc207', 0x161AA: 'svc226', 0x161B2: 'svc253',
             0x161CA: 'svc253a', 0x161D8: 'svc253b'}
    for site, name in sites.items():
        op = struct.unpack('>H', b[0x28 + site:0x2A + site])[0]
        d = struct.unpack('>h', b[0x2A + site:0x2C + site])[0]
        if op == 0x4EBA: tgt = site + 2 + d
        elif op == 0x4EAC: tgt = e.r32(A4V + d + 2) - CODE_BASE
        else: raise Exception('site %x' % site)
        names[tgt] = name
    return names

# ------------------------------------------------------------------ synthetic event files
def rnd_op(rnd, nstr, member_items):
    op = rnd.choice(list(range(1, 51)) + [1, 2, 9, 0x10, 0x11, 0x15, 0x17, 0x1A, 0x1C, 0x1F, 0x24, 0x26, 0x2B])
    if rnd.random() < 0.01: op = rnd.choice([0, 0x33, 0x50])
    a = ARGC.get(op, 0)
    s = lambda: rnd.randrange(max(nstr, 1))
    mem = lambda: rnd.choice([0, 1, 2, 3, 4, 5, 6, 9, 9, rnd.randint(0, 12)]) | (0x80 if rnd.random() < 0.15 else 0)
    sel = lambda: rnd.choice([rnd.randint(0, 0x7f), rnd.choice([0, 1, 2, 0x20, 0x28, 0x31, 0x32, 0x33, 0x35, 0x38, 0x3a, 0x3c, 0x3e, 0x3f, 0x40, 0x77])]) | (0x80 if rnd.random() < 0.2 else 0)
    if op in (1, 2, 3, 4, 5, 6): ops = [s()]
    elif op == 0x0B: ops = [rnd.choice([rnd.randint(1, 24), rnd.randint(0x80, 0xff)]), rnd.getrandbits(8)]
    elif op == 0x0C: ops = [rnd.getrandbits(8), rnd.getrandbits(8)]
    elif op == 0x0D: ops = [rnd.randint(0, 9)]
    elif op == 0x0E: ops = [rnd.choice(SELECTORS + [rnd.randint(9, 16), rnd.randint(17, 55), rnd.randint(56, 75), rnd.randint(76, 84), rnd.randint(86, 91),
                                                    rnd.randint(92, 94), rnd.randint(101, 105), rnd.randint(106, 124), 151, 152, rnd.randint(228, 243),
                                                    rnd.randint(244, 251)])]
    elif op in (0x10, 0x11, 0x2B): ops = [rnd.randint(0, 4)]
    elif op in (0x12, 0x13): ops = [rnd.choice([0, rnd.getrandbits(8)]) for _ in range(10)] + ([rnd.getrandbits(8), rnd.randint(0, 12)] if op == 0x12 else [])
    elif op == 0x15: ops = [mem(), sel(), rnd.choice([0, 0xff, rnd.getrandbits(8)])]
    elif op == 0x18: ops = [mem(), sel(), rnd.choice([0, 0xff, rnd.getrandbits(8)]), rnd.getrandbits(8)]
    elif op in (0x16, 0x28): ops = [rnd.getrandbits(8), rnd.choice(member_items + [rnd.getrandbits(8)]) if member_items else rnd.getrandbits(8)]
    elif op in (0x17, 0x1A): ops = [rnd.choice(VARS), rnd.getrandbits(8)]
    elif op == 0x19: ops = [mem(), rnd.getrandbits(8), rnd.getrandbits(8), rnd.getrandbits(8)]
    elif op in (0x1F, 0x20): ops = [mem(), sel() & 0x7f, rnd.choice([1, 2, 3, 4, rnd.getrandbits(8) & 7])] + [rnd.choice([0, 1, rnd.getrandbits(8)]) for _ in range(3)]
    elif op == 0x22: lo = rnd.randint(0, 12); ops = [lo, rnd.randint(lo, 15)]
    elif op == 0x23: ops = rnd.choice([[0xB5, 0], [0xB6, 0], [rnd.randint(0, 200), rnd.randint(0, 255)]])
    elif op in (0x24, 0x25): ops = [rnd.choice([0, 1, 10, rnd.getrandbits(8)]), rnd.choice([0, 0, rnd.getrandbits(8)])]
    elif op == 0x2E: ops = [rnd.randint(0x6e, 0x81) | (0x80 if rnd.random() < 0.5 else 0), rnd.getrandbits(8)]
    elif op == 0x31: ops = [mem(), rnd.getrandbits(8), rnd.choice([0, rnd.getrandbits(8)])]
    elif op == 0x32: ops = [rnd.randint(0, 15)]
    elif op == 0x21: ops = [rnd.getrandbits(8), rnd.getrandbits(8), rnd.getrandbits(8)]
    elif op == 0x30: ops = [0x11A - rnd.choice([0x41 + rnd.randint(0, 25), 0x20]) for _ in range(10)]
    else: ops = [rnd.getrandbits(8) for _ in range(a)]
    return [op] + ops

def rnd_strings(rnd, n):
    return [[rnd.choice([0x40, 0x2d, 0x41 + rnd.randint(0, 25), 0x20, 0xC1]) for _ in range(rnd.randint(0, 14))] for _ in range(n)]

def build_record(rnd, blob, member_items, nseg=None):
    """a standard record (triplets, 00 00 00, LE word to the strings, scripts, strings) or a 60..70 blob (LE word, scripts, strings)"""
    nstr = rnd.randint(1, 6)
    nseg = nseg or rnd.randint(1, 6)
    segs = []
    for _ in range(nseg):
        sc = []
        for _ in range(rnd.choice([1, 2, 3, 4, 6, 8])): sc += rnd_op(rnd, nstr, member_items)
        if rnd.random() < 0.3 and sc: sc = [0x22, rnd.randint(0, 9), rnd.randint(5, 15)] + sc
        segs.append(bytes(x & 0xff for x in sc) + b'\xff')
    strs = b''.join(bytes(s) + b'\xff' for s in rnd_strings(rnd, nstr))
    if blob:
        body = b''.join(segs)
        return struct.pack('<H', 2 + len(body)) + body + strs
    trip = []
    for _ in range(rnd.randint(1, 8)):
        trip.append(bytes([rnd.choice([rnd.getrandbits(8), 0x00, 0x77]), rnd.randrange(nseg), rnd.choice([0xf0, 0x10, 0x20, 0x40, 0x80, rnd.getrandbits(8)])]))
    tt = b''.join(t if t != b'\0\0\0' else b'\x01\x00\x10' for t in trip) + b'\0\0\0'
    body = b''.join(segs)
    return tt + struct.pack('<H', 2 + len(body)) + body + strs

def build_file(rnd, member_items):
    recs = [build_record(rnd, i >= 60, member_items, 40 if i >= 60 else None) for i in range(71)]
    hdr, off = b'', 71 * 6
    for r in recs: hdr += struct.pack('>IH', off, len(r)); off += len(r)
    return hdr + b''.join(recs)

def retail_file():
    return open(os.path.join(REPO, 'data', 'mm2', 'amiga', 'data', 'event.dat'), 'rb').read()

def triplets(rec):
    out, i = [], 0
    while i + 3 <= len(rec):
        t = rec[i:i + 3]; i += 3
        if t == b'\0\0\0': break
        out.append(t)
    return out

# ------------------------------------------------------------------ the unit
def gen_evcell(n, rnd, retail=None, sweep=False):
    e = Emu(); R = Rec(e); out = []
    st = {'keys': [], 'kc': 0, 'line': [], 'victory': 0, 'w20302': 0, 'abort253': 0, 'svc': find_services()}
    setup_stubs(e, st)
    from unicorn import UC_HOOK_CODE
    from unicorn.m68k_const import UC_M68K_REG_D0
    ops = []
    wild = []   # a read outside the A4 window (a runaway skip / pc): undefined memory in the game, the vector is dropped
    from unicorn import UC_HOOK_MEM_READ
    e.uc.hook_add(UC_HOOK_MEM_READ, lambda u, acc, a, sz, v, d: wild.append(a), begin=A4V + 2, end=A4V + 0x20000)
    e.uc.hook_add(UC_HOOK_MEM_READ, lambda u, acc, a, sz, v, d: wild.append(a), begin=A4V - 0x20000, end=A4V - 0x8000)
    e.uc.hook_add(UC_HOOK_CODE, lambda u, a, sz, d: ops.append(u.reg_read(UC_M68K_REG_D0) & 0xff), begin=CODE_BASE + 0x174FA, end=CODE_BASE + 0x174FA)
    use_retail = retail if retail is not None else os.environ.get('MM2_EV_RETAIL', '1') == '1'
    rfile = retail_file() if use_retail and os.path.exists(os.path.join(REPO, 'data', 'mm2', 'amiga', 'data', 'event.dat')) else None
    plan = None
    if sweep:   # every triplet of every location 0..59 of the user's event.dat, once
        if rfile is None: return []
        plan = []
        for L in range(60):
            o, ln = struct.unpack('>IH', rfile[L * 6:L * 6 + 6])
            plan += [(L, t) for t in triplets(rfile[o:o + min(ln, 0x8ac)])]
        n = len(plan)
    for i in range(n):
        synthetic = (rfile is None or i % 3 != 0) and not sweep
        seed = rnd.getrandbits(32)
        size = rnd.choice([1, 2, 3, 4, 5, 6, 6, 6, rnd.randint(1, 8)])
        idxs = rnd.sample(range(48), size)
        items = [rnd.getrandbits(8) for _ in range(4)]
        evf = build_file(rnd, items) if synthetic else rfile
        loc = plan[i][0] if plan else rnd.randrange(60)
        o, ln = struct.unpack('>IH', evf[loc * 6:loc * 6 + 6])
        rec = evf[o:o + min(ln, 0x8ac)]
        tr = triplets(rec) if loc < 60 or synthetic else []
        if plan or (tr and rnd.random() < 0.9):
            t = plan[i][1] if plan else rnd.choice(tr); pos = t[0]
            face = rnd.choice([k for k in range(4) if t[2] & (0x10 << k)] or [rnd.randrange(4)]) if rnd.random() < 0.85 else rnd.randrange(4)
        else:
            pos = rnd.getrandbits(8); face = rnd.randrange(4)
        keys = [rnd.choice([0x20, 0x59, 0x4E, 0x79, 0x6e, 0x1B, 0x31, 0x32, 0x33, 0x37, 0x41, 0]) for _ in range(rnd.randint(0, 6))]
        linein = [rnd.choice([0x41 + rnd.randint(0, 25), 0x61 + rnd.randint(0, 25), 0x20]) for _ in range(rnd.randint(1, 10))]
        kc0 = rnd.randrange(4); vic = rnd.choice([0, 0, 1, 0x80]); w203 = rnd.choice([0, 0, 1]); ab = rnd.choice([0, 1, 2, 3])
        def setup(e):
            st['keys'][:] = keys; st['kc'] = kc0; st['line'][:] = linein
            st['victory'] = vic; st['w20302'] = w203; st['abort253'] = ab
            sl(e, SEED, seed)
            p = e.alloc(len(evf))
            e.uc.mem_write(p, evf)
            sl(e, -4360, p)
            buf = g(-18376)
            e.uc.mem_write(buf, bytes(0x8ac))
            e.uc.mem_write(buf, rec)
            sb(e, -31218, loc)
            sw(e, -31060, 0xffff if rnd.random() < 0.9 else rnd.randint(0, 40))
            sw(e, -23620, rnd.randint(0, 40))
            sw(e, -31066, size)
            for k in range(8): sw(e, -31082 + 2 * k, idxs[k] if k < size else 0xffff)
            for r in idxs:
                a = g(-10814) + 130 * r
                for k in range(130): e.w8(a + k, rnd.getrandbits(8) if rnd.random() < 0.5 else rnd.randint(0, 20))
                e.w8(a + 38, rnd.choice([0, 0, 0, 0, 0x10, 0x40, 0x80, 0x81, 0xff, rnd.getrandbits(8)]))
                for k in range(6): e.w8(a + 58 + k, rnd.choice(items + [0, rnd.getrandbits(8)])); e.w8(a + 40 + k, rnd.choice(items + [0, rnd.getrandbits(8)]))
                e.w16(a + 94, rnd.randint(0, 300))
            sb(e, -31217, pos & 15); sb(e, -31216, pos >> 4)
            sb(e, -21975, 2 * face)
            for k in range(256): sb(e, -21690 + k, rnd.getrandbits(8)); sb(e, -21946 + k, rnd.getrandbits(8))
            cell = rnd.getrandbits(8) | 0x80; sb(e, -21974, cell); sb(e, -21690 + pos, cell)
            era = rnd.randint(0, 9); sw(e, -31158, era)
            sb(e, -22027, era if rnd.random() < 0.85 else rnd.randint(0, 9))
            for k in range(12): sw(e, -31198 + 2 * k, rnd.choice([rnd.randint(0, 200), 1, 2, 100]))
            for d in list(range(-31115, -31091)) + [-31144, -31136, -31135, -31126, -31120, -31140, -31139, -31138, -31137, -31125, -31124, -31123, -31122, -31121, -31157]:
                if d != -31157: sb(e, d, rnd.choice([0, 1, rnd.getrandbits(8)]))
            sb(e, -31202, rnd.choice([0, 1])); sb(e, -31201, rnd.choice([0, 0, 1])); sb(e, -31203, rnd.randint(0, 6))
            sb(e, -31057, rnd.choice([0, 1, rnd.getrandbits(8)])); sb(e, -23874, rnd.choice([0, 1, 2, rnd.getrandbits(8)])); sb(e, -23871, rnd.choice([0, 1, 3, rnd.getrandbits(8)]))
            sb(e, -23870, rnd.getrandbits(8)); sb(e, -30653, rnd.choice([0, 1])); sw(e, -20302, rnd.choice([0, 1])); sb(e, -31058, 1)
            sw(e, -31160, rnd.getrandbits(16)); sb(e, -31052, rnd.choice([0, 0xfe, 0xff]))
            for k in range(11): sb(e, -4574 + k, rnd.getrandbits(8))
            sb(e, -1193, rnd.choice([1, 2, 4])); sl(e, -1192, g(-1194))
            for k in range(3): sb(e, -16156 + k, rnd.choice([0, 0, rnd.getrandbits(8)]))
            sb(e, -31146, rnd.getrandbits(8)); sb(e, -31145, rnd.getrandbits(8))
        ops.clear(); wild.clear()
        try:
            v = R.run(0x175E2, (), setup, max_insn=3_000_000)
        except RuntimeError as ex:
            e.heap = HEAP; continue
        if wild:
            e.heap = HEAP; continue
        out.append({'seed': seed, 'loc': loc, 'pos': pos, 'face': face, 'synthetic': synthetic, 'evf': e.r32(g(-4360)), 'ops': list(ops), 'victory': vic, 'w20302': w203, 'abort253': ab, **v})
        e.heap = HEAP
    seen = set()   # the committed subset keeps one synthetic vector per opcode and per host call
    for v in out:
        if not v['synthetic']: continue
        new = {('op', o) for o in v['ops']} | {('call', c[0]) for c in v['calls']}
        if new - seen: v['keep'] = True; seen |= new
    return out

rules.UNITS.update({'evcell': gen_evcell, 'evretail': lambda n, rnd: gen_evcell(n, rnd, sweep=True)})
if __name__ == '__main__': rules.main()
