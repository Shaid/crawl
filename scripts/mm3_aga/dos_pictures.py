"""The DOS pictures for the AGA build (round 2): the palette, and sheets and screens in the program's own forms.

Input is build/mm3-aga/dos/cells.json (tools/mm3/dos/aga_cells.ts: the DOS frames laid into the Amiga cells).  A new
sheet keeps every frame's cell position, size and storage form; only the pixels and the colour numbers differ.  Colour
numbers 0..31 stay the game's (text, windows, pointer, pictures that stay Amiga); the DOS colours take 32..255."""
import array, base64, json, os, struct

FIRST = 32                                      # the first palette entry for DOS colours
SCREENS = ('back.raw',)                         # full screens taken from the DOS copy: the frame behind the view


class Pictures:
    PLANES = 8

    def __init__(self, cells_path):
        data = json.load(open(cells_path))
        self.palette = [tuple(c) for c in data['palette']]
        self.files = {}
        for name, f in data['files'].items():
            frames = []
            for fr in f['frames']:
                if fr is None:
                    frames.append(None)
                    continue
                pixels = array.array('h')
                pixels.frombytes(base64.b64decode(fr['pixels']))
                frames.append(dict(fr, pixels=pixels))
            self.files[name] = (base64.b64decode(f['sheet']), frames)
        self.screens = {}
        self.slot = None

    def add_screen(self, name, pixels):
        assert len(pixels) == 64000, name
        self.screens[name] = bytes(pixels)

    # ── the palette: every DOS colour that is used, folded into 224 entries ──
    def make_palette(self):
        count = [0] * 256
        for _, frames in self.files.values():
            for fr in frames:
                if fr:
                    for v in fr['pixels']:
                        if 0 <= v < 256:
                            count[v] += 1
        for s in self.screens.values():
            for v in s:
                count[v] += 1
        # equal colours first, then the pair whose merging moves the fewest pixels the least, until they fit
        groups = {}
        for v in range(256):
            if count[v]:
                g = groups.setdefault(self.palette[v], [0, []])
                g[0] += count[v]
                g[1].append(v)
        groups = [[rgb, n, members] for rgb, (n, members) in groups.items()]
        used = len(groups)
        far = lambda a, b: sum((x - y) ** 2 for x, y in zip(a, b))
        moved = 0
        while len(groups) > 256 - FIRST:
            _, i, j = min((far(a[0], b[0]) * min(a[1], b[1]), i, j) for i, a in enumerate(groups)
                          for j, b in enumerate(groups) if i < j)
            a, b = groups[i], groups[j]
            if b[1] > a[1]:
                a, b = b, a
            moved = max(moved, max(abs(x - y) for x, y in zip(a[0], b[0])))
            a[1] += b[1]
            a[2] += b[2]
            groups.remove(b)
        self.slot = [None] * 256
        table = bytearray((256 - FIRST) * 3)
        for k, (rgb, _, members) in enumerate(groups):
            table[3 * k:3 * k + 3] = bytes(rgb)
            for v in members:
                self.slot[v] = FIRST + k
        self.used, self.entries, self.moved = used, len(groups), moved
        self.table = bytes(table)

    def colour(self, v):
        return v - 256 if v >= 256 else self.slot[v]

    # ── one cell ──
    def cell(self, frame, header, form):
        """-> the bytes of a cell with `header` (x, y, height, width), in form 'raw', 'row' or 'rle'"""
        h, width, pixels = frame['rows'], frame['width'], frame['pixels']
        assert (h, width) == (header[2], min(header[3], 320)), 'cell size'
        row = 2 * ((header[3] + 15) // 16)
        mask = bytearray(row * h)
        planes = [bytearray(row * h) for _ in range(self.PLANES)]
        for y in range(h):
            for x in range(width):
                v = pixels[y * width + x]
                if v < 0:
                    continue
                at, bit = y * row + (x >> 3), 0x80 >> (x & 7)
                mask[at] |= bit
                c = self.colour(v)
                p = 0
                while c:
                    if c & 1:
                        planes[p][at] |= bit
                    c >>= 1
                    p += 1
        if form == 'row':
            assert all(mask[i:i + row] == mask[:row] for i in range(0, len(mask), row)), 'mask differs by row'
            body = bytes(mask[:row]) + b''.join(planes)
        else:
            body = bytes(mask) + b''.join(planes)
            if form == 'rle':
                body = run_lengths(body)
        return struct.pack('>4H', *header) + body

    def screen(self, name):
        pix = self.screens[name]
        out = bytearray(self.PLANES * 8000)
        for i, v in enumerate(pix):
            c, at, bit = self.slot[v], i >> 3, 0x80 >> (i & 7)
            for p in range(self.PLANES):
                if c >> p & 1:
                    out[8000 * p + at] |= bit
        return bytes(out)


def run_lengths(body):
    """the program's run-length form: a word n below 0x8000 and n words to copy, or the complement of a number of words
    to leave (zero in a first cell); 0xFFFF ends.  Single zero words stay inside a run: skipping one costs as much."""
    words = [body[i:i + 2] for i in range(0, len(body), 2)]
    zero = b'\0\0'
    out, i, n = bytearray(), 0, len(words)
    while i < n:
        j = i
        if words[i] == zero and (i + 1 == n or words[i + 1] == zero):
            while j < n and words[j] == zero and j - i < 0x7fff:
                j += 1
            out += struct.pack('>H', 0xffff & ~(j - i))
        else:
            while j < n and j - i < 0x7fff and not (words[j] == zero and (j + 1 == n or words[j + 1] == zero)):
                j += 1
            out += struct.pack('>H', j - i) + b''.join(words[i:j])
        i = j
    return bytes(out) + b'\xff\xff'


def load(cells_path, repo):
    p = Pictures(cells_path)
    dos = json.load(open(os.path.join(repo, 'public', 'assets', 'mm3', 'dosvga', 'engine', 'sheets.json')))
    for name in SCREENS:
        p.add_screen(name, base64.b64decode(dos['files'][name]))
    p.make_palette()
    return p
