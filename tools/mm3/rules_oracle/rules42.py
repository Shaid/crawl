# /// The panel's Bash, Dismiss, View and Map, the member picker, the little map of Wizard Eye and the picker of saved games.
"""Whole routines with scripted keys: bash `R+0x10E44`, dismiss `R+0x10C82`, the notes `R+0x11146`, the map `R+0x10158`,
the square's mark and the little map `R+0xC934`, the member picker `OV4+0xC222`, the picker of saved games `R+0xAE44`.
Before every run the data segment above the jump table is blanked and filled with made-up tables, maps, names and
strings, so nothing of the program's data is read; any byte read below the blanked part fails the run. Windows and prints
are recorded as rules40 records them, and a draw list is copied when a window names it.
`rules42.py OUT.json.gz [--n N]`."""
import base64, gzip, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules29 as r29, rules39 as r39
from unicorn import UC_HOOK_CODE, UC_HOOK_MEM_READ
from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
from emu import Emu, A4V, DATA_BASE, DATA_LEN
from harness import Rec
from rules3 import R
from rules2 import CH, SEED

BLANK = -0x7600                  # above the jump table
MAZE, BLOCK, SPARE = -0xde, 0x340, 0x608000
STRINGS = {4: (0xc348, 0xc36a, 0xc37d, 0x102b0, 0xc1ac), 7: (0x2746, 0x274e), 0: (0x10dfc, 0x10e1b, 0x10c54, 0x10c81, 0x11468, 0x114a5, 0x114b1, 0x114c9, 0xb4c3, 0xb4da, 0xce56, 0xbf76)}
LIST = 0x21fe

def sprintf(e, sp):
    """rules29's, with the leading zero of a width (`%03d`), which the program's own `sprintf` prints (tried)"""
    fmt, p = r29.cstr(e, e.r32(sp + 4)), sp + 8
    zero = [m[1].startswith(b'0') and m[3] in b'sudxc' and m[3] not in b'sc' for m in r29.CONV.finditer(fmt)]
    vals = [e.r32(p + 4 * i) for i in range(len(zero))]
    if not any(zero): return r29.sprintf(e, sp)
    it = iter(zip(zero, vals))
    def one(m):
        z, v = next(it)
        if m[3] == b's': return r29.cstr(e, v)
        n = v - (1 << 32) if m[3] == b'd' and v >= 1 << 31 else v
        s = b'%d' % n
        w = int(m[1] or 0)
        return s.rjust(w, b'0' if z else b' ')
    e.uc.mem_write(e.r32(sp), r29.CONV.sub(one, fmt) + b'\0')
    return e.r32(sp)

def build():
    e = Emu(); e.seen = []; e.waits = []; e.keys = []; e.patched = {}; e.low = None; e.top = 0
    def hook(addr, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    e.hooks = hook
    text = lambda a: r29.cstr(e, a).decode('latin1')
    def listed(t):
        # a window that names the list at A4+0x21FE takes a copy of it along
        if f'{A4V + LIST:x}' not in t: return []
        out, o = [], 3
        while (v := e.r16(A4V + LIST + 2 * o)) != 0xffff: out.append(v); o += 1
        return [out]
    def win(sp):
        t = text(e.r32(sp + 16)); e.seen.append(['w', [e.r16(sp + 2 * i) for i in range(8)], t] + listed(t)); return 0
    def pr(sp):
        t = text(e.r32(sp)); e.seen.append(['p', t] + listed(t)); return 0
    hook(R(0x188A), win); hook(R(0x3BC), pr)
    hook(R(0x1B50), lambda sp: e.seen.append(['c', e.r16(sp)]) or 0)
    hook(R(0x13C10), lambda sp: sprintf(e, sp))
    def key(sp):
        e.waits.append(e.seen); e.seen = []
        if not e.keys:
            e.stop_pc = 1; e.uc.emu_stop(); return 0
        e.used += 1; return e.keys.pop(0)
    hook(R(0x6F46), key)
    hook(R(0x971C), lambda sp: e.seen.append(['cue', e.r16(sp)]) or 0)
    hook(R(0x945E), lambda sp: e.seen.append(['splat', e.r16(sp + 4), e.r16(sp + 6), e.r16(sp + 8)]) or 0)
    hook(R(0x5EB2), lambda sp: 0x500000)
    hook(R(0x6762), lambda sp: SPARE + 0x4000)
    hook(R(0x1E), lambda sp: 0)
    who = lambda a: (a - CH) // 0x130
    hook(R(0xCEC6), lambda sp: e.cond[who(e.r32(sp))])
    hook(R(0xD064), lambda sp: e.stat[who(e.r32(sp))] if (e.r16(sp + 4), e.r16(sp + 6)) == (0, 0) else 1 // 0)
    hook(e.ov(4, 0xECE8), lambda sp: e.seen.append(['hurt', who(e.r32(sp)), e.r16(sp + 4)]) or 0)
    hook(e.ov(4, 0x102B6), lambda sp: int(e.r16(sp) in e.skills))
    # the file a saved game lies in: its name and the highest level in it
    def head(sp):
        n = e.r16(sp); e.uc.mem_write(e.r32(sp + 2), e.games[n][0].encode() + b'\0'); e.w8(e.r32(sp + 6), e.games[n][1]); return 0
    hook(R(0x7FDC), head)
    # the two texts of the notes: the pointer and the table of offsets the loader makes
    def texts(sp):
        t = e.notes[0 if text(e.r32(sp)).startswith('corak') else 1]
        e.w32(A4V + 0x1f8c, SPARE + 0x8000)
        e.uc.mem_write(SPARE + 0x8000, b''.join(x.encode() + b'\0' for x in t))
        at = 0
        for i, x in enumerate(t): e.w16(A4V + 0x1f90 + 2 * i, at); at += len(x) + 1
        return 0
    hook(R(0xB7F4), texts)
    hook(R(0xAD56), lambda sp: e.top); hook(e.ov(4, 0x82DC), lambda sp: 0); hook(e.ov(4, 0), lambda sp: e.seen.append(['redraw']) or 0)
    for a in (0xE2, 0xBFDA, 0xBE2A, 0xC038, 0xBFAE, 0xBF7E, 0x794C, 0x7940, 0xD1AE, 0xC7F8, 0x94CC, 0x8518, 0x8D3E, 0x81A8, 0xFE38):
        hook(R(a), lambda sp: 0)
    hook(e.ov(4, 0xF0DC), lambda sp: 0)
    def rd(uc, access, addr, size, value, ud):
        if addr < A4V + BLANK and not uc.reg_read(UC_M68K_REG_PC) == addr: e.low = addr
    e.uc.hook_add(UC_HOOK_MEM_READ, rd, begin=DATA_BASE, end=A4V + BLANK - 1)
    return e

def world(rnd, start):
    """four blocks of map around the party, with tables of our own shape; `start` gets every byte outside the blocks"""
    outdoors = rnd.random() < .4
    maze = bytearray(rnd.randrange(256) for _ in range(4 * BLOCK))
    ids = [rnd.randrange(1, 0x60) for _ in range(4)]
    for b in range(4):
        base = b * BLOCK
        for c in range(256):
            # mostly plain squares: some with sides, a few solid, the map's `none`
            v = rnd.choice((0, 0, rnd.randrange(65536), rnd.randrange(8) << (4 * rnd.randrange(4)), rnd.randrange(8) << (4 * rnd.randrange(4)), 0x1111))
            maze[base + 2 * c:base + 2 * c + 2] = struct.pack('>H', v & (0x7777 if rnd.random() < .7 else 0xffff))
        few = rnd.choice((0, 1, 2, 3))
        for i in range(32): maze[base + 0x320 + i] = (0, 0xff, rnd.randrange(256), rnd.randrange(256) & rnd.randrange(256))[few]
        for off in (0x308, 0x309, 0x30a, 0x30b): maze[base + off] = rnd.choice((0, *ids))
        for off in (0x30f,): maze[base + off] = rnd.choice((0, 1, 1, 7))
        for off in (0x31b, 0x31c, 0x31d): maze[base + off] = rnd.randrange(10, 80)
    b8 = lambda d, v: start.__setitem__(d, v & 255)
    b16 = lambda d, v: (b8(d, v >> 8), b8(d + 1, v))
    b8(-0x3305, int(outdoors)); b8(0xdb9, rnd.randrange(4))
    for i in range(4):
        b8(-0x3f2f + i, ids[i]); b8(-0x3da1 + i, rnd.choice((0, 0, 16))); b8(-0x3d9d + i, rnd.choice((0, 0, 16)))
    b8(-0x1667, rnd.randrange(16)); b8(-0x1666, rnd.randrange(16)); b8(-0x1668, rnd.randrange(4))
    b8(-0x1665, rnd.choice((rnd.randrange(1, 0x68), 0x69, rnd.randrange(0x42, 0x6a))))
    for i in range(16): b8(-0x3a6a + i, rnd.randrange(20))
    for i in range(7): b16(-0x3a86 + 2 * i, rnd.randrange(90)); b16(-0x3a78 + 2 * i, rnd.randrange(90))
    # the sides of a square: which nibble each facing has is made up too
    nib = rnd.sample(range(4), 4)
    for f in range(4):
        b16(-0x32fa + 2 * f, 7 << (4 * nib[f])); b16(-0x2474 + 0x58 * f + 4, 7 << (4 * nib[f])); b16(-0x2314 + 0x58 * f + 4, 4 * nib[f])
        b16(-0x21b4 + 2 * f, 0xffff ^ (15 << (4 * nib[f])))
        b8(-0x25e4 + 0x2e * f + 7, rnd.choice((0, 0, 1, -1))); b8(-0x252c + 0x2e * f + 7, rnd.choice((0, 0, 1, -1)))
    return bytes(maze)

def gen(rnd, n):
    e = build(); Rc = Rec(e)
    words = random.Random(42)
    fake = {f'{ov}:{at:x}': r39.fake(words, r29.cstr(e, e.ov(ov, at) if ov else R(at))) for ov, ats in STRINGS.items() for at in ats}
    word = lambda lo=2, hi=9: ''.join(words.choice('abcdefgh') for _ in range(words.randrange(lo, hi)))
    names = {**{-0x4946 + 4 * i: word() for i in range(0x69)}, **{-0x47e2 + 4 * i: word() for i in range(4)}, **{-0x46b6 + 4 * i: word() for i in range(2)}, -0x442e: word(), -0x52aa: '%s ' + word()}
    notes = [[word(3, 60) for _ in range(0x69)], [word(3, 40) for _ in range(19)] + ['']]
    out = {k: [] for k in ('bash', 'dismiss', 'pick', 'notes', 'map', 'eye', 'games', 'trap', 'heal', 'border')}
    failed = dict.fromkeys(out, 0)
    for unit in out:
        want = n if unit not in ('map', 'eye') else max(1, n // 2)
        while len(out[unit]) < want:
            e.reset(); e.uc.ctl_flush_tb()
            start = {}
            maze = world(rnd, start)
            count = rnd.randrange(1, 9)
            start[-0x1672] = count
            start[-0x104a] = rnd.choice((1, 1, 1, 2, 7))
            ids = rnd.sample(range(20), 8) if rnd.random() < .3 else rnd.sample(range(30), 8)
            for i, v in enumerate(ids): start[-0x1670 + i] = v
            members = [word(3, 12) for _ in range(8)]
            for i in range(4): start[SEED + i] = rnd.randrange(256)
            e.cond = {i: rnd.choice((16, 16, 16, 0, 3, 7, *range(8, 16))) for i in range(-1, 8)}
            e.stat = {i: rnd.randrange(1, 60) for i in range(-1, 8)}
            e.skills = {k for k in (4, 6) if rnd.random() < .6}
            e.games = [[word(1, 20) if rnd.random() < .9 else '', rnd.randrange(100)] for _ in range(rnd.randrange(1, 11))]
            e.notes = notes
            args, keys, entry = (), [], None
            if unit == 'bash':
                start[-0x3305] = int(rnd.random() < .1); entry = R(0x10E44); args = tuple(start[d] for d in (-0x1667, -0x1666, -0x1668))
            elif unit == 'dismiss':
                entry = R(0x10C82); keys = [rnd.choice((0, 13, 65, *range(201, 209))) for _ in range(rnd.randrange(3))] + [rnd.choice((6, 27, *[200 + rnd.randrange(1, count + 1)] * 4))] + [13, 27]
            elif unit == 'pick':
                entry = e.ov(4, 0xC222); keys = [rnd.choice((0, 13, 65, *range(201, 209))) for _ in range(rnd.randrange(12))] + [27, 27]; start[0x7163] = rnd.choice((0, 0, 1))
            elif unit == 'notes':
                entry = R(0x11146); keys = [13] * 12
                for i in range(24): start[-0x12fc + i] = rnd.randrange(256)
                for i in range(6): start[-0x3c08 + i] = rnd.randrange(0x9d); start[-0x3c03 + i] = rnd.randrange(0x9d)
                order = rnd.sample(range(19), 19)
                for i, v in enumerate(order): start[-0x3bfe + i] = v
                start[-0x35a0] = 0; start[-0x359f] = rnd.choice((0, 1)); start[-0x32dc] = 0; start[-0x32db] = rnd.choice((0, 0x40))
                start[0xc6a + 3] = rnd.choice((0, 1))
            elif unit == 'map': entry = R(0x10158); keys = [13, 13]
            elif unit == 'eye':
                entry = R(0xC934); args = (rnd.choice((0, 1)),)
                start[-0x165e] = rnd.choice((0, 1, 1, 1)); start[-0x32e1] = rnd.choice((0, 1)); start[0x21fc] = rnd.choice((0, 1))
            elif unit == 'trap':
                # one, a pair or the whole party is struck; no save is made and nobody is shielded
                entry = e.ov(4, 0xED8E); args = (rnd.randrange(60), rnd.randrange(8), rnd.randrange(count)); start[0x70e0] = rnd.randrange(3)
            elif unit == 'border':
                entry = R(0x86A8); e.skills = {k for k in (6, 16, 17) if rnd.random() < .6}
                for d in (-0x1660, 0xd3e, -0x330b, -0x1321, -0x131f, -0x131d, -0x131b): start[d] = rnd.choice((0, 0, 1, 200))
                for d in (-0x330c, -0x330d, -0x330e): start[d] = rnd.randrange(12)
                for i in range(20): start[0xc92 + i] = rnd.randrange(255)
            elif unit == 'heal':
                who = rnd.randrange(count); entry = e.ov(8, 0x8C); e.top = rnd.randrange(1, 200); hp = rnd.choice((0, 1, e.top, e.top + 5, rnd.randrange(200)))
                args = ((CH + 0x130 * who, 4), rnd.randrange(60))
            else:
                entry = R(0xAE44); start[-0x2a2c] = len(e.games)
                keys = [rnd.choice((0, 1, *range(2, 12), *range(48, 58), 13, 14, 15, 65, 222, 223, 242, 243)) for _ in range(rnd.randrange(8))] + [rnd.choice((12, 27, 83, 15, 13))] + [27]
                start[-0x1c4] = rnd.choice((0, 0, 0, 1))
                files = [word(3, 9) for _ in e.games]
            e.keys = list(keys); e.seen = []; e.waits = []; e.used = 0; e.low = None
            def setup(x):
                x.uc.mem_write(A4V + BLANK, bytes(DATA_BASE + DATA_LEN - A4V - BLANK))
                x.uc.mem_write(A4V + MAZE, maze)
                for k, v in fake.items():
                    ov, at = k.split(':'); x.uc.mem_write(x.ov(int(ov), int(at, 16)) if ov != '0' else R(int(at, 16)), v + b'\0')
                for i, (d, s) in enumerate(names.items()):
                    x.uc.mem_write(SPARE + 32 * i, s.encode() + b'\0'); x.w32(A4V + d, SPARE + 32 * i)
                for i, s in enumerate(members): x.uc.mem_write(CH + 0x130 * i, s.encode() + b'\0'); x.w8(CH + 0x130 * i + 0x12f, i + 1)
                for d, v in start.items(): x.w8(A4V + d, v)
                if unit == 'heal': x.w16(CH + 0x130 * who + 0x126, hp)
                if unit == 'games':
                    for i, f in enumerate(files): x.uc.mem_write(A4V - 0x194 + 18 * i, f.encode() + b'\0')
            try: v = Rc.run(entry, args, setup, max_insn=3_000_000, stops=(0xfffffe,))
            except Exception as x:
                failed[unit] += 1; assert failed[unit] < 30 + want // 3, f'{unit}: {str(x)[:200]}'; continue
            assert e.low is None, f'{unit}: read A4{e.low - A4V:+x}, below the blanked data'
            r = {'start': {str(d): s for d, s in start.items()}, 'keys': keys, 'used': e.used, 'waits': e.waits, 'end': e.seen, 'returned': e.stop_pc is None, 'ret': v['ret']}
            after = bytes(e.uc.mem_read(A4V + MAZE, 4 * BLOCK))
            if unit in ('bash', 'dismiss', 'map', 'eye'): r['maze'] = base64.b64encode(maze).decode()
            if unit in ('bash', 'eye'): r['wrote'] = [[i, after[i]] for i in range(len(maze)) if after[i] != maze[i]]
            if unit == 'bash': r['cond'] = {str(k): s for k, s in e.cond.items()}; r['stat'] = {str(k): s for k, s in e.stat.items()}; r['seed'] = [e.r8(A4V + SEED + i) for i in range(4)]
            if unit in ('map', 'eye'): r['skills'] = sorted(e.skills)
            if unit == 'eye': r['arg'] = args[0]; r['open'] = e.r8(A4V + 0x21fc)
            if unit in ('dismiss', 'pick'): r['members'] = members
            if unit == 'pick': r['cond'] = {str(k): s for k, s in e.cond.items()}
            if unit == 'dismiss':
                r['party'] = [e.r8(A4V - 0x1670 + i) for i in range(8)]; r['count'] = e.r8(A4V - 0x1672)
                r['after'] = [r29.cstr(e, CH + 0x130 * i).decode('latin1') + '/' + str(e.r8(CH + 0x130 * i + 0x12f)) for i in range(8)]
            if unit == 'border': r['skills'] = sorted(e.skills); r['list'] = [e.r16(A4V + 0xcbe + 2 * i) for i in range(64)]; r['steps'] = [e.r8(A4V + d) for d in (-0x330c, -0x330d, -0x330e)]
            if unit == 'trap': r['args'] = args; r['cond'] = {str(k): s for k, s in e.cond.items()}
            if unit == 'heal': r['args'] = [who, args[1]]; r['cond'] = {str(k): s for k, s in e.cond.items()}; r['hp'] = [hp, e.top, e.r16(CH + 0x130 * who + 0x126)]
            if unit == 'games': r['games'] = e.games; r['files'] = files
            out[unit].append(r)
    for k, v in out.items(): print(k, 'runs', len(v), 'key waits', sum(len(r['waits']) for r in v), 'left out (no verdict)', failed[k])
    return {'a4': A4V, 'str': {k: v.decode('latin1') for k, v in fake.items()}, 'names': {str(d): v for d, v in names.items()}, 'texts': notes, **out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 60
    data = json.dumps(gen(random.Random(42), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
