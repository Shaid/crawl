#!/usr/bin/env python3
"""Checks of patch_game.py and convert_cc.py under Unicorn (needs build/mm3-aga/cc from convert_cc.py).

    P=tools/mm3/rules_oracle/.venv/bin/python
    $P scripts/mm3_aga/verify_game.py program                  # loader, machine check, set-up, palette, fades, ...
    $P scripts/mm3_aga/verify_game.py pictures --shard 0/2     # the painter and unpacker over the converted archives
    python3 scripts/mm3_aga/verify_game.py memory              # sum of memory requests (no emulator needed)

The operating system is not emulated: library calls are caught, recorded and answered by made-up stubs.  The blitter
is our own model.  Nothing here shows how a real Amiga behaves."""
import argparse, os, random, struct, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(REPO, 'scripts'))
sys.path.insert(0, os.path.join(REPO, 'tools', 'mm3', 'rules_oracle'))
import patch_game as G                                              # noqa: E402
import convert_cc as C                                              # noqa: E402
from mm3lib.amiga_cc import amiga_hash, read_directory, extract_entry   # noqa: E402

FAILED = []


def check(ok, what):
    print('%-4s %s' % ('ok' if ok else 'FAIL', what))
    if not ok:
        FAILED.append(what)


def u32(b, p):
    return struct.unpack_from('>I', b, p)[0]


# ── 1. a hunk and overlay loader of our own: overlays are found only through the table, as the program does ──
def load_hunks(b, p, stop):
    """hunks from p until `stop`: [[code, {(target, offset)}]]"""
    hunks = []
    while True:
        t = u32(b, p) & 0x3fffffff
        p += 4
        if t in (0x3e9, 0x3ea):
            n = 4 * u32(b, p)
            hunks.append([b[p + 4:p + 4 + n], set()])
            p += 4 + n
        elif t == 0x3eb:
            hunks.append([b'', set()])
            p += 4
        elif t == 0x3ec:
            while u32(b, p):
                n, target = u32(b, p), u32(b, p + 4)
                hunks[-1][1] |= {(target, o) for o in struct.unpack_from('>%dI' % n, b, p + 8)}
                p += 8 + 4 * n
            p += 4
        elif t == 0x3f2:
            if stop == 0x3f5 and u32(b, p) == 0x3f5:
                return hunks, p
        elif t == stop:
            return hunks, p - 4
        else:
            raise ValueError('hunk %X at %X' % (t, p - 4))


def load_file(b):
    def header(p):
        assert u32(b, p) == 0x3f3 and u32(b, p + 4) == 0
        first, last = u32(b, p + 12), u32(b, p + 16)
        sizes = [u32(b, p + 20 + 4 * i) for i in range(last - first + 1)]
        return p + 20 + 4 * len(sizes), first, sizes

    p, _, sizes = header(0)
    root, p = load_hunks(b, p, 0x3f5)
    assert len(root[0][0]) // 4 == sizes[0] and len(root[1][0]) // 4 <= sizes[1], 'header sizes and hunks disagree'
    table = [u32(b, p + 8 + 4 * i) for i in range(u32(b, p + 4) + 1)]
    overlays = []
    for i in range(1, 16, 2):
        q, first, sz = header(table[i])
        hk, _ = load_hunks(b, q, 0x3f6)
        assert [len(h[0]) // 4 for h in hk] == sz
        overlays.append((first, hk))
    return root, table, overlays


def check_loader(old, new, facts):
    r0, t0, o0 = load_file(old)
    r1, t1, o1 = load_file(new)

    def differing(a, b, allowed):
        return [i for i in range(len(a)) if a[i] != b[i] and not any(s <= i < s + n for s, n in allowed)]

    painter = [(0x14da, 0x15f6), (0x2232, 0x238a), (0x2ede, 0x2fe4), (0x3374, 0x347a), (0x14d4, 0x14d6),
               (0x1446, 0x1448), (0x2036, 0x2070), (0x2586, 0x25c0)] + \
              [(a, a + 16) for a in (0x2654, 0x2c58)] + [(a, a + 2) for a in (0x27e2, 0x29fc, 0x2b06)] + \
              [(G.R_CLEAR, G.R_CLEAR + 6), (G.R_UNPACK, G.R_SHRINKERS)]
    allowed = [(s, e - s) for s, e in painter] + facts['changed']['root']
    code0, code1 = r0[0][0], r1[0][0]
    check(len(code1) == len(code0) + facts['new_len'] and not differing(code0, code1[:len(code0)], allowed),
          'loader: first hunk differs only in the listed places (+%d new bytes)' % facts['new_len'])
    added = {(0, o) for o in facts['new_relocs']} | {(1, o) for o in facts['data_relocs']}

    def in_painter(entries):
        return all(any(s - 3 <= o < e for s, e in painter) for _, o in entries)
    moved, dead = r0[0][1] - r1[0][1], r1[0][1] - r0[0][1] - added
    check(added <= r1[0][1] and in_painter(moved) and in_painter(dead),
          'loader: relocations: %d added for the new code; %d of the painter\'s turned onto %d dead place(s)'
          % (len(added), len(moved), len(dead)))
    check(r0[1][1] == r1[1][1] and not differing(r0[1][0], r1[1][0], facts['changed']['data']),
          'loader: data hunk differs only in the screen depth; its relocations are the same')
    same = all(a[0] == b[0] and [h[1] for h in a[1]] == [h[1] for h in b[1]] for a, b in zip(o0, o1))
    check(same and len(o1) == 8, 'loader: 8 overlays found through the rewritten table, same numbers and relocations')
    bad = [k + 1 for k, (a, b) in enumerate(zip(o0, o1))
           if differing(a[1][0][0], b[1][0][0], facts['changed']['ov1'] if k == 0 else [])
           or len(a[1][0][0]) != len(b[1][0][0])]
    check(not bad, 'loader: overlay code identical except the listed places of overlay 1')
    check(len(t0) == len(t1) and all(t0[i] == t1[i] for i in range(len(t0)) if not (i < 16 and i % 2))
          and all(t1[i] - t0[i] == facts['delta'] for i in range(1, 16, 2)),
          'loader: overlay table: 8 offsets moved by %d, all else unchanged' % facts['delta'])
    # control: with the old table the overlays are not where they were
    stale = bytearray(new)
    at = G.layout(new)['table']
    stale[at:at + 4 * len(t0)] = struct.pack('>%dI' % len(t0), *t0)
    try:
        load_file(bytes(stale))
        fails = False
    except (AssertionError, ValueError, struct.error):
        fails = True
    check(fails, 'control: the loader rejects the file with the old overlay table')


# ── the machine with fake libraries ─────────────────────────────────────────
def make_machine(path):
    import emu
    import unicorn.m68k_const as K

    class M:
        def __init__(self):
            real_load, real_cpu = emu.load_exe, emu.UC_CPU_M68K_M68000
            emu.load_exe = lambda p=path: real_load(p)
            emu.UC_CPU_M68K_M68000 = K.UC_CPU_M68K_M68020
            try:
                self.e = emu.Emu()
            finally:
                emu.load_exe, emu.UC_CPU_M68K_M68000 = real_load, real_cpu
            self.emu, self.K, self.uc = emu, K, self.e.uc
            self.bases = {n: 0x700000 + 0x10000 * i for i, n in
                          enumerate(('exec', 'gfx', 'intuition', 'dos', 'diskfont'), 1)}
            self.calls, self.answers = [], {}
            for name, base in self.bases.items():
                self.uc.hook_add(1 << 2, self.library, name, begin=base - 0x800, end=base - 1)     # UC_HOOK_CODE
            self.e.w32(4, self.bases['exec'])

        def reg(self, name):
            return self.uc.reg_read(getattr(self.K, 'UC_M68K_REG_' + name))

        def set(self, name, v):
            self.uc.reg_write(getattr(self.K, 'UC_M68K_REG_' + name), v & 0xffffffff)

        def library(self, uc, addr, size, name):
            lvo = addr - self.bases[name]
            sp = self.reg('A7')
            regs = {r: self.reg(r) for r in ('D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A0', 'A1', 'A2')}
            self.calls.append((name, lvo, regs))
            f = self.answers.get((name, lvo))
            r = f(regs) if callable(f) else f
            # a real library may destroy these
            for x in ('D1', 'A0', 'A1'):
                self.set(x, 0xdeadbee0)
            self.set('D0', 0 if r is None else r)
            self.set('PC', self.e.r32(sp))
            self.set('A7', sp + 4)

        def stub(self, offset, result=None):
            def fn(e, sp):
                args = (e.r32(sp), e.r32(sp + 4))
                self.calls.append(('root', offset, args))
                return result(args) if result else 0
            self.e.stub(self.emu.CODE_BASE + offset, 'r%X' % offset, fn=fn, nargs=0, quiet=True)

        def call(self, addr, args=(), **kw):
            return self.e.call(addr, args, **kw)

    return M()


# ── 2. the machine check ────────────────────────────────────────────────────
def check_entry(new_path, old_path, facts):
    facts_labels, seen_free = facts['labels'], []

    def run(path, attn, gfx_ok, chips, cli=1):
        m = make_machine(path)
        base, task = m.bases['gfx'], 0x640000
        m.e.w16(m.bases['exec'] + 0x128, attn)
        m.e.w8(base + 0xec, chips)
        m.e.w32(task + 0xac, cli)
        out = []

        def openlib(r):
            name = bytes(m.uc.mem_read(r['A1'], 20)).split(b'\0')[0]
            return m.bases['dos'] if name == b'dos.library' else base if gfx_ok else 0
        m.answers.update({('exec', -552): openlib, ('exec', -216): 1800000, ('exec', -294): task, ('dos', -60): 0x1234,
                          ('dos', -48): lambda r: out.append(bytes(m.uc.mem_read(r['D2'], r['D3']))),
                          ('exec', -372): 0x1000})
        before = 0x11223344
        m.stub(0x13064)                                             # the program's own start: just note it
        result = m.call(m.emu.CODE_BASE + G.R_START_JMP, regs={'D5': before, 'A6': before, 'A3': before})
        went_on = any(c[:2] == ('root', 0x13064) for c in m.calls)
        kept = all(m.reg(r) == before for r in ('D5', 'A6', 'A3'))
        if 'vars' in facts_labels:
            seen_free.append(m.e.r32(m.emu.CODE_BASE + facts_labels['vars'])) if path == new_path else None
        return went_on, result, b''.join(out), kept, [(c[0], c[1]) for c in m.calls]

    went, _, text, kept, _ = run(new_path, 0x000b, True, 0x0f)
    check(went and not text and kept, 'check: AGA with 68020 goes on into the program, registers kept')
    for label, attn, gfx_ok, chips in (('68000', 0x0000, True, 0x0f), ('no graphics 39', 0x000b, False, 0x0f),
                                       ('ECS chips', 0x000b, True, 0x03), ('no Lisa', 0x000b, True, 0x07)):
        went, d0, text, kept, _ = run(new_path, attn, gfx_ok, chips)
        check(not went and d0 == 20 and text == G.REFUSAL.encode() and kept, 'check: %s: message, returns 20' % label)
    went, d0, text, _, calls = run(new_path, 0, True, 0, cli=0)
    check(not went and d0 == 20 and not text and ('exec', -378) in calls,
          'check: refused from Workbench: the start message is answered')
    check(set(seen_free) == {1800000}, 'check: free chip memory at the start is noted for the report')
    went, *_ = run(old_path, 0x0000, False, 0)
    check(went, 'control: the original goes on even on a 68000 without AGA')


# ── 3. start-up: screen, buffers, window ────────────────────────────────────
def startup(path):
    m = make_machine(path)
    e, A4 = m.e, m.e.g
    screen, window, task = 0x641000, 0x642000, 0x643000
    heap = [0x650000]
    allocations = []

    def alloc(size, flags, who):
        a = heap[0]
        heap[0] += (size + 15) & ~7
        allocations.append((who, size, flags))
        return a

    def openlib(r):
        name = bytes(m.uc.mem_read(r['A1'], 24)).split(b'\0')[0].decode()
        return m.bases[{'intuition.library': 'intuition', 'graphics.library': 'gfx',
                        'diskfont.library': 'diskfont'}[name]]

    e.w32(window + 0x32, 0x644000)
    m.answers.update({('exec', -552): openlib, ('exec', -198): lambda r: alloc(r['D0'], r['D1'], 'AllocMem'),
                      ('exec', -294): task, ('intuition', -78): 1, ('intuition', -198): screen,
                      ('intuition', -612): screen, ('intuition', -204): window, ('diskfont', -30): 0x645000,
                      ('gfx', -72): 0x645000})
    m.stub(0x6762, lambda a: alloc(a[0], a[1], 'game'))
    for off in (0x5756, 0x5f8e, 0x5eb2, 0x3e78, 0x1d6, 0x9000, 0x1265e, 0x14dcc):
        m.stub(off)
    e.w32(e.g(-0x1cc0), m.bases['exec'])
    e.w32(e.g(G.DOS), m.bases['dos'])
    m.call(e.ov(1, 0), max_insn=2_000_000)
    bitmaps = [bytes(m.uc.mem_read(A4(d), 40)) for d in (0x7168, 0x7190)]
    newscreen = bytes(m.uc.mem_read(A4(G.NEWSCREEN), 32))
    return m, allocations, bitmaps, newscreen


def check_startup(new_path, old_path):
    a, al0, bm0, ns0 = startup(old_path)
    b, al1, bm1, ns1 = startup(new_path)

    def libcalls(m):
        return [(n, lvo) for n, lvo, _ in m.calls if n != 'root']

    want = [(n, -612 if (n, lvo) == ('intuition', -198) else -882 if (n, lvo) == ('gfx', -192) else lvo)
            for n, lvo in libcalls(a)]
    check(libcalls(b) == want, 'set-up: the same %d library calls, except OpenScreenTagList and LoadRGB32' % len(want))
    check(('intuition', -198) in libcalls(a) and ('intuition', -612) in libcalls(b), 'set-up: the screen call changed')
    r = [regs for n, lvo, regs in b.calls if (n, lvo) == ('intuition', -612)][0]
    check(r['A0'] == b.e.g(G.NEWSCREEN), 'set-up: OpenScreenTagList gets the program\'s NewScreen')
    depth = [regs['D0'] for n, lvo, regs in b.calls if (n, lvo) == ('gfx', -390)]
    check(depth == [8, 8], 'set-up: two InitBitMap calls with depth 8')
    check(ns0[:8] == ns1[:8] and ns0[10:] == ns1[10:] and (u32(ns0, 8) >> 16, u32(ns1, 8) >> 16) == (5, 8),
          'set-up: NewScreen differs only in its depth')
    changes = [(x, y) for x, y in zip(al0, al1) if x != y]
    check(len(al0) == len(al1) and sorted((x[1], y[1]) for x, y in changes) ==
          [(22200, G.UNPACK_BYTES), (40000, G.SCREEN_BYTES), (40000, G.SCREEN_BYTES)],
          'set-up: %d allocations; only the two screens (64000) and the unpack buffer (72000) differ' % len(al1))
    for i, (old, new) in enumerate(zip(bm0, bm1)):
        p0 = struct.unpack_from('>8I', old, 8)
        p1 = struct.unpack_from('>8I', new, 8)
        check(all(p1[k] == p1[0] + 8000 * k for k in range(8)) and p1[0] % 8 == 0 and p0[5:] == (0, 0, 0),
              'set-up: bitmap %d has 8 planes, 8000 apart, 8-byte aligned (original: 5)' % i)
    end = b.e.r32(b.e.g(0x721c)) - b.e.r32(b.e.g(-0x1a8c))
    check(end == G.UNPACK_BYTES, 'set-up: end of the unpack buffer kept at +%d' % end)


# ── 4. palette and fades ────────────────────────────────────────────────────
def fade_run(path, script, words, screen=0x641000):
    m = make_machine(path)
    seen = []

    def rgb4(r):
        n = r['D0'] & 0xffff
        seen.append(('load', [[((w >> s) & 15) * 17 for s in (8, 4, 0)] for w in
                              struct.unpack('>%dH' % n, bytes(m.uc.mem_read(r['A1'], 2 * n)))]))

    def rgb32(r):
        count, first = struct.unpack('>HH', bytes(m.uc.mem_read(r['A1'], 4)))
        longs = struct.unpack('>%dI' % (3 * count + 1), bytes(m.uc.mem_read(r['A1'] + 4, 12 * count + 4)))
        assert first == 0 and longs[-1] == 0 and all(v == (v >> 24) * 0x01010101 for v in longs[:-1])
        assert r['A0'] == screen + 0x2c
        seen.append(('load', [[longs[3 * i + k] >> 24 for k in range(3)] for i in range(count)]))

    m.answers.update({('gfx', -192): rgb4, ('gfx', -882): rgb32,
                      ('dos', -198): lambda r: seen.append(('delay', r['D1']))})
    e = m.e
    e.w32(e.g(G.GFX), m.bases['gfx'])
    e.w32(e.g(G.DOS), m.bases['dos'])
    e.w32(e.g(G.SCREEN), screen)
    e.w8(e.g(G.FADED), 1)
    m.uc.mem_write(e.g(G.PALETTE), struct.pack('>32H', *words))
    for op in script:
        if op[0] == 'load':
            m.call(m.emu.CODE_BASE + G.R_PALETTE)
        else:
            m.call(m.emu.CODE_BASE + G.R_FADE, (op[1], op[2]))
        seen.append(('flag', e.r8(e.g(G.FADED))))
    return seen


def same_show(old, new, upper=None):
    """the original shows 32 colours; the new program 256: its first 32 the same, then `upper(a)` for them"""
    upper = upper or (lambda a: [a[j % 32] for j in range(224)])
    if len(old) != len(new):
        return False
    for a, b in zip(old, new):
        if a[0] != b[0]:
            return False
        if a[0] == 'load':
            if len(a[1]) != 32 or len(b[1]) != 256 or b[1][:32] != a[1] or b[1][32:] != upper(a[1]):
                return False
        elif a != b:
            return False
    return True


def check_fades(new_path, old_path):
    rnd = random.Random(7)
    loads = 0
    ok = plain_ok = True
    for trial in range(6):
        words = [rnd.randrange(4096) for _ in range(32)]
        # the upper table holds the same 32 colours seven times over: they must do what the original's colours do
        table = bytes(((words[j % 32] >> s) & 15) * 17 for j in range(224) for s in (8, 4, 0))
        copies = new_path + '.colours'
        open(copies, 'wb').write(G.build(table)[0])
        script = [('load',)] + [('fade', rnd.choice([0, 0, 1, 1, 2]), rnd.choice([0, 4, 10, 19, 20, 45, 400]))
                                for _ in range(6)] + [('fade', 1, 4), ('fade', 0, 4), ('load',)]
        a, b = fade_run(old_path, script, words), fade_run(copies, script, words)
        ok &= same_show(a, b)
        loads += sum(x[0] == 'load' for x in a)
        any8 = bytes(rnd.randrange(256) for _ in range(672))
        open(copies, 'wb').write(G.build(any8)[0])
        first = fade_run(copies, [('load',)], words)[0][1]
        plain_ok &= bytes(v for c in first[32:] for v in c) == any8
    check(ok, 'fades: 6 made-up palettes, %d palette loads: colours 0-31, delays and flag as the original; 32-255 '
              '(the same colours seven times over) fade exactly with them' % loads)
    check(plain_ok, 'palette load: colours 32-255 are the built-in table, byte for byte (6 made-up tables)')
    w2 = [w ^ 0x111 for w in words]
    check(not same_show(a, fade_run(copies, script, w2)), 'control: another palette does not compare equal')


# ── 5. window save-under ────────────────────────────────────────────────────
def save_under(path, trials):
    """-> (screens restored in full, trials)"""
    good = 0
    rnd = random.Random(3)
    for _ in range(trials):
        m = make_machine(path)
        e = m.e
        screen, bitmap, heap = 0x660000, 0x640000, 0x680000
        depth = 8

        def blit(r):
            def view(a):
                row, rows, _, d, _ = struct.unpack('>HHBBH', bytes(m.uc.mem_read(a, 8)))
                return row, rows, d, [e.r32(a + 8 + 4 * i) for i in range(d)]
            src, dst = view(r['A0']), view(r['A1'])
            for plane in range(min(src[2], dst[2])):
                if not r['D7'] >> plane & 1:
                    continue
                s = int.from_bytes(m.uc.mem_read(src[3][plane], src[0] * src[1]), 'big')
                d = bytearray(m.uc.mem_read(dst[3][plane], dst[0] * dst[1]))
                sbits, dbits = src[0] * src[1] * 8, len(d) * 8
                v = int.from_bytes(d, 'big')
                for y in range(r['D5']):
                    sat = (r['D1'] + y) * src[0] * 8 + r['D0']
                    dat = (r['D3'] + y) * dst[0] * 8 + r['D2']
                    w = r['D4']
                    piece = s >> (sbits - sat - w) & ((1 << w) - 1)
                    shift = dbits - dat - w
                    v = v & ~(((1 << w) - 1) << shift) | piece << shift
                m.uc.mem_write(dst[3][plane], v.to_bytes(len(d), 'big'))
        e.w32(e.g(G.GFX), m.bases['gfx'])
        m.answers[('gfx', -30)] = blit
        m.stub(0x6762, lambda a: heap)
        m.stub(0x9000)
        m.uc.mem_write(bitmap, struct.pack('>HHBBH', 40, 200, 0, depth, 0) +
                       b''.join(struct.pack('>I', screen + i * 8000) for i in range(depth)))
        for d in (-0x1b5c, -0x1b58):
            e.w32(e.g(d), bitmap)
        e.w16(e.g(-0x1b5e), 0)
        before = rnd.randbytes(8 * 8000)
        m.uc.mem_write(screen, before)
        x, y, w, h = rnd.randrange(0, 200), rnd.randrange(0, 120), rnd.randrange(8, 110), rnd.randrange(8, 70)
        rect = ((x, 2), (y, 2), (w, 2), (h, 2))
        saved = m.call(m.emu.CODE_BASE + 0x1df2, ((bitmap, 4),) + rect)
        for p in range(8):
            for row in range(y, y + h):
                m.uc.mem_write(screen + p * 8000 + row * 40, rnd.randbytes(40))
        kept = bytes(m.uc.mem_read(screen, 8 * 8000))
        m.call(m.emu.CODE_BASE + 0x1eec, ((saved, 4),) + rect)
        after = bytes(m.uc.mem_read(screen, 8 * 8000))

        def inside(img):
            return [img[p * 8000 + r * 40 + c // 8] >> (7 - c % 8) & 1
                    for p in range(8) for r in range(y, y + h) for c in range(x, x + w)]
        good += inside(after) == inside(before) and after != kept
    return good, trials


def check_save_under(new_path, old_path):
    good, n = save_under(new_path, 12)
    check(good == n, 'save-under: %d of %d made-up rectangles back in all 8 planes' % (good, n))
    good, n = save_under(old_path, 4)
    check(good == 0, 'control: the original restores %d of %d on an 8-plane screen' % (good, n))


# ── 6. the report hooks ─────────────────────────────────────────────────────
def flips(path, frees, fmode, patched):
    m = make_machine(path)
    e = m.e
    m.uc.mem_map(0xDFF000, 0x1000)                          # the wait for the blitter: never busy
    window, screen, rasinfo, view, cpr, copper = 0x641000, 0x642000, 0x643000, 0x644000, 0x644100, 0x644200
    bm = (0x645000, 0x646000)
    mem = iter(())
    state = {'free': 0, 'largest': 0}
    written = []
    m.answers.update({('exec', -216): lambda r: state['largest'] if r['D1'] >> 17 else state['free'],
                      ('dos', -30): 0x99, ('dos', -48): lambda r: written.append(bytes(m.uc.mem_read(r['D2'], r['D3'])))})
    e.w32(e.g(G.GFX), m.bases['gfx'])
    e.w32(e.g(G.DOS), m.bases['dos'])
    e.w32(e.g(G.INTUITION), m.bases['intuition'])
    e.w32(e.g(-0x1cc0), m.bases['exec'])
    e.w32(e.g(-0x1cc8), window)
    e.w32(window + 0x2e, screen)
    e.w32(screen + 0x50, rasinfo)
    e.w32(e.g(-0x1b5c), bm[0])
    e.w32(e.g(-0x1b58), bm[1])
    e.w32(e.g(-0x1b78), 0x647000)
    e.w32(e.g(-0x1b74), 0x648000)
    e.w16(e.g(-0x1b5e), 1)
    e.w16(e.g(-0x42f2), 0)
    m.answers.update({('gfx', -966): 0x64c000, ('exec', -666): 0x64d000, ('exec', -372): 0x64c008,
                      ('exec', -198): 0x660000})
    e.w32(m.bases['gfx'] + 0x22, view)
    e.w32(view + 4, cpr)
    e.w32(cpr + 4, copper)
    words = [(0x0100, 0x0210), (0x01fc, fmode), (0x0180, 0), (0xffff, 0xfffe)]
    m.uc.mem_write(copper, b''.join(struct.pack('>HH', *p) for p in words))
    e.w16(cpr + 8, len(words))
    seen = []
    for free, largest, during_free in frees:
        state.update(free=free, largest=largest)
        if during_free:
            block = 0x649000
            e.w32(block, 0x64a004)
            e.w32(0x64a000, 100)
            m.call(m.emu.CODE_BASE + G.R_FREE, ((block, 4),))
        else:
            m.call(m.emu.CODE_BASE + G.R_FLIP)
        seen.append((e.r32(rasinfo + 4), e.r16(e.g(-0x1b5e)), e.r32(e.g(-0x1b80))))
    calls = [(n, lvo) for n, lvo, _ in m.calls if (n, lvo) not in (('exec', -216), ('dos', -30), ('dos', -48),
                                                                   ('dos', -36))]
    return seen, calls, written


def check_report(new_path, old_path):
    # round 3 asks for the free memory at the first two flips and then at every 16th
    script = [(900000, 700000, False), (880000, 600000, False), (400000, 300000, True)] + \
        16 * [(870000, 650000, False)] + [(399000, 310000, True)] + 16 * [(860000, 200000, False)] + \
        [(100000, 90000, True)] + 16 * [(850000, 600000, False)]
    a, ac, aw = flips(old_path, script, 3, False)
    b, bc, bw = flips(new_path, script, 3, True)
    # round 2: the display is not rebuilt after a flip; ChangeVPBitMap and WaitTOF stand where MakeScreen and
    # RethinkDisplay stood, after one AllocDBufInfo
    want = []
    for c in ac:
        if c == ('intuition', -378):
            if ('gfx', -966) not in want:
                want += [('exec', -666), ('gfx', -966)]
            want.append(('gfx', -942))
        elif c == ('intuition', -390):
            want += [('exec', -384), ('exec', -372)]
        else:
            want.append(c)
    kept = [c for c in bc if c in (('exec', -198), ('exec', -210))]
    bc = [c for c in bc if c != ('exec', -198)]
    released = [i for i, c in enumerate(bc) if c == ('exec', -210)]
    if len(released) > 2:                                   # the kept pictures' memory, given back before the third free
        del bc[released[2]]
    check(a == b and bc == want and bc != ac, 'report: page flip and free do what they did (%d made-up calls; '
          'ChangeVPBitMap and the safe message for the display rebuild)' % len(script))
    frees = [('exec', -210)] * 2                            # the program's own first two frees
    check(kept == [('exec', -198)] + frees + frees + [('exec', -198)],
          'kept pictures: memory taken at the first flip, given back when free memory runs low, taken again later')
    check(len(bw) == 3 and not aw, 'report: written 3 times (second picture, then each drop of 16 KB or more)')
    if bw:
        last = dict(line.decode().rsplit(None, 1) for line in bw[-1].splitlines()[1:])
        want = {G.FIELDS[i][0].strip(): v for i, v in
                ((0, '64'), (2, '900000'), (3, '100000'), (4, '90000'), (5, '90000'), (9, '1'))}
        got = {k.strip(): v for k, v in last.items()}
        check(all(got.get(k) == v for k, v in want.items()), 'report: fields as fed in (width 64, lows)')
        print('     ' + bw[-1].decode().replace('\n', '\n     ').rstrip())
    for fmode, width in ((0, b'16'), (1, b'32')):
        _, _, w = flips(new_path, script[:2], fmode, True)
        check(w and w[0].splitlines()[1].split()[-1] == width, 'report: FMODE %d reads as %s bits' % (fmode, int(width)))


# ── 6b. round 2: page copy, page flip, screen closing ───────────────────────
def check_speed(new_path, old_path):
    from verify_painter import Aga
    rnd = random.Random(5)
    bm = (0x645000, 0x645100)
    pages = (0x660000, 0x680000)

    def copy(path, index, seed):
        m = make_machine(path)
        e = m.e
        Aga(m.uc)
        e.w32(e.g(G.GFX), m.bases['gfx'])
        for k in (0, 1):
            e.w32(e.g(G.BITMAPS) + 4 * k, bm[k])
            m.uc.mem_write(bm[k], struct.pack('>HHBBH', 40, 200, 0, 8, 0) +
                           b''.join(struct.pack('>I', pages[k] + 8000 * i) for i in range(8)))
        e.w16(e.g(G.PAGE_INDEX), index)
        r = random.Random(seed)
        images = [r.randbytes(64000), r.randbytes(64000)]
        for k in (0, 1):
            m.uc.mem_write(pages[k] - 0x100, b'\x5a' * (64000 + 0x200))
            m.uc.mem_write(pages[k], images[k])
        kept = {x: 0x1000 + i for i, x in enumerate(('D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A2', 'A3', 'A5', 'A6'))}
        m.call(m.emu.CODE_BASE + G.R_COPY, regs=kept)
        lost = [x for x, v in kept.items() if m.reg(x) != v]
        ok = not lost
        if lost:
            print('     lost', lost, [hex(m.reg(x)) for x in lost])
        got = [bytes(m.uc.mem_read(pages[k] - 0x100, 64000 + 0x200)) for k in (0, 1)]
        want = [b'\x5a' * 0x100 + images[1 - index] + b'\x5a' * 0x100 for k in (0, 1)]
        return ok, got == want, [(n, lvo) for n, lvo, _ in m.calls]

    results = [copy(new_path, k & 1, 100 + k) for k in range(6)]
    if not all(a and b for a, b, _ in results):
        print('     (registers, bytes):', [(a, b) for a, b, _ in results])
    check(all(ok and same for ok, same, _ in results), 'page copy: both page numbers, all 64,000 bytes, nothing '
          'around them, registers kept (6 made-up pairs)')
    check(results[0][2] == [('gfx', -456), ('gfx', -228), ('gfx', -228), ('gfx', -462)],
          'page copy: OwnBlitter, WaitBlit, WaitBlit, DisownBlitter')
    check(not copy(old_path, 0, 100)[1], 'control: the original only calls BltBitMap (nothing copied by the stub)')

    def show(path, have):
        m = make_machine(path)
        e = m.e
        window, screen, rasinfo = 0x641000, 0x642000, 0x643000
        m.answers.update({('gfx', -966): 0x64c000 if have else 0, ('exec', -666): 0x64d000})
        at_call = []
        m.answers[('gfx', -942)] = lambda r: at_call.append(m.e.r32(rasinfo + 4)) or 0
        replies = [0, 0x64c008, 0x64c008]                  # the first look at the port finds nothing yet
        m.answers[('exec', -372)] = lambda r: replies.pop(0) if replies else 0x64c008
        e.w32(e.g(G.GFX), m.bases['gfx'])
        e.w32(e.g(G.INTUITION), m.bases['intuition'])
        e.w32(e.g(G.DOS), m.bases['dos'])                   # the report may be written
        e.w32(e.g(-0x1cc8), window)
        e.w32(window + 0x2e, screen)
        e.w32(screen + 0x50, rasinfo)
        for k in (0, 1):
            e.w32(e.g(G.BITMAPS) + 4 * k, 0x645000 + 0x100 * k)
        e.w16(e.g(G.PAGE_INDEX), 0)
        for _ in range(2):
            m.call(m.emu.CODE_BASE + G.R_FLIP)
        names = [(n, lvo) for n, lvo, _ in m.calls if n != 'dos' and lvo not in (-228, -216)]
        flips_ = [(r['A0'], r['A1'], r['A2']) for n, lvo, r in m.calls if (n, lvo) == ('gfx', -942)]
        flips_ += [('RasInfo at the call', x) for x in at_call] + [('after', m.e.r32(rasinfo + 4))]
        # then the screen's closing
        e.w32(e.g(G.SCREEN), screen)
        m.calls.clear()
        e.call(m.emu.CODE_BASE + facts_close, (), max_insn=10000)
        port = m.e.r32(0x64c000 + 22)
        return (names, flips_, [(n, lvo, r['A0'], r['A1']) for n, lvo, r in m.calls]), port

    facts_close = G.build()[1]['labels']['close_screen']
    (names, flips_, closing), port = show(new_path, True)
    check(port == 0x64d000 and names.count(('exec', -384)) == 3 and names.count(('exec', -372)) == 3
          and names.count(('exec', -666)) == 1,
          'page flip: one reply port, put into the DBufInfo; waits until the safe message is there')
    check(flips_ == [(0x64202c, 0x645000, 0x64c000), (0x64202c, 0x645100, 0x64c000),
                     ('RasInfo at the call', 0x645100), ('RasInfo at the call', 0x645000), ('after', 0x645100)],
          'page flip: ChangeVPBitMap(screen ViewPort, the new BitMap, DBufInfo), one AllocDBufInfo')
    check([x[:2] for x in closing] == [('gfx', -972), ('exec', -672), ('intuition', -66)] and closing[0][3] == 0x64c000
          and closing[1][2] == 0x64d000 and closing[2][2] == 0x642000,
          'closing: FreeDBufInfo, DeleteMsgPort, then CloseScreen of the screen')
    (names, flips_, closing), _ = show(new_path, False)
    check(not [f for f in flips_ if f[0] != 'after'] and names.count(('exec', -666)) == 1
          and names.count(('intuition', -378)) == 2 and names.count(('intuition', -390)) == 2
          and [x[:2] for x in closing] == [('exec', -672), ('intuition', -66)],
          'page flip without a DBufInfo: MakeScreen and RethinkDisplay as before; closing only CloseScreen')


def program():
    old = open(G.EXE, 'rb').read()
    new, facts = G.build()
    check_loader(old, new, facts)
    with tempfile.TemporaryDirectory(dir=os.path.join(REPO, 'build', 'mm3-aga')) as tmp:
        new_path, old_path = os.path.join(tmp, 'new'), os.path.join(tmp, 'old')
        open(new_path, 'wb').write(new)
        open(old_path, 'wb').write(old)
        check_entry(new_path, old_path, facts)
        check_startup(new_path, old_path)
        check_fades(new_path, old_path)
        check_save_under(new_path, old_path)
        check_report(new_path, old_path)
        check_speed(new_path, old_path)
        check_printer(new_path, old_path)


# ── 6c. round 3: the printer shows the page once ─────────────────────────────
def check_printer(new_path, old_path):
    """the program's whole printer (R+0x3BC) on control codes: which page is shown and what both hold in the end.  A
    page is modelled as the number of the last drawing on it; the text codes themselves draw through fake libraries"""
    codes = [b'', b'\x03b', b'\x03d', b'\x03k', b'\x03q', b'\x03l', b'\x03c', b'\x03r', b'\x03d\x03l\x03d', b'\x03b\x03c\x03q']

    def run(path):
        m = make_machine(path)
        e = m.e
        pages, shown, log = [0, 0], [0], []
        m.stub(G.R_FLIP, lambda _: shown.__setitem__(0, 1 - shown[0]) or log.append('flip') or 0)
        m.stub(G.R_COPY, lambda _: pages.__setitem__(1 - shown[0], pages[shown[0]]) or log.append('copy') or 0)
        for lib, at in (('gfx', G.GFX), ('dos', G.DOS), ('intuition', G.INTUITION), ('exec', G.EXEC)):
            e.w32(e.g(at), m.bases[lib])
        for k, at in enumerate((-0x1b80, -0x1b78, -0x1b74, -0x1b70, -0x1b6c)):
            e.w32(e.g(at), 0x641000 + 0x400 * k)
        rnd, out = random.Random(3), []
        for case in range(240):
            text = codes[case % len(codes)]
            e.w16(e.g(-0x33b4), rnd.randrange(0, 7))                # which window
            e.w16(e.g(-0x33b2), case // len(codes) % 2)             # printed while a window opens: no flip of its own
            m.uc.mem_write(e.g(-0x1cb4), b''.join(struct.pack('>H', rnd.randrange(0, 200)) for _ in range(0x16 * 7)))
            for i in range(7):
                e.w16(e.g(-0x1cb4) + 0x2c * i + 0x28, 0)            # the inset is on
            pages[1 - shown[0]] = case + 1                          # something new on the hidden page
            m.uc.mem_write(0x640000, text + b'\0')
            log.clear()
            before = shown[0]
            m.call(m.emu.CODE_BASE + 0x3bc, ((0x640000, 4),))
            out.append((pages[shown[0]], pages[1 - shown[0]], e.r16(e.g(-0x350e)), e.r16(e.g(-0x33b2)),
                        bytes(m.uc.mem_read(e.g(-0x1cb4), 0x2c * 7)), tuple(log)))
        return out

    a, b = run(old_path), run(new_path)
    twice = sum(x[5].count('flip') == 2 for x in a)
    check([x[:5] for x in a] == [x[:5] for x in b], 'printer: %d made-up texts: the shown and the hidden page, the '
          'windows and the counters end as in the original' % len(a))
    check(twice > 0 and all(x[5] in ((), ('flip', 'copy')) for x in b) and
          all(bool(x[5]) == bool(y[5]) for x, y in zip(a, b)),
          'printer: shown once wherever the original showed it once or twice (%d times twice)' % twice)
    check(all(x[5] == ('flip', 'copy') * (len(x[5]) // 2) for x in a), 'printer: in the original nothing lies between '
          'the two rounds but flip, copy, flip, copy')
    check(any(x[0] != x[1] for x in a) and any(x[0] == x[1] for x in a),
          'control: the page model tells equal pages from different ones')


# ── 7. every converted picture through the program's painter and unpacker ────
FLAGS = {'raw': [0x8000, 0x8001, 0x8002], 'row': [0x4000, 0x4002], 'rle': [0, 1, 0x100, 0x200, 0x300, 2, 0x101, 3]}


def guarded(V):
    """verify_painter's machine with a wider guard: nothing may be written outside the screen up to the unpack buffer,
    and the bitmap record must stay as it was"""
    class Guarded(V.Machine):
        def screen(self, background):
            if self.depth == 8:                             # the unpack buffer full of rubbish: the new unpacker
                self.e.uc.mem_write(V.TEMP, b'\xa7' * 0x30000)     # has to write the skipped words itself
            self.e.uc.mem_write(V.SCREEN - 0x10000, bytes(0x10000))
            self.e.uc.mem_write(V.SCREEN, bytes(V.TEMP - V.SCREEN))
            self.e.uc.mem_write(V.SCREEN, background)
            self.record = struct.pack('>HHBBH', V.ROW, V.ROWS, 0, self.depth, 0) + \
                b''.join(struct.pack('>I', V.SCREEN + i * V.PLANE) for i in range(8))
            self.e.uc.mem_write(V.BITMAP, self.record)

        def planes(self, n):
            size = n * V.PLANE
            tail = bytearray(self.e.uc.mem_read(V.SCREEN + size, V.TEMP - V.SCREEN - size))
            at = V.BITMAP - V.SCREEN - size
            ok = tail[at:at + 40] == self.record
            tail[at:at + 40] = bytes(40)
            if not ok or any(tail) or any(self.e.uc.mem_read(V.SCREEN - 0x10000, 0x10000)):
                raise AssertionError('outside the screen')
            return bytes(self.e.uc.mem_read(V.SCREEN, size))
    return Guarded


class OriginalFails(Exception):
    pass


def draw_three(original, patched, frame, x, y, flags, sheet, converted, tile=False):
    """-> None (same), or a reason.  The original draws on a blank and on an all-ones 5-plane screen; the patched
    painter on 8-plane screens.  On the all-ones one it must give the original's picture in planes 0-4, and empty
    exactly the drawn pixels in planes 5-7 ('spill': planes 6-7 right, plane 5 not: must not happen).  OriginalFails means: the original cannot draw at this position."""
    results = []
    try:
        for background in (bytes(40000), b'\xff' * 40000):
            original.load(sheet)
            original.screen(background)
            original.tile(frame, x, y) if tile else original.sprite(frame, x, y, flags)
            results.append(original.planes(5))
    except Exception as error:
        raise OriginalFails(str(error))
    try:
        for background in (bytes(64000), b'\xff' * 64000):
            patched.load(converted)
            patched.screen(background)
            patched.tile(frame, x, y) if tile else patched.sprite(frame, x, y, flags)
            got = patched.planes(8)
    except Exception as error:
        return 'patched painter failed: %s' % str(error)[:60]
    a, b = results
    # a pixel was drawn if any plane of it came out the same on both backgrounds
    u = (1 << 64000) - 1
    for k in range(5):
        u &= int.from_bytes(a[8000 * k:8000 * k + 8000], 'big') ^ int.from_bytes(b[8000 * k:8000 * k + 8000], 'big')
    undrawn = u.to_bytes(8000, 'big')
    if got[:40000] != b:
        return 'colour planes'
    if got[48000:] != undrawn * 2:
        return 'upper planes'
    if got[40000:48000] != undrawn:
        return 'spill'
    return None


def pictures(shard, shards, limit):
    import verify_painter as V
    import patch_painter
    new, _ = G.build()
    old = open(G.EXE, 'rb').read()
    tally = {}
    controls = {'unpatched painter on converted sheets': [0, 0], 'patched painter on original sheets': [0, 0]}
    with tempfile.TemporaryDirectory(dir=os.path.join(REPO, 'build', 'mm3-aga')) as tmp:
        new_path, old_path = os.path.join(tmp, 'new'), os.path.join(tmp, 'old')
        open(new_path, 'wb').write(new)
        open(old_path, 'wb').write(old)
        Machine = guarded(V)

        def machines():
            return mend_original(V, Machine(old_path, 5)), Machine(new_path, 8), Machine(old_path, 8)
        original, patched, unpatched = machines()
        unpacker = V.Machine(new_path, 8)
        number, unpacked, unpack_bad, spills, strange, from_dos = 0, 0, 0, 0, 0, 0
        # the staged archives hold the DOS pictures unless install.py ran with --amiga
        cells = os.path.join(REPO, 'build', 'mm3-aga', 'dos', 'cells.json')
        dos_art = None
        if os.path.exists(cells):
            import dos_pictures
            dos_art = dos_pictures.load(cells, REPO)
        frame_number = 0
        for name in C.ARCHIVES:
            a = open(os.path.join(C.AMIGA, name), 'rb').read()
            b = open(os.path.join(C.OUT, name), 'rb').read()
            for x, y in zip(read_directory(a), read_directory(b)):
                before, kind = extract_entry(a, x)
                made = C.convert(x.key, before, kind)
                if made is None:
                    continue
                number += 1
                if number % shards != shard:
                    continue
                after, what = made
                # the program's own unpacker on the entry as it stands in the converted archive
                packed = b[y.offset:y.offset + y.size]
                staged = extract_entry(b, y)[0]
                if staged != after:
                    other = C.convert(x.key, before, kind, dos_art) if dos_art else None
                    strange += not other or staged != other[0]
                    from_dos += 1
                e = unpacker.e
                src, dst = 0x660000, 0x6a0000
                e.uc.mem_write(src, packed)
                e.uc.mem_write(dst, b'\xa5' * (len(staged) + 64))
                e.call(patch_painter_base() + 0x55c4, ((src, 4), (dst, 4)), max_insn=60_000_000)
                unpacked += 1
                unpack_bad += bytes(e.uc.mem_read(dst, len(staged) + 64)) != staged + b'\xa5' * 64
                if what == 'screen':
                    continue
                if what == 'tiles':
                    for i in range(len(before) // 96):
                        r = draw_three(original, patched, i, 16 * (i % 19), 8 * (i % 20), 0, before, after, True)
                        t = tally.setdefault('tile', [0, 0, 0])
                        t[0] += 1
                        t[1] += r is not None
                    continue
                # fresh machines for each sheet: one sheet's leftovers in memory must not reach the next
                original, patched, unpatched = machines()
                cells = {o: form for o, form, _ in C.parse_sheet(before)}
                count = struct.unpack_from('>H', before, 0)[0]
                frames = range(count)
                if limit and count > limit:
                    frames = sorted(set([0, count - 1] + random.Random(x.key).sample(range(count), limit - 2)))
                for f in frames:
                    offset = struct.unpack_from('>I', before, 2 + 8 * f)[0]
                    if not offset:
                        continue
                    frame_number += 1
                    form = cells[offset]
                    cx, cy, h, wd = struct.unpack_from('>4H', before, offset)
                    t = tally.setdefault(form, [0, 0, 0, 0])
                    positions = [(max(0, min(8, 304 - wd)) - cx, -cy), (24 - cx, -cy), (0, 0), (100, 20), (160, 0)]
                    wanted = FLAGS[form][frame_number % len(FLAGS[form])]
                    r, flags = 'none', wanted
                    # the wanted flags at some position the original can draw, else the plain form
                    for flags in (wanted, FLAGS[form][0]):
                        for px, py in positions:
                            try:
                                r = draw_three(original, patched, f, px, py, flags, before, after)
                                break
                            except OriginalFails:
                                original, patched, unpatched = machines()
                        if r != 'none':
                            break
                        t[3] += 1
                    if r == 'none':
                        t[2] += 1
                        continue
                    t[0] += 1
                    spills += flags & 0x300 == 0x100 and wd <= 16
                    t[1] += r is not None
                    if r and t[1] <= 3:
                        print('     different: %s entry %04X frame %d flags %X: %s' % (name, x.key, f, flags, r))
                    if frame_number % 29 == 0 or (form != 'rle' and frame_number % 5 == 0):
                        for label, machine, data in (('unpatched painter on converted sheets', unpatched, after),
                                                     ('patched painter on original sheets', patched, before)):
                            if data is before and form == 'rle':
                                continue
                            try:
                                bad = draw_three(original, machine, f, px, py, flags, before, data) is not None
                            except OriginalFails:
                                original, patched, unpatched = machines()
                                continue
                            controls[label][0] += 1
                            controls[label][1] += bad
                            if bad:
                                original, patched, unpatched = machines()
    print('shard %d/%d' % (shard, shards))
    check(not strange, 'staged archives: %d entries, %d of them DOS pictures, %d that are neither conversion' %
          (unpacked, from_dos, strange))
    check(unpack_bad == 0, 'unpacker (the program\'s, R+55C4): %d converted entries, %d wrong' % (unpacked, unpack_bad))
    for form, t in sorted(tally.items()):
        n, bad, none, plain = (t + [0])[:4]
        check(bad == 0, 'painter, %-4s: %d frames, %d different; %d the original cannot draw at any tried position '
              '(no verdict); %d fell back to the plain form' % (form, n, bad, none, plain))
    print('     frames of the narrow 3/4 kind (compared with the original as mended): %d' % spills)
    for label, (n, bad) in controls.items():
        if n:                                       # a shard may hold no case for a control
            check(bad > 0, 'control: %s: %d of %d different' % (label, bad, n))


# ── 7b. round 2: the register shrinkers, against the program's own on made-up pictures ──
def mend_original(V, machine):
    """the program's 3/4 shrinker leaves the high byte of its table index set for cells 16 pixels wide or less: clear
    it where the 2-byte rest of a row begins, so the original draws what it was meant to"""
    import unicorn.m68k_const as K

    def mend(uc, addr, size, ud):
        uc.reg_write(K.UC_M68K_REG_D0, uc.reg_read(K.UC_M68K_REG_D0) & 0xff)
    for at in (0x2838, 0x28ac, 0x291e):
        machine.e.uc.hook_add(4, mend, begin=V.emu.CODE_BASE + at, end=V.emu.CODE_BASE + at + 1)
    return machine


def shrink(n, seed):
    """the reference is the game's painter run twice (planes 0-4 and 5-7), with one thing put right by a hook: its 3/4
    routine leaves the high byte of the table index set for cells 16 pixels wide or less"""
    import verify_painter as V
    import patch_painter
    new, _ = G.build()
    old = open(G.EXE, 'rb').read()
    rnd = random.Random(seed)
    with tempfile.TemporaryDirectory(dir=os.path.join(REPO, 'build', 'mm3-aga')) as tmp:
        paths = [os.path.join(tmp, x) for x in ('old', 'new')]
        for path, data in zip(paths, (old, new)):
            open(path, 'wb').write(data)
        mended, plain, patched = V.Machine(paths[0], 5), V.Machine(paths[0], 5), V.Machine(paths[1], 8)

        mend_original(V, mended)
        tally = {}
        for k in range(n):
            level = 1 + k % 3
            h = rnd.randrange(4, 141) if k % 4 else rnd.randrange(4, 24)
            narrow = k // 3 % 3 == 0
            w = rnd.randrange(1, 17) if narrow else rnd.randrange(17, 225)
            frames = []
            for _ in range(2):
                def one():
                    mask, planes = V.planes_of(rnd, h, w, False)
                    return ((0, 0, h, w), mask, planes, rnd.getrandbits(32))
                first = one()
                frames.append((first, one() if rnd.random() < .3 else None))
            flags = level << 8 | (rnd.random() < .5) | 2            # clipped to the view, so any place is safe
            x, y, frame = rnd.randrange(40, 150), rnd.randrange(0, V.ROWS - h), rnd.randrange(2)
            if flags & 1:
                # a mirrored shrunk picture pushed past the view's right edge makes the game blit from outside its
                # buffer (whatever is there): the same rule as verify_painter's case()
                drawn = w // 4
                x = min(x, max(8, 190 - (w - drawn)))
            sheets = [V.sheet(frames, 'rle'), V.sheet([V.split(f, True) for f in frames], 'rle'),
                      V.sheet([V.split(f, False) for f in frames], 'rle')]
            background = rnd.randbytes(64000)
            backs = (background[:40000], background[40000:] + bytes(16000))

            def reference(machine):
                got = []
                for data, bg in zip(sheets[1:], backs):
                    machine.load(data)
                    machine.screen(bg)
                    machine.sprite(frame, x, y, flags)
                    got.append(machine.planes(5))
                return got[0] + got[1][:24000]
            expected = reference(mended)
            patched.load(sheets[0])
            patched.e.uc.mem_write(V.TEMP, b'\xa7' * 0x30000)
            patched.screen(background)
            patched.sprite(frame, x, y, flags)
            got = patched.planes(8)
            name = '%s, %s' % (('3/4', '1/2', '1/4')[level - 1], 'narrow (1-16)' if narrow else 'wide')
            t = tally.setdefault(name, [0, 0, 0, 0])
            t[0] += 1
            t[1] += got != expected
            if got != expected and t[1] <= 2:
                print('     different: %s h %d w %d flags %X at %d,%d, planes %s' % (name, h, w, flags, x, y,
                      [p for p in range(8) if got[8000 * p:8000 * p + 8000] != expected[8000 * p:8000 * p + 8000]]))
            t[2] += expected != background
            if k % 3 == 0:
                t[3] += reference(plain) != expected
        return tally


def shrink_report(n, seed):
    tally = shrink(n, seed)
    for name, (cases, bad, changed, faulty) in sorted(tally.items()):
        check(bad == 0, 'shrink %-20s %4d cases (%d change the screen), %d different' % (name, cases, changed, bad))
    narrow34 = tally.get('3/4, narrow (1-16)', [0] * 4)[3]
    others = sum(t[3] for k, t in tally.items() if k != '3/4, narrow (1-16)')
    check(narrow34 > 0 and others == 0, 'control: without the hook the original differs on narrow 3/4 cells (%d) and '
          'nowhere else (%d)' % (narrow34, others))


# ── 7b. round 3: pictures kept ready ─────────────────────────────────────────
ARENA, SHEETS = 0x6a0000, 0x640000                      # in the harness's chip memory


def kept_machine(path, labels, room):
    """a painter machine whose kept pictures live at ARENA, with only `room` bytes of the block for them (0: none)"""
    import verify_painter as V
    import emu
    m = V.Machine(path, 8)
    m.at = {k: emu.CODE_BASE + v for k, v in labels.items()}
    exec_base = 0x6000                                  # AvailMem answers 800,000, FreeMem nothing
    m.e.uc.mem_write(exec_base - 216, G.w(0x203c) + G.l(800000) + G.w(0x4e75))
    m.e.uc.mem_write(exec_base - 210, G.w(0x4e75))
    m.e.w32(4, exec_base)
    m.e.w32(m.e.g(G.EXEC), exec_base)
    m.e.w16(emu.DATA_BASE + 0x4af0, 1)                  # draw at the places given, not inside a window
    if room:
        m.e.call(m.at['cache_init'], (), max_insn=100000, regs={'A0': ARENA})
        m.e.w32(m.at['cache'] + G.C_END, m.e.r32(m.at['cache'] + G.C_BASE) + room)
    return m


def kept_session(machines, seed, forget=True, cells=lambda frame: frame, rows=999):
    """one made-up run: some sheets in memory, lists of pictures drawn from them, sheets freed and others put in their
    place.  All machines get the same; -> number of lists whose screens differ from the first machine's"""
    import verify_painter as V
    rnd = random.Random(seed)
    places = 7
    step = 0xc000
    shelf = [None] * places
    different = lists = again = 0

    def stock(i):
        while True:
            mode, kind, frames, x, y, flags = V.case(rnd, rnd.randrange(7))
            data = V.sheet([cells(f) for f in frames], kind)
            if len(data) < step - 16 and x != -1 and frames[0][0][0][2] <= rows:       # (-1 is the list's mark)
                break
        body = struct.pack('>I', step - 8) + data
        for m in machines:
            if shelf[i] is not None and forget:
                handle = SHEETS - 0x100
                m.e.w32(handle, SHEETS + i * step + 4)
                m.call(G.R_FREE, ((handle, 4),))
            m.e.uc.mem_write(SHEETS + i * step, body)
        shelf[i] = (kind, x, y, flags)

    for i in range(places):
        stock(i)
    for _ in range(26):
        if rnd.random() < .3:
            stock(rnd.randrange(places))
        items = []
        for _ in range(rnd.randrange(1, 6)):
            i = rnd.randrange(places)
            kind, x, y, flags = shelf[i]
            frame = rnd.randrange(2)
            items.append((i, x, y, flags, frame))
            prepared = kind == 'rle' or (kind == 'raw' and flags & 1)
            if prepared and rnd.random() < .35:                     # the same picture again, without preparing it
                items.append((i, rnd.randrange(8, 100), y, flags & 0xff00 | 0x82, frame))
                again += 1
        lst = b''.join(struct.pack('>HIhhBBH', 0xffff, SHEETS + i * step + 4, x, y, f >> 8, f & 0xff, fr)
                       for i, x, y, f, fr in items) + struct.pack('>HI', 0xffff, 0)
        background = rnd.randbytes(64000)
        screens = []
        for m in machines:
            m.screen(background)
            m.e.uc.mem_write(SHEETS - 0x1000, lst)
            try:
                m.call(0x2398, ((SHEETS - 0x1000, 4), (V.BITMAP, 4)))
                screens.append(m.planes(8))
            except Exception as error:
                screens.append(repr(error))
        lists += 1
        different += any(x != screens[0] for x in screens[1:])
    return lists, different, again


def kept(n, seed):
    new, facts = G.build()
    labels = facts['labels']
    # the control: the comparison of the source's sample always says 'the same'
    blind = bytearray(new)
    c = G.layout(new)['root'][0]['data']
    at, end = c + labels['prepare'], c + labels['stale']
    first = blind.index(G.w(0x49ec, G.S_SAMPLE), at, end)
    branches = [p for p in range(first, end, 2) if blind[p:p + 2] == G.w(G.BNE)]
    assert len(branches) == 7
    for p in branches:
        blind[p:p + 4] = G.w(0x4e71, 0x4e71)
    with tempfile.TemporaryDirectory(dir=os.path.join(REPO, 'build', 'mm3-aga')) as tmp:
        paths = [os.path.join(tmp, x) for x in ('new', 'blind')]
        for path, data in zip(paths, (new, bytes(blind))):
            open(path, 'wb').write(data)

        for what, room, path, forget, wanted in (
                ('plenty of room', G.CACHE_BYTES - 8192, paths[0], True, True),
                ('little room (40 KB)', 40000, paths[0], True, True),
                ('frees not seen, sample only', G.CACHE_BYTES - 8192, paths[0], False, True),
                ('control: frees not seen, no sample', G.CACHE_BYTES - 8192, paths[1], False, False)):
            lists = bad = again = hits = misses = 0
            for k in range(n if wanted else max(2, n // 4)):
                pair = [kept_machine(p, labels, r) for p, r in ((paths[0], 0), (path, room))]
                a, b, c_ = kept_session(pair, seed * 1000 + k, forget)
                lists, bad, again = lists + a, bad + b, again + c_
                hits += pair[1].e.r32(pair[1].at['cache'] + G.C_HITS)
                misses += pair[1].e.r32(pair[1].at['cache'] + G.C_MISSES)
                if pair[0].e.r32(pair[0].at['cache'] + G.C_HITS):
                    bad += 1
            check((bad == 0) == wanted and hits > 0, 'kept pictures, %s: %d lists, %d different; %d taken ready, %d '
                  'prepared, %d drawn again in the list' % (what, lists, bad, hits, misses, again))


def patch_painter_base():
    import emu
    return emu.CODE_BASE


# ── 8. memory ───────────────────────────────────────────────────────────────
def memory():
    """memory the program asks for: the files each map's tables name, unpacked; sizes before and after conversion"""
    import ast
    sys.path.insert(0, os.path.join(REPO, 'tools', 'mm3', 'remake'))
    from mm3lib.amiga_cc import load_named_entries
    from current import current_files
    path = os.path.join(REPO, 'tools', 'mm3', 'remake', 'extract.py')
    fn = next(n for n in ast.parse(open(path).read()).body if isinstance(n, ast.FunctionDef) and n.name == 'hunks')
    space = {'struct': struct}
    exec(compile(ast.Module([fn], []), path, 'exec'), space)
    code, data = space['hunks'](G.EXE)[:2]
    d, relocs = data['data'], {o: h for h, offs in data['relocs'].items() for o in offs}

    def at(disp, n):
        return d[0x7ffe + disp: 0x7ffe + disp + n]

    def string_at(disp):
        o = 0x7ffe + disp
        blob = (code, data)[relocs[o]]['data']
        s = u32(d, o)
        return blob[s:blob.index(b'\0', s)].decode('latin-1').lower()

    named, keyed = {}, {}
    for name, payload, kind, _, e in load_named_entries(C.AMIGA):
        named.setdefault(name.lower(), (payload, kind, e.key))
        keyed.setdefault(e.key, (payload, kind, e.key))

    def size(name, converted):
        got = named.get(name) or keyed.get(amiga_hash(name))
        if not got:
            return 0
        made = C.convert(got[2], got[0], got[1]) if converted else None
        return len(made[0]) if made else len(got[0])

    member = current_files(C.AMIGA)
    series_of, order = list(at(-0x3aaf, 106)), list(at(-0x5436, 4))
    skies = [string_at(-0x4376), string_at(-0x4372)]
    sets = []
    for m in range(1, 107):
        maze, place = member('maze%02d.dat' % m), member('maze%02d.bin' % m)
        if not maze:
            continue
        names = []
        if m <= 40 and series_of[m - 1] is not None:
            names += ['%swl%d.vga' % (string_at(-0x43e6 + 4 * series_of[m - 1]), n) for n in order]
        else:
            names += [string_at(-0x43c2 + 4 * b) + '.vga' for b in maze[0x300:0x307] if b] + ['water.vga']
        names += [s if '.' in s else s + '.sky' for s in skies[:1]]
        if place:
            i = 0
            while place[i] != 0xff:
                i += 3
            for v in place[i + 1:i + 6]:
                if v != 0xff and 0x7ffe - 0x46a6 + 4 * v in relocs:
                    names.append(string_at(-0x46a6 + 4 * v) + '.pic')
        if m <= 0x41:
            for v in d[0x7ffe - 0x3e9b + 3 * (m - 1): 0x7ffe - 0x3e9b + 3 * m]:
                if v != 0xff and 0x7ffe - 0x4d2e + 4 * v in relocs:
                    names.append(string_at(-0x4d2e + 4 * v) + '.mon')
        sets.append((m, sorted(set(names))))
    always = ['global.icn', 'main.icn', 'combat.icn', 'protect.icn', 'hpbars.icn', 'restore.icn', 'dse.fac',
              'charpow.icn']
    always += ['%s1.fac' % string_at(-0x43fa + 4 * k) for k in range(5)] + ['pow%d.icn' % n for n in range(16)]
    always = sorted(set(always))
    new, facts = G.build()
    hunks = [len(h[0]) for h in load_file(new)[0]]
    ovs = [len(o[1][0][0]) for o in load_file(new)[2]]
    old_hunks = [len(h[0]) for h in load_file(open(G.EXE, 'rb').read())[0]]
    rows = [('program: code, data (with its zero part) and largest overlay', hunks[0] + 0xf278 + max(ovs),
             old_hunks[0] + 0xf278 + max(ovs), 'exact sizes'),
            ('two screens', 2 * G.SCREEN_BYTES, 80000, 'harness'),
            ('unpack buffer', G.UNPACK_BYTES, 22200, 'harness'),
            ('pictures held throughout (approx.)', sum(size(n, True) for n in always),
             sum(size(n, False) for n in always), 'estimate'),
            ('pictures of the largest map', max(sum(size(n, True) for n in s) for _, s in sets),
             max(sum(size(n, False) for n in s) for _, s in sets), 'estimate'),
            ('music and effects', 81920, 81920, 'guess')]
    print('%-62s %10s %10s' % ('', 'AGA', 'original'))
    for label, a, b, grade in rows:
        print('%-62s %7.0f KB %7.0f KB  %s' % (label, a / 1024, b / 1024, grade))
    print('%-62s %7.0f KB %7.0f KB' % ('total', sum(r[1] for r in rows) / 1024, sum(r[2] for r in rows) / 1024))


# ── 9. the DOS pictures (needs the files install.py's run leaves in build/mm3-aga/dos) ─────────────────────────
def dos(shard, shards, shift=0):
    """every frame that was rebuilt from a DOS picture, converted, then unpacked and drawn by the patched painter,
    against the DOS field it was made from, pixel by pixel (worked out here, not by the converter's own helpers).
    `shift`: draw this many pixels aside, the control"""
    import convert_cc as C
    import dos_pictures
    import verify_painter as V
    p = dos_pictures.load(os.path.join(REPO, 'build', 'mm3-aga', 'dos', 'cells.json'), REPO)
    new, _ = G.build(p.table)
    forms = {'raw': 0x8000, 'row': 0x4000, 'rle': 0}
    tally = {}
    number = 0
    with tempfile.TemporaryDirectory(dir=os.path.join(REPO, 'build', 'mm3-aga')) as tmp:
        path = os.path.join(tmp, 'new')
        open(path, 'wb').write(new)
        machine = V.Machine(path, 8)
        for name in sorted(p.files):
            sheet, frames = p.files[name]
            cells = C.parse_sheet(sheet)
            converted = None
            offset_form = {o: form for o, form, _ in cells}
            for f, frame in enumerate(frames):
                if frame is None:
                    continue
                number += 1
                if number % shards != shard:
                    continue
                converted = converted or C.dos_sheet(sheet, cells, frames, p)
                o1 = struct.unpack_from('>I', sheet, 2 + 8 * f)[0]
                ox, oy, h, width = struct.unpack_from('>hhHH', sheet, o1)
                form = offset_form[o1]
                w, row = frame['width'], 2 * ((width + 15) // 16)
                for mirrored in ((False, True) if form != 'row' else (False,)):
                    under = (f * 7 + 3) & 255
                    screen = bytearray([under]) * 64000
                    top = 0
                    if h > 200 or w > 320:
                        continue
                    drawn = 8 * row if mirrored else w
                    left = 0
                    if drawn > 320:
                        continue
                    for y in range(h):
                        for x in range(w):
                            v = frame['pixels'][y * w + x]
                            if v >= 0:
                                xx = 8 * row - 1 - x if mirrored else x
                                # the mirror bit is one of the clip bits: columns outside the view (8..223) are left out
                                if mirrored and not 8 <= left + xx < 224:
                                    continue
                                screen[320 * (top + y) + left + xx] = p.colour(v)
                    # the mirrored picture is moved left by the padding of its width
                    x = left - ox + ((8 * row - width) if mirrored else 0) + shift
                    start = b''.join(bytes([0xff if under >> b & 1 else 0]) * 8000 for b in range(8))
                    flags = forms[form] | (1 if mirrored else 0)
                    try:
                        machine.load(converted)
                        machine.screen(start)
                        machine.sprite(f, x, top - oy, flags)
                        got = machine.planes(8)
                        same = got == chunky_to_planes(screen)
                        kind = 'same' if same else 'different'
                        if not same and os.environ.get('DOSDBG'):
                            exp = chunky_to_planes(screen)
                            bad = [i for i in range(64000) if got[i] != exp[i]]
                            print(name, f, form, mirrored, (ox, oy, h, width), 'w', w, 'bad bytes', len(bad), 'planes',
                                  sorted({i // 8000 for i in bad}), 'cols', sorted({i % 40 for i in bad})[:6],
                                  'rows', sorted({i % 8000 // 40 for i in bad})[:4])
                    except Exception as error:
                        kind = 'failed: %s' % str(error)[:60]
                    key = (form + (' mirrored' if mirrored else ''), kind)
                    tally[key] = tally.get(key, 0) + 1
    return tally


def chunky_to_planes(screen):
    planes = [bytearray(8000) for _ in range(8)]
    for i, v in enumerate(screen):
        at, bit = i >> 3, 0x80 >> (i & 7)
        for b in range(8):
            if v >> b & 1:
                planes[b][at] |= bit
    return b''.join(bytes(q) for q in planes)


def dos_report(shard, shards, limit):
    tally = dos(shard, shards)
    for key in sorted({k for k, _ in tally}):
        total = sum(n for (k, _), n in tally.items() if k == key)
        check(tally.get((key, 'same'), 0) == total, 'DOS picture, %-14s %4d drawn, %d equal to the DOS field%s' %
              (key, total, tally.get((key, 'same'), 0),
               ''.join('; %d %s' % (n, how) for (k, how), n in tally.items() if k == key and how != 'same')))
    if shard == 0:
        control = dos(0, shards * 8, shift=1)
        check(not any(how == 'same' for _, how in control),
              'control: drawn one pixel aside, none of %d compares equal' % sum(control.values()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('what', choices=['program', 'pictures', 'shrink', 'kept', 'dos', 'memory'])
    ap.add_argument('--shard', default='0/1')
    ap.add_argument('--n', type=int, default=600)
    ap.add_argument('--frames', type=int, default=0, help='at most this many frames of each sheet (0: all)')
    a = ap.parse_args()
    if a.what == 'program':
        program()
    elif a.what == 'shrink':
        shrink_report(a.n, 1 + int(a.shard.split('/')[0]))
    elif a.what == 'kept':
        kept(max(1, a.n // 50), 1 + int(a.shard.split('/')[0]))
    elif a.what == 'dos':
        k, n = map(int, a.shard.split('/'))
        dos_report(k, n, a.frames)
    elif a.what == 'pictures':
        k, n = map(int, a.shard.split('/'))
        pictures(k, n, a.frames)
    else:
        memory()
    sys.exit(1 if FAILED else 0)


if __name__ == '__main__':
    main()
