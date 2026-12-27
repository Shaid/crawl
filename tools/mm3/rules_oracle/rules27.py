"""Pass 22: the title picture and menu `OV3+0x314` (with its name prompt +0x1442) and the lost party's scene at the end of
the play loop (`OV4+0x7D9E..0x7D86`), each run whole as the list of requests it makes.

Every constant the port reads (`k(0x…)` in title.ts / death.ts) is replaced by a made-up one in the overlay's own
instructions; keys, answers and the two layers are made up. Drawing, files, sound, windows and the key wait are stubs.
The check out of the manual (+0x40) is stubbed and never run; nothing of it is read here.
Usage: rules27.py OUT.json.gz [--n N]"""
import gzip, json, random, re, struct, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import *
from emu import Emu, A4V, HEAP, STACK_TOP, OV_BASE
from rules23 import constant, patch, s16, LIB, BM

HERE = os.path.dirname(os.path.abspath(__file__))
PICT = 0x1000000
LIST_ARRAYS = r'\[((?:0x[0-9a-f]+, )+0x[0-9a-f]+)\]'

def offsets(port):
    """the places the port reads: k(0x…) and the lists of places it hands to its window and note helpers"""
    src = open(os.path.join(HERE, '..', port)).read()
    found = {int(m, 16) for m in re.findall(r'\bk\(0x([0-9a-f]+)\)', src)}
    for m in re.findall(LIST_ARRAYS, src):
        found |= {int(x, 16) for x in re.findall(r'0x([0-9a-f]+)', m)}
    return sorted(found)

class Stop(Exception): pass

class Screen:
    def __init__(self, seg):
        e = self.e = Emu()
        self.ov = OV_BASE[seg]
        uc = e.uc
        for base in LIB.values():
            uc.mem_write(base - 0x400, b'\x4e\x75' * 0x200)
        def ret(value=0):
            sp = uc.reg_read(UC_M68K_REG_A7)
            uc.reg_write(UC_M68K_REG_D0, value & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp))
            uc.reg_write(UC_M68K_REG_A7, sp + 4)
        def stub(addr, fn):
            def hook(u, a, size, d):
                ret(fn(u.reg_read(UC_M68K_REG_A7) + 4) or 0)
            uc.hook_add(UC_HOOK_CODE, hook, begin=addr, end=addr)
        self.stub = stub
        self.R = lambda o: 0x100000 + o
        self.w = lambda sp, i=0: s16(e.r16(sp + 2 * i))
        R, w, note = self.R, self.w, self.note
        def lib(name, lvo, fn):
            stub(LIB[name] - lvo, lambda sp: fn())
        self.lib = lib
        stub(R(0x9322), lambda sp: note('flip'))
        stub(R(0x9384), lambda sp: note('copy'))
        stub(R(0x1b50), lambda sp: note('close', w(sp)))
        stub(R(0x794c), lambda sp: note('flush'))
        stub(R(0xbe2a), lambda sp: note('noAreas'))

    def note(self, *what):
        self.events.append(list(what))
        if len(self.events) > 5000: raise Stop('too long')

    def reset(self, code):
        e, uc = self.e, self.e.uc
        e.reset(); uc.ctl_flush_tb()
        uc.mem_write(self.ov, bytes(code))
        uc.mem_write(STACK_TOP - 0x4000, bytes(0x4000))
        self.events, self.answers = [], []
        e.w32(e.g(-0x1b7c), LIB['gfx']); e.w32(e.g(-0x1a94), LIB['dos'])
        e.w32(e.g(-0x1b5c), BM[0]); e.w32(e.g(-0x1b58), BM[1]); e.w16(e.g(-0x1b5e), 0)

    def answer(self, v):
        self.answers.append(v)
        return v

class Title(Screen):
    def __init__(self):
        super().__init__(3)
        e, R, w, note, stub, ov = self.e, self.R, self.w, self.note, self.stub, self.ov
        uc = e.uc
        stub(R(0x5756), lambda sp: note('disk', w(sp), w(sp, 1)))
        stub(R(0x1d6), lambda sp: note('settle'))
        stub(R(0x6106), lambda sp: note('screen', e.r32(sp) - ov))
        def load(sp):
            note('load', e.r32(sp) - ov); return PICT
        stub(R(0x5eb2), load)
        def sprintf(sp):
            fmt = e.r32(sp + 4) - ov
            if fmt == 0x656: self.menu = e.r32(sp); note('format', fmt)
        stub(R(0x13c10), sprintf)
        stub(R(0xe2), lambda sp: note('palette'))
        stub(R(0x6550), lambda sp: note('fade', w(sp), w(sp, 1)))
        stub(R(0x6346), lambda sp: note('song'))
        def key(sp):
            note('key')
            if self.keys: return self.answer(self.keys.pop(0))
            raise Stop('keys')
        stub(R(0x6f46), key)
        def window(sp):
            p = e.r32(sp + 16)
            text = 'notice' if p == e.r32(e.g(-0x46ae)) else 0x756 if p == e.g(-0x1154) else p - ov
            note('window', *[w(sp, i) for i in range(8)], text)
        stub(R(0x188a), window)
        def text(sp):
            note('print', 'menu' if e.r32(sp) == self.menu else 'other')
        stub(R(0x3bc), text)
        def check(sp):
            note('check'); return 1
        stub(ov + 0x40, check)
        def saves(sp):
            note('saves', e.r32(sp) - ov)
            v = self.answer(self.counts.pop(0) if self.counts else 0)
            e.w8(e.g(-0x2a2c), v)
        stub(R(0x8200), saves)
        def ask(sp):
            note('askName', w(sp, 2), w(sp, 3)); return self.answer(self.names.pop(0) if self.names else 1)
        stub(R(0xb5ce), ask)
        def pick(sp):
            note('pick'); return self.answer(self.picks.pop(0) if self.picks else 0)
        stub(R(0xae44), pick)
        stub(R(0x81a8), lambda sp: note('free'))
        def written(sp):
            note('create'); note('date', e.r8(e.g(-0x1327)), e.r16(e.g(-0x1326)))
        stub(R(0x7b0e), written)
        stub(R(0x7cb8), lambda sp: note('loadGame', e.r8(e.g(-0x2a2b))))
        stub(R(0xbfda), lambda sp: note('hold', 'on'))
        stub(R(0xc038), lambda sp: note('hold', 'off'))
        def mouse(sp):
            note('mouse'); return self.answer(self.held.pop(0) if self.held else 0)
        stub(R(0x1e), mouse)
        def quit(u, a, size, d):
            note('quit'); raise Stop('quit')
        uc.hook_add(UC_HOOK_CODE, quit, begin=R(0xc5e8), end=R(0xc5e8))
        # the file work of a new game
        for o in (0x14be, 0x1560): stub(ov + o, lambda sp: None)
        for o in (0x6762, 0x7f3e, 0x14dcc, 0xc1e6, 0x5a9e): stub(R(o), lambda sp: 0x3000000)

    def run(self, rnd, k, code):
        e = self.e
        self.reset(code)
        self.menu = None
        e.w32(e.g(-0x46ae), 0x2000000)
        e.w8(e.g(-0xe0), 1)
        load, quit_ = k[0x5e8], k[0x5e8] + k[0x5ee]
        load_key = quit_ + k[0x5f4]; start_key = load_key + k[0x5fc]
        choices = [0, load, load_key, start_key, start_key, quit_]
        key = lambda: rnd.choice(choices) if rnd.random() < .7 else rnd.randrange(0, 300)
        first = lambda at: k[at] if rnd.random() < .06 else rnd.randrange(300)
        self.keys = [first(0x3b4), first(0x3f0)] + [key() for _ in range(rnd.randrange(3, 14))]
        keys = list(self.keys)
        self.counts = [rnd.choice((0, 0, k[0x540], k[0x448], k[0x448] - 1, 3, rnd.randrange(0, 40))) & 0x7f for _ in range(12)]
        self.names = [int(rnd.random() < .6) for _ in range(6)]
        self.picks = [rnd.choice((0xffff, rnd.randrange(0, 90))) for _ in range(6)]
        self.held = [int(rnd.random() < .4) for _ in range(20)]
        end = 'open'
        try:
            e.call(self.ov + 0x314, [], max_insn=2_000_000)
            made = [x[0] for x in self.events]
            end = 'new' if 'create' in made else 'load'
        except Stop as s:
            end = str(s)
        except Exception:
            if not self.events or self.events[-1] != ['quit']: raise
            end = 'quit'
        return {'k': k, 'keys': keys, 'answers': self.answers, 'events': self.events, 'end': end}

class Death(Screen):
    def __init__(self):
        super().__init__(4)
        e, R, w, note, stub, ov = self.e, self.R, self.w, self.note, self.stub, self.ov
        uc = e.uc
        def save(sp):
            bm = e.r32(sp)
            note('save', 'other' if bm == BM[1] else 'page' if bm == BM[0] else hex(bm), *[w(sp, i) for i in range(2, 6)]); return 0x4000000
        stub(R(0x1df2), save)
        def load(sp):
            name = e.r32(sp) - ov; note('load', name); return PICT + name
        stub(R(0x5f8e), load)
        stub(R(0x6346), lambda sp: note('hush') if e.r32(sp) == 0 else note('other'))
        stub(R(0x52c4), lambda sp: note('bank', e.r32(sp) - ov))
        stub(R(0x4b38), lambda sp: note('stop'))
        stub(R(0x93f4), lambda sp: note('compose', w(sp, 2), w(sp, 3), w(sp, 4), w(sp, 5), self.layers(e.r32(sp))))
        def rand(sp):
            lo, hi = w(sp), w(sp, 1); note('rand', lo, hi)
            return self.answer(self.rnd.randrange(min(lo, hi), max(lo, hi) + 1)) & 0xffff
        stub(R(0x64d4), rand)
        stub(R(0x4bb6), lambda sp: note('note', *[s16(e.r32(sp + 4 * i) & 0xffff) for i in range(5)]))
        def free(sp):
            p = e.r32(sp)
            note('free', 'last' if STACK_TOP - 0x4000 <= p < STACK_TOP else p - A4V)
        stub(R(0x81a8), free)
        stub(R(0x6550), lambda sp: note('fade', w(sp), w(sp, 1), 0))
        stub(R(0x14dcc), lambda sp: note('theme', e.r32(sp + 4) - ov))
        self.lib('dos', 0xc6, lambda: note('delay', s16(uc.reg_read(UC_M68K_REG_D1) & 0xffff)))
        self.lib('gfx', 0x10e, lambda: note('settle'))
        self.lib('gfx', 0xea, lambda: None)

    def layers(self, at):
        e, out = self.e, []
        for i in range(2):
            p = e.r32(at + 2)
            out.append([p - PICT, s16(e.r16(at + 6)), s16(e.r16(at + 8)), e.r16(at + 10), e.r16(at + 12)])
            at += 14
        return out

    def run(self, rnd, k, code):
        e, uc = self.e, self.e.uc
        self.reset(code)
        self.rnd = rnd
        layers = [{'picture': 0, 'x': rnd.randrange(-9, 300), 'y': rnd.randrange(-9, 200), 'flags': rnd.randrange(4) * 256, 'frame': rnd.randrange(9)} for _ in range(2)]
        for i, l in enumerate(layers):
            at = e.g(-0x3efc + 14 * i)
            e.w16(at, 0xffff)
            for off, name in ((6, 'x'), (8, 'y'), (10, 'flags'), (12, 'frame')): e.w16(at + off, l[name] & 0xffff)
        e.w16(e.g(-0x3ef4), k[0x724c] & 0xffff); e.w16(e.g(-0x3ee6), k[0x7252] & 0xffff)
        uc.reg_write(UC_M68K_REG_A5, STACK_TOP - 0x200)
        uc.reg_write(UC_M68K_REG_A4, A4V)
        uc.reg_write(UC_M68K_REG_A7, STACK_TOP - 0x400)
        uc.emu_start(self.ov + 0x7d9e, self.ov + 0x7d86, count=3_000_000)
        assert uc.reg_read(UC_M68K_REG_PC) == self.ov + 0x7d86, 'did not reach the end'
        return {'k': k, 'layers': layers, 'answers': self.answers, 'events': self.events}

def title_constants(rnd, at_list, code):
    R = rnd.randrange
    k = {at: R(0, 120) for at in at_list}
    for at in (0x3b4, 0x3f0): k[at] = R(1, 120)
    k[0x5e8] = R(1, 9); k[0x5ee] = R(1, 90); k[0x5f4] = R(1, 90); k[0x5fc] = R(1, 9)
    k[0x448] = R(5, 30); k[0x540] = R(1, 5)
    k[0x50c] = R(0, 90); k[0x512] = R(1, 3000)
    for at, v in k.items(): patch(code, at, v)
    return {at: constant(code, at)[0] for at in k}

def death_constants(rnd, at_list, code):
    R = rnd.randrange
    k = {at: R(0, 120) for at in at_list}
    k[0x724c] = R(0, 260); k[0x7252] = -R(1, 300)
    k[0x7e26] = R(1, 9); k[0x7e2a] = R(1, 9)
    for at in (0x7e2e, 0x7e6c, 0x7ea6, 0x7ee0): k[at] = R(1, 9)
    for at in (0x7e34, 0x7e72, 0x7eac, 0x7ee6): k[at] = R(2, 14)
    for at, v in k.items():
        if at not in (0x724c, 0x7252): patch(code, at, v)
    return {at: v if at in (0x724c, 0x7252) else constant(code, at)[0] for at, v in k.items()}

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 100
    out = {}
    for name, cls, port, make, count in (('title', Title, 'title.ts', title_constants, n), ('death', Death, 'death.ts', death_constants, max(20, n // 4))):
        S = cls(); at_list = offsets(port)
        for at in at_list:
            if not (name == 'death' and at in (0x724c, 0x7252)): constant(S.e.X['ov'][3 if name == 'title' else 4], at)
        rnd = random.Random(27)
        rows = []
        for _ in range(count):
            r = random.Random(rnd.getrandbits(32))
            code = bytearray(S.e.X['ov'][3 if name == 'title' else 4])
            k = make(r, at_list, code)
            rows.append(S.run(r, k, code))
        out[name] = rows
        print(name, len(rows), 'cases,', sum(len(x['events']) for x in rows), 'requests')
    with gzip.GzipFile(sys.argv[1], 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())

main()
