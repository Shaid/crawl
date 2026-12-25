"""What the listed effects do at a moment: the game's 0x1D9B6 alone, in place,
over made-up fighters carrying made-up effects and made-up working values.

Writes vectors/effects.json.gz (the effect tables are the game's code; nothing
of the user's files is stored).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/effects.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from ai import RECORDS, RSIZE, COMBAT, CSIZE  # noqa: E402
from spells import Casting, EFFECTS  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/effects.json.gz'

# the effects whose handlers the port has
FX = [5, 7, 60, 136, 145, 11, 13, 23, 35, 69, 80, 83, 8, 9, 10, 17, 19, 20, 21, 22, 25, 27, 28, 29, 31, 33, 36, 37, 38, 39, 41, 42, 45, 46, 49, 51, 52, 53, 63,
      64, 65, 66, 67, 70, 71, 73, 82, 84, 93, 100, 101, 105, 106, 108, 109, 110, 111, 112, 113, 115, 117, 119, 133, 151, 153]
MOMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]
# name: (offset from A4, bytes)
VALUES = {'roll': (0x23D0, 1), 'save': (0xB4D, 1), 'saveClass': (0xB4C, 1), 'damage': (0x1A42, 1), 'kind': (0x1A41, 1),
          'dice': (0xB4B, 1), 'adding': (0xB36, 1), 'spell': (0xB33, 1), 'area': (0x1A17, 1), 'moves': (0x1A44, 1),
          'strikes': (0x1A3E, 1), 'unseen': (0x1A3F, 1)}


class Moments(Casting):
    # what a second set of effects (effects2.py) needs made up too
    def data_for(self, e, n, default):
        return default

    def dress(self, v, values):
        pass

    def moment_case(self, moment):
        g, rnd = self.g, self.r
        v = self.setup()
        n, actor = len(v['f']), v['actor']
        table = json.loads(json.dumps(MOMENT_LISTS))
        pool = [e for e in FX if e in table[moment]] or FX
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            put = lambda off, value: g.w8(at + off, value)
            put(0x11C, rnd.randrange(9))
            put(0x74, rnd.choice([0, 0, 2, 7]))
            put(0xE5, rnd.choice([0, 0, 1, 3, 4, 5]))
            put(0x19A, rnd.choice([0, 0, 0, 1]))
            rows = []
            for e in pool:
                if rnd.random() < 0.25:
                    rows.append([e, rnd.choice([0, 3]), rnd.choice([rnd.randrange(1, 8), 0x10 + rnd.randrange(1, 8), 0x21])])
            rows = [bytes([e, 0, 0, a, self.data_for(e, n, d), 0, 0, 0, 0, 0]) for e, a, d in rows]
            prev = at + 0xF2
            g.w32(prev, 0)
            for k, row in enumerate(rows):
                a = EFFECTS + i * 0x100 + k * 10
                g.w(a, row)
                g.w32(prev, a)
                prev = a + 6
            f['record'] = bytearray(g.r(at, RSIZE)).hex()
            f['effects'] = [r.hex() for r in rows]
        # the actor's weapon: marks some effects look for
        me = v['f'][actor]
        if me['weapon']:
            w = bytearray.fromhex(me['weapon'])
            w[0x30] = rnd.choice([0, 0x90, 0xFA])
            w[0x33] = rnd.choice([0, 0, 1])
            if rnd.random() < 0.15:
                w[0x2E] = 0x55
            me['weapon'] = w.hex()
            ptr = g.r32(RECORDS + actor * 0x200 + 0x156)
            g.w(ptr, bytes(w))
        whom = rnd.randrange(n)
        values = {'roll': rnd.randrange(1, 21), 'save': rnd.randrange(1, 21), 'saveClass': rnd.randrange(5),
                  'damage': rnd.randrange(1, 120), 'kind': rnd.choice([0, 1, 2, 4, 8, 9, 0x10, 0x11]), 'dice': rnd.randrange(1, 8),
                  'adding': rnd.choice([0, 0x34, 0x37, 0x0b, 0x21]), 'spell': rnd.choice([0, 3, 0x0F, 21, 23, 47, 51]),
                  'area': rnd.choice([0, 0, 1]), 'moves': rnd.randrange(1, 24), 'strikes': rnd.randrange(1, 5), 'unseen': 0}
        self.dress(v, values)
        for name, (off, _) in VALUES.items():
            g.w8(self.a4(off), values[name])
        v.update(moment=moment, whom=whom, values=values)
        g.w32(self.a4(0x2A1A), RECORDS + actor * 0x200)
        self.picks.clear()
        g.calls.clear()
        g.call(0x1D9B6, ('b', moment), ('l', RECORDS + whom * 0x200), count=20_000_000)
        out = self.after(v)
        out['out'] = {name: g.r(self.a4(off), 1)[0] for name, (off, _) in VALUES.items()}
        for i, f in enumerate(out['f']):
            f['after']['effects'] = self.effects_of(i)
            rec = bytearray.fromhex(f['after']['record'])
            rec[0xF2:0xF6] = bytes(4)
            f['after']['record'] = rec.hex()
            before = bytearray.fromhex(f['record'])
            for off in (0xF2, 0x156, 0x182, 0x186, 0x18E, 0x192):
                before[off:off + 4] = bytes(4)
            f['record'] = before.hex()
        return out


MOMENT_LISTS = [[]]
CASES = 1600


def main():
    w = Moments()
    g = w.g
    # which effects each moment asks for, from the port: only to choose what to hand out
    import re
    text = (Path(__file__).resolve().parent.parent / 'combat.ts').read_text()
    block = text[text.index('MOMENT_EFFECTS'):]
    block = block[block.index('= [') + 3:block.index('\n];')]
    for i, row in enumerate(re.findall(r'\[([0-9,]*)\]', block)):
        ids = [int(x) for x in row.split(',') if x]
        if i:
            MOMENT_LISTS.append(ids)
    rows, skipped = [], 0
    usable = [m for m in MOMENTS if m < len(MOMENT_LISTS) and any(e in MOMENT_LISTS[m] for e in FX)]
    for case in range(CASES):
        moment = usable[case % len(usable)]
        try:
            rows.append(w.moment_case(moment))
        except Exception as err:  # noqa: BLE001
            skipped += 1
            print('case', case, moment, err, hex(g.uc.reg_read(__import__('unicorn').m68k_const.UC_M68K_REG_PC)))
            if skipped > 5:
                raise
    OUT.write_bytes(gzip.compress(json.dumps({'moments': rows, 'used': usable}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'cases,', skipped, 'did not return; moments', usable, OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
