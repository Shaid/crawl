"""The training hall 0x2595A whole, with the level-up 0x45186 and every routine
it calls, on made-up characters and made-up tables; only printing, windows, the
member picker, yes/no, dice and the spell menu are stubbed. Also the list of
learnable spells (0x3C8A8, list 4). Writes vectors/training.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/training.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/training.json.gz'
CUR, OTHER, ITEMS, WORDS, HEAP = SYN + 0x1000, SYN + 0x2000, SYN + 0x3000, SYN + 0x10000, SYN + 0x30000
MESSAGES = {0x2621E: 'status', 0x2625E: 'class', 0x2627D: 'experience', 0x2623D: 'gold'}

# A4 offset, length of the tables the routines read
TABLES = {
    0x67BE: 8 * 0x82,  # with the spell tables inside its rows
    0x5EAE: 8, 0x5E9D: 8, 0x5EB6: 8, 0x6D5A: 8, 0x6D52: 8, 0x67D8: 26, 0x4CDC: 8, 0x5F1E: 8 * 13,
    0x639E: 8 * 0x41,
    0x6122: 13 * 8, 0x60BA: 8 * 8, 0x607A: 17 * 5, 0x6196: 48, 0x58DE: 16 * 101,
}


def make_tables(r):
    t = {}
    for at, n in TABLES.items():
        t[at] = bytearray(r.randrange(0, 6) for _ in range(n))
    # a class's row of 0x82 bytes: 13 experience longs, then 13 levels of spells a day (6 bytes each)
    xp = bytearray()
    for cls in range(8):
        total = 0
        for level in range(13):
            total += r.randrange(500, 3000)
            xp += (total if r.random() < 0.93 else r.choice([0, -1]) & 0xFFFFFFFF).to_bytes(4, 'big')
        xp += bytes(r.randrange(0, 6) for _ in range(78))
    t[0x67BE] = xp
    t[0x5EAE] = bytearray([1, 2, 4, 8, 16, 32, 64, 128])
    t[0x5EB6] = bytearray([1, 2, 4, 8, 16, 32, 64, 128])
    t[0x5E9D] = bytearray(r.randrange(2, 12) for _ in range(8))
    t[0x4CDC] = bytearray(r.choice([3, 6, 9, 11, 13, 40]) for _ in range(8))
    t[0x6D52] = bytearray(r.choice([4, 6, 8, 10]) for _ in range(8))
    t[0x6D5A] = bytearray(r.choice([1, 2]) for _ in range(8))
    for at in (0x5F1E, 0x639E):
        t[at] = bytearray(r.randrange(1, 30) for _ in range(TABLES[at]))
    t[0x6122] = bytearray(r.randrange(0, 90) for _ in range(TABLES[0x6122]))
    for at in (0x60BA, 0x607A):
        t[at] = bytearray(r.randrange(-20, 21) & 0xFF for _ in range(TABLES[at]))
    values = [1, r.choice([10, 20]), r.choice([100, 50]), 200, 1000]
    # with what follows it: the saving throws read one row past their eight
    t[0x6196] = bytearray(b''.join(v.to_bytes(4, 'big') for v in values)) + bytearray(r.randrange(1, 30) for _ in range(28))
    spells = bytearray(16 * 101)
    for i in range(1, 101):
        spells[16 * i], spells[16 * i + 1] = r.randrange(3), r.randrange(1, 6)
    t[0x58DE] = spells
    return t


def make_record(r, values):
    b = bytearray(0x1B2)
    for i in range(0x10, 0x1A):
        b[i] = r.randrange(3, 26) if r.random() < 0.8 else r.choice([16, 17, 18])
    b[0x74] = r.choice([0, 1, 2, 3, 4, 5, 7, 7])
    b[0x75] = r.randrange(17)
    for cls in r.sample(range(7), r.choice([0, 1, 1, 1, 2, 3])):
        b[0x10A + cls] = r.choice([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    if r.random() < 0.3:
        for cls in r.sample(range(7), 1):
            b[0x112 + cls] = r.randrange(1, 10)
    if r.random() < 0.05:
        b[0x10A + 7] = r.randrange(1, 8)
    if r.random() < 0.1:
        b[0x11A] = r.randrange(1, 8)
    b[0xE5] = max([b[0x10A + i] for i in range(7)] + [0])
    b[0xE6] = r.choice([0, 0, 0, 1, 3, 9])
    b[0xE7], b[0xE8] = r.choice([0, 0, 1, 3]), r.randrange(40)
    b[0x19A] = 1 if r.random() < 0.05 else 0
    b[0x128:0x12C] = r.choice([r.randrange(2000), r.randrange(40000), r.randrange(120000)]).to_bytes(4, 'big')
    for i in range(0x78, 0x78 + 101):
        b[i] = 1 if r.random() < 0.1 else 0
    # spells a day left over from before: the game clears all eighteen
    for i in range(0x12E, 0x140):
        b[i] = r.choice([0, 0, r.randrange(9)])
    b[0x78] = r.randrange(4, 100)
    b[0x1A9] = r.randrange(1, b[0x78] + 1)
    b[0x12D] = r.randrange(0, 60)
    for k in range(5):
        b[0xFC + 2 * k:0xFE + 2 * k] = r.choice([0, r.randrange(30), r.randrange(3000), r.randrange(30000)]).to_bytes(2, 'big')
    # where five coin kinds do not cover the fee (rounding, and counts cut to a
    # word) the game runs on into the next words: keep such purses out
    coins = [int.from_bytes(b[0xFC + 2 * k:0xFE + 2 * k], 'big') for k in range(5)]
    owed = 200000
    for k in range(5):
        if owed > 0:
            owed -= min(coins[k], (owed // values[k] + 1) & 0xFFFF) * values[k]
    if owed > 0 and sum(c * v for c, v in zip(coins, values)) >= 199900:
        b[0x104:0x106] = (1000).to_bytes(2, 'big')
    return b


def main():
    g = Gsf()
    r = random.Random(17)
    state = {}

    def message():
        at = g.calls[-1][1]
        state['says'].append(MESSAGES.get(at, f'{at:#x}'))
        return 0

    def pick():
        state['picks'] += 1
        g.w32(g.a4 - 0x2A1A, OTHER if state['other'] is not None and state['picks'] == 1 else 0)
        return 0

    def dice():
        _, count, sides = g.calls[-1]
        v = state['rng'].randrange(count, count * sides + 1) if count * sides > count else count
        state['dice'].append([count, sides, v])
        return v

    g.stub(0x7C86, 'message', 'l', ret=message)
    g.stub(0x7D40, 'picker', ret=pick)
    g.stub(0x7B90, 'picked', ret=lambda: g.r32(g.a4 - 0x2A1A))
    for off in (0x7C98, 0x7DAC, 0x7C9E, 0x799E, 0x7DE8, 0x7DBE):
        g.stub(off, 'draw')
    g.stub(0x7ABE, 'row')
    g.stub(0x7AD6, 'format', ret=SYN)
    g.stub(0x7B78, 'yesno', ret=lambda: ord('Y') if state['yes'] else ord('N'))
    g.stub(0x7EAE, 'dice', 'bb', ret=dice)
    g.stub(0x7C14, 'learnMenu', 'bbll', ret=lambda: state.__setitem__('asked', True) or 0)

    cases, seen = [], {}
    for n in range(2500):
        if n % 50 == 0:
            tables = make_tables(r)
            for at, b in tables.items():
                g.w(g.a4 - at, bytes(b))
        values = [int.from_bytes(tables[0x6196][4 * k:4 * k + 4], 'big') for k in range(5)]
        cur = make_record(r, values)
        other = make_record(r, values) if r.random() < 0.7 else None
        items = []
        for _ in range(r.choice([0, 0, 1, 2, 3])):
            it = bytearray(0x42)
            it[0x41] = r.choice([0x81, 0x82, 0x86, 0x8B, 0x87, 6, 0])
            it[0x35] = r.choice([0, 1, 1])
            items.append(it)
        for i, it in enumerate(items):
            linked = bytearray(it)
            linked[0x2A:0x2E] = (ITEMS + 0x50 * (i + 1) if i + 1 < len(items) else 0).to_bytes(4, 'big')
            g.w(ITEMS + 0x50 * i, bytes(linked))
        cur_in = bytearray(cur)
        cur_in[0x152:0x156] = (ITEMS if items else 0).to_bytes(4, 'big')
        g.w(CUR, bytes(cur_in))
        if other is not None:
            g.w(OTHER, bytes(other))
        # the classes taught: often the character's own
        mine = sum(1 << i for i in range(7) if cur[0x10A + i])
        trainer = r.choice([mine, mine, 0xFF, r.randrange(256), 0])
        g.w32(g.a4 - 0x29E8, WORDS)
        g.w16(WORDS + 0xFD50, trainer)
        g.w32(g.a4 - 0x2A1A, CUR)
        for at in (0xB21, 0xB22, 0xB23, 0xB24):
            g.w8(g.a4 - at, 0)
        state.update(picks=0, says=[], dice=[], yes=r.random() < 0.85, other=other, asked=False, rng=random.Random(n))
        g.calls.clear()
        g.call(0x2595A, count=6_000_000)
        out = bytearray(g.r(CUR, 0x1B2))
        out[0x152:0x156] = bytes(4)
        prompted = any(c[0] == 'yesno' for c in g.calls)
        for m in state['says']:
            seen[m] = seen.get(m, 0) + 1
        trained = prompted and state['yes']
        seen['trained'] = seen.get('trained', 0) + trained
        cases.append({
            'table': n // 50, 'record': cur.hex(), 'items': [i.hex() for i in items], 'other': other.hex() if other is not None else None,
            'trainer': trainer, 'yes': state['yes'], 'says': state['says'], 'prompted': prompted, 'dice': state['dice'],
            'asked': state['asked'], 'out': out.hex(), 'otherOut': g.r(OTHER, 0x1B2).hex() if other is not None else None,
        })
        if n % 50 == 0:
            seen.setdefault('tables', []).append({f'{at:x}': bytes(b).hex() for at, b in tables.items()})

    table_list = seen.pop('tables')
    print(seen)

    # the list of learnable spells
    heap = [HEAP]

    def alloc():
        _, at, size, _pool = g.calls[-1]
        g.w32(at, heap[0])
        g.w(heap[0], bytes(size))
        heap[0] += 0x40
        return 0

    added = []
    g.uc.hook_del(g.stubs[g.jt(0x7ADC)]) if g.jt(0x7ADC) in g.stubs else None
    g.stub(0x7ADC, 'alloc', 'lwl', ret=alloc)
    g.stub_at(0x3C4E2, 'add', 'b', ret=lambda: added.append(g.calls[-1][1]) or 0)
    lists = []
    for n in range(200):
        if n % 50 == 0:
            tables = table_list[n // 50]
            for at, b in tables.items():
                g.w(g.a4 - int(at, 16), bytes.fromhex(b))
        rec = make_record(r, values)  # the last group's coin values: coins play no part here
        for i in range(0x12E, 0x13D):
            rec[i] = r.choice([0, 1, 2])
        rec[0x13], rec[0x15] = r.choice([8, 12, 18]), r.choice([8, 12, 18])
        g.w(CUR, bytes(rec))
        g.w32(g.a4 - 0x2A1A, CUR)
        added.clear()
        g.call(0x3C8A8, ('b', 4), count=3_000_000)
        lists.append({'table': n // 50, 'record': rec.hex(), 'ids': list(added)})
    print('lists', len(lists), 'spells offered', sum(len(x['ids']) for x in lists))
    OUT.write_bytes(gzip.compress(json.dumps({'tables': table_list, 'cases': cases, 'lists': lists}, separators=(',', ':')).encode(), mtime=0))
    print(OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
