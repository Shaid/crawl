"""The encounter and the battle drawn by the game (`mm1-remake-battle-screen`, docs/mm1/remake-plan.md round 4), and whole engine-composed runs with
video (`mm1-remake-rtview`). Every vector runs the game's code in Unicorn with EGA video memory, the back buffer and the shape segments mapped (the
units_screen.py `Video` model and `ega_setup`), with **the remake's own video stub set** (tools/mm1/remake/runtime.ts `rtStubs` with `video` and the
picture files): the screen routines, `puts` and the battle display routines (`pmonst`, `pmonname`, `pcharn`, `pcharco`, `pnums`, `pround`, `pinit`,
`pdatal`, `puttoscr`, the option lines) run for real; the sound / timing / keyboard leaves and the file layer are stubbed; `readpix_` (the WALLPIX /
MONPIX file layer) fills `compbuf_` with synthetic bytes from the recorded seed, so `uncomp` and the picture blits (`monstpix`, `getshape`) run for real
on them; `wait_` reads the key script and the run **stops at 0x4582** when the script is out (that call is not logged: the engine's player-input
boundary); `mykbhit` answers "no key" once, then "key". Stops: the engine's video terminals (runtime.ts `TERMINALS_V`).

  rtbattle  `encounter` CODE+0x2F87 (the group, `monstpix`, the greeting, `loadcom` -> `combat` -> the round driver -> `victory` / `runcomb` ->
            `resorlp2` -> `draw`) from a field state with a real overlay; or the round driver `topround` 0x9799 from a mid-battle state
            (units_loop.py `battle_state`); keys: greeting answers and battle commands.
  rtview    what the engine composes after a command: `draw` CODE+0xF45 on a random square of a random overlay (the view, `stclr`, a special cell's
            handler, the wandering-encounter flag DS:3C18 -> `encountr` -> the battle, else the main loop's key wait), or `inwait` 0x4CDC with an
            explore key (the quick reference, order, protect, a character sheet, cast ...), each with a key script.

Recorded: the DS footprint (Rec), the call log, every `out` (port, byte) and `int`, SHA-1 of the four planes and of the back buffer. No retail text or
art: the fonts and the party / item names are synthetic, `readpix_` gives synthetic bytes, and two passes find every run of three or more letters the
run reads (monster names, messages, the command table) and the recorded pass runs with them replaced; vectors whose recorded pass still reads an
unsynthesized letter run are dropped."""
import random, hashlib, json
from units_screen import *
from units_loop import battle_state, command
from units_runtime import RT_LEAVES, syn_items
from units_shops import KEYSETS
from unicorn.x86_const import UC_X86_REG_AX, UC_X86_REG_SP

# the remake's video stub set (runtime.ts): DRAWN + puttoscr run for real, pictures for real with `readpix_` replaced
DRAWN_V = DRAWN | {'puttoscr'}
# round 5's set (runtime.ts `rtStubs`, `set` 5): `clear7` CODE+0x246B (the bottom text clear; callers: the tavern 0x2560, a statue 0x27AA, 0x29F4) and `backview`
# CODE+0x74B6 (the character sheet's way back after a command) run for real too
DRAWN_V5 = DRAWN_V | {'clear7', 'backview'}
PICTURES = {'getshape', 'monstpix', 'treaspix', 'loadcas'}
TERMS_V = (0x4cd9, 0x4cdc, 0xf45, 0x509d, 0x6555, 0x64a0)
WAIT = 0x4582

def readpix_fill(seed):
    """`readpix_` 0x231 stub: a synthetic picture entry - u16 length into DS:0xD06 (`lengthh_`) and that many bytes into DS:0x5238 (`compbuf_`):
    `uncomp`'s own run form (the escape byte DS:0xD08, a count, a value) and literals, from the recorded seed and the call number (the replay derives
    the same bytes: runtime-side `synthPix`). Written through the tracked memory, so they are writes of the run."""
    st = {'n': 0}
    def fn(e):
        k = st['n']; st['n'] += 1
        esc = e.rb(0xd08)
        b = synth_pix(seed + 101 * k, esc)
        e.ww(0xd06, len(b))
        for i, x in enumerate(b): e.wb(0x5238 + i, x)
    def args(e):
        sp = e.uc.reg_read(UC_X86_REG_SP)
        return [e.rw(sp + 2), e.rw(0x90b8)]
    return fn, args

def synth_pix(seed, esc):
    """runs of (esc, count, value) with a literal byte now and then (never the escape byte); 96 tokens, about 0x5000 bytes of output, more than any
    picture takes"""
    raw = lcg(seed, 4 * 96); out = []
    for i in range(96):
        a, b, c, d = raw[4 * i:4 * i + 4]
        if a < 40:
            out.append(b if b != esc else (b ^ 1))
        else:
            out += [esc, c, d]
    return out

def video_stubs(e, keys, seed, kbk=1, drawn=DRAWN_V):
    for off, n in RT_LEAVES.items():
        if n in drawn or n in PICTURES: continue
        a = (lambda e: [e.regs()['ax'] & 255]) if n == 'noises' else (lambda e: [e.regs()['bx']]) if n in ('delay', 'dl1') else None
        e.stub(off, n, None, a)
    e.stub(0x197b, 'noteoff', None, None)
    fn, args = readpix_fill(seed); e.stub(0x231, 'readpix', fn, args)
    q = list(keys)
    def wargs(em):
        if not q:
            em.scratch['out'] = True
            return []
        k = q.pop(0); em.scratch['key'] = k
        return [k]
    def wfn(em):
        if em.scratch.get('out'):
            em.log.pop(); em.stopped_at = WAIT; em.uc.emu_stop(); return
        em.uc.reg_write(UC_X86_REG_AX, (em.uc.reg_read(UC_X86_REG_AX) & 0xff00) | em.scratch['key'])
    e.stub(WAIT, 'wait_', wfn, wargs)
    # round 5: `mygetch` CODE+0x349, read directly only by `alldead`'s Enter wait (0x6622; every other caller is `wait_` or a stubbed leaf): the
    # next key of the same script; out of keys -> the run stops at the WAIT sentinel like `wait_` (runtime.ts `rtStubs` with video)
    def gargs(em):
        if not q:
            em.scratch['out'] = True
            return []
        k = q.pop(0); em.scratch['key'] = k
        return [k]
    def gfn(em):
        if em.scratch.get('out'):
            em.log.pop(); em.stopped_at = WAIT; em.uc.emu_stop(); return
        em.uc.reg_write(UC_X86_REG_AX, em.scratch['key'] & 0xff)
    e.stub(0x349, 'mygetch', gfn, gargs)
    kb = KbHit(e, kbk); e.stub(0x306, 'mykbhit', kb.fn, kb.args)
    e.stub(0x188, 'readrost', None, None); e.stub(0x1ba, 'writrost', None, None)

TOWNS = ['SORPIGAL', 'PORTSMIT', 'ALGARY', 'DUSK', 'ERLIQUIN']

def field(e, r, names=None):
    """a party in the field (synthetic names, copies at DS:0x45FC + 0x80 i) on a random overlay screen"""
    ov = Ovr(r.choice(names or OVR_NAMES)); ov_state(e, r, ov)
    party(e, r)
    if e.rb(0x3bc0) == 0: e.wb(0x3bc0, r.randint(1, 6))
    n = e.rb(0x3bc0)
    for i in range(n):
        a = e.rw(0x3ca8 + 2 * i)
        e.wb(a + 0x24, r.choice([1, 1, 2, 3, 5, 8, 12, r.randint(1, 30)]))
        e.wb(a + 0x3f, r.choice([0, 0, 0, 0, 0x40, 0x80, 0x01, r.getrandbits(8)]))
        e.ww(a + 0x33, r.choice([5, 12, 30, 80, r.randint(1, 300)]))
        e.wb(a + 0x1e, r.choice([3, 8, 12, 15, 18, 25, r.randint(1, 40)]))
    e.wb(0x3c19, r.choice([0, 0, 0, 1, 0x80, r.getrandbits(8)]))
    e.wb(0x3ca0, r.choice([0, 0, 1])); e.wb(0x3c21, 0)
    e.wb(0x3c81, r.randint(0, 3))
    for k in (0x17e0, 0x17e1, 0x17e2): e.wb(k, 0)
    e.wb(0x3c38, r.randint(0, 15)); e.wb(0x3c39, r.randint(0, 15)); e.wb(0x3c9c, r.choice([0, 0, 1, 5]))
    return ov

def battle_keys(r, n=None):
    keys = []
    if r.random() < 0.85: keys.append(r.choice([0x41, 0x41, 0x41, 0x42, 0x52, 0x53, 0x59, 0x4e]))
    for _ in range(n if n is not None else r.choice([0, 1, 2, 3, 5, 8, 12, 20])):
        keys += command(r, 5, 6)
    return keys

def common_setup(e, r):
    ega_setup(e); e.log.clear()
    syn_fonts(e); syn_items(e)
    for i in range(16): syn_text(e, e.rw(0x1dd2 + 2 * i))

def record(Rc, e, vid, entry, setup_fn, regs, seed, stops):
    """two passes (three at most): the recorded pass runs with every letter run the previous pass read replaced (see the module comment)"""
    box = {'syn': set()}
    def setup(em):
        setup_fn(em)
        for a in sorted(box['syn']): em.wb(a, (em.rb(a) & 0x80) | (0x41 + a % 26))
        em.stubs.clear(); em.scratch.clear()
        video_stubs(em, box['keys'], seed, box.get('kbk', 1), getattr(setup_fn, 'drawn', DRAWN_V))
        if getattr(setup_fn, 'extra', None): setup_fn.extra(em)     # pass 6: more stubs (units_explore.py: `loadmaze`'s file layer)
        vid.reset(seed); vid.on = True
        em.enter_ip = getattr(setup_fn, 'enter', None)
    box['keys'] = setup_fn.keys; box['kbk'] = getattr(setup_fn, 'kbk', 1)
    v = None
    for _ in range(3):
        e.uc.ctl_flush_tb()
        v = Rc.run(entry, None, setup, regs_fn=lambda: regs, max_insn=60_000_000, stops=stops)
        new = set(a for a in letter_runs({int(k): x for k, x in v['init'].items()}) if a < 0xe000) - box['syn'] - getattr(setup_fn, 'nosyn', set())
        if not new: break
        box['syn'] |= new
    else:
        return None
    vid.on = False
    if e.scratch.get('abort'): return None
    res = vid.result()
    if res['over'] or res['reads']: return None
    # the port writes as a hash and a count (a battle makes thousands of map-mask writes)
    res['ph'] = hashlib.sha1(json.dumps(res['ports'], separators=(',', ':')).encode()).hexdigest(); res['pn'] = len(res['ports']); del res['ports']
    v['video'] = res
    return v

@unit('rtbattle')
def _(n, rnd):
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    while len(out) < n:
        s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31)
        mid = rnd.random() < 0.35
        r0 = random.Random(s1)
        keys = battle_keys(r0)
        def setup_fn(em, s1=s1, mid=mid):
            r = random.Random(s1)
            if mid:
                battle_state(em, r)
                party_names = [em.rw(0x3ca8 + 2 * i) for i in range(em.rb(0x3bc0))]
                for a in party_names: em.wbytes(a, [0x41 + r.randint(0, 25) for _ in range(r.randint(1, 15))] + [0])
            else:
                setup_fn.ov = field(em, r).name
            common_setup(em, r)
        setup_fn.keys = keys; setup_fn.ov = None
        entry = 0x9799 if mid else 0x2f87
        try:
            v = record(Rc, e, vid, entry, setup_fn, {}, seed, TERMS_V)
        except Exception:
            vid.on = False; continue
        if v is None: continue
        v['args'] = {'entry': entry, 'ov': setup_fn.ov, 'keys': keys, 'seed': seed, 'kbk': 1, 'stops': list(TERMS_V)}
        out.append(v)
    keep(out, lambda v: (v['args']['entry'], v['out']['stop']))
    return out

# round 5 (`mm1-remake-alldead`): the engine's video terminals without `alldead` (runtime.ts TERMINALS_V)
TERMS_V5 = (0x4cd9, 0x4cdc, 0xf45, 0x509d, 0x64a0)
MENU_KEYS = [0x31, 0x32, 0x33, 0x34, 0x35, 0x43, 0x56, 0x1b, 0x20, 0x4e, 0x58, 0x41]

@unit('rtdead')
def _(n, rnd):
    """the party's death: `alldead` CODE+0x6555 entered directly from a field state (a trap or a handler's wipe), or the round driver from a
    mid-battle state with the party at 1 HP and only Block / Run keys (the monsters finish it: `doneatm` -> `alldead`); then the death screen
    (`ptext` lines, `loadgo`, the Enter wait through `mykbhit` / `mygetch`), `gostart` -> the main menu, and whatever the menu keys lead to (a town's
    inn, creation, view all) until the script runs out or a terminal"""
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    while len(out) < n:
        s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31)
        mid = rnd.random() < 0.4
        r0 = random.Random(s1)
        pre = [r0.choice([0x42, 0x42, 0x52]) for _ in range(r0.choice([4, 8, 16, 30]))] if mid else []
        keys = pre + [r0.choice([0x20, 0x41, 0x1b, 0x31]) for _ in range(r0.choice([0, 0, 1, 2]))] + ([0x0d] if r0.random() < 0.85 else [])
        keys += [r0.choice(MENU_KEYS) for _ in range(r0.choice([0, 1, 2, 4]))]
        def setup_fn(em, s1=s1, mid=mid):
            r = random.Random(s1)
            if mid:
                battle_state(em, r)
                for i in range(em.rb(0x3bc0)):
                    a = em.rw(0x3ca8 + 2 * i)
                    em.wbytes(a, [0x41 + r.randint(0, 25) for _ in range(r.randint(1, 15))] + [0])
                    em.ww(a + 0x33, 1); em.wb(a + 0x3f, r.choice([0, 0, 0x40]))
                    em.wb(a + 0x6a, 0); em.wb(a + 0x6b, 0)
            else:
                setup_fn.ov = field(em, r).name
            common_setup(em, r)
        setup_fn.keys = keys; setup_fn.ov = None; setup_fn.drawn = DRAWN_V5
        entry = 0x9799 if mid else 0x6555
        try:
            v = record(Rc, e, vid, entry, setup_fn, {}, seed, TERMS_V5)
        except Exception:
            vid.on = False; continue
        if v is None: continue
        if mid and not any(c[0] == 'mygetch' for c in v['calls']) and v['out']['stop'] != WAIT: continue
        v['args'] = {'entry': entry, 'ov': setup_fn.ov, 'keys': keys, 'seed': seed, 'kbk': 1, 'stops': list(TERMS_V5), 'set': 5}
        out.append(v)
    keep(out, lambda v: (v['args']['entry'], v['out']['stop'], sum(1 for c in v['calls'] if c[0] == 'mygetch') > 0))
    return out

EXPLORE_KEYS = [0x51, 0x4f, 0x50, 0x56, 0x55, 0x43, 0x31, 0x32, 0x33, 0x4e, 0x0d, 0x20]

@unit('rtview')
def _(n, rnd): return rtview(n, rnd, 4)

@unit('rtview5')
def _(n, rnd):
    """rtview with round 5's stub set (`clear7` and `backview` drawn) and terminals (no `alldead`): the town handlers' menus and the character
    sheet's commands as the engine now composes them"""
    return rtview(n, rnd, 5)

def rtview(n, rnd, sset):
    e = Emu(); Rc = Rec(e); vid = Video(e); out = []
    while len(out) < n:
        s1 = rnd.getrandbits(32); seed = rnd.getrandbits(31)
        kind = rnd.choice(['draw', 'draw', 'draw', 'inwait'])
        r0 = random.Random(s1)
        enc = kind == 'draw' and r0.random() < 0.3
        special = kind == 'draw' and not enc and r0.random() < 0.5
        k0 = r0.choice(EXPLORE_KEYS)
        town = sset == 5 and r0.random() < 0.6
        if sset == 5 and kind == 'inwait' and r0.random() < 0.6: k0 = r0.choice([0x31, 0x32, 0x33])   # a character sheet and its commands
        # round 5: the tavern 0x2544 on a town screen, one of `clear7`'s three callers (0x2560 tavern, 0x27AA statue, 0x29F4)
        if sset == 5 and town and kind == 'draw' and not enc and r0.random() < 0.35: kind = 'tavern'
        keys = (battle_keys(r0, r0.choice([0, 1, 3])) if enc else KEYSETS['tavern'](r0) if kind == 'tavern' else keyset(r0)) + [0x1b, 0x1b]
        kbk = r0.choice([0, 1, 1])
        def setup_fn(em, s1=s1, enc=enc, special=special, town=town):
            r = random.Random(s1)
            ov = field(em, r, TOWNS if town else None); setup_fn.ov = ov.name
            if special:
                cell, mask = pick_cell(r, ov, tab_for(em, ov))
                # stand on that cell: DS:3C38 / 3C39 from the cell number (cell = 16 y + x)
                em.wb(0x3c38, cell & 15); em.wb(0x3c39, cell >> 4); em.wb(0x3c3d, mask)
                em.wb(0x3dfa + cell, em.rb(0x3dfa + cell) | 0x80)
            em.wb(0x3c18, 1 if enc else 0)
            common_setup(em, r)
        entry, regs = (0xf45, {}) if kind == 'draw' else (0x2544, {}) if kind == 'tavern' else (0x4cdc, {'ax': k0})
        setup_fn.keys = keys; setup_fn.kbk = kbk; setup_fn.enter = entry
        if sset == 5: setup_fn.drawn = DRAWN_V5
        stops = TERMS_V5 if sset == 5 else TERMS_V
        try:
            v = record(Rc, e, vid, entry, setup_fn, regs, seed, stops)
        except Exception:
            vid.on = False; continue
        if v is None: continue
        v['args'] = {'entry': entry, 'ov': setup_fn.ov, 'kind': kind, 'keys': keys, 'seed': seed, 'kbk': kbk,
                     'stops': list(stops), 'enter': True}
        if sset == 5: v['args']['set'] = 5
        out.append(v)
    keep(out, lambda v: (v['args']['kind'], v['out']['stop'], any(c[0] == 'readpix' for c in v['calls'])))
    return out

def keep(out, sig):
    seen = set()
    for v in out:
        k = sig(v)
        if k not in seen: seen.add(k); v['keep'] = True
    for v in out: pack(v)

def pack(v):
    """init / wpre / fin as runs [start, hex bytes] (a picture writes thousands of consecutive bytes); __tests__/rtbattle.test.ts unpacks them"""
    for f in ('init', 'wpre', 'fin'):
        m = v[f]; out = []
        for k in sorted(map(int, m)):
            if out and out[-1][0] + len(out[-1][1]) // 2 == k: out[-1][1] += '%02x' % m[str(k)]
            else: out.append([k, '%02x' % m[str(k)]])
        v[f] = out
    v['packed'] = True
