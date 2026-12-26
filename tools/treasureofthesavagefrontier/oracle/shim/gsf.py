"""Gateway's harness interface over Treasures' executable, so that Gateway's
oracles run unchanged: routine addresses, jump-table entries and A4 offsets are
translated by the map match.py writes. What the map does not hold raises
`Unmapped`, never a guess."""
import collections
import importlib.util
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
import tsf  # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A0  # noqa: E402

_spec = importlib.util.spec_from_file_location('gsf_real', ROOT / 'tools/gatewaytothesavagefrontier/oracle/gsf.py')
real = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(real)
SYN, STOP, STACK_TOP, BASE = real.SYN, real.STOP, real.STACK_TOP, real.BASE


class Unmapped(Exception):
    pass


def _best(votes):
    return {k: c.most_common(1)[0][0] for k, c in votes.items()}


def _maps():
    m = json.loads((ROOT / 'build/tsf/match.json').read_text())
    a4, routines, direct = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter), {}
    for k, e in m['routines'].items():
        if e['score'] >= 0.7:
            direct[int(k)] = e['to']
        for g, t in e['a4']:
            a4[g][t] += 1
        for g, t in e['calls']:
            if g is not None and t is not None:
                routines[g][t] += 1
    inside = {int(k): v for k, v in m['inside'].items()}
    return _best(a4), {**inside, **_best(routines), **direct}, {int(k): v for k, v in m['gsf_jt'].items()}


A4MAP, ROUTINES, GSF_JT = _maps()


def routine(a):
    if a in ROUTINES:
        return ROUTINES[a]
    raise Unmapped(f'routine {a:#x}')


def a4_offset(off):
    if off in A4MAP:
        return A4MAP[off]
    # a jump-table entry: by its routine
    if off in GSF_JT:
        want = routine(GSF_JT[off])
        for k, v in G_TSF_STUBS.items():
            if v == want:
                return k
    # a table in the data hunk: the same bytes, found once
    g_at, data = 0x7FFE - off, GSF_HUNKS[1][1]
    if 0 <= g_at < len(data) - 16 and len(set(data[g_at:g_at + 16])) > 4:
        hit = bytes(TSF_DATA[0]).find(bytes(data[g_at:g_at + 16]))
        if hit >= 0 and bytes(TSF_DATA[0]).find(bytes(data[g_at:g_at + 16]), hit + 1) < 0:
            return 0x7FFE - hit
    # a variable no matched code names: between two that moved by the same distance, it moved by that too
    below = max((k for k in A4MAP if k < off), default=None)
    above = min((k for k in A4MAP if k > off), default=None)
    if below is not None and above is not None and A4MAP[below] - below == A4MAP[above] - above and above - below <= 0x40:
        return off + A4MAP[below] - below
    raise Unmapped(f'a4 offset -{off:#x}')


class A4(int):
    def __sub__(self, off):
        # a large number is an address being turned into a displacement, not an offset
        return int(self) - (a4_offset(off) if off < 0x10000 else off)


G_TSF_STUBS = {}
GSF_HUNKS = real.load_hunks()
TSF_DATA = []


class Gsf(real.Gsf):
    def __init__(self):
        hunks, stubs, d = tsf.load()
        G_TSF_STUBS.update(stubs)
        data = hunks[d]
        TSF_DATA[:] = [data[1]]
        for o in range(0, len(data[1]) - 5, 2):
            if data[1][o:o + 2] == b'\x4e\xf9':
                G_TSF_STUBS.setdefault(0x7FFE - o, int.from_bytes(data[1][o + 2:o + 6], 'big'))
        end = max(a + len(h) for a, h in hunks)
        self.hunks = [hunks[0], data, hunks[d + 1]]
        self.a4 = A4(data[0] + 0x7FFE)
        self.uc = uc = real.Uc(real.UC_ARCH_M68K, real.UC_MODE_BIG_ENDIAN)
        uc.ctl_set_cpu_model(real.UC_CPU_M68K_M68000)
        uc.mem_map(BASE, (end - BASE + 0xFFFF) & ~0xFFFF)
        for a, h in hunks:
            if h:
                uc.mem_write(a, bytes(h))
        uc.mem_map(STACK_TOP - 0x10000, 0x10000)
        uc.mem_map(STOP & ~0xFFF, 0x1000)
        uc.mem_map(SYN, 0x40000)
        self.stubs = {}
        self.calls = []
        self.flipped = set()

    def r16(self, a):
        # an oracle reading a call's displacement out of Gateway's code means that call: give it Gateway's word
        for lo, h in GSF_HUNKS:
            if lo == BASE and BASE <= a < lo + len(h):
                return int.from_bytes(h[a - lo:a - lo + 2], 'big')
        return super().r16(a)

    def flip(self, at):
        """Null control: turn every short BEQ / BNE in a routine's first 600 bytes about."""
        self.flipped.add(at)
        for a in range(at, at + 600, 2):
            op, disp = self.r(a, 2)
            if op in (0x66, 0x67) and disp not in (0, 0xFF):
                self.w8(a, op ^ 1)

    def jt(self, off):
        if off in GSF_JT:
            return routine(GSF_JT[off])
        raise Unmapped(f'jump-table entry -{off:#x}')

    def stub_at(self, target, name, args='', ret=0):
        # `jt` hands out Treasures addresses already
        if target not in set(ROUTINES.values()) or target in ROUTINES:
            target = routine(target)
        super().stub_at(target, name, args, ret)

    def call(self, addr, *args, count=200000):
        to = routine(addr)
        if os.environ.get('TSF_NULL') and to not in self.flipped:
            self.flip(to)
        try:
            return super().call(to, *args, count=count)
        except Exception as e:
            pc = self.uc.reg_read(real.UC_M68K_REG_PC)
            a0 = self.uc.reg_read(UC_M68K_REG_A0)
            raise RuntimeError(f'{e} in {addr:#x}>{to:#x} at {pc:#x} a0 {a0:#x}') from e
