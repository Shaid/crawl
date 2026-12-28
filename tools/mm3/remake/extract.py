"""`npm run mm3:extract`: what the MM3 (Amiga) engine needs, from the user's files into the gitignored
public/assets/mm3/amiga/engine/.

  world.json    the maze records, placement files and event scripts of the game's own starting state (mm3.cur inside global.cc), the
                maps' text files, its party block and its roster, and which wall set each map draws with (the engine reads constant tables from the executable itself)
  sheets.json   the indoor wall sets and skies as the files' own bytes (painted by tools/mm3/paint.ts), and the game's palette
"""
import base64, json, os, struct, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mm3lib.amiga_cc import amiga_hash, load_named_entries                                              # noqa: E402
from current import current_files                                                            # noqa: E402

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

def overlay(path, seg):
    """the CODE hunk of one overlay, by its segment number (1..8)"""
    b = open(path, 'rb').read()
    u32 = lambda p: struct.unpack_from('>I', b, p)[0]
    head = lambda p: p + 12 + 4 * (u32(p + 8) - u32(p + 4) + 1)
    def past(p):
        while u32(p): p += 4 + u32(p) * 4
        return head(p + 4)
    p = past(4)
    while True:
        t = u32(p) & 0x3fffffff
        if t in (0x3e9, 0x3ea): p += 8 + u32(p + 4) * 4
        elif t == 0x3eb: p += 8
        elif t == 0x3ec:
            p += 4
            while u32(p): p += 8 + 4 * u32(p)
            p += 4
        elif t == 0x3f2: p += 4
        else: break
    p += 8 + (u32(p + 4) + 1) * 4
    n = 0
    while p < len(b):
        t = u32(p) & 0x3fffffff
        if t == 0x3f3: p = past(p + 4)
        elif t == 0x3e9:
            k = u32(p + 4) * 4; n += 1
            if n == seg: return b[p + 8:p + 8 + k]
            p += 8 + k
        elif t in (0x3f2, 0x3f6): p += 4
        else: break
    raise ValueError('no overlay %d' % seg)

# where the ending film (`OV2+0x2BA`) holds the names of what it loads
FILM_NAMES = (0xb8, 0xc1, 0x171a, 0x1724, 0x172e, 0x1738, 0x1741, 0x174c, 0x1757, 0x1763, 0x1770, 0x177a, 0x1794, 0x17f9, 0x1803, 0x180c,
              0x1816, 0x1823, 0x182c, 0x1838, 0x1840, 0x184c, 0x185b, 0x1867, 0x1871, 0x187b, 0x1885, 0x188f, 0x1899, 0x18a3, 0x18ad, 0x18b8, 0x18c4)

def font(path):
    """an AmigaOS disk font: one hunk holding a DiskFontHeader and its TextFont; pointers count from the hunk's start"""
    b = open(path, 'rb').read()
    assert struct.unpack_from('>I', b, 0)[0] == 0x3f3 and struct.unpack_from('>I', b, 0x18)[0] == 0x3e9
    h = b[0x20:]
    assert struct.unpack_from('>H', h, 18)[0] == 0x0f80
    tf = 4 + 14 + 8 + 32            # the return code, the header's node, id / revision / segment and the name
    ysize = struct.unpack_from('>H', h, tf + 20)[0]
    baseline = struct.unpack_from('>H', h, tf + 26)[0]
    lo, hi = h[tf + 32], h[tf + 33]
    data, modulo, loc, space, kern = struct.unpack_from('>IHIII', h, tf + 34)
    count = hi - lo + 2             # one more for the missing-character glyph
    words = lambda at, n, signed: list(struct.unpack_from('>%d%s' % (n, 'h' if signed else 'H'), h, at)) if at else []
    return {'ysize': ysize, 'baseline': baseline, 'lo': lo, 'hi': hi, 'modulo': modulo, 'data': base64.b64encode(h[data:data + modulo * ysize]).decode(),
            'loc': words(loc, 2 * count, False), 'space': words(space, count, True), 'kern': words(kern, count, True)}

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
    named, keyed = {}, {}
    for entry in load_named_entries(DATA):
        keyed.setdefault(entry[4].key, entry[1])
        name, payload = entry[0], entry[1]
        named.setdefault(name.lower(), payload)
    sheets = {}
    def add(name, quiet=False):
        # a name the list of names does not hold is found by its hash
        raw = named.get(name.lower()) or keyed.get(amiga_hash(name))
        if raw is None:
            if not quiet: print('  no file', name)
            return
        sheets[name.lower()] = b64(raw)
    for s in series.values():
        for n in range(1, 5): add('%swl%d.vga' % (s, n))
    for s in skies: add(s if '.' in s else s + '.sky')
    # outdoors a map's record names up to seven ground pictures (bytes 0x300..0x306), through the loader's table
    outdoor_sheets = {str(b): string_at(-0x43c2 + 4 * b) for i in range(41, 121) for m in [member('maze%02d.dat' % i)] if m for b in m[0x300:0x307] if b}
    for s in sorted(set(outdoor_sheets.values())) + ['water']: add(s + '.vga')
    # the objects' pictures: the five a placement file names after its monsters, through the program's name table
    bins = {str(i): m for i in range(1, 121) for m in [member('maze%02d.bin' % i)] if m}
    used = set()
    for m in bins.values():
        at = 0
        while m[at] != 0xff: at += 3
        used |= set(m[at + 1:at + 6]) - {0xff}
    used.add(0x3e)                                       # what the loader puts in place of 0x2A after three quests
    pictures = {}
    for v in sorted(used):
        if 0x7ffe - 0x46a6 + 4 * v in ptr_hunk:
            pictures[str(v)] = string_at(-0x46a6 + 4 * v).lower() + '.pic'
            add(pictures[str(v)])
    # the monsters' pictures: three numbers for each map (the loader's table), and the splats of hits and misses
    monster_pictures = {}
    # also the types the guarded halls bring on and the arena draws from
    types = {d[0x7ffe - 0x3e9b + i] for i in range(0x41 * 3)} | set(d[0x7ffe - 0x3dce: 0x7ffe - 0x3dce + 6]) | set(d[0x7ffe - 0x2184: 0x7ffe - 0x2184 + 0x52])
    for v in sorted(types - {0xff}):
        if 0x7ffe - 0x4d2e + 4 * v in ptr_hunk:
            monster_pictures[str(v)] = string_at(-0x4d2e + 4 * v).lower() + '.mon'
            add(monster_pictures[str(v)])
    add('charpow.icn')
    # the pictures of missiles and spell bursts, `pow<n>.icn` by the number the program builds the name from
    for n in range(32): add('pow%d.icn' % n, quiet=True)
    # their names, through the table the battle panel reads
    # spell and item names, through the tables the casting screen and the hand-out read
    spell_names = {str(i): string_at(-0x4a82 + 4 * i) for i in range(77) if 0x7ffe - 0x4a82 + 4 * i in ptr_hunk}
    item_names = {str(i): string_at(-0x502a + 4 * i) for i in range(96) if 0x7ffe - 0x502a + 4 * i in ptr_hunk}
    monster_names = {str(t): string_at(-0x4bea + 4 * t) for t in range(90) if 0x7ffe - 0x4bea + 4 * t in ptr_hunk}
    assert named.get('spldesc.bin') and named.get('jester.bin')
    weekdays = [string_at(-0x4422 + 4 * k) for k in range(10)]
    # the map button's tiles by wall series (outdoors one sheet), and the two texts of the view button
    map_sheets = {str(s): string_at(-0x43d2 + 4 * s).lower() for s in sorted(set(series_of[:0x28] + series_of[0x68:0x6a])) if s < 5}
    for n in sorted(set(map_sheets.values())) + ['out.til']: add(n)
    # the pictures of a member healed
    add('spfx9.icn')
    # the figures and gems on the frame around the view
    for n in ('gargoyle.brd', 'grabber.brd', 'bat.brd', 'fecp.brd'): add(n)
    # a map's texts; one of the files stands in the archive without a listed name
    text_of = lambda i: texts.get('text%02d.maz' % i) or keyed.get(amiga_hash('text%02d.maz' % i))
    text_file = lambda n: b64(named.get(n) or keyed[amiga_hash(n)])
    json.dump({'version': 1, 'mapSheets': map_sheets, 'corak': text_file('corak.bin'), 'quests': text_file('quest.bin'), 'weekdays': weekdays, 'tavern': b64(named.get('tavern.bin', b'')), 'spldesc': b64(named['spldesc.bin']), 'jester': b64(named['jester.bin']), 'awards': b64(named.get('award.bin') or keyed[amiga_hash('award.bin')]), 'mazes': mazes, 'party': b64(party), 'roster': b64(roster),
               'bins': {k: b64(m) for k, m in bins.items()}, 'pictures': pictures, 'monsterPictures': monster_pictures, 'monsterNames': monster_names, 'spellNames': spell_names, 'itemNames': item_names,
               'events': {str(i): b64(m) for i in range(1, 121) for m in [member('maze%02d.evt' % i)] if m},
               'texts': {str(i): b64(m) for i in range(1, 121) for m in [text_of(i)] if m},
               'seriesOfMap': series_of, 'wallOrder': order, 'series': series, 'skies': skies, 'outdoorSheets': outdoor_sheets},
              open(os.path.join(OUT, 'world.json'), 'w'), separators=(',', ':'))

    # the play screen: its backdrop, the panel and strip sheets, the portraits and the game's own disk font
    for n in ('global.icn', 'main.icn', 'combat.icn', 'protect.icn', 'hpbars.icn', 'restore.icn', 'dse.fac'): add(n)
    faces = [string_at(-0x43fa + 4 * k) for k in range(5)]
    for f in faces:
        for n in range(1, 5): add('%s%d.fac' % (f, n))
    for n in range(10): add('hire%d.fac' % n, quiet=True)
    # the program's windows: the frame's tiles, a speaker's frame and faces, the yes / no buttons
    # `scroll.icn` holds the arrows of the spell lists
    for n in ('scroll.dat', 'scroll.icn', 'frame.out', 'confirm2.icn', 'confirm.icn'): add(n)
    for n in range(31): add('eface%02d.out' % n, quiet=True)
    # the town services: each door's picture and the buttons of its column
    for n in ('train.out', 'weapon.out', 'temple.out', 'tavern.out', 'inn.out', 'guild.out', 'bank.out', 'esc.icn', 'train.icn', 'bank.icn', 'bank2.icn'):
        add(n, quiet=True)
    # the item screen: the icons of its rows, and the buttons of each of its modes
    # the member page's boxes and cursor are `view.icn`
    for n in ('equip.icn', 'items.icn', 'buy.icn', 'sell.icn', 'duplicat.icn', 'detect.icn', 'view.icn'):
        add(n)
    # the casting screen's buttons, the elements, the beacon's and the little map of Detect Monster
    for n in ('cast.icn', 'element.icn', 'lloyds.icn', 'detctmon.icn'): add(n)
    # the control panel's buttons
    add('cpanel.icn')
    # the roster screen's buttons, and creation: its full-screen picture, its buttons and the three dice
    for n in ('inn.icn', 'create.raw', 'create.icn', 'dice.vga'): add(n)
    back = named.get('back.raw') or keyed.get(amiga_hash('back.raw'))
    assert back and len(back) == 40000
    screen = bytearray(320 * 200)
    for p in range(5):
        for y in range(200):
            for x in range(320):
                if back[p * 8000 + y * 40 + (x >> 3)] & (0x80 >> (x & 7)): screen[y * 320 + x] |= 1 << p
    pal = json.load(open(os.path.join(REPO, 'public', 'assets', 'mm3', 'amiga', 'palettes', 'game.json')))
    json.dump({'palette': [c['rgb'] for c in pal['colors']], 'files': sheets,
               'faces': faces, 'back': b64(bytes(screen)), 'fonts': {str(n): font(os.path.join(DATA, 'fonts', 'mm3', str(n))) for n in (8, 9)},
               # the program's size-reduction tables, read by the painter
               'tables': b64(d[:0x1800])}, open(os.path.join(OUT, 'sheets.json'), 'w'), separators=(',', ':'))
    # the ending film's files, by the names the program holds: screens, pictures, speech samples and pages
    ov = overlay(os.path.join(DATA, 'Might&MagicIII'), 2)
    cstr = lambda blob, at: blob[at:blob.index(b'\0', at)].decode('latin-1')
    wanted = [cstr(ov, at) for at in FILM_NAMES] + ['scroll.dat', 'scroll.icn']      # the title's windows have the program's frame, its picker the arrows
    for disp, at, first, count in ((-0x35c2, 1, 0x50e, 7), (-0x35be, 4, 0xacc, 5)):
        name, base = string_at(disp), struct.unpack_from('>i', ov, first + 2)[0]
        wanted += [name[:at] + chr(base + i) + name[at + 1:] for i in range(count)]
    film = {}
    for name in wanted:
        if name.lower().endswith('.mx'): continue          # the song is read from the data folder with the others
        raw = named.get(name.lower()) or keyed.get(amiga_hash(name))
        if raw is None: print('  no file', name)
        else: film[name.lower()] = b64(raw)
    # the title picture and its two buttons (names of `OV3+0x314`) and the lost party's picture (`OV4+0x7DC6`)
    for seg, at in ((3, 0x640), (3, 0x64c), (4, 0x801e)):
        name = cstr(overlay(os.path.join(DATA, 'Might&MagicIII'), seg), at)
        raw = named.get(name.lower()) or keyed.get(amiga_hash(name))
        if raw is None: print('  no file', name)
        else: film[name.lower()] = b64(raw)
    json.dump({'files': film}, open(os.path.join(OUT, 'film.json'), 'w'), separators=(',', ':'))
    print('mm3 engine assets: %d maze records, %d sheets -> %s' % (len(mazes), len(sheets), os.path.relpath(OUT, REPO)))
    print('series', series, 'skies', skies, 'order', order)

if __name__ == '__main__':
    main()
