"""The program's sound rules on made-up state: loudness from a block (`067a:02f5`), the request (`067a:0417`), the four
digital voices (`16cf:01c8`, `16cf:0ae2`), the index search of a spoken line (`154c:040d`), who speaks
(`130a:03cd`) and the rate the driver's timer is asked for (`2e13:031b`, printed, not a vector).

  <python with unicorn> soundreq.py              -> vectors/soundreq.json.gz

Drawing, file and library calls are stubs. The effect table (segment 26a4) is overwritten with made-up entries. The
direction table of `1afa:0010` is the program's code; no byte of it or of any other of the user's files is kept."""
import random
import struct

from unicorn import UC_HOOK_CODE, UC_HOOK_INSN
from unicorn.x86_const import UC_X86_INS_OUT, UC_X86_REG_SI

from oracle import BUF, DS, X, Emu, addr, save, unit

rnd = random.Random('lol sound')
TABLES = (0x26a4 + X.load) * 16
STEPS, BLOCKS, FLAGS = 0x1e9a, 0x8203, 0x531e


def word(e, at, v):
    e.uc.mem_write(DS * 16 + at, struct.pack('<H', v & 0xffff))


def get(e, at):
    return struct.unpack('<H', e.uc.mem_read(DS * 16 + at, 2))[0]


def loud(e, out):
    lost, said = 0, []
    e.stub('067a:0401', None, 2)
    e.stub('067a:0417', None, 3, lambda emu, a: said.append(a[:2]))
    for _ in range(400):
        e.reset()
        said.clear()
        party = rnd.randrange(1024)
        x, y = (party & 31) + rnd.randrange(-9, 10) if rnd.random() < .8 else rnd.randrange(32), (party >> 5) + rnd.randrange(-9, 10)
        block = (y % 32) * 32 + x % 32 or 1
        steps = [-32, -31, 1, 33, 32, 31, -1, -33]                  # the neighbours of a square in a 32-wide grid
        for i, s in enumerate(steps):
            word(e, STEPS + 2 * i, s)
        walls, flags, marked = {}, [rnd.choice([0, 0, 1, 1, 2, 3]) for _ in range(8)], []
        e.uc.mem_write(DS * 16 + FLAGS, bytes(flags))
        near = {(party + dx + 32 * dy) & 0x3ff for dx in range(-4, 5) for dy in range(-4, 5)}
        for b in sorted(near):
            side2 = rnd.choice([0, 0, rnd.randrange(8)])
            mark = 0x10 if rnd.random() < .05 else 0
            e.uc.mem_write(DS * 16 + BLOCKS + 10 * b, bytes([0, 0, side2, 0]))
            e.uc.mem_write(DS * 16 + BLOCKS + 10 * b + 9, bytes([mark]))
            if side2 or mark:
                walls[b] = [side2, mark]
        ident, stored, volume = rnd.randrange(1, 250), rnd.choice([0, rnd.randrange(1, 250)]), rnd.randrange(241)
        for at, v in ((0x7fda, 1), (0x7fb6, 1), (0x3745, 1), (0x7fd0, party), (0x1e96, stored), (0x1e98, volume)):
            word(e, at, v)
        if e.run('067a:02f5', [ident, block]) is None:
            lost += 1
            continue
        now = [get(e, 0x1e96), get(e, 0x1e98)]
        out.append(dict(u='loud', i=[party, block, ident, stored, volume], flags=flags, walls=walls,
                        r=None if not now[0] else now[1], id=now[0], played=list(said)))
    e.unstub()
    return lost


def requests(e, out):
    lost, log = 0, {}
    answer = {}
    e.stub('16cf:01c8', None, 1, lambda emu, a: log.__setitem__('asked', a[0]) or answer['free'])
    e.stub('067a:0649', None, 1, lambda emu, a: answer['loaded'] and (BUF * 0x10000 + 0x100))
    e.stub('15a7:02b6', None, 2)
    e.stub('16cf:0022', None, 4, lambda emu, a: log.__setitem__('sample', [a[2], a[3]]) or 0)
    e.stub('17d6:0019', None, 2, lambda emu, a: log.__setitem__('fm', [a[0], a[1]]) or 0)
    for _ in range(400):
        e.reset()
        log.clear()
        ident = rnd.choice([rnd.randrange(2, 250), 0xa8])
        volume = rnd.choice([0xff, 240, rnd.randrange(256)])
        priority = rnd.choice([rnd.randrange(1, 130), rnd.randrange(1, 130), 0, -rnd.randrange(1, 130)])
        setting = rnd.choice([0, 50, 100, rnd.randrange(101)])
        answer = dict(free=rnd.choice([0, 1, 1]), loaded=rnd.choice([0, 1, 1]))
        e.uc.mem_write(TABLES + 0x9e2 + 4 * ident, struct.pack('<hh', 1, priority))
        for at, v in ((0x7fda, 1), (0x3745, 1), (0x1eaa, rnd.randrange(250))):
            word(e, at, v)
        e.uc.mem_write(DS * 16 + 0x8200, bytes([setting]))
        if e.run('067a:0417', [ident, volume, 0]) is None:
            lost += 1
            continue
        out.append(dict(u='request', i=[ident, volume, priority, setting, answer['free'], answer['loaded']],
                        asked=log.get('asked'), sample=log.get('sample'), fm=log.get('fm')))
    e.unstub()
    return lost


def voices(e, out):
    lost = 0
    for _ in range(300):
        e.reset()
        state = [rnd.choice([None, rnd.randrange(8), rnd.randrange(8)]) for _ in range(4)]
        if rnd.random() < .7:
            state = [v if v is not None else rnd.randrange(8) for v in state]
        p = rnd.randrange(8)
        word(e, 0x2990, 0)
        word(e, 0x2a6f, 1)
        for i, v in enumerate(state):
            word(e, 0x29b9 + 0x28 * i, 0 if v is None else 1)
            word(e, 0x29b1 + 0x28 * i, 0 if v is None else v)
        yes = e.run('16cf:01c8', [p])
        chosen = []
        cs, ip = addr('16cf:0b3c')

        def pick(uc, a, size, ud):
            chosen.append(uc.reg_read(UC_X86_REG_SI))
            uc.emu_stop()

        h = e.uc.hook_add(UC_HOOK_CODE, pick, begin=cs * 16 + ip, end=cs * 16 + ip)
        e.run('16cf:0ae2', [0x100, BUF, p, 0x80])
        e.uc.hook_del(h)
        if yes is None or not chosen:
            lost += 1
            continue
        out.append(dict(u='voice', i=[state, p], r=yes, slot=(chosen[0] ^ 0x8000) - 0x8000))
    return lost


def lines(e, out):
    lost = 0
    for _ in range(400):
        e.reset()
        items, ident = [], rnd.randrange(3)
        for _ in range(rnd.randrange(1, 12)):
            ident += rnd.randrange(1, 3)
            for ch in sorted(rnd.sample([ord(c) for c in 'ABLMT_'], rnd.choice([1, 1, 2, 3]))):
                items += [[ident, ch, part] for part in range(rnd.choice([1, 1, 2, 3]))]
        dummy = struct.pack('<HBBI', 0, 0, 0, 0)
        raw = struct.pack('<HH', 0, len(items) + 2) + dummy + b''.join(
            struct.pack('<HBBI', i, ch, part, 100 * k) for k, (i, ch, part) in enumerate(items)) + struct.pack('<HBBI', 0xffff, 0, 0, 0)
        e.uc.mem_write(BUF * 16, raw)
        word(e, 0x2af8, BUF)                    # the pointer helper leaves offsets in this segment as they are
        for at in (0xabc2, 0xabc6):
            word(e, at, 0)
            word(e, at + 2, BUF)
        asked = rnd.choice([rnd.choice(items)[0], rnd.choice(items)[0], rnd.randrange(ident + 2)])
        speaker = rnd.choice([ord(c) for c in 'ABLMT'] + [0, rnd.choice(items)[1]])
        ax = e.run('154c:040d', [0xf000, BUF, asked, speaker])
        if ax is None:
            lost += 1
            continue
        out.append(dict(u='line', i=[asked, speaker], list=items, r=(ax - 4) // 8 - 1 if ax else None))
    return lost


def speakers(e, out):
    lost, log = 0, []
    e.stub('154c:01d3', None, 3, lambda emu, a: log.append([a[0], a[1]]) or 0)
    e.stub('130a:0784', None, 0)
    e.stub('130a:0605', None, 0)
    e.stub('0000:0a6a', None, 0)
    e.stub('2d74:0025', None, 0, lambda emu, a: 3)
    records = 0x2803 + X.load
    for _ in range(400):
        e.reset()
        log.clear()
        members = []
        for m in range(4):
            active, who = rnd.choice([1, 1, 0]), rnd.choice([-9, -1, 2, 3, 4, 6])
            members.append([active, who])
            at = records * 16 + 0x362d + 0x82 * m
            e.uc.mem_write(at, struct.pack('<H', active))
            e.uc.mem_write(at + 0xe, struct.pack('<h', who))
        current = rnd.randrange(4)
        speaker = rnd.choice([0, 1, 2, 3, 4, 6, 8, 9, -1])
        e.uc.mem_write(DS * 16 + 0x7fe3, bytes([current]))
        e.uc.mem_write(DS * 16 + 0x81fe, b'\0')
        e.uc.mem_write(BUF * 16 + 0x200, b'made up\0')
        e.uc.mem_write(BUF * 16 + 0x300, struct.pack('<HHH', 0, 0, 77))
        word(e, 0x4bf8, -1)
        ax = e.run('130a:03cd', [speaker, 0, 1, 0x200, BUF, 0, 0, 0x300, BUF, 0])
        if ax is None:
            lost += 1
            continue
        out.append(dict(u='speaker', i=[speaker, current], members=members, r=ax,
                        said=None if not log else (log[0][1] ^ 0x8000) - 0x8000, line=None if not log else log[0][0]))
    e.unstub()
    return lost


def timer(e):
    """the PIT divisor the program's timer library writes for a timer of 72 a second (read by hand, not a vector)"""
    e.reset()
    ports = []
    h = e.uc.hook_add(UC_HOOK_INSN, lambda uc, port, size, value, ud: ports.append((port, value & 0xff)), None, 1, 0, UC_X86_INS_OUT)
    e.uc.mem_write(DS * 16 + 0x2cf8, bytes(0x200))
    handle = 0
    ran = e.run(unit(0x2e13, 0x31b), [handle, 72, 0])
    e.uc.hook_del(h)
    low, high = [v for p, v in ports if p == 0x40][-2:] if len(ports) >= 3 else (0, 0)
    d = low | high << 8
    print(f'timer of 72: ran {ran is not None}, divisor {d}, {1193182 / d if d else 0:.3f} a second')


def main():
    e = Emu()
    out, lost = [], 0
    for part in (loud, requests, voices, lines, speakers):
        n, miss = len(out), part(e, out)
        lost += miss
        print(f'{part.__name__}: {len(out) - n} vectors, {miss} without verdict')
    timer(e)
    save('soundreq', out, lost)


main()
