"""The computer's turn: the game's own 0x14050 -> 0x174A2 on made-up fights,
every routine below it left in place except drawing, text, sound, delays,
effects and the weapon choice 0x1660A. The weapon
choice is replaced by dropping the weapon. Writes vectors/ai.json.gz (made-up
values only; the game's tile tables are read by the test from the user's file
and never stored).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/ai.py

`--trace` also writes the game's lines and reach lists for debugging.
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/ai.json.gz'

RSIZE, CSIZE, ISIZE = 0x1B2, 0x18, 0x42
RECORDS, COMBAT, ITEMS, PARTY, AREA, FIELD, SCRATCH = SYN, SYN + 0x4000, SYN + 0x6000, SYN + 0x10000, SYN + 0x20000, SYN + 0x2C000, SYN + 0x30000
W, H = 50, 25
NTYPES = 128
KINDS = [1, 7, 8, 0x23, 0x26, 0x2F, 0x30, 0x61, 0x64]
# ground: open floor mostly; the others are ground tile numbers the game uses
FLOOR = [0x17] * 14 + [0x1A, 0x1B, 0x17, 0x17]
BLOCKS = [1, 3, 4, 5, 8, 0xA, 0xE, 0x10]


class World:
    def __init__(self, player=False):
        g = self.g = Gsf()
        if not player:
            g.stub_at(0x13DFC, 'q')
        self.r = random.Random(7)
        self.picks, self.events = [], []
        self.helpless, self.effects = set(), {}
        # the numbers the sound call 0x3B82E is asked for, in order
        self.sounds = []
        g.stub_at(0x3B82E, 'sound', 'w', ret=lambda: self.sounds.append(g.calls.pop()[1]) or 0)

        def hail():
            # 0x2A3BC, a message with its burst over a fighter: it asks for sound 4
            # (flag set) or 3, in a fight
            _, _who, flag = g.calls.pop()
            if g.r(self.a4(0x29D6), 1)[0] == 5:
                self.sounds.append(4 if flag >> 8 else 3)
            return 0

        g.stub_at(0x2A3BC, 'hail', 'lw', ret=hail)

        def pick():
            _, n = g.calls.pop()
            v = self.r.randrange(n) if n > 1 else 0
            self.picks.append([n, v])
            return v

        g.stub_at(0x46FA2, 'pick', 'w', ret=pick)

        def moment():
            _, ident, rec = g.calls.pop()
            if ident > 1:
                self.events.append(['moment', ident, self.who(rec)])
            return 0

        g.stub_at(0x1D9B6, 'moment', 'bl', ret=moment)
        g.stub_at(0x292BC, 'helpless', 'l', ret=lambda: 1 if self.who(g.calls.pop()[1]) in self.helpless else 0)

        def effect():
            _, rec, ident, _out = g.calls.pop()
            return 1 if ident in self.effects.get(self.who(rec), ()) else 0

        g.stub_at(0x2A564, 'effect', 'lbl', ret=effect)

        def choose():
            _, rec = g.calls.pop()
            self.events.append(['weapon', self.who(rec)])
            # the game would pick another weapon here; ours is to drop it
            g.w32(rec + 0x156, 0)
            return 0

        g.stub_at(0x1660A, 'choose', 'l', ret=choose)

        def drop():
            g.calls.pop()
            self.events.append(['drop'])
            return 0

        g.stub_at(0x299EA, 'drop', 'll', ret=drop)

        def alloc():
            _, out, _n = g.calls.pop()
            g.w32(out, SCRATCH)
            return 0

        g.stub_at(0x38F5E, 'alloc', 'lw', ret=alloc)
        for at in (0x169B6, 0x1EAC4, 0x1EA2C, 0x1E2C4, 0x299B0, 0x29300, 0x395AE, 0x29B22, 0x29C26, 0x29C9E, 0x29AFA,
                   0x2BF46, 0x2BF02, 0x2BE1A, 0x2BD48, 0x29BEE, 0x34B70, 0x4DE20, 0x4DD96, 0x41AEC, 0x41EFE, 0x41C9C,
                   0x407F6, 0x40A2A, 0x2B564, 0x2B544, 0x2BBC6, 0x2BC86, 0x29D5E, 0x29D46, 0x29D52, 0x29CA2, 0x29CFA,
                   0x2910E, 0x2C202, 0x1E42C, 0x2A5A4 + 0x100000, 0x5247A, 0x51DC6, 0x39000, 0x29620, 0x4E74E, 0x39286):
            if at < 0x100000:
                g.stub_at(at, 'q')

    def a4(self, off):
        return self.g.a4 - off

    def who(self, ptr):
        return (ptr - RECORDS) // 0x200

    def record(self, side, actor):
        r, rnd = bytearray(RSIZE), self.r
        def put(at, *choices):
            r[at] = rnd.choice(choices) & 0xFF
        r[0x13] = rnd.choice([3, 5, 6, 10])
        r[0x17] = rnd.choice([3, 12, 16, 18, 21])
        put(0x74, 0, 2, 7)
        put(0x75, 0, 2, 5)
        r[0x78] = rnd.choice([8, 30, 90, 200])
        for k in range(8):
            r[0x10A + k] = 0
        r[0x110] = rnd.choice([0, 0, 0, 5])
        put(0x11D, 1, 2, 2, 4)
        put(0x11E, 0, 0, 0, 2)
        put(0xDD, 0, 1, 3, 7)
        put(0xDE, 1, 1, 1, 1, 1, 2, 3, 4, 0x81)
        put(0xE5, 0, 0, 1, 3, 8)
        for k in range(1, 6):
            r[0xDF + k - 1] = rnd.randrange(1, 22)
        put(0xF7, 0, 0x20, 0x80, 0x99, 0xB2, 0xB2, 0xE4, 0xFF)
        put(0x18B, 0, 0, 1, 0xFF)
        put(0x19A, 0, 0, 0, 1)
        r[0x19B] = 1
        r[0x19C] = side
        r[0x19D] = 1 if actor else rnd.choice([0, 1])
        r[0x19E] = rnd.randrange(36, 58)
        r[0x19F] = rnd.randrange(40, 66)
        r[0x1A0] = rnd.randrange(38, 62)
        put(0x1A1, 0, 1, 2, 3, 4)
        put(0x1A2, 0, 0, 1, 2)
        put(0x1A3, 1, 2)
        put(0x1A4, 0, 1, 2)
        r[0x1A5] = rnd.choice([4, 6, 8])
        r[0x1A6] = rnd.choice([3, 6])
        r[0x1A7] = rnd.choice([0, 1, 4])
        r[0x1A8] = rnd.choice([0, 1])
        r[0x1A9] = min(r[0x78], rnd.choice([1, 6, 10, 30, 90, 200]))
        r[0x1AA] = rnd.choice([3, 6, 9, 12, 12, 24])
        return r

    def item(self, kind):
        it = bytearray(ISIZE)
        it[0x2E] = kind
        it[0x3A] = self.r.choice([0, 1, 2, 5, 20])
        return it

    def ground(self):
        rnd = self.r
        m = bytearray(rnd.choice(FLOOR) for _ in range(W * H))
        style = rnd.random()
        if style < 0.75:
            for _ in range(rnd.randrange(3, 30)):
                x, y = rnd.randrange(W), rnd.randrange(H)
                t = rnd.choice(BLOCKS)
                dx, dy = rnd.choice([(1, 0), (0, 1), (1, 1), (0, 0)])
                for k in range(rnd.randrange(1, 9)):
                    if x + dx * k < W and y + dy * k < H:
                        m[(y + dy * k) * W + x + dx * k] = t
        if rnd.random() < 0.15:
            for _ in range(12):
                m[rnd.randrange(W * H)] = rnd.choice([0x1C, 0x1E])
        if rnd.random() < 0.3:
            # an edge of the field nearby
            for y in range(H):
                for x in range(rnd.randrange(6, 14)):
                    m[y * W + x] = 0
        return m

    def setup(self, fleeing=False):
        g, rnd = self.g, self.r
        types = bytearray(NTYPES * 16)
        for k in KINDS:
            types[k * 16: k * 16 + 16] = bytes([0, 0, rnd.randrange(1, 3), rnd.choice([4, 6, 8]), rnd.choice([0, 1]), rnd.choice([2, 3, 4]), 0, 0, 0, 0, 0,
                                               rnd.choice([0, 1, 2]), rnd.choice([0, 1, 2, 2, 7, 15, 22]), rnd.choice([0, 0xFF]),
                                               rnd.choice([0, 0x14, 0x10, 0x09, 0x89, 0x0A, 0x14]), 0])
        g.w(self.a4(0x225A), types)
        ground = self.ground()
        wide = rnd.random() < 0.25
        cx, cy = rnd.randrange(10, 40), rnd.randrange(5, 20)
        n = rnd.randrange(2, 9)
        v = {'types': types.hex(), 'map': None, 'f': [], 'round': rnd.randrange(4), 'facing': rnd.choice([0, 2, 4, 6]),
             'counts': [rnd.randrange(1, 9), rnd.randrange(1, 9)], 'share': rnd.choice([0, 30, 60, 100]), 'morale': rnd.choice([0, 40, 80, 100, 120]),
             'view': [max(0, min(43, cx - 3 + rnd.randrange(-9, 10))), max(0, min(18, cy - 3 + rnd.randrange(-6, 7)))],
             'partyHit': rnd.choice([0, 1]), 'monsterHit': rnd.choice([0, 1]), 'areaHit': rnd.choice([0, 1, 2]), 'moveBonus': rnd.choice([0, 0, 2]),
             'noCount': rnd.choice([0, 0, 0, 1])}
        self.helpless, self.effects = set(), {}
        cover = g.r(self.a4(0x5E94), 64)
        used = set()
        actor = rnd.randrange(n)
        actor_side = rnd.choice([1, 1, 1, 0])
        for i in range(n):
            side = actor_side if i == actor else rnd.choice([0, 1])
            if i != actor and i == (actor + 1) % n:
                side = 1 - actor_side
            rec = self.record(side, i == actor)
            size = rec[0xDE] & 7
            cells = [(cover[size * 8 + 2 * k], cover[size * 8 + 2 * k + 1]) for k in range(4) if cover[size * 8 + 2 * k] < 0x80]
            for attempt in range(200):
                spread = 2 if attempt < 30 else (16 if wide else 5)
                x, y = cx + rnd.randrange(-spread, spread + 1), cy + rnd.randrange(-min(spread, 6), min(spread, 6) + 1)
                at = [(x + dx, y + dy) for dx, dy in cells]
                if all(0 <= a < W and 0 <= b < H and (a, b) not in used for a, b in at):
                    break
            used.update(at)
            for a, b in at:
                ground[b * W + a] = 0x17
            com = bytearray(CSIZE)
            com[1] = 1
            com[5] = rnd.choice([1, 3, 7, 12, 20] if i == actor else [0, 0, 3, 7, 12])
            com[6] = 2
            com[8] = rnd.choice([2, 6, 12, 24])
            com[0xB] = rnd.randrange(8)
            com[0x11] = rnd.choice([0, 0, 1, 2])
            com[0x14] = rnd.choice([0, 0, 5])
            com[0x17] = rnd.choice([0, 1, 3, 5, 6])
            com[9] = 1 if i != actor and rnd.random() < 0.3 else 0
            com[0x15] = 1 if side else rnd.choice([0, 0, 0, 1])
            com[0x12] = 1 if i == actor and (fleeing or rnd.random() < 0.05) else 0
            com[3] = 0
            held = rnd.choice(KINDS) if rnd.random() < 0.65 else None
            weapon = self.item(held) if held is not None else None
            arrows = self.item(0x64) if rnd.random() < 0.6 else None
            bolts = self.item(0x30) if rnd.random() < 0.4 else None
            if i != actor and rnd.random() < 0.08:
                self.helpless.add(i)
            fx = [e for e in (0x4A, 0x4B) if i != actor and rnd.random() < 0.08]
            if i == actor:
                fx += [e for e in (0x20, 0x81, 0x6F, 0x7D, 0x85) if rnd.random() < 0.08]
            self.effects[i] = fx
            aim = rnd.choice([0, 0, (i + 1) % n + 1, rnd.randrange(n) + 1])
            v['f'].append({'record': rec.hex(), 'combat': com.hex(), 'target': aim, 'x': x, 'y': y, 'size': size,
                           'weapon': weapon.hex() if weapon else None, 'arrows': arrows.hex() if arrows else None,
                           'bolts': bolts.hex() if bolts else None, 'helpless': i in self.helpless, 'effects': fx})
        v['actor'] = actor
        v['map'] = ground.hex()

        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            full = bytearray.fromhex(f['record'])
            items = ITEMS + i * 0x200
            for key, off, slot in (('weapon', 0x156, 0), ('arrows', 0x182, 0x80), ('bolts', 0x186, 0x100)):
                full[off:off + 4] = (items + slot if f[key] else 0).to_bytes(4, 'big')
                if f[key]:
                    g.w(items + slot, bytes.fromhex(f[key]))
            full[0x18E:0x192] = (RECORDS + (i + 1) * 0x200 if i + 1 < n else 0).to_bytes(4, 'big')
            full[0x192:0x196] = (COMBAT + i * 0x20).to_bytes(4, 'big')
            g.w(at, full)
            com = bytearray.fromhex(f['combat'])
            com[0xC:0x10] = (RECORDS + (f['target'] - 1) * 0x200 if f['target'] else 0).to_bytes(4, 'big')
            g.w(COMBAT + i * 0x20, com)
        g.w(self.a4(0x293C), bytes(4 * 82))
        g.w(self.a4(0x25E4), bytes(6 * 82))
        for i, f in enumerate(v['f']):
            g.w32(self.a4(0x293C) + 4 * (i + 1), RECORDS + i * 0x200)
            g.w(self.a4(0x25E4) + 6 * (i + 1), bytes([0, f['x'], 0, f['y'], 0, f['size']]))
        g.w8(self.a4(0x2426), n)
        g.w32(self.a4(0x2A1E), RECORDS)
        g.w8(self.a4(0x29D6), 5)
        g.w8(self.a4(0x2815), v['round'])
        g.w8(self.a4(0x2802), v['facing'])
        g.w(self.a4(0x2814), bytes(v['counts']))
        g.w8(self.a4(0x2424), 0)
        # body records 1 .. 8, ten bytes each (record 0 holds other globals)
        g.w(self.a4(0x242C - 10), bytes(80))
        g.w8(self.a4(0x1A49), v['share'])
        g.w8(self.a4(0x1A4A), 0)
        g.w8(self.a4(0x1A46), 0)
        g.w8(self.a4(0x23D1), 0)
        g.w8(self.a4(0x2818), 0)
        g.w8(self.a4(0x2816), 0)
        g.w32(self.a4(0x29E8), PARTY - 0x7C00 * 2)
        g.w32(self.a4(0x2A26), AREA - 0x4B00 * 2)
        for a, value in ((0x7EC6, v['morale']), (0x7F72, v['moveBonus']), (0x7F71, v['partyHit']), (0x7F70, v['monsterHit']), (0x7ECB, 0)):
            g.w16(PARTY + (a - 0x7C00) * 2, value)
        for a, value in ((0x4CF4, v['areaHit']), (0x4CF7, v['noCount']), (0x4CF9, 0), (0x4D01, 0), (0x4D03, 0), (0x4BE5, 0)):
            g.w16(AREA + (a - 0x4B00) * 2, value)
        head = bytearray(9)
        head[2:4] = v['view'][0].to_bytes(2, 'big')
        head[4:6] = v['view'][1].to_bytes(2, 'big')
        g.w(FIELD, head + ground)
        g.w32(self.a4(0x2942), FIELD)
        self.picks.clear()
        self.events.clear()
        self.sounds.clear()
        g.calls.clear()
        g.call(0x41D6E, count=5_000_000)
        return v

    def after(self, v):
        g = self.g
        v['sounds'] = list(self.sounds)
        n = len(v['f'])
        for i, f in enumerate(v['f']):
            out = bytearray(g.r(RECORDS + i * 0x200, RSIZE))
            for off in (0x156, 0x182, 0x186, 0x18E, 0x192):
                out[off:off + 4] = bytes(4)
            com = bytearray(g.r(COMBAT + i * 0x20, CSIZE))
            aim = int.from_bytes(com[0xC:0x10], 'big')
            com[0xC:0x10] = bytes(4)
            pos = g.r(self.a4(0x25E4) + 6 * (i + 1), 6)
            items = ITEMS + i * 0x200
            f['after'] = {
                'record': out.hex(), 'combat': com.hex(), 'target': self.who(aim) + 1 if aim else 0,
                'x': pos[1], 'y': pos[3], 'size': pos[5],
                'counts': [g.r(items + s + 0x3A, 1)[0] if f[k] else None for k, s in (('weapon', 0), ('arrows', 0x80), ('bolts', 0x100))],
            }
        head = g.r(FIELD, 9)
        v['after'] = {
            'view': [int.from_bytes(head[2:4], 'big'), int.from_bytes(head[4:6], 'big')],
            'map': g.r(FIELD + 9, W * H).hex(),
            'occupancy': g.r(self.a4(0x7EC), W * H).hex(),
            'sides': list(g.r(self.a4(0x2814), 2)),
            'bodies': g.r(self.a4(0x2424), 1)[0],
            'fled': g.r16(AREA + (0x4D03 - 0x4B00) * 2),
            'exit': g.r16(AREA + (0x4CF9 - 0x4B00) * 2),
        }
        v['picks'] = [list(p) for p in self.picks]
        v['events'] = [list(e) for e in self.events]
        assert n == len(v['f'])
        return v


def main():
    w = World()
    g = w.g
    rows, skipped = [], 0
    count = 1900
    for case in range(count):
        # the last 400 are turns of somebody made to flee
        v = w.setup(case >= count - 400)
        try:
            g.call(0x14050, ('l', RECORDS + v['actor'] * 0x200), count=20_000_000)
        except AssertionError as err:
            skipped += 1
            print('case', case, err)
            if skipped > 5:
                raise
            continue
        rows.append(w.after(v))
    OUT.write_bytes(gzip.compress(json.dumps({'turns': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'turns,', skipped, 'did not return;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
