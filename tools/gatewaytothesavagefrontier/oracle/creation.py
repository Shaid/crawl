"""Character creation: the party menu's "create" 0x28432 whole (menus, the rolls
0x27BB4, the ability limits 0x26B6C, the race and class switches and the
creation run of the training hall 0x2595A), with windows, menus, dice, the name
line, the picture editor and the save question stubbed. Made-up tables give
vectors in full; the program's own tables give hashes only. Writes
vectors/creation.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/creation.py
"""
import gzip
import hashlib
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402
from training import make_tables, TABLES  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/creation.json.gz'
MENU, WORDS, PREV, HEAP = SYN + 0x100, SYN + 0x10000, SYN + 0x3000, SYN + 0x30000

# the creation tables, A4 offset and length; they lie end to end
OWN = {0x6DBA: 12, 0x6B3A: 8 * 16, 0x6ABA: 8 * 14, 0x6A4A: 8 * 28, 0x696A: 8 * 12, 0x690A: 17 * 6, 0x68A4: 17 * 12, 0x63AE: 16}


def creation_tables(r):
    t = make_tables(r)
    t[0x6DBA] = bytearray(r.randrange(256) for _ in range(12))
    limits = bytearray()
    for _race in range(8):
        lo = [r.randrange(3, 10) for _ in range(2)]
        hi = [r.randrange(14, 20) for _ in range(2)]
        row = lo + hi + [r.randrange(0, 101) for _ in range(2)]
        for _k in range(5):
            row += [r.randrange(3, 10), r.randrange(13, 20)]
        limits += bytes(row)
    t[0x6B3A] = limits
    t[0x6ABA] = bytearray(b''.join(bytes([r.randrange(1, 14)] + [r.randrange(17) for _ in range(13)]) for _ in range(8)))
    ages = bytearray()
    for _ in range(8 * 7):
        ages += r.randrange(0, 200).to_bytes(2, 'big') + bytes([r.randrange(1, 6), r.randrange(1, 21)])
    t[0x6A4A] = ages
    brackets = bytearray()
    for _ in range(8):
        at = 0
        for _k in range(6):
            at += r.randrange(0, 70)
            brackets += at.to_bytes(2, 'big')
    t[0x696A] = brackets
    t[0x690A] = bytearray(r.randrange(3, 19) if r.random() < 0.3 else 3 for _ in range(17 * 6))
    t[0x68A4] = bytearray(b''.join(bytes([r.randrange(1, 10), 0] + [r.randrange(9) for _ in range(10)]) for _ in range(17)))
    t[0x63AE] = bytearray(b''.join(bytes([r.randrange(1, 6), r.randrange(4, 11)]) for _ in range(8)))
    # half the tables: levels cheap enough that 3000 experience buys several
    if r.random() < 0.5:
        for cls in range(8):
            total = 0
            for level in range(13):
                total += r.randrange(100, 900)
                t[0x67BE][cls * 0x82 + 4 * level:cls * 0x82 + 4 * level + 4] = total.to_bytes(4, 'big')
    # constitution can cost hit points
    t[0x67D8] = bytearray(r.choice([0, 0, 1, 2, 0xFF, 0xFE, 0xFA]) for _ in range(26))
    t[0x4CDC] = bytearray(r.choice([3, 6, 9, 11, 13]) for _ in range(8))
    return t


def main():
    g = Gsf()
    r = random.Random(28432)
    state = {}

    def dice():
        _, count, sides = g.calls[-1]
        top = max(count, count * sides)
        v = state['rng'].choice([count, top, state['rng'].randrange(count, top + 1)])
        state['dice'].append([count, sides, v & 0xFF])
        return v

    def rand():
        _, n = g.calls[-1]
        v = state['rng'].randrange(n) if n else 0
        state['dice'].append([0, n, v])
        return v

    def alloc():
        _, at, size, _pool = g.calls[-1]
        g.w32(at, state['heap'])
        g.w(state['heap'], bytes(size))
        state['heap'] += 0x40
        return 0

    def window():
        g.w32(g.calls[-1][2], MENU)
        return 0

    def select():
        g.w16(g.a4 - 0x4540, state['picks'].pop(0))
        return ord('S')

    def name():
        state['record'] = g.calls[-1][1]
        return 1

    def question():
        at = state['record']
        state['out'] = bytearray(g.r(at, 0x1B2))
        node = g.r32(at + 0xF2)
        state['effects'] = []
        while node:
            state['effects'].append(g.r(node, 6).hex())
            node = g.r32(node + 6)
        return ord('N')

    def reroll():
        state['left'] -= 1
        return 1 if state['left'] >= 0 else 0

    g.stub(0x7EAE, 'dice', 'bb', ret=dice)
    g.stub(0x7AA0, 'random', 'w', ret=rand)
    g.stub(0x7ADC, 'alloc', 'lwl', ret=alloc)
    g.stub(0x7AB2, 'free')
    g.stub(0x7B6C, 'window', 'wl', ret=window)
    g.stub(0x7B2A, 'select', ret=select)
    g.stub(0x7B8A, 'line', ret=SYN)
    for off in (0x74A6, 0x7998, 0x798C, 0x799E, 0x7992, 0x75FC, 0x7B66, 0x7C50, 0x7C3E, 0x7C9E, 0x7C44, 0x7C4A, 0x74E8, 0x7DE8,
                0x7C86, 0x7C98, 0x7DAC, 0x7ABE, 0x7DBE, 0x7FD4):
        g.stub(off, 'draw')
    g.stub(0x7AD6, 'format', ret=SYN)
    g.stub(0x7B78, 'question', ret=question)
    g.stub(0x7BE4, 'save')
    g.stub_at(0x28394, 'name', 'l', ret=name)
    g.stub_at(0x2578E, 'picture', ret=1)
    g.stub_at(0x27ADE, 'reroll', ret=reroll)

    retail = {at: bytes(g.r(g.a4 - at, n)) for at, n in {**TABLES, **OWN}.items()}

    def write(t):
        for at, b in t.items():
            g.w(g.a4 - at, bytes(b))

    def one(n, tables):
        race = r.choice([1, 2, 3, 4, 5, 6])
        race_id = 7 if race == 6 else race
        row = g.r(g.a4 - 0x6ABA + 14 * race_id, 14)
        cls_sel = r.randrange(1, row[0] + 1)
        cls = row[cls_sel]
        aligns = g.r(g.a4 - 0x68A4 + 12 * cls, 1)[0]
        picks = [race, r.randrange(1, 3), cls_sel, r.randrange(1, aligns + 1)]
        rerolls = r.choice([0, 0, 0, 1, 2])
        state.update(dice=[], rng=random.Random(n * 7 + 1), heap=HEAP, picks=list(picks), left=rerolls, out=None)
        g.w32(g.a4 - 0x29E8, WORDS)
        g.w16(WORDS + 0xFD50, r.randrange(65536))
        g.w32(g.a4 - 0x2A1A, PREV)
        for at in (0xB21, 0xB22, 0xB23, 0xB24):
            g.w8(g.a4 - at, 0)
        g.w16(g.a4 - 0x4536, 0)
        g.calls.clear()
        g.call(0x28432, count=20_000_000)
        out = state['out']
        assert out is not None, 'creation did not reach the save question'
        out[0xF2:0xF6] = bytes(4)
        return {'picks': picks, 'rerolls': rerolls, 'dice': state['dice'], 'effects': state['effects']}, bytes(out)

    cases, tables, t = [], [], None
    for n in range(1500):
        if n % 50 == 0:
            t = creation_tables(r)
            write(t)
            tables.append({f'{at:x}': bytes(b).hex() for at, b in t.items()})
        case, out = one(n, t)
        cases.append({'table': n // 50, **case, 'out': out.hex()})
    write(retail)
    own = []
    for n in range(1500, 2100):
        case, out = one(n, None)
        # the dice and picks are ours; the record holds table values, so only its hash is kept
        own.append({**case, 'out': hashlib.sha256(out).hexdigest()[:16]})
    levels = [sum(bytes.fromhex(c['out'])[0x10A:0x112]) for c in cases]
    print(len(cases), 'made-up', len(own), 'own', 'max level sum', max(levels), 'with 2+', sum(v > 1 for v in levels))
    OUT.write_bytes(gzip.compress(json.dumps({'tables': tables, 'cases': cases, 'own': own}, separators=(',', ':')).encode(), mtime=0))
    print(OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
