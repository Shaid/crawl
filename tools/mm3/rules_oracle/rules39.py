# /// The windows and drawing of the inn's roster screen (OV3+0x776) and of creation (OV6+0xA1C) at every wait.
"""The two screens of rules21 run whole again with what they draw recorded instead of silenced: windows opened and closed
(`R+0x188A`, `R+0x1B50`), prints (`R+0x3BC`) with the draw lists their text names, sprites (`R+0x945E`), notices,
confirm askers and the name prompt. The composing routines (`OV3+0x15FA`, `OV6+0x5FE` / `+0x670` / `+0x9B0`) and the
emulated `sprintf` run for real; every format string of the two overlays and every name a data pointer reaches is made up
first. What is stubbed: files (a handle and the name), sound, mouse pointer, page flips, the dice step, the member page.
`rules39.py OUT.json.gz [--n N]`."""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A5, UC_M68K_REG_A7, UC_M68K_REG_PC, UC_M68K_REG_D0
import rules21 as r21, rules29 as r29
from emu import Emu, A4V, DATA_BASE, DATA_LEN, HEAP
from harness import Rec
from rules3 import R

ROSTER, SIZE = r21.ROSTER, r21.SIZE
HANDLES, FACES, FAKE = 0x500000, 0x580000, 0xa00000
# format strings of overlay 3 and overlay 6 (the start of each)
STRINGS = {3: (0x11c6, 0x121b, 0x1270, 0x12ac, 0x12ae, 0x12af, 0x12da, 0x12f8, 0x130d, 0x134f, 0x1391, 0x13c6, 0x18e0, 0x18ee, 0x18fd, 0x1b92),
           6: (0x186, 0x434, 0x468, 0x834, 0xa16, 0x1557, 0x1613, 0x161e, 0x1648, 0x1653, 0x167c, 0x1684, 0x168f, 0x16b9, 0x16c4)}
# name tables of the data segment: first pointer, count
NAMES = {'class': (-0x483e, 10), 'race': (-0x4812, 5), 'sex': (-0x47ee, 2), 'align': (-0x47fa, 3), 'attr': (-0x478e, 7), 'pick': (-0x52a2, 2)}

def fake(rnd, text):
    """the same length, conversions, control codes and their operands; other letters"""
    keep, i = set(), 0
    for m in r29.CONV.finditer(text): keep.update(range(m.start(), m.end()))
    while i < len(text):
        c = text[i]
        if c < 32:
            n = {9: 3, 11: 3, 4: 3, 12: 2, 3: 1, 8: 1}.get(c, 0)
            if c == 12 and text[i + 1:i + 2] == b'd': n = 1
            if c == 3 and text[i + 1:i + 2] == b'm': n = 2
            keep.update(range(i, i + 1 + n)); i += 1 + n
        else: i += 1
    return bytes(c if j in keep or c < 32 or c >= 127 else rnd.choice(b'abcdefgh ') for j, c in enumerate(text))

def build(unit):
    e = Emu(); e.patched = {}; e.keys = []; e.yes = []; e.name = []; e.seen = []; e.waits = []; e.loaded = []; e.a5 = None
    def hook(addr, fn):
        def h(uc, a, size, ud):
            sp = uc.reg_read(UC_M68K_REG_A7)
            r = fn(sp + 4)
            if r is not None: uc.reg_write(UC_M68K_REG_D0, r & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        e.uc.hook_add(UC_HOOK_CODE, h, begin=addr, end=addr)
    def stop():
        e.stop_pc = 1; e.uc.emu_stop(); return 0
    def wait(what):
        e.waits.append([what, e.seen]); e.seen = []
    def text(a): return r29.cstr(e, a).decode('latin1')
    def draw_list(a):
        out = []
        for _ in range(24):
            w = [e.r16(a + 2 * i) for i in range(4)]
            if w[0] == 0xffff:
                p = (w[1] << 16) | w[2]
                if HANDLES <= p < HANDLES + 0x10000: out.append(e.loaded[(p - HANDLES) // 0x100]); a += 6
                elif FACES <= p < FACES + 0x3000: out.append(f'face {(p - FACES) // 0x100}'); a += 6
                else: break
            else: out.append([((x + 0x8000) & 0xffff) - 0x8000 for x in w]); a += 8
        return out
    def lists(s):
        got, i = {}, 0
        while (i := s.find('\x05', i)) >= 0:
            h = int(s[i + 1:i + 9], 16); got[s[i + 1:i + 9]] = draw_list(h); i += 9
        return got
    def key(sp):
        wait('key')
        if not e.keys: return stop()
        e.used += 1; return e.keys.pop(0)
    hook(R(0x6F46), key)
    def confirm(sp):
        e.seen.append(['confirm', text(e.r32(sp))]); wait('yes')
        return e.yes.pop(0) if e.yes else stop()
    hook(R(0x8A40), confirm)
    def name(sp):
        wait('name')
        if e.name is None: return stop()
        e.uc.mem_write(e.r32(sp), bytes(e.name) + b'\0'); return len(e.name)
    hook(R(0xB5CE), name)
    def opened(sp):
        e.seen.append(['w', [e.r16(sp + 2 * i) for i in range(8)], p := text(e.r32(sp + 16)), lists(p)]); return 0
    hook(R(0x188A), opened)
    def printed(sp):
        a = e.r32(sp)
        # the way out of the inn prints the view's own list five times over, dimmed: a transition, not ported
        if unit == 'roster' and a == e.a_exit: return 0
        s = text(a); e.seen.append(['p', s, lists(s)]); return 0
    hook(R(0x3BC), printed)
    # its format is composed into the common buffer: the print is told by the sprintf before it
    e.a_exit = None
    def closed(sp):
        e.seen.append(['c', e.r16(sp)]); return 0
    hook(R(0x1B50), closed)
    hook(R(0x945E), lambda sp: e.seen.append(['s', e.loaded[(e.r32(sp) - HANDLES) // 0x100], e.r16(sp + 4), e.r16(sp + 6), e.r16(sp + 8)]) or 0)
    hook(R(0xBEF6), lambda sp: e.seen.append(['box', text(e.r32(sp))]) or 0)
    hook(R(0x971C), lambda sp: e.seen.append(['sound', e.r16(sp)]) or 0)
    def fmt(sp):
        out = r29.sprintf(e, sp)
        e.a_exit = out if unit == 'roster' and e.r32(sp + 4) == e.ov(3, 0x140b) else None
        return out
    hook(R(0x13C10), fmt)
    def load(sp):
        e.loaded.append(text(e.r32(sp)).lower()); return HANDLES + 0x100 * (len(e.loaded) - 1)
    hook(R(0x5EB2), load); hook(R(0x5F8E), load)
    hook(R(0x6762), lambda sp: ROSTER)
    hook(R(0x6106), lambda sp: e.seen.append(['raw', text(e.r32(sp)).lower()]) or 0)
    hook(R(0xAA80), lambda sp: 0)
    for a in (0x81A8, 0x94CC, 0x5756, 0x86A8, 0xC5E8, 0x7F3E, 0xC0F0, 0x6550, 0x794C, 0xC038, 0xBFDA, 0xBE2A, 0xC096, 0x12FAE,
              0x1D6, 0x9322, 0xE2, 0x7940, 0xD1AE, 0x7B0E):
        hook(R(a), lambda sp: 0)
    hook(e.ov(4, 0xB6F8), lambda sp: 0)
    def faces(sp):
        # the routine that loads the thirty portraits: a handle for each place
        for i in range(30): e.w32(A4V + 0xd40 + 4 * i, FACES + 0x100 * i)
        return 0
    hook(R(0x8C00), faces)
    if unit == 'roster':
        hook(e.ov(7, 0xA96), lambda sp: e.seen.append(['member', e.r16(sp)]) or 0)
        hook(e.ov(6, 0xA1C), lambda sp: e.seen.append(['create']) or 0)
        hook(e.ov(4, 0xB8C8), lambda sp: 0)
    else:
        def frame(uc, a, size, ud): e.a5 = uc.reg_read(UC_M68K_REG_A5)
        e.uc.hook_add(UC_HOOK_CODE, frame, begin=e.ov(6, 0xA24), end=e.ov(6, 0xA24))
    return e

class Words:
    def __init__(self, e, rnd):
        self.places, self.str, self.names, self.ptrs = [], {}, {}, []
        for ov, ats in STRINGS.items():
            for at in ats:
                a = e.ov(ov, at)
                t = fake(rnd, r29.cstr(e, a))
                # the two places of the hirelings' notice hold one text
                if (ov, at) == (3, 0x134f): t = self.str['3:130d'].encode('latin1')
                self.places.append((a, t + b'\0')); self.str[f'{ov}:{at:x}'] = t.decode('latin1')
        spare = FAKE
        for kind, (d, n) in NAMES.items():
            for k in range(n):
                t = ''.join(rnd.choice('abcdefgh') for _ in range(rnd.randrange(2, 9)))
                self.names[f'{kind}{k}'] = t; self.places.append((spare, t.encode() + b'\0')); self.ptrs.append((d + 4 * k, spare)); spare += 32
    def write(self, e):
        for a, t in self.places: e.uc.mem_write(a, t)
        for d, p in self.ptrs: e.w32(A4V + d, p)

def gen(rnd, n):
    out, words, a5, failed = [], None, {}, []
    for unit in ('roster', 'create'):
        e = build(unit); Rc = Rec(e); e.uc.mem_map(FAKE, 0x10000)
        if words is None: words = Words(e, random.Random(39))
        pristine, got = None, 0
        while got < n:
            e.reset(); e.uc.ctl_flush_tb()
            if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
            keys = (r21.roster_keys if unit == 'roster' else r21.create_keys)(rnd)
            yes = [rnd.choice((1, 1, 0)) for _ in range(20)]
            name = [] if rnd.random() < .15 else [rnd.choice(b'ABCDEFGHIJ') for _ in range(rnd.randrange(1, 11))]
            e.keys[:] = keys; e.yes[:] = yes; e.name = name; e.seen = []; e.waits.clear(); e.loaded.clear(); e.used = 0
            box = {}
            base = (r21.roster_setup if unit == 'roster' else r21.create_setup)(rnd)
            def setup(x):
                base(x)
                words.write(x)
                # creation is reached from the roster screen, which has loaded the portraits
                if unit == 'create':
                    for i in range(30): x.w32(x.g(0xd40) + 4 * i, FACES + 0x100 * i)
                # read by the emulated `sprintf` and the list reader, past the recorder
                box['pre'] = bytes(x.uc.mem_read(DATA_BASE, DATA_LEN))
                box['roster'] = bytes(x.uc.mem_read(ROSTER, 30 * SIZE))
                box['party'] = bytes(x.uc.mem_read(r21.CH, 8 * SIZE))
            try:
                Rc.run(e.ov(3, 0x776) if unit == 'roster' else e.ov(6, 0xA1C), (), setup, ret_bits=16, max_insn=6_000_000, stops=(0xfffffe,))
            except Exception as x:
                failed.append(f'{unit}: {str(x)[:100]}'); assert len(failed) < 30 + n // 3, failed[:6]; continue
            returned = e.stop_pc is None
            waits = list(e.waits) + ([['end', e.seen]] if returned else [])
            # the frame's own lists by their offset under A5, not by where the stack lay
            text = json.dumps(waits)
            if unit == 'create':
                for off in (0x18, 0x2c): text = text.replace(f'{e.a5 - off:8x}', f'S{off:x}'.rjust(8))
            # the start state: the whole of the data segment's bytes that differ from the file, and the roster
            pre, ri = box['pre'], []
            own = {str(a): pre[a] for a in range(DATA_LEN) if pre[a] != pristine[a]}
            own = {d: v for d, v in own.items() if not any(p <= int(d) - (A4V - DATA_BASE) < p + 4 for p, _ in words.ptrs)}
            r = {f'{i}': box['roster'][i * SIZE:(i + 1) * SIZE].hex() for i in range(30) if any(box['roster'][i * SIZE:(i + 1) * SIZE])}
            out.append({'unit': unit, 'keys': keys, 'yes': yes, 'name': name, 'returned': returned, 'own': own, 'roster': r, 'waits': json.loads(text)})
            got += 1
        print(unit, got, 'key waits', sum(len(r['waits']) for r in out if r['unit'] == unit))
    print('left out (no verdict)', len(failed), sorted(set(failed))[:4])
    return {'a4': A4V, 'str': words.str, 'names': words.names, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 40
    data = json.dumps(gen(random.Random(39), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())
