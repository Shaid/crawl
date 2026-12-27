# /// The windows of a lock's report (OV4+0xE16E) and of a spell a square offers (OV4+0xC382).
"""Both routines whole on made-up parties with the window routines recorded; the key / yes-no wait `OV4+0x13C2E`, the member
pick `OV4+0xC222`, the notice `R+0xBEF6` and the trap are stubbed and noted. Format strings and names are made up.
`rules36.py OUT.json.gz [--n N]`"""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_PC
import rules29 as r29, rules30 as r30
from emu import Emu, A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R
from rules2 import CH

STRINGS = (0xe5fe, 0xe627, 0xc656)
POINTERS = (-0x46f6, -0x46f2, -0x46ee)
SPARE = 0x608000
KINDS = (4, 0xc, 0x12, 0x17, 0x21, 0x26, 0x28)

def gen(rnd, n):
    e = Emu(); e.shown = []; e.waits = []; e.fmts = []; e.patched = {}
    def hook(addr, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    e.hooks = hook
    for a in (0x81A8, 0xBFDA, 0xBE2A, 0x794C, 0xE2, 0xC038, 0xC166, 0xC11E, 0x971C, 0x945E): hook(R(a), lambda sp: 0)
    for ov_at in ((4, 0), (4, 0x8460), (4, 0xed8e)): hook(e.ov(*ov_at), lambda sp: 0)
    r29.record(e, own_sprintf=False); Rc = Rec(e)
    moments, answers, picks = [], [], []
    snap = lambda: [list(w) for w in e.shown]
    def key(sp):
        mode = e.r16(sp); yes = answers.pop(0) if not mode else 0
        moments.append(['key', 'any' if mode else 'yesno', snap()]); return yes
    def pick(sp):
        moments.append(['pick', snap()]); return picks.pop(0) if picks else 0xffffffff
    def notice(sp):
        moments.append(['notice', r29.cstr(e, e.r32(sp)).decode('latin1')]); return 0
    for a, fn in ((e.ov(4, 0x13c2e), key), (e.ov(4, 0xc222), pick), (R(0xBEF6), notice)): e.hooks(a, fn)
    srnd = random.Random(36); ov, names, places, ptrs = {}, {}, [], []
    fake = lambda a: r30.fake(srnd, r29.cstr(e, a))
    for at in STRINGS:
        t = fake(OV_BASE[4] + at); places.append((OV_BASE[4] + at, t + b'\0')); ov[f'{at:x}'] = t.decode('latin1')
    k = 0
    def named(d, t):
        nonlocal k
        places.append((SPARE + 64 * k, t + b'\0')); ptrs.append((d, SPARE + 64 * k)); names[str(d)] = t.decode('latin1'); k += 1
    # the three texts of the offer keep their conversions and control bytes
    e.reset()
    for d in POINTERS: named(d, fake(e.r32(A4V + d))[:63])
    for i in range(0x4d): named(-0x4a82 + 4 * i, ''.join(srnd.choice('abcdefgh') for _ in range(srnd.randrange(4, 9))).encode())
    out, failed, pristine = [], [], None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.shown.clear(); moments.clear(); answers.clear(); picks.clear()
        screen = 'learn' if len(out) % 2 else 'lock'
        seed = rnd.randrange(1 << 30); box = {}
        def setup(x):
            r = random.Random(seed)
            count = r.choice((1, 3, 6, 8))
            x.w8(A4V - 0x1672, count)
            for i in range(8):
                c = CH + 0x130 * i
                x.uc.mem_write(c, f'{"abcdefgh"[i]}{i}'.encode().ljust(16, b'\0'))
                x.w8(c + 0x13, r.choice((1, 2, 3, 4, 8, 9, 0, 5, 6, 7)))
                x.w8(c + 0x23, r.randrange(1, 30)); x.w8(c + 0x27, r.randrange(2)); x.w8(c + 0x12, r.randrange(5))
                x.uc.mem_write(c + 0x53, bytes(36))
            for a, t in places: x.uc.mem_write(a, t)
            for d, p in ptrs: x.w32(A4V + d, p)
            box['pre'] = {}
            if screen == 'lock':
                idx = r.randrange(1, 6)
                x.w8(A4V - 0x1044, idx); x.w8(A4V + 0x70e2, 0); x.w16(A4V - 0x1046 + 12 * idx, r.choice(KINDS))
                x.w8(A4V + 0xdb9, 0); x.w8(A4V - 0xde + 0x312, r.choice((0, 5, 20, 40, 200))); x.w8(A4V - 0x104a, r.choice((0, 1, 9)))
                x.w32(A4V + 0x70a0, 0); x.w8(A4V + 0x709b, 0)
                picks.append(r.choice((r.randrange(count),) * 5 + (0xffffffff,)))
            else:
                answers.append(r.choice((0, 1, 1, 1)))
                picks.extend([r.randrange(count) for _ in range(r.randrange(1, 6))] + [0xffffffff])
                box['spell'] = r.randrange(0x4d)
            box['answers'], box['picks'] = list(answers), list(picks)
            spans = [(-0x1672, 1), (-0x1044, 1), (0x70e2, 1), (0xdb9, 1), (-0xde + 0x312, 1), (-0x104a, 1), (0x709b, 1), (0x70a0, 4)]
            spans += [(CH - A4V + 0x130 * i, 0x130) for i in range(8)]
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, m in spans for i in range(m)}
        try:
            # the three actions after the gate: gold, so nothing else runs
            if screen == 'lock':
                v = Rc.run(e.ov(4, 0xe16e), (0x22, (5, 4), 0x22, (0, 4), 0x22, (0, 4), 0), setup, max_insn=3_000_000, stops=(0xfffffe,))
            else:
                # the spell is chosen in setup, from the same seed
                spell = random.Random(seed ^ 1).randrange(0x4d)
                v = Rc.run(e.ov(4, 0xc382), (spell,), setup, max_insn=3_000_000, stops=(0xfffffe,))
                box['spell'] = spell
        except Exception as x:
            failed.append(f'{screen}: {str(x)[:100]}'); assert len(failed) < 10 + n // 4, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box['pre'].items(): init.setdefault(A4V + d, x)
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        ret = v['ret']
        out.append({'screen': screen, 'own': own, 'ri': sorted(ri), 'spell': box.get('spell'), 'answers': box['answers'], 'picks': box['picks'], 'moments': list(moments), 'ret': ret})
    seen = {}
    for r in out:
        for m in r['moments']: seen[m[0]] = seen.get(m[0], 0) + 1
    print('runs', len(out), 'no verdict', len(failed), sorted(set(failed))[:6], seen)
    return {'ov': ov, 'names': names, 'a4': A4V, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = json.dumps(gen(random.Random(36), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
