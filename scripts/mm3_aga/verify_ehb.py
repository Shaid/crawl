#!/usr/bin/env python3
"""Checks of patch_ehb.py under Unicorn (a 68000), against the user's unpatched 32-colour program.

    P=tools/mm3/rules_oracle/.venv/bin/python
    $P scripts/mm3_aga/verify_ehb.py program              # loader, screens, page copy, printer
    $P scripts/mm3_aga/verify_ehb.py lists --n 2 --seed 1 # made-up 6-plane picture lists, with and without the store
    $P scripts/mm3_aga/verify_ehb.py single --n 200       # one picture at a time: also tall and narrow ones, tiles, redraw
    $P scripts/mm3_aga/verify_ehb.py archives --shard 0/4 # the patched program draws every frame of the converted archives

A masked blit treats each plane by itself, so a 6-plane picture must come out as two runs of the original: planes 0..4,
and plane 5 with four empty ones.  The blitter is our own model and finishes at once: no timing, no real Amiga."""
import argparse, os, random, struct, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import verify_game as T                                             # noqa: E402
import patch_game as G                                              # noqa: E402
import patch_68000 as P                                             # noqa: E402
import patch_ehb as H                                               # noqa: E402
import verify_painter as V                                          # noqa: E402
import verify_68000 as S                                            # noqa: E402

check = T.check
COLOURS = struct.pack('>32H', *(0x111 * (i % 16) for i in range(32)))        # the pictures' colours do not matter here


def part(pair, which):
    """a made-up frame's planes 0..5, or as 5-plane frames: 0..4, or 5 and four empty ones"""
    out = []
    for cell in pair:
        if cell is None:
            out.append(None)
            continue
        head, mask, planes, seed = cell
        empty = bytes(len(planes[0]))
        out.append((head, mask, {'all': planes[:6], 'low': planes[:5], 'high': planes[5:6] + [empty] * 4}[which], seed))
    return out


def expected(low, high):
    return low + high[:V.PLANE]


def machine(path, depth, labels=None, room=0):
    real = V.Machine
    V.Machine = lambda p, d: real(p, depth)
    try:
        return S.machine(path, labels, room)
    finally:
        V.Machine = real


def session(low, high, new, seed, forget):
    """verify_game.kept_session for three machines that hold different planes of the same pictures"""
    rnd = random.Random(seed)
    places, step, sheets = 7, 0xc000, T.SHEETS
    shelf = [None] * places
    lists = bad = 0

    def stock(i):
        while True:
            mode, kind, frames, x, y, flags = V.case(rnd, rnd.randrange(7))
            data = {m: V.sheet([part(f, which) for f in frames], kind) for m, which in ((low, 'low'), (high, 'high'), (new, 'all'))}
            if max(map(len, data.values())) < step - 16 and x != -1 and frames[0][0][0][2] <= 170:
                break
        for m, d in data.items():
            if shelf[i] is not None and forget:
                handle = sheets - 0x100
                m.e.w32(handle, sheets + i * step + 4)
                m.call(G.R_FREE, ((handle, 4),))
            m.e.uc.mem_write(sheets + i * step, struct.pack('>I', step - 8) + d)
        shelf[i] = (kind, x, y, flags)

    for i in range(places):
        stock(i)
    for _ in range(20):
        if rnd.random() < .3:
            stock(rnd.randrange(places))
        items = []
        for _ in range(rnd.randrange(1, 6)):
            i = rnd.randrange(places)
            kind, x, y, flags = shelf[i]
            frame = rnd.randrange(2)
            items.append((i, x, y, flags, frame))
            if (kind == 'rle' or (kind == 'raw' and flags & 1)) and rnd.random() < .35:
                items.append((i, rnd.randrange(8, 100), y, flags & 0xff00 | 0x82, frame))
        lst = b''.join(struct.pack('>HIhhBBH', 0xffff, sheets + i * step + 4, x, y, f >> 8, f & 0xff, fr)
                       for i, x, y, f, fr in items) + struct.pack('>HI', 0xffff, 0)
        ground = rnd.randbytes(6 * V.PLANE)
        got = {}
        for m, bg in ((low, ground[:5 * V.PLANE]), (high, ground[5 * V.PLANE:] + bytes(4 * V.PLANE)), (new, ground)):
            m.screen(bg)
            m.e.uc.mem_write(sheets - 0x1000, lst)
            try:
                m.call(0x2398, ((sheets - 0x1000, 4), (V.BITMAP, 4)))
                got[m] = m.planes(m.depth)
            except Exception as error:
                got[m] = repr(error).encode()
        lists += 1
        bad += got[new] != expected(got[low], got[high])
    return lists, bad


def lists(n, seed):
    old = open(G.EXE, 'rb').read()
    new, facts = H.build(COLOURS)
    c = G.layout(new)['root'][0]['data']
    shrunk = bytearray(new)                                 # control: the three shrinkers count 6 planes, as in the original
    for at in (0x27e2, 0x29fc, 0x2b06):
        assert shrunk[c + at:c + at + 2] == G.w(0x7607)
        shrunk[c + at:c + at + 2] = G.w(0x7606)

    def run(old_path, *paths):
        full = P.STORE - 8192
        for what, room, path, forget, wanted in (('no store', 0, paths[0], True, True), ('plenty of room', full, paths[0], True, True),
                                                 ('little room (30 KB)', 30000, paths[0], True, True),
                                                 ('control: shrinkers left at 6 planes', full, paths[1], True, False)):
            count = bad = hits = 0
            for k in range(n):
                m = [machine(old_path, 5), machine(old_path, 5), machine(path, 6, facts['labels'], room)]
                a, b = session(*m, seed * 1000 + k, forget)
                count, bad = count + a, bad + b
                hits += m[2].e.r32(m[2].at['cache'] + G.C_HITS)
            check((bad == 0) == wanted and (hits > 0) == (room > 0),
                  'against the original, %s: %d lists, %d different; %d taken ready' % (what, count, bad, hits))
    S.with_files(run, old, new, bytes(shrunk))


def single(n, seed):
    """one picture on a clean buffer.  There the original also draws cells above 170 rows right; a cell of 16 pixels or
    less at 3/4 size is compared with the same cell stored 32 pixels wide, which the original shrinks right"""
    old = open(G.EXE, 'rb').read()
    new, facts = H.build(COLOURS)

    def run(old_path, new_path):
        a, b = machine(old_path, 5), machine(new_path, 6, facts['labels'], 0)
        rnd, tally = random.Random(seed), {}
        for k in range(n):
            ground = rnd.randbytes(6 * V.PLANE)
            entry = ('tall', 'narrow', 'tile', 'redraw', 'sprite')[k % 5]
            if entry == 'tile':
                tiles = [V.planes_of(rnd, 8, 16, False) for _ in range(4)]
                index, x, y = rnd.randrange(4), rnd.randrange(0, 304), rnd.randrange(0, 192)
                data = [b''.join(b''.join(p[:6]) + mask for mask, p in tiles), b''.join(b''.join(p[:5]) + mask for mask, p in tiles),
                        b''.join(p[5] + bytes(64) + mask for mask, p in tiles)]
                draw = lambda m: m.tile(index, x, y)
            elif entry == 'narrow':
                h, wide = rnd.randrange(8, 100), rnd.randrange(4, 17)
                mask, planes = V.planes_of(rnd, h, wide, False)
                pad = lambda q: b''.join(q[i:i + 2] + b'\0\0' for i in range(0, len(q), 2))
                s = rnd.getrandbits(32)
                thin = [[((0, 0, h, wide), mask, planes, s), None]]
                fat = [[((0, 0, h, 32), pad(mask), [pad(q) for q in planes], s), None]]
                data = [V.sheet([part(f, 'all') for f in thin], 'rle')] + [V.sheet([part(f, x) for f in fat], 'rle') for x in ('low', 'high')]
                x, y = rnd.randrange(8, 150), rnd.randrange(0, 90)
                draw = lambda m: m.sprite(0, x, y, 0x100)
            else:
                while True:
                    mode, kind, frames, x, y, flags = V.case(rnd, rnd.randrange(7))
                    h = frames[0][0][0][2]
                    if entry == 'tall' and (kind != 'rle' or h <= 170):
                        continue
                    if entry == 'redraw' and (flags & 0x7f or flags & 0x4000 or flags & 0xff00 in (0x100, 0x200, 0x300)):
                        continue
                    break
                frame = rnd.randrange(2)
                data = [V.sheet([part(f, q) for f in frames], kind) for q in ('all', 'low', 'high')]
                if entry == 'redraw':
                    x, y = rnd.randrange(8, 120), rnd.randrange(0, 40)
                    draw = lambda m: m.redraw([(frame, x, y, flags)])
                else:
                    draw = lambda m: m.sprite(frame, x, y, flags)
            want = []
            for d, bg in ((data[1], ground[:5 * V.PLANE]), (data[2], ground[5 * V.PLANE:] + bytes(4 * V.PLANE))):
                a.load(d)
                a.screen(bg)
                draw(a)
                want.append(a.planes(5))
            b.load(data[0])
            b.e.uc.mem_write(V.TEMP, b'\xa5' * H.UNPACK_BYTES)              # ours must clear the whole buffer itself
            b.screen(ground)
            draw(b)
            t = tally.setdefault(entry, [0, 0, 0])
            t[0] += 1
            t[1] += b.planes(6) != expected(*want)
            t[2] += b.planes(6) != ground
        for entry, (count, bad, drew) in sorted(tally.items()):
            check(bad == 0 and drew > 0, 'one at a time, %s: %d, %d different (%d change the screen)' % (entry, count, bad, drew))
    S.with_files(run, old, new)


def archives(shard):
    """every frame of build/mm3-aga/install-ehb, one to a sheet, drawn at full size by the patched program: a pixel must
    get the colour number its cell holds there, and the ground must show where the mask is clear.  The original draws
    the same frame from the user's file: both must touch the same pixels"""
    import convert_cc as C
    part, of = map(int, shard.split('/'))
    new, facts = H.build(COLOURS)

    def cells(p):
        n = struct.unpack_from('>H', p, 0)[0]
        return n, [struct.unpack_from('>II', p, 2 + 8 * f) for f in range(n)]

    def frame(p, pair, ends):
        out = bytearray(10)
        struct.pack_into('>H', out, 0, 1)
        for k, o in enumerate(pair):
            if o:
                struct.pack_into('>I', out, 2 + 4 * k, len(out))
                out += p[o:ends[o]] + b'\0' * (ends[o] - o & 1)
        return bytes(out) + bytes(8)

    def run(old_path, new_path):
        a, b = machine(old_path, 5), machine(new_path, 6, facts['labels'], 0)
        drawn = bad = shape = seen = skipped = 0
        for name in C.ARCHIVES:
            x = open(os.path.join(C.AMIGA, name), 'rb').read()
            y = open(os.path.join(G.REPO, 'build', 'mm3-aga', 'install-ehb', name), 'rb').read()
            for e, f in zip(C.read_directory(x), C.read_directory(y)):
                p, kind = C.extract_entry(x, e)
                sheet = C.parse_sheet(p) if kind == 'lz' and len(p) != 40000 else None
                if not sheet:
                    continue
                q, _ = C.extract_entry(y, f)
                n, before = cells(p)
                _, after = cells(q)
                offsets = sorted({o for pair in after for o in pair if o} | {len(q)})
                ends = {o: offsets[i + 1] for i, o in enumerate(offsets[:-1])}
                old_ends, forms = {o: end for o, _, end in sheet}, {o: form for o, form, _ in sheet}
                done = set()
                for old_pair, new_pair in zip(before, after):
                    if not old_pair[0] or (old_pair, new_pair) in done:
                        continue
                    done.add((old_pair, new_pair))
                    seen += 1
                    if seen % of != part:
                        continue
                    dx, dy, h, wide = struct.unpack_from('>4H', q, new_pair[0])
                    if wide > 320 or h > 200:
                        skipped += 1
                        continue
                    flags = {'raw': 0x8000, 'row': 0x4000, 'rle': 0}[forms[old_pair[0]]]
                    row = 2 * ((wide + 15) // 16)
                    ground = random.Random(seen).randbytes(6 * V.PLANE)
                    b.load(frame(q, new_pair, ends))
                    b.e.uc.mem_write(V.TEMP, b'\xa5' * H.UNPACK_BYTES)
                    b.screen(ground)
                    b.sprite(0, -dx & 0xffffffff, -dy & 0xffffffff, flags)
                    got = b.planes(6)
                    a.load(frame(p, old_pair, old_ends))
                    a.screen(bytes(5 * V.PLANE))
                    a.sprite(0, -dx & 0xffffffff, -dy & 0xffffffff, flags)
                    zero = a.planes(5)
                    a.screen(b'\xff' * (5 * V.PLANE))
                    a.sprite(0, -dx & 0xffffffff, -dy & 0xffffffff, flags)
                    ones = a.planes(5)
                    # our own reading of the cell
                    body, size = q[new_pair[0] + 8:ends[new_pair[0]]], h * row
                    if flags == 0:
                        out = bytearray(7 * size)
                        for o in filter(None, new_pair):        # the film's frames have a second cell, written over the first
                            at, to = o + 8, 0
                            while (m := struct.unpack_from('>H', q, at)[0]) != 0xffff:
                                at += 2
                                if m & 0x8000:
                                    to += 2 * (~m & 0xffff)
                                else:
                                    out[to:to + 2 * m] = q[at:at + 2 * m]
                                    at, to = at + 2 * m, to + 2 * m
                        body = bytes(out)
                    mask, rest = (body[:row] * h, body[row:]) if flags == 0x4000 else (body[:size], body[size:])
                    want = bytearray(ground)
                    for k in range(6):
                        for r in range(h):
                            i = k * V.PLANE + 40 * r
                            m = int.from_bytes(mask[r * row:(r + 1) * row][:40], 'big')
                            c = int.from_bytes(rest[(k * h + r) * row:(k * h + r + 1) * row][:40], 'big')
                            w_ = min(row, 40)
                            g = int.from_bytes(want[i:i + w_], 'big')
                            want[i:i + w_] = (g & ~m | c & m).to_bytes(w_, 'big')
                    drawn += 1
                    bad += got != bytes(want)
                    # where the original leaves the ground: a pixel that differs between a black and a white ground
                    left = bytes(u ^ v for u, v in zip(zero[:V.PLANE], ones[:V.PLANE]))
                    ours = bytearray(b'\xff' * V.PLANE)
                    for r in range(h):
                        w_ = min(row, 40)
                        m = int.from_bytes(mask[r * row:(r + 1) * row][:40], 'big')
                        ours[40 * r:40 * r + w_] = ((1 << 8 * w_) - 1 & ~m).to_bytes(w_, 'big')
                    shape += left != bytes(ours)
        check(drawn > 0 and bad == 0, 'archives: %d frames drawn by the patched program, %d different from the cell; %d too large, left out' % (drawn, bad, skipped))
        print('     of these %d have another outline than the Amiga picture (the DOS art is drawn anew)' % shape)
    S.with_files(run, open(G.EXE, 'rb').read(), new)


def program():
    old = open(G.EXE, 'rb').read()
    new, facts = H.build(COLOURS)
    a, b = T.load_file(old), T.load_file(new)
    areas = facts['areas']
    for what, x, y, places in (('data hunk', a[0][1][0], b[0][1][0], areas['data']),
                               ('overlay 1', a[2][0][1][0][0], b[2][0][1][0][0], areas['ov1'])):
        allowed = {i for at, n in places for i in range(at, at + n)}
        check(len(x) == len(y) and all(x[i] == y[i] or i in allowed for i in range(len(x))), '%s: only the %d listed places differ' % (what, len(places)))
    check([o[1][0][0] for o in a[2]][1:] == [o[1][0][0] for o in b[2]][1:] and len(b[2]) == 8, 'the other 7 overlays, OV3 among them: unchanged')

    def rest(new_path, old_path):
        bad = 0
        for k in range(4):
            m, r = T.make_machine(new_path), random.Random(k)
            e, index = m.e, k & 1
            V.Aga(m.uc)
            e.w32(e.g(G.GFX), m.bases['gfx'])
            images, pages = [r.randbytes(48000), r.randbytes(48000)], (0x660000, 0x680000)
            for i in (0, 1):
                bm = 0x645000 + 0x100 * i
                e.w32(e.g(G.BITMAPS) + 4 * i, bm)
                m.uc.mem_write(bm, struct.pack('>HHBBH', 40, 200, 0, 6, 0) + b''.join(struct.pack('>I', pages[i] + 8000 * p) for p in range(6)))
                m.uc.mem_write(pages[i] - 256, b'\x5a' * 48512)
                m.uc.mem_write(pages[i], images[i])
            e.w16(e.g(G.PAGE_INDEX), index)
            m.call(m.emu.CODE_BASE + G.R_COPY)
            edge = b'\x5a' * 256
            bad += [bytes(m.uc.mem_read(q - 256, 48512)) for q in pages] != [edge + images[1 - index] + edge] * 2
        check(not bad, 'page copy: both page numbers, all 48,000 bytes, nothing around them')
        T.check_printer(new_path, old_path)
    S.with_files(rest, new, old)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('what', choices=('program', 'lists', 'single', 'archives'))
    ap.add_argument('--n', type=int, default=2)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--shard', default='0/1')
    a = ap.parse_args()
    {'archives': lambda: archives(a.shard), 'program': program, 'lists': lambda: lists(a.n, a.seed), 'single': lambda: single(a.n, a.seed)}[a.what]()
    sys.exit(1 if T.FAILED else 0)


if __name__ == '__main__':
    main()
