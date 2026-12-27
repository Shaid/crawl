"""The camp (`2d7a:0020`) run whole on made-up parties, against `camp.ts`. The monsters' turns, the player's input,
the poison's bite and the clock are stubs whose effects are recorded; the healing and the faces are the program's.

  <python with unicorn> camp.py      -> vectors/camp.json.gz

Stub audit: what is stubbed draws, sounds, speaks or is compared elsewhere (the monsters' turn in turns.py, the
harm in turns.py); the message stubs take the string's number.
"""
import hashlib
import random
import struct
import sys

from oracle import DS, SEGS, Emu, X, save

rnd = random.Random('lol camp')
RECORDS = 0x362d


def addr_of(spec):
    s, o = (int(v, 16) for v in spec.split(':'))
    return X.resolve(s + X.load, o)


def main():
    e = Emu()
    fs = SEGS['fs'] * 16
    log, ticks = [], [0]
    mode = {}

    def peek(o):
        return struct.unpack('<H', e.uc.mem_read(fs + o, 2))[0]

    def poke_live(o, v, n=2):
        e.uc.mem_write(fs + o, (v & (1 << 8 * n) - 1).to_bytes(n, 'little'))

    def turn(emu, a):
        half = a[0]
        woke = rnd.random() < mode['wake']
        struck = rnd.randrange(4) if woke and rnd.random() < 0.7 else -1
        log.append(['turn', half, woke, struck])
        if woke:
            emu.uc.mem_write(DS * 16 + 0x20d3, b'\x01\x00')
        if struck >= 0:
            poke_live(RECORDS + 0x82 * struck + 0x42, rnd.randrange(1, 9))

    def clock(emu, a):
        log.append(['clock', ticks[0]])

    def advance(emu, a):
        ticks[0] += mode['pace']
        emu.uc.mem_write(DS * 16 + 0x384c, struct.pack('<I', ticks[0]))

    def stirred(emu, a):
        advance(emu, a)          # the clock moves once a pass, where the program looks at the input
        hit = rnd.random() < mode['stir']
        log.append(['stirred', hit, ticks[0]])
        return int(hit)

    def poison(emu, a):
        m = a[0]
        o = RECORDS + 0x82 * m
        hp = peek(o + 0x39) - 1
        poke_live(o + 0x39, hp)
        dies = hp == 0
        if dies:
            poke_live(o, peek(o) | 8)
        log.append(['poison', m, dies])

    e.uc.reg_write  # (the emulator is ready)
    e.stub('0bbc:000a', None, 1, turn)
    e.stub('0bbc:004a', None, 1, lambda emu, a: log.append(['doors']))
    e.stub('0bbc:040b', None, 1, lambda emu, a: log.append(['portraits']))
    e.stub('2169:060c', None, 0, stirred)
    e.stub('2169:0790', None, 0, lambda emu, a: 1)
    e.stub('2169:0945', None, 1, None)
    e.stub('163d:0004', None, 0, None)
    e.stub('070c:07f5', None, 5, poison)
    e.stub('067a:0401', None, 2, lambda emu, a: log.append(['cry', a[0]]))
    e.stub('0845:06f8', None, 1, lambda emu, a: a[0])
    e.stub('0845:01c4', None, 3, lambda emu, a: log.append(['message', a[1]]))
    e.stub('09aa:0007', None, 2, None)
    e.stub('0a21:022b', None, 1, None)
    e.stub('0a21:05ce', None, 0, None)
    for where, n in (('1ebc:00e7', 0), ('1ebc:00fe', 0), ('1e59:001d', 5), ('0845:08aa', 0), ('0845:15d9', 1),
                     ('0845:090f', 1)):
        e.stub(where, None, n, None)
    e.stub(addr_of('2d22:0034'), None, 2, None)

    out, lost, seen = [], 0, {}
    for k in range(int(sys.argv[1]) if len(sys.argv) > 1 else 300):
        e.reset()
        log.clear()
        ticks[0] = rnd.randrange(100, 100000)
        mode.update(wake=rnd.choice([0, 0, 0.0005, 0.003, 0.05]), stir=rnd.choice([0, 0, 0, 0.01, 0.1]), pace=rnd.choice([1, 1, 2, 5]))
        here = rnd.choice([1, 1, 2, 3, 4])
        calm = rnd.random() < 0.12          # nobody short of anything
        for m in range(4):
            r = bytearray(0x82)
            flags = 0
            if m < here:
                flags = 1 | rnd.choice([0, 0, 0, 0, 8, 0x80, 0x80, 4, 0x100])
            struct.pack_into('<H', r, 0, flags)
            most, magic = rnd.choice([1, 8, 20, 45, 90]), rnd.choice([1, 5, 30, 40, 90])
            struct.pack_into('<HH', r, 0x39, most if calm or rnd.random() < 0.2 else rnd.randrange(1 if flags & 0x80 else 0, most + 1), most)
            struct.pack_into('<HH', r, 0x3d, magic if calm or rnd.random() < 0.5 else rnd.randrange(0, magic + 1), magic)
            r[0x12] = rnd.randrange(1, 90)
            struct.pack_into('<H', r, 0x42, rnd.choice([0, 0, 0, 3]))
            e.poke('fs', RECORDS + 0x82 * m, r)
        e.poke('ds', 0x1f3a, [rnd.choice([0, 1])])
        # marks on some squares, and made-up wall tables, for what resting does to them (`2d1b:0be7`)
        marked = rnd.sample(range(1024), 24)
        for wall in range(8):
            e.poke('ds', 0x53be + wall, [rnd.choice([0, 0, 0, 1])])
            e.poke('ds', 0x536e + wall, [rnd.choice([0, 0, 0, 1])])
        for b in range(1024):
            e.uc.mem_write(DS * 16 + 0x8203 + 10 * b + 9, b'\0')
        for b in marked:
            e.poke('ds', 0x8203 + 10 * b, [rnd.randrange(8) for _ in range(4)])
            e.poke('ds', 0x8203 + 10 * b + 9, [rnd.choice([0, 0x10, 0x10, 0x10, 0x40, 0x80, 0x90, 0x50, 0xc0, 0x21])])
        e.poke('ds', 0x20d3, struct.pack('<H', rnd.getrandbits(1)))
        e.poke('ds', 0x7fd6, struct.pack('<H', rnd.choice([0, 2, 4])))
        e.poke('ds', 0x384c, struct.pack('<I', ticks[0]))
        e.poke('ds', 0x4d66, struct.pack('<H', 0))
        start = ticks[0]
        r = e.run(addr_of('2d7a:0020'), [], count=3000000)
        if r is None:
            lost += 1
            continue
        for c in log:
            seen[c[0]] = seen.get(c[0], 0) + 1
        wakes, stirs, deaths, calls, t = [], [], [], 0, 0
        for c in log:
            if c[0] == 'turn':
                if c[2]:
                    wakes.append([calls, c[3]])
                calls += 1
            elif c[0] == 'stirred':
                if c[1]:
                    stirs.append(t)
                t += 1
            elif c[0] == 'poison' and c[2]:
                deaths.append(c[1])
        text = ';'.join(' '.join(str(int(v)) if isinstance(v, bool) else str(v) for v in (c[:2] if c[0] == 'turn' else c[:2] if c[0] == 'stirred' else c)) for c in log if c[0] != 'stirred')
        paces = [c[2] for c in log if c[0] == 'stirred']
        steps = [b - a for a, b in zip([start] + paces, paces)]
        runs = []
        for d in steps:
            if runs and runs[-1][0] == d:
                runs[-1][1] += 1
            else:
                runs.append([d, 1])
        out.append(dict(wakes=wakes, stirs=stirs, passes=runs, sha=hashlib.sha1(text.encode()).hexdigest(), i=[p for p in e.inputs if p[0] != 'buf'],
                        w=[['fs', RECORDS, bytes(e.uc.mem_read(fs + RECORDS, 4 * 0x82)).hex()],
                              ['ds', 0x20d3, bytes(e.uc.mem_read(DS * 16 + 0x20d3, 2)).hex()],
                              ['ds', 0x7fd6, bytes(e.uc.mem_read(DS * 16 + 0x7fd6, 2)).hex()],
                              *[['ds', 0x8203 + 10 * b + 9, bytes(e.uc.mem_read(DS * 16 + 0x8203 + 10 * b + 9, 1)).hex()] for b in marked]],
                        start=start))
    save('camp', out, lost)
    print('calls', seen)
    print('woken', sum(1 for v in out if v['wakes']), 'stirred', sum(1 for v in out if v['stirs']), 'passes',
          sum(n for v in out for _, n in v['passes']))

main()
