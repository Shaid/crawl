"""Turning undead: the game's 0x16090 (with 0x18822 and 0x18606) in place,
over made-up fighters. Drawing, text and sound are stubbed.

Writes vectors/turning.json.gz (made-up fighters; the turning table is read by
the test from the user's file and never stored).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/turning.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from ai import RECORDS, RSIZE  # noqa: E402
from spells import Casting  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/turning.json.gz'


class Turning(Casting):
    def turn_case(self):
        g, rnd = self.g, self.r
        v = self.setup()
        actor = v['actor']
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            put = lambda off, value: g.w8(at + off, value)
            if i == actor:
                put(0x10A, rnd.choice([0, 1, 2, 3, 5, 8, 9, 13, 14, 20]))
                put(0x10D, rnd.choice([0, 0, 0, 3, 9, 12]))
                old = rnd.random() < 0.2
                put(0xE6, rnd.choice([1, 3]) if old else 0)
                put(0xE5, rnd.choice([0, 2, 5]))
                put(0x112, rnd.choice([0, 0, 4]) if old else 0)
                put(0x115, rnd.choice([0, 0, 6]) if old else 0)
                com = g.r32(at + 0x192)
                g.w8(com + 0x13, rnd.choice([0] * 9 + [1]))
                c = bytearray.fromhex(f['combat'])
                c[0x13] = g.r(com + 0x13, 1)[0]
                f['combat'] = c.hex()
            else:
                put(0xE9, rnd.choice([0, 1, 1, 2, 3, 5, 8, 12, 13]))
                com = g.r32(at + 0x192)
                g.w8(com + 0x12, 1 if rnd.random() < 0.1 else 0)
                c = bytearray.fromhex(f['combat'])
                c[0x12] = g.r(com + 0x12, 1)[0]
                f['combat'] = c.hex()
            record = bytearray(g.r(at, RSIZE))
            for off in (0xF2, 0x156, 0x182, 0x186, 0x18E, 0x192):
                record[off:off + 4] = bytes(4)
            f['record'] = record.hex()
        g.w32(self.a4(0x2A1A), RECORDS + actor * 0x200)
        self.picks.clear()
        g.calls.clear()
        v['turned'] = g.call(0x16090, ('l', RECORDS + actor * 0x200), count=20_000_000) & 0xFF
        out = self.after(v)
        for f in out['f']:
            rec = bytearray.fromhex(f['after']['record'])
            rec[0xF2:0xF6] = bytes(4)
            f['after']['record'] = rec.hex()
        del out['types']
        return out


def main():
    w = Turning()
    rows = [w.turn_case() for _ in range(700)]
    OUT.write_bytes(gzip.compress(json.dumps({'turns': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'cases,', sum(1 for r in rows if r['turned']), 'turned;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
