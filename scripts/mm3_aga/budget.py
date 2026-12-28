#!/usr/bin/env python3
"""Sizes for the AGA study, from the user's own two copies: what each map holds in memory with the Amiga pictures and
with the DOS pictures turned into 8 colour planes plus a mask (raw and in the program's run-length form), and how many
palette entries the DOS pictures use.  Reads data/mm3/{amiga,dosvga}; prints numbers only; writes nothing.

    python3 scripts/mm3_aga/budget.py

Estimates, not measurements of a running game: a "map set" is the picture files the loader's tables name for one map
(wall or ground sheets, sky, monsters, the placement file's object pictures).  Portraits, icons and missiles are the
"always" set."""
import os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
sys.path.insert(0, os.path.join(REPO, 'tools', 'mm3', 'remake'))   # current.py: the game's starting archive
from mm3lib.amiga_cc import load_named_entries, amiga_hash                 # noqa: E402
from mm3lib.cc_dos import parse, extract_entry, hash_filename              # noqa: E402
from mm3lib import dos_sprite, dos_palette                                 # noqa: E402
from current import current_files                                          # noqa: E402

AMIGA = os.path.join(REPO, 'data', 'mm3', 'amiga')
DOS = os.path.join(REPO, 'data', 'mm3', 'dosvga', 'MM3.CC')
RENAMED = {'snowtree.vga': 'snotree.vga', 'firelizrd.mon': 'firelzrd.mon'}
PLANES = 9                                  # one mask plane and eight colour planes


def _hunks():
    """the hunk reader of tools/mm3/remake/extract.py, without running that script (importing it writes assets)"""
    import ast
    path = os.path.join(REPO, 'tools', 'mm3', 'remake', 'extract.py')
    fn = next(n for n in ast.parse(open(path).read()).body if isinstance(n, ast.FunctionDef) and n.name == 'hunks')
    space = {'struct': struct}
    exec(compile(ast.Module([fn], []), path, 'exec'), space)
    return space['hunks']


hunks = _hunks()


def rle_bytes(data):
    """length of `data` (even) in the program's form: n then n words; ~n skips n zero words; 0xFFFF ends"""
    words = [data[i:i + 2] != b'\0\0' for i in range(0, len(data), 2)]
    out, i, n = 2, 0, len(words)
    while i < n:
        j = i
        if not words[i]:
            while j < n and not words[j]:
                j += 1
            out += 2
        else:
            while j < n and (words[j] or (j + 1 < n and words[j + 1])):
                j += 1
            out += 2 + 2 * (j - i)
        i = j
    return out


def amiga_form(sheet):
    """'raw' (six planes), 'row' (one mask row, five planes) or 'rle', by the first cell's size; the program's draw
    lists ask for one form, so a converted file must keep it"""
    n = struct.unpack_from('>H', sheet, 0)[0]
    offs = sorted(o for o in struct.unpack_from('>%dI' % (2 * n), sheet, 2) if o)
    at = offs[0]
    end = offs[1] if len(offs) > 1 else len(sheet)
    _, _, h, width = struct.unpack_from('>4H', sheet, at)
    row, size = 2 * ((width + 15) // 16), end - at - 8
    return 'raw' if size == 6 * h * row else 'row' if size == row + 5 * h * row else 'rle'


def dos_converted(data, used):
    """(raw bytes, run-length bytes) of a DOS picture as 9-plane cells; adds the palette indices to `used`"""
    frames, cells = dos_sprite.parse_container(data)
    raw = rle = row_mask = 2 + 8 * frames
    for off in sorted({c for pair in cells for c in pair if c}):
        x, w, y, h = dos_sprite.cell_header(data, off)
        canvas = [[-1] * (x + w + 320) for _ in range(y + h)]
        dos_sprite.draw_cell(data, off, canvas)
        row = 2 * ((w + 15) // 16)
        planes = [bytearray(row * h) for _ in range(PLANES)]
        for yy in range(h):
            line = canvas[y + yy]
            for xx in range(w):
                v = line[x + xx] if x + xx < len(line) else -1
                if v < 0:
                    continue
                used.add(v)
                at, bit = yy * row + (xx >> 3), 0x80 >> (xx & 7)
                planes[0][at] |= bit
                for p in range(8):
                    if v >> p & 1:
                        planes[p + 1][at] |= bit
        blob = b''.join(bytes(p) for p in planes)
        raw += 8 + len(blob)
        rle += 8 + rle_bytes(blob)
        row_mask += 8 + row + 8 * row * h
    return raw, rle, row_mask


def main():
    code, data = hunks(os.path.join(AMIGA, 'Might&MagicIII'))[:2]
    d = data['data']
    ptr_hunk = {o: h for h, offs in data['relocs'].items() for o in offs}

    def at(disp, n):
        return d[0x7ffe + disp: 0x7ffe + disp + n]

    def string_at(disp):
        o = 0x7ffe + disp
        blob = (code, data)[ptr_hunk[o]]['data']
        s = struct.unpack_from('>I', d, o)[0]
        return blob[s:blob.index(b'\0', s)].decode('latin-1').lower()

    named, keyed = {}, {}
    for e in load_named_entries(AMIGA):
        named.setdefault(e[0].lower(), e[1])
        keyed.setdefault(e[4].key, e[1])

    def amiga(name):
        return named.get(name) or keyed.get(amiga_hash(name))

    blob = open(DOS, 'rb').read()
    entries = {e.hash: e for e in parse(blob)[0]}

    def dos(name):
        e = entries.get(hash_filename(RENAMED.get(name, name)))
        return None if e is None else extract_entry(blob, e)[0]

    used, cache, missing = set(), {}, set()

    def size(name):
        """(amiga bytes, dos 9-plane raw, dos 9-plane run-length, dos in the Amiga file's own form)"""
        if name not in cache:
            a = amiga(name)
            if a is None:
                cache[name] = (0, 0, 0, 0)
                return cache[name]
            b = dos(name)
            if b is None or not dos_sprite.is_sprite_container(b):
                missing.add(name)
                cache[name] = (len(a), len(a), len(a), len(a))
            else:
                raw, rle, row_mask = dos_converted(b, used)
                form = amiga_form(a) if len(a) > 16 else 'rle'
                cache[name] = (len(a), raw, rle, {'raw': raw, 'row': row_mask, 'rle': rle}[form])
        return cache[name]

    def total(names):
        return [sum(size(n)[k] for n in names) for k in range(4)]

    member = current_files(AMIGA)
    series_of = list(at(-0x3aaf, 106))
    order = list(at(-0x5436, 4))
    skies = [string_at(-0x4376), string_at(-0x4372)]
    sets = []
    for m in range(1, 107):
        maze, place = member('maze%02d.dat' % m), member('maze%02d.bin' % m)
        if not maze:
            continue
        names = []
        if m <= 40 and series_of[m - 1] is not None:
            s = string_at(-0x43e6 + 4 * series_of[m - 1])
            names += ['%swl%d.vga' % (s, n) for n in order]
        else:
            names += [string_at(-0x43c2 + 4 * b) + '.vga' for b in maze[0x300:0x307] if b] + ['water.vga']
        names += [s if '.' in s else s + '.sky' for s in skies[:1]]
        if place:
            i = 0
            while place[i] != 0xff:
                i += 3
            for v in place[i + 1:i + 6]:
                if v != 0xff and 0x7ffe - 0x46a6 + 4 * v in ptr_hunk:
                    names.append(string_at(-0x46a6 + 4 * v) + '.pic')
        if m <= 0x41:
            for v in d[0x7ffe - 0x3e9b + 3 * (m - 1): 0x7ffe - 0x3e9b + 3 * m]:
                if v != 0xff and 0x7ffe - 0x4d2e + 4 * v in ptr_hunk:
                    names.append(string_at(-0x4d2e + 4 * v) + '.mon')
        sets.append(total(sorted(set(names))))
    always = ['global.icn', 'main.icn', 'combat.icn', 'protect.icn', 'hpbars.icn', 'restore.icn', 'dse.fac', 'charpow.icn']
    for k in range(5):
        always += ['%s%d.fac' % (string_at(-0x43fa + 4 * k), n) for n in range(1, 5)][:1]
    always += ['hire0.fac'] * 0 + ['pow%d.icn' % n for n in range(16)]
    fixed = total(sorted(set(always)))

    every = [n for n in named if n.rsplit('.', 1)[-1] in ('vga', 'mon', 'fac', 'icn', 'pic', 'out', 'til', 'brd', 'sky')]
    all_total = total(every)
    kb = lambda v: '%.0f KB' % (v / 1024)
    print('                         Amiga now   DOS 9-plane raw   DOS run-length   DOS, each file in its form now')
    for label, pick in (('largest map set', lambda k: max(s[k] for s in sets)),
                        ('median map set', lambda k: sorted(s[k] for s in sets)[len(sets) // 2]),
                        ('always set (approx.)', lambda k: fixed[k]),
                        ('every named picture', lambda k: all_total[k])):
        print('%-24s %10s %17s %16s %16s' % (label, kb(pick(0)), kb(pick(1)), kb(pick(2)), kb(pick(3))))
    print('maps measured: %d' % len(sets))
    forms = {}
    for n in every:
        a = amiga(n)
        if a and len(a) > 16:
            forms[amiga_form(a)] = forms.get(amiga_form(a), 0) + 1
    print('Amiga picture files by form:', forms)
    big = max((size(n)[1], size(n)[2], size(n)[0]) for n in every)
    print('largest one picture: raw %s, run-length %s (Amiga %s)' % (kb(big[0]), kb(big[1]), kb(big[2])))
    cell = 0
    for n in every:
        b = dos(n)
        if b is not None and dos_sprite.is_sprite_container(b):
            for pair in dos_sprite.parse_container(b)[1]:
                for off in pair:
                    if off:
                        x, w, y, h = dos_sprite.cell_header(b, off)
                        cell = max(cell, 2 * ((w + 15) // 16) * h * PLANES)
    print('largest DOS cell unpacked to 9 planes: %s (the program\'s unpack buffer now: 22200 bytes, 6 planes)' % kb(cell))
    print('pictures with no DOS counterpart under the same name: %d of %d' % (len(missing), len(every)))
    print('palette indices used by the DOS pictures of these names: %d of 256' % len(used))
    pal = dos_palette.load_dos_palette(blob, list(entries.values()))
    colours = {tuple(pal[i]) for i in used}
    print('distinct colours among them: %d (the Amiga set needs 32 of 256 entries for itself, leaving 224)' % len(colours))
    # merge the two closest colours until 224 are left, to see what a split palette costs
    left = sorted(colours)
    worst = 0
    while len(left) > 224:
        dist, i, j = min((sum((a - b) ** 2 for a, b in zip(left[i], left[j])), i, j)
                         for i in range(len(left)) for j in range(i + 1, len(left)))
        worst = max(worst, dist)
        del left[j]
    print('merging down to 224: largest step between merged colours %.1f of 63 (6-bit units)' % worst ** 0.5)


if __name__ == '__main__':
    main()
