"""The temple: the whole service menu 0x435E0 on made-up characters, items and
effect lists, with the list pick and the yes/no answers supplied; drawing, the
heap and the effects' own end routines replaced. Writes vectors/temple.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/temple.py
"""
import gzip
import json
import random
import struct
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A7

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/temple.json.gz'
RECORD, ITEM, EFFECT = 0x1B2, 0x42, 10
REC, ITEMS, EFFECTS = SYN + 0x2000, SYN + 0x6000, SYN + 0x10000
DISEASE = [0x1F, 0x22, 0x2B, 0x2C, 0x32, 0x39]


def main():
    g = Gsf()
    r = random.Random(21)
    a4 = g.a4
    g.w(a4 - 0x5E9D, bytes([7, 9, 6, 8, 9, 5, 10, 12]))  # made-up class limits
    rolls, answers = [], []
    pick = {}

    def arg(off):
        return g.uc.reg_read(UC_M68K_REG_A7) + off

    def dice():
        n, sides = g.calls[-1][1], g.calls[-1][2]
        v = sum(r.randrange(1, sides + 1) for _ in range(n))
        rolls.append([n, sides, v])
        return v

    def picker():
        if pick['left']:
            pick['left'] -= 1
            g.w16(g.r32(arg(36)), pick['index'])
            return ord('H')
        return 0

    def yesno():
        answers.append(1)
        return ord('Y')

    heap = [SYN + 0x20000]

    def alloc():
        out, size = g.calls[-1][1], g.calls[-1][2]
        p = heap[0]
        heap[0] += (size + 1) & ~1
        g.w(p, bytes(size))
        g.w32(out, p)
        return 0

    g.stub_at(0x38F5E, 'alloc', 'lw', ret=alloc)
    g.stub_at(g.jt(0x7EAE), 'dice', 'bb', ret=dice)
    g.stub_at(0x36024, 'picker', ret=picker)
    g.stub_at(0x34B96, 'yesno', ret=yesno)
    for off in (0x7B6C, 0x7B84, 0x7848, 0x7B66, 0x7D52, 0x7E0C):
        g.stub(off, f's{off:x}')
    for at in (0x1E278, 0x29AFA, 0x29B22, 0x29BEE, 0x2BF46, 0x2BE1A, 0x39286, 0x4E74E, 0x2A3BC):
        g.stub_at(at, f's{at:x}')
    ids = list(g.r(a4 - 0x4D46 + 1, 6))
    assert ids == DISEASE, ids

    def member():
        rec = bytearray(RECORD)
        for at in range(0x10, 0x1E):
            rec[at] = r.randrange(3, 22)
        rec[0x78] = r.randrange(1, 120)
        rec[0x12D] = r.randrange(0, 80)
        rec[0xE6] = r.randrange(0, 6)
        for k in range(8):
            rec[0x10A + k] = r.choice([0, 0, 0, r.randrange(1, 12), 255])
        rec[0x19A] = r.choice([0, 1, 4, 5, 6, 7, 2])
        rec[0x19B] = r.randrange(2)
        rec[0x1A9] = r.randrange(0, rec[0x78] + 1)
        struct.pack_into('>5H', rec, 0xFC, *[r.choice([0, r.randrange(50), r.randrange(4000), r.randrange(65536)]) for _ in range(5)])
        return rec

    def effects():
        pool = DISEASE + [0x21, 0x37, 0x24, 0x44, 0x16, 0x0F, 0x20, 0x3E, 0x05, 0x4E]
        out = []
        for _ in range(r.randrange(0, 7)):
            e = bytearray(EFFECT)
            e[0] = r.choice(pool)
            e[2:5] = bytes(r.randrange(256) for _ in range(3))
            e[5] = r.choice([0, 0, 1])
            out.append(e)
        return out

    def items():
        out = []
        for _ in range(r.randrange(0, 4)):
            it = bytearray(ITEM)
            it[0x35] = r.randrange(2)
            it[0x37] = r.choice([0, 0, 1])
            it[0x40] = r.randrange(6)
            it[0x41] = r.choice([0, 0x88, 0x8C, 0x8D, 0x80, 0x85])
            out.append(it)
        return out

    def link(at, size, blocks, nxt, head):
        g.w32(head, at if blocks else 0)
        for i, b in enumerate(blocks):
            struct.pack_into('>I', b, nxt, at + size * (i + 1) if i + 1 < len(blocks) else 0)
            g.w(at + size * i, bytes(b))

    def chain(head, nxt, size):
        out, p = [], g.r32(head)
        while p and len(out) < 20:
            b = bytearray(g.r(p, size))
            p = struct.unpack_from('>I', b, nxt)[0]
            b[nxt:nxt + 4] = bytes(4)
            out.append(b.hex())
        return out

    def clear(rec):
        b = bytearray(rec)
        for at in (0xF2, 0x152, 0x18E):
            b[at:at + 4] = bytes(4)
        return b.hex()

    vectors = []
    for k in range(3000):
        rec, fx, its = member(), effects(), items()
        g.w(REC, bytes(rec))
        link(EFFECTS, 0x20, fx, 6, REC + 0xF2)
        link(ITEMS, 0x60, its, 0x2A, REC + 0x152)
        g.w32(a4 - 0x2A1A, REC)
        coins = [r.choice([0, r.randrange(100), r.randrange(100000)]) for _ in range(7)]
        g.w(a4 - 0x1A3A, struct.pack('>7i', *coins))
        g.w8(a4 - 0x29D6, 1)
        before = [clear(rec), [clear_block(e, 6) for e in fx], [clear_block(i, 0x2A) for i in its]]
        index = k % 10
        pick.update(left=1, index=index)
        rolls.clear()
        answers.clear()
        heap[0] = SYN + 0x20000
        g.call(0x435E0, count=2000000)
        vectors.append([index, coins, before, [v for _, _, v in rolls], len(answers),
                        [clear(g.r(REC, RECORD)), chain(REC + 0xF2, 6, EFFECT), chain(REC + 0x152, 0x2A, ITEM)],
                        list(struct.unpack('>7i', g.r(a4 - 0x1A3A, 28)))])
    OUT.write_bytes(gzip.compress(json.dumps(vectors, separators=(',', ':')).encode(), mtime=0))
    print(len(vectors), OUT.stat().st_size, 'bytes')


def clear_block(b, nxt):
    b = bytearray(b)
    b[nxt:nxt + 4] = bytes(4)
    return b.hex()


if __name__ == '__main__':
    main()
