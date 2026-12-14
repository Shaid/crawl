"""Wizardry 6 (Amiga) pass-15 oracle: the entity-kind handlers of LAB_06B6 that pass 7 left stubbed, run as the game's own code under
Unicorn (same footprint method as combat6.py: every byte the routine read, every byte it wrote, the logged presentation calls in
order, the generator state after).

Makers (one per handler; the world is synthetic, no retail byte is written into a vector):
  k2    LAB_05BB (CODE+0xb99e)  spinner / pusher: turns and steps the party (LAB_07A3 step, LAB_045D region resolve, LAB_078E death)
  k8    LAB_05E0 (CODE+0xbff8)  the hidden-thing check: a random member's scouting roll (LAB_05DF notice window logged)
  k9    LAB_061D (CODE+0xcaf0)  pit / hazard: per-member save, damage LAB_060E, condition LAB_060A, status LAB_0614, death LAB_078E
  k10   LAB_05F1 (CODE+0xc204)  wall changer: four wall fields of a cell and its neighbours (resolver for the neighbours)
  k11   LAB_05F6 (CODE+0xc43c)  flag gate: two trigger flags equal to a sense bit -> clear / set / toggle a flag on any level
  k21   LAB_0643 (CODE+0xd294)  gate: a wall field plus the bar features of LAB_0632, animation calls logged
  k22   LAB_0664 (CODE+0xd7ee)  random flag clear
  k23   LAB_066A (CODE+0xd90a)  feature changer (feature + orientation of one cell)
  k24   LAB_0695 (CODE+0xe26e)  global-flag switch
  k25   LAB_069B (CODE+0xe3ac)  fountain: a member-pick loop (LAB_0768 scripted) applying effect bits
  k3post LAB_1D52 (CODE+0x4f67c) the treasure spot's after-step (kind 3, state 0x15)

Presentation callees are stubbed and logged (name, first stack bytes); the window handle the stubbed window-open returns is 0.

Usage: entities2.py <maker> OUT.json [--n N] [--seed S]
"""
import json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
import combat as C
C.KEEP_JT.update({-32124, -32478, -32484, -32472, -32142, -32412, -32382, -32388})
from combat import Combat, RNG_ADDR, CODE_BASE   # noqa: E402
from emu import STACK_TOP, Emu                     # noqa: E402
from combat3 import pack                             # noqa: E402
from combat4 import c_off, argv                      # noqa: E402
from combat6 import party_world, Scripted, rbytes    # noqa: E402
from unicorn import UC_HOOK_CODE                     # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A5        # noqa: E402

MAKERS = {}
REC = -17922
LOGGED = {'LAB_05B1': 4, 'LAB_078D': 2, 'LAB_0784': 2, 'LAB_0751': 2, 'LAB_0600': 2, 'LAB_05DF': 2, 'LAB_057F': 2,
          'LAB_0638': 8, 'LAB_063F': 4, 'LAB_0768': 4, 'LAB_069A': 2, 'LAB_1B83': 4}
JT_LOGGED = {-32634: 2, -32358: 0, -32676: 2, -32466: 0, -32364: 0}
FUNCS = {'k2': 'LAB_05BB', 'k8': 'LAB_05E0', 'k9': 'LAB_061D', 'k10': 'LAB_05F1', 'k11': 'LAB_05F6', 'k21': 'LAB_0643',
         'k22': 'LAB_0664', 'k23': 'LAB_066A', 'k24': 'LAB_0695', 'k25': 'LAB_069B', 'k3post': 'LAB_1D52'}


def setup():
    c = Combat()
    c.call = lambda off, args=(), **kw: Emu.call(c, off, args, max_insn=3_000_000)   # a hang is a skipped vector, not a long wait
    for nm, lg in LOGGED.items(): c._stub(c_off(nm), nm, log=lg)
    for d, lg in JT_LOGGED.items(): c._stub(c.jt[d], 'jt%d' % d, log=lg)
    # the present blit LAB_0286 (jt -32418, CODE+0x40d0) is already a Python routine of the W6 core (a screen snapshot): make it a log entry
    class _Frames(list):
        def append(self, x):
            if c.tracking: c.effects.append(['jt-32418', ''])
    c.frames = _Frames(); c.snapshot = lambda: None
    c.junk = []
    # LAB_0632 hands LAB_045D an uninitialised local as the start region: record it so the port can be given the same value
    def jh(uc, a, size, ud):
        if c.tracking: c.junk.append(c.r16(uc.reg_read(UC_M68K_REG_A5) - 8))
    c.uc.hook_add(UC_HOOK_CODE, jh, begin=CODE_BASE + 0xcfda, end=CODE_BASE + 0xcfda)
    return c


def level_blocks(c, rng, B, L2):
    """A synthetic section-3 entity block and section-2 maze block (origins mostly a 4x3 grid of 8x8 regions, some random)."""
    blk = bytearray(rbytes(rng, 2048, 255))
    for i in range(144):
        blk[1440 + i] = rng.choice([0, 0, 5, 33, 79])
    for r in range(12):
        blk[1728 + r] = rng.randrange(0, 144)
    l2 = bytearray(rbytes(rng, 2048, 255))
    grid = rng.random() < .8
    for r in range(12):
        l2[480 + r] = (r % 4) * 8 + 2 if grid else rng.randrange(0, 40)
        l2[492 + r] = (r // 4) * 8 + 2 if grid else rng.randrange(0, 40)
    return blk, l2


def world(c, rng, kind):
    """Party, level blocks, pose and the globals the handlers read."""
    A4 = c.A4
    writes, np_ = party_world(c, rng)
    for i in range(6):
        rec = bytearray(writes[i][1])
        rec[319] = rng.choice([0, 5, 30, 60, 100, 200, rng.randrange(256)])
        rec[304] = rng.choice([0, 3, 10, 18, 40, rng.randrange(256)])
        rec[417] = rng.choice([0, 0, 0, 1, 2, 3, 5])
        writes[i] = (writes[i][0], bytes(rec))
    B = c.alloc(2048); L2 = c.alloc(2048)
    blk, l2 = level_blocks(c, rng, B, L2)
    idx = rng.randrange(0, 144)
    lv = rng.randrange(0, 14)
    region = rng.randrange(0, 12)
    lx, ly = rng.randrange(8), rng.randrange(8)
    ax, ay = l2[480 + region] + lx, l2[492 + region] + ly
    if rng.random() < .1: ax, ay = rng.randrange(0, 60), rng.randrange(0, 60)
    facing = rng.randrange(4)
    writes += [(A4 - 18458, struct.pack('>I', B)), (A4 - 18462, struct.pack('>I', L2)),
               (A4 - 18148, struct.pack('>h', idx)), (A4 - 18328, struct.pack('>h', facing)), (A4 - 18340, struct.pack('>h', lv)),
               (A4 - 18330, struct.pack('>h', region)), (A4 - 18334, struct.pack('>h', lx)), (A4 - 18332, struct.pack('>h', ly)),
               (A4 - 18338, struct.pack('>h', ax)), (A4 - 18336, struct.pack('>h', ay)), (A4 - 18342, struct.pack('>h', rng.randrange(12))),
               (A4 - 18312, struct.pack('>h', 3)), (A4 - 18610, struct.pack('>H', 5)), (A4 - 10918, struct.pack('>H', 1)),
               (A4 - 10920, struct.pack('>H', 0)), (A4 - 10896, struct.pack('>H', 0)), (A4 - 18308, struct.pack('>h', rng.choice([0, 0, 1]))),
               (A4 - 18130, struct.pack('>h', rng.choice([0, 1, 5, -1]))), (A4 - 18128, struct.pack('>h', rng.choice([0, 20, 50, 100]))),
               (A4 - 18118, struct.pack('>h', rng.choice([0, 0, 1, 3, -2]))), (A4 - 15098, struct.pack('>h', rng.choice([0, 14, 15, 20]))),
               (A4 - 18604, struct.pack('>H', rng.choice([1, 3, 8]))), (A4 - 30150, rbytes(rng, 40)), (A4 - 15296, struct.pack('>h', 7))]
    writes += [(A4 - 18290 + k * 10, rbytes(rng, 10)) for k in range(14)] + [(A4 - 30310 + k * 10, rbytes(rng, 10)) for k in range(14)]

    def ent(w0, w288, e, op):
        blk[2 * idx:2 * idx + 2] = struct.pack('>H', w0 & 0xffff)
        blk[288 + 2 * idx:290 + 2 * idx] = struct.pack('>H', w288 & 0xffff)
        blk[576 + 2 * idx:578 + 2 * idx] = struct.pack('>H', e & 0xffff)
        blk[1584 + idx] = op & 0xff
    R = rng.randrange
    flag = lambda: rng.choice([0, 3, 17, 40, 79])
    extra = {}
    if kind == 'k24':
        ent(R(0, 300), flag(), R(1 << 16), flag())
    elif kind == 'k22':
        ent(flag(), flag(), (R(1 << 8) << 8) | rng.choice([0, 1, 2, 5, 20, 100]), rng.choice([0, 0, 1, 3, 50]))
    elif kind == 'k11':
        e = R(80) | (R(14) << 8) | (R(4) << 12) | (R(4) << 14)
        ent(flag(), flag(), e, rng.choice([0, 0, 5, 20]))
    elif kind == 'k23':
        e = R(1 << 16)
        if rng.random() < .8: e = (e & ~(15 << 6)) | (R(12) << 6)
        ent(rng.choice([0, 5, 7, 15, -1]), rng.choice([0, 0, 9, -3]), e, R(4))
    elif kind == 'k10':
        e = R(1 << 16)
        e = (e & ~(15 << 6)) | (R(12) << 6)     # region 12..15 makes the game's resolver loop forever
        ent(rng.choice([0, 0, 12, -5]), R(1 << 16), e, R(256))
    elif kind == 'k8':
        for i in range(6):                         # members able to act, so the scouting roll is reached more often
            if rng.random() < .7:
                rec = bytearray(writes[i][1]); rec[417] = rec[292] = rec[293] = 0; rec[319] = rng.choice([60, 120, 200, 255]); writes[i] = (writes[i][0], bytes(rec))
        ent(rng.choice([0, -1, -40]), R(1 << 16), R(1 << 16), R(256))
    elif kind == 'k9':
        e = R(1 << 16)
        if rng.random() < .3: e &= ~(15 << 8)
        ent(rng.choice([0, 0, 33, -1]), rng.choice([0, 0, 0, 1, 5, 9]), e, rng.choice([0, 0, 3, 13, 14, 15, 20]))
    elif kind == 'k2':
        n = rng.choice([0, 1, 1, 2, 3, 4])
        allow = R(1, 16)
        e = n | (allow << 8) | (R(8) << 12)
        ent(rng.choice([0, 0, 21, -3]), rng.choice([1, 2, 5]), e, rng.choice([0, 0, 1, 1, 2, 3, 9]))
    elif kind == 'k21':
        a, b = R(4), R(-2, 6)
        dirc, fface = rng.choice([0, 1, 2, 3, 3, 4, -1]), R(4)
        e = R(1 << 16)
        e = (e & ~(15 << 6)) | (R(12) << 6)
        if rng.random() < .4:                      # shown, animated, the edge ahead: the facing animation LAB_0638 / LAB_063F
            e |= (1 << 10) | (1 << 12); dirc = facing; fface = facing if rng.random() < .7 else R(4)
        ent(a * 256 + b, (dirc * 256 + fface) & 0xffff, e, rng.choice([0, 0, 7, 12]))
    elif kind == 'k25':
        hi, lo = R(0, 6), R(0, 10)
        ent(rng.choice([0, 0, 50, -1]), hi * 16 + lo, R(1 << 16), facing if rng.random() < .85 else R(4))
        picks = [R(0, np_) for _ in range(R(0, 4))] + [0xffff]
        extra['picks'] = picks
    elif kind == 'k3post':
        ent(R(1 << 16), rng.choice([0, 0, 12, -2]), R(1 << 16), R(256))
    writes += [(B, bytes(blk)), (L2, bytes(l2))]
    return writes, idx, extra


def make_vectors(n, seed, kind):
    rng = pyrandom.Random(seed); c = setup(); out = []
    tries = 0
    while len(out) < n:
        tries += 1
        if tries > n * 20: break
        writes, idx, extra = world(c, rng, kind)
        c.apply(writes)
        c.retvals = Scripted({'LAB_0768': extra['picks']}) if 'picks' in extra else {}
        c.junk = []
        seed3 = [rng.randrange(1, 30000) for _ in range(3)]
        c.apply([(RNG_ADDR, bytes(6))])
        # the stack below the call is untracked; fill it with small words so an uninitialised local used as a region index is 0..11
        c.uc.mem_write(STACK_TOP - 0x1000, b''.join(struct.pack('>H', rng.randrange(12)) for _ in range(0x800)))
        try:
            res = c.run_call(c_off(FUNCS[kind]), [], seed3)
        except RuntimeError as e:
            print('skip', str(e)[-90:], file=sys.stderr); continue
        v = pack(c, res, {'seed': seed3, 'idx': idx, **extra})
        if c.junk: v['junk'] = list(c.junk)
        out.append(v)
    return out


for k in FUNCS:
    MAKERS[k] = (lambda k: lambda n, s: make_vectors(n, s, k))(k)


if __name__ == '__main__':
    kind, outp = sys.argv[1], sys.argv[2]
    V = MAKERS[kind](argv('--n', 200), argv('--seed', 1))
    json.dump(V, open(outp, 'w'), separators=(',', ':'))
    print(len(V), 'vectors')
