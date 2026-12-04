"""Pass 6 (`mm1-remake-image-explore`, docs/mm1/dosega/game-rules.md section 13): the explore commands and the screen loads as the remake now runs them,
recorded whole under Unicorn with video and the engine's stub set (units_battle.py `record`, set 5's drawn routines) plus `loadmaze`'s file layer:

  rtexplore  `inwait` CODE+0x4CDC with an explore key (the arrows -> `mforward` / back / the turns, the refused step `pblanks`, the edge loaders and
             `loadnext` 0x509D -> `loadmaze` -> `loadtype` -> `resfrinn` -> `draw`; R `rest` with its question; S `searchit` and a chest; B `bash`;
             U `unlock`), or `draw` 0xF45 on a special cell (a handler that reads a key goes on into `inwait` and the step), or the inn exit 0x64A0
             (`loadmaze` with area class 1 -> `loadtype` -> `resfrinn`), each with a key script.
Stops: runtime.ts `TERMINALS_V6` (the main loop's key wait 0x4CD9, `draw` 0xF45, the ageing hang 0x7100); a run entered at `draw` passes its own
entry. `readmaze_` CODE+0x142 and `ovloader_` CODE+0x1C are the file layer (runtime.ts `readMaze` / `ovLoad`): the MAZEDATA record into DS:0x3CFA, the
overlay's code into CS:0xF48F and data / bss into DS:0xC940, then a jump to the overlay's entry (its start-up code runs from the image).

No retail bytes in a vector: the bytes the file layer writes (the maze record, the overlay data) are taken out of `fin` / `wpre` / `wset` and kept as
one SHA-1 of their final values over the address list `fl` (runs); their pre-load values in `wpre` are given as 0. The overlay names the run loaded
are in `args.loads` (file names, as `args.ov`)."""
import random, hashlib, json, os
from units_battle import record, field, common_setup, keep, DRAWN_V5, battle_keys, TOWNS
from units_ovr import pick_cell, tab_for
from ovr import Ovr, keyset, CB, DB
from emu import CS_BASE, DS_BASE
from common import unit
from unicorn.x86_const import UC_X86_REG_SP, UC_X86_REG_AX

HERE = os.path.dirname(os.path.abspath(__file__))
MAZE = open(os.path.join(HERE, '..', '..', '..', 'data', 'mm1', 'dosega', 'MAZEDATA.DTA'), 'rb').read()
TERMS_V6 = (0x4cd9, 0xf45, 0x7100)
FACING = [[0xc0, 0x03, 0x30, 0x0c, 0x10, 0xff, 0x01, 0xf0], [0x30, 0xc0, 0x0c, 0x03, 0x01, 0x10, 0xf0, 0xff],
          [0x0c, 0x30, 0x03, 0xc0, 0xf0, 0x01, 0xff, 0x10], [0x03, 0x0c, 0xc0, 0x30, 0xff, 0xf0, 0x10, 0x01]]
TOWN_STARTS = [(0x04, 0x06), (0x03, 0x0c), (0x03, 0x02), (0x02, 0x08), (0x1a, 0x0b)]
KEYS0 = [0xc8, 0xc8, 0xc8, 0x0d, 0xd0, 0xcb, 0xcd, 0x08, 0x52, 0x52, 0x53, 0xd3, 0x42, 0x55]

def file_layer(box):
    """`readmaze_` / `ovloader_` stubs; box['fl'] collects the DS addresses they write, box['loads'] the overlay names"""
    def rm_args(e): return [e.rw(0x138), e.rw(0x13a)]
    def rm(e):
        off = (e.rw(0x13a) << 16) | e.rw(0x138)
        for i in range(0x200): e.wb(0x3cfa + i, MAZE[off + i] if off + i < len(MAZE) else 0); box['fl'].add(0x3cfa + i)
    def ol_args(e):
        sp = e.uc.reg_read(UC_X86_REG_SP)
        return [int.from_bytes(e.uc.mem_read(DS_BASE + sp + 2, 2), 'little')]
    def ol(e):
        uc = e.uc; sp = uc.reg_read(UC_X86_REG_SP)
        p = int.from_bytes(uc.mem_read(DS_BASE + sp + 2, 2), 'little')
        name = bytes(uc.mem_read(DS_BASE + p, 16)).split(b'\0')[0].decode('ascii').upper()
        ov = Ovr(name); box['loads'].append(name)
        uc.mem_write(CS_BASE + CB, ov.code); uc.ctl_flush_tb()
        for i, b in enumerate(ov.data + bytes(ov.bss)): e.wb(DB + i, b); box['fl'].add(DB + i)
        sp = (sp - 2) & 0xffff
        uc.mem_write(DS_BASE + sp, ov.entry.to_bytes(2, 'little')); uc.reg_write(UC_X86_REG_SP, sp)
    def install(e):
        box['fl'] = set(); box['loads'] = []
        e.stub(0x142, 'readmaze', rm, rm_args)
        e.stub(0x1c, 'ovloader', ol, ol_args)
    return install

def keyboard6(box, keys, polls, kbk):
    """set 6: `wait_` runs from the image; `mykbhit` from `wait_` (return 0x4589) answers "no key" polls[i] times then "key" (a wait with no key left
    stops the run at its first poll: the sentinel WAIT, as runtime.ts throws NeedKey there); `mygetch` gives the next key; other `mykbhit` callers keep
    KbHit(kbk) (runtime.ts `rtStubs` set 6)"""
    from ovr import KbHit
    def install(e):
        q = list(keys); st = {'left': -1, 'i': 0}
        kb = KbHit(e, kbk)
        def ret(em, k=0): return int.from_bytes(em.uc.mem_read(DS_BASE + em.uc.reg_read(UC_X86_REG_SP) + k, 2), 'little')
        def kargs(em):
            if ret(em) == 0x4589:
                if st['left'] < 0:
                    if not q: em.scratch['out'] = True; return []
                    st['left'] = polls[st['i']] if st['i'] < len(polls) else 0
                if st['left'] > 0: st['left'] -= 1; v = 0
                else: v = 0xff
                em.scratch['kb'] = v; return [v]
            return kb.args(em)
        def kfn(em):
            if em.scratch.get('out'):
                em.log.pop(); em.stopped_at = 0x4582; em.uc.emu_stop(); return
            em.uc.reg_write(UC_X86_REG_AX, (em.uc.reg_read(UC_X86_REG_AX) & 0xff00) | em.scratch['kb'])
        def gargs(em):
            if ret(em) == 0x45a3: st['left'] = -1
            elif not q: em.scratch['out'] = True; return []
            k = q.pop(0); st['i'] += 1; em.scratch['key'] = k
            return [k]
        def gfn(em):
            if em.scratch.get('out'):
                em.log.pop(); em.stopped_at = 0x4582; em.uc.emu_stop(); return
            em.uc.reg_write(UC_X86_REG_AX, em.scratch['key'] & 0xff)
        e.stubs.pop(0x4582, None)
        e.stub(0x306, 'mykbhit', kfn, kargs)
        e.stub(0x349, 'mygetch', gfn, gargs)
    return install

def runs(addrs):
    out = []
    for a in sorted(addrs):
        if out and out[-1][0] + out[-1][1] == a: out[-1][1] += 1
        else: out.append([a, 1])
    return out

def scrub(v, fl):
    """the file layer's bytes out of the footprint: one hash of their final values, pre-load values 0"""
    if not fl: return
    final = {}
    for a in fl:
        s = str(a)
        if s in v['fin']: final[a] = v['fin'].pop(s)
        elif s in v['wpre']: final[a] = v['wpre'][s]
        elif s in v['init']: final[a] = v['init'][s]
        else: final[a] = 0
        if s in v['wpre']: v['wpre'][s] = 0
        if a in v['wset']: v['wset'].remove(a)
    v['fl'] = runs(fl)
    v['flh'] = hashlib.sha1(bytes(final[a] for a in sorted(fl))).hexdigest()

@unit('rtexplore')
def _(n, rnd):
    from units_screen import Video
    from emu import Emu
    from harness import Rec
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    while len(out) < n:
        s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31)
        r0 = random.Random(s1)
        kind = r0.choice(['inwait'] * 6 + ['draw', 'draw', 'innexit'])
        k0 = r0.choice(KEYS0)
        if kind == 'inwait' and r0.random() < 0.3: k0 = 0xc8
        edge = kind == 'inwait' and k0 in (0xc8, 0x0d, 0xd0) and r0.random() < 0.7
        chest = kind == 'inwait' and k0 in (0x53, 0xd3) and r0.random() < 0.6
        town = kind == 'innexit' or r0.random() < 0.35
        if kind == 'inwait' and k0 == 0x52: keys = [r0.choice([0x59, 0x59, 0x4e, 0x20])] + (battle_keys(r0, r0.choice([0, 1])) if r0.random() < 0.3 else [])
        elif chest: keys = [r0.choice([0x31, 0x32, 0x33, 0x1b]), r0.choice([0x31, 0x32, 0x1b])] + keyset(r0)
        else: keys = keyset(r0) + [r0.choice([0xc8, 0xcb, 0xcd, 0x1b]) for _ in range(r0.choice([0, 1, 2]))]
        keys += [0x1b]
        if kind == 'inwait': keys = [k0] + keys          # the main loop's own key wait `wait1` 0x4CD9 reads it (set 6: `wait_` from the image)
        polls = [r0.choice([0, 1, 2, 5, 40, 255, 256, r0.randint(0, 1023)]) for _ in keys]
        kbk = r0.choice([0, 1, 1])
        box = {}
        inst = file_layer(box)
        town_i = r0.randint(0, 4)
        def setup_fn(em, s1=s1, edge=edge, chest=chest, town=town, kind=kind):
            r = random.Random(s1)
            ov = field(em, r, [TOWNS[town_i]] if kind == 'innexit' else TOWNS if town else None); setup_fn.ov = ov.name
            f = r.randint(0, 3)
            if edge:
                # stand on the edge square the facing points off (north = y 15, east = x 15, south = y 0, west = x 0; back steps the other way)
                fwd = (f if k0 != 0xd0 else (f + 2) % 4)
                if fwd == 0: em.wb(0x3c39, 15)
                elif fwd == 1: em.wb(0x3c38, 15)
                elif fwd == 2: em.wb(0x3c39, 0)
                else: em.wb(0x3c38, 0)
            em.wbytes(0x3c3d, FACING[f])
            if kind == 'draw':
                cell, mask = pick_cell(r, ov, tab_for(em, ov))
                em.wb(0x3c38, cell & 15); em.wb(0x3c39, cell >> 4); em.wb(0x3c3d, mask)
                em.wb(0x3dfa + cell, em.rb(0x3dfa + cell) | 0x80)
            em.wb(0x3c18, 0)
            for i in range(8): em.wb(0x3c78 + i, (r.choice([0, 1, 3, 20]) if chest and i >= 2 else 0))
            common_setup(em, r)
        kbd = keyboard6(box, keys, polls, kbk)
        def extra(em): inst(em); kbd(em)
        setup_fn.keys = keys; setup_fn.kbk = kbk; setup_fn.drawn = DRAWN_V5; setup_fn.extra = extra
        entry, regs = (0xf45, {}) if kind == 'draw' else (0x64a0, {'ax': TOWN_STARTS[town_i][0], 'bx': TOWN_STARTS[town_i][1]}) if kind == 'innexit' else (0x4cd9, {})
        setup_fn.enter = entry
        try:
            v = record(Rc, e, vid, entry, setup_fn, regs, seed, TERMS_V6)
        except Exception:
            vid.on = False; continue
        if v is None: continue
        scrub(v, box['fl'])
        v['args'] = {'entry': entry, 'ov': setup_fn.ov, 'kind': kind, 'keys': keys, 'seed': seed, 'kbk': kbk,
                     'stops': list(TERMS_V6), 'enter': True, 'set': 6, 'loads': box['loads'], 'polls': polls, 'k0': k0}
        out.append(v)
    keep(out, lambda v: (v['args']['kind'], v['out']['stop'], len(v['args']['loads']) > 0, any(c[0] == 'readpix' for c in v['calls'])))
    return out

def name_script(r):
    """a typed name for `create`'s name line 0x5717: upper and lower case letters, digits and punctuation (0x20..0x7A are stored), keys the line
    ignores (controls, 0x7B..0x7E), Backspace 8 (the game clears the whole name and asks again), Enter on an empty line (ignored), over-long runs (the
    line ends itself at 15); random letters only"""
    out = []
    for _ in range(r.choice([1, 1, 2, 3])):
        n = r.choice([0, 1, 3, 6, 12, 15, 16, 20])
        for _ in range(n):
            out.append(r.choice([r.randint(0x41, 0x5a), r.randint(0x41, 0x5a), r.randint(0x61, 0x7a), r.randint(0x20, 0x40),
                                 r.choice([0x01, 0x07, 0x09, 0x1f, 0x7b, 0x7e, 0x80, 0xc8])]))
        out.append(r.choice([0x08, 0x08, 0x0d, 0x0d, 0x0d]))
    if r.random() < 0.15: out.insert(r.randint(0, len(out)), 0x1b)
    return out

@unit('rtname')
def _(n, rnd):
    """character creation from `create` CODE+0x530C as the engine runs it (set 6: `wait_` from the image with poll counts; video): the stat roll and
    the class / race / alignment / sex choices with digit keys (a few, the ineligible ones are ignored), Esc / Enter rerolls, then the name line with
    `name_script`, the Y / N question and whatever follows (the commit through `writrost_`, the main menu)"""
    from units_screen import Video
    from emu import Emu
    from harness import Rec
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    while len(out) < n:
        s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31)
        r0 = random.Random(s1)
        keys = [r0.choice([0x0d, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37]) for _ in range(r0.choice([1, 2, 4]))]
        keys += [r0.choice([0x31, 0x32, 0x33, 0x34, 0x35]) for _ in range(r0.choice([1, 2, 3]))]   # race
        keys += [r0.choice([0x31, 0x32, 0x33]) for _ in range(r0.choice([1, 2]))]                # alignment
        keys += [r0.choice([0x31, 0x32]) for _ in range(r0.choice([1, 2]))]                      # sex
        keys += name_script(r0)
        keys += [r0.choice([0x59, 0x59, 0x4e, 0x20])] + [r0.choice([0x1b, 0x43, 0x56, 0x0d]) for _ in range(r0.choice([0, 1, 2]))]
        polls = [r0.choice([0, 1, 2, 5, 40, 255, 256, r0.randint(0, 1023)]) for _ in keys]
        kbk = r0.choice([0, 1, 1])
        box = {}
        inst = file_layer(box)
        def setup_fn(em, s1=s1):
            r = random.Random(s1)
            setup_fn.ov = field(em, r).name
            for i in range(18):                     # the roster buffer: some lines free (zero), the rest synthetic bytes
                a = 0x3cfa + 0x80 * i
                if r.random() < 0.5: em.wbytes(a, bytes(0x80))
            common_setup(em, r)
        kbd = keyboard6(box, keys, polls, kbk)
        def extra(em): inst(em); kbd(em)
        setup_fn.keys = keys; setup_fn.kbk = kbk; setup_fn.drawn = DRAWN_V5; setup_fn.extra = extra; setup_fn.enter = 0x530c
        try:
            v = record(Rc, e, vid, 0x530c, setup_fn, {}, seed, TERMS_V6)
        except Exception:
            vid.on = False; continue
        if v is None: continue
        scrub(v, box['fl'])
        v['args'] = {'entry': 0x530c, 'ov': setup_fn.ov, 'kind': 'name', 'keys': keys, 'seed': seed, 'kbk': kbk,
                     'stops': list(TERMS_V6), 'enter': True, 'set': 6, 'loads': box['loads'], 'polls': polls}
        out.append(v)
    keep(out, lambda v: (v['out']['stop'], any(c[0] == 'writrost' for c in v['calls']), 0x08 in v['args']['keys']))
    return out
