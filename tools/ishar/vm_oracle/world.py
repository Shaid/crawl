"""
A synthetic interpreter state: scripts with resources, four entities, two screens with sprite elements, strings and
variables, all drawn from a seeded generator. Every byte here is made up.
"""
import random

TABLE, ATENT, SPRITES = 0x70000, 0x58000, 0x90000
MAIN, ME, E2, E3 = 0x60800, 0x51000, 0x53000, 0x55000
ENTITIES = [(0, MAIN), (6, ME), (12, E2), (18, E3)]
SCRIPTS = [(0x71000, 1), (0x72000, 5), (0x73000, 9)]
SCREENS = [0x400, 0x460]
CODE = 0x40000
STR = [0xF74C, 0xF84C, 0xF94C]
EVAL = 0xEE30
STACK_AT = -0x90
# regions filled with random bytes before the structures below are written over them
FILL = [(0x364C, 0x3660), (0x3C00, 0x4500), (0x852A, 0x853A), (0x897E, 0x8A7E), (0x9176, 0x91C6),
        (0xAEA0, 0xAEB4), (0xB4C0, 0xB6B0), (0xEE00, 0xEE50), (0xEE8C, 0xEF00), (0xF28C, 0xF500), (0xF700, 0xFA50),
        (0x50C00, 0x51800), (0x52C00, 0x53800), (0x54C00, 0x55800), (0x60400, 0x61800)]


class World:
    def __init__(self, seed):
        self.r = random.Random(seed)
        self.pokes = []

    def b(self, a, *v):
        self.pokes.append((a, bytes(x & 0xFF for x in v)))

    def w(self, a, *v):
        for i, x in enumerate(v):
            self.b(a + 2 * i, x >> 8, x)

    def l(self, a, v):
        self.w(a, (v >> 16) & 0xFFFF, v & 0xFFFF)

    def small(self, n=60):
        return self.r.randint(-n, n)

    def nuls(self, lo, hi, every=24):
        a = lo
        while True:
            a += self.r.randint(1, every)
            if a >= hi:
                return
            self.b(a, 0)

    def build(self):
        r = self.r
        self.nuls(0xF74C, 0xFA48)
        for _, vram in ENTITIES:
            self.nuls(vram + 0x20, vram + 0x800)
        self.scripts()
        self.entities()
        self.screens()
        self.globals()
        return self

    # ------------------------------------------------------------ scripts
    def scripts(self):
        r = self.r
        self.sizes = {}
        for base, sid in SCRIPTS:
            self.pokes.append((base, bytes(r.randbytes(0x800))))
            self.w(base, sid)
            self.b(base + 2, r.randrange(0x20))
            self.w(base + 4, 0x40)
            self.l(base + 6, r.choice([0, 0x60]))
            self.l(base + 0x0A, r.choice([0, 0x80]))
            self.l(base + 0x0E, 0x100)
            self.w(base + 0x12, 0x40, 0x180, 0x20)
            d = base + 0x100
            bitmaps, forms, sounds = d + 0x20, d + 0x60, d + 0x200
            self.l(d, bitmaps - d)
            self.w(d + 4, 8)
            self.l(d + 6, forms - d)
            self.w(d + 0x0A, 6)
            self.l(d + 0x0C, sounds - d)
            self.w(d + 0x10, 3)
            # bitmaps: plain, plain, scaled reference, composite, palette ...
            kinds = [0, 0, 3, 0xFF, 0xFE, 2, 0x10, 0xFF]
            at = d + 0x40 + 0x200
            res = base + 0x400
            for i, k in enumerate(kinds):
                entry = bitmaps + 4 * i
                self.l(entry, (res - entry) & 0xFFFFFFFF)
                if k in (0, 2, 0x10):
                    self.b(res, k, r.randrange(256))
                    self.w(res + 2, r.randrange(4, 64), r.randrange(4, 48))
                elif k == 3:
                    self.b(res, 3, r.randrange(2))
                    self.w(res + 2, -r.randrange(1, 3), self.small(20), self.small(20))
                elif k == 0xFF:
                    n = r.randrange(1, 3) if i == 3 else 2
                    self.b(res, 0xFF, n - 1 if r.random() < 0.5 else n)
                    for j in range(3):
                        child = r.choice([0, 1, 5]) | r.choice([0, 0, 0x8000])
                        self.w(res + 2 + 8 * j, child, self.small(30), self.small(30), self.small(30))
                else:
                    self.b(res, 0xFE, r.choice([0, 3]), r.randrange(32), 0)
                res += 0x30
            # forms: byte boxes, word boxes, a composite, another kind
            f = forms + 0x20
            for i, k in enumerate([0, 1, 0, -1, 0, 1]):
                self.w(forms + 2 * i, f - forms)
                if k == 0:
                    self.w(f, 0, r.choice([1, 2, 3, 0xFFFF]))
                    self.b(f + 4, self.small(30), self.small(30), self.small(30), self.small(90), self.small(90),
                           self.small(90))
                elif k == 1:
                    self.w(f, 0x0100, r.choice([1, 2, 3, 0xFFFF]), self.small(30), self.small(30), self.small(30),
                           self.small(90), self.small(90), self.small(90))
                else:
                    self.b(f, 0xFF, 2)
                    self.w(f + 2, r.choice([0, 1, -1]), r.choice([2, 4, 5]))
                f += 0x20
            for i, k in enumerate([1, 4, 2]):
                entry = sounds + 4 * i
                snd = sounds + 0x20 + 0x20 * i
                self.l(entry, snd - entry)
                self.b(snd, k, r.randrange(1, 20))
                self.l(snd + 2, r.randrange(0x20, 0x4000))
            # vector table for orientation
            self.b(base + 0x300, 0)
            n = r.randrange(1, 8)
            self.b(base + 0x301, n, *[self.small(2) for _ in range(3 * (n + 1))])
        self.n_scripts = len(SCRIPTS)
        for i, (base, _) in enumerate(SCRIPTS):
            self.l(TABLE + 4 * i, base)

    # ------------------------------------------------------------ entities
    def entities(self):
        r = self.r
        for i, (h, vram) in enumerate(ENTITIES):
            self.l(ATENT + h, vram)
            self.w(ATENT + h + 4, ENTITIES[i + 1][0] if i < 3 else 0)
        # free slots
        for h in range(24, 48, 6):
            self.l(ATENT + h, 0)
            self.w(ATENT + h + 4, h + 6 if h < 42 else 0)
        world = r.randrange(3)
        for h, vram in ENTITIES:
            base, sid = SCRIPTS[0] if h == 0 else r.choice(SCRIPTS)
            self.w(vram, self.small(), self.small(), self.small(), world if r.random() < 0.85 else world + 1)
            self.b(vram + 9, self.small(1), self.small(1), self.small(1), r.randrange(3))
            self.w(vram - 0x0A, STACK_AT)
            q = -0x44 - 2 * r.randrange(6)
            self.w(vram - 0x1C, q)
            self.w(vram - 0x1E, q if r.random() < 0.3 else -0x44 - 2 * r.randrange(6))
            self.w(vram - 0x0C, r.choice([0, 0, STACK_AT - 4]))
            self.l(vram - 8, base + 0x42)
            self.w(vram - 0x0E, h)
            self.w(vram - 0x10, sid)
            self.l(vram - 0x14, base)
            self.w(vram - 0x16, r.choice(SCREENS + [SCREENS[0]]))
            self.w(vram - 0x18, 0)
            self.w(vram - 0x1A, r.choice([-1, 0, 1, 2, 3, 4]))
            self.w(vram - 0x20, r.choice([0, 0x300 + 0]))
            self.b(vram - 0x2E, r.randrange(0x20))
            self.b(vram - 3, r.choice([0, 0, 1]))
            self.b(vram - 1, r.randrange(1, 3))
            self.b(vram - 2, r.randrange(1, 3))
            self.b(vram - 4, r.choice([0, 1, 0xFF]))
            self.b(vram - 0x24, r.choice([0, 1, 2, 3, 0x80]))
            for o in range(8):
                self.l(vram + STACK_AT - 4 + 4 * o, CODE + 0x100 + r.randrange(64))

    # ------------------------------------------------------------ screens and sprite elements
    def el(self, d):
        return SPRITES + d

    def screens(self):
        r = self.r
        heads = [0x24 * 4, 0x24 * 5]
        for i, s in enumerate(SCREENS):
            a = MAIN + s
            self.b(a, r.choice([0, 0, 0x80, 0x20, 0x40]) if r.random() < 0.5 else 0)
            self.b(a + 1, r.choice([0, 0x80, 0x10, 0x04, 0x90, 0x20, 0x40, 0x08, 0x18]))
            self.w(a + 2, heads[i], SCREENS[1] if i == 0 else 0)
            x, y = 16 * r.randrange(3), r.randrange(30)
            wd, ht = 16 * r.randrange(8, 17) - 1, r.randrange(60, 160)
            self.w(a + 6, self.small(), self.small(), self.r.randrange(40, 200), self.r.randrange(40, 120), x, y, wd,
                   ht, self.small(20), self.small(20), self.small(20))
            self.b(a + 0x1C, r.choice([0, 1, 2]), r.choice([0xFF, 6, 7]), r.randrange(1, 8), r.randrange(8))
            self.b(a + 0x20, *[self.small(3) for _ in range(9)])
            self.w(a + 0x2A, self.small(5), self.small(5), self.small(5))
            h = self.el(heads[i])
            self.b(h, 0, r.randrange(4))
            self.w(h + 6, 0)
            self.w(h + 0x0C, x, y, 0x7FFF)
            self.w(h + 0x16, x + wd, y + ht)
        self.heads = heads
        bitmaps = [(base + 0x120 + 4 * i) for base, _ in SCRIPTS for i in (0, 1, 5)]
        count = r.randrange(0, 9)
        elems = []
        d = 0x24 * 8
        for k in range(count):
            d += 0x24
            h, vram = r.choice(ENTITIES[1:] + [ENTITIES[1], ENTITIES[1]])
            elems.append({"d": d, "vram": vram, "screen": r.randrange(2), "num": r.choice([0, 0, 1, 2]),
                          "state": r.choice([0, 0, 1, 2, 0xFF]), "depth": r.choice([0, 1, 5, 5, 20, -1]),
                          "order": r.choice([0, 0, 1])})
        for e in elems:
            a = self.el(e["d"])
            self.b(a, e["state"], e["num"])
            self.w(a + 2, SCREENS[e["screen"]])
            entry, pend = r.choice(bitmaps), r.choice(bitmaps)
            self.l(a + 8, entry | (r.randrange(2) << 24))
            self.l(a + 0x12, pend | (r.randrange(2) << 24))
            self.w(a + 0x0C, r.randrange(-30, 200), r.randrange(-20, 120), e["depth"])
            self.w(a + 0x16, self.small(), self.small(), r.randrange(-10, 80))
            self.b(a + 0x1C, r.choice([0, 1, 0xFF]), self.small(3))
            self.w(a + 0x1E, r.choice([-1, -1, -1, 3, 7]))
            self.b(a + 0x20, e["order"], r.choice([0, 0, 0x80]), r.choice([0, 0, 0, 2]), r.choice([0xFF, 2]))
        # screen lists: the drawn order is far to near
        for i in range(2):
            mine = sorted((e for e in elems if e["screen"] == i), key=lambda e: (-e["depth"], -e["order"], -e["num"]))
            prev = self.el(heads[i])
            for e in mine:
                self.w(prev + 6, e["d"])
                prev = self.el(e["d"])
            self.w(prev + 6, 0)
        # entity lists: by screen then number, both descending
        for h, vram in ENTITIES:
            mine = sorted((e for e in elems if e["vram"] == vram), key=lambda e: (-SCREENS[e["screen"]], -e["num"]))
            prev = vram - 0x18
            for e in mine:
                self.w(prev, e["d"])
                prev = self.el(e["d"]) + 4
            self.w(prev, 0)
        free = [d + 0x24 * (k + 1) for k in range(12)]
        for k, f in enumerate(free):
            a = self.el(f)
            self.b(a, 0xFF, 0)
            self.w(a + 4, free[k + 1] if k + 1 < len(free) else 0)
            self.w(a + 6, 0)
        self.free = free

    # ------------------------------------------------------------ globals
    def globals(self):
        r = self.r
        # default direction table: a count and count+1 vectors
        n = r.randrange(1, 8)
        self.b(0x9176, n, *[self.small(2) for _ in range(3 * (n + 1) + 1)])
        self.l(0xB5AA, STR[0])
        self.l(0xB5AE, STR[1])
        self.l(0xB5B2, STR[2])
        self.l(0xB4C2, TABLE)
        self.l(0xB4C6, 0x7F000)
        self.l(0xB4F8, TABLE)
        self.l(0xB508, TABLE + 4 * self.n_scripts)
        self.w(0xB506, self.n_scripts)
        self.w(0xB504, 8)
        self.l(0xB500, 0x73800)
        self.l(0xB4FC, 0x71000)
        self.l(0xB50C, ATENT)
        self.l(0xB510, ATENT + 48)
        self.l(0xB514, E3 + 0x800)
        self.w(0xB518, 8)
        self.w(0xB51A, 4)
        self.w(0xB51C, 24)
        self.l(0xB51E, 0x88000)
        self.l(0xB526, SPRITES)
        self.w(0xB52A, self.free[0])
        self.w(0xB52E, 0x24)
        self.w(0xB530, 0x48)
        self.l(0xB544, MAIN)
        self.w(0xB568, SCREENS[0])
        self.l(0xB4E6, 0)
        self.l(0xB4EA, (319 << 16) | 199)
        self.l(0xB656, 0x3CFE)
        self.l(0xB65A, 0x40FE)
        self.b(0xB673, 0)
        self.b(0xB4DD, 0)
        self.b(0xB4DF, 0)
        self.b(0xB4E5, 0)
        self.b(0xB542, r.choice([0, 0, 0, 1, 3, 4, 8]))
        self.b(0xB533, r.choice([0xFF, 0, 2]))
        self.b(0xB534, 0xFF)
        self.b(0xB561, r.choice([0, 0, 1]))
        self.b(0xB562, r.choice([0, 1]))
        self.b(0xB565, 0)
        self.b(0xB566, 0)
        self.b(0xB567, 0)
        self.b(0xB56B, r.choice([0, 1]))
        self.b(0xB591, r.choice([0, 1]))
        self.b(0xB593, 0)
        self.l(0xB594, 0xF48C)
        self.b(0xB5EC, r.choice([0, 0, 1]))
        self.b(0x374D, r.choice([0, 1]))
        self.b(0xAEA7, 0)
        self.w(0xB5A8, STACK_AT + r.choice([0, 0, 4]))
        self.l(0xB5D6, 0xF28C + 2 * r.randrange(4))
        for k in range(8):
            self.w(0xF28C + 2 * k, r.choice([6, 12, 18, -1]))
        self.w(0xB654, 0)
        for a in (0x364C, 0x3650):
            self.l(a, r.choice([0x20000, 0x28000]))
        self.w(0xB678, 0)
        self.w(0xB55C, r.choice([0, 0x0100, 0x0200]))
        self.w(0xB550, self.small(20), self.small(20), self.small(20))
        self.w(0xB548, self.small(20), self.small(20), self.small(20))
        self.w(0xB4CA, r.randrange(200), r.randrange(150))
        self.w(0xB4D2, r.choice([-1, 0, 1]))
        self.b(0xB4D4, r.randrange(4, 9), r.randrange(4, 9))
        self.w(0xB4D8, 0x60, 0x20)
        self.b(0xB4E0, r.choice([0, 1, 2]))
        for i in range(6):
            self.w(EVAL + 2 * i, r.randrange(3))
