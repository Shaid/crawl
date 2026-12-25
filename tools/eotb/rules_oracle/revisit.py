"""Leaving a level and coming back: 65e5:0fd1 packs walls and monsters (the game's own compressor), 65e5:109d unpacks them."""
import gzip, json, os, random
import oracle, monsters
from oracle import poke

BUF, BLOCKS = 0xe800, 0xb894          # the buffer must lie outside the 1024 nine-byte blocks

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    r = random.Random(7000)
    vectors = []
    oracle.STUBS.clear()
    for i in range(8):                    # the packer is slow under emulation: about 9 s each
        emu = monsters.fresh()
        emu.limit = 400000000
        walls = bytearray(4096)
        for _ in range(r.randrange(5, 120)):       # sparse, as a level is: the packed walls must fit 0x4b0 bytes
            walls[r.randrange(4096)] = r.randrange(1, 256)
        mons = bytearray(840)
        for k in range(30):
            mons[28 * k:28 * k + 28] = bytes(r.randrange(256) for _ in range(28))
            mons[28 * k + 2:28 * k + 4] = r.choice([0, r.randrange(1024)]).to_bytes(2, 'little')
        flags = [r.choice([0, 0, 8, 0x40]) for _ in range(1024)]
        store = [poke(0xdcfc, 0x00, 0x90, 0x2e, 0x31), [0x8a82, mons.hex()]]
        store += [poke(BLOCKS + 9 * b, *walls[4 * b:4 * b + 4]) for b in range(1024)]
        emu.run('65e5:0fd1', [BUF, oracle.DS], store)
        kept = bytes(emu.uc.mem_read(oracle.DS * 16 + BUF, 2040))
        # a different level is now in memory: other walls, other monsters, the trigger flags just loaded
        other = bytes(r.randrange(256) for _ in range(840))
        load = [poke(0xdcfc, 0x00, 0x90, 0x2e, 0x31), [0x8a82, other.hex()]]
        load += [poke(BLOCKS + 9 * b, 1, 2, 3, 4, flags[b]) for b in range(1024)]
        emu = monsters.fresh()
        emu.run('65e5:109d', [BUF, oracle.DS], [[BUF, kept.hex()]] + load)
        mem = lambda at, n: bytes(emu.uc.mem_read(oracle.DS * 16 + at, n))
        vectors.append(dict(walls=walls.hex(), monsters=mons.hex(), flags=flags, other=other.hex(),
                            after=b''.join(mem(BLOCKS + 9 * b, 5) for b in range(1024)).hex(), after_monsters=mem(0x8a82, 840).hex()))
    with gzip.GzipFile(os.path.join(here, 'vectors', 'revisit.json.gz'), 'wb', mtime=0) as f:
        f.write(json.dumps(vectors, separators=(',', ':')).encode())
    print('revisit', len(vectors), 'vectors')

if __name__ == '__main__':
    main()
