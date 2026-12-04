#!/usr/bin/env python3
"""MM2 rules vector generators, pass 14: sound (game-rules section 23).
Usage as rules.py:  rules16.py UNIT OUT.json [--n N]   (`subset` is rules.py's).  Units merge into rules.UNITS.

The game has no sample bank and never touches Paula: its sounds are note scripts played through audio.device on a waveform it computes itself.
The observable is therefore the stream of audio.device requests the code issues (exec BeginIO through the device vector, CheckIO, WaitIO) and the dos
Delay(1) ticks between them, plus the read / write footprint (the request blocks, the channel bookkeeping in the A4 window).

sndinit   the audio start-up, run WHOLE: CODE+0x7070 (AllocMem 680 B for ten 68-byte IOAudio requests; CreatePort for the reply ports; OpenDevice
          "audio.device" with an allocation of all four channels; the FINISH request (cmd 0x0B) and the PERVOL request (cmd 0x0C), a write request pair
          per channel) and CODE+0x766E (AllocMem 1024 B of chip memory, not cleared; CODE+0x75E2 writes a 256-byte sawtooth wave[i] = i, CODE+0x760A
          the six decimated copies of 128 .. 4 bytes after it).  Host calls: `alloc` [size, flags] (the address answered is in the vector), `port`
          [name address] (a synthetic port), `open` (OpenDevice: 0 = success).
sndplay   CODE+0x6FB8(id): sound `id` (< 10; id 0 is gated by A4-31151, the others by A4-31152): the input is flushed, then pairs (note + 0x10, duration
          index into the words A4-29266, 0 counted as 1) from the script A4-29234[id] until 0xFF or a key at the raw reader CODE+0x22586 (polled
          before each note; the key is consumed); each note through CODE+0x77AA(note, ticks): voices 0 / 1 play note - 12 and voices 2 / 3 the note,
          volume 32 falling each tick (by 6, 4, 2, then 1 while above 10, then 1 on odd ticks), one Delay(1) a tick, then note 100 (silence) on all
          four.  CODE+0x76AC(note, voice, volume): note >= 100 silences an active voice (PERVOL period 200, volume 0); else octave = note / 12 picks
          the wave copy (A4-29514 offsets, A4-29496 lengths), the semitone the period (A4-29478); the same copy as the voice's last one
          (A4-29452) only changes period and volume (CODE+0x7532: PERVOL), another one is a new looping write CODE+0x738C (FINISH and WaitIO on the
          voice's old request when it is active (A4-29522), BeginIO of the new one with cycles 0, CheckIO (WaitIO when it is already done), the two
          requests of the voice swapped).  Synthetic: every table (scripts, durations, periods, octave offsets / lengths, voice masks) is random.
sndretail the same with the executable's own tables and scripts (ids 0..9): generated/ only; `hashes` commits per-run hashes of the request streams.
sndtune   OVL+0x2AC0(0), the title tune (game-rules 19.5): 0xC5 bytes at A4-0x6285, pairs (note + 0x10, duration index into A4-0x61BC) through
          CODE+0x77AA, stopped by any input (OVL+0x2876, scripted).  Synthetic tune bytes and durations; `sndtuneretail` the user's (hashes only).

Log entries (`calls`), at BeginIO by the request (`request` = index of the 68-byte block in the allocation): ['pervol', unit, period, volume] (block 0),
['finish', unit] (block 9), ['write', request, cmd, flags, unit, data - wave, length, period, volume, cycles] (blocks 1..8); then ['check', request,
answer], ['wait', request], ['tick'] (Delay(1)), ['poll', answer] (the raw reader), ['flush'], ['drain'] (CODE+0x22B7A after the tune).
Only fields the routine itself wrote during the call are logged (the others are audio.device's business).
"""
import gzip, hashlib, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules
from rules import *
from rules11 import LETTERS
from emu import Emu, A4V, HEAP, CODE_BASE, DATA_BASE, WIN, OVL_REL
from harness import Rec

PLAY, NOTE, INIT, WAVE = 0x6FB8, 0x77AA, 0x7070, 0x766E
TUNE = 0x2AC0
REQ = 0x44                      # sizeof(struct IOAudio)
TABLES = {                      # A4 displacement: (count, size) of the sound tables (synthetic in `sndplay` / `sndtune`)
    -29266: (16, 2),            # durations (ticks) by index
    -29478: (12, 2),            # periods by semitone
    -29514: (9, 2),             # wave copy offsets by octave
    -29496: (9, 2),             # wave copy lengths by octave
    -29542: (4, 4),             # voice unit masks
}

def snd_emu():
    e = Emu(); e.stub_libc()
    st = {'calls': [], 'allocs': [], 'ports': 0, 'keys': [], 'check': [], 'base': 0, 'wave': 0, 'open': 0, 'ticks': 0}
    def log(*a): st['calls'].append(list(a))
    def alloc(e, sp):
        size, flags = e.r32(sp), e.r32(sp + 4)
        a = st['allocs'].pop(0)
        log('alloc', size, flags)
        return a
    def port(e, sp):
        st['ports'] += 1
        log('port', e.r32(sp) - CODE_BASE if e.r32(sp) >= CODE_BASE else e.r32(sp))
        return 0x3D0000 + 0x40 * st['ports']
    def opendev(e, sp):
        log('open'); return st['open']
    def req(a): return (a - st['base']) // REQ
    def begin(e, sp):
        a = e.r32(sp); k = req(a)
        if k == 0: log('pervol', e.r32(a + 24), e.r16(a + 42), e.r16(a + 44))          # block 0: ADCMD_PERVOL (A4-3840)
        elif k == 9: log('finish', e.r32(a + 24))                                        # block 9: ADCMD_FINISH (A4-3844)
        else:
            d = e.r32(a + 34)
            log('write', k, e.r16(a + 28), e.r8(a + 30), e.r32(a + 24), (d - st['wave']) if st['wave'] <= d < st['wave'] + 1024 else -1,
                e.r32(a + 38), e.r16(a + 42), e.r16(a + 44), e.r16(a + 46))
        return 0
    def check(e, sp):
        v = st['check'].pop(0) if st['check'] else 0
        log('check', req(e.r32(sp)), v); return v
    def wait(e, sp):
        log('wait', req(e.r32(sp))); return 0
    def delay(e, sp):
        st['ticks'] += 1; log('tick'); return 0
    def raw(e, sp):
        v = st['keys'].pop(0) if st['keys'] else 0
        log('poll', v); return v
    e.stub(0x25650, 'alloc', fn=alloc, quiet=True)
    e.stub(0x25566, 'port', fn=port, quiet=True)
    e.stub(0x256BC, 'open', fn=opendev, quiet=True)
    e.stub(0x25532, 'beginio', fn=begin, quiet=True)
    e.stub(0x2553E, 'checkio', fn=check, quiet=True)
    e.stub(0x25710, 'waitio', fn=wait, quiet=True)
    e.stub(0x25470, 'delay', fn=delay, quiet=True)
    e.stub(0x22586, 'raw', fn=raw, quiet=True)
    e.stub(0x22958, 'flush', fn=lambda e, sp: log('flush'), quiet=True)
    e.stub(OVL_REL + 0x2876, 'tpoll', fn=raw, quiet=True)
    e.stub(0x22B7A, 'drain', fn=lambda e, sp: log('drain'), quiet=True)   # the title's input drain after the tune (Intuition messages: not modelled)
    return e, st

def setup_audio(e, st, rnd):
    """the start-up's two routines, for real (not recorded): the request blocks and the wave copies"""
    base = HEAP + 0x1000 + 4 * rnd.randrange(0x100)
    wave = HEAP + 0x3000 + 2 * rnd.randrange(0x100)
    e.uc.mem_write(base, bytes(rnd.getrandbits(8) for _ in range(680)))
    e.uc.mem_write(wave, bytes(rnd.getrandbits(8) for _ in range(1024)))       # chip memory, not cleared: bytes 508.. stay as they were
    st['allocs'] = [base, wave]; st['ports'] = 0; st['open'] = 0; st['base'] = base; st['wave'] = 0
    e.call(INIT, ()); e.call(WAVE, ())
    st['wave'] = wave
    return base, wave

def synth_tables(e, rnd):
    for d, (n, sz) in TABLES.items():
        for i in range(n):
            if d == -29266: v = rnd.choice([0, 0, 1, 2, 3, rnd.randint(1, 12), rnd.randint(1, 40)])
            elif d == -29478: v = rnd.choice([rnd.randint(124, 700), rnd.randint(100, 1000), rnd.getrandbits(16)])
            elif d == -29514: v = rnd.choice([0, 256, 384, 448, 480, 496, 504, 508, 510, rnd.randrange(0, 1000, 2)])
            elif d == -29496: v = rnd.choice([1, 2, 4, 8, 16, 32, 64, 128, 256, rnd.randint(1, 300)])
            else: v = rnd.choice([1, 2, 4, 8, rnd.getrandbits(4), rnd.getrandbits(32)])
            if sz == 2: e.w16(g(d) + 2 * i, v)
            else: e.w32(g(d) + 4 * i, v)

def prior_notes(e, st, rnd):
    """earlier sounds leave voices active with a last wave copy: a few notes first (not recorded); the [note, ticks] list"""
    pr = [[rnd.choice([rnd.randint(0, 99), rnd.randint(-16, 140), 100]) & 0xffff, rnd.randint(0, 3)] for _ in range(rnd.choice([0, 0, 1, 2, 4]))]
    for a in pr: st['keys'] = []; e.call(NOTE, tuple(a), max_insn=2_000_000)
    return pr

def keep_fn(base, wave, script=None):
    def keep(a):
        if DATA_BASE <= a < DATA_BASE + WIN: return True
        if base <= a < base + 680 or wave <= a < wave + 1024: return True
        return script is not None and script[0] <= a < script[1]
    return keep

def finish(v, keep, st, extra):
    for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
    v['wset'] = [a for a in v['wset'] if keep(a)]
    v['calls'] = list(st['calls']); v.update(extra)
    return v

def gen_init(n, rnd):
    e, st = snd_emu()
    out = []
    for i in range(n):
        base = HEAP + 0x1000 + 4 * rnd.randrange(0x100); wave = HEAP + 0x3000 + 2 * rnd.randrange(0x100)
        def setup(e):
            e.reset(); e.heap = 0x400000
            e.uc.mem_write(base, bytes(rnd.getrandbits(8) for _ in range(680)))
            e.uc.mem_write(wave, bytes(rnd.getrandbits(8) for _ in range(1024)))
            st['allocs'] = [base, wave]; st['ports'] = 0; st['open'] = 0; st['base'] = base; st['wave'] = 0; st['calls'] = []
        R = Rec(e)
        v = R.run(0, (), setup, call_fn=lambda: (e.call(INIT, ()), e.call(WAVE, ()))[1])
        out.append(finish(v, keep_fn(base, wave), st, {'base': base, 'wave': wave, 'synthetic': True}))
    return out

SCRIPT = HEAP + 0x5000

def gen_play(n, rnd, retail=False):
    e, st = snd_emu()
    out = []
    for i in range(n):
        sid = rnd.choice(list(range(10)) * 4 + [10, 11]) if not retail else i % 10
        f1, f0 = (rnd.choice([1, 1, 1, 0]), rnd.choice([1, 1, 0])) if not retail else (1, 1)
        abort = rnd.choice([None, None, None, rnd.randint(0, 3), rnd.randint(0, 20)]) if not retail else [None, 0, 1, 3][(i // 10) % 4]
        info = {}
        def setup(e):
            e.reset(); e.heap = 0x400000
            base, wave = setup_audio(e, st, rnd)
            if not retail:
                synth_tables(e, rnd)
                info['prior'] = prior_notes(e, st, rnd)
                ln = rnd.choice([0, 1, 2, 5, rnd.randint(1, 30)])
                body = bytes(x for _ in range(ln) for x in (rnd.choice([rnd.randint(0x10, 0x6F), rnd.randint(0, 0xFE), 0x74, 0x10]), rnd.choice([rnd.randint(0, 15), rnd.randint(0, 7)])))
                e.uc.mem_write(SCRIPT, body + b'\xff')
                if sid < 10: e.w32(g(-29234) + 4 * sid, SCRIPT)
                info['script'] = (SCRIPT, SCRIPT + len(body) + 1)
            else:
                info['prior'] = prior_notes(e, st, random.Random(i // 40))
                info['script'] = None
            sb(e, -31152, f1); sb(e, -31151, f0)
            ks = [0] * 40
            if abort is not None and abort < 40: ks[abort] = rnd.choice([0x20, 0x1B, 0x41])
            st['keys'] = ks; st['check'] = [rnd.choice([0] * 12 + [1]) for _ in range(64)] if not retail else []
            st['calls'] = []; st['ticks'] = 0
            info['base'], info['wave'] = base, wave
        R = Rec(e)
        v = R.run(PLAY, (sid,), setup, max_insn=50_000_000)
        rec = finish(v, keep_fn(info['base'], info['wave'], info['script']), st,
                     {'id': sid, 'base': info['base'], 'wave': info['wave'], 'abort': abort, 'prior': info['prior'], 'synthetic': not retail})
        out.append(rec)
    return out

TUNE_BYTES, TUNE_DUR = -0x6285, -0x61BC

def gen_tune(n, rnd, retail=False):
    e, st = snd_emu()
    out = []
    for i in range(n):
        abort = rnd.choice([None, None, rnd.randint(0, 5), rnd.randint(0, 99)]) if not retail else [None, 0, 1, 10, 50][i % 5]
        info = {}
        def setup(e):
            e.reset(); e.heap = 0x400000
            base, wave = setup_audio(e, st, rnd)
            if not retail:
                synth_tables(e, rnd)
                info['prior'] = prior_notes(e, st, rnd)
                for k in range(0xC5): e.w8(g(TUNE_BYTES) + k, rnd.choice([rnd.randint(0x10, 0x70), rnd.getrandbits(8)]) if k % 2 == 0 else rnd.randint(0, 15))
                for k in range(16): e.w16(g(TUNE_DUR) + 2 * k, rnd.choice([0, 1, 2, rnd.randint(1, 12)]))
            else: info['prior'] = prior_notes(e, st, random.Random(i // 5))
            ks = [0] * 120
            if abort is not None: ks[abort] = 0x20
            st['keys'] = ks; st['check'] = []
            st['calls'] = []; st['ticks'] = 0
            info['base'], info['wave'] = base, wave
        R = Rec(e)
        v = R.run(OVL_REL + TUNE, (0,), setup, max_insn=200_000_000)
        rec = finish(v, keep_fn(info['base'], info['wave']), st, {'base': info['base'], 'wave': info['wave'], 'abort': abort, 'prior': info['prior'], 'synthetic': not retail})
        out.append(rec)
    return out

def stream_hash(calls):
    """the request stream as the port's test hashes it: sha1 of the JSON of `calls`, first 16 hex digits"""
    return hashlib.sha1(json.dumps(calls, separators=(',', ':')).encode()).hexdigest()[:16]


# ---- the battle menu's sub-screens (game-rules 23.4) ---------------------------------------------------------------------------------------------------------------
import rules10, rules11, rules13
from rules11 import setup_screen, TEXT_LAYER, ESC
from rules13 import MPages, WIN_POOLS, WIN_BYTES, battle_state

SHEET, OPTIONS = 0x907A, 0x13CCE

class Stop(Exception): pass

def screen_emu(trace=False):
    """rules13's menu emulator without the two stubs: the character sheet CODE+0x907A and the options screen CODE+0x13CCE run for real"""
    e = Emu(); e.stub_libc()
    st = {'hn': 0, 'saved': {}, 'pg': None, 'keys': [], 'used': [], 'pics': [], 'calls': [], 'fb': 0}
    def gfx(name):
        def f(e, sp):
            a = [e.r32(sp + 4 * i) for i in range(3)]
            if name == 'Text': a = [a[0], bytes(e.uc.mem_read(a[1], a[2] & 0xFFFF)), a[2]]
            if st['pg']: st['pg'].call(name, a)
        return f
    for off, name in rules10.GFX.items(): e.stub(off, name, fn=gfx(name), quiet=True)
    def blt(e, sp):
        a = [e.r32(sp + 4 * i) for i in range(8)]
        if st['pg']: st['pg'].blit(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7])
    e.stub(0x25728, 'blt', fn=blt, quiet=True)
    def take(e, sp):
        if st['pg']:
            st['pics'].append(st['pg'].digest())
            if os.environ.get('RULES16_PROWS'): st.setdefault('prows', []).append(st['pg'].rows())
        if not st['keys']: st['keys'].append(ESC); st['fb'] += 1   # a script that runs out goes on with Esc
        v = st['keys'].pop(0); st['used'].append(v)
        if len(st['used']) > 200: raise Stop('runaway')
        return v
    e.stub(0x22586, 'raw', fn=take, quiet=True)
    e.stub(0x097A2, 'key', fn=take, quiet=True)
    def log(name, n=0):
        def h(e, sp): st['calls'].append([name, [e.r16(sp + 2 * i) for i in range(n)]])
        return h
    e.stub(0x01B2A, 'goto', fn=log('goto', 3), quiet=True)
    e.stub(0x01D0A, 'reenter', fn=log('reenter'), quiet=True)
    e.stub(0x05E28, 'panel1', fn=log('panel1'), quiet=True)
    e.stub(0x06FB8, 'sound', fn=log('sound', 1), quiet=True)
    def save_under(e, sp):
        x0, y0, x1, y1 = (e.r16(sp + 2 + 2 * i) for i in range(4))
        st['hn'] += 1; h = 0x3E0000 + 0x40 * st['hn']
        if st['pg']: st['saved'][h] = st['pg'].save(1 if e.r32(g(-1148)) == rules11.RP1 else 0, x0, y0, x1, y1)
        st['calls'].append(['save', [x0, y0, x1, y1]])
        return h
    def put_back(e, sp):
        h = e.r32(sp + 2)
        if st['pg'] and h in st['saved']: st['pg'].restore(st['saved'].pop(h))
        st['calls'].append(['restore', []])
        return 0
    e.stub(0x2303A, 'save', fn=save_under, quiet=True)
    e.stub(0x231F6, 'restore', fn=put_back, quiet=True)
    e.stub(0x25526, 'availmem', fn=lambda e, sp: 0x80000, quiet=True)
    for off in (0x132E6, 0x06798, 0x22958, 0x22B4A, 0x22B7A, 0x22E3A, 0x23ED2, 0x25470, 0x23EAA, 0x257A8, 0x25842):
        e.stub(off, 'q%x' % off, quiet=True)
    if trace:
        seen = st.setdefault('seen', set())
        from unicorn import UC_HOOK_CODE
        def hk(uc, a, s, d):
            if bytes(uc.mem_read(a, 2)) == b'\x4e\x55': seen.add(a - CODE_BASE)
        e.uc.hook_add(UC_HOOK_CODE, hk, begin=CODE_BASE, end=CODE_BASE + 0x2593C)
    return e, st

def start_cells(seed):
    """the synthetic screen under a sub-screen: an LCG over the seed (the test builds the same cells): about 3 cells in 10 hold a letter in a pen 0..31"""
    x = seed & 0xFFFFFFFF; out = {}
    def nxt():
        nonlocal x; x = (x * 1103515245 + 12345) & 0x7FFFFFFF; return x >> 8
    for pg in (0, 1):
        for r in range(24):
            for c in range(40):
                if nxt() % 10 < 3: out[(pg, r, c)] = (LETTERS[nxt() % 52], nxt() % 32, 0, 1)
    return out

def sheet_keys(rnd, size):
    ks = []
    for _ in range(rnd.randint(0, 6)):
        r = rnd.random()
        if r < .35: ks.append(0x31 + rnd.randrange(max(1, size)) if rnd.random() < .8 else rnd.choice([0x30, 0x39, 0x31 + size]))
        elif r < .55: ks += [rnd.choice([0x56, 0x76]), rnd.choice([ESC, ESC, 0x20, 0x41])]
        elif r < .70: ks.append(rnd.choice([0x51, 0x71]))
        elif r < .80: ks.append(ESC)
        else: ks.append(rnd.choice([0x41, 0x43, 0x45, 0x55, 0x20, 0x0D, rnd.randint(0x20, 0x7A)]))
    return ks + [ESC]

def opts_keys(rnd):
    return [rnd.choice([0x31, 0x32, 0x33, 0x34, 0x31, 0x34, 0x35, 0x30, 0x20, 0x41]) for _ in range(rnd.randint(0, 12))] + [ESC]

def gen_screen(n, rnd, which, trace=False):
    e, st = screen_emu(trace)
    out = []
    for i in range(n):
        seed = rnd.getrandbits(32)
        info = {}
        def setup(e):
            e.reset(); e.heap = 0x400000
            setup_screen(e)
            idxs, me = battle_state(e, rnd)
            for k in idxs:                                                  # the fields the character page prints through tables, in range (rules11 synth_roster)
                a = g(-10814) + 130 * k
                e.w8(a + 0x0B, rnd.choice([0, 0, 1, 2, 3, 4, 5, rnd.randint(1, 5) | 0x80]))
                e.w8(a + 0x0C, rnd.randint(0, 1)); e.w8(a + 0x0D, rnd.randint(0, 2)); e.w8(a + 0x0E, rnd.randint(0, 4))
                e.w8(a + 0x0F, rnd.randint(0, 7)); e.w8(a + 0x6A, rnd.randint(0, 2))
                e.w8(a + 0x26, rnd.choice([0, 0, 0, 1, 2, 4, 0x40, 0x81, 0x82, 0x83, 0xFF, rnd.getrandbits(8)]))
            sl(e, SEED, seed)
            for d in (-31152, -31151): sb(e, d, rnd.choice([0, 1, 1, rnd.getrandbits(8)]))
            sb(e, -31150, rnd.choice([0, 1, 2, 3, rnd.getrandbits(8)])); sb(e, -31149, rnd.choice([0, 4, 9, rnd.randint(0, 12)]))
            for d in (-31313, -31314, -31308, -31312): sb(e, d, rnd.choice([rnd.randint(0, 31), 0x16, 0x12, 1]))
            size = len(idxs)
            if which == 'sheet':
                info['arg'] = rnd.choice([0x51, 0x31 + me, 0x31 + me, 0x31 + rnd.randrange(size)])
                info['keys'] = sheet_keys(rnd, size)
            else:
                info['arg'] = None; info['keys'] = opts_keys(rnd)
            st['keys'] = list(info['keys']); st['used'] = []; st['pics'] = []; st['calls'] = []; st['fb'] = 0
            st['pg'] = MPages(e); st['hn'] = 0; st['saved'] = {}
            # the battle screen under the sheet: page 0 holds the round's picture, page 1 the explore screen (synthetic cells, reproducible from the seed)
            for (pg, r, c), cell in start_cells(seed).items(): st['pg'].cells[pg][r][c] = cell
        R = Rec(e)
        ext = {}
        def go():
            try: return e.call(SHEET if which == 'sheet' else OPTIONS, (info['arg'],) if which == 'sheet' else (), max_insn=30_000_000)
            except Stop as s_: ext['stop'] = str(s_); return 0
            except RuntimeError as x:
                if isinstance(x.__context__, Stop): ext['stop'] = 'runaway'; return 0
                raise
        v = R.run(0, (), setup, call_fn=go)
        keep = lambda a: (DATA_BASE <= a < DATA_BASE + WIN and (a - A4V) not in TEXT_LAYER and not (WIN_POOLS[0] <= a - A4V < WIN_POOLS[1])
                          and (a - A4V) not in WIN_BYTES)
        for k in ('init', 'wpre', 'fin'): v[k] = {a: b for a, b in v[k].items() if keep(int(a))}
        v['wset'] = [a for a in v['wset'] if keep(a)]
        rec = {'seed': seed, 'arg': info['arg'], 'keys': list(st['used']), 'pics': list(st['pics']), 'rows': st['pg'].rows(), 'rows1': st['pg'].rows(1),
               **v, 'calls': list(st['calls']), 'synthetic': True}
        if 'stop' in ext: rec['stop'] = ext['stop']
        if st.get('prows'): rec['prows'] = st.pop('prows')
        out.append(rec)
        st['pg'] = None
    if trace: print(sorted('%05x' % a for a in st['seen']))
    return out

UNITS16 = {'sndinit': gen_init, 'sndplay': gen_play, 'sndretail': lambda n, rnd: gen_play(n, rnd, True),
           'sndtune': gen_tune, 'sndtuneretail': lambda n, rnd: gen_tune(n, rnd, True),
           'bcsheet': lambda n, rnd: gen_screen(n, rnd, 'sheet'), 'bcopts': lambda n, rnd: gen_screen(n, rnd, 'opts')}
rules.UNITS.update(UNITS16)

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'hashes':
        # hashes SRC DST: per retail run only what the port needs to replay it (id, abort, the prior-notes seed index) and the hash of its request stream
        src, dst = sys.argv[2], sys.argv[3]
        V = json.load(open(src))
        rows = [{'i': i, 'id': v.get('id'), 'abort': v['abort'], 'key': next((c[1] for c in v['calls'] if c[0] == 'poll' and c[1]), 0), 'prior': v['prior'], 'base': v['base'], 'wave': v['wave'], 'hash': stream_hash(v['calls']),
                 'n': len(v['calls']), 'ticks': sum(1 for c in v['calls'] if c[0] == 'tick')} for i, v in enumerate(V)]
        with gzip.open(dst, 'wt') as f: json.dump(rows, f)
        print(len(rows), 'hashes')
    elif len(sys.argv) > 1 and sys.argv[1] == 'try':
        import collections, time
        t = time.time()
        r = UNITS16[sys.argv[2]](int(sys.argv[3]), random.Random(5))
        print(time.time() - t, 's')
        for v in r[:3]: print(json.dumps(v['calls'])[:600])
        print(collections.Counter(c[0] for v in r for c in v['calls']))
    else: rules.main()
