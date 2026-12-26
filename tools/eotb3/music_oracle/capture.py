"""The game's music as its own AdLib driver plays it: the user's A32ADLIB.DLL under Unicorn, with STDPATCH.AD and the
XMIDI sequences of EYE.RES, called in the order INTERP.EXE calls it (play_sequence 0x1a1e0: register, ask for and
install each timbre, start; then serve at the driver's own rate). The port writes of every tick go to
build/cache/eotb3/music/<number>.bin (tick u32, register u8, value u8), and `index.json` says where a sequence loops.
Offline tooling only, on the user's files; nothing it writes is committed.

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/music_oracle/capture.py
"""
import base64
import json
import struct
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_INSN
from unicorn.x86_const import UC_X86_INS_IN, UC_X86_INS_OUT, UC_X86_REG_EAX, UC_X86_REG_ESP

import lx

ROOT = Path(__file__).resolve().parents[3]
PACK = ROOT / 'public' / 'assets' / 'eotb3' / 'dosvga' / 'engine' / 'game.json'
OUT = ROOT / 'build' / 'cache' / 'eotb3' / 'music'
HEAP, STACK, SENT, HDRV = 0x100000, 0, 0x70000, 0        # the stack lies low: the pushes use 16 bits of SP
LONGEST = 240       # seconds


class Player:
    def __init__(self):
        self.d = lx.Driver()
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_32)
        for base, size in ((self.d.base, 0x10000), (STACK, 0x10000), (SENT, 0x1000), (HEAP, 0x100000)):
            uc.mem_map(base, size)
        uc.mem_write(self.d.base, bytes(self.d.mem))
        uc.mem_write(SENT, b'\xf4')
        uc.hook_add(UC_HOOK_INSN, self._in, None, 1, 0, UC_X86_INS_IN)
        uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        self.free, self.reg, self.tick, self.writes = HEAP, 0, 0, []

    def _in(self, uc, port, size, _):
        return 0

    def _out(self, uc, port, size, value, _):
        if port == 0x388:
            self.reg = value & 0xff
        elif port == 0x389:
            self.writes.append((self.tick, self.reg, value & 0xff))

    def alloc(self, data):
        at = self.free
        if isinstance(data, int):
            data = bytes(data)
        self.uc.mem_write(at, data)
        self.free = (at + len(data) + 15) & ~15
        return at

    def call(self, number, *args):
        uc, sp = self.uc, STACK + 0xf000
        uc.mem_write(sp, struct.pack('<%dI' % (1 + len(args)), SENT, *[a & 0xffffffff for a in args]))
        uc.reg_write(UC_X86_REG_ESP, sp)
        uc.emu_start(self.d.functions[number], SENT, count=2_000_000)
        return uc.reg_read(UC_X86_REG_EAX)


def timbres(path):
    """{(bank, patch): the timbre's bytes, its length word first}"""
    d, out, i = path.read_bytes(), {}, 0
    while d[i] != 0xff:
        patch, bank, at = d[i], d[i + 1], struct.unpack_from('<I', d, i + 2)[0]
        out[bank, patch] = d[at:at + struct.unpack_from('<H', d, at)[0]]
        i += 6
    return out


def events(seq):
    """(length in ticks, the tick of the endless loop's start and end or None, note-ons) read from the EVNT chunk"""
    i = seq.index(b'EVNT') + 8
    end = i + struct.unpack_from('>I', seq, i - 4)[0]
    t, stack, loop, notes = 0, [], None, 0

    def vlq():
        nonlocal i
        v = 0
        while True:
            b = seq[i]
            i += 1
            v = v << 7 | b & 0x7f
            if b < 0x80:
                return v
    longest = 0
    while i < end:
        b = seq[i]
        i += 1
        if b < 0x80:
            t += b
        elif b == 0xff:
            kind = seq[i]
            i += 1
            n = vlq()
            i += n
            if kind == 0x2f:
                break
        elif b >= 0xf0:
            n = vlq()
            i += n
        elif b >> 4 == 9:
            i += 2
            longest = max(longest, t + vlq())
            notes += 1
        elif b >> 4 in (0xc, 0xd):
            i += 1
        else:
            if b >> 4 == 0xb and seq[i] == 116:
                stack.append((t, seq[i + 1]))
            if b >> 4 == 0xb and seq[i] == 117 and seq[i + 1] >= 64 and stack:
                at, count = stack.pop()
                if count == 0 and loop is None:
                    loop = (at, t)
            i += 2
    return max(t, longest), loop, notes


def capture(seq, bank):
    p = Player()
    p.call(102, HDRV, 0x388, -1, -1, -1)
    size = p.call(153, HDRV)
    if size:
        p.call(154, HDRV, p.alloc(size), size)
    state = p.alloc(p.call(150, HDRV))
    h = p.call(151, HDRV, p.alloc(seq), 0, state, 0)
    if h == 0xffffffff:
        return None
    missing = []
    while True:
        want = p.call(155, HDRV, h)
        if want == 0xffffffff or want & 0xffff == 0xffff:
            break
        key = (want >> 8 & 0xff, want & 0xff)
        if key not in bank:
            missing.append(key)
            break
        p.call(156, HDRV, key[0], key[1], p.alloc(bank[key]))
    rate = 120
    length, loop, notes = events(seq)
    if loop and loop[1] > loop[0]:
        stop = loop[1] + (loop[1] - loop[0])      # once through, and the loop once more: the second pass repeats
    else:
        loop, stop = None, LONGEST * rate
    p.call(170, HDRV, h)
    ended = None
    while p.tick < min(stop, LONGEST * rate):
        p.tick += 1
        p.call(103, HDRV)
        if not loop and ended is None and p.call(174, HDRV, h) != 1:
            ended = p.tick
        if ended is not None and p.tick >= ended + rate:
            break
    return dict(writes=p.writes, ticks=p.tick, rate=rate, loop=[loop[1], p.tick] if loop else None, notes=notes,
                expect=loop[1] if loop else length, ended=ended, missing=missing)


def main():
    pack = json.loads(PACK.read_text())
    res = base64.b64decode(pack['resources'])
    bank = timbres(lx.DATA / 'STDPATCH.AD')
    OUT.mkdir(parents=True, exist_ok=True)
    index, failed = {}, 0
    for number, at, n in pack['index']:
        data = res[at:at + n]
        if data[:4] != b'FORM' or b'XMID' not in data[:64] or b'EVNT' not in data:
            continue
        got = capture(data, bank)
        if got is None:
            failed += 1
            continue
        (OUT / f'{number}.bin').write_bytes(b''.join(struct.pack('<IBB', *w) for w in got.pop('writes')))
        keys, on, attacks = data and (OUT / f'{number}.bin').read_bytes(), {}, 0
        for k in range(0, len(keys), 6):
            _, reg, v = struct.unpack_from('<IBB', keys, k)
            if 0xb0 <= reg <= 0xb8:
                attacks += bool(v & 0x20) and not on.get(reg)
                on[reg] = bool(v & 0x20)
        index[number] = dict(got, attacks=attacks)
    (OUT / 'index.json').write_text(json.dumps(index))
    v = index.values()
    print(len(index), 'sequences,', failed, 'refused;', sum(1 for e in v if e['loop']), 'loop;',
          sum(1 for e in v if e['missing']), 'with a missing timbre;', sum(1 for e in v if not e['loop'] and e['ended'] is None), 'never ended;',
          'key-ons', sum(e['attacks'] for e in v), 'note-ons (one pass)', sum(e['notes'] for e in v), file=sys.stderr)


if __name__ == '__main__':
    main()
