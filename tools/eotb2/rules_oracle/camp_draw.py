"""Vectors for `../camp-draw.ts`: the drawing calls of START.EXE's camp (units 0x6502 and 0x6768) under Unicorn, with
the primitives replaced by recorders. Menus, buttons, words, windows, names and members are made up; the data segment
is blank but for them, so no table of the program's can reach a vector.

`python3 -I camp_draw.py` writes `vectors/camp-draw.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, re, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn.x86_const import *
import exe
import script as S

spec = importlib.util.spec_from_file_location('eotb2_camp_spells', os.path.join(HERE, 'camp_spells.py'))
K = importlib.util.module_from_spec(spec)
spec.loader.exec_module(K)

UNIT, REST = 0x6502, 0x6768
MENU, MESSAGE, ASK, WINDOW, CHOOSE, SCRIBE, HOURS = 0x1228, 0x14c2, 0x23f9, 0x9df, 0x3e4, 0x176c, 0x98e
# the program's own far segments as loaded (file segment + 0x1000): buttons and words
BUTTONS, WORDS, HEAP = 0x343e, 0x38f7, 0x9000
# run as they are: list handling (2d3d), the word look-up, presence, class place, item search, the C library
REAL = {(0x2d3d, 0x9), (0x2d3d, 0x1d2), (0x1e24, 0x869), (0x1b54, 0x9c), (0x1b54, 0x82), (0x1e24, 0x6e9), (0x1e24, 0x1be), (0x1e24, 0x148)}

def le(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])

class Screen(K.Machine):
    def __init__(self, x, image):
        K.Machine.__init__(self, x, image)
        from unicorn import UC_HOOK_CODE
        self.data = bytes(0x10000)
        uc = self.uc
        uc.mem_write(0x500, b'\xcb\x90\x90\x90\xcb')
        for k in (0, 4):
            uc.hook_add(UC_HOOK_CODE, self._pointer, begin=0x500 + k, end=0x500 + k)
        sites = []
        for base, n in ((REST * 16, 0x14ed),):
            code = bytes(uc.mem_read(base, n))
            sites += [base + i for i in range(n) if code[i] == 0x9a]
        for a in sites:
            uc.hook_add(UC_HOOK_CODE, self._code, begin=a, end=a)

    def _pointer(self, uc, addr, size, ud):                        # [65f2] text without ground, [657a] fill
        if addr == 0x500:
            a = [self._word(2 + k) for k in range(6)]
            self.ops.append(['plain', self._text(a[1], a[0]), a[2], a[3], a[4] & 255, 0])
        else:
            a = [self._word(2 + k) for k in range(5)]
            self.ops.append(['fill'] + a[:4] + [a[4] & 255])

    def _text(self, seg, ofs):
        s = bytes(self.uc.mem_read(seg * 16 + ofs, 80))
        assert 0 in s, ('text', hex(seg), hex(ofs), [hex(self._word(k)) for k in range(8)], self.ops[-4:])
        return s[:s.index(0)].decode('latin1')

    def _set_window(self, n):
        ds = self.ds * 16
        self.uc.mem_write(ds + 0x636f, le(n))
        x, y, w, h = struct.unpack('<4H', self.uc.mem_read(ds + 0x1cfc + 16 * n, 8))
        for at, v in ((0xf104, x), (0xf106, y), (0xf102, w), (0xf100, h)):
            self.uc.mem_write(ds + at, le(v))

    def _ret(self, ax=0, dx=0):
        uc = self.uc
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, dx)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

    def _code(self, uc, addr, size, ud):
        for unit, near in ((UNIT, (0x15e9,)), (REST, ())):
            if addr - unit * 16 in near:
                ip, cs = self._word(0), self._word(1)
                uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
                uc.reg_write(UC_X86_REG_CS, cs)
                uc.reg_write(UC_X86_REG_IP, ip)
                return
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        o, seg = struct.unpack_from('<HH', b, 1)
        a = lambda n: [self._word(k) for k in range(n)]
        if (seg, o) == (0x1000, 0x64a1):                           # sprintf
            w = a(12)
            fmt, rest, out = self._text(w[3], w[2]), w[4:], []
            for part in re.split(r'(%-?\d*[sd])', fmt):
                m = re.fullmatch(r'%(-?)(\d*)([sd])', part)
                if not m:
                    out.append(part)
                    continue
                if m.group(3) == 's':
                    value = self._text(rest[1], rest[0]); rest = rest[2:]
                else:
                    value = str(struct.unpack('<h', le(rest[0]))[0]); rest = rest[1:]
                width = int(m.group(2) or 0)
                out.append(value.ljust(width) if m.group(1) else value.rjust(width))
            uc.mem_write(w[1] * 16 + w[0], ''.join(out).encode('latin1') + b'\0')
            return self._ret()
        if seg == 0x1000 or (seg, o) in REAL:
            return
        if (seg, o) == (0x8d7 + 0x1000, 0x908):
            w = a(6)
            self.ops.append(['text', self._text(w[1], w[0]), w[2], w[3], w[4] & 255, w[5] & 255])
        elif (seg, o) == (0x1e24, 0xab2):
            w = a(6)
            self.ops.append(['panel'] + w[:4] + [int(bool(w[4])), int(bool(w[5]))])
        elif (seg, o) == (0x2d92, 0xa):
            self.ops.append(['copy'] + a(6))
        elif (seg, o) == (0x2da3, 0x4a):
            w = a(6)
            self.ops.append(['shape', w[3], w[4]])
        elif (seg, o) in ((0x31b0, 0x1f2), (0x31b0, 0x133)):
            before = struct.unpack('<H', uc.mem_read(self.ds * 16 + 0x636f, 2))[0]
            self._set_window(a(1)[0])
            return self._ret(before)
        elif (seg, o) == (0x31b0, 0x20f):
            self.ops.append(['clear'])
        elif (seg, o) == (0x2d0e, 0xb):                             # an allocation
            self.next += 4
            return self._ret(0, self.next)
        elif (seg, o) == (0x2f86, 0x4e):                            # the key wait
            if not self.keys:
                uc.emu_stop()
                self.waiting = True
                return
            return self._ret(self.keys.pop(0))
        elif (seg, o) == (0x3295, 0x41e):                           # a key is waiting: the message's pause ends at once
            return self._ret(0 if self.patient else 1)
        return self._ret()

    def draw(self, mem, unit, entry, args, keys=()):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.data)
        for o, b in mem:
            uc.mem_write(self.ds * 16 + o, bytes(b))
        for at in (0x65f2,):
            uc.mem_write(self.ds * 16 + at, le(0, 0x50))
        uc.mem_write(self.ds * 16 + 0x657a, le(4, 0x50))
        self.written, self.ops, self.keys, self.next, self.waiting, self.patient = set(), [], list(keys), HEAP, False, entry == MESSAGE
        uc.mem_write(HEAP * 16, bytes(0x1000))
        uc.mem_write(S.STACK * 16 + 0xe000, le(S.SENT[1], S.SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, self.ds),
                         (UC_X86_REG_ES, self.ds), (UC_X86_REG_CS, unit), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(unit * 16 + entry, S.SENT[0] * 16 + S.SENT[1], count=3_000_000)
        done = (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == S.SENT[0] * 16 + S.SENT[1]
        assert done or self.waiting, ('lost', hex((uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP)))
        return self.ops

def name(rng, n):
    return ''.join(rng.choice('qwxzjkvy') for _ in range(rng.randrange(1, n)))

def case(rng):
    mem, r, pick = {}, rng.randrange, rng.choice
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    def text(o, s):
        for i, ch in enumerate(s.encode() + b'\0'): w8(o + i, ch)
    for k, v in K.case(rng).items():                  # members, items, class and slot tables
        if not 0x0bbb <= k < 0x0bfd: mem[k] = v
    for at in (0x0bbb, 0x0bdc):                                    # no more than eight spells a level, as the program has it
        levels = [1] * 8 + [2] * 7 + [3] * 7 + [4] * 5 + [5] * 5
        rng.shuffle(levels)
        if at == 0x0bdc:                                           # the priests have 28: the next table starts after them
            levels = levels[:28] + [0]
        for i, v in enumerate(levels): w8(at + i, v)
    w8(0x0bbb + 32, 0)
    for n in range(16):
        w16(0x1cfc + 16 * n, r(0, 4)); w16(0x1cfc + 16 * n + 2, r(0, 40)); w16(0x1cfc + 16 * n + 4, r(10, 30)); w16(0x1cfc + 16 * n + 6, r(20, 100))
    # menus: title, window, first button, how many, colour (the program's own first buttons and counts)
    for n, (first, count) in enumerate(((0, 7), (7, 5), (12, 3), (15, 7), (22, 9), (32, 2), (34, 2))):
        for i, v in enumerate((r(1, 30), 11 if n == 5 else 10, first, count, r(16))): w8(0x0b98 + 5 * n + i, v)
    for i in range(6): w8(0x0bf9 + i, r(30)); w8(0x0bff + i, r(150))
    for at, f in ((0x0e6d, 'q%-18s%1d'), (0x0e77, 'z%d/%d qv'), (0x0f53, 'vq%-4d')): text(at, f)          # made-up lines
    names = 0xa000
    for table in (0x1fe1, 0x2065):
        for s in range(1, 34):
            w16(table + 4 * s, names); w16(table + 4 * s + 2, 0x3b16)          # the program's names are in its data segment
            t = name(rng, 16); text(names, t); names += len(t) + 1
    w8(0xe606, r(1, 255)); w16(0x628a, pick((1, 1, 0)))
    w8(0x6655, 1)
    return mem

def tables(rng):
    words = [name(rng, 14) for _ in range(80)]
    buttons = []
    for i in range(40):
        buttons.append([r for r in (rng.randrange(1, 79) if rng.random() < 0.85 else 0, rng.randrange(0, 200), 0, rng.randrange(0, 180),
                        rng.randrange(8, 160), rng.randrange(8, 40), 0, 0, rng.choice((1, 5, 4, 0, 5)), 0)])
    return words, buttons

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    m = Screen(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    rng, out = random.Random(17), []
    words, buttons = tables(rng)
    m.uc.mem_write(BUTTONS * 16, b''.join(bytes(b) for b in buttons))
    m.uc.mem_write(WORDS * 16, b''.join(w.encode() + b'\0' for w in words))
    KEYS = (0x5b, 0x5c, 0x5d, 0x60, 0x61, 0x61, 0x62, 0x62, 0x66, 0x69, 0x2b, 0x8017, 0x8019, 0x801a, 0x801b, 0x801c, 0x801d)
    for kind, count in (('menu', 40), ('message', 20), ('ask', 30), ('window', 100), ('choose', 50), ('scribe', 40), ('hours', 30)):
        done = 0
        while done < count:
            flat = case(rng)
            v = dict(kind=kind)
            if kind == 'menu':
                v['n'] = rng.choice((0, 1, 2, 4, 6))
                v['ops'] = m.draw(K.runs(flat), UNIT, MENU, [v['n']])
            elif kind == 'message':
                v['id'] = rng.randrange(80)
                v['ops'] = m.draw(K.runs(flat), UNIT, MESSAGE, [v['id']])
            elif kind == 'ask':
                v['id'], k = rng.randrange(80), rng.randrange(4)
                v['keys'] = [rng.choice((0x5c, 0x66)) for _ in range(k)]
                v['ops'] = m.draw(K.runs(flat), UNIT, ASK, [v['id']], v['keys'])
            elif kind == 'window':
                c, priest = rng.randrange(6), rng.randrange(2)
                cls = flat.get(0xe608 + 0x159 * c + 0x22, 0)
                flat[0x3262 + 3 * cls + rng.randrange(3)] = rng.choice((2, 4)) if priest else 1
                v.update(member=c, priest=priest, keys=[rng.choice(KEYS) for _ in range(rng.randrange(0, 14))])
                v['ops'] = m.draw(K.runs(flat), UNIT, WINDOW, [c, priest], v['keys'])
            elif kind == 'choose':
                v['ask'] = rng.choice((0x17, 0x1a, 0x31, 0x35))
                v['ops'] = m.draw(K.runs(flat), UNIT, CHOOSE, [v['ask']])
                if not any(o[0] == 'panel' for o in v['ops']) or (v['ops'] and v['ops'][-1][0] != 'copy'):
                    continue
            elif kind == 'scribe':
                v['ops'] = m.draw(K.runs(flat), UNIT, SCRIBE, [], [0x2b])
                if sum(o[0] == 'plain' for o in v['ops']) == 0:
                    continue
            else:
                v.update(n=rng.randrange(0, 500), full=rng.randrange(2))
                flat[0x636f] = 10
                for at, val in zip((0xf104, 0xf106, 0xf102, 0xf100), struct.unpack('<4H', bytes(flat[0x1cfc + 160 + i] for i in range(8)))):
                    flat[at], flat[at + 1] = val & 255, val >> 8
                v['ops'] = m.draw(K.runs(flat), REST, HOURS, [v['n'], v['full']])
            v['mem'] = K.runs(flat)
            out.append(v)
            done += 1
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'camp-draw.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(dict(words=words, buttons=buttons, cases=out), separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), Counter(o[0] for v in out for o in v['ops']))

if __name__ == '__main__':
    main()
