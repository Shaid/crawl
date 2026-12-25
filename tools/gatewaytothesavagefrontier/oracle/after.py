"""The end of a round (0x14144) and of a fight (0x39E60 with 0x39AF0 and
0x39D30) on made-up fighters. Writes vectors/after.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/after.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ai  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/after.json.gz'
RECORDS = ai.RECORDS
ITEMS = ai.SYN + 0x34000
HEAP = ai.SYN + 0x36000


def main():
    w = ai.World()
    g = w.g
    r = w.r
    state = {}

    def restub(at, *a, **k):
        if at in g.stubs:
            g.uc.hook_del(g.stubs.pop(at))
        g.stub_at(at, *a, **k)

    def alloc():
        out = g.calls.pop()[1]
        at = state['heap']
        state['heap'] += 0x42
        assert state['heap'] < ai.SYN + 0x3F000
        g.w32(out, at)
        return 0

    def effects():
        call = g.calls.pop()
        state['effects'].append([(call[1] - RECORDS) // 0x200, call[2]])
        return 0

    def yes_no():
        g.calls.pop()
        state['asked'] += 1
        return state['answer']

    restub(0x38F5E, 'alloc', 'l', ret=alloc)
    restub(0x1E2C4, 'effect', 'lb', ret=effects)
    restub(0x34B96, 'yesno', 'q', ret=yes_no)
    for at in (0x28D70, 0x29B22, 0x29AFA, 0x1298C, 0x4233C, 0x419C2):
        restub(at, 'q')
    restub(0x2B2FA, 'leave')

    def area(address, value):
        g.w16(ai.AREA + (address - 0x4B00) * 2, value)


    def party_word(offset, value):
        g.w16(g.r32(g.a4 - 0x29E8) + offset, value)

    ends, settles = [], []
    for case in range(700):
        v = w.setup()
        n = len(v['f'])
        for i in range(n):
            rec = RECORDS + i * 0x200
            status = r.choice([0, 0, 0, 0, 0, 1, 3, 4, 5, 5, 6])
            up = 1 if status in (0, 1) and r.random() < 0.95 else 0
            dying = r.choice([0, 3, 9, 10])
            g.w8(rec + 0x19A, status)
            g.w8(rec + 0x19B, up)
            g.w8(ai.COMBAT + i * 0x20 + 0x10, dying)
            full = bytearray.fromhex(v['f'][i]['record'])
            full[0x19A], full[0x19B] = status, up
            v['f'][i]['record'] = full.hex()
            combat = bytearray.fromhex(v['f'][i]['combat'])
            combat[0x10] = dying
            v['f'][i]['combat'] = combat.hex()
        rnd = r.randrange(1, 40)
        quiet = r.randrange(1, 40)
        away = int(r.random() < 0.1)
        no_way = int(r.random() < 0.2)
        g.w8(g.a4 - 0x2815, rnd - 1)
        g.w8(g.a4 - 0x2811, quiet)
        g.w8(g.a4 - 0x2812, away)
        g.w8(g.a4 - 0x2810, 0)
        area(0x4D01, no_way)
        state.update(asked=0, answer=r.choice([0x59, 0x4E]), heap=HEAP, effects=[])
        flag = ai.SYN + 0x3F800
        g.w8(flag, 0)
        g.call(0x14144, ('l', flag), count=40_000_000)
        v['end'] = {
            'round': rnd - 1, 'quiet': quiet, 'away': away, 'noWayBack': no_way, 'answer': state['answer'],
            'asked': state['asked'], 'over': g.r(flag, 1)[0],
            'status': [[g.r(RECORDS + i * 0x200 + 0x19A, 1)[0], g.r(ai.COMBAT + i * 0x20 + 0x10, 1)[0]] for i in range(n)],
            'sides': list(g.r(g.a4 - 0x2814, 2)),
        }
        ends.append(v)

    for case in range(1500):
        v = w.setup()
        n = len(v['f'])
        party = r.randrange(1, n)
        mood = r.choice(['any', 'won', 'fled', 'lost'])
        items = []
        heap_items = ITEMS
        for i in range(n):
            rec = RECORDS + i * 0x200
            monster = int(i >= party)
            side = monster if r.random() < 0.93 else 1 - monster
            if monster:
                status = r.choice({'won': [5, 6, 4, 3], 'lost': [0, 0, 4], 'fled': [0, 0, 5]}.get(mood, [0, 3, 4, 5, 6]))
            else:
                status = r.choice({'won': [0, 0, 0, 1, 4, 5, 3], 'lost': [4, 5, 6], 'fled': [3, 3, 4, 5]}.get(mood, [0, 1, 2, 3, 4, 5, 6]))
            up = int(status in (0, 1))
            if r.random() < 0.05:
                up = 1 - up
            klass = r.randrange(18)
            full = bytearray.fromhex(v['f'][i]['record'])
            full[0x19A], full[0x19B], full[0x19C] = status, up, side
            full[0x75] = klass
            for at in (0x11, 0x13, 0x15, 0x17):
                full[at] = r.choice([12, 15, 16, 18])
            full[0xF7] = r.choice([0, 0, 0x20, 0xB0])
            full[0x1A9] = r.choice([0, 0, 1, 7])
            full[0x142] = r.randrange(0, 40)
            full[0x12D] = r.randrange(0, 60)
            full[0x140:0x142] = r.choice([0, 50, 650, 4000]).to_bytes(2, 'big')
            for k in range(7):
                full[0xFC + k * 2:0xFE + k * 2] = r.choice([0, 0, 0, 3, 250, 1000]).to_bytes(2, 'big')
            full[0x128:0x12C] = r.choice([0, 1500, 100000]).to_bytes(4, 'big')
            g.w(rec + 0x11, bytes(full[0x11:0x18]))
            for at, size in ((0x75, 1), (0xF7, 1), (0xFC, 14), (0x128, 4), (0x12D, 1), (0x140, 3), (0x19A, 3), (0x1A9, 1)):
                g.w(rec + at, bytes(full[at:at + size]))
            v['f'][i]['record'] = full.hex()
            combat = bytearray.fromhex(v['f'][i]['combat'])
            combat[0x15] = monster
            v['f'][i]['combat'] = combat.hex()
            g.w8(ai.COMBAT + i * 0x20 + 0x15, monster)
            # what it carries, a chain at +0x152
            own = []
            for _ in range(r.choice([0, 0, 1, 2, 4])):
                item = bytearray(r.randrange(256) for _ in range(0x42))
                item[0x2A:0x2E] = bytes(4)
                item[0x2E] = r.choice([1, 2, 30, 57, 0x57, 0x58, 0x59, 0x62, 70])
                item[0x33] = r.choice([0, 1, 2, 5, 255])
                own.append(item)
            at = 0
            for k in range(len(own) - 1, -1, -1):
                address = heap_items
                heap_items += 0x42
                g.w(address, bytes(own[k]))
                g.w32(address + 0x2A, at)
                at = address
            g.w32(rec + 0x152, at)
            items.append([bytes(x).hex() for x in own])
        g.w32(g.a4 - 0x2A1A, RECORDS)
        g.w32(g.a4 - 0x1A1E, 0)
        g.w32(g.a4 - 0x23CE, 0)
        g.w(g.a4 - 0x1A3A, bytes(28))
        g.w8(g.a4 - 0x2425, 0)
        g.w8(g.a4 - 0x2810, 0)
        g.w8(g.a4 - 0x74, 0)
        revive = int(r.random() < 0.25)
        no_items = int(r.random() < 0.2)
        # nobody to share among would be a division by zero, which the game cannot meet
        gone = 0
        for i in range(party):
            full = bytes.fromhex(v['f'][i]['record'])
            gone += int(not full[0x19B] or full[0x19A] == 1)
        size = max(party, gone + 1)
        party_word(0xFDCC, revive)
        party_word(0xFDC6, no_items)
        party_word(0xFE7C, size)
        # as the game sees them, pointers and all
        for i in range(n):
            v['f'][i]['record'] = g.r(RECORDS + i * 0x200, 0x1B2).hex()
        g.calls.clear()
        state.update(asked=0, answer=0x4E, heap=HEAP, effects=[])
        g.call(0x39E60, count=40_000_000)
        removed = [(c[1] if len(c) > 1 else 0) for c in g.calls if c[0] == 'leave']
        treasure = []
        at = g.r32(g.a4 - 0x1A1E)
        while at:
            raw = bytearray(g.r(at, 0x42))
            at = int.from_bytes(raw[0x2A:0x2E], 'big')
            raw[0x2A:0x2E] = bytes(4)
            treasure.append(bytes(raw).hex())
        v.update(items=items, ground={'revive': revive, 'noItems': no_items, 'partySize': size})
        v['result'] = {
            'lost': g.r(g.a4 - 0x17A7, 1)[0], 'fled': g.r(g.a4 - 0x73, 1)[0], 'beaten': g.r(g.a4 - 0x74, 1)[0],
            'standing': g.r(g.a4 - 0x9CB, 1)[0], 'xp': g.r32(g.a4 - 0x9CA),
            'coins': [g.r32(g.a4 - 0x1A3A + k * 4) for k in range(7)], 'treasure': treasure,
            'records': [g.r(RECORDS + i * 0x200, 0x1B2).hex() for i in range(n)],
            'effects': state['effects'],
        }
        v['removed'] = len(removed)
        settles.append(v)
    OUT.write_bytes(gzip.compress(json.dumps({'ends': ends, 'settles': settles}, separators=(',', ':')).encode(), mtime=0))
    print(len(ends), 'rounds,', len(settles), 'ends of fights;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
