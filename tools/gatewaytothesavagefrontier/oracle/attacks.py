"""Whole attacks (0x1888C) by characters and monsters who carry effects: every
effect moment, the effect handlers, helplessness and the dropping of
invisibility run as the game's code. Made-up fighters only; writes
vectors/attacks.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/attacks.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from effects import EFFECTS, FX, MOMENT_LISTS, RECORDS, RSIZE, VALUES  # noqa: E402
import effects2  # noqa: E402
from gsf import SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/attacks.json.gz'
ATTACK, OUTP = 0x1888C, SYN + 0x39000
# the moments an attack raises, by the port's reading of them: only to choose what to hand out
AT = (2, 3, 4, 5, 10, 11, 12, 13, 16)


class Attacks(effects2.Second):
    def attack_case(self):
        g, rnd = self.g, self.r
        v = self.setup()
        n, actor = len(v['f']), v['actor']
        target = rnd.choice([i for i in range(n) if i != actor])
        helpless = list(g.r(self.a4(0x5F3F) + 1, 4))
        pool = sorted({e for m in AT for e in MOMENT_LISTS[m] if e in FX or e in effects2.FX})
        values = {name: 0 for name in VALUES}
        self.dress(v, values)
        # the one struck is the one aimed at
        g.w32(g.r32(RECORDS + actor * 0x200 + 0x192) + 0xC, RECORDS + target * 0x200)
        v['f'][actor]['target'] = target + 1
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            put = lambda off, value: g.w8(at + off, value)
            put(0x11C, rnd.randrange(9))
            put(0xE5, rnd.choice([0, 0, 1, 3, 4, 5]))
            if i == actor:
                put(0x1A1, rnd.choice([1, 1, 2, 4]))
                put(0x1A2, rnd.choice([0, 0, 1]))
            if i == target:
                put(0x19A, rnd.choice([0, 0, 0, 1]))
                put(0x19B, 1)
            ids = [e for e in pool if rnd.random() < (0.09 if i in (actor, target) else 0.03)]
            if rnd.random() < 0.15:
                ids.append(0x19)
            if i == target and rnd.random() < 0.06:
                ids.append(rnd.choice(helpless))
            rows = [bytes([e, 0, 0, rnd.choice([0, 3]), self.data_for(e, n, rnd.choice([rnd.randrange(1, 8), 0x10 + rnd.randrange(1, 8), 0x21])), 0, 0, 0, 0, 0]) for e in ids]
            prev = at + 0xF2
            g.w32(prev, 0)
            for k, row in enumerate(rows):
                a = EFFECTS + i * 0x100 + k * 10
                g.w(a, row)
                g.w32(prev, a)
                prev = a + 6
            f['record'] = bytearray(g.r(at, RSIZE)).hex()
            f['effects'] = [r.hex() for r in rows]
        me = v['f'][actor]
        if me['weapon']:
            w = bytearray.fromhex(me['weapon'])
            w[0x30] = rnd.choice([0, 0x90, 0xFA])
            w[0x33] = rnd.choice([0, 0, 1])
            me['weapon'] = w.hex()
            g.w(g.r32(RECORDS + actor * 0x200 + 0x156), bytes(w))
        behind = rnd.choice([0, 0, 0, 1])
        for name, (off, _) in VALUES.items():
            g.w8(self.a4(off), 0)
        area = g.r32(self.a4(0x2A26))
        g.w16(area + 0x4D03 * 2, 0)
        for off in (0xB36, 0x1A17, 0x1A42, 0xB4E):
            g.w(self.a4(off), bytes(2))
        v.update(target=target, behind=behind)
        g.w32(self.a4(0x2A1A), RECORDS + actor * 0x200)
        g.w32(OUTP, 0)
        self.picks.clear()
        g.calls.clear()
        g.call(ATTACK, ('l', RECORDS + actor * 0x200), ('l', RECORDS + target * 0x200), ('b', behind), ('l', OUTP), ('l', 0), count=20_000_000)
        out = self.after(v)
        out['over'] = g.r(OUTP, 1)[0]
        out['fled'] = int.from_bytes(g.r(g.r32(self.a4(0x2A26)) + 0x4D03 * 2, 2), 'big')
        for i, f in enumerate(out['f']):
            f['after']['effects'] = self.effects_of(i)
            rec = bytearray.fromhex(f['after']['record'])
            rec[0xF2:0xF6] = bytes(4)
            f['after']['record'] = rec.hex()
            rec = bytearray.fromhex(f['after']['record'])
            rec[0x15E:0x162] = bytes(4)
            f['after']['record'] = rec.hex()
            before = bytearray.fromhex(f['record'])
            for off in (0xF2, 0x156, 0x15E, 0x182, 0x186, 0x18E, 0x192):
                before[off:off + 4] = bytes(4)
            f['record'] = before.hex()
        return out


def main():
    import re
    text = (Path(__file__).resolve().parent.parent / 'combat.ts').read_text()
    block = text[text.index('MOMENT_EFFECTS'):]
    block = block[block.index('= [') + 3:block.index('\n];')]
    for i, row in enumerate(re.findall(r'\[([0-9,]*)\]', block)):
        if i:
            MOMENT_LISTS.append([int(x) for x in row.split(',') if x])
    w = Attacks()
    rows, skipped = [], 0
    for case in range(1200):
        try:
            rows.append(w.attack_case())
        except Exception as err:  # noqa: BLE001
            skipped += 1
            print('case', case, err, hex(w.g.uc.reg_read(__import__('unicorn').m68k_const.UC_M68K_REG_PC)))
            if skipped > 5:
                raise
    OUT.write_bytes(gzip.compress(json.dumps({'attacks': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'attacks,', skipped, 'did not return;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
