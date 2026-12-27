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
              [(a, a + 16) for a in (0x2654, 0x2c58)] + [(a, a + 2) for a in (0x27e2, 0x29fc, 0x2b06)]
    allowed = [(s, e - s) for s, e in painter] + facts['changed']['root']
    code0, code1 = r0[0][0], r1[0][0]
    check(len(code1) == len(code0) + facts['new_len'] and not differing(code0, code1[:len(code0)], allowed),
          'loader: first hunk differs only in the listed places (+%d new bytes)' % facts['new_len'])
    added = {(0, o) for o in facts['new_relocs']}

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
            regs = {r: self.reg(r) for r in ('D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A0', 'A1')}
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


def same_show(old, new):
    if len(old) != len(new):
        return False
    for a, b in zip(old, new):
        if a[0] != b[0]:
            return False
        if a[0] == 'load':
            if len(a[1]) != 32 or len(b[1]) != 256 or b[1][:32] != a[1] or b[1][32:64] != a[1] or any(map(any, b[1][64:])):
                return False
        elif a != b:
            return False
    return True


def check_fades(new_path, old_path):
    rnd = random.Random(7)
    loads = 0
    ok = True
    for trial in range(6):
        words = [rnd.randrange(4096) for _ in range(32)]
        script = [('load',)] + [('fade', rnd.choice([0, 0, 1, 1, 2]), rnd.choice([0, 4, 10, 19, 20, 45, 400]))
                                for _ in range(6)] + [('fade', 1, 4), ('fade', 0, 4), ('load',)]
        a, b = fade_run(old_path, script, words), fade_run(new_path, script, words)
        ok &= same_show(a, b)
        loads += sum(x[0] == 'load' for x in a)
    check(ok, 'fades: 6 made-up palettes, %d palette loads: colours 0-31, delays and flag as the original, '
              '32-63 the same again, 64-255 black' % loads)
    w2 = [w ^ 0x111 for w in words]
    check(not same_show(fade_run(old_path, script, words), fade_run(new_path, script, w2)),
          'control: another palette does not compare equal')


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
    script = [(900000, 700000, False), (880000, 600000, False), (400000, 300000, True), (870000, 650000, False),
              (399000, 310000, True), (860000, 200000, False), (100000, 90000, True), (850000, 600000, False)]
    a, ac, aw = flips(old_path, script, 3, False)
    b, bc, bw = flips(new_path, script, 3, True)
    check(a == b and ac == bc, 'report: page flip and free do what they did (8 made-up calls)')
    check(len(bw) == 3 and not aw, 'report: written 3 times (second picture, then each drop of 16 KB or more)')
    if bw:
        last = dict(line.decode().rsplit(None, 1) for line in bw[-1].splitlines()[1:])
        want = {G.FIELDS[i][0].strip(): v for i, v in
                ((0, '64'), (2, '900000'), (3, '100000'), (4, '90000'), (5, '90000'))}
        got = {k.strip(): v for k, v in last.items()}
        check(all(got.get(k) == v for k, v in want.items()), 'report: fields as fed in (width 64, lows)')
        print('     ' + bw[-1].decode().replace('\n', '\n     ').rstrip())
    for fmode, width in ((0, b'16'), (1, b'32')):
        _, _, w = flips(new_path, script[:2], fmode, True)
        check(w and w[0].splitlines()[1].split()[-1] == width, 'report: FMODE %d reads as %s bits' % (fmode, int(width)))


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


# ── 7. every converted picture through the program's painter and unpacker ────
FLAGS = {'raw': [0x8000, 0x8001, 0x8002], 'row': [0x4000, 0x4002], 'rle': [0, 1, 0x100, 0x200, 0x300, 2, 0x101, 3]}


def guarded(V):
    """verify_painter's machine with a wider guard: nothing may be written outside the screen up to the unpack buffer,
    and the bitmap record must stay as it was"""
    class Guarded(V.Machine):
        def screen(self, background):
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
    exactly the drawn pixels in planes 5-7 ('spill': planes 6-7 right, plane 5 not).  OriginalFails means: the original cannot draw at this position."""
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
            return Machine(old_path, 5), Machine(new_path, 8), Machine(old_path, 8)
        original, patched, unpatched = machines()
        unpacker = V.Machine(new_path, 8)
        number, unpacked, unpack_bad, spills = 0, 0, 0, 0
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
                e = unpacker.e
                src, dst = 0x660000, 0x6a0000
                e.uc.mem_write(src, packed)
                e.uc.mem_write(dst, b'\xa5' * (len(after) + 64))
                e.call(patch_painter_base() + 0x55c4, ((src, 4), (dst, 4)), max_insn=60_000_000)
                unpacked += 1
                unpack_bad += bytes(e.uc.mem_read(dst, len(after) + 64)) != after + b'\xa5' * 64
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
                    if r == 'spill':
                        # allowed only for the 3/4 shrink of a cell 16 pixels wide or less, and only as extra bits
                        if flags & 0x300 == 0x100 and wd <= 16:
                            spills += 1
                            r = None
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
    check(unpack_bad == 0, 'unpacker (the program\'s, R+55C4): %d converted entries, %d wrong' % (unpacked, unpack_bad))
    for form, t in sorted(tally.items()):
        n, bad, none, plain = (t + [0])[:4]
        check(bad == 0, 'painter, %-4s: %d frames, %d different; %d the original cannot draw at any tried position '
              '(no verdict); %d fell back to the plain form' % (form, n, bad, none, plain))
    print('     frames with the narrow 3/4 spill in plane 5 (colours 32-63, same as 0-31): %d' % spills)
    for label, (n, bad) in controls.items():
        if n:                                       # a shard may hold no case for a control
            check(bad > 0, 'control: %s: %d of %d different' % (label, bad, n))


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('what', choices=['program', 'pictures', 'memory'])
    ap.add_argument('--shard', default='0/1')
    ap.add_argument('--frames', type=int, default=0, help='at most this many frames of each sheet (0: all)')
    a = ap.parse_args()
    if a.what == 'program':
        program()
    elif a.what == 'pictures':
        k, n = map(int, a.shard.split('/'))
        pictures(k, n, a.frames)
    else:
        memory()
    sys.exit(1 if FAILED else 0)


if __name__ == '__main__':
    main()
