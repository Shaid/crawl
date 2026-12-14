"""Wizardry 6 (Amiga) pass-23 oracle: the combat round's sound calls and delays (w6-sound-combat-calls).

Re-runs the committed combat vectors of earlier passes under Unicorn with the sound player JT -32634 (CODE+0xc86) logged, the
presentation routines that make sound calls of their own run for real, and the delay routines logged:

  * JT -32634(n)                                   -> ['jt-32634', n]
  * LAB_0E21(n) (CODE+0x22afa, n x 10 scene steps)  -> ['LAB_0E21', n]
  * LAB_0E27(n) (CODE+0x22b52, a window, then LAB_0E21(1)) -> ['LAB_0E27', n]
  * LAB_0EE1 (CODE+0x24862, the hit / missile animation) and its LAB_0D9F (CODE+0x21940, which plays sound A4-10486) run for real,
    with their scene callees (LAB_0E1F, LAB_0E13, LAB_0D78) stubbed;
  * LAB_0E31 (CODE+0x22ea6, the status message: sound arg 5 for a party member when arg 4 is 1) runs for real, its printers stubbed.

Every other stub of the original family is kept, so the logic path is the original one. Each replay is checked against the original
vector (rng after, the original effects, every originally written byte); a vector that does not replay is reported. The words A4-10484
(the 'spell took over' flag LAB_0EE1 tests) and A4-10486 (LAB_0D9F's sound) were never read by the original families: they are set to
made-up values per vector (they become part of the new footprint).

Families (input -> output):
  attack     combat-vectors.json            LAB_0CD0 (CODE+0x1f33e), weapon proc and SetStatus logged
  full       combat-full-vectors.json       LAB_0CD0 with LAB_0CBB and LAB_0E3D run for real
  proc       combat-proc-vectors.json       LAB_0CBB (CODE+0x1ede0)
  setstatus  combat-setstatus-vectors.json  LAB_0E3D (CODE+0x2300c)
  spelldmg   combat-spelldmg-vectors.json   LAB_0E4F (CODE+0x23366)
  round      round-vectors.json             LAB_102D (CODE+0x29704) with the action callees logged

Usage: combat_sound.py <family> IN.json OUT.json [--seed S]
"""
import json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from combat import Combat, RNG_ADDR, ATTACK
from combat3 import Round, ROUND
from emu import STACK_TOP

SOUND_LOG = ('jt-32634', 'LAB_0E21', 'LAB_0E27')
# presentation words written by the routines run for real here (scene grid, phase, frame counter, text buffers)
PRES = [(-10478, -10456), (-11734, -11732), (-15132, -15130), (-10836, -10596), (-10488, -10486)]


def is_pres(a, a4):
    r = a - a4
    return any(lo <= r < hi for lo, hi in PRES)


def sound_env(c):
    c._stub(c.jt[-32634], 'jt-32634', log=2)
    c._stub(0x22afa, 'LAB_0E21', log=2)
    c._stub(0x22b52, 'LAB_0E27', log=2)
    c._stub(0x20fb0, 'LAB_0D78', log=False)     # the scene list insert of the animation (its overflow sound never happens)
    c._stub(0x22ae0, 'LAB_0E1F', log=False)
    c._stub(0x229e4, 'LAB_0E13', log=False)


def replay(c, v, off, args, disabled, rng):
    """apply the vector's footprint, set the two words, run the routine with LAB_0EE1 / LAB_0E31 live"""
    A4 = c.A4
    for a, b in v['foot'].items(): c.uc.mem_write(int(a), bytes([b]))
    w = {A4 - 10484: rng.choice([0, 0, 0, 1]), A4 - 10486: rng.choice([6, 6, 14, 2, 0])}
    for a, val in w.items():
        if str(a) not in v['foot'] and str(a + 1) not in v['foot']: c.uc.mem_write(a, struct.pack('>H', val))
    c.apply([(RNG_ADDR, bytes(6))])
    c.effects = []; c.written = {}; c.foot = {}; c.rargs = []
    c.seed(*v['seed'])
    c.tracking = True
    c.a5 = STACK_TOP - 16
    c.disabled = set(disabled) | {0x24862, 0x21940, 0x22ea6}
    try:
        c.call(off, args)
    finally:
        c.tracking = False
        c.disabled = set()
    diff = {a: c.uc.mem_read(a, 1)[0] for a in c.written}
    out = {k: v[k] for k in v if k not in ('foot', 'diff', 'effects', 'rng', 'rargs')}
    # the new footprint: the original one plus what the port's presentation calls read (the two words above, the status line's A4-10488, the delay
    # word, the synthetic member structs and party records); the scene routines' other reads (the game's drawing tables) are dropped
    keep = lambda a: (str(a) in v['foot'] or 0x400000 <= a < 0x500000 or A4 - 17922 <= a < A4 - 17922 + 6 * 0x1b0
                      or A4 - 15294 <= a < A4 - 15230
                      or any(A4 + w <= a < A4 + w + 2 for w in (-10484, -10486, -10488, -18602)))
    out['foot'] = {str(a): b for a, b in c.foot.items() if not (RNG_ADDR <= a < RNG_ADDR + 6) and keep(a)}
    out['diff'] = {str(a): b for a, b in diff.items() if not (RNG_ADDR <= a < RNG_ADDR + 6)}
    out['effects'] = c.effects
    out['rng'] = list(c.state())
    # replay check against the original vector
    old = [e for e in c.effects if e[0] not in SOUND_LOG]
    bad = []
    if list(c.state()) != v['rng']: bad.append('rng')
    if old != v['effects']: bad.append('effects')
    for a, b in v['diff'].items():
        if out['diff'].get(a) != b and not is_pres(int(a), A4): bad.append('diff'); break
    for a in out['diff']:
        if a not in v['diff'] and not is_pres(int(a), A4): bad.append('newdiff %d' % (int(a) - A4)); break
    return out, bad


def family(kind, V, seed):
    rng = pyrandom.Random(seed)
    if kind == 'round':
        c = Round()
    else:
        c = Combat()
    sound_env(c)
    out, nbad = [], 0
    for k, v in enumerate(V):
        if kind in ('attack', 'full'):
            off, args, dis = ATTACK, [(v['T'], 4), v['hand'], v['kind']], ({0x1ede0, 0x2300c} if kind == 'full' else set())
        elif kind == 'proc':
            off, args, dis = 0x1ede0, [(v['T'], 4), (v['blk'], 4), v['tg'], v['ti']], {0x1ede0}
        elif kind == 'setstatus':
            off, args, dis = 0x2300c, v['args'], {0x2300c}
        elif kind == 'spelldmg':
            off, args, dis = 0x23366, v['args'], set()
        elif kind == 'round':
            c.retvals = dict(v['ret'])
            off, args, dis = ROUND, [], set()
        else:
            raise SystemExit('unknown family ' + kind)
        try:
            r, bad = replay(c, v, off, args, dis, rng)
        except RuntimeError as e:
            print('vector %d: %s' % (k, str(e)[-100:]), file=sys.stderr); nbad += 1; continue
        if bad:
            print('vector %d does not replay: %s' % (k, bad), file=sys.stderr); nbad += 1; continue
        out.append(r)
    print('%s: %d of %d vectors replayed; %d sound calls, %d delays' % (kind, len(out), len(V),
          sum(1 for r in out for e in r['effects'] if e[0] == 'jt-32634'),
          sum(1 for r in out for e in r['effects'] if e[0] in ('LAB_0E21', 'LAB_0E27'))), file=sys.stderr)
    return out


if __name__ == '__main__':
    kind, inp, outp = sys.argv[1], sys.argv[2], sys.argv[3]
    seed = int(sys.argv[sys.argv.index('--seed') + 1]) if '--seed' in sys.argv else 1
    V = json.load(open(inp))
    json.dump(family(kind, V, seed), open(outp, 'w'), separators=(',', ':'))
