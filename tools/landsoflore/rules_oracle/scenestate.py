"""Script functions 146 and 147 (a person's or a shop's screen set up and taken down): what they do to the state that
rules read (the scene bytes 2803:0044 to 0048, the control bits DS:7fd6 and the byte DS:7fdc), against the program on
made-up state. Everything they draw or sound is stood in for.

  <python with unicorn> scenestate.py      -> vectors/scenestate.json.gz
"""
import random
import struct

from oracle import BUF, Emu, emc_args, native_addr, save

rnd = random.Random('lol scene state')
# far calls out of the unit: drawing, the pointer, windows, button records, timers, sound
FAR = ['0bbc:058a', '231c:0048', '231c:0008', '0a21:0a0c', '0ca0:097b', '09aa:0007', '0bbc:070e', '1e74:000f',
       '1ebc:00e7', '1ebc:00fe', '1e59:001d', '0845:0008', '1e9a:000b', '14b3:01fa', '14b3:0122', '0845:04ec',
       '1fd6:000a', '0845:0631', '130a:0784', '2d74:0025', '1ef2:0075', '0845:1430', '2279:025b', '2ceb:002a',
       '2ceb:0020', '0845:08d9', '0845:03d4', '2d2c:0043', '0845:035b', '0638:018b', '2169:062e']
UNIT = 0x6eb5                                   # the overlay unit the two functions live in, as loaded
NEAR = [0x6eb50, 0x6fe10, 0x7001c, 0x70568, 0x70553, 0x6f908, 0x702b1, 0x6fdda]


def main():
    e = Emu()
    out, lost = [], 0
    for n in range(1200):
        e.reset()
        e.unstub()
        for where in FAR:
            e.stub(where, None, 0)
        for at in NEAR:
            e.stub((UNIT, at - UNIT * 16), None, 0)
        k = 146 if n % 2 == 0 else 147
        state = {'window': rnd.getrandbits(16), 'byte7fdc': rnd.getrandbits(8), 'byte81fe': rnd.choice([0, 0, 1]),
                 'scene': [rnd.choice([0, 1]), rnd.choice([0, 0, 1, 2]), rnd.choice([0, 1]), rnd.choice([0, 1]),
                           rnd.getrandbits(8)]}
        e.poke('ds', 0x7fd6, struct.pack('<H', state['window']))
        e.poke('ds', 0x7fdc, bytes([state['byte7fdc']]))
        e.poke('ds', 0x81fe, bytes([state['byte81fe']]))
        e.poke('ds', 0x20d5, struct.pack('<H', rnd.choice([0, 1, 2])))
        e.poke('ds', 0x20fc, bytes(40))                                  # no pictures kept
        e.poke('fs', 0x44, bytes(state['scene']))
        if k == 146:
            args = [rnd.choice([0, 1]), rnd.choice([0, 1]), rnd.choice([0, 1]), rnd.choice([0, 1]),
                    rnd.choice([0, 1, 2, 3]), rnd.choice([0, 1])]
        else:
            args = [rnd.choice([0, 1]), rnd.choice([0, 1]), rnd.choice([0, 1]), rnd.getrandbits(8)]
        emc_args(e, args)
        if e.run(native_addr(k), [0, BUF]) is None:
            lost += 1
            continue
        read = lambda seg, at, size: bytes(e.uc.mem_read((0x3803 if seg == 'fs' else e_ds) * 16 + at, size))
        out.append(dict(u=f'native{k}', a=args, s=state, window=struct.unpack('<H', read('ds', 0x7fd6, 2))[0],
                        byte7fdc=read('ds', 0x7fdc, 1)[0], scene=list(read('fs', 0x44, 5))))
    e.unstub()
    save('scenestate', out, lost)


if __name__ == '__main__':
    from oracle import DS as e_ds
    main()
