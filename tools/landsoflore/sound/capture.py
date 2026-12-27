"""The user's own AdLib driver (ALFX.DRV) under Unicorn, offline: the port writes of one sound of an .ADL file, tick by
tick. Offline tooling for `render.ts` only; the remake never runs the driver. Its input and output are derived from the
user's files and stay in gitignored build/.

  <python with unicorn> capture.py <driver> <jobs.json> <out dir>

jobs.json: [[name, adl file, sound number, seconds, loops, volume?, then?], ...]. `volume` is the loudness the program
asks for (255 when left out; null: it plays the program as it stands, as the closing program does with its score).
`then` is [sound number, tick]: a second sound played at that tick with loudness 0, as the closing program fades its
score (`155b9`, code). Writes each distinct stream of writes once, as
<out>/<hash>.bin (tick u32, register u8, value u8), and <out>/index.json ({rate, sounds: {name: {hash, ticks, channel,
priority, level, loop}}}); a sound number that names no program is left out. With `loops`, a piece that does not end is
looked at for the period of its writes: `loop` is the tick it goes back to, and the stream is cut after one period.

The calls are read from the driver (code, not compared with a running game): far call of its first byte with the
function in BX (flags pushed, it returns with IRET): 3 reset, 4 data (DX:AX), 6 play (AX), 9 / 10 read / set a byte
of a program (AX program, DX which, CX value); far call of byte 3 is one timer tick. A file is 250 words (sound number
to program, FFFF none) and then what function 4 is given. Before playing, the program attenuates a sound by its
loudness (`178d:01ef`): here by the full one, 255. The tick rate is the one the program asks its timer library for.
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_INSN
from unicorn.x86_const import (UC_X86_INS_IN, UC_X86_INS_OUT, UC_X86_REG_AX, UC_X86_REG_BX, UC_X86_REG_CS, UC_X86_REG_CX,
                               UC_X86_REG_DS, UC_X86_REG_DX, UC_X86_REG_ES, UC_X86_REG_IP, UC_X86_REG_SP,
                               UC_X86_REG_SS)

DRIVER, DATA, STACK, SENT = 0x1000, 0x2000, 0x7000, 0x8000     # segments
#: ticks a second: the program registers byte 3 of ALFX.DRV as a timer of this frequency (its driver table)
RATE = 72


class Driver:
    def __init__(self, code, data):
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        uc.mem_write(DRIVER * 16, code)
        uc.mem_write(DATA * 16, data)
        uc.mem_write(SENT * 16, b'\xf4')
        uc.hook_add(UC_HOOK_INSN, lambda *a: 0, None, 1, 0, UC_X86_INS_IN)
        uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        self.reg, self.tick, self.writes = 0, 0, []

    def _out(self, uc, port, size, value, _):
        if port == 0x388:
            self.reg = value & 0xff
        elif port == 0x389:
            self.writes.append((self.tick, self.reg, value & 0xff))

    def play(self, program, volume):
        channel, priority, level = (self.call(0, True, bx=9, ax=program, dx=k) & 0xff for k in (0, 1, 3))
        if volume is not None and channel != 9:
            self.call(0, True, bx=10, ax=program, dx=3, cx=0x3f - (((0x3f - level) * volume >> 8) & 0xff) & 0xff)
            self.call(0, True, bx=10, ax=program, dx=1, cx=priority * volume >> 8)
        self.call(0, True, bx=6, ax=program)
        return channel, priority, level

    def busy(self):
        """any of the ten channel records (their addresses stand at 696h) still has a program to read (+3)"""
        word = lambda at: int.from_bytes(bytes(self.uc.mem_read(DRIVER * 16 + at, 2)), 'little')
        return any(word(word(0x696 + 2 * c) + 3) for c in range(10))

    def call(self, ofs, flags, **regs):
        uc = self.uc
        frame = struct.pack('<HH', 0, SENT) + (struct.pack('<H', 2) if flags else b'')
        sp = 0xf000 - len(frame)
        uc.mem_write(STACK * 16 + sp, frame)
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_DS, DRIVER), (UC_X86_REG_ES, DRIVER),
                     (UC_X86_REG_CS, DRIVER), (UC_X86_REG_IP, ofs)):
            uc.reg_write(r, v)
        for name, v in regs.items():
            uc.reg_write({'ax': UC_X86_REG_AX, 'bx': UC_X86_REG_BX, 'cx': UC_X86_REG_CX, 'dx': UC_X86_REG_DX}[name], v)
        uc.emu_start(DRIVER * 16 + ofs, SENT * 16, count=400000)
        if uc.reg_read(UC_X86_REG_CS) * 16 + uc.reg_read(UC_X86_REG_IP) != SENT * 16:
            raise UcError(0)
        return uc.reg_read(UC_X86_REG_AX)


def period(writes, end):
    """(start, length) in ticks of the loop of a piece that does not end, or None. Looked for in the writes of each
    channel's pitch and key registers by itself, since the driver's fractional tempo moves a note by a tick or two from
    one round to the next: each channel's writes must repeat with a steady spacing over at least two rounds, and every
    channel's round must go into the longest one."""
    found = []
    for channel in range(9):
        seq = [(t, r, v) for t, r, v in writes if t < end and r in (0xa0 + channel, 0xb0 + channel)]
        n = len(seq)
        if n < 4:
            continue
        for p in range(1, n // 2 + 1):
            span = seq[n - 1][0] - seq[n - 1 - p][0]
            i = n - 1 - p
            while (i >= 0 and seq[i][1:] == seq[i + p][1:] and abs(seq[i + p][0] - seq[i][0] - span) <= 3):
                i -= 1
            start = seq[i + 1][0]
            if span and seq[n - 1][0] - start >= max(2 * span, 45 * RATE):
                found.append((start, span))
                break
        else:
            if seq[-1][0] > end - 30 * RATE:     # still sounding and nothing repeats
                return None
    if not found:
        return None
    start, longest = max(s for s, _ in found), max(p for _, p in found)
    for _, p in found:
        rounds = round(longest / p)
        if p > 4 * RATE and abs(longest - rounds * p) > max(4, longest // 100):
            return None
    return (start, longest) if longest >= 2 * RATE and start + longest <= end else None


def main():
    code = Path(sys.argv[1]).read_bytes()
    jobs = json.loads(Path(sys.argv[2]).read_text())
    out = Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    index, failed, files = {}, [], {}
    for name, path, number, seconds, loops, *more in jobs:
        volume = more[0] if more else 255
        then = more[1] if len(more) > 1 else None
        file = files.get(path) or files.setdefault(path, Path(path).read_bytes())
        program = struct.unpack_from('<H', file, 2 * number)[0]
        if program == 0xffff:
            continue
        program &= 0xff
        d = Driver(code, file[500:])
        try:
            d.call(0, True, bx=3)
            d.call(0, True, bx=4, ax=0, dx=DATA)
            channel, priority, level = d.play(program, volume)
            for d.tick in range(int(seconds * RATE)):
                if then and d.tick == then[1]:
                    d.play(struct.unpack_from('<H', file, 2 * then[0])[0] & 0xff, 0)
                d.call(3, False)
                if d.tick > 8 and not d.busy():
                    break
        except UcError:
            failed.append(name)
            continue
        end, loop = d.tick + 1, None
        if loops and d.busy():
            found = period(d.writes, end)
            if found:
                loop, end = found[0], found[0] + found[1]
        data = b''.join(struct.pack('<IBB', t, r, v) for t, r, v in d.writes if t < end)
        key = hashlib.sha1(data + struct.pack('<II', end, -1 & 0xffffffff if loop is None else loop)).hexdigest()[:12]
        (out / f'{key}.bin').write_bytes(data)
        index[name] = dict(hash=key, ticks=end, channel=channel, priority=priority, level=0x3f - (level & 0x3f), loop=loop,
                           cut=bool(loops and loop is None and d.busy()))
    (out / 'index.json').write_text(json.dumps(dict(rate=RATE, sounds=index)))
    print(f'captured {len(index)} sounds, {len(failed)} failed {failed[:5]}')


if __name__ == '__main__':
    main()
