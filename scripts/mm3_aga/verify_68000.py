#!/usr/bin/env python3
"""Checks of patch_68000.py under Unicorn (a 68000), against the user's unpatched program.

    P=tools/mm3/rules_oracle/.venv/bin/python
    $P scripts/mm3_aga/verify_68000.py program             # loader, page copy, flip, printer
    $P scripts/mm3_aga/verify_68000.py kept --n 6 --seed 1 # made-up picture lists, original against patched, by pixels

The blitter is our own model and library calls are stubs; nothing here shows how a real Amiga behaves."""
import argparse, os, random, struct, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import verify_game as T                                             # noqa: E402
import patch_game as G                                              # noqa: E402
import patch_68000 as P                                             # noqa: E402
import verify_painter as V                                          # noqa: E402

check = T.check


def loader(old, new, facts):
    a, b = T.load_file(old), T.load_file(new)
    before, after = a[0][0][0], b[0][0][0]
    allowed = set()
    for at, n in facts['changed']:
        allowed |= set(range(at, at + n))
    wrong = [i for i in range(len(before)) if before[i] != after[i] and i not in allowed]
    check(not wrong, 'root code: only the listed places differ (%d places)' % len(facts['changed']))
    check(a[0][1][0] == b[0][1][0], 'data hunk: unchanged')
    check([o[1][0][0] for o in a[2]] == [o[1][0][0] for o in b[2]] and len(b[2]) == 8, 'the 8 overlays, OV3 among them: unchanged')


def copies(new_path):
    bm, pages, bad = (0x645000, 0x645100), (0x660000, 0x680000), 0
    for k in range(6):
        m = T.make_machine(new_path)
        e, r, index = m.e, random.Random(100 + k), k & 1
        V.Aga(m.uc)
        e.w32(e.g(G.GFX), m.bases['gfx'])
        images = [r.randbytes(40000), r.randbytes(40000)]
        for i in (0, 1):
            e.w32(e.g(G.BITMAPS) + 4 * i, bm[i])
            m.uc.mem_write(bm[i], struct.pack('>HHBBH', 40, 200, 0, 5, 0) +
                           b''.join(struct.pack('>I', pages[i] + 8000 * p) for p in range(5)))
            m.uc.mem_write(pages[i] - 256, b'\x5a' * (40000 + 512))
            m.uc.mem_write(pages[i], images[i])
        e.w16(e.g(G.PAGE_INDEX), index)
        kept = {x: 0x1000 + i for i, x in enumerate(('D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A2', 'A3', 'A5', 'A6'))}
        m.call(m.emu.CODE_BASE + G.R_COPY, regs=kept)
        got = [bytes(m.uc.mem_read(pages[i] - 256, 40000 + 512)) for i in (0, 1)]
        edge = b'\x5a' * 256
        bad += got != [edge + images[1 - index] + edge] * 2 or any(m.reg(x) != v for x, v in kept.items())
        bad += [x[:2] for x in m.calls] != [('gfx', -456), ('gfx', -228), ('gfx', -462)]
    check(not bad, 'page copy: both page numbers, all 40,000 bytes, nothing around them, registers kept (6 pairs)')


def flips(new_path, old_path):
    def show(path, version):
        m = T.make_machine(path)
        e = m.e
        window, screen, rasinfo = 0x641000, 0x642000, 0x643000
        for lib, at in (('gfx', G.GFX), ('intuition', G.INTUITION), ('exec', G.EXEC)):
            e.w32(e.g(at), m.bases[lib])
        e.w16(m.bases['gfx'] + 20, version)
        e.w32(e.g(-0x1cc8), window)
        e.w32(window + 0x2e, screen)
        e.w32(screen + 0x50, rasinfo)
        for k in (0, 1):
            e.w32(e.g(G.BITMAPS) + 4 * k, 0x645000 + 0x100 * k)
        e.w16(e.g(G.PAGE_INDEX), 0)
        out = []
        for _ in range(3):
            m.calls.clear()
            m.call(m.emu.CODE_BASE + G.R_FLIP)
            out.append(([(n, v, r['A0']) for n, v, r in m.calls if (n, v) not in (('gfx', -228), ('exec', -216))],
                        e.r32(rasinfo + 4), e.r16(e.g(G.PAGE_INDEX))))
        return out
    old, new, v34 = show(old_path, 40), show(new_path, 40), show(new_path, 34)
    check([x[1:] for x in old] == [x[1:] for x in new], 'page flip: the same BitMap and page number as in the original')
    check(all([c[:2] for c in x[0]] == [('gfx', -588), ('gfx', -270)] and x[0][0][2] == 0x64202c for x in new),
          'page flip: ScrollVPort of the screen\'s ViewPort, WaitTOF')
    check([[c[:2] for c in x[0]] for x in v34] == [[c[:2] for c in x[0]] for x in old] and v34[0][1:] == old[0][1:],
          'page flip on Kickstart 1.3: MakeScreen and RethinkDisplay as in the original')


def with_files(work, *data):
    with tempfile.TemporaryDirectory(dir=os.path.join(G.REPO, 'build', 'mm3-aga')) as tmp:
        paths = []
        for i, d in enumerate(data):
            paths.append(os.path.join(tmp, 'p%d' % i))
            open(paths[-1], 'wb').write(d)
        return work(*paths)


def program():
    old = open(G.EXE, 'rb').read()
    new, facts = P.build()
    loader(old, new, facts)

    def rest(new_path, old_path):
        copies(new_path)
        flips(new_path, old_path)
        T.check_printer(new_path, old_path)
    with_files(rest, new, old)


def machine(path, labels, room):
    """a painter machine; for the patched program with `room` bytes of the store (0: no store)"""
    m = V.Machine(path, 5)
    import emu
    base = 0x6000                                           # AvailMem answers 800,000, FreeMem nothing
    m.e.uc.mem_write(base - 216, G.w(0x203c) + G.l(800000) + G.w(0x4e75))
    m.e.uc.mem_write(base - 210, G.w(0x4e75))
    m.e.w32(4, base)
    m.e.w32(m.e.g(G.EXEC), base)
    m.e.w16(emu.DATA_BASE + 0x4af0, 1)                      # draw at the places given, not inside a window
    if labels:
        m.at = {k: emu.CODE_BASE + v for k, v in labels.items()}
        if room:
            m.e.call(m.at['cache_init'], (), max_insn=100000, regs={'A0': T.ARENA})
            m.e.w32(m.at['cache'] + G.C_END, m.e.r32(m.at['cache'] + G.C_BASE) + room)
    return m


def kept(n, seed):
    """cells of at most 170 rows: above that the original's clear asks for more than 1,023 rows, does not clear the
    buffer and draws what was left in it (one such picture in the user's files, and it is not a packed one)"""
    old = open(G.EXE, 'rb').read()
    new, facts = P.build()
    at = facts['labels']
    c = G.layout(new)['root'][0]['data']
    blind = bytearray(new)                                  # control: the sample is never found to differ
    first = blind.index(G.w(0x49ec, G.S_SAMPLE), c + at['prepare'], c + at['stale'])
    sites = [p for p in range(first, c + at['stale'], 2) if blind[p:p + 2] == G.w(G.BNE)]
    assert len(sites) == 7
    for p in sites:
        blind[p:p + 4] = G.w(0x4e71, 0x4e71)
    unmirrored = bytearray(new)                             # control: a kept picture is mirrored once more
    p = unmirrored.index(G.w(G.BNE), c + at['mirror'])
    unmirrored[p:p + 4] = G.w(0x4e71, 0x4e71)

    def run(old_path, *paths):
        full = P.STORE - 8192
        for what, room, path, forget, wanted in (
                ('no store', 0, paths[0], True, True), ('plenty of room', full, paths[0], True, True),
                ('little room (30 KB)', 30000, paths[0], True, True),
                ('frees not seen, sample only', full, paths[0], False, True),
                ('control: frees not seen, no sample', full, paths[1], False, False),
                ('control: mirrored twice', full, paths[2], True, False)):
            lists = bad = again = hits = misses = 0
            for k in range(n):
                pair = [machine(old_path, None, 0), machine(path, at, room)]
                a, b, d = T.kept_session(pair, seed * 1000 + k, forget, lambda f: V.split(f, True), 170)
                lists, bad, again = lists + a, bad + b, again + d
                state = pair[1].at['cache']
                hits += pair[1].e.r32(state + G.C_HITS)
                misses += pair[1].e.r32(state + G.C_MISSES)
            check((bad == 0) == wanted and (hits > 0) == (room > 0), 'against the original, %s: %d lists, %d different; '
                  '%d taken ready, %d prepared, %d drawn again' % (what, lists, bad, hits, misses, again))
    with_files(run, old, new, bytes(blind), bytes(unmirrored))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('what', choices=('program', 'kept'))
    ap.add_argument('--n', type=int, default=6)
    ap.add_argument('--seed', type=int, default=1)
    a = ap.parse_args()
    program() if a.what == 'program' else kept(a.n, a.seed)
    sys.exit(1 if T.FAILED else 0)


if __name__ == '__main__':
    main()
