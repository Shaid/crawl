"""`npm run mm3:extract`: what the MM3 (Amiga) engine needs, from the user's files into the gitignored
public/assets/mm3/amiga/engine/.

  world.json    the maze records, placement files and event scripts of the game's own starting state (mm3.cur inside global.cc), the
                maps' text files, its party block and its roster, and which wall set each map draws with (the engine reads constant tables from the executable itself)
  sheets.json   the indoor wall sets and skies as colour-index frames (with each cell's own offset), and the game's palette
"""
import base64, json, os, struct, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mm3lib.amiga_cc import load_named_entries                                              # noqa: E402
from current import current_files                                                            # noqa: E402
from mm3lib.amiga_sprite import parse_frames                                                # noqa: E402

DATA = os.path.join(REPO, 'data', 'mm3', 'amiga')
OUT = os.path.join(REPO, 'public', 'assets', 'mm3', 'amiga', 'engine')

def hunks(path):
    """root CODE and DATA hunks with their relocations"""
    b = open(path, 'rb').read()
    u32 = lambda p: struct.unpack_from('>I', b, p)[0]
    p = 4
    while u32(p): p += 4 + u32(p) * 4
    p += 4
    p += 12 + 4 * (u32(p + 8) - u32(p + 4) + 1)
    out, cur = [], None
    while True:
        t = u32(p) & 0x3fffffff
        if t in (0x3e9, 0x3ea):
            n = u32(p + 4) * 4; cur = {'data': b[p + 8:p + 8 + n], 'relocs': {}}; out.append(cur); p += 8 + n
        elif t == 0x3eb: cur = {'data': b'', 'relocs': {}}; out.append(cur); p += 8
        elif t == 0x3ec:
            p += 4
            while u32(p):
                n = u32(p); h = u32(p + 4)
                cur['relocs'].setdefault(h, []).extend(struct.unpack_from('>%dI' % n, b, p + 8)); p += 8 + 4 * n
            p += 4
        elif t == 0x3f2: p += 4
        else: return out

def main():
    code, data = hunks(os.path.join(DATA, 'Might&MagicIII'))[:2]
    d = data['data']
    at = lambda disp, n: d[0x7ffe + disp: 0x7ffe + disp + n]
    ptr_hunk = {o: h for h, offs in data['relocs'].items() for o in offs}
    def string_at(disp):
        """the string a relocated pointer in DATA points at"""
        o = 0x7ffe + disp
        blob = (code, data)[ptr_hunk[o]]['data']
        s = struct.unpack_from('>I', d, o)[0]
        return blob[s:blob.index(b'\0', s)].decode('latin-1')

    member = current_files(DATA)
    b64 = lambda x: base64.b64encode(x).decode()
    mazes = {str(i): b64(m) for i in range(1, 121) for m in [member('maze%02d.dat' % i)] if m}
    party, roster, names = member('maze.pty'), member('maze.chr'), member('maze.nam')
    assert party and len(party) == 0x396 and roster and len(roster) == 30 * 0x130

    # which wall set each map draws with
    series_of = list(at(-0x3aaf, 106))
    order = list(at(-0x5436, 4))
    series = {str(s): string_at(-0x43e6 + 4 * s) for s in sorted(set(series_of[:0x28]))}
    skies = [string_at(-0x4376), string_at(-0x4372)]

    texts = {e[0].lower(): e[1] for e in load_named_entries(DATA)}
    os.makedirs(OUT, exist_ok=True)
    json.dump({'version': 1, 'mazes': mazes, 'party': b64(party), 'roster': b64(roster),
               'bins': {str(i): b64(m) for i in range(1, 121) for m in [member('maze%02d.bin' % i)] if m},
               'events': {str(i): b64(m) for i in range(1, 121) for m in [member('maze%02d.evt' % i)] if m},
               'texts': {str(i): b64(m) for i in range(1, 121) for m in [texts.get('text%02d.maz' % i)] if m},
               'seriesOfMap': series_of, 'wallOrder': order, 'series': series, 'skies': skies},
              open(os.path.join(OUT, 'world.json'), 'w'), separators=(',', ':'))

    named = {}
    for entry in load_named_entries(DATA):
        name, payload = entry[0], entry[1]
        named.setdefault(name.lower(), payload)
    sheets = {}
    def add(name):
        raw = named.get(name.lower())
        if raw is None:
            print('  no file', name); return
        frames = []
        cells = parse_frames(raw)
        offs = sorted({c for f in cells for c in f if c}) + [len(raw)]
        for first, second in cells:
            assert not second, name + ': a wall frame with an overlay cell'
            x, y, h, w = struct.unpack_from('>HHHH', raw, first)
            body = raw[first + 8:min(o for o in offs if o > first)]
            row = 2 * ((w + 15) // 16)
            plane = row * h
            # raw bitplanes, rows top down: either a mask plane and 5 colour planes, or ONE mask row for every line and 5 planes
            if len(body) == 6 * plane: mask_at, colour_at = lambda yy: yy * row, plane
            elif len(body) == row + 5 * plane: mask_at, colour_at = lambda yy: 0, row
            else: raise Exception('%s: cell of %d bytes for %dx%d' % (name, len(body), w, h))
            px = bytearray(b'\xff' * (w * h))
            for yy in range(h):
                for xx in range(w):
                    at, bit = xx >> 3, 0x80 >> (xx & 7)
                    if body[mask_at(yy) + at] & bit:
                        px[yy * w + xx] = sum(1 << k for k in range(5) if body[colour_at + k * plane + yy * row + at] & bit)
            frames.append({'x': x, 'y': y, 'w': w, 'h': h, 'px': b64(bytes(px))})
        sheets[name.lower()] = frames
    for s in series.values():
        for n in range(1, 5): add('%swl%d.vga' % (s, n))
    for s in skies: add(s if '.' in s else s + '.sky')
    pal = json.load(open(os.path.join(REPO, 'public', 'assets', 'mm3', 'amiga', 'palettes', 'game.json')))
    json.dump({'palette': [c['rgb'] for c in pal['colors']], 'sheets': sheets}, open(os.path.join(OUT, 'sheets.json'), 'w'), separators=(',', ':'))
    print('mm3 engine assets: %d maze records, %d sheets -> %s' % (len(mazes), len(sheets), os.path.relpath(OUT, REPO)))
    print('series', series, 'skies', skies, 'order', order)

main()
