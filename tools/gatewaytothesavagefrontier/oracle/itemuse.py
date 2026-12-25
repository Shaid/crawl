"""Spells out of items: the game's 0x30A88 with the casting stubbed (what is
asked, what is spent) and whole (level and no forgetting), its scroll list
0x3C77E and the computer's choice 0x162BA.

Writes vectors/itemuse.json.gz (made-up fighters and items; the game's spell
table is read by the test from the user's file and never stored).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/itemuse.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from ai import RECORDS, RSIZE  # noqa: E402
from gsf import SYN  # noqa: E402
from spells import Casting, EFFECTS  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/itemuse.json.gz'
BAG, TYPES_N, ISIZE = SYN + 0x2F000, 128, 0x50
FLAG = SYN + 0x32100
# fight spells and two that are not, for the items of made-up fighters
WRITTEN = [1, 3, 4, 9, 15, 20, 21, 23, 47, 58, 5, 31, 6]


class Items(Casting):
    def __init__(self):
        super().__init__()
        g = self.g
        # the lists are followed for real
        if 0x299EA in g.stubs:
            g.uc.hook_del(g.stubs.pop(0x299EA))
        for at in (0x28D70, 0x2AD80, 0x2BD48, 0x3C344):
            if at not in g.stubs:
                g.stub_at(at, 'q') if at != 0x3C344 else g.stub_at(at, 'listed', 'b')
        self.chosen_spell = 0
        g.stub_at(0x3123E, 'menu', ret=lambda: self.chosen_spell)

    def held_item(self, i, k, kind, spell):
        rnd = self.r
        b = bytearray(ISIZE)
        b[0x2E] = kind
        b[0x31] = rnd.choice([0xD2, 0xD3, 0xD4, 0xD1, 5])
        b[0x35] = rnd.choice([0, 1, 1])
        b[0x36] = rnd.choice([0, 0, 1])
        b[0x3A] = rnd.choice([0, 1, 3])
        b[0x3F] = rnd.choice([0, 1, 2, 5])
        b[0x40] = spell
        b[0x41] = rnd.choice([0, 0, 0, 0x80 | rnd.randrange(8)])
        if 11 <= self.kinds[kind] <= 13:
            for at in (0x3F, 0x40, 0x41):
                b[at] = rnd.choice([0, spell, rnd.choice(WRITTEN), 0x80 | spell])
        return b

    def bag(self, i, items):
        """link the items to fighter i's record"""
        g = self.g
        prev = RECORDS + i * 0x200 + 0x152
        g.w32(prev, 0)
        for k, b in enumerate(items):
            at = BAG + i * 0x400 + k * ISIZE
            g.w(at, b)
            g.w32(prev, at)
            prev = at + 0x2A

    def bag_after(self, i):
        g, out = self.g, []
        at = g.r32(RECORDS + i * 0x200 + 0x152)
        while at:
            b = bytearray(g.r(at, ISIZE))
            link = int.from_bytes(b[0x2A:0x2E], 'big')
            b[0x2A:0x2E] = bytes(4)
            out.append([(at - BAG - i * 0x400) // ISIZE, b.hex()])
            at = link
        return out

    def made(self, count):
        """item types (only the class byte) and the actor's items"""
        rnd = self.r
        self.kinds = [rnd.choice([1, 5, 10, 11, 12, 13, 14, 20]) for _ in range(8)]
        items = []
        for k in range(count):
            items.append(self.held_item(0, k, rnd.randrange(8), rnd.choice(WRITTEN + [0, 0x39, 0x40])))
        types = bytearray(TYPES_N * 16)
        for k, c in enumerate(self.kinds):
            types[k * 16] = c
        self.g.w(self.a4(0x225A), types)
        return items

    def person(self, i):
        g, rnd = self.g, self.r
        at = RECORDS + i * 0x200
        put = lambda off, value: g.w8(at + off, value)
        put(0x74, rnd.choice([7, 7, 0, 2]))
        for k in range(8):
            put(0x10A + k, rnd.choice([0, 0, 0, 1, 3, 10, 12]))
            put(0x112 + k, rnd.choice([0, 0, 0, 0, 2]))
        put(0xE6, rnd.choice([0, 1, 3]))
        put(0xE5, rnd.choice([0, 2, 5]))

    def use_case(self, full):
        g, rnd = self.g, self.r
        v = self.setup()
        n, me = len(v['f']), v['actor']
        self.heap = self.heap_start
        if full:
            for i in range(n):
                at = RECORDS + i * 0x200
                for off in (0x11B, 0x11C, 0x74, 0xE5):
                    g.w8(at + off, 0)
                for k in range(8):
                    g.w8(at + 0x10A + k, rnd.choice([0, 1, 3, 9]))
                    g.w8(at + 0x112 + k, 0)
                for k in range(84):
                    g.w8(at + 0x1E + k, 0)
                for k in range(3):
                    g.w8(at + 0x1E + k, rnd.choice(WRITTEN))
                g.w32(at + 0xF2, 0)
                if i == me and rnd.random() < 0.1:
                    a = EFFECTS + i * 0x100
                    g.w(a, bytes([0x4A, 0, 0, 0, 1, 0, 0, 0, 0, 0]))
                    g.w32(at + 0xF2, a)
        else:
            self.person(me)
        items = self.made(3)
        which = rnd.randrange(len(items))
        item = items[which]
        if full:
            spell = rnd.choice([1, 3, 4, 9, 15, 20, 21, 23, 47, 58])
            kind = next((k for k, c in enumerate(self.kinds) if not 11 <= c <= 13), None)
            if kind is None:
                self.kinds[0] = 1
                g.w8(self.a4(0x225A), 1)
                kind = 0
            item[0x2E], item[0x40], item[0x41], item[0x3F] = kind, spell, 0, rnd.choice([0, 1, 3])
        self.bag(me, items)
        v['kinds'], v['items'], v['item'] = list(self.kinds), [b.hex() for b in items], which
        self.chosen_spell = rnd.choice([0, item[0x3F] & 0x7F, item[0x40] & 0x7F, item[0x41] & 0x7F])
        v['menu'] = self.chosen_spell
        mode = 5 if full else rnd.choice([5, 5, 4])
        v['mode'] = mode
        v['flag'] = 0
        v['wrote'] = rnd.choice([0, 1])
        v['asked'] = []
        hook = None
        if full:
            many = {1: n, 21: rnd.randrange(1, n + 1), 23: rnd.randrange(1, min(4, n) + 1), 47: 1, 9: 1}.get(item[0x40], 1)
            self.chosen = rnd.sample(range(n), many) if rnd.random() > 0.1 else []
            v['chosen'] = list(self.chosen)
            if self.chosen:
                at = bytes(g.r(self.a4(0x25E4) + 6 * (self.chosen[0] + 1), 6))
                g.w8(self.a4(0x1A1A), at[1])
                g.w8(self.a4(0x1A19), at[3])
            for i, f in enumerate(v['f']):
                at = RECORDS + i * 0x200
                f['record'] = bytearray(g.r(at, RSIZE)).hex()
                f['effects'] = self.effects_of(i)
        else:
            v['f'][me]['record'] = bytearray(g.r(RECORDS + me * 0x200, RSIZE)).hex()

            def cast():
                _, ident, quick, _, out = g.calls.pop()
                v['asked'].append(ident)
                g.w8(out, v['wrote'])
                return 0

            hook = g.uc.hook_add(*self.stub_args(0x3CFAA, 'bbbl', cast))
        g.w32(self.a4(0x2A1A), RECORDS + me * 0x200)
        g.w32(self.a4(0x293E), SYN + 0x33000)
        for off, size in ((0xB36, 4), (0x1A17, 2), (0x1A42, 3), (0xB4E, 4), (0x9F2, 1)):
            g.w(self.a4(off), bytes(size))
        g.w8(self.a4(0x29D6), mode)
        g.w8(FLAG, v['flag'])
        self.picks.clear()
        g.calls.clear()
        g.call(0x30A88, ('l', BAG + me * 0x400 + which * ISIZE), ('l', FLAG), count=20_000_000)
        v['spent'] = g.r(FLAG, 1)[0]
        v['left'] = self.bag_after(me)
        v['turn_over'] = 0
        if hook is not None:
            g.uc.hook_del(hook)
        g.w8(self.a4(0x29D6), 5)
        if full:
            out = self.after(v)
            for i, f in enumerate(out['f']):
                f['after']['effects'] = self.effects_of(i)
                rec = bytearray.fromhex(f['after']['record'])
                for off in (0xF2, 0x152):
                    rec[off:off + 4] = bytes(4)
                f['after']['record'] = rec.hex()
                before = bytearray.fromhex(f['record'])
                for off in (0xF2, 0x152, 0x156, 0x182, 0x186, 0x18E, 0x192):
                    before[off:off + 4] = bytes(4)
                f['record'] = before.hex()
        else:
            out = {'record': v['f'][me]['record'], 'picks': list(self.picks)}
            for key in ('kinds', 'items', 'item', 'menu', 'mode', 'flag', 'wrote', 'asked', 'spent', 'left'):
                out[key] = v[key]
            return out
        out.pop('types', None)
        return out

    def choice_case(self):
        g, rnd = self.g, self.r
        v = self.setup()
        me = v['actor']
        items = self.made(rnd.randrange(1, 5))
        # the reach and range of a spell look at the actor's levels
        for k in range(8):
            g.w8(RECORDS + me * 0x200 + 0x10A + k, rnd.choice([0, 1, 5]))
        self.bag(me, items)
        may = rnd.choice([0, 1, 1, 1])
        g.w8(g.r32(RECORDS + me * 0x200 + 0x192) + 2, may)
        v['may'], v['kinds'], v['items'] = may, list(self.kinds), [b.hex() for b in items]
        v['f'][me]['record'] = bytearray(g.r(RECORDS + me * 0x200, RSIZE)).hex()
        picked = []

        def use():
            _, item, _ = g.calls.pop()
            picked.append((item - BAG - me * 0x400) // ISIZE)
            return 0

        hook = g.uc.hook_add(*self.stub_args(0x30A88, 'll', use))
        g.w32(self.a4(0x2A1A), RECORDS + me * 0x200)
        self.picks.clear()
        g.calls.clear()
        g.call(0x162BA, ('l', RECORDS + me * 0x200), count=20_000_000)
        g.uc.hook_del(hook)
        v['picked'] = picked[0] if picked else None
        v['picks'] = list(self.picks)
        return v

    def stub_args(self, target, args, ret):
        """a stub that can be taken off again"""
        g = self.g
        g.stub_at(target, 'held', args, ret=ret)
        hook = g.stubs.pop(target)
        g.uc.hook_del(hook)
        from unicorn import UC_HOOK_CODE
        from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_PC

        def run(uc, address, size, user):
            sp = uc.reg_read(UC_M68K_REG_A7)
            p, vals = sp + 4, []
            for c in args:
                if c == 'b':
                    vals.append(g.r(p, 1)[0]); p += 2
                else:
                    vals.append(g.r32(p)); p += 4
            g.calls.append(('held', *vals))
            uc.reg_write(UC_M68K_REG_D0, ret())
            uc.reg_write(UC_M68K_REG_PC, g.r32(sp))
            uc.reg_write(UC_M68K_REG_A7, sp + 4)

        return (UC_HOOK_CODE, run, None, target, target)


def main():
    w = Items()
    w.heap_start = w.heap
    uses = [w.use_case(False) for _ in range(900)]
    casts = [w.use_case(True) for _ in range(150)]
    choices = [w.choice_case() for _ in range(300)]
    for row in casts + choices:
        row.pop('types', None)
    OUT.write_bytes(gzip.compress(json.dumps({'uses': uses, 'casts': casts, 'choices': choices}, separators=(',', ':')).encode(), mtime=0))
    print('spent', sum(1 for r in uses if r['spent']), 'asked', sum(1 for r in uses if r['asked']),
          'chosen', sum(1 for r in choices if r['picked'] is not None), OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
