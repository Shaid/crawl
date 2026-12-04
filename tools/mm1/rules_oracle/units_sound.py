"""MM1 PC-speaker sound (`mm1-remake-sound`, game-rules section 14): the game's own player run tick by tick under Unicorn.

The player (code, mm.lst):
  dosound 0x1AD6 (AX = sound): nothing when the mute byte CS:0x1879 is set; when the playing flag CS:0x1878 is set, sound 9 is dropped, any other waits,
      polling `mykbhit` 0x306, until the flag clears (then `int 1Ch`) or a key comes (the new sound is dropped); then `Sound_` 0x187A.
  noises 0x1AB3 (AL): AL 3 = sound 6 three times, else sound (AL xor 3) + 5.
  Sound_ 0x187A: cli; AX > 9 (signed) does nothing; else the word pointer CS:0x1876 = table[AX] (CS:0x154E), flag CS:0x1878 = 1, counter CS:0x1874 = 1; sti.
  the timer interrupt 0x18ED (installed on INT 8 by `setint_` 0x18A0): when the WORD at CS:0x1878 is 1 (flag set, mute clear) it counts the counter down;
      at 0 it reads (duration, divisor) pairs: duration 0 ends the sound (speaker off, flag 0) except at CS:0x16AE, where it starts again at CS:0x1572
      (the title tune loops); divisor 0 is a rest (speaker off), else PIT channel 2 mode 3 (0x43 <- 0xB6, 0x42 <- lo, hi) and the speaker on (0x61 |= 3).
      It always ends by jumping (retf) to the old INT 8 vector CS:0x154A:0x154C.
  Noteoff_ 0x197B: speaker off (0x61 &= 0xFC).

A vector: `dosound` (or `noises`) called with AX, then the victory wait loop 0xA1C1 (`cmp byte cs:[1878], 0 / jne`) until the flag clears (stop 0xA1C9)
or a tick limit. The timer is modelled the same way in the interpreter (x86.ts `X86Timer`): a clock that advances `ci` per instruction executed and `cp`
per `mykbhit` poll (the stub); when it reaches the next tick (phase + k * period), IF is set and no tick is in service, the tick is delivered before the next
instruction (push flags, CS, IP; IF cleared; IP = 0x18ED). The old INT 8 vector is the image's own 0000:0000, where an `iret` stands for the BIOS handler
(EOI: the tick is no longer in service). Port 0x61 reads return a latch of the last value written (start value `p61`).

Recorded: the footprint (init / wpre / fin / wset over both phases), registers, the stub calls, every port write [port, value, tick (-1 outside the
handler), instructions so far], the port reads, the `int`s, the ticks delivered and why the run stopped. Synthetic tables (written over CS:0x154E..0x1873)
are committed whole; runs on the game's own tables go to generated/ only and are committed as hashes (`sndretail`).
"""
import hashlib, json
from unicorn import *
from unicorn.x86_const import *
from common import unit
from emu import Emu, CS_BASE, DS_BASE, CS_SEG, DS_SEG, SENT, SP0, TRACK_END

HANDLER, DOSOUND, NOISES, WAITLOOP, WAITEND = 0x18ED, 0x1AD6, 0x1AB3, 0xA1C1, 0xA1C9
TABLE, REGION0, REGION1, LOOPAT = 0x154E, 0x1562, 0x1874, 0x16AE
# the old INT 8 vector the vectors install at CS:0x154A (segment) / 0x154C (offset): 1000:FFE0 stands for the BIOS handler (no instruction runs there:
# the hook does its EOI + iret). A far return to another segment is avoided: Unicorn 2.1 loses the CS base on a `retf` that changes CS while a memory hook
# is installed (seen here: the fetch goes to 0000:<old ip>).
BIOS8, RETF = 0xFFE0, 0x197A


class SndEmu(Emu):
    def __init__(self):
        super().__init__()
        self.uc.hook_add(UC_HOOK_INSN, self._in, None, 1, 0, UC_X86_INS_IN)
        self.uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        self.uc.hook_add(UC_HOOK_INTR, self._intr)
        self.t = None

    def _in(self, uc, port, size, ud):
        t = self.t
        t['reads'].append(port)
        return t['p61'] if port == 0x61 else 0xff

    def _out(self, uc, port, size, val, ud):
        t = self.t
        if port == 0x61: t['p61'] = val & 0xff
        t['ports'].append([port, val & 0xff, t['cur'], t['steps']])

    def _intr(self, uc, n, ud):
        self.t['ints'].append(n)

    def _code_hook(self, uc, addr, size, ud):
        t = self.t
        ip = addr - CS_BASE
        if ip == RETF:
            # the handler's `retf` to the old INT 8 vector, done here (Unicorn 2.1 mis-executes this far return while a memory hook is installed: CS
            # gets a stray value and the fetch faults). Counted as one executed instruction; the target 1000:FFE0 is the BIOS handler: EOI, then iret.
            fl = uc.reg_read(UC_X86_REG_EFLAGS)
            if t['clock'] >= t['next'] and (fl & 0x200) and not t['insvc']: raise RuntimeError('tick at retf')
            t['steps'] += 1; t['clock'] += t['ci']
            sp = uc.reg_read(UC_X86_REG_SP)
            st = [int.from_bytes(uc.mem_read(DS_BASE + ((sp + 2 * i) & 0xffff), 2), 'little') for i in range(5)]
            if (st[1], st[0]) != (CS_SEG, BIOS8): raise RuntimeError('old INT 8 vector %04x:%04x' % (st[1], st[0]))
            uc.reg_write(UC_X86_REG_SP, (sp + 10) & 0xffff)
            uc.reg_write(UC_X86_REG_EFLAGS, (fl & ~0xffff) | st[4] | 2)
            uc.reg_write(UC_X86_REG_IP, st[2])
            t['insvc'] = False; t['cur'] = -1
            return
        if ip in self.stops:
            if self.enter_ip == ip:
                self.enter_ip = None
            else:
                self.stopped_at = ip; uc.emu_stop(); return
        s = self.stubs.get(ip)
        if s is not None:
            name, fn, args = s
            self.log.append((name, args(self) if args else []))
            if fn: fn(self)
            sp = uc.reg_read(UC_X86_REG_SP)
            ret = int.from_bytes(uc.mem_read(DS_BASE + sp, 2), 'little')
            uc.reg_write(UC_X86_REG_SP, (sp + 2) & 0xffff)
            uc.reg_write(UC_X86_REG_IP, ret)
            return
        fl = uc.reg_read(UC_X86_REG_EFLAGS)
        if t['clock'] >= t['next'] and (fl & 0x200) and not t['insvc']:
            if t['k'] >= t['limit']:
                self.stopped_at = -2; uc.emu_stop(); return
            sp = uc.reg_read(UC_X86_REG_SP)
            for v in (fl & 0xffff, CS_SEG, ip):
                sp = (sp - 2) & 0xffff
                uc.mem_write(DS_BASE + sp, v.to_bytes(2, 'little'))
            uc.reg_write(UC_X86_REG_SP, sp)
            uc.reg_write(UC_X86_REG_EFLAGS, fl & ~0x300)
            uc.reg_write(UC_X86_REG_IP, HANDLER)
            t['insvc'] = True; t['cur'] = t['k']; t['k'] += 1; t['next'] += t['period']
            return
        t['steps'] += 1; t['clock'] += t['ci']

    def call_if(self, ip, regs=None, stop=None, max_insn=20_000_000):
        """Emu.call with IF set (the game runs with interrupts on) and a tick-limit stop (-2)"""
        uc = self.uc
        for k in self.REGS: uc.reg_write(self.REGS[k], 0)
        for k, v in (regs or {}).items(): uc.reg_write(self.REGS[k], v & 0xffff)
        uc.reg_write(UC_X86_REG_EFLAGS, 0x202)
        uc.reg_write(UC_X86_REG_CS, CS_SEG)
        for r in (UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS): uc.reg_write(r, DS_SEG)
        sp = SP0 - 4
        uc.mem_write(DS_BASE + sp, SENT.to_bytes(2, 'little') * 2)
        uc.reg_write(UC_X86_REG_SP, sp)
        self.stops = {stop} if stop is not None else set()
        self.stopped_at = None
        uc.emu_start(CS_BASE + ip, CS_BASE + SENT, count=max_insn)
        ipn = uc.reg_read(UC_X86_REG_IP)
        if self.stopped_at is None and ipn != SENT: raise RuntimeError('did not stop (ip=%04x)' % ipn)
        return self.stopped_at if self.stopped_at is not None else -1


def record(e, setup, a):
    """phase 1: the entry (dosound / noises) with AX; phase 2: the wait loop 0xA1C1 until 0xA1C9 (flag clear) or the tick limit"""
    uc = e.uc
    e.reset_state(); e.log.clear()
    e.t = dict(clock=0, next=a['phase'], period=a['period'], ci=a['ci'], k=0, limit=a['limit'], insvc=False, cur=-1, steps=0,
               p61=a['p61'], ports=[], reads=[], ints=[])
    setup(e)
    init, wpre, written = {}, {}, set()
    def key(x):
        if DS_BASE <= x < DS_BASE + TRACK_END: return x - DS_BASE
        if CS_BASE <= x < CS_BASE + 0x10000: return 0x10000 + x - CS_BASE
        return None
    def rd(u, acc, addr, size, value, ud):
        for x in range(addr, addr + size):
            k = key(x)
            if k is not None and k not in written and k not in init: init[k] = u.mem_read(x, 1)[0]
    def wr(u, acc, addr, size, value, ud):
        for x in range(addr, addr + size):
            k = key(x)
            if k is not None and k not in written: written.add(k); wpre[k] = u.mem_read(x, 1)[0]
    h1 = uc.hook_add(UC_HOOK_MEM_READ, rd); h2 = uc.hook_add(UC_HOOK_MEM_WRITE, wr)
    try:
        s1 = e.call_if(a['entry'], {'ax': a['ax']})
        out1 = {k: uc.reg_read(v) for k, v in Emu.REGS.items() if k != 'sp'}
        s2 = e.call_if(WAITLOOP, {}, stop=WAITEND) if s1 == -1 else s1
    finally:
        uc.hook_del(h1); uc.hook_del(h2)
    def cur(k): return uc.mem_read((DS_BASE + k) if k < 0x10000 else (CS_BASE + k - 0x10000), 1)[0]
    fin = {k: cur(k) for k in written}
    t = e.t
    return {
        'args': a,
        'init': {str(x): v for x, v in sorted(init.items())},
        'wpre': {str(x): wpre[x] for x in sorted(written) if x not in init},
        'fin': {str(x): fin[x] for x in sorted(written) if fin[x] != wpre[x]},
        'wset': sorted(x for x in written if fin[x] == wpre[x]),
        'out': {**{k: out1[k] for k in ('ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp')}, 'stop1': s1, 'stop': s2},
        'calls': [[n, list(x)] for n, x in e.log],
        'ports': t['ports'], 'reads': t['reads'], 'ints': t['ints'], 'ticks': t['k'], 'steps': t['steps'], 'p61': t['p61'], 'insvc': t['insvc'],
    }


def kbstub(e, script):
    """`mykbhit` 0x306: the next answer of the script (0 = no key, 0xFF = key), each poll costs `cp` on the clock"""
    q = list(script)
    def fn(e):
        e.t['clock'] += e.t['cp']
        v = q.pop(0) if q else 0
        uc = e.uc; uc.reg_write(UC_X86_REG_AX, (uc.reg_read(UC_X86_REG_AX) & 0xff00) | v)
    e.stub(0x306, 'mykbhit', fn)


def w16(e, a, v): e.uc.mem_write(CS_BASE + a, (v & 0xffff).to_bytes(2, 'little'))


def synth_tables(r):
    """ten synthetic tables in CS:0x1562..0x1873 (and their pointers at CS:0x154E): (duration, divisor) pairs, duration 0 ends one.
    Sometimes a table's terminator lands on CS:0x16AE (the loop point) so the handler's restart at CS:0x1572 is reached."""
    words = {}
    p = REGION0
    ptrs = []
    loop_one = r.random() < 0.35
    for n in range(10):
        ptrs.append(p)
        cnt = r.choice([0, 1, 1, 2, 3, 4, 6, 9, r.randint(1, 14)])
        if loop_one and n == 0: cnt = (LOOPAT - p) // 4      # table 0 ends exactly at the loop point, as the game's title tune does
        for _ in range(cnt):
            if p + 6 > REGION1: break
            words[p] = r.choice([1, 1, 2, 2, 3, 4, 6, 8, r.randint(1, 40)])
            words[p + 2] = 0 if r.random() < 0.2 else r.choice([r.randint(1, 0xffff), r.randint(0x100, 0x2000)])
            p += 4
        if p + 2 > REGION1: p = REGION1 - 2
        words[p] = 0; p += 2
        if p >= REGION1 - 2: p = REGION0 + 2 * r.randint(0, 40)
    return ptrs, words


def params(r, retail):
    period = r.choice([200, 300, 500]) if retail else r.choice([120, 200, 333, 500, 800, r.randint(60, 1500)])
    return dict(period=period, phase=r.randint(1, period), ci=r.choice([1, 1, 2, 3]), cp=r.choice([0, 5, 40, 150, r.randint(0, period)]),
                limit=r.choice([40, 120, 400]) if not retail else 700, p61=r.getrandbits(8))


def make(r, retail):
    a = params(r, retail)
    noise = r.random() < 0.3
    a['entry'] = NOISES if noise else DOSOUND
    a['ax'] = ((r.getrandbits(8) << 8) | r.choice([0, 1, 2, 3, 7, r.randint(0, 9)])) if noise else r.choice(list(range(10)) + [10, 11])
    # the state at the call: idle, or a sound playing (pointer, counter, flag), the mute byte (V) on or off
    playing = r.random() < 0.45
    a['mute'] = r.choice([0, 0, 0, 0, 1, r.getrandbits(8)])
    a['flag'] = 1 if playing else 0
    a['counter'] = r.randint(1, 6) if playing else r.getrandbits(16)
    a['sel'] = r.randint(0, 9)
    a['kb'] = [0] * r.randint(0, 400) + [r.choice([0x80, 0xff, 0x9b])] if r.random() < 0.3 else []
    if not retail:
        ptrs, words = synth_tables(r)
        a['ptrs'] = ptrs; a['words'] = sorted(words.items())
    return a


def setup_for(a):
    def setup(e):
        if 'ptrs' in a:
            e.uc.mem_write(CS_BASE + REGION0, bytes(REGION1 - REGION0))
            for i, p in enumerate(a['ptrs']): w16(e, TABLE + 2 * i, p)
            for p, v in a['words']: w16(e, p, v)
        e.t['cp'] = a['cp']
        w16(e, 0x154A, CS_SEG); w16(e, 0x154C, BIOS8)
        e.uc.mem_write(CS_BASE + 0x1878, bytes([a['flag'], a['mute'] & 0xff]))
        w16(e, 0x1874, a['counter'])
        # a playing sound points somewhere in a table: the start of a random one (its first pair is read after the counter runs out)
        if a['flag']:
            tb = int.from_bytes(e.uc.mem_read(CS_BASE + TABLE + 2 * a['sel'], 2), 'little')
            w16(e, 0x1876, tb)
        kbstub(e, a['kb'])
    return setup


@unit('sound')
def gen_sound(n, rnd):
    e = SndEmu(); out = []
    for i in range(n):
        a = make(rnd, False)
        v = record(e, setup_for(a), a)
        if i < 6: v['keep'] = True
        out.append(v)
    return out


def canon(v):
    """the hashed part of a retail run: ports, reads, ints, calls, the final bytes, registers, stops, ticks"""
    return json.dumps([v['ports'], v['reads'], v['ints'], v['calls'], v['fin'], v['wset'], v['out'], v['ticks'], v['steps'], v['p61']], separators=(',', ':'))


@unit('sndretail')
def gen_sndretail(n, rnd):
    """the game's own ten tables: every sound and every noise from idle, then random states. generated/ keeps the full vectors; the committed
    subset (`subset --hash`) keeps args + a SHA-1 of `canon`"""
    e = SndEmu(); out = []
    fixed = [(DOSOUND, s) for s in range(12)] + [(NOISES, s) for s in range(10)]
    for i in range(n):
        a = make(rnd, True)
        if i < len(fixed):
            a['entry'], a['ax'] = fixed[i]; a['flag'] = 0; a['mute'] = 0; a['kb'] = []
        v = record(e, setup_for(a), a)
        v['hash'] = hashlib.sha1(canon(v).encode()).hexdigest()
        out.append(v)
    return out
