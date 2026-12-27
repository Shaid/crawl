# /// The rest's three windows (R+0xFEA6) and the hirelings' pay page (OV4+0xC704).
"""Both routines run whole with the notice `R+0xBEF6`, the asker `R+0x8A40` and `sprintf` real and the windows recorded;
the routines that look at a member or the map answer what the run says, drawing and time are stubbed. Strings and names are
made up. `rules41.py OUT.json.gz [--n N]`."""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules29 as r29, rules39 as r39
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
from emu import Emu, A4V
from harness import Rec
from rules3 import R
from rules2 import CH

STRINGS = {0: (0x100a4, 0x100c0, 0x100e1, 0x1011c, 0x10138, 0x8bf8, 0xbf76), 4: (0xc944, 0xc963, 0xc96a, 0xc96f, 0xc974)}
SPARE = 0x608000

def build():
    e = Emu(); e.seen = []; e.waits = []; e.keys = []; e.patched = {}
    def hook(addr, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    text = lambda a: r29.cstr(e, a).decode('latin1')
    hook(R(0x188A), lambda sp: e.seen.append(['w', [e.r16(sp + 2 * i) for i in range(8)], text(e.r32(sp + 16))]) or 0)
    hook(R(0x3BC), lambda sp: e.seen.append(['p', text(e.r32(sp))]) or 0)
    hook(R(0x1B50), lambda sp: e.seen.append(['c', e.r16(sp)]) or 0)
    def fmt(sp):
        # the report's two arguments, as the rest hands them over
        if e.r32(sp + 4) == R(0x100e1): e.report = [e.r32(sp + 8) == R(0x1011c), e.r32(sp + 12)]
        return r29.sprintf(e, sp)
    hook(R(0x13C10), fmt)
    def key(sp):
        e.waits.append(e.seen); e.seen = []
        return e.keys.pop(0) if e.keys else 27
    hook(R(0x6F46), key)
    hook(e.ov(4, 0x57C), lambda sp: e.walk)
    hook(R(0xD064), lambda sp: e.stat)
    hook(R(0xCEC6), lambda sp: e.cond.get((e.r32(sp) - CH) // 0x130, 0))
    hook(R(0xAD56), lambda sp: 10); hook(R(0xAC46), lambda sp: 5)
    hook(R(0x6762), lambda sp: SPARE)
    hook(R(0x5EB2), lambda sp: SPARE + 0x1000)
    for a in (0xD1AE, 0xC7F8, 0xBFDA, 0xBE2A, 0xC038, 0x794C, 0x7940, 0x1D6, 0x9322, 0x81A8, 0xE2):
        hook(R(a), lambda sp: 0)
    for a in (0x108EC, 0x0, 0x10386, 0xB64A):
        hook(e.ov(4, a), lambda sp: 0)
    return e

def gen(rnd, n):
    e = build(); Rc = Rec(e)
    words = random.Random(41)
    text = {f'{ov}:{at:x}': r39.fake(words, r29.cstr(e, e.ov(ov, at) if ov else R(at))) for ov, ats in STRINGS.items() for at in ats}
    def places(x):
        for ov, ats in STRINGS.items():
            for at in ats: x.uc.mem_write(x.ov(ov, at) if ov else R(at), text[f'{ov}:{at:x}'] + b'\0')
    rests, wages = [], []
    while len(rests) < n:
        e.reset(); e.uc.ctl_flush_tb()
        e.walk = rnd.choice((0, 0, 0, 1)); e.stat = rnd.choice((0, 5, 5, 5))
        count = rnd.randrange(1, 9); food = rnd.choice((0, 1, 3, 8, 30, 2000))
        e.cond = {i: rnd.choice((0, 0, 0, 3, 13, 14, 15)) for i in range(count)}
        yes = rnd.choice((0, 0, 1, 89, 27, 78))
        e.keys = [yes, 13, 13]; e.seen = []; e.waits = []; e.report = None
        allowed = rnd.choice((0, 1, 1, 1))
        def setup(x):
            places(x)
            x.w8(A4V - 0x1672, count); x.w16(A4V - 0x1318, food); x.w8(A4V + 0xdb9, 0); x.w8(A4V - 0xde + 0x30e, allowed)
            x.w8(A4V - 0x104a, 1)
        Rc.run(R(0xFEA6), (), setup, max_insn=600_000)
        rests.append({'count': count, 'food': food, 'cond': [e.cond[i] for i in range(count)], 'blocked': bool(e.walk) or not allowed,
                      'weak': e.stat < 1, 'yes': yes, 'report': e.report, 'waits': e.waits})
    name = lambda: ''.join(words.choice('abcdefgh') for _ in range(words.randrange(2, 12)))
    while len(wages) < n:
        e.reset(); e.uc.ctl_flush_tb()
        count = rnd.randrange(1, 9)
        ids = [rnd.randrange(20)] + [rnd.choice((rnd.randrange(20), rnd.randrange(20, 30))) for _ in range(count - 1)]
        ids = [i if k == 0 or i not in ids[:k] else 19 - k for k, i in enumerate(ids)]
        e.cond = {i: rnd.choice((0, 0, 0, 3, 13, 14, 15)) for i in range(8)}
        levels = [rnd.choice((1, 2, 7, 30, 200, 255)) for _ in range(count)]
        names = [name() for _ in range(count)]
        gold = rnd.choice((0, 100, 2000, 100000, 4000000000))
        e.keys = [13] * 3; e.seen = []; e.waits = []
        def setup(x):
            places(x)
            x.w8(A4V - 0x1672, count); x.w8(A4V - 0x104a, 1); x.w32(A4V - 0x1308, gold)
            for k in range(30): x.w8(A4V - 0x1670 + k, ids[k] if k < count else 0xff)
            for k in range(count):
                x.uc.mem_write(CH + 0x130 * k, names[k].encode() + b'\0'); x.w8(CH + 0x130 * k + 0x23, levels[k])
        # a member who leaves changes the places the conditions are asked by: the answers go by the record's level
        conds = {levels[k]: e.cond[k] for k in range(count)}
        e.cond = type('C', (), {'get': lambda self, i, d=0: conds.get(e.r8(CH + 0x130 * i + 0x23), 0)})()
        Rc.run(e.ov(4, 0xC704), (), setup, max_insn=1_500_000)
        wages.append({'count': count, 'ids': ids, 'levels': levels, 'names': names, 'cond': [conds[l] for l in levels], 'gold': gold, 'waits': e.waits})
    print('rests', len(rests), 'key waits', sum(len(r['waits']) for r in rests), 'wages', len(wages), 'key waits', sum(len(r['waits']) for r in wages))
    return {'a4': A4V, 'str': {k: v.decode('latin1') for k, v in text.items()}, 'rests': rests, 'wages': wages}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 150
    data = json.dumps(gen(random.Random(41), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
