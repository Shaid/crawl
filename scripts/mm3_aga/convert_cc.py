#!/usr/bin/env python3
"""AGA version, round 1: rebuild the user's .cc archives with the Amiga pictures in 8 colour planes (upper three empty).

    python3 scripts/mm3_aga/convert_cc.py          # writes build/mm3-aga/cc/*.cc, reads each back and compares

Pictures: sprite sheets (every storage form the program reads), the 16x8 tile sheet and the 320x200 screens.
Everything else is copied byte for byte.  intro.cc belongs to the separate intro program and is not converted."""
import os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
from mm3lib.amiga_cc import amiga_hash, read_directory, extract_entry, lz_decompress    # noqa: E402

AMIGA = os.path.join(REPO, 'data', 'mm3', 'amiga')
OUT = os.path.join(REPO, 'build', 'mm3-aga', 'cc')
ARCHIVES = ['game.cc', 'global.cc', 'mm3-01.cc', 'mm3-02.cc', 'mm3-03.cc', 'mm3-04.cc', 'mm3-05.cc']
TILE_SHEET = 'scroll.dat'
SCREEN_KEYS = None


def rle_walk(p, at, end):
    """(words produced, bytes used) of a run-length body, or None"""
    start, got = at, 0
    while at + 2 <= end:
        m = struct.unpack_from('>H', p, at)[0]
        at += 2
        if m == 0xffff:
            return got, at - start
        if m & 0x8000:
            got += ~m & 0xffff
        else:
            got += m
            at += 2 * m
    return None


def parse_sheet(p):
    """-> [(offset, form, end)] of the cells, or None if `p` is not a sprite sheet.  A sheet is: u16 frame count, two
    u32 cell offsets per frame, then the cells back to back; cell = x, y, height, width and a body in one of three
    forms: 'raw' (mask and 5 planes), 'row' (one mask row and 5 planes), 'rle' (6 planes, run lengths)."""
    if len(p) < 10:
        return None
    n = struct.unpack_from('>H', p, 0)[0]
    if not 0 < n <= 600 or 2 + 8 * n > len(p):
        return None
    offsets = sorted(set(o for o in struct.unpack_from('>%dI' % (2 * n), p, 2) if o))
    if not offsets or offsets[0] != 2 + 8 * n or any(o + 8 > len(p) for o in offsets):
        return None
    cells = []
    for i, o in enumerate(offsets):
        end = offsets[i + 1] if i + 1 < len(offsets) else len(p)
        _, _, h, width = struct.unpack_from('>4H', p, o)
        if not (0 < width <= 640 and 0 < h <= 400):
            return None
        row, size = 2 * ((width + 15) // 16), end - o - 8
        walk = rle_walk(p, o + 8, end)
        if walk == (3 * row * h, size):
            form = 'rle'
        elif size == 6 * h * row:
            form = 'raw'
        elif size == row + 5 * h * row:
            form = 'row'
        else:
            return None
        cells.append((o, form, end))
    return cells


def convert_sheet(p, cells, more=3):
    """`more` empty planes behind the five of every cell"""
    n = struct.unpack_from('>H', p, 0)[0]
    out = bytearray(p[:2 + 8 * n])
    moved = {}
    for o, form, end in cells:
        _, _, h, width = struct.unpack_from('>4H', p, o)
        row = 2 * ((width + 15) // 16)
        moved[o] = len(out)
        if form == 'rle':                                   # skip the new planes before the end marker
            words, extra = more * row * h // 2, b''
            while words:
                step = min(words, 0x7fff)
                extra += struct.pack('>H', 0xffff & ~step)
                words -= step
            out += p[o:end - 2] + extra + b'\xff\xff'
        else:
            out += p[o:end] + bytes(more * row * h)
    for i in range(2 * n):
        o = struct.unpack_from('>I', p, 2 + 4 * i)[0]
        if o:
            struct.pack_into('>I', out, 2 + 4 * i, moved[o])
    return bytes(out)


def convert_tiles(p, more=3, colours=None):
    """tile = 5 planes of 16 bytes and the mask; gets empty planes before the mask, or other colour numbers"""
    assert len(p) % 96 == 0
    if colours:
        return b''.join(recolour(p[i:i + 80], p[i + 80:i + 96], 5 + more, colours) + p[i + 80:i + 96] for i in range(0, len(p), 96))
    return b''.join(p[i:i + 80] + bytes(16 * more) + p[i + 80:i + 96] for i in range(0, len(p), 96))


def recolour(body, mask, planes, colours):
    """5 planes -> `planes` planes with each colour number replaced; nothing where the mask is clear"""
    import numpy as np
    n = len(body) // 5
    bits = np.unpackbits(np.frombuffer(body, np.uint8)).reshape(5, -1)
    number = np.array(colours)[sum(bits[k].astype(int) << k for k in range(5))]
    keep = np.unpackbits(np.frombuffer(mask, np.uint8)) if mask else 1
    assert mask is None or len(mask) == n
    return b''.join(np.packbits((number >> k & 1) * keep).tobytes() for k in range(planes))


def recoloured_sheet(p, cells, planes, colours):
    """a sheet with other colour numbers.  A frame's two cells (a picture and what is written over it) become one."""
    from dos_pictures import run_lengths
    n = struct.unpack_from('>H', p, 0)[0]
    out, known = bytearray(p[:2 + 8 * n]), {(0, 0): 0}
    forms = {o: form for o, form, _ in cells}

    def unpack(buffer, at):
        to = 0
        while (m := struct.unpack_from('>H', p, at)[0]) != 0xffff:
            at += 2
            if m & 0x8000:
                to += 2 * (~m & 0xffff)
            else:
                buffer[to:to + 2 * m] = p[at:at + 2 * m]
                at, to = at + 2 * m, to + 2 * m

    for f in range(n):
        pair = struct.unpack_from('>II', p, 2 + 8 * f)
        if pair not in known:
            o, over = pair
            _, _, h, width = struct.unpack_from('>4H', p, o)
            size = h * 2 * ((width + 15) // 16)
            form = forms[o]
            assert not over or form == 'rle', 'two cells of stored planes'
            if form == 'rle':
                body = bytearray(6 * size)
                unpack(body, o + 8)
                if over:
                    unpack(body, over + 8)
            else:
                body = p[o + 8:]
            stored = size // h if form == 'row' else size
            mask, body = bytes(body[:stored]), bytes(body[stored:stored + 5 * size])
            new = mask + recolour(body, mask * (size // stored), planes, colours)
            known[pair] = len(out)
            out += p[o:o + 8] + (run_lengths(new) if form == 'rle' else new)
        struct.pack_into('>II', out, 2 + 8 * f, known[pair], 0)
    return bytes(out)


def dos_sheet(p, cells, frames, pictures):
    """like convert_sheet, but the frames that have a DOS picture are built from it.  A frame's two cells (a picture and
    what is written over it) become one; position, size and storage form stay the program's."""
    n = struct.unpack_from('>H', p, 0)[0]
    out = bytearray(p[:2 + 8 * n])
    forms = {o: form for o, form, _ in cells}
    ends = {o: end for o, _, end in cells}
    placed = {}

    def place(cell):
        if cell not in placed:
            placed[cell] = len(out)
            out.extend(cell)
            if len(out) & 1:
                out.append(0)
        return placed[cell]

    def amiga(o):
        one = convert_sheet(struct.pack('>HII', 1, 10, 0) + p[o:ends[o]], [(10, forms[o], 10 + ends[o] - o)], pictures.PLANES - 5)
        return place(one[10:])

    for f in range(n):
        o1, o2 = struct.unpack_from('>II', p, 2 + 8 * f)
        frame = frames[f]
        if frame is None:
            new = (amiga(o1) if o1 else 0, amiga(o2) if o2 else 0)
        else:
            header = struct.unpack_from('>4H', p, o1)
            new = (place(pictures.cell(frame, header, forms[o1])), 0)
        struct.pack_into('>II', out, 2 + 8 * f, *new)
    return bytes(out)


def convert(key, payload, kind, pictures=None):
    """-> (new payload, what) or None to keep the entry as it is.  `pictures`: dos_pictures.Pictures, or None for the
    Amiga pictures."""
    if kind != 'lz':
        return None
    planes = pictures.PLANES if pictures else 8
    # the 64-colour build has other colours at most numbers: what stays Amiga gets the numbers nearest to its colours
    colours = getattr(pictures, 'amiga', None)
    if colours and key in pictures.film:
        colours = None
    if key == amiga_hash(TILE_SHEET):
        return convert_tiles(payload, planes - 5, colours), 'tiles'
    if pictures:
        for name in pictures.screens:
            if key == amiga_hash(name) and len(payload) == 5 * 8000:
                return pictures.screen(name), 'DOS screen'
    if len(payload) == 5 * 8000:
        return (recolour(payload, None, planes, colours) if colours else payload + bytes((planes - 5) * 8000)), 'screen'
    cells = parse_sheet(payload)
    if cells:
        if pictures:
            for name, (sheet, frames) in pictures.files.items():
                if key == amiga_hash(name) and payload == sheet:
                    if colours and None in frames:
                        amiga = recoloured_sheet(payload, cells, planes, colours)
                        return mixed_sheet(payload, cells, frames, pictures, amiga), 'DOS sheet'
                    return dos_sheet(payload, cells, frames, pictures), 'DOS sheet'
        if colours:
            return recoloured_sheet(payload, cells, planes, colours), 'sheet'
        return convert_sheet(payload, cells, planes - 5), 'sheet'
    return None


def mixed_sheet(p, cells, frames, pictures, amiga):
    """a DOS sheet whose frames without a DOS picture come from `amiga`, the sheet recoloured"""
    n = struct.unpack_from('>H', p, 0)[0]
    out = bytearray(dos_sheet(p, cells, frames, pictures))
    ends = sorted({o for o in struct.unpack_from('>%dI' % (2 * n), amiga, 2) if o} | {len(amiga)})
    for f in range(n):
        o = struct.unpack_from('>I', amiga, 2 + 8 * f)[0]
        if frames[f] is None and o:
            struct.pack_into('>II', out, 2 + 8 * f, len(out), 0)
            out += amiga[o:ends[ends.index(o) + 1]]
    return bytes(out)


def compress(data):
    """an entry in the program's LZ77 form: u32 stream length, u32 length, flag bytes (LSB first, 1 = literal),
    matches as ring position and length 3..18.  The ring starts at 0xFEE."""
    out, n = bytearray(), len(data)
    heads, i = {}, 0
    flags_at, bit = 0, 8

    def token(literal):
        nonlocal flags_at, bit
        if bit == 8:
            flags_at, bit = len(out), 0
            out.append(0)
        if literal:
            out[flags_at] |= 1 << bit
        bit += 1

    def remember(at):
        if at + 3 <= n:
            chain = heads.setdefault(data[at:at + 3], [])
            chain.append(at)
            if len(chain) > 64:
                del chain[:32]

    while i < n:
        best, where = 0, 0
        limit = min(18, n - i)
        if limit >= 3:
            tried = 0
            for j in reversed(heads.get(data[i:i + 3], ())):
                if i - j > 4000 or tried >= 24:
                    break
                tried += 1
                k = 3
                while k < limit and data[j + k] == data[i + k]:
                    k += 1
                if k > best:
                    best, where = k, j
                    if k == limit:
                        break
        if best >= 3:
            token(False)
            ring = (0xfee + where) & 0xfff
            out.append(ring & 0xff)
            out.append((ring >> 8) << 4 | (best - 3))
            for at in range(i, i + best):
                remember(at)
            i += best
        else:
            token(True)
            out.append(data[i])
            remember(i)
            i += 1
    return struct.pack('>II', len(out), n) + bytes(out)


def rebuild(data, pictures=None):
    """-> (new archive, [(entry, new payload or None, what)])"""
    entries = read_directory(data)
    blocks, what = {}, []
    for e in entries:
        payload, kind = extract_entry(data, e)
        assert payload is not None
        new = convert(e.key, payload, kind, pictures)
        if new is None:
            blocks[e.index] = data[e.offset:e.offset + e.size]
            what.append((e, None, 'kept'))
        else:
            blocks[e.index] = compress(new[0])
            what.append((e, new[0], new[1]))
    head = 2 + 10 * len(entries)
    order = sorted(entries, key=lambda e: e.offset)
    assert order[0].offset == head and all(a.offset + a.size == b.offset for a, b in zip(order, order[1:]))
    assert order[-1].offset + order[-1].size == len(data), 'bytes outside the entries'
    place, at = {}, head
    for e in order:
        place[e.index] = at
        at += len(blocks[e.index])
    out = bytearray(data[:2])
    for e in entries:
        out += struct.pack('>HII', e.key, place[e.index], len(blocks[e.index]))
    for e in order:
        out += blocks[e.index]
    return bytes(out), what


def check_read_back(old, new, what):
    """with the repo's own reader: same keys in the same order, converted payloads as made, others byte for byte"""
    a, b = read_directory(old), read_directory(new)
    assert [e.key for e in a] == [e.key for e in b]
    for x, y, (_, payload, _) in zip(a, b, what):
        if payload is None:
            assert old[x.offset:x.offset + x.size] == new[y.offset:y.offset + y.size]
        else:
            got, kind = extract_entry(new, y)
            assert kind == 'lz' and got == payload, 'entry %04X reads back differently' % y.key


def convert_all(out_dir, pictures=None):
    os.makedirs(out_dir, exist_ok=True)
    totals = {}
    for name in ARCHIVES:
        data = open(os.path.join(AMIGA, name), 'rb').read()
        new, what = rebuild(data, pictures)
        check_read_back(data, new, what)
        open(os.path.join(out_dir, name), 'wb').write(new)
        count = {}
        for _, _, k in what:
            count[k] = count.get(k, 0) + 1
            totals[k] = totals.get(k, 0) + 1
        print('%-10s %7d -> %7d bytes  %s' % (name, len(data), len(new),
                                              ', '.join('%d %s' % (v, k) for k, v in sorted(count.items()))))
    return totals


if __name__ == '__main__':
    t = convert_all(OUT)
    print('all read back; %s' % ', '.join('%d %s' % (v, k) for k, v in sorted(t.items())))
