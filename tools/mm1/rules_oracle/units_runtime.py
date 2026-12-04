"""Remake run-time units (`mm1-x86-runtime`, docs/mm1/remake-plan.md round 2): whole runs of the game's code recorded with the **remake's own stub
set** (tools/mm1/remake/runtime.ts), so the engine's composition - text at the `puts` level with `ptext` / `ph2` / `cout` / `pdec` and their cursor
bookkeeping running for real, `home` / `outline` modelled, the file layer, the key script, the engine's terminals - is diffed against MM.EXE.

  rtcell  `stclr` CODE+0x11D3 on a special cell: dispatcher -> handler -> whatever MM.EXE screen it leads to (shops, temple, tavern, training,
          food, statue, retfmaze -> the inn), until an engine terminal (main-loop wait, inwait, draw, loadnext, encounter, alldead, inn exit)
  rtinn   the inn `town` 0x6036 (AL = town digit), the main menu body 0x5202 and `retfmaze` 0x5123 on a synthetic roster (names are synthetic letters)

Vectors carry no executed-code map (the replay fetches from the user's image) and no text bytes: the `puts` stub reads the string with raw
reads (not in the footprint) and logs [pointer, column, row, new column, new row]; the replay sets the recorded new cursor."""
from ovr import *
from units_ovr import pick_cell, tab_for, perturb_for
from unicorn.x86_const import UC_X86_REG_AX

TERMS = (0x4cd9, 0x4cdc, 0xf45, 0x509d, 0x2f87, 0x6555, 0x64a0, 0x530c, 0x5cc6)
RT_LEAVES = {
    0x1ab3: 'noises', 0x1ad6: 'dosound', 0xdc19: 'treaspix', 0xdc16: 'loadcas', 0xdc1c: 'monstpix', 0x43a8: 'clrbtm2', 0x4361: 'clrall7',
    0x43fd: 'setgraph', 0x4118: 'pnames', 0x43ba: 'clrtext4', 0x439b: 'clr13to19', 0x8377: 'delayt', 0x4384: 'clr40', 0x661: 'machdelay',
    0x6cfd: 'btmview', 0x83f0: 'namestxt', 0x835f: 'pall', 0x43c7: 'clr2024', 0x2461: 'delay', 0x837a: 'dl1', 0xc5ad: 'puttoscr',
    0x246b: 'clear7', 0x128c: 'getshape', 0x42ca: 'clrp2', 0x4200: 'pcomand', 0x418f: 'pnames2', 0x380: 'clearkey', 0x5c98: 'escbtm',
    0x6a6c: 'notparty', 0xdbe8: 'settext', 0x74b6: 'backview', 0x120d: 'scrn',
}

def puts_result(e):
    """the `puts` CODE+0xBCC cursor rule (runtime.ts putsModel), string read raw (not recorded)"""
    x, y = e.rw(0x10f), e.rw(0x111)
    ptr = e.rw(0x3bd4)
    if x >= 0x28: x = 0x27; y = (y - 1) & 0xffff
    raw = e.uc.mem_read(DS_BASE, 0x10000)
    p = ptr
    for _ in range(4096):
        c = raw[p & 0xffff]; p += 1
        if c == 0: break
        if c == 0x0d: x = 0; y = (y + 1) & 0xffff; continue
        x += 1
        if x >= 0x28: x = 0; y = (y + 1) & 0xffff
    return x, y

def install_rt(e, keys, kbk, tail=(0x59, 0x0d, 0x1b)):
    for off, n in RT_LEAVES.items():
        if n == 'noises': a = (lambda e: [e.regs()['ax'] & 255])
        elif n in ('treaspix', 'monstpix', 'delay', 'dl1'): a = (lambda e: [e.regs()['bx']])
        else: a = None
        e.stub(off, n, None, a)
    def home(em): e.wb(0x3bdc, 0); e.wb(0x3bdd, 0)
    e.stub(0x43e6, 'home', home, None)
    def outline(em): e.wb(0x3bdc, 0); e.wb(0x3bdd, 0); e.ww(0x3bdd, e.rw(0x3bb9))
    e.stub(0x445e, 'outline', outline, None)
    def puts_args(em):
        x1, y1 = puts_result(e); e.scratch['puts'] = (x1, y1)
        return [e.rw(0x3bd4), e.rw(0x10f), e.rw(0x111), x1, y1]
    def puts_fn(em): x1, y1 = e.scratch['puts']; e.ww(0x10f, x1); e.ww(0x111, y1)
    e.stub(0xbcc, 'puts', puts_fn, puts_args)
    w = WaitKeys(e, keys, tail=tail); e.stub(0x4582, 'wait_', w.fn, w.args)
    kb = KbHit(e, kbk); e.stub(0x306, 'mykbhit', kb.fn, kb.args)
    e.stub(0x188, 'readrost', None, None); e.stub(0x1ba, 'writrost', None, None)
    return w

def syn_items(e):
    """replace the 14-byte item names of both item tables (DS:0x917A ids 1..0x55, DS:0x9972 ids 0x56..0xFF; `getinfo` copies them) with
    synthetic letters, so no retail text enters a vector's footprint"""
    for base, cnt in ((0x917a, 0x55), (0x9972, 0xaa)):
        for i in range(cnt): e.uc.mem_write(DS_BASE + base + 24 * i, bytes([0x51 + i % 8] * 14))

def rt_vec(Rc, e, ip, setup, regs):
    e.uc.ctl_flush_tb()
    return Rc.run(ip, None, setup, stops=TERMS, regs_fn=lambda: regs, max_insn=2_000_000)

@unit('rtcell')
def _(n, rnd):
    e = Emu(); Rc = Rec(e); out = []
    while len(out) < n:
        ov = Ovr(rnd.choice(OVR_NAMES))
        if table_layout(ov) is None: continue          # DEMON: the typed-word gate is not run by the remake
        cell, mask = pick_cell(rnd, ov, tab_for(e, ov))
        keys = keyset(rnd); kbk = rnd.choice([0, 1, 1, 2]); seed = rnd.getrandbits(32)
        box = {}
        def setup(e):
            ov_state(e, random.Random(seed), ov); e.wb(0x3c3a, cell); e.wb(0x3c3d, mask); syn_items(e)
            e.stubs.clear(); box['w'] = install_rt(e, keys, kbk); e.scratch.clear()
        try: v = rt_vec(Rc, e, 0x11d3, setup, {})
        except Exception: continue
        if e.scratch.get('abort'): continue
        v['args'] = {'ov': ov.name, 'entry': 0x11d3, 'keys': box['w'].used, 'kbk': kbk, 'stops': list(TERMS)}
        out.append(v)
    return out

def syn_roster(e, r, town):
    """18 synthetic roster records (names are letters 'A'+slot repeated), town bytes, an empty or partial party"""
    for s in range(18):
        a = mkchar(e, r, rec_addr(s))
        e.wbytes(a, [0x41 + s] * r.randint(1, 15) + [0])
        e.wb(a + 0x7e, s)
        e.wb(0x45e8 + s, r.choice([town, town, town, 0, r.randint(1, 5)]))
    ins = [0xff] * 6
    if r.random() < 0.5:
        k = r.randint(1, 6)
        for i, s in enumerate(r.sample(range(18), k)): ins[i] = s
    e.wbytes(0x2395, ins)

@unit('rtinn')
def _(n, rnd):
    e = Emu(); Rc = Rec(e); out = []
    pool = [0x58, 0x1b, 0x0d, 0x43, 0x56] + list(range(1, 8)) + list(range(0x31, 0x37)) + list(range(0x41, 0x47))
    while len(out) < n:
        town = rnd.randint(1, 5)
        entry = rnd.choice([0x6036, 0x6036, 0x6036, 0x5202, 0x5123, 0x5123])
        keys = [rnd.choice(pool) for _ in range(rnd.choice([0, 1, 2, 3, 5, 8]))]
        seed = rnd.getrandbits(32)
        box = {}
        def setup(e):
            r = random.Random(seed)
            rnd_state(e, r); syn_items(e)
            syn_roster(e, r, town)
            e.wb(0x3bc0, 0)
            if entry == 0x5123:          # retfmaze: the party copies at DS:0x45FC + 0x80 i (with their roster slot at +0x7E)
                k = r.randint(1, 6)
                for i, s in enumerate(r.sample(range(18), k)):
                    a = 0x45fc + 0x80 * i
                    mkchar(e, r, a); e.wbytes(a, [0x61 + i] * 4 + [0]); e.wb(a + 0x7e, s)
                    e.ww(0x3ca8 + 2 * i, a)
                e.wb(0x3bc0, k)
            e.stubs.clear(); box['w'] = install_rt(e, keys, 1, tail=(0x01, 0x58, 0x1b, 0x30 + town)); e.scratch.clear()
        regs = {'ax': 0x30 + town} if entry != 0x5202 else {}
        try: v = rt_vec(Rc, e, entry, setup, regs)
        except Exception: continue
        if e.scratch.get('abort'): continue
        v['args'] = {'entry': entry, 'keys': box['w'].used, 'kbk': 1, 'stops': list(TERMS)}
        out.append(v)
    return out
