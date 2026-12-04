"""Pass 7 (`mm1-ovr-code`, `mm1-rules-world`; docs/mm1/dosega/game-rules.md section 15): the gated overlay handler code and the door traps, recorded
whole from the image as the remake runs them (set 6: video, `wait_` from the image with poll counts, `loadmaze`'s file layer, the engine's stub set),
with synthetic states that open each gate.

  rtgate  `draw` CODE+0xF45 entered on a special square of the gated handler's screen (the real maze record and overlay are in memory, so `draw` ->
          `stclr` -> the dispatcher -> the handler, or the overlay's own miss handler for a flagged square without a table entry), the party state that
          opens the gate (`GATES`: items, quest bytes, levels, gems, packs, the terrain byte, RNG states) and a key script walking its branches.
  rttrap  the main loop's key wait 0x4CD9 with B (`bash` 0x4BE4) or U (`unlock` 0x4A6C) facing a door, the door kind byte `getod(0x1E + kind)` = 1:
          the lock / bash rolls, the trap roll `random(100) < getod(0x30)`, and the trap: DS:3C79 = `getod(0x31)`, `trap` 0x3749 -> 0x3A86 -> the trap
          effect 0x3D65 (11 kinds x 4 level bands x the per-member branches) -> `chkall` -> `resgrph` -> `draw` (or `alldead`).

Goal-directed: each gate lists the handler addresses the pass-5 exploration never reached; candidate runs (random seeds, the gate's state menu and key
menu) are recorded and kept when they reach a goal not yet reached. **Typed-word gates are never opened**: their goals are empty, the typed keys are
made-up letters, and any run that executes an address of the match path (`forbid`) is dropped unseen (the right word is never typed, searched for or
recorded); CAVE8's nine-digit combination is treated the same way.

What a vector holds beyond rtexplore's: `cp`, one checkpoint per key handed over (`mygetch` from `wait_`): [key index, SHA-1 of the four planes,
SHA-1 of the state footprint (every DS byte the vector knows: init + written, the file layer's bytes excluded) at that moment]; `ri` / `rih`: the init
bytes that equal the user's files (MM.EXE's data segment and code, the screen's overlay data / bss and MAZEDATA record) are not stored, only their
address runs and one SHA-1 of their values; the replay refills them from the files. So a vector carries no retail byte, only synthetic values."""
import random, hashlib
from units_battle import record, field, common_setup, keep, DRAWN_V5
from units_explore import file_layer, keyboard6, scrub, MAZE, TERMS_V6, FACING, runs
from ovr import Ovr, CB, DB, OVR_NAMES, screen_key_tables
from emu import CS_BASE, DS_BASE, TRACK_END, image
from common import unit
from unicorn import UC_HOOK_CODE

IMG = image()
NAMES = screen_key_tables()[2]

# ---- gates (game-rules 15.1): handler, squares, the state menu, the key menu, the goal addresses (unreached by the pass-5 exploration), forbidden
# addresses (the match path of a typed word / combination: a run reaching one is dropped). Squares: (x, y, facing index 0 N 1 E 2 S 3 W).

def members(em):
    return [em.rw(0x3ca8 + 2 * i) for i in range(em.rb(0x3bc0))]

def item_ids(pred):
    """item ids whose record satisfies pred(record bytes) (`getinfo`: ids < 0x56 at DS:0x917A, others at DS:0x9972, 24 bytes each)"""
    out = []
    for i in range(1, 256):
        base = 0x917a + (i - 1) * 24 if i < 0x56 else 0x9972 + (i - 0x56) * 24
        rec = IMG[0x107b0 + base: 0x107b0 + base + 24]
        if pred(rec): out.append(i)
    return out
CURSED = item_ids(lambda rec: rec[15] == 0xff)

def give(em, a, item, equip=None):
    """put item in a free slot (+0x40..+0x45 equipped, +0x46..+0x4B pack)"""
    rng = range(0x40, 0x46) if equip else range(0x46, 0x4c) if equip is False else range(0x40, 0x4c)
    for o in rng:
        if em.rb(a + o) == 0 or o == rng[-1]: em.wb(a + o, item); return

def st_items(r, em, item, p=0.6):
    for a in members(em):
        for o in range(0x40, 0x4c):
            if em.rb(a + o) == item: em.wb(a + o, 0)
    if r.random() < p: give(em, r.choice(members(em)), item)

def st_desert(item):
    def f(r, em):
        for a in members(em):
            em.wb(a + 0x3e, r.choice([0, 0, 1, 5, 40]))                  # food
            em.wb(a + 0x1c, r.choice([0, 0, 1, 2, 15]))                  # endurance (current)
            em.wb(a + 0x3f, r.choice([0, 0, 0, 0x80, 0x40, 0x01]))       # condition
            em.ww(a + 0x33, r.choice([1, 2, 7, 40, 300]))
        st_items(r, em, item, 0.3)
    return f

def st_level(r, em):
    a = members(em)[0]; em.wb(a + 0x24, r.choice([12, 13, 20, 40, r.randint(1, 11), 255]))

def st_nogems(r, em):
    for a in members(em):
        if r.random() < 0.8: em.ww(a + 0x31, 0)

def st_pack(r, em):
    a = r.choice(members(em)); em.ww(0x3bd6, a)
    for o in range(0x46, 0x4c): em.wb(a + o, 0 if r.random() < 0.85 else r.randint(1, 255))

def st_cursed(r, em):
    for a in members(em):
        if r.random() < 0.5: em.wb(a + r.randint(0x40, 0x45), r.choice(CURSED))

def st_quest(off, full):
    def f(r, em):
        a = members(em)[0]
        em.wb(a + 0x6d, r.choice([0, 0, 0, 3, 9, 16]))
        em.wb(a + off, r.choice([full, full, 0xff, r.getrandbits(8), 0, 1]))
    return f

def st_e1quest(r, em):
    for a in members(em):
        em.wb(a + 0x71, r.choice([0x7f, 0xff, 0x7f, 0x10]))
        em.wb(a + 0x6e, r.choice([0x80, 0x81, 0xe0, 0x7f, 0x00]) | 0)
        for k in range(7): em.wb(a + 0x15 + 2 * k, r.choice([3, 10, 20, 42, 43, 60]))

def st_combo(r, em):
    """CAVE8's nine slots (DS:0xCB19..0xCB21, digits | 0x80 placed at other squares): all filled with made-up digits whose first differs from the
    stored first digit (checked here, never printed), or some empty"""
    first = em.rb(0xcb10)
    for i in range(9):
        d = 0x80 | r.randint(0x31, 0x39)
        if i == 0:
            while d == first: d = 0x80 | r.randint(0x31, 0x39)
        em.wb(0xcb19 + i, d if r.random() < 0.95 else 0)

def st_none(r, em): pass

def compose(*fs):
    def f(r, em):
        for g in fs: g(r, em)
    return f

YN = [0x59, 0x4e]
DIG = [0x31, 0x32, 0x33, 0x34, 0x35, 0x36]
def k_menu(pool, lo=1, hi=6):
    return lambda r: [r.choice(pool) for _ in range(r.randint(lo, hi))]
def k_word(n=14):
    """a made-up word: random letters (never a stored word: `forbid` drops a run that matches even its first letter), then Enter"""
    return lambda r: [r.randint(0x41, 0x5a) for _ in range(r.randint(1, n))] + [0x0d] + [r.choice([0x0d, 0x1b, 0x59]) for _ in range(r.randint(0, 2))]
def k_letter(r): return [r.randint(0x41, 0x5a)] + [r.choice([0x0d, 0x1b, 0x59, 0x4e]) for _ in range(r.randint(0, 3))]

MOVES = [0xc8, 0xcb, 0xcd, 0x1b, 0x0d, 0x20]
GENERIC = YN + DIG + MOVES + [0x30, 0x41, 0x42, 0x52]

def G(ov, h, kind, state, keys, goals='auto', forbid=(), squares=None, miss=None, tries=80, note=''):
    return dict(ov=ov, h=h, kind=kind, state=state, keys=keys, goals=None if goals is None else 'auto', forbid=list(forbid), squares=squares, miss=miss, tries=tries, note=note)

def rng_(a, b): return list(range(a, b))

GATES = [
    # the desert / terrain handlers (overlay miss handlers): page-0 byte 0xFF
    G('AREAE1', 0xf53d, 'terrain', st_desert(0xf2), k_menu(GENERIC, 1, 4), miss=0xff, tries=160),
    G('AREAE2', 0xf5f4, 'terrain', st_desert(0xf2), k_menu(GENERIC, 1, 4), miss=0xff, tries=140),
    G('AREAC4', 0xf586, 'terrain', compose(st_level, st_desert(0xf2)), k_menu(GENERIC, 1, 4), miss=0xff, tries=160),
    G('AREAE4', 0xf607, 'terrain', st_desert(0xf2), k_menu(GENERIC, 1, 4), miss=0xff, tries=140),
    G('AREAA2', 0xf660, 'terrain', st_level, k_menu(GENERIC, 1, 3), miss=0xff, tries=160),
    G('AREAD4', 0xf61c, 'terrain', st_none, k_menu(GENERIC, 1, 3), miss=0xff, tries=160),
    G('AREAA3', 0xf7a5, 'terrain', st_level, k_menu(GENERIC, 1, 3), miss=0xff, tries=200),
    G('AREAA4', 0xf627, 'terrain', st_level, k_menu(GENERIC, 1, 3), miss=0xff, tries=200),
    # party-state gates
    G('WHITEW', 0xf767, 'quest', st_quest(0x7a, 0x7f), k_menu(YN + [0x0d, 0x1b], 1, 4)),
    G('BLACKRN', 0xf710, 'quest', st_quest(0x78, 0x7f), k_menu(YN + [0x0d, 0x1b], 1, 4)),
    G('BLACKRS', 0xf718, 'quest', st_quest(0x79, 0x7f), k_menu(YN + [0x0d, 0x1b], 1, 4)),
    G('AREAB3', 0xf61f, 'item+key', lambda r, em: st_items(r, em, 0xe8, 0.9), k_menu([0x30, 0x31, 0x32, 0x32, 0x33, 0x59, 0x4e], 1, 4)),
    G('SORPIGAL', 0xf5e1, 'gems', st_nogems, k_menu(DIG + [0x1b], 1, 3)),
    G('AREAD1', 0xf5a1, 'pack', st_pack, k_menu(YN, 1, 3)),
    G('AREAE1', 0xf7a3, 'quest', st_e1quest, k_menu(DIG + [0x1b, 0x0d], 1, 4)),
    G('AREAD2', 0xf60a, 'cursed item', st_cursed, k_menu(MOVES, 1, 2)),
    # typed words and the combination: the wrong path only (made-up letters / digits); no goals
    G('AREAE3', 0xf56f, 'typed word', st_none, k_word(10), forbid=[0xf5d3, 0xf5d9], goals=None, tries=6),
    G('AREAB4', 0xf6a3, 'typed word', st_none, k_word(14), forbid=[0xf73b, 0xf747], goals=None, tries=6),
    G('RWL1', 0xf4ed, 'typed word', st_none, k_word(12), forbid=[0xf555, 0xf582], goals=None, tries=6),
    G('CAVE7', 0xf4dd, 'typed word', st_none, k_word(10), forbid=[0xf5c8, 0xf5cc], goals=None, tries=6),
    G('AREAB2', 0xf4e0, 'typed word', st_none, k_word(10), forbid=[0xf54a, 0xf551], goals=None, tries=6),
    G('AREAD4', 0xf698, 'typed word', st_none, k_word(23), forbid=[0xf725, 0xf72c], goals=None, tries=6),
    G('CAVE7', 0xf6f4, 'typed letters', st_none, k_menu(MOVES, 1, 2), forbid=[0xf716], miss='any', goals=None, tries=6),
    G('CAVE8', 0xf4e3, 'combination', st_combo, k_menu(YN + [0x0d], 1, 3), forbid=[0xf527, 0xf53f], tries=40),
]

def squares_of(e, g):
    """(cell, facing index) choices: the dispatcher's table cells mapping to the handler (pass-5 event table), or, for a miss handler, the flagged
    squares without a table entry (page-0 byte equal to `miss` first)"""
    import gzip, json, os
    if not hasattr(squares_of, 'ev'):
        squares_of.ev = json.load(gzip.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ovr-events.json.gz')))
    o = squares_of.ev[g['ov']]; si = NAMES.index(g['ov'].lower())
    fi = {'N': 0, 'E': 1, 'S': 2, 'W': 3}
    if g['miss'] is None:
        return [(int(c), fi[f]) for c, v in o['cells'].items() for f, h in v.items() if h != 'nomask' and h == g['h']]
    fl = o['crossCheck']['flaggedNoHandler']
    pick = [c for c in fl if g['miss'] == 'any' or MAZE[si * 512 + c] == g['miss']]
    other = [c for c in fl if c not in pick]
    return [(c, f) for c in pick for f in range(4)] * 4 + [(c, f) for c in other for f in range(4)]

# ---- recording: checkpoints, coverage, the retail scrub ----

def checkpoints(box, vid):
    """wrap `mygetch` (set 6): at each key handed over (`wait_`'s read, return 0x45A3, or a direct caller) a snapshot of the planes and the data
    segment (read raw: not part of the footprint); hashed after the run over the vector's known addresses"""
    def install(e):
        name, fn, args = e.stubs[0x349]
        def a2(em):
            res = args(em)
            if not em.scratch.get('out'):
                box['cp'].append((len(box['cp']), hashlib.sha1(b''.join(bytes(p) for p in vid.planes)).hexdigest(),
                                  bytes(em.uc.mem_read(DS_BASE, TRACK_END))))
            return res
        e.stubs[0x349] = (name, fn, a2)
    return install

def unpacked_keys(v):
    return set(map(int, v['init'])) | set(map(int, v['wpre']))

def finish_cp(v, box):
    fl = set(box['fl'])
    known = sorted(a for a in unpacked_keys(v) if a < TRACK_END and a not in fl)
    v['cp'] = [[k, ph, hashlib.sha1(bytes(snap[a] for a in known)).hexdigest()] for k, ph, snap in box['cp']]

def retail_src(ov, screen):
    rec = MAZE[screen * 512: screen * 512 + 512]
    def src(a):
        if a >= 0x10000:
            n = a - 0x10000
            if CB <= n < CB + len(ov.code): return ov.code[n - CB]
            return IMG[n] if n < len(IMG) else 0
        if DB <= a < DB + len(ov.data): return ov.data[a - DB]
        if DB + len(ov.data) <= a < DB + len(ov.data) + ov.bss: return 0
        if 0x3cfa <= a < 0x3efa: return rec[a - 0x3cfa]
        i = 0x107b0 + a
        return IMG[i] if i < len(IMG) else 0
    return src

def rscrub(v, ov, screen):
    """init bytes equal to the user's files -> address runs `ri` + SHA-1 `rih` (the replay refills them from MM.EXE / the overlay / MAZEDATA)"""
    src = retail_src(ov, screen); out = []
    for k in sorted(map(int, v['init'])):
        if v['init'][str(k)] == src(k): out.append(k)
    v['rih'] = hashlib.sha1(bytes(v['init'][str(k)] for k in out)).hexdigest()
    for k in out: del v['init'][str(k)]
    v['ri'] = runs(out)

class Cover:
    def __init__(self, e, ranges):
        self.s = set()
        for lo, hi in ranges: e.uc.hook_add(UC_HOOK_CODE, self.hook, None, CS_BASE + lo, CS_BASE + hi - 1)
    def hook(self, uc, addr, size, ud): self.s.add(addr - CS_BASE)

def table_bytes(ovname):
    """the dispatcher's cell / mask / handler tables (data+0x32..): byte values, not text; the letter-run synthesis of `record` must leave them
    (a run like 0xEA 0xCC 0xC8 reads as letters with bit 7 and was rewritten, moving the gated square's cell id out of the table)"""
    lay = squares_of.ev[ovname]['layout']; n = Ovr(ovname).data[lay['count_addr'] - DB]
    return frozenset([lay['count_addr']]) | frozenset(range(lay['cells'], lay['cells'] + n)) | frozenset(range(lay['masks'], lay['masks'] + n)) \
        | frozenset(range(lay['handlers'], lay['handlers'] + 2 * n))

def setup_screen(em, r, ovname, cell, f):
    ov = field(em, r, [ovname])
    si = NAMES.index(ovname.lower())
    em.wbytes(0x3cfa, MAZE[si * 512: si * 512 + 512])
    em.wbytes(0x3c3d, FACING[f])
    em.wb(0x3c38, cell & 15); em.wb(0x3c39, cell >> 4)
    em.wb(0x3c18, 0)
    for i in range(8): em.wb(0x3c78 + i, 0)
    return ov, si

# ---- steering `random` CODE+0x451B: a synthetic RNG state that makes one draw of a traced run take a value the handler compares with ----

class RngTrace:
    """the run's RNG events: ('r', n, return address) at each `random` entry, ('s', DS:3C07) at each reseed 0x45B9 by `wait_`"""
    def __init__(self, e):
        from unicorn.x86_const import UC_X86_REG_AL, UC_X86_REG_SP
        self.ev = []
        def hr(uc, addr, size, ud):
            sp = uc.reg_read(UC_X86_REG_SP)
            self.ev.append(('r', uc.reg_read(UC_X86_REG_AL), int.from_bytes(uc.mem_read(DS_BASE + sp, 2), 'little')))
        def hs(uc, addr, size, ud):
            self.ev.append(('s', uc.mem_read(DS_BASE + 0x3c07, 1)[0]))
        e.uc.hook_add(UC_HOOK_CODE, hr, None, CS_BASE + 0x451b, CS_BASE + 0x451b)
        e.uc.hook_add(UC_HOOK_CODE, hs, None, CS_BASE + 0x45b9, CS_BASE + 0x45b9)
        self.res = []
        def ho(uc, addr, size, ud): self.res.append(uc.reg_read(UC_X86_REG_AL))
        e.uc.hook_add(UC_HOOK_CODE, ho, None, CS_BASE + 0x4581, CS_BASE + 0x4581)

def rng_sim(st, ev, upto):
    """`random` 0x451B and the reseed 0x45B9 on the state bytes st = [3BCE, 3BCF, 3BD0, 3BD1, 3BD3]; the draws of events 0..upto"""
    a = list(st[:4]); scratch = st[4]; out = []
    def step(k):
        for _ in range(k):
            x = (a[3] << 3) & 0xff; x ^= a[3]; c = (x >> 6) & 1
            for i in range(4):
                c, a[i] = a[i] >> 7, ((a[i] << 1) | c) & 0xff
    for i, e in enumerate(ev[:upto + 1]):
        if e[0] == 's':
            a[1], a[2] = a[2], a[1]; a[3] = e[1]
            if a[1] == 0: a[1] = 1
            continue
        n = e[1] or 2
        bp = 8; mask = 0xff
        while not (n >> (bp - 1)) & 1: mask >>= 1; bp -= 1
        step(bp)
        while (a[0] & mask) >= n:
            step(scratch or 65536)
        out.append(((a[0] & mask) + 1, i))
    return out

def wanted(ret):
    """values the code after a draw compares AL with (cmp al, imm within the next 6 instructions)"""
    import capstone
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16)
    code = image_cs()
    vals = set()
    for k, ins in enumerate(md.disasm(bytes(code[ret: ret + 32]), ret)):
        if k > 6: break
        if ins.mnemonic == 'cmp' and ins.op_str.startswith('al, '):
            x = int(ins.op_str[4:], 0); vals |= {x, (x + 1) & 0xff}
    return vals

def image_cs():
    return image_cs.cs

def steer(r, ev, lo, hi, fixed=()):
    """pick a draw made from code in [lo, hi) with a compare after it and a state giving it a compared value, keeping the draws already steered
    (`fixed`: (event index, value)); (state, index, value) or None"""
    done = {j for j, _ in fixed}
    idx = [i for i, e in enumerate(ev) if e[0] == 'r' and lo <= e[2] < hi and wanted(e[2]) and i not in done]
    if not idx: return None
    j = r.choice(idx); n = ev[j][1] or 2
    want = sorted(v for v in wanted(ev[j][2]) if 1 <= v <= n)
    if not want: return None
    v = r.choice(want); need = dict(fixed); need[j] = v; top = max(need)
    for _ in range(60000):
        st = [r.getrandbits(8) for _ in range(4)] + [r.choice([1, 2, 3, 5, 8])]
        if st[1] == 0: continue
        d = {i: x for x, i in rng_sim(st, ev, top)}
        if all(d.get(i) == x for i, x in need.items()): return st, j, v
    return None

def record_gate(Rc, e, vid, cov, entry, regs, enter, core, keys, polls, kbk, seed, r_common, rng=None, trace=None, nosyn=frozenset()):
    box = {}
    inst = file_layer(box)
    cps = checkpoints(box, vid)
    kbd = keyboard6(box, keys, polls, kbk)
    def setup_fn(em):
        box['cp'] = []; cov.s.clear()
        if trace is not None: trace.ev.clear(); trace.res.clear()
        core(em)
        common_setup(em, random.Random(r_common))
        if rng is not None:
            em.wbytes(0x3bce, rng[:4]); em.wb(0x3bd3, rng[4])
    def extra(em): inst(em); kbd(em); cps(em)
    setup_fn.keys = keys; setup_fn.kbk = kbk; setup_fn.drawn = DRAWN_V5; setup_fn.extra = extra
    setup_fn.nosyn = nosyn
    setup_fn.enter = entry if enter else None
    v = record(Rc, e, vid, entry, setup_fn, regs, seed, TERMS_V6)
    return v, box

def pass5_unreached(name, h, runs=250):
    """the handler's statically reachable instructions that the pass-5 exploration (ovr_events.py `explore_handler`, the same seed and run count) never
    executed: the goals of a gate. Run on a separate emulator with the exploration's fast busy-wait patch, which recorded vectors never use."""
    from ovr_events import explore_handler
    from ovr import static_reach
    from emu import Emu
    if not hasattr(pass5_unreached, 'e'): pass5_unreached.e = Emu()
    Ovr.FAST = True
    try:
        ov = Ovr(name)
        _, cov, _ = explore_handler(pass5_unreached.e, ov, h, runs, 1)
        return static_reach(ov, h) - cov
    finally:
        Ovr.FAST = False

def polls_for(r, keys): return [r.choice([0, 0, 1, 2, 3, 5, 9, 17]) for _ in keys]

@unit('rtgate')
def _(n, rnd):
    from units_screen import Video
    from emu import Emu
    from harness import Rec
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    cov = Cover(e, [(CB, 0x10000)]); trace = RngTrace(e)
    import os
    only = os.environ.get('GATE_ONLY')
    for g in GATES:
        if only and '%s:%04x' % (g['ov'], g['h']) not in only.split(','): continue
        sq = squares_of(e, g)
        if not sq: print('no squares', g['ov'], hex(g['h'])); continue
        g['goals'] = sorted(set(pass5_unreached(g['ov'], g['h'])) - set(g['forbid'])) if g['goals'] is not None else []
        left = set(g['goals']); kept = 0; tries = 0
        image_cs.cs = bytearray(IMG[:0x10000]); image_cs.cs[CB: CB + len(Ovr(g['ov']).code)] = Ovr(g['ov']).code
        last = None
        while tries < g['tries'] and (left or kept < (3 if not g['goals'] else 1)):
            tries += 1
            rng = None
            if last is not None and left and tries % 2 == 0:
                # repeat the last run with an RNG state steering one of the handler's draws to a value it compares with (the draws steered
                # before kept: a chain of rolls opens step by step)
                s1, seed, cell, f, keys, polls, kbk, ev, fixed = last
                st = steer(rnd, ev, CB, 0x10000, fixed)
                if st is None: last = None; continue
                rng, j, jv = st
            else:
                s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31); r0 = random.Random(s1)
                cell, f = r0.choice(sq)
                keys = g['keys'](r0) + [0x1b]
                polls = polls_for(r0, keys); kbk = r0.choice([0, 1, 1])
            def core(em, s1=s1, cell=cell, f=f):
                r = random.Random(s1)
                ov, si = setup_screen(em, r, g['ov'], cell, f)
                g['state'](r, em)
            try:
                v, box = record_gate(Rc, e, vid, cov, 0xf45, {}, True, core, keys, polls, kbk, seed, s1 ^ 0x5a5a, rng, trace, table_bytes(g['ov']))
            except Exception as ex:
                if os.environ.get('STEER_DEBUG'): print('error', repr(ex)[:200])
                vid.on = False; continue
            if os.environ.get('STEER_DEBUG'): print('try', v is None, g['h'] in cov.s, cell, f, sorted('%x' % a for a in cov.s))
            if rng is None and v is not None: last = (s1, seed, cell, f, keys, polls, kbk, list(trace.ev), ())
            elif rng is not None and v is not None:
                # the steered draw came out as predicted: continue the chain from this run's trace
                k = sum(1 for e_ in last[7][:j + 1] if e_[0] == 'r') - 1
                if k < len(trace.res) and trace.res[k] == jv and rnd.random() < 0.8:
                    last = (s1, seed, cell, f, keys, polls, kbk, list(trace.ev), tuple(last[8]) + ((j, jv),))
                elif rnd.random() < 0.3: last = None
            if rng is not None and os.environ.get('STEER_DEBUG'):
                pred = [x[0] for x in rng_sim(rng, last[7], len(last[7]) - 1)]
                print('steer', rng, j, jv, 'pred', pred[:12], 'got', trace.res[:12])
            if v is None: continue
            got = set(cov.s)
            if g['forbid'] and got & set(g['forbid']): continue      # the match path of a word / combination: never kept, never looked at
            if g['h'] not in got: continue                           # the handler did not run (dark square, refused facing ...)
            new = got & left
            if g['goals'] and not new and kept >= 1: continue
            left -= new
            finish_cp(v, box)
            scrub(v, box['fl'])
            ov = Ovr(g['ov']); rscrub(v, ov, NAMES.index(g['ov'].lower()))
            v['args'] = {'entry': 0xf45, 'ov': g['ov'], 'screen': NAMES.index(g['ov'].lower()), 'kind': g['kind'], 'handler': g['h'], 'keys': keys,
                         'seed': seed, 'kbk': kbk, 'stops': list(TERMS_V6), 'enter': True, 'set': 6, 'loads': box['loads'], 'polls': polls,
                         'goals': sorted(new), 'cell': cell, 'f': f, 'steered': rng is not None}
            v['keep'] = True
            out.append(v); kept += 1
        g['left'] = sorted(left)
        print(g['ov'], '%04x' % g['h'], g['kind'], 'kept', kept, 'tries', tries, 'goals left', ['%04x' % a for a in sorted(left)], flush=True)
    for v in out:
        from units_battle import pack
        pack(v)
    mark_committed(out)
    return out

def mark_committed(out, budget=125_000):
    """`keep` (the committed subset, `subset --exact --n 0`) on a cover of the reached goals under a byte budget: every gate once (its run with
    the most goals), then runs by new goals per compressed byte; the full set stays in generated/"""
    import gzip as _gz, json as _js
    size = [len(_gz.compress(_js.dumps(v, separators=(',', ':')).encode())) for v in out]
    for v in out: v.pop('keep', None)
    chosen, seen, have = [], set(), set()
    for i in sorted(range(len(out)), key=lambda i: -len(out[i]['args']['goals'])):
        g = (out[i]['args']['ov'], out[i]['args']['handler'])
        if g not in seen: seen.add(g); chosen.append(i); have |= {(g, a) for a in out[i]['args']['goals']}
    total = sum(size[i] for i in chosen)
    while True:
        best = None
        for i in range(len(out)):
            if i in chosen: continue
            g = (out[i]['args']['ov'], out[i]['args']['handler'])
            gain = len({(g, a) for a in out[i]['args']['goals']} - have)
            if gain and total + size[i] <= budget and (best is None or gain / size[i] > best[0]): best = (gain / size[i], i)
        if best is None: break
        i = best[1]; chosen.append(i); total += size[i]
        have |= {((out[i]['args']['ov'], out[i]['args']['handler']), a) for a in out[i]['args']['goals']}
    for i in chosen: out[i]['keep'] = True
    allg = {((v['args']['ov'], v['args']['handler']), a) for v in out for a in v['args']['goals']}
    print('committed', len(chosen), 'of', len(out), 'runs, goal instructions', len(have), 'of', len(allg), 'est bytes', total, flush=True)

# ---- door traps (`mm1-rules-world`) ----
def insn_starts(lo, hi):
    import capstone
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16)
    return {i.address for i in md.disasm(IMG[lo:hi], lo)}
# the trap effect 0x3D65..0x3FE9 (and its delay helper), `unlock` / `bash` 0x4A6C..0x4CD5, `trap` 0x3749 and its tail 0x3A86..0x3A91
TRAP_GOALS = insn_starts(0x3d65, 0x3ff4) | insn_starts(0x4a6c, 0x4cd6) | insn_starts(0x3a86, 0x3a92) | {0x3749}

def trap_core(r, em, ovname, k0):
    """a field state facing a door (page-0 wall bits under the facing mask, page-1 lock bits), door kind byte getod(0x1E + kind) = 1, trap level
    getod(0x31) and trap chance getod(0x30) synthetic; members' might / thievery / luck / level / resistances / conditions varied"""
    ov = field(em, r, [ovname])
    f = r.randint(0, 3); em.wbytes(0x3c3d, FACING[f]); fm = FACING[f][0]
    cell = r.randint(0, 255); em.wb(0x3c38, cell & 15); em.wb(0x3c39, cell >> 4); em.wb(0x3c3a, cell)
    kind = r.choice([0x55, 0xaa, 0xff])
    em.wb(0x3c3c, fm & kind)
    lock = fm & 0x55 if r.random() < 0.9 else 0
    em.wb(0x3c10, (em.rb(0x3c10) & ~0x55 & 0x7f) | lock); em.wb(0x3dfa + cell, em.rb(0x3c10))
    for i in range(3): em.wb(DB + 0x1e + i, 1 if r.random() < 0.85 else r.choice([0, 2]))
    em.wb(DB + 0x30, r.choice([0, 0, 10, 50, 99, 100, 255]))
    em.wb(DB + 0x31, r.choice([0, 1, 2, 3, 5, 6, 9, 10, 15, 30, 255]))
    em.wb(DB + 0x2d, r.choice([0, 0, 50, 150, 250]))
    for a in members(em):
        em.wb(a + 0x18, r.choice([0, 3, 15, 60, 200]))     # bash: random(100) + this byte overflows
        em.wb(a + 0x6c, r.choice([0, 1, 30, 90, 150]))     # pick lock skill
        em.wb(a + 0x22, r.choice([0, 3, 10, 18, 25])); em.wb(a + 0x24, r.choice([1, 3, 8, 15, 40]))
        em.wb(a + 0x3f, r.choice([0, 0, 0, 0, 0x80, 0x40, 0x01, 0x20]))
        em.ww(a + 0x33, r.choice([1, 2, 5, 12, 40, 200]))
    for k in range(7): em.wb(0x3c95 + k, r.choice([0, 0, 10, 50, 100]))
    return ov

@unit('rttrap')
def _(n, rnd):
    from units_screen import Video
    from emu import Emu
    from harness import Rec
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    cov = Cover(e, [(0x3740, 0x4cd6)])
    left = set(TRAP_GOALS); tries = 0; reached = set()
    while len(out) < n and tries < 40 * n:
        tries += 1
        s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31); r0 = random.Random(s1)
        ovname = r0.choice(OVR_NAMES[:])
        if ovname == 'DEMON': continue
        k0 = r0.choice([0x42, 0x42, 0x55])
        keys = [k0] + ([r0.choice([0x31, 0x32, 0x33, 0x37, 0x1b])] if k0 == 0x55 else []) + [r0.choice(MOVES + YN) for _ in range(r0.randint(0, 3))] + [0x1b]
        polls = polls_for(r0, keys); kbk = r0.choice([0, 1, 1])
        def core(em, s1=s1, ovname=ovname, k0=k0):
            trap_core(random.Random(s1), em, ovname, k0)
        try:
            v, box = record_gate(Rc, e, vid, cov, 0x4cd9, {}, True, core, keys, polls, kbk, seed, s1 ^ 0x5a5a)
        except Exception:
            vid.on = False; continue
        if v is None: continue
        got = set(cov.s) & TRAP_GOALS
        new = got & left
        if not new and len(out) >= n // 2: continue
        left -= new; reached |= got
        finish_cp(v, box)
        scrub(v, box['fl'])
        ov = Ovr(ovname); rscrub(v, ov, NAMES.index(ovname.lower()))
        v['args'] = {'entry': 0x4cd9, 'ov': ovname, 'screen': NAMES.index(ovname.lower()), 'kind': 'trap', 'keys': keys, 'seed': seed, 'kbk': kbk,
                     'stops': list(TERMS_V6), 'enter': True, 'set': 6, 'loads': box['loads'], 'polls': polls, 'k0': k0, 'goals': len(new),
                     'sprung': 0x3d65 in cov.s, 'trap': 0x3749 in cov.s}
        if new: v['keep'] = True
        out.append(v)
    print('rttrap tries', tries, 'vectors', len(out), 'goal instructions reached', len(reached), 'of', len(TRAP_GOALS), flush=True)
    from units_battle import pack
    for v in out: pack(v)
    return out
