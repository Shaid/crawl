"""Combat loop units (`mm1-combat-loop`): the battle set-up `combat` CODE+0x9736..0x9799 and the round driver from `topround`
CODE+0x9799 (party actor pick, `poption`, the command dispatch `getcharg` 0x9809, attack / fight / shoot / block / run / delay /
exchange / cast, the monster actor pick, `ability`, missile check `chkmisl` 0xAE83, target pick 0x9BB1, `frommiss` 0x9C9E,
`doneatm` 0x9E94, end of round 0x9F1A) run whole, with every already-verified piece executed for real.

Stubbed: only the screen / sound / timing leaves (logged) and `wait_` (scripted keys).  Two "screen" routines are game state and are
stubbed WITH their writes, so their log names stay the ones the sub-ports use: `clropt` 0xBFD1 (option letters DS:38B4..38B7 = 0x20, which
`getcharg` tests) and `clragone` 0xBFE9 (clears the acted flags DS:3855..385A party / 385B..3869 monsters at a new round; the earlier
`roundend` / `regenmon` units stubbed it as a pure UI call, so a round never reset them there).  The display routines' own scratch writes
(`pmonst` -> setmony2 DS:3CB4/38B2, 3BB8/3BBA; `pmonname` 38BA/38C9..; `pcharco` 38BC; `clearkey` DS:0x61) are not modelled.
Stops: 0x9FC1 battle won (the verified `victory` unit continues from there), 0xA242 `runcomb` (the party left), 0x6555 `alldead`,
and 0x4582 = the key script ran out at a `wait_` (the engine's player-input boundary; that wait_ call is not logged).
Retail text never enters a vector: the attack-verb list DS:0x30FB..0x3188 that the target code walks is overwritten with
synthetic letters (NUL positions kept)."""
from common import *
from unicorn.x86_const import UC_X86_REG_AX
from units_combat import mon_setup, party_fx, MONBASE, MONSLOT, MONTAB, NMON
from units_spells import party_setup, PARTYTAB, NPARTY, CURIDX

def clropt_fn(e):
    for a in (0x38b4, 0x38b5, 0x38b6, 0x38b7): e.wb(a, 0x20)

def clragone_fn(e):
    for a in range(0x3855, 0x385b): e.wb(a, 0)
    for a in range(0x385b, 0x386a): e.wb(a, 0)

LOOP_UI = [PTEXT, ('cout', 0x3fff, None, lambda e: [e.regs()['ax'] & 255]), uistub('pdec', 0x4030), ('clropt', 0xbfd1, clropt_fn, None),
           uistub('escl', 0xbf94), uistub('escleft', 0xbf8e), uistub('noises', 0x1ab3), ('dosound', 0x1ad6, None, lambda e: [e.regs()['ax']]),
           uistub('delay', 0xc219), uistub('pmonst', 0xb958), ('pmonname', 0xba6b, None, lambda e: [e.regs()['bp']]), uistub('pcharn', 0xbb02),
           uistub('pnums', 0xb79f), uistub('puttoscr', 0xc5ad), uistub('pround', 0xb776), uistub('pinit', 0xb892), ('clragone', 0xbfe9, clragone_fn, None),
           uistub('pcharco', 0xbd9a), uistub('clearkey', 0x0380), uistub('home', 0x43e6), uistub('pdatal', 0xb6ce)]
LOOP_STOPS = (0x9fc1, 0xa242, 0x6555)
WAIT = 0x4582
LOOP_MAX = 300_000

def loop_wait(keys):
    """wait_ stub: next scripted key in AL; when the script is exhausted the run stops here (stop 0x4582, call not logged)"""
    q = list(keys)
    def args(em):
        if not q:
            em.scratch['out'] = True
            return []
        k = q.pop(0); em.scratch['key'] = k
        return [k]
    def fn(em):
        if em.scratch.get('out'):
            em.log.pop()
            em.stopped_at = WAIT
            em.uc.emu_stop()
            return
        em.uc.reg_write(UC_X86_REG_AX, (em.uc.reg_read(UC_X86_REG_AX) & 0xff00) | em.scratch['key'])
    return ('wait_', WAIT, fn, args)

def synth_text(e, r):
    for a in range(0x30fb, 0x3189):
        if e.rb(a) != 0: e.wb(a, 0x61 + r.randint(0, 25))

def battle_state(e, r):
    """a mid-battle state: party (1..6), monsters (1..15) in the 32-byte slots, thresholds, rank flags, acted flags"""
    rnd_state(e, r)
    a, n = party_setup(e, r)
    for i in range(n):
        ra = e.rw(PARTYTAB + 2 * i)
        e.wb(ra + 0x1e, r.choice([0, 3, 8, 12, 15, 18, 25, 40, r.randint(1, 60)]))        # current speed
        e.wb(ra + 0x3f, r.choice([0, 0, 0, 0, 0, 0x01, 0x40, 0x80, 0xc0, 0x20, r.getrandbits(8)]))
        e.ww(ra + 0x33, r.choice([1, 5, 12, 30, 80, 300, r.randint(0, 600)]))
        e.wb(ra + 0x68, r.choice([2, 4, 6, 8, 12, r.randint(0, 30)])); e.wb(ra + 0x69, r.choice([0, 0, 1, 2, 5, r.randint(0, 20)]))
        e.wb(ra + 0x6a, r.choice([0, 0, 4, 6, r.randint(0, 20)])); e.wb(ra + 0x6b, r.choice([0, 0, 1, 3]))
        if r.random() < 0.5: e.ww(ra + 0x2b, r.choice([0, 0, 3, 10, 50]))
        e.wb(ra + 0x30, r.choice([0, 1, 2, 3, 7]))
    cnt = r.choice([1, 1, 2, 3, 4, 5, 6, 8, 10, 15, r.randint(1, 15)])
    mon_setup(e, r, cnt)
    for k in range(15):
        ma = MONBASE + MONSLOT * k
        e.wb(ma + 0x15, r.choice([0, 3, 8, 12, 20, 30, 40, 50, r.randint(0, 80)]))
        e.wb(ma + 0x1e, r.choice([0, 0, 0x40, 0x80, 0x10, 0x20, 0x30, r.getrandbits(8)]))
        e.wb(ma + 0x1c, r.choice([0, 0, 0, 0x85, r.randint(1, 32), r.getrandbits(8)]))
        e.wb(ma + 0x1d, r.choice([0, 10, 30, 100, r.getrandbits(8)]))
        e.wb(ma + 0x1b, r.choice([0, 0, r.randint(1, 25), 0x80 | r.randint(1, 23), 0x80 | r.getrandbits(7)]))   # 1..25 or bit 7 (the only values the monster table holds)
        e.wb(ma + 0x11, r.choice([5, 10, 30, r.getrandbits(8)]))
        e.wb(0x3888 + k, r.choice([1, 2, 4, 8, 15, 30, r.randint(1, 255)]))
        e.wb(0x3879 + k, r.choice([0, 0, 0, 0, 0, 0x01, 0x04, 0x08, 0x10, 0x40, r.getrandbits(8)]))
        e.wb(0x385b + k, r.choice([0, 0, 0, 0, 1]))
        e.wb(0x3c29 + k, r.choice([1, 2, 3, 5, 8, r.randint(1, 15)]))
    party_fx(e, r)
    for i in range(6): e.wb(0x3855 + i, r.choice([0, 0, 0, 0, 1]))
    for i in range(6): e.wb(0x3c08 + i, 1 if i < 2 or r.random() < 0.3 else 0)
    if r.random() < 0.1: e.wb(0x3c08, 0); e.wb(0x3c09, 0); e.wb(0x3c08 + r.randint(0, n - 1), 1)
    e.wb(0x3c11, r.choice([1, 2, 2, 3, 4, r.randint(0, 12)]))
    e.wb(0x3bf2, r.choice([1, 1, 2, 5, 10, 20, 40, 41, 47, r.randint(1, 60)]))
    e.wb(0x3bf3, r.choice([1, 1, 2, 5, 10, 20, 40, 41, 47, r.randint(1, 60)]))
    e.wb(0x3bdb, r.choice([1, 1, 2, 3, 6, r.randint(1, 30)]))
    e.wb(0x3847, r.randint(0, n - 1))
    e.wb(0x3c1b, r.choice([1, 2, 4, 6, 9, 14, r.randint(0, 40)]))
    e.wb(0x3c8f, r.choice([0, 0, 10, 50, 90, r.getrandbits(8)]))
    e.wb(0x3c81, r.randint(0, 9))
    e.wb(0x3c10, r.choice([0, 0, 0, 2, r.getrandbits(8) & 0x7f]))
    e.wb(0x2e7e, 0); e.wb(0x2e7f, r.choice([0, 0, 1]))
    e.wb(0x3189, 0); e.wb(0x389a, 0)
    e.ww(0x132, 0xc940)
    for i in range(0x40): e.wb(0xc940 + i, r.randint(0, 255))
    e.wb(0xc940, e.rb(0xc940) | (0x80 if r.random() < 0.7 else 0))
    for off in (0x3c95, 0x3c96, 0x3c97, 0x3c98, 0x3c99, 0x3c9a, 0x3c9b): e.wb(off, r.choice([0, 0, 0, 5, 20, r.randint(0, 255)]))
    e.wb(0x3ca1, r.choice([0, 0, 1]))
    e.wb(0x3581, 0)
    synth_text(e, r)
    return n, cnt

def command(r, nmon, nparty):
    c = r.choice('AAAAFFSSBBRDECCCx')
    if c == 'A': return [0x41]
    if c == 'F': return [0x46] + ([0x41 + r.randint(0, max(0, nmon - 1))] if r.random() < 0.9 else [r.choice([0x1b, 0x5a])])
    if c == 'S': return [0x53] + ([0x41 + r.randint(0, max(0, nmon - 1))] if r.random() < 0.9 else [0x1b])
    if c == 'B': return [0x42]
    if c == 'R': return [0x52] if r.random() < 0.5 else [0x42]
    if c == 'D': return [0x44, r.choice([0x30 + r.randint(0, 9), 0x1b])]
    if c == 'E': return [0x45, r.choice([0x31 + r.randint(0, 5), 0x1b])]
    if c == 'C':
        ks = [0x43, 0x31 + r.choice([0, 0, 0, 1, 2, r.randint(0, 6)]), 0x31 + r.randint(0, 7)]
        for _ in range(r.choice([0, 1, 1, 2])): ks.append(r.choice([0x31 + r.randint(0, 5), 0x41 + r.randint(0, 3), 0x0d, 0x59]))
        return ks
    return [r.choice([0x30 + r.randint(0, 9), 0x5a, 0x20, 0x0d])]

@unit('combatloop')
def _(n, rnd):
    """CODE+0x9799 `topround` .. a terminal (battle won / run / all dead) or the first wait_ after the key script runs out"""
    e = Emu(); Rc = Rec(e); out = []
    tries = 0
    while len(out) < n and tries < n * 3:
        tries += 1
        seed = rnd.getrandbits(32); box = {}
        def setup(em, seed=seed, box=box):
            r = random.Random(seed)
            np_, nm = battle_state(em, r)
            keys = []
            for _ in range(r.choice([1, 2, 3, 5, 8, 12, 20])): keys += command(r, nm, np_)
            box['keys'] = keys
            em.stubs.clear(); em.scratch.clear()
            for st in LOOP_UI + [loop_wait(keys)]: em.stub(st[1], st[0], st[2] if len(st) > 2 else None, st[3] if len(st) > 3 else None)
        try:
            v = Rc.run(0x9799, None, setup, stops=LOOP_STOPS, max_insn=LOOP_MAX)
        except RuntimeError:
            continue                       # runaway (nobody can ever act) - dropped
        out.append({'args': box['keys'], **v})
    mark_keep(out)
    return out

def mark_keep(out):
    """keep a few runs where a missile hits while the party effect DS:3CA4 (-8 against missiles) is on (null control `missileNoMinus8`)"""
    n = 0
    for d in out:
        if n >= 4: break
        if d['init'].get(str(0x3ca4), 0) and any(c[0] == 'ptext' and c[1] and c[1][0] == 0x321e for c in d['calls']):
            d['keep'] = True; n += 1

@unit('combatinit')
def _(n, rnd):
    """CODE+0x9736 `combat` .. 0x9799: clear the combat block, remember the party order, monster order table, `resetsc`
    (`movemond` HP/AC per monster, `setplusp` melee ranks and the monster melee line, `setinit`)"""
    def mk(e, r):
        rnd_state(e, r)
        a, np_ = party_setup(e, r)
        cnt = r.choice([1, 2, 3, 5, 8, 15, r.randint(1, 15)])
        mon_setup(e, r, cnt)
        for k in range(15):
            ma = MONBASE + MONSLOT * k
            e.wb(ma + 0x11, r.choice([1, 5, 10, 30, 100, 250, r.getrandbits(8)]))
        e.ww(0x132, 0xc940)
        for i in range(0x40): e.wb(0xc940 + i, r.randint(0, 255))
        e.wb(0xc940, r.choice([0, 0x80, r.getrandbits(8)]))
        e.wb(0x3c19, r.choice([0, 0, 0x80, r.getrandbits(8)]))
        e.wb(0x3c3c, r.choice([0, 0x55, 0xff, r.getrandbits(8)]))
        for o in (0x3c3d, 0x3c3e, 0x3c3f, 0x3c40): e.wb(o, r.choice([0xc0, 0x30, 0x0c, 0x03]))
        e.wb(0x2e7f, r.choice([0, 1]))
        return [], {}
    return run_n(n, rnd, mk, 0x9736, stub=LOOP_UI, stop=0x9799)
