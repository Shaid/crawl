"""The effects monsters work with their attacks (holds, gazes, acid, disease and
the like): the game's 0x1D9B6 on made-up fighters, as effects.py. Writes
vectors/effects2.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/effects2.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import effects  # noqa: E402
from effects import RECORDS, VALUES  # noqa: E402
from gsf import SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/effects2.json.gz'
FX = [18, 26, 34, 50, 54, 56, 57, 58, 79, 81, 89, 94, 96, 97, 99, 103, 116, 121, 125, 134, 139, 144, 148, 149, 150, 152, 154, 155, 156,
      157, 158, 159]
HOLDS = (139, 144, 150, 156)
VALUES.update({'saved': (0xB4E, 1), 'moving': (0x1A43, 1), 'flag32': (0xB32, 1)})
ARMOUR = SYN + 0x3A000


class Second(effects.Moments):
    def data_for(self, e, n, default):
        return 1 + default % n if e in HOLDS else default

    def dress(self, v, values):
        g, rnd = self.g, self.r
        values['saved'] = rnd.randrange(2)
        values['flag32'] = rnd.choice([0, 0, 1])
        values['moving'] = rnd.choice([0, 0, 1])
        if rnd.random() < 0.5:
            values['strikes'] = 2
        if rnd.random() < 0.4:
            values['roll'] = rnd.choice([18, 19, 20, 100])
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            put = lambda off, value: g.w8(at + off, value)
            put(0x14F, rnd.choice([0, 2, 4, 8, 14]))
            put(0x11B, rnd.choice([0, 1, 2, 3, 10]))
            put(0x19, rnd.randrange(3, 23))
            put(0x10E, rnd.choice([0, 1, 5, 9]))
            put(0x11, rnd.choice([3, 4, 9, 16]))
            if rnd.random() < 0.5:
                put(0x1A9, rnd.randrange(1, 25))
            arm = bytearray(0x42)
            arm[0x30] = rnd.choice([0, 0x89, 0x90])
            g.w(ARMOUR + i * 0x80, bytes(arm))
            g.w32(at + 0x15E, ARMOUR + i * 0x80 if rnd.random() < 0.7 else 0)
            f['armour'] = bytes(arm).hex() if g.r32(at + 0x15E) else None
            f['record'] = bytearray(g.r(at, 0x1B2)).hex()
            # a blow has somebody aimed at
            n = len(v['f'])
            j = (i + 1 + rnd.randrange(n - 1)) % n
            g.w32(g.r32(at + 0x192) + 0xC, RECORDS + j * 0x200)
            f['target'] = j + 1
        area = g.r32(self.a4(0x2A26))
        g.w16(area + 0x4D03 * 2, 0)

    def moment_case(self, moment):
        out = super().moment_case(moment)
        area = self.g.r32(self.a4(0x2A26))
        out['fled'] = int.from_bytes(self.g.r(area + 0x4D03 * 2, 2), 'big')
        for f in out['f']:
            for key in ('record',):
                r = bytearray.fromhex(f[key])
                r[0x15E:0x162] = bytes(4)
                f[key] = r.hex()
            r = bytearray.fromhex(f['after']['record'])
            r[0x15E:0x162] = bytes(4)
            f['after']['record'] = r.hex()
        return out


def main():
    effects.FX[:] = FX
    effects.OUT = OUT
    effects.CASES = 1300
    effects.Moments = Second
    effects.MOMENTS = list(range(1, 22))
    effects.main()


if __name__ == '__main__':
    main()
