"""The DOS pictures for the 64-colour (extra half-bright) build: 32 free colours and their half-bright copies.

Everything comes from the user's own files: the DOS cells (dos_pictures.py), the Amiga pictures that have no DOS
counterpart, and the program's own 32 colours.  Text, windows and the pointer use colours by number, so KEPT numbers
hold the program's colour and the other numbers a text can ask for hold one like it."""
import base64, os, struct

import numpy as np

import convert_cc
import dos_pictures

PLANES = 6
GAME_PALETTE = 0x4a62                                       # data hunk: 32 colour words
KEPT = (0, 1, 2, 4, 8, 9, 16, 17, 18, 19, 21, 23, 27, 28, 30)  # text, window borders and fills, pointer; 2: the black of the wipes
LIKE = {15: 6, 7: 6, 31: 8}                                 # numbers the text uses often (31: names in a fight): like the program's
RARE = {5: 16, 3: 11, 6: 8, 12: 4, 22: 3, 25: 1, 11: 1}  # seldom used ones only get the best of what there is


def lab(rgb):
    """OKLab of 0..255 colours, with the two colour axes stretched for near-greys: a tint on stone or cloud shows"""
    c = np.asarray(rgb, float) / 255
    c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    m = np.cbrt(c @ np.array([[.4122214708, .2119034982, .0883024619], [.5363325363, .6806995451, .2817188376],
                              [.0514459929, .1073969566, .6299787005]]))
    return m @ np.array([[.2104542553, 1.9779984951, .0259040371], [.7936177850, -2.4285922050, .7827717662],
                         [-.0040720468, .4505937099, -.8086757660]])


def distance(wanted, offered):
    a, b = lab(wanted), lab(offered)
    grey = 1 + 5 * np.exp(-(np.hypot(a[:, 1], a[:, 2]) / .025) ** 2)
    d = a[:, None] - b[None]
    return d[..., 0] ** 2 + (d[..., 1] ** 2 + d[..., 2] ** 2) * grey[:, None]


ALL = np.stack(np.meshgrid(*[np.arange(16)] * 3, indexing='ij'), -1).reshape(-1, 3)         # colour word -> r, g, b


def full(words):
    """the 64 colours a screen shows, 0..255"""
    n = ALL[np.asarray(words)]
    return np.concatenate([n * 17, (n >> 1) * 17])


def choose(dos, weight, own):
    """32 colour words: each number in turn takes the best of all 4,096 colours until nothing gets better"""
    one = distance(dos, ALL * 17)
    pair = np.minimum(one, distance(dos, (ALL >> 1) * 17)) * weight[:, None]
    like = distance(ALL[own] * 17, ALL * 17)
    best = None
    for seed in range(6):
        rng = np.random.default_rng(seed)
        words = np.array(own)
        free = [i for i in range(32) if i not in KEPT]
        start = rng.choice(256, len(free), p=weight ** .5 / (weight ** .5).sum())
        words[free] = [one[v].argmin() for v in start]
        cost = None
        while True:
            for i in free:
                rest = np.delete(words, i)
                near = pair[:, rest].min(1)
                total = np.minimum(near[:, None], pair).sum(0) + like[i] * LIKE.get(i, 0) * .003
                words[i] = total.argmin()
            now = pair[:, words].min(1).sum() + sum(like[i, words[i]] * v * .003 for i, v in LIKE.items())
            if cost is not None and now >= cost - 1e-12:
                break
            cost = now
        if best is None or cost < best[0]:
            best = cost, words.copy(), pair[:, words].min(1).sum()
    words = best[1]
    free = [i for i in range(32) if i not in KEPT and i not in LIKE]
    moved = True
    while moved:                                            # which number holds which of the free colours
        moved = False
        for i in free:
            for j in free:
                now = like[i, words[i]] * RARE.get(i, 0) + like[j, words[j]] * RARE.get(j, 0)
                if like[i, words[j]] * RARE.get(i, 0) + like[j, words[i]] * RARE.get(j, 0) < now - 1e-12:
                    words[i], words[j] = words[j], words[i]
                    moved = True
    return words, best[2]


class Pictures(dos_pictures.Pictures):
    PLANES = PLANES

    def make_palette(self):
        from patch_painter import EXE
        import patch_game
        b = open(EXE, 'rb').read()
        own = list(struct.unpack_from('>32H', b, patch_game.layout(b)['root'][1]['data'] + GAME_PALETTE))
        weight = np.zeros(256)
        groups = [np.concatenate([np.array(fr['pixels']) for fr in frames if fr] or [np.zeros(0, int)])
                  for _, frames in self.files.values()]
        groups += [np.frombuffer(s, np.uint8).astype(int) for s in self.screens.values()]
        for k, pixels in enumerate(groups):
            count = np.bincount(pixels[(pixels >= 0) & (pixels < 256)], minlength=256)
            if count.sum():                                 # a large sheet counts more, but not in proportion
                weight += count / count.sum() ** .5 * (6 if k >= len(self.files) else 1)
        weight /= weight.sum()
        self.words, self.error = choose(np.array(self.palette), weight, own)
        shown = full(self.words)
        self.slot = [int(v) for v in distance(np.array(self.palette), shown).argmin(1)]
        # an Amiga picture's colour: its own number where that still holds the colour, else the nearest of the 64
        self.amiga = [i if self.words[i] == own[i] else int(distance(ALL[own[i]][None] * 17, shown).argmin()) for i in range(32)]
        self.table = struct.pack('>32H', *(int(x) for x in self.words))
        self.own = own

    def colour(self, v):
        return self.amiga[v - 256] if v >= 256 else self.slot[v]


# where overlay 2 holds the names of what the ending film loads, and the two names it counts on from (data hunk, the
# letter that counts, how many)
FILM_NAMES = (0xb8, 0xc1, 0x171a, 0x1724, 0x172e, 0x1738, 0x1741, 0x174c, 0x1757, 0x1763, 0x1770, 0x177a, 0x1794, 0x17f9, 0x1803,
              0x180c, 0x1816, 0x1823, 0x182c, 0x1838, 0x1840, 0x184c, 0x185b, 0x1867, 0x1871, 0x187b, 0x1885, 0x188f, 0x1899,
              0x18a3, 0x18ad, 0x18b8, 0x18c4)


def film_keys():
    """the archive keys of the ending film's files, by the names the program holds.  The film loads five palettes of its
    own, so its pictures keep their colour numbers"""
    import patch_game
    b = open(patch_game.EXE, 'rb').read()
    at = patch_game.layout(b)['ov'][1]['data']
    return {convert_cc.amiga_hash(b[at + n:b.index(b'\0', at + n)].decode('latin-1')) for n in FILM_NAMES}


def load():
    p = Pictures(os.path.join(convert_cc.REPO, 'build', 'mm3-aga', 'dos', 'cells.json'))
    import json
    dos = json.load(open(os.path.join(convert_cc.REPO, 'public', 'assets', 'mm3', 'dosvga', 'engine', 'sheets.json')))
    for name in dos_pictures.SCREENS:
        p.add_screen(name, base64.b64decode(dos['files'][name]))
    p.make_palette()
    p.film = film_keys()
    return p
