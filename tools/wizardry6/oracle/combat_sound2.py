"""Wizardry 6 (Amiga) pass-37 oracle: every sound and delay call of the combat round, with the round's scene clock (w6-sound-combat-calls-2).

Like combat_sound.py (pass 23) this re-runs the combat vectors of earlier passes, but with the delays run for real:

  * LAB_0E21 (CODE+0x22afa, n x 10 scene steps), LAB_0E27 (CODE+0x22b52), LAB_0E1F (CODE+0x22ae0, the scene to the end of its frame) and the scene
    step LAB_0E13 (CODE+0x229e4) with the vanish / burst animation LAB_0D90 (CODE+0x216c0) are the game's code. Stubbed: the BitMap copy
    (JT -32418), the 3D view (JT -32364), the monsters' and the list's drawing (LAB_0D80, LAB_0D88, LAB_0D78; the monsters' animator is where the scene draws
    random numbers, so the round's generator stays the rules' one) and the input tests (no key, no click);
  * the missile animation LAB_0EE1 / LAB_0D9F, the status line LAB_0E31, the shield line LAB_0E61, the round's message line LAB_0FAA, the cloud line
    LAB_1029 and the equip action LAB_0FC4 are the game's code.

Logged in call order: ['jt-32634', n] every sound (sound 5 of the scene step included), ['LAB_0E21', n], ['LAB_0E27', n] (its inner LAB_0E21(1) is not
logged again), ['LAB_0E1F', '']; and `steps`: [n, scene steps run before the sound], `total`: the steps of the whole call.

Each replay of an earlier vector must give that vector's generator, effects and bytes (the presentation words aside). The synthetic families read made-up
item and monster records (a hook on ReadSection CODE+0x9fc), so no byte of scenario.dbs is in a committed vector.

Families (input): attack, full, proc, setstatus, spelldmg, round (as combat_sound.py); spells (LAB_0F06, engines logged), engines (LAB_0E6C ..
LAB_0ED3 whole), cast (LAB_0F72), breath (LAB_0FB1 whole), flee (LAB_0FC5 / LAB_0FD2), swap (LAB_0FDB), useitem (LAB_0F8A), summon (LAB_0EEE).

Usage: combat_sound2.py <family> OUT.json [--in IN.json] [--first N] [--seed S] [--synth] ; combat_sound2.py anim : the dispatcher's LAB_0EE1 arguments
"""
import json, os, struct, sys
import random as pyrandom
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import combat4                                           # noqa: F401  (keeps the swap helper real)
from combat import Combat, RNG_ADDR, ATTACK, MEM_BASE, MEM_STRIDE, REC_MON_BASE, REC_MON_STRIDE
from combat3 import Round, ROUND, SpellRun, EngineRun, EncounterRun, ENGINE_OFF, BREATH, FLEE, SUMMON
from combat4 import USE_ITEM, SWAP
from emu import CODE_BASE, STACK_TOP
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_PC

INPUT = {'attack': 'combat', 'full': 'combat-full', 'proc': 'combat-proc', 'setstatus': 'combat-setstatus', 'spelldmg': 'combat-spelldmg', 'round': 'round',
         'spells': 'spell', 'engines': 'engine', 'cast': 'cast', 'breath': 'breath', 'flee': 'flee', 'swap': 'swap', 'useitem': 'useitem', 'summon': 'summon'}
OWN = ('jt-32634', 'LAB_0E21', 'LAB_0E27', 'LAB_0E1F')
LIVE = {0x24862, 0x21940, 0x22ea6, 0x22afa, 0x22b52, 0x22ae0, 0x229e4, 0x216c0, 0x2361e, 0x27a40, 0x296a8}
# presentation words: burst grid + its sound flag, torch, burst counter, phase, texts, message kind, 'a delay ran', scene list words
PRES = [(-10478, -10456), (-11736, -11732), (-15132, -15130), (-10836, -10596), (-10488, -10486), (-10480, -10478), (-15190, -15188)]
KEEP = [(-10484, -10482), (-10486, -10484), (-10488, -10486), (-18602, -18600), (-10478, -10456), (-11736, -11732), (-15132, -15130), (-15160, -15150), (-15104, -15102), (-15138, -15134)]
is_pres = lambda a, a4: any(lo <= a - a4 < hi for lo, hi in PRES)


def arm(c):
    """the live presentation layer on a Combat instance"""
    for off in (0x210f6, 0x21364, 0x20fb0): c._stub(off, 'draw%x' % off, log=False)
    c._stub(c.jt[-32634], 'jt-32634', log=2)
    c.nsteps = 0; c.sound_steps = []; c.recs = None
    c.scratch = c.alloc(64)
    def entry(off, fn):
        c.uc.hook_add(UC_HOOK_CODE, lambda uc, a, sz, ud: fn(uc.reg_read(UC_M68K_REG_A7)) if c.tracking else None, begin=CODE_BASE + off, end=CODE_BASE + off)
    def e21(sp):
        ret = c.r32(sp) - CODE_BASE
        if not 0x22b52 <= ret < 0x22b90: c.effects.append(['LAB_0E21', '%04x' % c.r16(sp + 4)])
    entry(0x22afa, e21)
    entry(0x22b52, lambda sp: c.effects.append(['LAB_0E27', '%04x' % c.r16(sp + 4)]))
    entry(0x22ae0, lambda sp: c.effects.append(['LAB_0E1F', '']))
    def step(sp): c.nsteps += 1
    entry(0x229e4, step)
    c.side = {'jt-32634': lambda cc, sp: c.sound_steps.append([c.r16(sp + 4), c.nsteps]) if c.tracking else None}


def read_section(c):
    """ReadSection(sec, dest, id, off) answered from made-up records while c.recs is a dict {"sec:id": bytes}"""
    def hook(uc, a, sz, ud):
        if c.recs is None: return
        sp = uc.reg_read(UC_M68K_REG_A7)
        sec, dest, rid = c.r16(sp + 4), c.r32(sp + 6), c.r16(sp + 10)
        data = c.recs.setdefault('%d:%d' % (sec, rid), c.make_rec(sec))
        for k in range(len(data)):
            if c.tracking and dest + k not in c.written and dest + k < 0x1E0000 or dest + k >= 0x1F0000: c.written.setdefault(dest + k, 0)
        uc.mem_write(dest, data)
        uc.reg_write(UC_M68K_REG_D0, 0); uc.reg_write(UC_M68K_REG_A7, sp + 4); uc.reg_write(UC_M68K_REG_PC, c.r32(sp))
    c.uc.hook_add(UC_HOOK_CODE, hook, begin=CODE_BASE + 0x9fc, end=CODE_BASE + 0x9fc)


def rec_maker(rng):
    def item():
        b = bytearray(rng.randrange(1, 100) for _ in range(74))
        w = rng.choice([0, rng.randrange(0, 0x50), rng.randrange(0, 0x50), rng.randrange(1, 7) * 256 + rng.randrange(0, 0x50), rng.randrange(0x50, 0x60)])
        b[28:30] = struct.pack('>H', w); b[60] = rng.choice([2, 4, 11, 12, 13, 13, 14, 15, 16]); b[69] = rng.choice([1, 2, 7])
        return bytes(b)
    def monster():
        b = bytearray(rng.randrange(1, 100) for _ in range(222))
        for o in (0x74, 0x78, 0x7c): b[o:o + 4] = struct.pack('>HBB', rng.randrange(0, 12), rng.randrange(1, 4), rng.randrange(1, 9))
        return bytes(b)
    return lambda sec: item() if sec == 1 else monster()


def make(kind):
    c = {'round': Round, 'spells': SpellRun, 'engines': EngineRun, 'breath': EngineRun, 'summon': EncounterRun}.get(kind, Combat)()
    if kind == 'swap': c._stub(0x225f8, 'refresh', log=4)
    c.base_disabled = set(c.disabled)
    arm(c); read_section(c)
    return c


def target(c, kind, v):
    """(routine, args, extra live routines)"""
    if kind in ('attack', 'full'): return ATTACK, [(v['T'], 4), v['hand'], v['kind']], ({0x1ede0, 0x2300c} if kind == 'full' else set())
    if kind == 'proc': return 0x1ede0, [(v['T'], 4), (v['blk'], 4), v['tg'], v['ti']], {0x1ede0}
    if kind == 'setstatus': return 0x2300c, v['args'], {0x2300c}
    if kind == 'spelldmg': return 0x23366, v['args'], set()
    if kind == 'round': c.retvals = dict(v['ret']); return ROUND, [], {0x2824e}
    if kind == 'spells': c.retvals = dict(v['ret']); return 0x24ea0, [(v['A'], 4), v['spell'], v['power']], set()
    if kind == 'engines': return ENGINE_OFF[v['eng']], [x & 0xffff for x in v['w']], set()
    if kind == 'cast': return 0x27132, [(v['A'], 4)], set()
    if kind == 'breath': return BREATH, [(v['A'], 4)], set()
    if kind == 'flee': return FLEE[v['what']], [(v['A'], 4)], set()
    if kind == 'swap': return SWAP, [v['a'], v['b']], set()
    if kind == 'useitem': return USE_ITEM, [(v['A'], 4)], set()
    if kind == 'summon': c.loads = []; c.pend = {}; return SUMMON, v['ids'] + [v['n']], set()
    raise SystemExit('unknown family ' + kind)


def replay(c, kind, v, rng, synth):
    A4 = c.A4
    for a, b in v['foot'].items(): c.uc.mem_write(int(a), bytes([b]))
    w16 = lambda d, val: c.uc.mem_write(A4 + d, struct.pack('>H', val & 0xffff))
    fresh = lambda d: str(A4 + d) not in v['foot'] and str(A4 + d + 1) not in v['foot']
    if fresh(-10484): w16(-10484, rng.choice([0, 0, 0, 1]))
    if fresh(-10486): w16(-10486, rng.choice([6, 6, 14, 2, 0]))
    w16(-10480, rng.choice([0, 1]))
    # words the earlier runs never read, so not in the vector: the actor (from its struct's address), the group pointers, the back row, the front row's groups
    if 'A' in v and fresh(-15138): w16(-15138, (v['A'] - MEM_BASE) // MEM_STRIDE)
    if 'A' in v and fresh(-15136): w16(-15136, (v['A'] - MEM_BASE) % MEM_STRIDE // 44)
    for g in range(7):
        for d, base in ((-15266, MEM_BASE + g * MEM_STRIDE), (-15294, REC_MON_BASE + g * REC_MON_STRIDE)):
            if fresh(d + 4 * g): c.uc.mem_write(A4 + d + 4 * g, struct.pack('>I', base))
    if fresh(-15104): w16(-15104, rng.choice([0, 1, 1, 1]))
    for q in range(5):
        if fresh(-15160 + 2 * q): w16(-15160 + 2 * q, rng.choice([0, 1, 1, 2, 3]))
    if synth:
        for k in range(82): c.uc.mem_write(A4 - 31698 + 6 * k, bytes([rng.randrange(6), rng.randrange(1, 8), rng.randrange(1, 12), rng.randrange(4), 0, 0]))
    w16(-18602, rng.choice([0, 4, 8, 12, 16, 16, 24]))
    # the scene as an earlier moment of the fight could have left it: its phase, the burst counter, bursts under way
    w16(-15132, rng.randrange(-3, 12)); w16(-11734, rng.randrange(3)); w16(-11736, rng.randrange(2)); w16(-10458, 0)
    for r in range(2):
        for q in range(5): w16(-10478 + 10 * r + 2 * q, rng.choice([0xffff] * 6 + [0, 1, 1, 2, 3, 4]))
    for k in range(12): c.uc.mem_write(A4 - 15238 + 4 * k, struct.pack('>I', c.scratch))
    c.apply([(RNG_ADDR, bytes(6))])
    c.uc.mem_write(STACK_TOP - 0x4000, bytes(0x4000))
    off, args, live = target(c, kind, v)
    c.recs = {} if synth else None
    c.effects = []; c.written = {}; c.foot = {}; c.rargs = []; c.nsteps = 0; c.sound_steps = []
    c.seed(*v['seed'])
    c.a5 = STACK_TOP - 16
    c.disabled = c.base_disabled | LIVE | live
    c.tracking = True
    try:
        ret = c.call(off, args)
    finally:
        c.tracking = False
        c.disabled = set(c.base_disabled)
    diff = {str(a): c.uc.mem_read(a, 1)[0] for a in c.written if not RNG_ADDR <= a < RNG_ADDR + 6}
    drop = ('foot', 'diff', 'effects', 'rng', 'rargs', 'loads', 'items', 'ret')
    out = {k: v[k] for k in v if k not in drop}
    if 'ret' in v: out['ret'] = v['ret'] if isinstance(v['ret'], dict) else ret & 0xffff
    if kind in ('attack', 'full'): out['items'] = v['items']
    keep = lambda a: (str(a) in v['foot'] or 0x400000 <= a < 0x500000 or A4 - 17922 <= a < A4 - 17922 + 6 * 0x1b0 or A4 - 15294 <= a < A4 - 15230
                      or any(lo <= a - A4 < hi for lo, hi in KEEP) or synth and A4 - 31698 <= a < A4 - 31698 + 492)
    out['foot'] = {str(a): b for a, b in c.foot.items() if not (RNG_ADDR <= a < RNG_ADDR + 6) and keep(a)}
    if synth: out['recs'] = {k: d.hex() for k, d in c.recs.items()}
    out['diff'] = {a: b for a, b in diff.items() if not any(lo <= int(a) - A4 < hi for lo, hi in ((-10836, -10596), (-15190, -15188), (-10480, -10478)))
                   and not c.scratch <= int(a) < c.scratch + 64}
    out['effects'] = c.effects; out['steps'] = c.sound_steps; out['total'] = c.nsteps; out['rng'] = list(c.state())
    bad = []
    if not synth:
        drop_old = ('cloud_msg', 'equip')
        # LAB_0E31 and LAB_0E4F redraw a wounded or changed member's box (LAB_0DFE(i, 1)); the earlier runs had LAB_0E31 stubbed
        box = lambda l: [e for e in l if not (e[0] == 'psync' and e[1].endswith('0001'))]
        old = box(e for e in c.effects if e[0] not in OWN)
        if list(c.state()) != v['rng']: bad.append('rng')
        if old != box(e for e in v['effects'] if e[0] not in drop_old): bad.append('effects')
        if 'ret' in v and not isinstance(v['ret'], dict) and ret & 0xffff != v['ret']: bad.append('ret')
        for a, b in v['diff'].items():
            if diff.get(a) != b and not is_pres(int(a), A4): bad.append('diff %d' % (int(a) - A4)); break
        for a in diff:
            if a not in v['diff'] and not is_pres(int(a), A4) and not c.scratch <= int(a) < c.scratch + 64: bad.append('newdiff %d' % (int(a) - A4)); break
    return out, bad


def family(kind, V, seed, synth):
    rng = pyrandom.Random(seed); c = make(kind); c.make_rec = rec_maker(rng)
    out, nbad = [], 0
    for k, v in enumerate(V):
        try:
            r, bad = replay(c, kind, v, rng, synth)
        except RuntimeError as e:
            bad = [str(e)[-100:]]
        if bad: print('%s vector %d: %s' % (kind, k, bad), file=sys.stderr); nbad += 1; continue
        out.append(r)
    count = lambda n: sum(1 for r in out for e in r['effects'] if e[0] == n)
    from collections import Counter
    sounds = Counter(n for r in out for n, _ in r['steps'])
    print('%s: %d of %d vectors; sounds %s, %d delays, %d frames, %d scene steps' % (kind, len(out), len(V), dict(sorted(sounds.items())),
          count('LAB_0E21') + count('LAB_0E27'), count('LAB_0E1F'), sum(r['total'] for r in out)), file=sys.stderr)
    return out


def anim_table():
    """the dispatcher's LAB_0EE1(group, member, kind, flag) for every spell, by running it with the call logged"""
    V = json.load(open(os.path.join(HERE, 'spell-vectors.json')))
    c = make('spells'); c._stub(0x24862, 'LAB_0EE1', log=8); rng = pyrandom.Random(1); seen = {}
    LIVE.discard(0x24862)
    for v in V:
        r, _ = replay(c, 'spells', v, rng, False)
        for k, e in enumerate(r['effects']):
            if e[0] == 'LAB_0EE1':
                w = [int(e[1][i:i + 4], 16) for i in range(0, 16, 4)]
                tg, ti = c.uc.mem_read(v['A'] + 31, 2); ag = c.r16(c.A4 - 15138)
                seen.setdefault(v['spell'], []).append((tuple(w), tg, ti, ag, k))
        if v['spell'] not in seen: seen[v['spell']] = []
    return seen


if __name__ == '__main__':
    kind = sys.argv[1]
    arg = lambda f, d: sys.argv[sys.argv.index(f) + 1] if f in sys.argv else d
    if kind == 'anim':
        for s, rows in sorted(anim_table().items()): print(s, rows)
        sys.exit()
    V = json.load(open(arg('--in', os.path.join(HERE, INPUT[kind] + '-vectors.json'))))
    n = int(arg('--first', 0))
    if n: V = V[:n]
    json.dump(family(kind, V, int(arg('--seed', 1)), '--synth' in sys.argv), open(sys.argv[2], 'w'), separators=(',', ':'))
