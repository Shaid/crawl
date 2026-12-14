"""Wizardry 6 (Amiga) pass-22 oracle (game-rules section 27): the sound player, run as the game's own code under Unicorn.

The game plays every sound through ONE audio.device IOAudio request: the player JT -32634 = CODE+0xc86 (LAB_0073) picks the sample slot,
rate, volume and flags from the 12-byte sound record n (A4-29106 + 12 n) and the sound setting A4-29902, and hands them to CODE+0x286e
(LAB_0186), which aborts / waits for / skips the request in flight and starts the new one with BeginIO. CODE+0x25a6 (LAB_0174, JT -32508)
opens the device on its first call and later waits until the request in flight is done. CODE+0x27c6 (LAB_017E, JT -32502) loads a sample
file into a slot of the 32-entry slot table CODE+0x26b6 (LAB_017D: chip-memory pointer, length) after freeing that slot and every later one.
CODE+0x468a (LAB_02B9) loads the sound records 0..count-1 from scenario.dbs section 9 and their SOUND<NN>.SND files at start-up (count 14);
LAB_057F / LAB_0979 / LAB_1737 / LAB_1DA9 (four copies) load record n into record 14 and its file into slot 14 (the sample sounds, 14 and up).

Families:
  play  the player CODE+0xc86(n) with a made-up record table, slot table, setting byte, device state (opened or not, a request in flight
        or not) and a script of CheckIO answers (busy k times, then done). Logged: every exec / dos / device call in order with its
        arguments (BeginIO with the IOAudio fields it starts: command, data, length, period, volume, cycles, flags), and the final playing
        byte LAB_0173 and IOAudio words.
  open  LAB_0174 with the device not open: CreatePort / AllocMem / OpenDevice results from the vector; the IOAudio set-up, the clean-up arms.
  load  LAB_02B9(count) or a sample loader (LAB_057F / LAB_0979 / LAB_1737 / LAB_1DA9)(n) with made-up section-9 records and made-up sample files;
        logged: section reads, the file names opened, AllocMem / FreeMem / Seek / Read / Close, the wait LAB_0174; the record table, slot table,
        A4-15098 and a hash of every loaded buffer after the call.

Replaced: exec AllocMem / FreeMem / AbortIO / CheckIO / WaitIO / GetMsg / OpenDevice, dos Delay, the device's BEGINIO (fake library vectors);
the C stubs CreatePort CODE+0x5599e / DeletePort CODE+0x55a2a; ReadSection CODE+0x9fc (records from the vector), the path builder CODE+0xf66,
Open CODE+0x54e40, Seek CODE+0x54db0, Read CODE+0x54f86, Close CODE+0x5585c (files from the vector). Committed vectors are synthetic only.
  retail  the user's section 9 and SOUND<NN>.SND files (start-up load, every sound under every setting, every sample); hashes only.
Usage: sound.py play|open|load|retail OUT.json [--n N] [--seed S]
"""
import hashlib, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu import Emu, install_cfunc, CODE_BASE

PLAYER, WAITER, LOADSLOT, TABLE = 0xc86, 0x25a6, 0x27c6, 0x468a
LOADERS = {'LAB_057F': 0xb260, 'LAB_0979': 0x15c0a, 'LAB_1737': 0x3f848, 'LAB_1DA9': 0x5053a}
PLAYING, PORT, IO, SLOTS = 0x25a4, 0x2854, 0x2858, 0x26b6
TBL, MODE, SAMPLE = -29106, -29902, -15098
FAKE_PORT, FAKE_IO = 0x00A00000, 0x00A00100


class SoundEmu(Emu):
    def __init__(self):
        super().__init__(trace_unknown_lvo=True)
        self.log = []
        self.checks = []
        exe = self.add_lib('exec'); dos = self.add_lib('dos'); self.dev = self.add_lib('audio')
        self.w32(self.a4(-11726), exe); self.w32(self.a4(-2824), dos)
        self.on_lvo('exec', -198, self._alloc)
        self.on_lvo('exec', -210, self._free)
        self.on_lvo('exec', -480, lambda e: self.log.append(['abort']) and 0)
        self.on_lvo('exec', -474, lambda e: self.log.append(['waitio']) and 0)
        self.on_lvo('exec', -468, self._check)
        self.on_lvo('exec', -372, lambda e: self.log.append(['getmsg']) and 0)
        self.on_lvo('exec', -444, self._opendev)
        self.on_lvo('dos', -198, lambda e: self.log.append(['delay', self.reg_d(1)]) and 0)
        self.on_lvo('audio', -30, self._begin)
        install_cfunc(self, 0x5599e, self._createport)
        install_cfunc(self, 0x55a2a, lambda e, ap: self.log.append(['deleteport', self.sym(self.r32(ap))]) and 0)
        install_cfunc(self, 0x9fc, self._readsec)
        install_cfunc(self, 0xf66, lambda e, ap: self.r32(ap))
        install_cfunc(self, 0x54e40, self._open)
        install_cfunc(self, 0x54db0, lambda e, ap: self.log.append(['seek', self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)]) and 0)
        install_cfunc(self, 0x54f86, self._read)
        install_cfunc(self, 0x5585c, lambda e, ap: self.log.append(['close', self.r16(ap)]) and 0)
        self.allocs = []          # AllocMem results, in order (the vector's answers)
        self.alloc_answers = None
        self.port_answer = FAKE_PORT
        self.dev_error = 0
        self.records = {}
        self.files = {}
        self.fh = 5

    def reg_d(self, n):
        from unicorn.m68k_const import UC_M68K_REG_D0
        return self.uc.reg_read(UC_M68K_REG_D0 + n)

    def reg_a(self, n):
        from unicorn.m68k_const import UC_M68K_REG_A0
        return self.uc.reg_read(UC_M68K_REG_A0 + n)

    def sym(self, a):
        """addresses as the vector names them: 'b<k>' = the k-th AllocMem answer, 'port', 'io', 'map' (the channel map LAB_0184), else the number"""
        if a in self.allocs: return f'b{self.allocs.index(a)}'
        return {FAKE_PORT: 'port', FAKE_IO: 'io', CODE_BASE + 0x285c: 'map'}.get(a, a)

    def _alloc(self, e):
        size, flags = self.reg_d(0), self.reg_d(1)
        k = len(self.allocs)
        ok = True if self.alloc_answers is None or k >= len(self.alloc_answers) else self.alloc_answers[k]
        a = 0
        if ok:
            a = FAKE_IO if size == 68 and flags == 0x10002 else self.alloc(max(size, 1), fill=0)
            if size == 68 and flags == 0x10002: self.uc.mem_write(FAKE_IO, bytes(68))
        self.allocs.append(a if a else -1 - k)
        self.log.append(['alloc', size, flags, self.sym(a) if a else 0])
        return a

    def _free(self, e):
        self.log.append(['free', self.sym(self.reg_a(1)), self.reg_d(0)])
        return 0

    def _check(self, e):
        done = self.checks.pop(0) if self.checks else 1
        self.log.append(['check', done])
        return FAKE_IO if done else 0

    def _opendev(self, e):
        name = bytes(self.uc.mem_read(self.reg_a(0), 16)).split(b'\0')[0].decode('latin-1')
        io = self.reg_a(1)
        self.log.append(['opendevice', name, self.reg_d(0), self.sym(io), self.reg_d(1), self.sym(self.r32(io + 34)), self.r32(io + 38), self.r8(io + 9), self.sym(self.r32(io + 14))])
        self.w8(io + 31, self.dev_error)
        self.w32(io + 20, self.dev)
        return self.dev_error

    def _begin(self, e):
        io = self.reg_a(1)
        self.log.append(['begin', self.sym(io), self.r16(io + 28), self.sym(self.r32(io + 34)), self.r32(io + 38), self.r16(io + 42), self.r16(io + 44), self.r16(io + 46), self.r8(io + 30)])
        return 0

    def _createport(self, e, ap):
        self.log.append(['createport', self.r32(ap), self.r32(ap + 4)])
        if self.port_answer: self.uc.mem_write(FAKE_PORT, bytes(64))
        return self.port_answer

    def _readsec(self, e, ap):
        sec, buf, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        self.log.append(['read9', sec, idx])
        self.uc.mem_write(buf, bytes(self.records.get(idx, bytes(12))))
        return 0

    def _open(self, e, ap):
        p = self.r32(ap)
        name = bytes(self.uc.mem_read(p, 32)).split(b'\0')[0].decode('latin-1')
        self.log.append(['open', name, self.r16(ap + 4)])
        if name not in self.files: return 0xffff
        self.fh += 1
        self.open_name = name
        return self.fh

    def _read(self, e, ap):
        fh, buf, n = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        data = self.files.get(getattr(self, 'open_name', ''), b'')[:n]
        self.log.append(['read', fh, self.sym(buf), n])
        self.uc.mem_write(buf, bytes(data))
        return len(data)


def state(e):
    slots = []
    for k in range(32):
        p, n = e.r32(CODE_BASE + SLOTS + 8 * k), e.r32(CODE_BASE + SLOTS + 8 * k + 4)
        slots.append([e.sym(p), n])
    io = e.r32(CODE_BASE + IO)
    return {'playing': e.r8(CODE_BASE + PLAYING), 'port': e.sym(e.r32(CODE_BASE + PORT)), 'io': e.sym(io), 'slots': slots,
            'iofields': [e.r16(io + 28), e.sym(e.r32(io + 34)), e.r32(io + 38), e.r16(io + 42), e.r16(io + 44), e.r16(io + 46), e.r8(io + 30)] if io == FAKE_IO else None}


def setup(v):
    e = SoundEmu()
    e.uc.mem_write(FAKE_IO, bytes(68)); e.uc.mem_write(FAKE_PORT, bytes(64))
    e.w32(FAKE_IO + 20, e.dev)
    e.uc.mem_write(e.a4(TBL), bytes.fromhex(v['table']))
    e.w8(e.a4(MODE), v['mode'])
    e.w16(e.a4(SAMPLE), v.get('sample0', 0))
    for k, (p, n) in enumerate(v['slots']):
        e.w32(CODE_BASE + SLOTS + 8 * k, p); e.w32(CODE_BASE + SLOTS + 8 * k + 4, n)
    e.w32(CODE_BASE + PORT, FAKE_PORT if v['opened'] else 0)
    e.w32(CODE_BASE + IO, FAKE_IO if v['opened'] else 0)
    e.w8(CODE_BASE + PLAYING, v['playing'])
    e.checks = list(v.get('checks', []))
    return e


def rand_table(rng, n=32):
    out = bytearray()
    for k in range(n):
        alias = rng.random() < 0.2
        w8 = rng.choice([0, 74, 86, 126, 148, 162, 190, 255, rng.randrange(0, 1024)])
        if (w8 << 6) & 0xffff == 0x4000: w8 = 126   # rate 0 is a divide-by-zero trap in the game (DIVU by 0); never in the user's data
        out += struct.pack('>HHIHBB', rng.randrange(0, 5), rng.randrange(0, 32), 0 if alias else rng.randrange(1, 20000), w8,
                           rng.choice([0, 20, 48, 63, 64, 73, 128, 255, rng.randrange(256)]), rng.randrange(0, 4) if rng.random() < 0.8 else rng.randrange(256))
    return out.hex()


def make_play(n, seed):
    rng = pyrandom.Random(seed); out = []
    for i in range(n):
        v = {'n': rng.randrange(0, 32), 'mode': rng.choice([0, 1, 2, 3, 4, 5, rng.randrange(6, 256)]), 'table': rand_table(rng),
             'slots': [[rng.choice([0, 0x300000 + 0x10000 * k]), rng.randrange(0, 30000)] for k in range(32)],
             'opened': rng.random() < 0.9, 'playing': rng.choice([0, 0, 0xff, rng.randrange(1, 256)]),
             'checks': [0] * rng.choice([0, 0, 1, 2, 5]) + [1]}
        if rng.random() < 0.3:   # make the record's own flags interesting: bit 0 (wait) and bit 1 (no interrupt)
            t = bytearray.fromhex(v['table']); t[12 * v['n'] + 11] = rng.randrange(0, 4); v['table'] = t.hex()
        e = setup(v)
        e.call(PLAYER, [v['n']])
        v['log'] = e.log; v['final'] = state(e)
        out.append(v)
    return out


def make_open(n, seed):
    rng = pyrandom.Random(seed); out = []
    for i in range(n):
        v = {'mode': 0, 'table': bytes(12 * 32).hex(), 'slots': [[0, 0]] * 32, 'opened': False, 'playing': rng.choice([0, 0xff]),
             'port': rng.random() < 0.85, 'mem': rng.random() < 0.85, 'error': rng.choice([0, 0, 0, rng.randrange(1, 256)])}
        e = setup(v)
        e.port_answer = FAKE_PORT if v['port'] else 0
        e.alloc_answers = [v['mem']]
        e.dev_error = v['error']
        e.call(WAITER)
        v['log'] = e.log; v['final'] = state(e)
        out.append(v)
    return out


def make_load(n, seed):
    rng = pyrandom.Random(seed); out = []
    for i in range(n):
        recs = {}
        for k in range(40):
            alias = rng.random() < 0.2
            recs[k] = struct.pack('>HHIHBB', rng.randrange(0, 5), rng.randrange(0, 40), 0 if alias else rng.randrange(1, 1200),
                                  rng.randrange(0, 256), rng.randrange(256), rng.randrange(0, 4)).hex()
        # files: SOUND<NN>.SND for every record with a length (made-up bytes), the length the record names
        files = {}
        for k in range(40):
            ln = struct.unpack('>I', bytes.fromhex(recs[k])[4:8])[0]
            if ln: files[f'SOUND{k // 10}{k % 10}.SND'] = bytes(rng.randrange(256) for _ in range(ln)).hex()
        # an alias that points at a record without a length (the game then loads 0 bytes) is legal; one that names a missing file is not (fatal exit)
        which = rng.choice(['table', 'LAB_057F', 'LAB_0979', 'LAB_1737', 'LAB_1DA9'])
        arg = rng.randrange(1, 16) if which == 'table' else rng.randrange(0, 40)
        ok = True
        if which == 'table':
            for k in range(arg):
                ln = struct.unpack('>I', bytes.fromhex(recs[k])[4:8])[0]
                if ln and f'SOUND{k // 10}{k % 10}.SND' not in files: ok = False
        else:
            r = bytes.fromhex(recs[arg]); ln = struct.unpack('>I', r[4:8])[0]; nm = arg
            if ln == 0:
                nm = struct.unpack('>H', r[2:4])[0]
                ln = struct.unpack('>I', bytes.fromhex(recs[nm])[4:8])[0] if nm in recs else 0
            if ln == 0: continue   # AllocMem(0) fails and the game takes its fatal exit (JT -32760): not run
        if not ok: continue
        v = {'which': which, 'arg': arg, 'records': recs, 'files': files, 'mode': 0, 'table': rand_table(rng),
             'slots': [[0, 0]] * 32, 'opened': True, 'playing': rng.choice([0, 0xff]), 'checks': [0] * rng.choice([0, 1, 3]) + [1],
             'sample0': rng.randrange(0, 40)}
        pre = rng.randrange(0, 4)   # slots already holding buffers (they are freed when an earlier slot loads)
        v['pre'] = [[k, rng.randrange(1, 100)] for k in rng.sample(range(32), pre)]
        e = setup(v)
        for k, ln in v['pre']:
            a = e.alloc(ln); e.allocs.append(a); e.w32(CODE_BASE + SLOTS + 8 * k, a); e.w32(CODE_BASE + SLOTS + 8 * k + 4, ln)
        e.records = {k: bytes.fromhex(x) for k, x in recs.items()}
        e.files = {k: bytes.fromhex(x) for k, x in files.items()}
        e.call(TABLE if which == 'table' else LOADERS[which], [arg])
        fin = state(e)
        fin['table'] = bytes(e.uc.mem_read(e.a4(TBL), 12 * 16)).hex()
        fin['sample'] = e.r16(e.a4(SAMPLE))
        fin['buffers'] = {}
        for k in range(32):
            p, ln = e.r32(CODE_BASE + SLOTS + 8 * k), e.r32(CODE_BASE + SLOTS + 8 * k + 4)
            if p and ln and p in e.allocs[len(v['pre']):]:
                fin['buffers'][str(k)] = hashlib.sha256(bytes(e.uc.mem_read(p, ln))).hexdigest()[:16]
        v['log'] = e.log; v['final'] = fin
        opened = {x[1] for x in e.log if x[0] == 'open'}
        v['files'] = {k: x for k, x in files.items() if k in opened}   # only the files the run opened are kept
        out.append(v)
    return out


def make_retail(n, seed):
    """the user's own section 9 and SOUND<NN>.SND files: LAB_02B9(14) as at start-up, then every sound 0..13 under every setting, then every sample
    loader on every record 14..39 followed by sound 14. Kept: per step a hash of the call log and final state (no retail bytes or numbers)."""
    from emu import DATA
    scen = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()
    recs = {k: scen[0x2df34 + 12 * k:0x2df34 + 12 * k + 12] for k in range(64)}
    files = {}
    for k in range(64):
        for nm in (f'sound{k:02d}.snd', f'SOUND{k:02d}.SND'):
            pth = os.path.join(DATA, nm)
            if os.path.exists(pth): files[f'SOUND{k:02d}.SND'] = open(pth, 'rb').read()
    rng = pyrandom.Random(seed)
    v = {'mode': 0, 'table': bytes(12 * 32).hex(), 'slots': [[0, 0]] * 32, 'opened': False, 'playing': 0}
    e = setup(v)
    e.records, e.files = recs, files
    steps = []
    def snap(tag):
        st = state(e); st['table'] = bytes(e.uc.mem_read(e.a4(TBL), 12 * 16)).hex(); st['sample'] = e.r16(e.a4(SAMPLE))
        st['buffers'] = {str(k): hashlib.sha256(bytes(e.uc.mem_read(e.r32(CODE_BASE + SLOTS + 8 * k), e.r32(CODE_BASE + SLOTS + 8 * k + 4)))).hexdigest()[:16]
                         for k in range(32) if e.r32(CODE_BASE + SLOTS + 8 * k) and e.r32(CODE_BASE + SLOTS + 8 * k + 4)}
        h = hashlib.sha256(json.dumps([e.log, st], separators=(',', ':')).encode()).hexdigest()[:16]
        steps.append([tag, h]); e.log = []
    e.call(WAITER); snap(['open'])
    e.call(TABLE, [14]); snap(['table', 14])
    for mode in range(6):
        e.w8(e.a4(MODE), mode)
        for k in range(14):
            busy = rng.randrange(0, 3)
            e.checks = [0] * busy + [1]
            e.call(PLAYER, [k]); snap(['play', mode, k, busy])
    e.w8(e.a4(MODE), 0)
    for k in range(14, 40):
        r = recs[k]; ln = struct.unpack('>I', r[4:8])[0]
        if ln == 0 and struct.unpack('>I', recs[struct.unpack('>H', r[2:4])[0]][4:8])[0] == 0: continue
        which = list(LOADERS)[k % 4]
        e.checks = [1]
        e.call(LOADERS[which], [k]); snap(['sample', which, k])
        e.checks = [0, 1]
        e.call(PLAYER, [14]); snap(['play', 0, 14, 1])
    return [{'steps': steps}]


if __name__ == '__main__':
    fam, path = sys.argv[1], sys.argv[2]
    args = sys.argv[3:]
    n = int(args[args.index('--n') + 1]) if '--n' in args else 40
    seed = int(args[args.index('--seed') + 1]) if '--seed' in args else 1
    vec = {'play': make_play, 'open': make_open, 'load': make_load, 'retail': make_retail}[fam](n, seed)
    with open(path, 'w') as f:
        json.dump({'family': fam, 'seed': seed, 'vectors': vec}, f, separators=(',', ':'))
    print(f'{fam}: {len(vec)} vectors -> {path}')
