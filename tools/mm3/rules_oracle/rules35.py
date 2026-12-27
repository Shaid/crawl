# /// The hand-out of finds (OV4+0x13E14) as its windows, warnings, waits, pauses and cues.
"""The whole routine on made-up parties and finds with the window routines recorded: the notice `R+0xBEF6`, the timed pause
`R+0x7ABC`, the key wait `R+0x6F46`, the cue `R+0x971C` and the item screen `OV7+0x0F1C` are stubbed and noted. Every format
string and item name is made up, so the vectors hold none of the program's words. `rules35.py OUT.json.gz [--n N]`"""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_A7
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_D0, UC_M68K_REG_PC
import rules29 as r29, rules30 as r30
from emu import Emu, A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R
from rules2 import CH

STRINGS = {4: (0x14252, 0x14281, 0x142b0, 0x142e2, 0x14328), 5: (0x2662, 0x266a)}
SPARE = 0x608000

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
    # drawing, pointer and picture routines: no effect on what is noted
    for a in (0x81A8, 0xBFDA, 0xBE2A, 0x794C, 0xE2, 0xC038, 0xC166, 0xC11E): hook(R(a), lambda sp: 0)
    for ov_at in ((4, 0), (4, 0x8460)): hook(e.ov(*ov_at), lambda sp: 0)
    r29.record(e, own_sprintf=False); Rc = Rec(e)
    moments = []
    def note(kind, *a): moments.append([kind, *a, [list(w) for w in e.shown]] if kind in ('warn', 'wait', 'delay') else [kind, *a])
    text = lambda p: r29.cstr(e, p).decode('latin1')
    def warn(sp): note('warn', text(e.r32(sp))); return 0
    def pause(sp): note('delay'); return 0
    def wait(sp): note('wait'); return 0
    def cue(sp): note('cue', e.r16(sp)); return 0
    free = [None]
    def screen(sp):
        note('discard')
        # what the player does there: a slot is freed, or nothing is
        if free[0] is not None: e.uc.mem_write(CH + 0x130 * free[0] + 0xed, b'\0')
        return 0
    for a, fn in ((R(0xBEF6), warn), (R(0x7ABC), pause), (R(0x6F46), wait), (R(0x971C), cue), (e.ov(7, 0x0F1C), screen)): e.hooks(a, fn)
    srnd = random.Random(35); ov, names, places = {}, {}, []
    for overlay, ats in STRINGS.items():
        for at in ats:
            t = r30.fake(srnd, r29.cstr(e, OV_BASE[overlay] + at))
            places.append((OV_BASE[overlay] + at, t + b'\0')); ov[f'{overlay}:{at:x}'] = t.decode('latin1')
    for i in range(256):
        t = ''.join(srnd.choice('abcdefgh') for _ in range(srnd.randrange(3, 12)))
        names[str(i)] = t; places.append((SPARE + 16 * i, t.encode() + b'\0'))
    out, failed, pristine = [], [], None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.shown.clear(); e.waits.clear(); moments.clear()
        seed = rnd.randrange(1 << 30); box = {}
        def setup(x):
            r = random.Random(seed)
            count = r.choice((1, 2, 3, 6, 8))
            x.w8(A4V - 0x1672, count)
            needed = r.sample(range(200, 250), 16)
            for i, v in enumerate(needed): x.w8(A4V - 0x55ce + i, v)
            # how the packs stand: room, full, or full of things that stay
            packs = r.choice(('room', 'room', 'mixed', 'full', 'full', 'locked'))
            free[0] = r.choice((None, r.randrange(count))) if packs == 'full' else None
            for k in range(8):
                c = CH + 0x130 * k
                x.uc.mem_write(c, (f'{"abcdefgh"[k]}{k}').encode().ljust(16, b'\0'))
                for p in (0x7d, 0x90, 0xa3, 0xb6, 0xc9, 0xdc, 0xef): x.uc.mem_write(c + p, bytes(19))
                whole = packs in ('full', 'locked') or (packs == 'mixed' and r.random() < .6)
                have = 18 if whole else r.randrange(18)
                for s in range(have):
                    x.w8(c + 0xdc + s, r.choice(needed) if packs == 'locked' and r.random() < .5 else r.randrange(1, 200))
                    x.w8(c + 0x90 + s, 0x40 if packs == 'locked' else r.choice((0, 0, 1, 0x40)))
                    if packs == 'locked' and r.random() < .5: x.w8(c + 0x90 + s, 0); x.w8(c + 0xdc + s, r.choice(needed))
                x.uc.mem_write(c + 0x113, bytes(r.choice((0, 0, 0, 0, 1)) if r.random() < .5 else 0 for _ in range(16)))
            found = r.choice((0, 1, 1, 2, 3, 10, r.randrange(1, 11)))
            x.w8(A4V + 0x709b, found)
            for t, base in enumerate((0x70a4, 0x70ae, 0x70b8, 0x70c2, 0x70cc, 0x70d6)):
                for i in range(10): x.w8(A4V + base + i, (r.choice(needed) if r.random() < .3 else r.randrange(1, 200)) if base == 0x70ae else r.randrange(4))
            money = lambda: r.choice((0, 0, 1, 999_999, 1_000_000, r.randrange(1, 100_000), r.getrandbits(28)))
            x.w32(A4V + 0x70a0, money()); x.w32(A4V + 0x709c, money())
            x.w32(A4V - 0x1308, r.getrandbits(20)); x.w32(A4V - 0x1304, r.getrandbits(16))
            x.w8(A4V - 0x104a, r.choice((0, 1, 2, 7))); x.w8(A4V - 0x1044, 0)
            for d in (0x1f73, 0x3264, -0x1ba, -0x1b9, 0x324e, 0x3259): x.w8(A4V + d, 1 if r.random() < .02 else 0)
            for d in (0x3263, 0x3262, 0x3261, 0x3260, 0x325f, 0x325e, 0x325d, 0x325c, 0x325b, 0x325a, 0x3258, 0x3257, 0x3256, 0x3255, 0x3254, 0x3253, 0x3252, 0x3251, 0x3250, 0x324f): x.w8(A4V + d, 0)
            for a, t in places: x.uc.mem_write(a, t)
            for i in range(256): x.w32(A4V - 0x502a + 4 * i, SPARE + 16 * i)
            box['free'] = free[0]; box['setup'] = True
            spans = [(-0x1672, 1), (-0x55ce, 16), (0x709b, 0x47), (-0x1308, 8), (-0x104a, 1), (-0x1044, 1), (0x1f73, 1), (-0x1ba, 2), (0x324e, 23)]
            spans += [(CH - A4V + 0x130 * k, 0x130) for k in range(8)]
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, m in spans for i in range(m)}
        try:
            v = Rc.run(e.ov(4, 0x13e14), (), setup, max_insn=3_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(str(x)[:100]); assert len(failed) < 10 + n // 4, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box['pre'].items(): init.setdefault(A4V + d, x)
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        after = {}
        for a in {int(a) for a in v['fin']} | set(v['wset']):
            if DATA_BASE <= a < DATA_BASE + DATA_LEN: after[str(a - A4V)] = e.uc.mem_read(a, 1)[0]
        out.append({'own': own, 'ri': sorted(ri), 'free': box['free'], 'moments': list(moments), 'after': after})
    seen = {}
    for r in out:
        for m in r['moments']: seen[m[0]] = seen.get(m[0], 0) + 1
    print('runs', len(out), 'no verdict', len(failed), sorted(set(failed))[:6], seen)
    return {'ov': ov, 'names': names, 'name_at': SPARE, 'a4': A4V, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = json.dumps(gen(random.Random(35), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
