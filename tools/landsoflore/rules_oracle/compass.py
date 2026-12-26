"""The compass drawer and needle swing of unit `2cda` (+0x1e6d, +0x1fcb) on made-up state and a made-up needle table;
the shape drawer and the mouse hide / show are stubs. A shape pointer is a made-up marker: offset = picture number + 1.

  <python with unicorn> compass.py            -> vectors/compass.json.gz
"""
import gzip
import json
import random
import struct

from oracle import HERE, Emu, unit

rnd = random.Random('lol compass')
DRAW, SWING = unit(0x2cda, 0x1e6d), unit(0x2cda, 0x1fcb)


def main():
    e = Emu()
    ds = lambda at: struct.unpack('<H', e.uc.mem_read(__import__('oracle').DS * 16 + at, 2))[0]

    def shape(emu, a):
        # page, pointer (offset, segment), x, y, window, flags
        emu.calls_log.append([a[1] - 1, a[3], a[4], a[6] & 3, bool(a[6] & 0x300)])

    e.stub('1fd6:000a', None, 7, shape)
    e.stub('1ebc:0111', None, 4, None)
    e.stub('1ebc:01ec', None, 0, None)
    out, lost = [], 0
    for k in range(3000):
        e.reset()
        table = [[rnd.randrange(9), rnd.randrange(-20, 21) & 0xffff, rnd.randrange(-20, 21) & 0xffff, rnd.randrange(4)] for _ in range(32)]
        e.uc.mem_write(__import__('oracle').SEGS['z'] * 16 + 0x104, b''.join(struct.pack('<4H', *r) for r in table))
        e.uc.mem_write(__import__('oracle').SEGS['fs'] * 16 + 0xa6, b''.join(struct.pack('<HH', i + 1, 0x7000) for i in range(64)))
        facing = rnd.randrange(4)
        angle = rnd.choice([0xffff, facing * 64, rnd.randrange(256), (facing * 64 + rnd.randrange(-6, 7)) & 255])
        state = {
            'flags': rnd.choice([0x4000, 0x4000, 0x4000, 0x6000, 0x2000, 0]), 'window': rnd.choice([0, 0, 0, 0, 3, 4]), 'facing': facing,
            'now': rnd.randrange(100, 100000), 'language': rnd.randrange(3), 'angle': angle,
            'shown': rnd.choice([0xffff, rnd.randrange(32), ((angle + 4) >> 3) & 31 if angle != 0xffff else facing * 8]),
            'speed': rnd.choice([0, 0, rnd.randrange(-24, 25), rnd.randrange(-60, 61)]) & 0xffff,
        }
        state['due'] = state['now'] + rnd.choice([-20, -3, -1, 0, 3, 50])
        d = __import__('oracle').DS * 16
        for at, v in ((0x806a, state['flags']), (0x7fd6, state['window']), (0x7fdf, facing), (0x7fe1, angle), (0x6d5, state['shown']),
                      (0x6d7, state['speed']), (0x3649, rnd.choice([0, 2]))):
            e.uc.mem_write(d + at, struct.pack('<H', v))
        e.uc.mem_write(d + 0x384c, struct.pack('<I', state['now']))
        e.uc.mem_write(d + 0x6d9, struct.pack('<I', state['due']))
        e.uc.mem_write(d + 0x20db, bytes([state['language']]))
        e.uc.mem_write(d + 0x7fdd, bytes(1))
        swing = k % 3 != 0
        e.calls_log = []
        if e.run(SWING if swing else DRAW, []) is None:
            lost += 1
            continue
        out.append({'swing': swing, 'state': state, 'table': table, 'ops': e.calls_log,
                    'after': {'angle': ds(0x7fe1), 'shown': ds(0x6d5), 'speed': ds(0x6d7), 'due': struct.unpack('<I', e.uc.mem_read(d + 0x6d9, 4))[0]}})
    path = HERE / 'vectors' / 'compass.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print(f'{len(out)} cases, {lost} without verdict, {path.stat().st_size} bytes, {sum(bool(v["ops"]) for v in out)} drew')


if __name__ == '__main__':
    main()
