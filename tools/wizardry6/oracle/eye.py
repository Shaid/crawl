"""Wizardry 6 (Amiga) pass-36 oracle: WIZARD EYE's map LAB_1E58 (CODE+0x51f78), run as the game's own code under Unicorn on the play screen of
screen4.py (game-rules section 43).

Run for real: LAB_1E58 whole with LAB_1E11 (the picture file into slot 4), LAB_1E23 (a cell's symbols, with the region resolver LAB_045D and the
wall readers LAB_0468 / LAB_046D), LAB_1E17, LAB_1E47 (corners), LAB_1E50 / LAB_1E51 / LAB_1E4D / LAB_1E55 (the cels, drawer LAB_0229), the window
calls, the click test LAB_008A with the pointer test LAB_029F.

Stubs (OS / timing only): the 3D view redraw CODE+0xa810 (a made-up background, Emu3), LAB_026E's clear (a byte fill of the window's
rectangle), LoadRecord (section 8 from the vector), the sound abort, key ready / getkey (one scripted answer per pass).

Input: `script`, one entry per pass of the loop: null, {'k': code} or {'c': [x, y]}; the last one ends the map. Recorded at every pass: the
display and the four 5 x 5 grids A4-3038 / -2988 / -2938 / -2888; at the end the display, the symbol words, the globals and the slot bytes.
Synthetic: fonts, portraits, pictures, section-8 record and the maze block are made up. --retail: the user's fonts, MON00.PIC, record and level
blocks, hashes only.
Usage: eye.py OUT.json [--n N] [--seed S] [--keep K] [--retail]
"""
import argparse, base64, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu import install_cfunc, REPO                 # noqa: E402
from combat4 import c_off                           # noqa: E402
from screen import synth_files, retail_files, make_vector, FLUSH   # noqa: E402
from screen3 import retail_pool, SEC8_SIZE          # noqa: E402
from screen4 import setup4, Emu4, Abort, sha, CLICK_FLAG  # noqa: E402

BLOCK = 0x900
GRIDS = (-3038, -2988, -2938, -2888)
GLOBALS = (-2838, -2836, -11722, -11736, -18342, -18594)
CELS = 23


class EmuEye(Emu4):
    def __init__(self, files, msgs):
        super().__init__(files, msgs, picks=False)
        self.script, self.passes, self.armed = [], [], False
        install_cfunc(self, 0x3d14, self._clear)
        install_cfunc(self, 0x253a, lambda e, ap: 0)

    def _load(self, e, ap):
        cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        assert cat == 8, cat
        self.uc.mem_write(dest, self.sec8[idx])
        self.log.append(['sec8', idx])
        return 0

    def _clear(self, e, ap):
        w = self.r32(ap)
        ww, hh, x, y = (self.r8(w + k) for k in range(4))
        for p in range(4):
            for r in range(y * 8, (y + hh) * 8):
                self.uc.mem_write(self.screen + p * 0x2000 + r * 40 + x, bytes(ww))
        return 0

    def _present(self, e, ap):
        super()._present(e, ap)
        if self.armed:
            self.passes.append({'pic': sha(self.picture()), 'grids': [self.words(d) for d in GRIDS]})
        return 0

    def words(self, d):
        return [struct.unpack('>h', bytes(self.uc.mem_read(self.a4(d) + 2 * k, 2)))[0] for k in range(25)]

    def now(self):
        k = len(self.passes) - 1
        if k >= len(self.script):
            self._stop('the map did not end')
            return None
        return self.script[k]

    def _hit(self, uc, a, size, ud):
        ev = self.now()
        c = ev.get('c') if ev else None
        self.w8(self.code(CLICK_FLAG), 1 if c else 0)
        if c: self.w16(self.code(CLICK_FLAG + 2), c[0]); self.w16(self.code(CLICK_FLAG + 4), c[1])

    def _keyready(self, e, ap):
        ev = self.now()
        return 1 if ev and 'k' in ev else 0

    def _getkey(self, e, ap):
        return self.now()['k']


def run(v, files, pics, sec8):
    f = dict(files); f['mon00.pic'] = pics[0]
    e = setup4(v, f, emu=EmuEye)
    e.call(FLUSH)
    e.sec8, e.bg, e.rows = sec8, v['bg'], 1
    blk = e.alloc(BLOCK)
    e.uc.mem_write(blk, base64.b64decode(v['maze']) if 'maze' in v else retail_block(v['level']))
    e.w32(e.a4(-18462), blk)
    for d, w in ((-18340, v['level']), (-18598, v['mouse']), (-11736, v['torch']), (-11722, v['tick']), (-18338, v['at'][0]), (-18336, v['at'][1]),
                 (-18334, v['at'][2]), (-18332, v['at'][3]), (-18330, v['at'][4]), (-18342, v['last'])): e.w16(e.a4(d), w & 0xffff)
    for g in GRIDS: e.uc.mem_write(e.a4(g), b'\x5a' * 50)
    e.w8(e.a4(-15096) + 4, v['slotPic'])
    e.script, e.log, e.armed = v['script'], [], True
    try:
        e.call(c_off('LAB_1E58'), [v['power']], max_insn=2_000_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    out = {'passes': e.passes[:len(v['script'])], 'extra': len(e.passes) - len(v['script']), 'last_draw': e.drawsha(),
           'symbols': ' '.join(str(e.r16(e.a4(-3074) + 2 * k)) for k in range(18)), 'globals': [e.r16(e.a4(d)) for d in GLOBALS],
           'slots': [e.r8(e.a4(-15096) + k) for k in range(20)], 'log': [x for x in e.log]}
    e.call(FLUSH)
    out['final'] = sha(e.picture())
    return out


_RETAIL = {}


def retail_block(level):
    """section 2 of the user's scenario.dbs: the level's maze block"""
    if level not in _RETAIL:
        from w6 import DATA
        from savegame import SEC2
        sc = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()
        _RETAIL[level] = sc[0x9408 + SEC2 * level:0x9408 + SEC2 * (level + 1)]
    return _RETAIL[level]


def field(b, base, idx, width, val):
    pos = width * idx; o = base + (pos >> 3); sh = pos & 7
    b[o] = (b[o] & ~(((1 << width) - 1) << sh) & 0xff) | (val << sh)


def maze(r):
    """a maze block with the fields LAB_1E23 reads: walls +96 / +288 (2 bits), region origins +480 / +492, features +504 (4 bits), directions +888,
    the two bit maps +1082 / +1178"""
    b = bytearray(r.randrange(256) for _ in range(BLOCK))
    grid = r.random() < 0.8
    for k in range(12):
        b[480 + k] = (k % 4) * 8 + 4 if grid else r.randrange(4, 60)
        b[492 + k] = (k // 4) * 8 + 4 if grid else r.randrange(4, 60)
    dense, bits = r.choice([0.2, 0.5, 1]), r.choice([0, 0.05, 0.4])
    for c in range(768):
        for base in (96, 288): field(b, base, c, 2, r.randrange(4) if r.random() < dense else 0)
        field(b, 504, c, 4, r.choice([1, 2, 7, 13, 14, r.randrange(16)]) if r.random() < 0.6 else 0)
        for base in (1082, 1178): field(b, base, c, 1, 1 if r.random() < bits else 0)
    return bytes(b)


def picture(r):
    """MON00.PIC: 23 cels; the floors 2 x 2 tiles, the others small, some rows empty"""
    dirb, data = bytearray(650), bytearray()
    for k in range(CELS):
        w, h = (2, 2) if k >= 4 else (r.randrange(1, 3), r.randrange(1, 3))
        mask, off = bytearray(20), 650 + len(data)
        for i in range(w * h):
            if r.random() < 0.15: continue
            mask[i >> 3] |= 1 << (i & 7)
            tile = bytearray(32)
            for y in range(8):
                for x in range(8):
                    c = 15 if r.random() < 0.4 else r.randrange(15)
                    for p in range(4):
                        if (c >> p) & 1: tile[p * 8 + y] |= 0x80 >> x
            data += tile
        struct.pack_into('>I', dirb, k * 26, off); dirb[k * 26 + 4], dirb[k * 26 + 5] = w, h; dirb[k * 26 + 6:k * 26 + 26] = mask
    return bytes(dirb + data)


def vector(r, retail, k):
    v = make_vector(r, retail)
    for m in v['party']: m['menu'] = {}
    v['retail'], v['explore'] = retail, True              # setup4 always draws the exploration screen
    v['power'] = k % 6 + 1
    v['level'] = r.choice([10, 12] + list(range(14)))
    b = maze(r) if not retail else retail_block(v['level'])
    if not retail: v['maze'] = base64.b64encode(b).decode()
    reg = r.randrange(12)
    if retail:
        regs = [q for q in range(12) if b[480 + q] or b[492 + q]] or [0]
        reg = r.choice(regs)
    lx, ly = r.randrange(8), r.randrange(8)
    v['at'] = [b[480 + reg] + lx, b[492 + reg] + ly, lx, ly, reg]
    v['last'] = r.randrange(12)
    v['mouse'], v['torch'], v['tick'], v['bg'] = r.choice([0, 1, 1]), r.randrange(2), r.randrange(10), r.randrange(16)
    v['slotPic'] = 0xff
    s = [r.choice([None, None, {'k': 0x41}, {'k': 0x1b}]) for _ in range(r.randrange(0, 4))]
    if not v['mouse'] and r.random() < 0.5: s.append({'c': [100, 100]})
    s.append({'c': [r.randrange(320), r.randrange(200)]} if v['mouse'] and r.random() < 0.6 else {'k': 13})
    v['script'] = s
    return v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--keep', type=int, default=0); ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    if a.retail:
        files = retail_files(); pics, sec8 = retail_pool()
        msgs = json.load(open(os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')))['messages']
    else:
        files = synth_files(r)
        pic = picture(r)
        s = bytearray(r.randrange(256) for _ in range(SEC8_SIZE)); struct.pack_into('>I', s, 4, len(pic)); s[308] = 0
        pics, sec8 = {0: pic}, {0: bytes(s)}
    V = []
    for k in range(a.n):
        v = vector(r, a.retail, k)
        if a.retail: v['msgs'] = dict(msgs)
        res = run(v, files, pics, sec8)
        if a.retail:                                     # the grids are read off the user's maze
            for p in res['passes']: p['grids'] = sha(json.dumps(p['grids']).encode())
            v.pop('msgs'); v['at'][:2] = [0, 0]               # the absolute place comes from the user's maze: the test derives it
        V.append(dict(v, **res))
        if len(V) % 25 == 0: print(len(V), file=sys.stderr)
    if a.keep: V = V[:a.keep]
    head = {'retail': a.retail}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
        head['pic'] = base64.b64encode(pics[0]).decode(); head['sec8'] = base64.b64encode(sec8[0]).decode()
    json.dump(dict(head, vectors=V), open(a.out, 'w'), separators=(',', ':'))


if __name__ == '__main__':
    main()
