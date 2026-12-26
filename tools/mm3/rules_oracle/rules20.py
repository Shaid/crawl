"""Pass 20: the music and effect player (root 0x3E78..0x5162, loader 0x52C4) run whole under Unicorn with AmigaOS and
audio.device replaced by stubs: every request handed to BeginIO and the player's memory after every operation and every
tick. Usage:

  rules20.py synth OUT.json.gz [--n N]   made-up songs, instruments, period tables and commands (committed)
  rules20.py retail OUT.json             the user's songs with fixed commands, hashes only (generated/)
  rules20.py effects OUT.json            the effect switch 0x611A and its gate 0x971C (the program's constants: generated/)
  rules20.py show IN.json.gz CASE STEP   one step's requests and state, to compare with the port's by hand

A recorded step is a hash of the requests since the last one and of the memory the port compares (`memory.ts` state()).
"""
import base64, gzip, hashlib, json, os, random, struct, sys, glob
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import *
from unicorn.m68k_const import *
from emu import Emu, CODE_BASE, DATA_BASE, HEAP, REPO

EXEC, DOS, GFX, DEV = 0x700000, 0x710000, 0x720000, 0x730000
PERIODS_AT, PERIODS_LEN = 0x3C76, 0x202
R = lambda o: CODE_BASE + o
D = lambda o: DATA_BASE + o
INSTALL, LOAD, START, START_LOOP, STOP, RESUME, SELECT, TICK, COMMAND, VOLUME = 0x3E78, 0x52C4, 0x4A80, 0x4B24, 0x4B38, 0x4B6C, 0x4B7E, 0x463E, 0x4D80, None


class Sound:
    def __init__(self, periods=None):
        e = self.e = Emu()
        uc = self.uc = e.uc
        uc.mem_map(0xBFE000, 0x1000)
        uc.mem_map(0xDFF000, 0x1000)
        self.reqs, self.file, self.pos, self.busy, self.beam_low, self.turn, self.next = [], b'', 0, 0, False, 0, 0
        if periods is not None:
            uc.mem_write(R(PERIODS_AT), periods)
        e.w32(D(0x633E), EXEC); e.w32(D(0x656A), DOS); e.w32(D(0x6482), GFX)
        e.w16(EXEC + 0x14, 34); e.w8(EXEC + 0x212, 50)
        e.w8(GFX + 0xCF, 4)
        reg = uc.reg_read

        def lib(base, off, fn):
            def run(e2, sp):
                v = fn()
                return 0 if v is None else v
            e.stub(base - off, 'os', fn=run, nargs=0, quiet=True)

        def allocmem():
            n = reg(UC_M68K_REG_D0)
            if not n:
                return 0
            a = e.alloc(n)
            uc.mem_write(a, bytes(n))
            return a

        def copymem():
            src, dst, n = reg(UC_M68K_REG_A0), reg(UC_M68K_REG_A1), reg(UC_M68K_REG_D0)
            uc.mem_write(dst, bytes(uc.mem_read(src, n)))

        def getmsg():
            # a free write request: which of the twelve cannot be heard
            self.turn = (self.turn + 1) % 12
            return e.r32(D(0x1D52)) + 0x44 * self.turn

        def opendevice():
            e.w32(reg(UC_M68K_REG_A1) + 0x14, DEV)
            return 0

        def beginio():
            a = reg(UC_M68K_REG_A1)
            cmd, flags, unit = e.r16(a + 0x1C), e.r8(a + 0x1E), e.r32(a + 0x18)
            e.w8(a + 0x1F, 0)
            if cmd == 3:
                pervol = flags & 0x10
                self.reqs.append(['write', unit, flags, e.r32(a + 0x22), e.r32(a + 0x26), e.r16(a + 0x2A) if pervol else 0, e.r16(a + 0x2C) if pervol else 0, e.r16(a + 0x2E)])
            elif cmd == 12:
                self.reqs.append(['pervol', unit, e.r16(a + 0x2A), e.r16(a + 0x2C)])
            elif cmd == 8:
                self.reqs.append(['flush', unit])
            elif cmd == 2:
                self.reqs.append(['read', unit])
                e.w32(a + 0x22, 1 if self.busy & unit else 0)
            else:
                raise RuntimeError(f'audio command {cmd}')

        for off, fn in ((0xC6, allocmem), (0xD2, lambda: None), (0x270, copymem), (0x1BC, opendevice), (0x1C2, lambda: None),
                        (0xA8, lambda: None), (0xAE, lambda: None), (0x174, getmsg), (0x17A, lambda: None), (0xB4, lambda: None), (0x144, lambda: None)):
            lib(EXEC, off, fn)
        lib(DEV, 0x1E, beginio)

        def read():
            buf, n = reg(UC_M68K_REG_D2), reg(UC_M68K_REG_D3)
            got = self.file[self.pos:self.pos + n]
            uc.mem_write(buf, bytes(got))
            self.pos += len(got)
            return len(got)

        def seek():
            self.pos += reg(UC_M68K_REG_D2)

        def openfile():
            self.pos = 0
            return 0x40

        lib(DOS, 0x1E, openfile); lib(DOS, 0x24, lambda: None); lib(DOS, 0x2A, read); lib(DOS, 0x42, seek)

        # the beam: the high byte moves on each read (two waits in the program need that)
        def beam(u, access, addr, size, value, ud):
            self.next = (self.next + 1) & 0x3F
            u.mem_write(0xDFF006, bytes([0x80 if self.beam_low else self.next, 0]))
        uc.hook_add(UC_HOOK_MEM_READ, beam, begin=0xDFF006, end=0xDFF007)

        def cia(u, access, addr, size, value, ud):
            self.reqs.append(['filter', 0 if value & 2 else 1])
        uc.hook_add(UC_HOOK_MEM_WRITE, cia, begin=0xBFE001, end=0xBFE001)

        # the program gives back everything it loaded before it reads the next file: the same addresses come out again
        def freed(u, a, s, d):
            top = e.heap
            u.mem_write(self.mark, bytes(max(0, top - self.mark)))
            e.heap = self.mark
        uc.hook_add(UC_HOOK_CODE, freed, begin=R(0x52E8), end=R(0x52E8))
        self.mark = HEAP
        e.call(R(INSTALL))
        self.mark = e.heap

    def load(self, data):
        self.file = data
        return self.e.call(R(LOAD), [(0x1234, 4), (0, 4), (0, 4)])

    def command(self, code, value):
        self.e.w16(D(0x1CE4), code)
        self.e.w32(D(0x1CE6), value)
        self.e.call(R(COMMAND))
        return self.e.r32(D(0x1CE6))

    def state(self):
        uc, e = self.uc, self.e
        return bytes(uc.mem_read(D(0x1488), 0x1CEA - 0x1488)) + bytes(uc.mem_read(D(0x1D6E), 0x100)) + bytes(uc.mem_read(HEAP + 0x440, e.heap - HEAP - 0x440)) + bytes(uc.mem_read(R(0x34B0), 2))

    def step(self, op):
        """one operation of a script; returns (value, requests, state)"""
        e, k = self.e, op[0]
        v = 0
        if k == 'load':
            v = self.load(base64.b64decode(op[1]))
        elif k == 'start':
            e.call(R(START_LOOP if op[1] else START), [(op[2], 4)])
        elif k == 'tick':
            e.call(R(TICK))
        elif k == 'effect':                       # note, slot, length, velocity, side
            p = HEAP + 0x80000
            self.uc.mem_write(p, struct.pack('>5H', *op[1:]))
            v = self.command(1, p)
        elif k == 'raw':                          # data, length, volume, period, flags
            p = HEAP + 0x80000
            self.uc.mem_write(p, struct.pack('>IIHHH', *op[1:]))
            v = self.command(2, p)
        elif k == 'stopraw':
            v = self.command(3, op[1])
        elif k == 'rawbusy':
            v = self.command(4, op[1])
        elif k == 'skip':
            v = self.command(5, op[1])
        elif k == 'stop':
            e.call(R(STOP))
        elif k == 'resume':
            e.call(R(RESUME))
        elif k == 'select':
            v = e.call(R(SELECT), [(op[1], 4)])
        elif k == 'volume':
            e.w8(D(0x1C6E), op[1]); e.w8(D(0x1C71), 1)
        elif k == 'busy':
            self.busy = op[1]
        elif k == 'beam':
            self.beam_low = bool(op[1])
        else:
            raise RuntimeError(k)
        reqs, self.reqs = self.reqs, []
        return v, reqs, self.state()


def digest(v, reqs, state):
    h = hashlib.sha1(json.dumps([v, reqs], separators=(',', ':')).encode())
    h.update(state)
    return h.hexdigest()[:10]


def run(periods, script):
    s = Sound(periods)
    out = [digest(0, s.reqs, s.state())]
    s.reqs = []
    for op in script:
        n = op[1] if op[0] == 'ticks' else 1
        for _ in range(n):
            out.append(digest(*s.step(['tick'] if op[0] == 'ticks' else op)))
    return out


# ---- made-up input -------------------------------------------------------------------------------------------------------
def make_periods(rnd):
    v, out = rnd.randrange(100, 2000), []
    for _ in range(PERIODS_LEN // 2):
        v = min(0xFFFF, v + rnd.randrange(0, 400))
        out.append(v)
    return struct.pack('>%dH' % len(out), *out)


def event(kind, arg, delta, a=0, b=0):
    return struct.pack('>BBHBB', kind, arg, delta, a, b)


def note_event(rnd, voices, slots):
    delta = rnd.choice((0, 0, 0, 1, 2, 5, 10, 20))
    voice = rnd.choice(voices)
    what = rnd.random()
    if what < 0.55:
        vel = rnd.choice((0, 1, 4, 8, 12, 15, 15))
        ms = rnd.choice((0, 1, 10, 40, 100, 300, 2000, 30000))
        return event(rnd.choice((rnd.randrange(128), 40 + rnd.randrange(12), 60)), vel << 4 | voice, delta, ms >> 8, ms & 255)
    if what < 0.82:
        num = rnd.choice((5, 0x25, 6, 7, 10, 0x40, 0x41, 0x41, 0x51, 0x64, 0x65, 0x79, 0x7B, 0x7E, 0x7F, 0x20))
        value = rnd.choice((0, 1, 0x3F, 0x40, 0x41, 0x7F, rnd.randrange(128), rnd.randrange(256)))
        if num == 5:
            value = rnd.choice((1, 2, 5, 20, 127))
        if num == 0x25:
            value = rnd.randrange(1, 128)
        if num == 6:
            value = rnd.choice((0, 2, 0x18, 0x19, 0x7F, 0x80, 0xFF, rnd.randrange(256)))
        if num in (0x40, 0x41):
            value = rnd.choice((0, 0x40, 0x7F))
        if num in (0x64, 0x65):
            value = rnd.choice((0, 0, 0, 1))
        return event(0xB0, voice, delta, num, value)
    if what < 0.88:
        return event(0xE0, voice, delta, rnd.randrange(128), rnd.randrange(128))
    if what < 0.93:
        return event(0xC0, voice, delta, 0, rnd.choice(slots + slots + [rnd.randrange(256)]))
    if what < 0.97:
        return event(0x80, rnd.choice((8, 30, 60, 120, 240, 255)), delta, *divmod(rnd.choice((0, 1, 2, 3, 6, 40, 500)), 256))
    return event(rnd.choice((0x81, 0x90, 0xD0, 0xF0)), rnd.randrange(16), delta, rnd.randrange(256), rnd.randrange(256))


def make_song(rnd, fx_slots=True, gliding=False):
    slots = sorted(rnd.sample(range(64), rnd.randrange(2, 5)) + [])
    if fx_slots:
        slots = sorted(set(slots) | set(rnd.sample((15, 16, 17, 18, 19), 2)))
    voices = rnd.sample(range(16), rnd.randrange(2, 7))
    tracks = []
    for _ in range(rnd.choice((1, 1, 1, 2, 3))):
        ev = [event(0xC0, v, 0, 0, rnd.choice(slots)) for v in voices]
        if gliding:                               # long notes that slide into each other, with room to arrive
            for v in voices:
                ev += [event(0xB0, v, 0, 0x41, 0x40), event(0xB0, v, 0, 5, 1)] + ([event(0xB0, v, 0, 0x7E, 0)] if v & 1 else [])
            for _i in range(60):
                ev.append(event(40 + rnd.randrange(30), 12 << 4 | rnd.choice(voices), rnd.choice((0, 8, 20, 40)), *divmod(rnd.choice((400, 3000)), 256)))
        depth = 0
        for _i in range(rnd.randrange(20, 90)):
            w = rnd.random()
            if w < 0.03 and depth < 5:
                ev.append(event(0xA0, 0, rnd.choice((0, 1, 3)), 2, rnd.choice((0, 1, 2)))); depth += 1
            elif w < 0.07:
                ev.append(event(0xA0, 0, rnd.choice((1, 3, 9)), 3, 0)); depth = max(0, depth - 1)
            elif w < 0.09:
                ev.append(event(0xA0, 0, rnd.choice((0, 2)), rnd.choice((0, 0, 1, 4)), rnd.randrange(256)))
            else:
                ev.append(note_event(rnd, voices, slots))
        ev.append(event(0xFF, 0, rnd.choice((0, 5, 30))))
        tracks.append(b''.join(ev))
    ins = b''
    for slot in slots:
        octaves = rnd.choice((1, 1, 2, 3))
        one = rnd.choice((0, 2, 8, 20)); rep = rnd.choice((2, 6, 16) if not one else (0, 0, 4, 12))
        envs = []
        for _ in range(2):
            pts = b''.join(struct.pack('>HH', rnd.choice((1, 20, 45, 200, 1000)), rnd.choice((0, 0x1000, 0x4000, 0x7F00, 0x8000, 0x9000, rnd.randrange(0x10000)))) for _p in range(rnd.randrange(1, 4)))
            envs.append(pts)
        ins += struct.pack('>HHHHIIHH', slot, rnd.choice((0, 0, 24, 0xFFE8, rnd.randrange(0x600), 0x10000 - rnd.randrange(0x600))), rnd.choice((0x8000, 0x4000, 0xFFFF)), octaves, one, rep, len(envs[0]) // 4, len(envs[1]) // 4)
        ins += envs[0] + envs[1]
        for o in range(octaves):
            ins += bytes(rnd.randrange(256) for _b in range((one + rep) << o))
    flags = rnd.choice((0, 1, 2, 3, 3)) | (0x8000 if rnd.random() < 0.1 else 0)
    head = b'MXTX' + struct.pack('>HH', rnd.choice((30, 60, 120, 180, 250)), flags) + (bytes(256) if flags & 0x8000 else b'')
    body = struct.pack('>H', len(tracks)) + b''.join(struct.pack('>I', len(t) // 6) + t for t in tracks)
    return head + body + struct.pack('>H', len(slots)) + ins, slots, len(tracks)


def make_script(rnd, song, slots, tracks, long=True, busy=False):
    b = base64.b64encode(song).decode()
    script = [['load', b], ['start', rnd.random() < 0.6, 0]]
    total = 0
    ids = []
    while total < (260 if long else 120):
        n = rnd.randrange(1, 30)
        script.append(['ticks', n]); total += n
        if busy and rnd.random() < 0.5:            # every channel taken by something louder than a song's note
            for _ in range(rnd.randrange(3, 8)):
                if rnd.random() < 0.5:
                    script.append(['effect', rnd.randrange(30, 90), rnd.choice(slots), 1500, 127, rnd.choice((0, 9))])
                else:
                    script.append(['raw', 0x100000, 64, 64, 400, rnd.choice((0, 1, 8, 9, 11, 3))])
            script.append(['busy', 15])
        w = rnd.random()
        if w < 0.35:
            script.append(['effect', rnd.randrange(30, 90), rnd.choice(slots), rnd.choice((10, 200, 1500)), rnd.choice((127, 80, 8, 0)), rnd.choice((0, 9, 10))])
        elif w < 0.42:
            script.append(['volume', rnd.choice((0, 1, 20, 63, 64, 127))])
        elif w < 0.50:
            script.append(['raw', 0x100000 + rnd.randrange(64) * 2, rnd.randrange(2, 200) * 2, rnd.randrange(65), rnd.randrange(124, 800), rnd.choice((0, 1, 2, 3, 3, 8, 11))])
            count = sum(1 for op in script if op[0] == 'raw') - 1
            ids.append(count)
        elif w < 0.56:
            # a number of the kind the raw player hands out (channel in the low bits)
            script.append([rnd.choice(('stopraw', 'rawbusy')), 0x80000000 + 4 * rnd.randrange(0, 4) + rnd.randrange(4)])
        elif w < 0.62:
            script.append(['busy', rnd.randrange(16)])
        elif w < 0.66:
            script.append(['skip', rnd.randrange(0, 3)])
        elif w < 0.70:
            script.append(['stop']); script.append(['ticks', 3]); script.append(['resume'] if rnd.random() < 0.6 else ['start', 1, 0])
        elif w < 0.73:
            script.append(['select', rnd.randrange(tracks + 1)]); script.append(['start', 1, rnd.randrange(3)])
        elif w < 0.76:
            script.append(['beam', 1]); script.append(['ticks', 2]); script.append(['beam', 0])
    return script


def synth(path, n):
    rnd = random.Random(20)
    cases = []
    for i in range(n):
        periods = make_periods(rnd)
        song, slots, tracks = make_song(rnd, gliding=i % 8 == 1)
        script = make_script(rnd, song, slots, tracks, busy=i % 8 == 2)
        cases.append({'periods': base64.b64encode(periods).decode(), 'script': script, 'out': run(periods, script)})
    # pairs for the null controls: one thing of the input changed, both sides run again
    nulls = []
    for kind in ('velocity', 'envelope', 'periods', 'volume'):
        for trial in range(20):
            periods = make_periods(rnd)
            song, slots, tracks = make_song(rnd)
            script = make_script(rnd, song, slots, tracks, long=False)
            a = run(periods, script)
            p2, s2, sc2 = periods, bytearray(song), [list(op) for op in script]
            if kind == 'periods':
                p2 = struct.pack('>%dH' % (PERIODS_LEN // 2), *[(x + 3) & 0xFFFF for x in struct.unpack('>%dH' % (PERIODS_LEN // 2), periods)])
            elif kind == 'volume':
                sc2.insert(2, ['volume', 5])
            else:
                if kind == 'velocity':
                    at = 8 + (256 if struct.unpack('>H', song[6:8])[0] & 0x8000 else 0) + 2 + 4
                    while s2[at] != 0xFF:
                        if s2[at] < 0x80:
                            s2[at + 1] ^= 0x40
                        at += 6
                else:
                    # the level of every envelope point
                    at = len(song)
                    ins = parse_envelopes(song)
                    for start, count in ins:
                        for p in range(count):
                            s2[start + 4 * p + 2] ^= 0x23
                sc2[0] = ['load', base64.b64encode(bytes(s2)).decode()]
            b = run(p2, sc2)
            if a != b:
                nulls.append({'kind': kind, 'a': {'periods': base64.b64encode(periods).decode(), 'script': script, 'out': a},
                              'b': {'periods': base64.b64encode(p2).decode(), 'script': sc2, 'out': b}})
                break
        else:
            raise RuntimeError(f'null control {kind} never differs')
    with gzip.GzipFile(path, 'w', mtime=0) as f:
        f.write(json.dumps({'cases': cases, 'nulls': nulls}, separators=(',', ':')).encode())
    print('sound cases', len(cases), 'steps', sum(len(c['out']) for c in cases), 'null pairs', len(nulls))


def parse_envelopes(b):
    p = 8 + (256 if struct.unpack('>H', b[6:8])[0] & 0x8000 else 0)
    n = struct.unpack_from('>H', b, p)[0]; p += 2
    for _ in range(n):
        p += 4 + 6 * struct.unpack_from('>I', b, p)[0]
    n = struct.unpack_from('>H', b, p)[0]; p += 2
    out = []
    for _ in range(n):
        slot, w1, w2, octs, one, rep, a, c = struct.unpack_from('>HHHHIIHH', b, p); p += 20
        out.append((p, a)); p += 4 * a
        out.append((p, c)); p += 4 * c
        for o in range(octs):
            p += (one + rep) << o
    return out


def retail(path):
    """each of the user's files loaded and played; the output holds hashes only"""
    out = {}
    for name in sorted(glob.glob(os.path.join(REPO, 'data', 'mm3', 'amiga', '*.mx'))):
        song = open(name, 'rb').read()
        rnd = random.Random(21)
        script = [['load', base64.b64encode(song).decode()], ['start', 1, 0], ['ticks', 1500]]
        for _ in range(12):
            script += [['effect', rnd.randrange(30, 90), rnd.choice((15, 16, 17, 18, 19)), rnd.choice((25, 500, 3000)), 127, rnd.choice((9, 10))], ['ticks', rnd.randrange(3, 80)]]
        script += [['ticks', 1500], ['volume', 30], ['ticks', 100], ['stop'], ['ticks', 5]]
        if not struct.unpack_from('>H', song, 8 + (256 if song[6] & 0x80 else 0))[0]:
            script = [script[0]] + [op for op in script[3:] if op[0] in ('effect', 'ticks')]
            script.insert(1, ['effect', 50, 17, 500, 127, 10])
        out[os.path.basename(name)] = {'script': script[1:], 'out': run(None, script)}
        print(os.path.basename(name), len(out[os.path.basename(name)]['out']), flush=True)
    json.dump(out, open(path, 'w'), separators=(',', ':'))


def effects(path):
    """the program's effect switch for every number, and the gate before it, with the dice given"""
    e = Emu()
    calls = []
    def take(name, n):
        def fn(e2, sp):
            v = [e2.r32(sp + 4 * i) for i in range(n)] if name == 'note' else [e2.r16(sp), e2.r16(sp + 2)]
            calls.append([name] + v)
            return v[0] if name == 'dice' else 1
        return fn
    jt = lambda d: e.g(d)
    e.stub(jt(-0x7FA4), 'note', fn=take('note', 5), nargs=0, quiet=True)
    e.stub(R(0x64D4), 'dice', fn=take('dice', 2), nargs=0, quiet=True)
    out = {'switch': {}, 'gate': []}
    for n in range(300):
        calls.clear(); e.call(R(0x611A), [n])
        if calls:
            out['switch'][str(n)] = list(calls)
    for n in range(300):
        for fx in (0, 1):
            for music in (0, 1):
                calls.clear()
                e.w8(e.g(-0x1664), fx); e.w8(e.g(-0x1663), music)
                e.call(R(0x971C), [n])
                if calls:
                    out['gate'].append([n, fx, music])
    # which song a map asks for: the program's chain from 0x8D58 on, stopped before it compares the names
    out['maps'] = {}
    from emu import A4V
    for n in range(1, 122):
        e.reset()
        e.call(R(0x8D58), regs={'D4': n - 1, 'A5': 0x5E0000}, stops=(R(0x8D7E),))
        d4 = e.uc.reg_read(UC_M68K_REG_D4) & 0xFFFF
        e.call(R(0x8ED8), regs={'D4': d4, 'A5': 0x5E0000}, stops=(R(0x8F6E),))
        out['maps'][str(n)] = bytes(e.uc.mem_read(e.g(-0x1AA7), 20)).split(b'\0')[0].decode().split(':')[-1]
    json.dump(out, open(path, 'w'))
    print('maps', len(out['maps']))
    print('effect numbers', sorted(int(k) for k in out['switch']), 'gate calls', len(out['gate']))


def main():
    what = sys.argv[1]
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 40
    if what == 'synth':
        synth(sys.argv[2], n)
    elif what == 'retail':
        retail(sys.argv[2])
    elif what == 'effects':
        effects(sys.argv[2])
    elif what == 'show':
        data = json.load(gzip.open(sys.argv[2]))['cases'][int(sys.argv[3])]
        s = Sound(base64.b64decode(data['periods']))
        at = 0
        want = int(sys.argv[4])
        for op in data['script']:
            for _ in range(op[1] if op[0] == 'ticks' else 1):
                at += 1
                o = ['tick'] if op[0] == 'ticks' else op
                v, reqs, state = s.step(o)
                if at == want:
                    print(o[0], o[1:] if o[0] != 'load' else '', v, json.dumps(reqs))
                    open(sys.argv[5] if len(sys.argv) > 5 else '/dev/null', 'wb').write(state)
                    return


if __name__ == '__main__':
    main()
