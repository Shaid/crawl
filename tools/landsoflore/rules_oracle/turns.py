"""The monsters' turn as whole timer runs: `0bbc:000a` over thirty records (`0d6c:189f` and everything under it but the
blow itself and what a ranged attack sends out), many runs one after another on the same memory with the party moving
in between. The blocks, walls, kinds and monsters are made up; the program's own constant tables (directions, offsets,
the view's column tables) stay in its image and are read from the user's file on both sides, so none is in a vector.
Calls out (level script, sounds, a door, a blow, a shot) are stubs that note their arguments.

  <python with unicorn> turns.py [worlds]              -> vectors/turns.json.gz
"""
import random
import struct
import sys
from collections import Counter

from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_BP, UC_X86_REG_SS

from oracle import DS, SEGS, STACK, X, Emu, addr, save

rnd = random.Random('lol monster turns')
BLOCKS, ITEMS, MONSTERS, KINDS = 0x8203, 0x1cfd, 0x15fa, 0x1b5e
PARTY, PARTYX, DIR, LEVEL = 0x7fd0, 0x7fd2, 0x7fdf, 0x7fe5
# what of the data segment is compared
DS_PARTS = [(0x1f3b + 16 * 13, 0x1f3b + 16 * 14), (0x20d3, 0x20d5), (0x247d, 0x2481), (0x3842, 0x3845), (0x3e0c, 0x3e10),
            (0x4004, 0x4060), (0x4a9c, 0x4ae4), (0x4d5e, 0x4d62), (0x4d84, 0x4dcc), (BLOCKS, BLOCKS + 0x2800)]
STATES = [0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 6, 7, 7, 7, 7, 7, 8, 9, 10, 11, 12, 13, 14, 16]
ROUTINES = dict(notice='0d6c:0109', steer='0d6c:05f4', walk='0d6c:089e', clear='0d6c:059d', move='0d6c:0742',
                attack='0d6c:0f1e', flanked='0d6c:0fea', sidestep='0d6c:1050', chase='0d6c:1183', idle='0d6c:129f',
                standing='0d6c:12fc', fall='0d6c:1354', guard='0d6c:13c5', wander='0d6c:1419', sight='0d6c:156b',
                ranged='0d6c:1630', state='0d6c:0995')


def main():
    worlds = int(sys.argv[1]) if len(sys.argv) > 1 else 400
    e = Emu()
    reached, states = Counter(), Counter()

    def note(name, pick):
        return lambda emu, a: emu.drawn.append([name, *pick(a)])

    e.stub('0845:046c', None, 1)              # a mark for the picture: the remake redraws every frame
    e.stub('0845:1343', None, 5, note('script', lambda a: [a[0], a[1], a[3]]))
    e.stub('067a:02f5', None, 2, note('sound', lambda a: [a[0], a[1]]))
    e.stub('067a:0401', None, 2, note('cry', lambda a: [a[0]]))
    e.stub('070c:044a', None, 3, note('blow', lambda a: [a[0] & 0x7fff]))
    e.stub('13e8:03e9', None, 2, note('door', lambda a: [a[0]]))
    e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
    e.stub('0845:0631', None, 2)
    # a ranged attack: each kind's first call out names it
    e.stub('07bc:012d', None, 3, note('shot', lambda a: [a[0]]))
    e.stub('0845:06f8', None, 1)
    e.stub('0845:01c4', None, 3, note('shot', lambda a: [3]))
    e.stub('17d6:0006', None, 1, note('shot', lambda a: [1]))
    e.stub(addr_of('2d28:0034'), None, 4)
    e.stub(addr_of('2d46:0048'), None, 3)
    e.stub('070c:07f5', None, 5)
    e.stub(addr_of('2da0:002a'), None, 0, note('shot', lambda a: [4]))

    for name, where in ROUTINES.items():
        s, o = addr(where)
        e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, n: reached.update([n]), name, s * 16 + o, s * 16 + o)
    s, o = addr('0d6c:19a0')

    def at_switch(uc, a, size, ud):
        ss = uc.reg_read(UC_X86_REG_SS) * 16
        bp = uc.reg_read(UC_X86_REG_BP)
        ofs, seg = struct.unpack('<HH', uc.mem_read(ss + bp + 6, 4))
        states.update([uc.mem_read(seg * 16 + ofs + 0x14, 1)[0]])
    e.uc.hook_add(UC_HOOK_CODE, at_switch, None, s * 16 + o, s * 16 + o)

    def kind(k):
        at = KINDS + 0x53 * k
        rec = bytearray(0x53)
        rec[0] = rnd.randrange(2)
        rec[1] = rnd.choice([20, 40, 40, 56, 80])
        struct.pack_into('<H', rec, 0x0a, rnd.choice([0x40, 0x100, 0x180, rnd.randrange(8, 0x400)]))
        struct.pack_into('<HH', rec, 0x14, at + 2, 0x2803 + X.load)
        struct.pack_into('<H', rec, 0x3a, rnd.choice([10, 200, 1000]))
        rec[0x3c] = rnd.choice([0, 0, 1, 1, 2, 3])
        bits = sum(b for b, p in ((1, .25), (2, .3), (8, .08), (0x10, .3), (0x40, .25), (0x80, .5), (0x100, .4),
                                  (0x400, .08), (0x1000, .2)) if rnd.random() < p)
        struct.pack_into('<H', rec, 0x3e, bits)
        struct.pack_into('<H', rec, 0x44, rnd.randrange(1, 4))
        for j in range(5):
            struct.pack_into('<H', rec, 0x46 + 2 * j, rnd.choice([0x8005, 0x4007, 0x2001, 1, 3, 4, 7]))
        rec[0x50] = rnd.choice([0, 5, 9])
        rec[0x51] = rnd.randrange(1, 100)
        e.poke('fs', at, rec)

    def point(bx, by):
        pick = lambda: rnd.choice([0x80, 0x80, 0x80, 0x40, 0xc0, 0x60, 0xa0, 0x00])
        return ((bx & 31) << 8) | pick(), ((by & 31) << 8) | pick()

    def place_party(px, py):
        e.poke('ds', PARTY, struct.pack('<H', py * 32 + px))
        x, y = ((px << 8) | rnd.choice([0x80, 0x80, 0x40, 0xc0])), ((py << 8) | rnd.choice([0x80, 0x80, 0x40, 0xc0]))
        e.poke('ds', PARTYX, struct.pack('<HH', x, y))

    def walls_of(b, odds):
        wall = bytes(rnd.randrange(1, 12) if rnd.random() < odds else 0 for _ in range(4))
        e.poke('ds', BLOCKS + 10 * b, wall)

    def world():
        px, py = rnd.randrange(8, 24), rnd.randrange(8, 24)
        place_party(px, py)
        e.poke('ds', DIR, [rnd.randrange(4)])
        e.poke('ds', LEVEL, [rnd.choice([1, 2, 5, 0x1d])])
        e.poke('ds', 0x7fda, [rnd.getrandbits(8), 0])
        e.poke('ds', 0x7fd6, [rnd.choice([0, 0, 1]), 0])
        e.poke('ds', 0x3e0c, struct.pack('<I', rnd.getrandbits(32)))
        e.poke('ds', 0x3842, bytes(rnd.getrandbits(8) for _ in range(3)))
        e.poke('ds', 0x247d, struct.pack('<HH', rnd.randrange(2), rnd.randrange(11)))
        for w in range(12):
            e.poke('ds', 0x531e + w, [0 if not w else rnd.choice([1, 2, 3, 3, 8, 9, 0x10, 0x23, 0x21, 0x20])])
            e.poke('ds', 0x53be + w, [0 if not w else rnd.choice([0, 1, 1, 2])])
            e.poke('ds', 0x536e + w, [rnd.choice([0, 0, 0, 1])])
            e.poke('fs', 0x56 + w, [rnd.choice([0, 5, 5, 1])])
        # what the party's last view left in the column cache
        e.poke('ds', 0x4ae8, struct.pack('<H', rnd.randrange(4)))
        cache = b''.join(struct.pack('<HH', rnd.randrange(0, 12), rnd.randrange(8, 23)) if rnd.random() < 0.15 else b'\xff\xff\0\0'
                         for _ in range(18))
        e.poke('ds', 0x4a9c, cache)
        odds = rnd.choice([0, 0, 0.03, 0.1, 0.2])
        area = [(py + r) * 32 + px + c for r in range(-3, 4) for c in range(-3, 4)]
        for b in area:
            if rnd.random() < 0.6:
                walls_of(b, odds)
        e.poke('fs', 0x2c, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200]) for _ in range(4))))
        e.poke('fs', 0x38, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200]) for _ in range(4))))
        for k in range(3):
            kind(k)
        lists = {}
        n = rnd.choice([1, 2, 3, 4, 6, 8, 10])
        chosen = rnd.sample(range(30), n)
        for i in range(30):
            if i not in chosen:
                e.poke('fs', MONSTERS + 0x2e * i + 0x14, [0x10])
        hunting = rnd.random() < 0.4
        items = rnd.sample(range(1, 40), 10)
        for i in chosen:
            bx, by = px + rnd.randrange(-3, 4), py + rnd.randrange(-3, 4)
            if rnd.random() < 0.35:
                bx, by = px + rnd.choice([0, 0, 1, -1]), py + rnd.choice([1, -1, 0, 0])
                if rnd.random() < 0.7 and bx != px and by != py:
                    by = py
            if (bx, by) == (px, py):
                by += 1
            b = by * 32 + bx
            rec = bytearray(0x2e)
            x, y = point(bx, by)
            struct.pack_into('<HHH', rec, 0, 0, 0, 2)
            near = abs(bx - px) + abs(by - py) == 1
            face = {(0, 1): 0, (-1, 0): 2, (0, -1): 4, (1, 0): 6}.get((bx - px, by - py))
            if near and rnd.random() < 0.5:
                x = (x & 0xff00) | rnd.choice([0x80, 0x80, 0xc0 if bx < px else 0x40])
                y = (y & 0xff00) | rnd.choice([0x80, 0x80, 0xc0 if by < py else 0x40])
            struct.pack_into('<HHH', rec, 5, b, x, y)
            struct.pack_into('<HH', rec, 0x0c, *(point(bx, by) if rnd.random() < 0.5 else point(bx + rnd.randrange(-2, 3), by + rnd.randrange(-2, 3))))
            if rnd.random() < 0.3:
                struct.pack_into('<HH', rec, 0x0c, x, y)
            state = 7 if hunting and rnd.random() < 0.7 else rnd.choice(STATES)
            if near and rnd.random() < 0.3:
                state = rnd.choice([5, 8])
            rec[0x10] = rnd.randrange(8)
            rec[0x0b] = rnd.randrange(4)
            rec[0x13] = rnd.randrange(4)
            rec[0x14] = state
            rec[0x15] = rnd.choice([0, 0, 1, 2, 3, 6, 13])
            rec[0x16] = i
            rec[0x17] = rnd.randrange(8) if rnd.random() < 0.4 else rnd.choice([0, 2, 4, 6])
            rec[0x18] = rec[0x17] >> 1 if rnd.random() < 0.8 else rnd.randrange(4)
            if near and rnd.random() < 0.6:
                rec[0x17] = face
                rec[0x18] = face >> 1
            struct.pack_into('<H', rec, 0x19, rnd.choice([0, 0, 0, 0, 2, 8, 0x10, 0x20, 0x23]))
            struct.pack_into('<H', rec, 0x1b, rnd.choice([0, 0, 0, 0, 5, 0x8005]))
            struct.pack_into('<H', rec, 0x1d, rnd.choice([1, 5, 50, 900]))
            rec[0x1f] = rnd.randrange(3)
            struct.pack_into('<HH', rec, 0x21, KINDS + 0x53 * rnd.randrange(3), 0x2803 + X.load)
            rec[0x25] = rnd.choice([0, 0, 0, 0, 1, 2, 3, 0xff])
            rec[0x26] = rnd.randrange(3)
            rec[0x27] = rnd.choice([0, 0, 1, 2])
            if rnd.random() < 0.3 and items:
                it = items.pop()
                e.poke('fs', ITEMS + 16 * it, bytes(16))
                struct.pack_into('<H', rec, 0x28, it)
            e.poke('fs', MONSTERS + 0x2e * i, rec)
            lists.setdefault(b, []).append(i)
        for b, ids in lists.items():
            for k, i in enumerate(ids):
                e.poke('fs', MONSTERS + 0x2e * i, struct.pack('<H', 0x8000 | ids[k + 1] if k + 1 < len(ids) else 0))
            e.poke('ds', BLOCKS + 10 * b + 4, struct.pack('<HHBB', 0x8000 | ids[0], 0, 5, 0))
        return px, py, area, odds

    out, lost = [], 0
    for _ in range(worlds):
        e.reset()
        e.drawn = []
        px, py, area, odds = world()
        start = e.inputs
        steps, first = [], rnd.randrange(2)
        for t in range(24):
            e.inputs, e.drawn = [], []
            if t and rnd.random() < 0.2:
                dx, dy = rnd.choice([(1, 0), (-1, 0), (0, 1), (0, -1)])
                px, py = min(30, max(1, px + dx)), min(30, max(1, py + dy))
                place_party(px, py)
                e.poke('ds', DIR, [rnd.randrange(4)])
            if rnd.random() < 0.05:
                walls_of(rnd.choice(area), 0.5)
            arg = (first + t) & 1
            e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
            if e.run('0bbc:000a', [arg], count=3000000) is None:
                lost += 1
                break
            w = [c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in DS_PARTS)]
            steps.append(dict(a=arg, i=e.inputs, w=w, c=e.drawn))
        if steps:
            out.append(dict(i=start, s=steps))
    save('turns', out, lost)
    print('runs', sum(len(v['s']) for v in out))
    print('states at the switch', sorted(states.items()))
    print('routines entered', dict(reached))
    print('calls out', dict(Counter(c[0] for v in out for s in v['s'] for c in s['c'])))


def addr_of(spec):
    s, o = (int(v, 16) for v in spec.split(':'))
    return X.resolve(s + X.load, o)


if __name__ == '__main__':
    main()
