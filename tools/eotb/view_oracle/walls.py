"""Unicorn oracle for the wall compositor of the retail DOS `EOB.EXE` -> vectors for tools/eotb/renderer.ts.

The routine is overlay unit 679a, offset 0x44b (block, direction): it clears a 22 x 15 tile map at DS:ADB0, copies the
view map's backdrop into a second map behind it (mirrored on odd parity), then copies the wall runs of the 18 visible
blocks over the first. The vectors use a made-up view map and made-up walls, wall tables and door bits.

Eye of the Beholder II's `START.EXE` holds the same compositor (unit 6000 routine 4ba) with 10-byte block records and
other addresses, and without the two level-dependent wall numbers.

  PY=../../mm2/rules_oracle/.venv/bin/python
  $PY walls.py [CASES]       -> vectors/walls.json.gz (EOB.EXE) and vectors/walls2.json.gz (START.EXE)
"""
import gzip, json, os, random, struct, sys
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
from unicorn.x86_const import *

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'rules_oracle'))
from exe import Exe

STACK, SENTSEG, VMPSEG, VMP_WORDS = 0x9000, 0x9800, 0x8000, 2916
# addresses: the compositor's unit segment and offset, block records and their size, the two tile maps, and the data
# segment's view map pointer, direction, level (none in the second game), wall view types and wall flags
GAMES = {
    'walls': dict(exe=None, unit=0x679a, ofs=0x44b, blocks=0xb894, record=9, map=0xadb0,
                  vmp=0xf43e, dir=0xfbcc, level=0xfbc8, types=0x1879, flags=0x194b),
    'walls2': dict(exe=os.path.join(HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga', 'START.EXE'), unit=0x6000,
                   ofs=0x4ba, blocks=0xa360, record=10, map=0x987e,
                   vmp=0xe4ce, dir=0x6dd4, level=None, types=0x2178, flags=0x2268),
}


class Oracle:
    def __init__(self, game):
        self.game = game
        self.x = x = Exe(game['exe']) if game['exe'] else Exe()
        self.ds = struct.unpack_from('<H', x.image, 1)[0]
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in x.blocks():
            uc.mem_write(base, b)

    def poke(self, ofs, data):
        self.uc.mem_write(self.ds * 16 + ofs, bytes(data))

    def run(self, case, vmp):
        uc, g = self.uc, self.game
        uc.mem_write(VMPSEG * 16, struct.pack('<%dH' % len(vmp), *vmp))
        self.poke(g['vmp'], struct.pack('<HH', 0, VMPSEG))
        self.poke(g['dir'], struct.pack('<H', case['dir']))
        if g['level'] is not None:
            self.poke(g['level'], struct.pack('<H', case['level']))
        self.poke(g['types'], case['wallVmp'])
        self.poke(g['flags'], [8 if d else 0 for d in case['door']])
        self.poke(g['blocks'], bytes(g['record'] * 1024))
        for b, walls in case['blocks'].items():
            self.poke(g['blocks'] + g['record'] * int(b), walls)
        self.poke(g['map'], bytes([0xee]) * 1320)
        sp = 0xfff0
        frame = struct.pack('<4H', 0, SENTSEG, case['block'], case['dir'])
        sp -= len(frame)
        uc.mem_write(STACK * 16 + sp, frame)
        for reg, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_CS, g['unit']),
                       (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, v)
        uc.emu_start(g['unit'] * 16 + g['ofs'], SENTSEG * 16, count=5_000_000)
        assert uc.reg_read(UC_X86_REG_CS) == SENTSEG, 'routine did not return'
        return list(struct.unpack('<660H', uc.mem_read(self.ds * 16 + g['map'], 1320)))


def make_case(rng):
    walls = 40
    # 0 = no wall; 23 and 24 are the two the routine treats by level
    pick = lambda: rng.choice([0, 0, 0, 23, 24] + [rng.randrange(1, walls)] * 7)
    # wall 1 keeps view type 1, as in the game: the routine asks for the backdrop as "wall 1, 330 words before its run"
    wall_vmp = [0, 1] + [rng.choice([0, 1, 2, 3, 4, 5, 6]) for _ in range(68)]
    door = [False] + [rng.random() < 0.3 for _ in range(69)]
    # far enough from the edges that no visible block wraps
    x, y = rng.randrange(3, 29), rng.randrange(3, 29)
    blocks = {str((y + dy) * 32 + x + dx): [pick() for _ in range(4)]
              for dx in range(-3, 4) for dy in range(-3, 4)}
    return {'block': y * 32 + x, 'dir': rng.randrange(4), 'level': rng.randrange(1, 13),
            'wallVmp': wall_vmp, 'door': door, 'blocks': blocks}


def main(count):
    for name, game in GAMES.items():
        rng = random.Random(679)
        vmp = [0 if rng.random() < 0.15 else rng.randrange(1, 0x4000) | rng.choice([0, 0, 0x4000]) | rng.choice([0, 0x8000])
               for _ in range(VMP_WORDS)]
        oracle, cases = Oracle(game), []
        for _ in range(count):
            case = make_case(rng)
            case['map'] = oracle.run(case, vmp)
            cases.append(case)
        path = os.path.join(HERE, 'vectors', f'{name}.json.gz')
        with gzip.GzipFile(path, 'wb', mtime=0) as f:
            f.write(json.dumps({'vmp': vmp, 'cases': cases}, separators=(',', ':')).encode())
        print(f'{name}: {count} cases -> {os.path.getsize(path)} bytes')


if __name__ == '__main__':
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 200)
