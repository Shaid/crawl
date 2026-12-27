# /// The control panel OV4+0xB90C run whole with scripted keys.
"""What the panel draws at every key wait, what it asks of the rest of the program and the bytes it writes. The panel,
its composer `R+0x85DE`, the notice `R+0xBEF6` and the asker `R+0x8A40` run for real; windows are recorded as rules29
records them; files, songs, sound, the map change and the save are stubbed and noted. Every string composed from and every
name is made up. A run ends when the panel returns or the program would exit. `rules40.py OUT.json.gz [--n N]`."""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules29 as r29, rules39 as r39
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
from emu import Emu, A4V, DATA_BASE, DATA_LEN
from harness import Rec
from rules3 import R
from rules2 import CH

STRINGS = {4: (0xbccb, 0xbd77, 0xbd88, 0xbdb6, 0xbdd3, 0xbdf2, 0x14d12, 0x14d75, 0x14d93), 0: (0x865f, 0x8bf8, 0xbf76)}
NAMES = (-0x52b2, -0x52ae)
GAME, SPARE = -0x1b7, 0x608000
SKIPPED = (ord('G'),)            # the first letter of a sequence the port leaves out

def build():
    e = Emu(); e.shown = []; e.seen = []; e.waits = []; e.keys = []; e.patched = {}; e.calls = []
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
    hook(R(0x13C10), lambda sp: r29.sprintf(e, sp))
    def key(sp):
        e.waits.append(e.seen); e.seen = []
        if not e.keys:
            e.stop_pc = 1; e.uc.emu_stop(); return 0
        e.used += 1; return e.keys.pop(0)
    hook(R(0x6F46), key)
    def note(name, value=None, ret=0):
        def fn(sp):
            e.seen.append([name] if value is None else [name, value(sp)])
            return ret(sp) if callable(ret) else ret
        return fn
    def over(sp):
        e.seen.append(['exit']); e.stop_pc = 1; e.uc.emu_stop(); return 0
    hook(R(0xC5E8), over)
    hook(R(0x6346), note('song'))
    hook(R(0x971C), note('cue', lambda sp: e.r16(sp)))
    def games(sp):
        e.w8(A4V - 0x2a2c, e.count); e.seen.append(['list']); return 0
    hook(R(0x8200), games)
    hook(R(0xAE44), note('pick', ret=lambda sp: e.pick))
    hook(R(0x7CB8), note('load'))
    # the save routine runs with its two windows; what it writes between them is stubbed
    def save(uc, a, size, ud):
        e.seen.append(['save']); uc.reg_write(UC_M68K_REG_PC, e.ov(4, 0x14CB2))
    e.uc.hook_add(UC_HOOK_CODE, save, begin=e.ov(4, 0x14B8A), end=e.ov(4, 0x14B8A))
    hook(R(0x5756), note('write'))
    hook(e.ov(4, 0x97E6), note('tomap', lambda sp: e.r16(sp)))
    hook(e.ov(4, 0x60), note('entrance'))
    hook(e.ov(4, 0x98B4), note('entered'))
    hook(R(0xC934), note('turned', lambda sp: e.r16(sp)))
    hook(R(0x5EB2), lambda sp: 0x500000)
    for a in (0xE2, 0xBFDA, 0x81A8, 0xC038, 0x794C, 0x7940, 0x1D6, 0x9322):
        hook(R(a), lambda sp: 0)
    return e

def gen(rnd, n):
    e = build(); Rc = Rec(e)
    words = random.Random(40)
    text = {f'{ov}:{at:x}': r39.fake(words, r29.cstr(e, e.ov(ov, at) if ov else R(at))) for ov, ats in STRINGS.items() for at in ats}
    word = lambda: ''.join(words.choice('abcdefgh') for _ in range(words.randrange(2, 7)))
    names = {d: word() for d in NAMES}
    out, failed = [], 0
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        fight = rnd.random() < .25
        start = {-0x1664: rnd.choice((0, 1)), -0x1663: rnd.choice((0, 1)), -0x1662: rnd.randrange(10),
                 -0x104a: 2 if fight else 1, -0x32dd: rnd.choice((0, 0, 1, 7))}
        # the block the party stands in and whether its map allows saving
        block = rnd.randrange(4); start[0xdb9] = block
        for b in range(4): start[-0xde + 0x340 * b + 0x30c] = rnd.choice((0, 1, 1, 1))
        party = rnd.randrange(1, 9)
        start[-0x1672] = party
        levels = [rnd.choice((0, 1, 2, 3, 9, 200, 255)) for _ in range(8)]
        for i, v in enumerate(levels): start[CH - A4V + 0x130 * i + 0x23] = v
        # keys: mouse places and letters that leave the panel open, ending in whatever closes it
        stay = [0, 1, 2, 3, 4, 5, 6, ord('E'), ord('M'), ord('D'), ord('L'), ord('S'), ord('Q'), ord('W')]
        keys = [rnd.choice(stay + [89, 78, 1, 27, 13]) for _ in range(rnd.randrange(0, 14))] + [rnd.choice((27, 7, 65, 13, 79, 82, 66, 5 + 82))]
        count, pick = rnd.choice((0, 1, 1, 3)), rnd.choice((0xffff, 0, 2))
        game = word()
        e.keys = list(keys); e.seen = []; e.waits = []; e.used = 0; e.count = count; e.pick = pick
        def setup(x):
            for ov, ats in STRINGS.items():
                for at in ats: x.uc.mem_write(x.ov(ov, at) if ov else R(at), text[f'{ov}:{at:x}'] + b'\0')
            for i, d in enumerate(NAMES):
                x.uc.mem_write(SPARE + 16 * i, names[d].encode() + b'\0'); x.w32(A4V + d, SPARE + 16 * i)
            x.uc.mem_write(A4V + GAME, game.encode() + b'\0')
            for d, v in start.items(): x.w8(A4V + d, v)
        try:
            Rc.run(e.ov(4, 0xB90C), (), setup, max_insn=600_000, stops=(0xfffffe,))
        except Exception as x:
            failed += 1; assert failed < 30 + n // 3, str(x)[:200]; continue
        returned = e.stop_pc is None
        fin = {str(d): e.r8(A4V + d) for d in start}
        out.append({'start': {str(d): v for d, v in start.items()}, 'keys': keys, 'used': e.used, 'count': count, 'pick': pick,
                    'game': game, 'waits': e.waits, 'end': e.seen, 'returned': returned, 'fin': fin})
    print('runs', len(out), 'key waits', sum(len(r['waits']) for r in out), 'left out (no verdict)', failed)
    return {'a4': A4V, 'str': {k: v.decode('latin1') for k, v in text.items()}, 'names': {str(d): v for d, v in names.items()}, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = json.dumps(gen(random.Random(40), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
