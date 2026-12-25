"""Unicorn vectors for the camp: who may study, the memorising window, scribing and resting, on synthetic parties."""
import gzip, json, random, struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import *
import oracle
from oracle import Emu, lin, poke, w16, DS

# name -> (address, words of arguments recorded); what a stub answers comes from a queue by name (0 when empty)
STUBS = {
    # asked
    'input': ('26a5:005a', 0), 'ask': ('62a9:243a', 1), 'key': ('2aad:038e', 0), 'char.test': ('1d1c:0163', 2),
    'text': ('62a9:13f7', 1),
    # done elsewhere
    'monsters.turn': ('18e6:0cc8', 1), 'damage.b': ('1de8:09b9', 2), 'camp.hours': ('6b9b:0858', 1),
    'camp.done': ('6b9b:0b9b', 1), 'char.redraw': ('2547:0991', 1), 'sprintf': ('1000:57ae', 8), 'print': ('2de7:060a', 1),
    'redraw.all': ('1d1c:0583', 0),
    # drawing
    'd.menu': ('62a9:1153', 0), 'd.close': ('62a9:1516', 0), 'd.item': ('62a9:1551', 0), 'd.line': ('62a9:0881', 0),
    'd.button': ('2658:01a2', 0), 'd.mark': ('1d1c:0454', 0), 'd.page': ('2a47:0169', 0), 'd.copy': ('29f3:000e', 0),
    'd.shape': ('2a29:000f', 0), 'd.text': ('182c:0898', 0), 'd.string': ('1d1c:07a7', 0), 'd.open': ('2bbe:0307', 0),
    'd.shut': ('2bbe:0332', 0), 'd.box': ('1d1c:0c21', 0), 'd.a': ('2de7:00b6', 0), 'd.b': ('2de7:0009', 0),
    'd.c': ('2aad:0480', 0), 'wait': ('2a16:000b', 0), 'delay': ('182c:0425', 0),
}
FAR = 0x80ca          # the menu draws through a far pointer here: aimed at a stub
STUBS['d.far'] = ('9700:0000', 0)


class Camp(Emu):
    def __init__(self):
        super().__init__()
        self.stubs = {lin(a): (n, c) for n, (a, c) in STUBS.items()}
        self.answers = {}
        self.hook_text = None
        self.uc.mem_write(lin('9700:0000'), b'\xcb')

    def _code(self, uc, addr, size, ud):
        self.count += 1
        s = self.stubs.get(addr)
        if s is None:
            return
        name, n = s
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        args = [self.rw(sp + 4 + 2 * i) for i in range(n)]
        if name == 'print' and self.hook_text is not None:
            at = self.rw(sp + 6) * 16 + self.rw(sp + 4)
            self.hook_text.append(bytes(uc.mem_read(at, 120)).split(b'\0')[0].decode('latin1'))
        q = self.answers.get(name)
        if name == 'input' and not q:
            raise RuntimeError('input ran out')
        ax = q.pop(0) if q else 0
        if not name.startswith('d.') and name not in ('wait', 'delay'):
            self.calls.append([name, args])
        uc.reg_write(UC_X86_REG_AX, ax & 0xffff)
        uc.reg_write(UC_X86_REG_DX, 0)
        ip, cs = self.rw(sp), self.rw(sp + 2)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def go(self, addr, args, pokes, answers):
        self.answers = {k: list(v) for k, v in answers.items()}
        if not answers and self.hook_text is None:
            self.hook_text = []
        return self.run(addr, args, pokes)


CHR = lambda c: 0xf580 + 0xf3 * c

def u8(r, lo, hi):
    return r.randint(lo, hi) & 255

def party(r, ready=False):
    """six random members with synthetic class, level and slot tables, and random items"""
    p = [w16(0x814a, 1), w16(0x8115, 0), w16(0xfe2c, 0), w16(FAR, 0), w16(FAR + 2, 0x9700 - 0x1000)]
    # tables of the executable the units read, replaced so that no byte of them reaches a vector
    p += [poke(0x35d4, *[r.choice([0, 1, 2, 4, 1, 2, 3, 0xff]) for _ in range(64)]),
          poke(0x1231, *[r.choice([0, 2, 4, 6, 6]) for _ in range(16)]),
          poke(0x62fe, *[r.choice([0, 1, 1, 2, 3]) for _ in range(60)]), poke(0x6330, *[r.choice([0, 0, 1, 2]) for _ in range(40)]),
          poke(0x6358, *[r.choice([0, 0, 1, 2]) for _ in range(60)]), poke(0x6394, *[r.choice([0, 1, 1, 2, 3]) for _ in range(60)]),
          poke(0x62af, *([r.randint(1, 5) for _ in range(25)] + [0])),
          poke(0x62c9, *([r.randint(1, 5) for _ in range(25)] + [0])),
          poke(0x7f40, *[0x30 + r.choice([0, 0, 1, 3, 5]) for _ in range(6)])]
    p += [w16(0x1344 + 0x13 * v, v) for v in range(52)]
    for c in range(6):
        o = CHR(c)
        hp_max = r.randint(1, 60)
        hp = r.choice([hp_max, hp_max, r.randint(1, hp_max), r.randint(-12, 0), 0, -10])
        lists = []
        for _ in range(60):
            v = r.choice([0] * 6 + [r.randint(1, 24), -r.randint(1, 24), 2, 15, 20, -2, -15, -20, 24, -24])
            lists.append(v & 255)
        p += [poke(o + 1, r.choice([1, 1, 1, 1, 0, 3, 5])), poke(o + 2, r.choice([65, 65, 65, 0])), poke(o + 0x13, u8(r, 3, 20)),
              poke(o + 0x1b, hp & 255), poke(o + 0x1c, hp_max), poke(o + 0x20, r.choice([2, r.randrange(16)])),
              poke(o + 0x23, r.choice([0, 1, 4, 5, 6, 100, 100, 100])), poke(o + 0x24, *[r.randint(1, 11) for _ in range(3)]),
              poke(o + 0x37, *lists), poke(o + 0x73, *struct.pack('<I', r.getrandbits(32) & r.getrandbits(32))),
              ]
        slots = [0] * 27
        for _ in range(r.choice([0, 1, 2, 4, 8])):
            slots[r.randrange(27)] = 1 + r.randrange(40)
        if r.random() < 0.6:
            slots[r.randrange(27)] = 40 + r.randrange(2)          # a spell book
        p.append(poke(o + 0x77, *struct.pack('<27H', *slots)))
    for i in range(1, 42):
        kind = 0x1d if i >= 40 else r.choice([0x22, 0x22, 1, 0x2f])
        p.append(poke(0x8dd0 + 14 * i + 4, kind))
        p.append(poke(0x8dd0 + 14 * i + 6, i, 0))
        p.append(poke(0x8dd0 + 14 * i + 0xd, r.choice([1, 2, 3, 4, 5, 6, 7, 8, 12, 25, 0])))
    return p

JOBS = {'memorize': 0x17, 'pray': 0x1a, 'scribe': 0x31}

def u_who(r, e):
    e.hook_text = None
    p = party(r)
    job = r.choice(list(JOBS))
    k = r.randrange(6)
    ax, w, calls = e.go('62a9:0416', [JOBS[job], 0], p, {'input': [0x8013 + k, 0x8012]})
    text = [a[0] for n, a in calls if n == 'text']
    return dict(job=job, k=k, ax=ax, pokes=p, writes=[], calls=[['text', text]])

UP, DOWN, TOP, BOTTOM, PREV, NEXT, CLOSE = 0x60, 0x62, 0x5b, 0x5d, 0x5c, 0x66, 0x801a

def u_window(r, e):
    p = party(r)
    ch, cleric = r.randrange(6), r.randrange(2)
    o = CHR(ch)
    # a class that has the school (the window is only opened for such)
    cls = r.randrange(16)
    other = r.choice([0xff, 0, 3])
    place = [other, other, other]
    place[r.randrange(3)] = 2 if cleric and r.random() < 0.6 else (4 if cleric else 1)
    p += [poke(o + 0x20, cls), poke(0x35d4 + 4 * cls, *place)]
    cmds = []
    for _ in range(r.randrange(2, 25)):
        cmds.append(r.choice([0x801b + r.randrange(5), 0x8020, 0x8020, 0x8020, 0x0d, 0x2b, 0x61, 0x0c, 0x42, UP, DOWN, DOWN,
                              TOP, BOTTOM, PREV, NEXT, 0x8019]))
    cmds.append(r.choice([CLOSE, CLOSE, 0x6e]))
    ring = r.choice([0, 0, 1])
    ax, w, calls = e.go('62a9:097a', [ch, cleric], p, {'input': list(cmds), 'char.test': [ring]})
    return dict(ch=ch, cleric=cleric, cmds=cmds, ring=ring, pokes=p, writes=w, calls=[])

def u_scribe(r, e):
    p = party(r)
    ch = r.randrange(6)
    # members 0..5: make sure somebody may scribe and several scrolls are about
    p += [poke(0x1231, *([2] * 16))]
    for c in range(6):
        p += [poke(CHR(c) + 1, 1), poke(CHR(c) + 0x1b, 20), poke(CHR(c) + 0x23, 100), poke(CHR(c) + 0x73, *struct.pack('<I', r.choice([0, 0, 5, r.getrandbits(8)])))]
    p.append(poke(CHR(ch) + 0x77 + 2 * 26, 40, 0))                # the book
    others = r.choice([0, 1, 2])
    cmds = []
    for _ in range(r.randrange(1, 12)):
        cmds.append(r.choice([0x2b, 0x2b, 0x3d, 0x61, UP, DOWN, DOWN]))
    cmds.append(0x8023)
    try:
        ax, w, calls = e.go('62a9:1691', [], p, {'input': [0x8013 + ch] + list(cmds)})
    except RuntimeError:
        return None
    return dict(ch=ch, cmds=cmds, pokes=p, writes=w, calls=[['text', [a[0] for n, a in calls if n == 'text']], *[c for c in calls if c[0] == 'char.redraw']])

def u_rest(r, e):
    p = party(r)
    p += [poke(0x8492, *struct.pack('<I', r.randrange(1 << 24))), poke(0x8784, *struct.pack('<I', r.getrandbits(32))),
          w16(0xfbca, 0x210), poke(0xf442, 0)]
    near_at = r.random()
    for i in range(30):
        p.append(w16(0x8a82 + 28 * i + 2, 0x210 + 32 * 8 + i % 4))
    if near_at < 0.08:
        p.append(w16(0x8a82 + 28 * r.randrange(30) + 2, 0x210 + r.choice([0, 1, -1, 32, -32, 33])))
    # few or many things to do
    mode = r.randrange(4)
    for c in range(6):
        o = CHR(c)
        if mode == 0:          # nothing to learn
            p.append(poke(o + 0x37, *([0] * 60)))
        elif mode == 1:        # a hurt party with healers
            hp_max = r.randint(20, 60)
            p += [poke(o + 0x1b, r.randint(1, hp_max)), poke(o + 0x1c, hp_max), poke(o + 0x23, 100), poke(o + 1, 1),
                  poke(o + 0x55, *[r.choice([0, 2, 15, 20, 2, -2, -15, 7]) & 255 for _ in range(30)])]
        elif mode == 2:        # a long stay: hurt, little food
            hp_max = r.randint(20, 60)
            p += [poke(o + 0x1b, r.randint(1, 8)), poke(o + 0x1c, hp_max), poke(o + 0x23, r.choice([0, 0, 5, 100])),
                  poke(o + 1, 1), poke(o + 0x37, *([0] * 60))]
    ans = {'ask': [r.choice([1, 1, 1, 0]) for _ in range(12)],
           'key': [0] * r.choice([400, 400, r.randrange(1, 60)]) + [1] * 3,
           'char.test': [0] * 4000 if r.random() < 0.8 else [r.choice([0, 1, 0xffff]) for _ in range(4000)]}
    try:
        e.limit = 3000000
        ax, w, calls = e.go('6b9b:0000', [], p, ans)
    except RuntimeError:
        return None
    w = [run for run in w if not (0xfe6e <= run[0] < 0xfeee)]
    out, tests = [], []
    for n, a in calls:
        if n == 'sprintf':            # which message, who, what
            fmt, who = a[2], (a[4] - 0xf582) // 0xf3
            if fmt == 0x7f67:
                out.append(['camp.healed', [who, (a[6] - 0xf582) // 0xf3]])
            elif fmt in (0x7f46, 0x7f55):
                out.append(['camp.learnt', [who, a[6] + (0 if fmt == 0x7f55 else 0), int(fmt == 0x7f46)]])
        elif n == 'print':
            if a[0] == 0x7f93:
                out.append(['camp.monsters', []])
        elif n == 'camp.done':
            out.append([n, []])
        elif n in ('monsters.turn', 'damage.b', 'camp.hours', 'ask', 'char.redraw'):
            out.append([n, a])
    used = {'ask': ans['ask'][:sum(1 for n, a in calls if n == 'ask')],
            'key': [i for i, v in enumerate(ans['key'][:sum(1 for n, a in calls if n == 'key')]) if v],
            'char.test': [ans['char.test'][i] for i in range(min(sum(1 for n, a in calls if n == 'char.test'), 4000))]}
    if not any(used['char.test']):
        used['char.test'] = []
    return dict(ax=ax, mode=mode, pokes=p, writes=w, calls=out, answers=used)

NAMES = 0x2f28          # the segment the item names are loaded to, 35 bytes each

def word(r):
    return ''.join(r.choice('abcdefgh') for _ in range(r.randint(1, 6)))

def u_name(r, e):
    """1bd2:05b5 with made-up names, words and formats"""
    def put(o, t):
        return poke(o, *t.encode(), 0)
    names = [word(r) if r.random() < 0.7 else '' for _ in range(16)]
    for i, n in enumerate(names):
        e.uc.mem_write(NAMES * 16 + 35 * i, n.encode().ljust(35, b'\0'))
    p = [put(0x3926, 'c %s %d'), put(0x3933, '%s p%d'), put(0x393a, 'ms'), put(0x3946, 'cs'), put(0x3954, 'rg'),
         put(0x3959, 'pt'), put(0x3960, 'wd'), put(0x3965, '%s o %s')]
    for base, span in ((0x37b4, 40), (0x37e1, 40), (0x3837, 40)):
        p.append(poke(base, *b''.join(word(r).encode() + b'\0' for _ in range(12))[:span], 0))
    for v in range(12):
        p += [w16(0x1278 + 4 * v, 0x6000 + 8 * v), put(0x6000 + 8 * v, word(r)), w16(0x12e0 + 4 * v, 0x6100 + 8 * v), put(0x6100 + 8 * v, word(r))]
    kind = r.choice([0, 1, 2, 3, 9, 10, 14, 16, 18, 4, 11, 17])
    value = r.randint(-3, 3) if kind < 4 else r.randrange(4)
    p += [poke(0xa9f0 + 16 * 5 + 0xe, kind | r.choice([0, 0x80]), 0),
          poke(0x8dd0 + 14 * 3, r.randrange(16), r.randrange(16), r.choice([0, 0x40, 0x40, 0x41]), 0, 5), poke(0x8dd0 + 14 * 3 + 0xd, value & 255)]
    out = []
    e.hook_text = out
    kept = {a: e.stubs.pop(lin(a)) for a in ('1000:57ae', '1d1c:07a7')}     # here the program's own routines run
    ax, w, calls = e.go('1bd2:05b5', [3], p, {})
    for a, v in kept.items():
        e.stubs[lin(a)] = v
    return dict(names=names, pokes=p, said=out[-1], writes=[], calls=[])

UNITS = {'name': (u_name, 200), 'who': (u_who, 400), 'window': (u_window, 300), 'scribe': (u_scribe, 120), 'rest': (u_rest, 160)}

if __name__ == '__main__':
    for name, (fn, n) in UNITS.items():
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        r, out, failed = random.Random(62 + len(name)), [], 0
        e = Camp()
        while len(out) < n:
            v = fn(r, e)
            if v is None:
                failed += 1
                e = Camp()
                assert failed < n, name
                continue
            out.append(v)
        with gzip.GzipFile(f'vectors/camp-{name}.json.gz', 'wb', mtime=0) as f:
            f.write(json.dumps(out, separators=(',', ':')).encode())
        print(name, len(out), 'failed', failed)
