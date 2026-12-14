"""Wizardry 6 (Amiga) play-screen oracle (pass 10, game-rules section 15).

Runs Bane's own window and drawing code under the Unicorn single-routine core and reads back the whole
320x200 display BitMap (the Screen's planes at Screen+192, which the cell blitters LAB_01C5 / LAB_01D6 /
LAB_01E2 write with the CPU). Run for real: the window system (create LAB_000E CODE+0x13c, list insert
LAB_01E7, fill LAB_0219, gotoxy LAB_001F, tile and text output LAB_013B / LAB_0133, string output
LAB_0141 / LAB_0144, begin / end LAB_0205 / LAB_0210, window redraw LAB_01A7, screen flush LAB_019E),
the font loader LAB_02AA (CODE+0x4408), the portrait loader LAB_0371 (CODE+0x6692) with the tile install
LAB_012C, the start-up window set (LAB_0300's background window, CODE+0x4de0..0x4e06; LAB_032B's play
windows, CODE+0x5816..0x5984), the explore screen LAB_03C7 (CODE+0x7440) with LAB_0360 / LAB_0361 /
LAB_0052, the member box LAB_03D8 (CODE+0x77da) with the bar LAB_03D1, strlen and the C divide.

Replaced:
  * the message fetch LAB_004B (CODE+0x872, msg.dbs + the Huffman decoder) -> text from the vector
    (synthetic strings; the decoder is verified elsewhere, game-rules 0.2)
  * the custom-blitter present LAB_0286 (CODE+0x40d0) -> a byte-rect copy of the window's inner rectangle
    from the drawing BitMap to the display (the blitter's A mask is whole bytes for a tile-aligned window)
  * file reads: the font / portrait files are synthetic bytes from the vector's seed (``--retail``: the
    user's WFONT*.EGA / WPORT*.EGA; those runs go to generated/ only)
  * the status-icon tables A4-30602 (condition -> icon) and A4-30590 (timer -> icon), 16 words from
    A4-30602, are overwritten with synthetic values stored in the vector (``--retail`` keeps them)

Output per vector: the 64,000-byte index picture (sha256 of it, and of each 8-row band) plus, in the
full files, the picture itself (hex). Committed vectors hold no retail bytes: synthetic fonts, portraits,
text and tables; the retail subset holds hashes only.

Usage: screen.py vectors OUT.json [--n N] [--seed S] [--retail] [--full]
"""
import hashlib, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from w6 import *  # noqa: F401,F403
from unicorn.m68k_const import *

FONT_LOAD, PORTRAIT_LOAD, EXPLORE, MEMBER, FLUSH, MSG = 0x4408, 0x6692, 0x7440, 0x77da, 0x2ad2, 0x872
REC, NREC = -17922, 0x1B0
TABLES = -30602                                      # 16 words: condition icons (-30602) + timer icons (-30590)
WIN_GLOBALS = {'msg': -18490, 'left': -18498, 'right': -18494, 'row18': -18482, 'row24': -18478,
               'view': -18502, 'top': -18466, 'back': -18506, 'cmd': -18474}


class ScreenEmu(W6):
    def __init__(self, files, msgs):
        self.vfiles = files                          # lower-case name -> bytes
        self.msgs = msgs                             # message id -> text
        super().__init__(trace_unknown_lvo=False)
        scr = self.r32(self.code(G_SCRPTR))
        self.disp = self.alloc(4 * 0x2000)
        for i in range(4):
            self.w32(scr + 192 + 4 * i, self.disp + i * 0x2000)
        install_cfunc(self, MSG, self._msg)
        self.w8(self.a4(-18599), 1)                  # EGA build bit (portrait / font file names)

    def _open(self, e, ap):
        p = self.r32(ap); name = b''
        while self.r8(p):
            name += bytes([self.r8(p)]); p += 1
        base = name.decode('latin1').split(':')[-1].split('/')[-1].lower()
        if base in self.vfiles:
            fd = len(self.fds) + 5
            self.fds[fd] = (self.vfiles[base], 0)
            self.open_log.append(base)
            return fd
        self.open_log.append('MISSING ' + base)
        return 0xffff

    def _msg(self, e, ap):
        mid = self.r16(ap); buf = self.r32(ap + 2)
        t = self.msgs.get(str(mid), '').encode('latin1') + b'\0'
        self.uc.mem_write(buf, t)
        self.w16(self.a4(-22718), 0)
        return 0

    def _present(self, e, ap):
        w = self.r32(ap)
        ww, hh, x, y = (self.r8(w + k) for k in range(4))
        for p in range(4):
            for r in range(y * 8, (y + hh) * 8):
                src = self.screen + p * 0x2000 + r * 40 + x
                self.uc.mem_write(self.disp + p * 0x2000 + r * 40 + x, bytes(self.uc.mem_read(src, ww)))
        return 0

    def run_range(self, start, end):
        sp = STACK_TOP - 0x400
        self.uc.reg_write(UC_M68K_REG_A7, sp)
        self.uc.reg_write(UC_M68K_REG_A5, STACK_TOP - 0x100)
        self.uc.reg_write(UC_M68K_REG_A4, self.A4)
        self.uc.emu_start(self.code(start), self.code(end), count=50_000_000)

    def cstr(self, s):
        a = self.alloc(len(s) + 1)
        self.uc.mem_write(a, s.encode('latin1') + b'\0')
        return a

    def picture(self):
        import numpy as np
        out = np.zeros(64000, np.uint8)
        for i in range(4):
            pl = np.frombuffer(bytes(self.uc.mem_read(self.disp + i * 0x2000, 8000)), np.uint8)
            out |= (np.unpackbits(pl) << i).astype(np.uint8)
        return out.tobytes()


def synth_files(r):
    f = {'wfont0.ega': bytes(r.getrandbits(8) for _ in range(1024))}
    for k in range(1, 5):
        f[f'wfont{k}.ega'] = bytes(r.getrandbits(8) for _ in range(4096))
    for k in range(1, 4):
        f[f'wport{k}.ega'] = bytes(r.getrandbits(8) for _ in range(4096))
    return f


def retail_files():
    f = {}
    for n in ['wfont0.ega'] + [f'wfont{k}.ega' for k in range(1, 5)] + [f'wport{k}.ega' for k in range(1, 4)]:
        for real in os.listdir(DATA):
            if real.lower() == n:
                f[n] = open(os.path.join(DATA, real), 'rb').read()
    return f


SYLL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ '


def synth_member(r):
    """The record bytes the screen routines read, as {offset: bytes-hex}; everything else stays 0."""
    name = ''.join(r.choice(SYLL[:-1]) for _ in range(r.choice([1, 3, 5, 6, 7, 7, 8, 9])))
    m = {'name': name, 'portrait': r.randrange(42), 'class': r.randrange(14), 'cond': r.choice([0, 0, 0, 1, 2, 3, 4, 5, 6, 7]),
         'hp': r.choice([0, r.randrange(1, 200), -r.randrange(1, 5)]), 'hpMax': r.randrange(1, 200),
         'st': r.randrange(0, 300), 'stMax': r.randrange(1, 300),
         'c292': r.choice([0, 0, r.randrange(1, 255)]), 'c293': r.choice([0, 0, r.randrange(1, 255)]),
         'timers': [r.choice([0, 0, 0, r.randrange(1, 256)]) for _ in range(10)],
         'hands': [r.choice([0xff, r.randrange(8)]) for _ in range(2)],
         'items': [[r.choice([0, 0, r.randrange(1, 400), 0xffff]), r.randrange(127)] for _ in range(8)]}
    if r.random() < 0.3: m['hp'] = m['hpMax']
    return m


def member_bytes(m):
    b = bytearray(NREC)
    nm = m['name'].encode('latin1')
    b[0:len(nm)] = nm
    struct.pack_into('>hhhh', b, 24, m['hp'], m['hpMax'], m['st'], m['stMax'])
    for s, (iid, icon) in enumerate(m['items']):
        struct.pack_into('>H', b, 64 + 8 * s, iid)
        b[69 + 8 * s] = icon
    b[272], b[273] = m['hands']
    for k, t in enumerate(m['timers']):
        b[290 + k] = t
    b[292] = m['c292']; b[293] = m['c293']
    b[412] = m['portrait']; b[415] = m['class']; b[417] = m['cond']
    return bytes(b)


def setup(v, files, emu=None):
    """the play screen as render() builds it, before the final flush; returns the emulator"""
    e = (emu or ScreenEmu)(files, v['msgs'])
    if v.get('tables') is not None:
        for k, w in enumerate(v['tables']):
            e.w16(e.a4(TABLES) + 2 * k, w)
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    e.run_range(0x4de0, 0x4e06)                  # LAB_0300: the full-screen background window -18506
    e.run_range(0x5816, 0x5984)                  # LAB_032B: the play windows
    party = v['party']
    e.w16(e.a4(-15306), len(party))
    for i, m in enumerate(party):
        e.uc.mem_write(e.a4(REC) + i * NREC, member_bytes(m))
        e.w16(e.a4(-15318) + 2 * i, v['pos'][i])
        e.call(PORTRAIT_LOAD, [m['portrait'], v['pos'][i]])
    if v.get('explore', True):
        e.call(EXPLORE)
    for i in range(len(party)):
        e.call(MEMBER, [i])
    return e


def render(v, files):
    e = setup(v, files)
    e.call(FLUSH)
    return e.picture()


def make_vector(r, retail):
    n = r.choice([1, 2, 3, 4, 5, 6, 6, 6])
    pos = list(range(6)); r.shuffle(pos)
    v = {'party': [synth_member(r) for _ in range(n)], 'pos': pos[:n], 'explore': r.random() < 0.85,
         'msgs': {str(0x514 + i): ''.join(r.choice(SYLL) for _ in range(r.randrange(0, 22))) for i in range(4)}}
    if not retail:
        v['tables'] = [r.randrange(0, 12) for _ in range(16)]
    return v


def hashes(pic):
    return {'sha': hashlib.sha256(pic).hexdigest()[:32],
            'bands': [hashlib.sha256(pic[b * 2560:(b + 1) * 2560]).hexdigest()[:12] for b in range(25)]}


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd'); ap.add_argument('out')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--retail', action='store_true'); ap.add_argument('--full', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    if a.retail:
        files = retail_files(); fseed = None
        msgs_path = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        retail_msgs = json.load(open(msgs_path))['messages'] if os.path.exists(msgs_path) else {}
    else:
        fseed = None; files = synth_files(r)
    V = []
    for k in range(a.n):
        v = make_vector(r, a.retail)
        if a.retail:
            v['msgs'] = {str(0x514 + i): retail_msgs.get(str(0x514 + i), '') for i in range(4)}
        pic = render(v, files)
        out = dict(v, **hashes(pic))
        if a.retail:
            del out['msgs']                      # retail text is not committed; the test reads it from the user's assets
        if a.full:
            out['pic'] = pic.hex()
        V.append(out)
        print(k, out['sha'], file=sys.stderr)
    import base64
    head = {'retail': a.retail}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    json.dump(dict(head, vectors=V), open(a.out, 'w'))


if __name__ == '__main__':
    main()
