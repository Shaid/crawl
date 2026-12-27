"""The closing program `FINALE.EXE` under Unicorn: its own code runs from the entry of its sequence (`4a9f`) with every
library call stubbed and logged; `tools/landsoflore/finale.ts` must make the same requests.

  <python with unicorn> tools/landsoflore/rules_oracle/finale.py [cases]  -> vectors/finale.json.gz

Made-up cases: the program's names and tables are overwritten in the loaded image, the timed script, the texts, the
sizes and the answers are random, and the whole trace is stored. Cases on the user's files store a digest of the trace
only. No byte of the user's files is in a vector. A run that does not end or faults gives no verdict and is counted.

The program is a plain large-model MZ file (no packing, no overlays): load image plus relocations. Addresses below are
offsets in the load image."""
import gzip
import hashlib
import json
import os
import random
import struct
import sys
from pathlib import Path

from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_AX, UC_X86_REG_BP, UC_X86_REG_CS, UC_X86_REG_DS, UC_X86_REG_DX,
                               UC_X86_REG_ES, UC_X86_REG_IP, UC_X86_REG_SI, UC_X86_REG_SP, UC_X86_REG_SS)

HERE = Path(__file__).resolve().parent
DATA = HERE / '../../../data/landsoflore/dosvga'
CD = HERE / '../../../build/cache/landsoflore/iso/DATA/ENG'     # what `npm run lol:extract` takes out of the disc image
LOAD = 0x1000
DGROUP = 0x1b5b
DS = LOAD + DGROUP
SCREEN_PAL, STACK, SENT = 0xe000, 0xf000, 0xfff0
# pointers that are only ever compared, far from the heap
BUF7, PAGE, HELD, DOOR, ANIM, SAMPLE = (k << 24 for k in (0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6))


class Program:
    def __init__(self, path):
        x = Path(path).read_bytes()
        head = struct.unpack_from('<H', x, 8)[0] * 16
        n, table = struct.unpack_from('<H', x, 6)[0], struct.unpack_from('<H', x, 0x18)[0]
        self.image = bytearray(x[head:])
        for i in range(n):
            off, seg = struct.unpack_from('<HH', x, table + 4 * i)
            a = seg * 16 + off
            struct.pack_into('<H', self.image, a, (struct.unpack_from('<H', self.image, a)[0] + LOAD) & 0xffff)


def pak(path):
    d = Path(path).read_bytes()
    entries, p = [], 0
    while p + 4 <= len(d):
        off = struct.unpack_from('<I', d, p)[0]
        p += 4
        if off == 0 or off > len(d):
            break
        end = d.index(0, p)
        entries.append((d[p:end].decode('latin1').upper(), off))
        p = end + 1
    return {n: d[o:entries[i + 1][1] if i + 1 < len(entries) else len(d)] for i, (n, o) in enumerate(entries)}


def chunk(file, name):
    at = 12
    while at + 8 <= len(file):
        size = struct.unpack_from('>I', file, at + 4)[0]
        if file[at:at + 4] == name:
            return file[at + 8:at + 8 + size]
        at += 8 + size + (size & 1)
    return b''


class Ended(Exception):
    pass


class Run:
    """one case. `world` supplies files and answers."""

    def __init__(self, program, world, limit):
        self.w, self.limit = world, limit
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        uc.mem_write(LOAD * 16, bytes(program.image))
        self.free, self.sizes = {}, {}
        self.trace, self.heap, self.handles, self.samples, self.shape_file = [], 0x4000, {}, {}, None
        self.next_sample = 1
        self.stubbed = set()
        self.clock = world['start']
        self.put32(0x255e, self.clock)
        for o, b in world.get('pokes', []):
            uc.mem_write(DS * 16 + o, bytes.fromhex(b))
        for o, b in world.get('code', []):
            uc.mem_write(LOAD * 16 + o, bytes.fromhex(b))
        self.screen = SCREEN_PAL << 16
        self.put32(0x3998, self.screen)
        self.fonts = {0x4000000: 'intro', 0x7000000: 'credits'}
        self.put32(0x39fd, 0x7000000)
        self.put16(0x23a5, 0)
        self.put16(0x23a7, 0)
        self.put16(0x23a9, 1 if world['digital'] else 0)
        self.put16(0xd4, world['champion'])
        self.put16(0xd2, world['difficulty'])
        self.stubs()

    # memory
    def put16(self, o, v):
        self.uc.mem_write(DS * 16 + o, struct.pack('<H', v & 0xffff))

    def put32(self, o, v):
        self.uc.mem_write(DS * 16 + o, struct.pack('<I', v & 0xffffffff))

    def get16(self, o):
        return struct.unpack('<H', self.uc.mem_read(DS * 16 + o, 2))[0]

    def get32(self, o):
        return struct.unpack('<I', self.uc.mem_read(DS * 16 + o, 4))[0]

    def linear(self, ptr):
        return (ptr >> 16) * 16 + (ptr & 0xffff)

    def cstr(self, ptr):
        a, out = self.linear(ptr), bytearray()
        while True:
            c = self.uc.mem_read(a + len(out), 1)[0]
            if not c or len(out) > 400:
                return bytes(out)
            out.append(c)

    def name(self, ptr):
        return self.cstr(ptr).decode('latin1').upper()

    def alloc(self, size, data=b''):
        paragraphs = (size + 15) // 16 + 2
        free = self.free.get(paragraphs)
        if free:
            seg = free.pop()
        else:
            seg = self.heap
            self.heap += paragraphs
            if self.heap >= SCREEN_PAL:
                raise Ended('heap')
        self.sizes[seg] = paragraphs
        if data:
            self.uc.mem_write(seg * 16, bytes(data))
        return seg << 16

    def symbol(self, ptr):
        if ptr == self.screen:
            return 'screen'
        if ptr == self.get32(0xb8):
            return 'black'
        if ptr == (DS << 16 | 0x2d60):
            return 'zero'
        return 'work'

    # the trace
    def note(self, op, *args, answer=None):
        self.trace.append([op, list(args)] if answer is None else [op, list(args), answer])
        if len(self.trace) > self.limit:
            raise Ended('long')

    def ask(self, op, *args):
        a = self.w['answer'](op, args)
        self.note(op, *args, answer=a)
        return a

    def tick(self):
        self.clock += 1
        self.put32(0x255e, self.clock)
        self.note('tick')

    def hook(self, at, fn):
        self.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, ud: fn(), begin=LOAD * 16 + at, end=LOAD * 16 + at)

    def stub(self, at, fn):
        """far function at `at`: `fn(words)` -> dx:ax; the caller drops the arguments"""
        def run():
            uc = self.uc
            ssp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
            words = struct.unpack('<16H', uc.mem_read(ssp + 4, 32))
            ip, cs = struct.unpack('<HH', uc.mem_read(ssp, 4))
            self.caller = (cs - LOAD) * 16 + ip
            r = fn(words) or 0
            uc.reg_write(UC_X86_REG_AX, r & 0xffff)
            uc.reg_write(UC_X86_REG_DX, (r >> 16) & 0xffff)
            uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
            uc.reg_write(UC_X86_REG_CS, cs)
            uc.reg_write(UC_X86_REG_IP, ip)
        self.hook(at, run)

    def stubs(self):
        uc, note, ask, w = self.uc, self.note, self.ask, self.w
        S = self.stub
        far = lambda a, i: a[i] | (a[i + 1] << 16)
        nothing = lambda a: 0

        def simple(at, op, count=0):
            S(at, lambda a: note(op, *a[:count]))

        # memory and the C library
        def free(a):
            p = far(a, 0)
            if p in self.samples:
                note('freeSample', self.samples.pop(p))
            elif p >> 16 in self.sizes:
                self.free.setdefault(self.sizes.pop(p >> 16), []).append(p >> 16)
        S(0x10fe2, lambda a: self.alloc(far(a, 0)))
        S(0x111de, free)
        S(0x1138f, lambda a: 0x200000)
        S(0x114a9, lambda a: 0x200000)

        def memset(a):
            dst, value, n = far(a, 0), a[2] & 0xff, a[3]
            uc.mem_write(self.linear(dst), bytes([value]) * n)
            if dst == self.screen + 0x2fc:
                note('lastColourBlack')

        def memcpy(a):
            dst, src, n = far(a, 0), far(a, 2), a[4]
            uc.mem_write(self.linear(dst), bytes(uc.mem_read(self.linear(src), n)))
            if dst == self.screen:
                note('blackScreenPalette')
        S(0x2dd1, memset)
        S(0x2d42, memcpy)
        S(0x7a3, lambda a: ask('random'))
        S(0x1474e, nothing)
        # files
        S(0xc5ce, lambda a: 1 if w['exists'](self.name(far(a, 0))) else 0)

        def open_iff(a):
            self.iff = w['file'](self.name(far(a, 0)))
            return 6
        S(0x17b67, open_iff)
        S(0x17bbc, nothing)
        S(0xbb16, nothing)
        iff_id = lambda a: struct.pack('<HH', a[1], a[2])

        def iff_read(a):
            data = chunk(self.iff, iff_id(a))
            uc.mem_write(self.linear(far(a, 3)), data[:a[5]])
            return len(data)
        S(0x17bd2, lambda a: len(self.iff) - 8 if iff_id(a) == b'FORM' else len(chunk(self.iff, iff_id(a))))
        S(0x17cd3, iff_read)

        def load_alloc(a):
            n = self.name(far(a, 0))
            note('load', n)
            d = w['file'](n)
            return self.alloc(len(d) + 1, d + b'\0')
        S(0x1801f, load_alloc)
        S(0x17f93, lambda a: note('loadPalette', self.name(far(a, 0))))
        S(0x1a7c3, lambda a: note('resident', self.name(far(a, 0))))
        S(0x1a92a, lambda a: note('unresident', self.name(far(a, 0))))
        S(0x1a873, nothing)

        def open_file(a):
            note('readTable', self.name(far(a, 0)))
            return 5
        S(0xa90c, open_file)
        S(0xb2e3, nothing)
        S(0xafa7, nothing)
        # fonts and text
        S(0x18273, lambda a: (note('font', self.name(far(a, 0))), 0x4000000)[1])

        def set_font(a):
            which = self.fonts[far(a, 0)]
            note('setFont', which)
            uc.mem_write(DS * 16 + 0x2289, bytes([w['heights'][which]]))
        S(0xf1f3, set_font)
        S(0xe72d, lambda a: note('fontColours', 'intro' if a[0] == 0x94 else 'credits' if a[0] == 0xe5e else '?'))
        S(0xf5c4, lambda a: 0x1000)

        def extract(a):
            note('string', a[2])
            d = w['string'](a[2])
            return self.alloc(len(d) + 1, d + b'\0')
        S(0x11a04, extract)
        S(0xe0d1, lambda a: ask('textWidth', list(self.cstr(far(a, 0)))))
        S(0xf5e8, lambda a: note('print', list(self.cstr(far(a, 0))), a[2], a[3], a[4], a[5]))
        S(0x1158a, lambda a: note('restoreTop'))       # buffer to page
        S(0x116d5, lambda a: note('saveTop'))          # page to buffer

        def window(a):
            x, y, wide, high = w['window']
            for o, v in ((0x393b, x), (0x3939, y), (0x393d, wide), (0x393f, high)):
                self.put16(o, v)
            note('window', a[0], answer=x | y << 8 | wide << 16 | high << 24)
        S(0x1629f, window)
        # palettes and pages
        S(0xe744, lambda a: note('palette', self.symbol(far(a, 0))))
        S(0xe79d, lambda a: note('fade', self.symbol(far(a, 0)), a[2]))

        def bump_rate(a):
            answer = ask('bumpRate', self.symbol(far(a, 0)), a[2])
            uc.mem_write(self.linear(far(a, 3)), struct.pack('<H', answer >> 16))     # the step
            uc.mem_write(self.linear(far(a, 5)), struct.pack('<H', answer & 0xffff))  # the rate
        S(0xe856, bump_rate)
        S(0xe91e, lambda a: ask('bump', a[2]))
        S(0x4a51, lambda a: note('copyPalette', a[2], a[5], a[6]))
        S(0x18534, lambda a: note('picture', self.name(far(a, 0)), a[2], a[3], self.symbol(far(a, 4))))
        S(0xdaaa, lambda a: note('clearPage', a[0]))
        S(0xd689, lambda a: note('copyPage', *a[:8]))
        S(0xd676, lambda a: note('copyRect', *a[:8]))

        def show(a):
            p = far(a, 3)
            which = 'buffer7' if p == BUF7 else 'held' if p == self.get32(0xce) else 'window'
            note('show', a[0], a[1], a[2], which)
        S(0x733e, show)
        S(0x12a90, lambda a: BUF7)
        S(0x12aaa, lambda a: PAGE + (a[0] << 16))
        S(0xef30, lambda a: note('scale', *a[:10]))
        S(0x8a2a, lambda a: note('blend', list(uc.mem_read(self.linear(far(a, 0)), 4)),
                                 list(uc.mem_read(self.linear(far(a, 4)), 4)), a[8], a[9], a[10]))
        S(0x8c36, lambda a: note('blit', *a[:5]))
        S(0xe177, lambda a: note('logicPage', a[0]))
        S(0x160ef, lambda a: note('vsync'))
        for at in (0xe4af, 0xe4c6, 0xdad7):
            S(at, nothing)
        S(0x18ed2, lambda a: note('shapeBuffer', a[2]))
        # shapes; the program's own glue around the far memory is stubbed with it
        S(0x7084, lambda a: [self.put32(0xb38 + 4 * i, HELD + i) for i in range(12)] and 0)
        S(0x70b6, nothing)

        def load_shapes(a):
            self.shape_file = self.name(far(a, 0))
            note('shapes', self.shape_file)
        S(0x70ee, load_shapes)
        S(0x710e, lambda a: DOOR)
        S(0x7190, lambda a: note('takeShape', a[1], far(a, 2) & 0xffff))
        S(0x71e8, lambda a: HELD + (far(a, 0) & 0xffff))
        S(0x727d, nothing)

        def draw_shape(a):
            shape = far(a, 1)
            flags = a[6]
            if flags & 0x100:                    # table (far pointer and count), then the two scales
                note('drawFigure', a[0], self.shape_file, shape & 0xffff, a[3], a[4], flags, a[10], a[11])
            else:
                note('drawDoor', a[0], a[3], a[4], a[5], flags)
        S(0x1048e, draw_shape)
        # animations
        def open_anim(a):
            name = self.name(far(a, 0))
            buf, size = far(a, 2), far(a, 4)
            answer = ask('openAnim', name, 1 if far(a, 7) else 0, a[6], 1 if size == 1 and not buf else 0, 1 if buf else 0)
            if answer:
                p = ANIM + (answer << 16)
                self.handles[p] = answer
                return p
            return 0
        S(0x18eec, open_anim)
        h = lambda a: self.handles.get(far(a, 0), 0)
        S(0x19349, lambda a: note('closeAnim', h(a)))
        S(0x19391, lambda a: note('animFrame', h(a), *a[2:7]))
        for at, op in ((0x1965d, 'animX'), (0x19681, 'animY'), (0x196a5, 'animW'), (0x196c9, 'animH')):
            S(at, lambda a, op=op: ask(op, h(a)))
        # sound
        S(0x14bf7, lambda a: note('sampleBuffers', far(a, 0)))
        S(0x158ca, lambda a: (note('longStatus'), self.tick()) and 0)
        S(0x155b9, lambda a: note('fadeScore'))
        S(0x1586c, lambda a: note('stopSpeech'))
        S(0x8fbd, free)

        def load_sample(a):
            slot = uc.reg_read(UC_X86_REG_SI)        # both callers hold the slot there
            p = SAMPLE + self.next_sample
            self.next_sample += 1
            self.samples[p] = slot
            note('loadSample', slot, self.name(far(a, 0)))
            return p
        S(0xa039, load_sample)
        S(0x91db, lambda a: note('loadScore', self.name(far(a, 0))))
        S(0x9092, lambda a: note('loadSounds', self.name(far(a, 0))))
        S(0x157cd, lambda a: note('playSample', self.samples.get(far(a, 0), -1), a[2], a[3]))
        S(0x15224, lambda a: note('playSound', a[0], a[1]))
        S(0x15211, lambda a: note('effect', a[0]))
        S(0x15076, lambda a: note('stopSample'))
        S(0x15396, lambda a: note('playScore', a[0]))
        S(0x154f1, lambda a: note('stopScore'))
        S(0x15471, lambda a: note('stopEffect'))
        # keys and waits
        S(0x13736, lambda a: note('clearKeys'))
        S(0x137f1, lambda a: ask('key'))

        def check_key(a):
            answer = ask('checkKey')
            if 0x6f90 <= self.caller < 0x6fb0:       # the wait after the text: the timer runs down here
                self.put16(0x2562, self.get16(0x2562) - 1)
                self.tick()
            return answer
        S(0x1361e, check_key)

        def delay(a):
            note('delay', a[0])
            self.clock += a[0]
            self.put32(0x255e, self.clock)
        S(0x11820, delay)

        def text_wait():
            bp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_BP)
            lo, hi = struct.unpack('<H', uc.mem_read(bp - 0xe, 2))[0], struct.unpack('<H', uc.mem_read(bp - 0xc, 2))[0]
            if (hi << 16 | lo) > self.clock:
                self.tick()
        self.hook(0x65bd, text_wait)

        def blend_wait():
            left = self.get16(0x2562)
            if left:
                self.put16(0x2562, left - 1)
                self.tick()
        self.hook(0x5aa5, blend_wait)

    def run(self):
        uc = self.uc
        sp = 0xf000
        uc.mem_write(STACK * 16 + sp, struct.pack('<HH', SENT, LOAD))
        for reg, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, DS),
                       (UC_X86_REG_ES, DS), (UC_X86_REG_CS, LOAD + 0x485)):
            uc.reg_write(reg, v)
        start = (LOAD + 0x485) * 16 + 0x24f         # 4a9f
        try:
            uc.emu_start(start, LOAD * 16 + SENT, count=80_000_000)
        except (UcError, Ended, KeyError, ValueError, struct.error) as e:
            cs, ip = uc.reg_read(UC_X86_REG_CS), uc.reg_read(UC_X86_REG_IP)
            return f'{type(e).__name__} {e} at {(cs - LOAD) * 16 + ip:05x}'
        if uc.reg_read(UC_X86_REG_CS) != LOAD or uc.reg_read(UC_X86_REG_IP) != SENT:
            return 'did not return'
        return None


# ---- the made-up world

LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'


def made_up_names(rng, image):
    """new names and tables written over the program's in the loaded image; returns (pokes, code pokes, data)"""
    base = DGROUP * 16
    pokes = []
    used = set()

    def length(o):
        return image.index(0, base + o) - (base + o)

    def fresh(n, ext):
        while True:
            s = ''.join(rng.choice(LETTERS) for _ in range(rng.randint(1, max(1, n - len(ext))))) + ext
            if s not in used or n - len(ext) < 2:
                used.add(s)
                return s

    def poke(o, s):
        assert len(s) <= length(o), (hex(o), s)
        pokes.append([o, (s.encode('latin1') + b'\0').hex()])
        return s

    name = lambda o, ext: poke(o, fresh(length(o), ext))
    wsa = '.' + ''.join(rng.choice(LETTERS) for _ in range(3))
    cps = '.' + ''.join(rng.choice(LETTERS) for _ in range(3))
    pic = '.' + ''.join(rng.choice(LETTERS) for _ in range(3))
    files = dict(font=name(0x142, '.F'), texts=name(0x14c, '.T'), script=name(0x159, '.S'), score=name(0xe48, ''),
                 picture='', palette=name(0xe51, '.P'), backdrop=name(0xe6a, '.B'), credits=name(0xe73, '.C'),
                 door=name(0xe3c, '.D'))
    # the two places that share bytes: the champions' first name ends in the extension the program appends
    champions = [poke(o, fresh(length(o) - 4, '') + pic) for o in (0x17e, 0x18a, 0x196)]
    first = fresh(length(0x173) - 4, '')[:6].ljust(6, 'B') + pic
    poke(0x173, first)
    champions.insert(0, first)
    pic = first[6:]
    champions = [c[:-4] + c[-4:] for c in champions]
    voices = [name(o, '.V') for o in (0x1b2, 0x1be, 0x1cb, 0x1d8)]
    pokes.append([0x1a7, (wsa[1:].encode() + b'\0').hex()])        # the program adds the dot ("%s.%s")
    pokes.append([0x1ab, (b'%s' + cps.encode() + b'\0').hex()])
    speech = poke(0xf3c, ''.join(rng.choice(LETTERS) for _ in range(length(0xf3c))))
    shapes = []
    for i in range(28):
        off = struct.unpack_from('<H', image, base + 0x6aa + 4 * i)[0]
        n = length(off)
        s = (LETTERS[i % 20] + LETTERS[i // 20] + 'QQQQQQQQQQ')[:n]
        shapes.append(poke(off, s))
    breaks = [13, 5, 10, 6, 11, 12][:max(1, length(0xe45))]
    pokes.append([0xe45, bytes(breaks + [0]).hex()])
    words = lambda o, n, hi: (lambda v: (pokes.append([o, struct.pack(f'<{n}H', *v).hex()]), v)[1])(
        [rng.randrange(hi) for _ in range(n)])
    pairs = lambda o: (lambda v: [[v[2 * i], v[2 * i + 1]] for i in range(24)])(words(o, 48, 320))
    data = dict(files=dict(files, wsaExt=wsa, cpsExt=cps, pictureExt=first[6:], speech=speech, champions=champions,
                           voices=voices, shapes=shapes),
                speechAt=7, lineBreaks=breaks, frameShape=words(0xe08, 24, 12), near=pairs(0xc58), far=pairs(0xbf8),
                near2=pairs(0xcb8), far2=pairs(0xb98), scaleX=words(0xda8, 24, 512), scaleY=words(0xdd8, 24, 512),
                blendA=[rng.randrange(256) for _ in range(4)], blendB=[rng.randrange(256) for _ in range(4)])
    pokes.append([0xfe, bytes(data['blendA']).hex()])
    pokes.append([0x106, bytes(data['blendB']).hex()])
    letters = [ord(rng.choice(LETTERS)) for _ in range(4)]
    code = [[at, bytes([c]).hex()] for at, c in zip((0x7991, 0x799b, 0x79a5, 0x79af), letters)]
    data['speechLetters'] = letters
    return pokes, code, data


def tim_file(code, names):
    avtl = struct.pack(f'<{len(code)}H', *code)
    table, blob = [], bytearray()
    for n in names:
        table.append(2 * len(names) + len(blob))
        blob += n.encode('latin1') + b'\0'
    text = struct.pack(f'<{len(table)}H', *table) + bytes(blob)
    out = b''
    for tag, d in ((b'TEXT', text), (b'AVTL', avtl)):
        out += tag + struct.pack('>I', len(d)) + d + bytes(len(d) & 1)
    return b'FORM' + struct.pack('>I', len(out) + 4) + b'AVFS' + out


def made_script(rng, names):
    n_names = len(names)

    def command():
        op = rng.choice([2, 2, 2, 3, 3, 6, 6, 6, 7, 8, 8, 9, 10, 10, 11, 12, 14, 15, 18, 19, 22, 23, 24, 25, 25, 25,
                         25, 25, 25, 26, 27, 4, 5])
        name = rng.randrange(n_names)
        if op == 2:
            a = [rng.randrange(4), name, rng.choice([0xffff, 0, rng.randrange(200)]),
                 rng.choice([0xffff, 0, rng.randrange(150)]), rng.choice([0, 0, 1, 2]),
                 rng.choice([0, 2, 4, 6, 8, 0x10, 0x20, 0x4000, 0x4002, rng.randrange(0x8000)])]
        elif op == 3:
            a = [rng.randrange(4)]
        elif op in (4, 5, 22, 26, 27):
            a = [rng.choice([1, 2, 3])]
        elif op == 6:
            a = [rng.randrange(4), rng.randrange(40)]
        elif op == 7:
            a = [rng.choice([0, 0x8000]) | rng.randrange(8), rng.choice([0, 1, 0xff, 0xffff, rng.randrange(100)])]
        elif op == 8:
            a = [name, rng.randrange(4)]
        elif op == 9:
            a = [rng.randrange(4)]
        elif op == 10:
            a = [rng.randrange(4), rng.choice([100, 0, 50, rng.randrange(1000)])]
        elif op in (12, 14, 18):
            a = [name if op == 12 else rng.randrange(20)]
        elif op == 25:
            f = rng.choice([0, 2, 3, 4, 4, 5, 6, 7, 8, 9, 9, 10, 11, 12, 12, 13, 14])
            if f in (0, 3, 13):
                extra = [rng.randrange(100)]
            elif f in (2, 6, 7):
                extra = [name]
            elif f == 4:
                extra = [rng.randrange(320), rng.randrange(200), rng.choice([0, 50, 100, 120, 0xfff0, rng.randrange(200)]),
                         rng.choice([0, 1, 0x10, 0x11]), name]
            elif f == 5:
                extra = [name, rng.randrange(n_names)]
            elif f == 8:
                extra = [name, rng.randrange(100)]
            elif f in (9, 12):
                extra = [rng.randrange(4), rng.choice([0, 1, 5, 0xffff if f == 12 else 3])]
            elif f in (10, 11):
                extra = [rng.randrange(4)]
            elif f == 14:
                extra = [rng.choice([0, 0x8000]) | rng.randrange(8), rng.choice([0, 1, 0xff, 0xffff]), rng.randrange(256)]
            else:
                extra = []
            a = [f] + extra
        else:
            a = []
        return op, a

    def body(count, loops):
        out = []
        for _ in range(count):
            op, a = command()
            out.append((rng.choice([0, 0, 1, 2, 3, 7, 25]), op, a))
        if loops and count > 2:
            i = rng.randrange(0, len(out) - 1)
            j = rng.randrange(i + 1, len(out))
            out.insert(i, (1, 20, []))
            out.insert(j + 1, (rng.randint(1, 4), 21, [rng.choice([0, 0, 1, 7, 40])]))
        return out

    main = body(rng.randint(5, 40), False)
    for k in (1, 2, 3):
        main.insert(rng.randrange(len(main)), (rng.randrange(4), rng.choice([4, 26]), [k]))
    if rng.random() < 0.5:
        main += [(rng.randrange(30), 25, [rng.choice([0, 3]), rng.randrange(20)])]
    main.append((rng.randrange(20), 1, []))
    funcs = [main] + [body(rng.randint(1, 12), rng.random() < 0.6) + [(rng.randrange(5), 1, [])] for _ in (1, 2, 3)]
    if rng.random() < 0.15:
        funcs[1].insert(0, (1, 0, []))
    code, starts = [0] * 10, []
    for f in funcs:
        starts.append(len(code))
        for delay, op, a in f:
            code += [3 + len(a), delay, rng.choice([0, 0x100]) | op] + a
        code += [0, 0, 0]
    for i, s in enumerate(starts):
        code[i] = s
    return code


def made_text(rng, breaks):
    out = bytearray()
    for _ in range(rng.choice([1, 3, 12, 30, 45, 60])):
        if rng.random() < 0.2:
            out.append(rng.choice([3, 4]))
        if rng.random() < 0.2:
            out.append(rng.choice([1, 2]))
        out += bytes(rng.randrange(65, 91) for _ in range(rng.choice([0, 1, 3, 9, 20])))
        out.append(rng.choice(breaks))
    if rng.random() < 0.3:
        out += bytes(rng.randrange(65, 91) for _ in range(4))
    return bytes(out)


def made_case(program, seed):
    rng = random.Random(seed)
    pokes, code_pokes, data = made_up_names(rng, program.image)
    f = data['files']
    pool = [''.join(rng.choice(LETTERS) for _ in range(rng.randint(2, 5))) for _ in range(6)]
    script = made_script(rng, pool)
    credits = made_text(rng, data['lineBreaks'])
    strings = [bytes(rng.choice([13] + list(range(65, 90))) for _ in range(rng.randrange(0, 30))) for _ in range(8)]
    existing = [f['script'], f['credits']] + [p + e for p in pool for e in (f['wsaExt'], f['cpsExt']) if rng.random() < 0.7]
    existing = [e.upper() for e in existing]
    contents = {f['script'].upper(): tim_file(script, pool), f['credits'].upper(): credits}
    counts = {'openAnim': 0}
    log = []

    def answer(op, args):
        if op == 'textWidth':
            return rng.randrange(0, 320)
        if op == 'openAnim':
            if rng.random() < 0.25:
                return 0
            counts['openAnim'] += 1
            return counts['openAnim']
        if op in ('animW', 'animH'):
            return rng.randrange(1, 320 if op == 'animW' else 200)
        if op in ('animX', 'animY'):
            return rng.randrange(0, 100)
        if op == 'bump':
            return 1 if rng.random() < 0.6 else 0
        if op == 'bumpRate':
            return rng.randrange(1, 40) | rng.randrange(1, 900) << 16
        if op == 'random':
            return rng.randrange(0x8000)
        if op == 'key':
            counts['key'] = counts.get('key', 0) + 1
            return 0x1b if counts['key'] > 1 or rng.random() < 0.7 else 13
        if op == 'checkKey':
            return 1 if rng.random() < 0.01 else 0
        raise KeyError(op)

    world = dict(pokes=pokes, code=code_pokes, champion=rng.randrange(4), difficulty=rng.randrange(3),
                 digital=rng.random() < 0.5, start=rng.randrange(1, 100000),
                 heights={'intro': rng.randrange(5, 15), 'credits': rng.randrange(5, 15)},
                 window=[rng.randrange(3), rng.randrange(30), rng.randrange(30, 41), rng.randrange(60, 200)],
                 exists=lambda n: n in existing, file=lambda n: contents.get(n, b''), string=lambda i: strings[i % 8],
                 answer=answer)
    vector = dict(champion=world['champion'], difficulty=world['difficulty'], digital=world['digital'],
                  start=world['start'], heights=world['heights'], data=data, existing=existing,
                  script=contents[f['script'].upper()].hex(), credits=credits.hex(), strings=[s.hex() for s in strings])
    return world, vector


# ---- the user's files

def user_names(image):
    """the names and tables as the extractor reads them (`export` in `remake/extract-finale.ts`)"""
    base = DGROUP * 16

    def text(o):
        return image[base + o:image.index(0, base + o)].decode('latin1')

    words = lambda o, n: list(struct.unpack_from(f'<{n}H', image, base + o))
    pairs = lambda o: [list(struct.unpack_from('<HH', image, base + o + 4 * i)) for i in range(24)]
    cps_fmt = text(0x1ab)
    return dict(files=dict(font=text(0x142), texts=text(0x14c), script=text(0x159), score=text(0xe48), picture='',
                           palette=text(0xe51), backdrop=text(0xe6a), credits=text(0xe73), door=text(0xe3c),
                           wsaExt='.' + text(0x1a7), cpsExt=cps_fmt[2:], pictureExt=text(0x179), speech=text(0xf3c),
                           champions=[text(o) for o in (0x173, 0x17e, 0x18a, 0x196)],
                           voices=[text(o) for o in (0x1b2, 0x1be, 0x1cb, 0x1d8)],
                           shapes=[text(struct.unpack_from('<H', image, base + 0x6aa + 4 * i)[0]) for i in range(28)]),
                speechAt=7, speechLetters=[image[a] for a in (0x7991, 0x799b, 0x79a5, 0x79af)],
                lineBreaks=list(image[base + 0xe45:image.index(0, base + 0xe45)]), frameShape=words(0xe08, 24),
                near=pairs(0xc58), far=pairs(0xbf8), near2=pairs(0xcb8), far2=pairs(0xb98), scaleX=words(0xda8, 24),
                scaleY=words(0xdd8, 24), blendA=list(image[base + 0xfe:base + 0x102]),
                blendB=list(image[base + 0x106:base + 0x10a]))


def user_answer():
    """plain answers that depend on nothing: the test gives the same"""
    counts = {}

    def answer(op, args):
        counts[op] = n = counts.get(op, 0) + 1
        if op == 'textWidth':
            return 6 * len(args[0])
        if op == 'openAnim':
            return n
        return {'animW': 100, 'animH': 80, 'animX': 7, 'animY': 9, 'bump': 1 if n % 16 else 0,
                'bumpRate': 4 | 512 << 16, 'random': 0x3000, 'key': 0x1b, 'checkKey': 0}[op]
    return answer


def user_case(champion, difficulty, digital):
    path = CD / 'FINALE.EXE'
    program = Program(path)
    files = {}
    for n in ('FINALE.PAK', 'FINALE1.PAK', 'FINALE2.PAK'):
        files.update(pak(CD / n))
    data = user_names(program.image)
    dip = files[data['files']['texts'].upper()]

    def string(i):
        at = struct.unpack_from('<H', dip, 2 * i)[0]
        return dip[at:dip.index(0, at)]

    world = dict(champion=champion, difficulty=difficulty, digital=digital, start=1000,
                 heights={'intro': 9, 'credits': 7}, window=[1, 8, 38, 128], exists=lambda n: n in files,
                 file=lambda n: files.get(n, b''), string=string, answer=user_answer())
    return program, world


def canonical(trace):
    """every number as a 16-bit word; answers are not part of the digest"""
    fix = lambda v: v & 0xffff if isinstance(v, int) else [fix(x) for x in v] if isinstance(v, list) else v
    return [[e[0]] + fix(e[1]) for e in trace]


def main():
    cases = int(sys.argv[1]) if len(sys.argv) > 1 else 60
    exe = CD / 'FINALE.EXE'
    program = Program(exe)
    made, none = [], []
    seed = 0
    while len(made) < cases and seed < cases * 3:
        seed += 1
        world, vector = made_case(program, seed)
        run = Run(program, world, 6000)
        why = run.run()
        cut = why is not None and why.startswith('Ended long')      # a case that runs on: its first requests count
        if why and not cut:
            none.append((seed, why))
            continue
        vector['trace'], vector['cut'] = run.trace[:6000], cut
        made.append(vector)
    user = []
    for champion, difficulty, digital in ((0, 0, True), (1, 1, False), (2, 2, True), (3, 2, False)):
        program, world = user_case(champion, difficulty, digital)
        run = Run(program, world, 2_000_000)
        why = run.run()
        if why:
            none.append(('user', why))
            continue
        text = json.dumps(canonical(run.trace), separators=(',', ':'))
        ops = {}
        for e in run.trace:
            ops[e[0]] = ops.get(e[0], 0) + 1
        user.append(dict(champion=champion, difficulty=difficulty, digital=digital, entries=len(run.trace),
                         digest=hashlib.sha256(text.encode()).hexdigest()))
        print('user case', champion, difficulty, digital, len(run.trace), 'requests,', ops.get('tick', 0), 'ticks')
    out = HERE / 'vectors/finale.json.gz'
    with gzip.GzipFile(out, 'wb', mtime=0) as f:
        f.write(json.dumps(dict(made=made, user=user), separators=(',', ':')).encode())
    print(len(made), 'made-up cases,', len(user), 'on the user\'s files; no verdict', len(none), none[:6])
    print(out.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
