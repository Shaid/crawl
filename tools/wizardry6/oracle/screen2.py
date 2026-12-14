"""Wizardry 6 (Amiga) play-screen oracle, round 2 (pass 11, game-rules section 16).

Builds the play screen as screen.py does (Bane's own window code under Unicorn) and then runs, for real:

  box    the event message box LAB_05B1 (CODE+0xb85a): the box window (0,19,40,5; priority 20), the line loop over consecutive
         message ids (the fetch CODE+0x872 is served from the vector; a missing id ends the message as LAB_0040 does), the line
         printer LAB_05A1 (CODE+0xb6ce) with its control characters and centring, the page wait LAB_0595 (CODE+0xb5c0) with its
         blinking corner mark, LAB_059E's clear, the box's removal LAB_001B / LAB_01F8 (CODE+0x366 / 0x3238)
  strip  the row-18 line LAB_07A9 (CODE+0x113a2) = LAB_078D / LAB_078C (CODE+0x11072 / 0x11042) + LAB_007E (CODE+0xd9e) and the divider
         refill LAB_0066 (CODE+0xbba)
  top    the top strip LAB_054D (CODE+0xa72c): six compose-list cels drawn by LAB_026F (CODE+0x3d72) into the drawing BitMap, then
         the top window presented

Replaced (OS / timing only): the input calls (key-ready CODE+0x23cc answers "no key" for the vector's number of polls, then a key;
getkey CODE+0x24fc answers Return; mouse CODE+0xeb4 answers no click; flush-input CODE+0x253a), the timed delay LAB_0784 (CODE+0x10fb4,
logged with its argument), the tick body LAB_072B (CODE+0x100d4, two timer waits or an ambient sound) and the 3D view redraw LAB_057D
(CODE+0xb1d6; logged: the picture is taken there), the sound player CODE+0xc86 and the sound loader LAB_057F (CODE+0xb260, logged; it
keeps A4-15098 as the game does). For ``top`` the compose list (CODE+0x1732) and maze directory (CODE+0x1690) point at synthetic cels
stored in the vector; ``--retail`` loads the user's mazedata.ega through the game's loader LAB_0268 (CODE+0x3c56).

Committed vectors hold no retail bytes (synthetic fonts, portraits, text, cels); retail subsets hold hashes only.
Usage: screen2.py box|strip|top OUT.json [--n N] [--seed S] [--retail]
"""
import hashlib, json, os, random as pyrandom, sys, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import screen as S
from screen import ScreenEmu, setup, synth_files, retail_files, make_vector, SYLL, FLUSH
from w6 import *  # noqa: F401,F403

BOX, STRIP, TOP = 0xb85a, 0x113a2, 0xa72c
WAIT, DELAY, TICK, VIEWREDRAW, SOUND, SNDLOAD = 0xb5c0, 0x10fb4, 0x100d4, 0xb1d6, 0xc86, 0xb260
KEYREADY, GETKEY, MOUSE, FLUSHIN = 0x23cc, 0x24fc, 0xeb4, 0x253a


def sha(b):
    return hashlib.sha256(b).hexdigest()[:16]


class Emu2(ScreenEmu):
    def __init__(self, files, msgs):
        super().__init__(files, msgs)
        self.log = []
        self.polls = []
        self.pollc = 0
        install_cfunc(self, KEYREADY, self._keyready)
        install_cfunc(self, GETKEY, lambda e, ap: 0x0d)
        install_cfunc(self, MOUSE, lambda e, ap: 0)
        install_cfunc(self, FLUSHIN, lambda e, ap: 0)
        install_cfunc(self, DELAY, lambda e, ap: self._ev('delay', self.r16(ap)))
        install_cfunc(self, TICK, lambda e, ap: 0)
        install_cfunc(self, VIEWREDRAW, lambda e, ap: self._ev('blink', None))
        install_cfunc(self, SOUND, lambda e, ap: self._ev('sound', self.r16(ap), pic=False))
        install_cfunc(self, SNDLOAD, self._sndload)
        a = self.code(WAIT)
        self.uc.hook_add(UC_HOOK_CODE, lambda uc, ad, sz, ud: self._ev('wait', None), begin=a, end=a)

    def _msg(self, e, ap):
        mid = self.r16(ap); buf = self.r32(ap + 2)
        t = self.msgs.get(str(mid))
        if t is None:
            self.w16(self.a4(-22718), 1)                 # LAB_004B: an id with no record sets the end flag
            return 0
        self.uc.mem_write(buf, t.encode('latin1')[:79] + b'\0')
        self.w16(self.a4(-22718), 0)
        return 0

    def _sndload(self, e, ap):
        n = self.r16(ap)
        self.w16(self.a4(-15098), n)
        self._ev('load', n, pic=False)
        return 0

    def _keyready(self, e, ap):
        k = len([x for x in self.log if x[0] == 'wait'])  # the page being waited on
        need = self.polls[k - 1] if 0 < k <= len(self.polls) else 3
        self.pollc += 1
        if self.pollc > need:
            self.pollc = 0
            return 1
        return 0

    def _ev(self, kind, arg, pic=True):
        self.log.append((kind, arg, sha(self.picture()) if pic else None))
        return 0


def box_lines(r):
    n = r.choice([1, 1, 2, 3, 4, 5, 6, 7, 9, 12])
    out = []
    for _ in range(n):
        s = ''
        while r.random() < 0.3:
            c = r.choice('!%]@#&~')
            s += c
            if c == '#': s += r.choice(SYLL)
            if c == '~': s += chr(r.choice([1, 3, 9, 13, 14, 15, 20, 33]))
        if r.random() < 0.25: s += r.choice('$^')
        s += ''.join(r.choice(SYLL) for _ in range(r.choice([0, 3, 10, 20, 28, 36, 39, 40, 41, 45, 60])))
        out.append(s)
    return out


def run_box(v, files):
    e = setup(v, files, Emu2)
    e.call(FLUSH)
    e.polls = v['polls']
    e.w16(e.a4(-11722), v['tick'])
    e.w16(e.a4(-18604), v['delay'])
    e.w16(e.a4(-15098), v['sndslot'])
    base = sha(e.picture())
    e.call(BOX, [v['id'], v['mode']])
    end = sha(e.picture())
    e.call(FLUSH)
    return {'base': base, 'log': [list(x) for x in e.log], 'end': end, 'flushed': sha(e.picture()),
            'tickOut': e.r16(e.a4(-11722)), 'sndslotOut': e.r16(e.a4(-15098)) & 0xffff}


def run_strip(v, files):
    e = setup(v, files, Emu2)
    e.call(FLUSH)
    e.call(STRIP, [v['id'], v['sound'], v['delayArg']])
    return {'log': [list(x) for x in e.log], 'end': sha(e.picture())}


def synth_cels(r):
    """records 0x15a..0x16d of the compose list and 6 directory graphics (plane-major, w bytes x h rows x 4 planes)"""
    dirs = []
    for _ in range(6):
        w, h = r.randrange(1, 5), r.randrange(1, 25)
        dirs.append({'w': w, 'h': h, 'data': bytes(r.getrandbits(8) for _ in range(w * h * 4)).hex()})
    comp = {}
    for i in range(0x15a, 0x16e):
        d = r.randrange(6); g = dirs[d]
        clip = r.randrange(0, g['w']); width = r.choice([0, 1, 2, 3, 4]) if r.random() < 0.1 else r.randrange(1, g['w'] - clip + 1)
        comp[str(i)] = [d, r.randrange(0, 36), r.randrange(0, 24 - g['h'] + 1) if r.random() < 0.9 else r.randrange(0, 40), clip, width]
    return {'dirs': dirs, 'compose': comp}


def install_cels(e, cels):
    nd = 6
    mb = e.alloc(4 + 6 * nd)
    for k, g in enumerate(cels['dirs']):
        p = e.alloc(len(g['data']) // 2 + 16)
        e.uc.mem_write(p, bytes.fromhex(g['data']))
        e.w32(mb + 4 + 6 * k, p); e.w8(mb + 8 + 6 * k, g['w']); e.w8(mb + 9 + 6 * k, g['h'])
    e.w32(e.code(G_MAZEBUF), mb)
    cl = e.alloc(5 * 0x170)
    for i, rec in cels['compose'].items():
        e.uc.mem_write(cl + 5 * int(i), bytes(rec))
    e.w32(e.code(G_COMPOSE), cl)


def run_top(v, files, retail):
    e = setup(v, files, Emu2)
    e.call(FLUSH)
    if retail:
        fd = e.open_fd(os.path.join(DATA, 'mazedata.ega'))
        e.call(0x3c56, [fd])
    else:
        install_cels(e, v['cels'])
    if v.get('draw'):
        e.uc.mem_write(e.screen, bytes.fromhex(v['draw']))  # stale drawing-BitMap bytes under the strip (plane 0 rows 0..23)
    for k in range(6):
        e.w16(e.a4(-18138) + 4 * k, v['eff'][k])
    e.w16(e.a4(-11736), v['toggle']); e.w16(e.a4(-18328), v['facing']); e.w16(e.a4(-18308), v['k18308'])
    e.call(TOP)
    return {'end': sha(e.picture())}


def make(kind, r, retail, msgs_all):
    v = make_vector(r, retail)
    if retail:
        v['msgs'] = {str(0x514 + i): msgs_all.get(str(0x514 + i), '') for i in range(4)}
    if kind == 'box':
        start = r.randrange(2000, 2900) if not retail else None
        if retail:
            ids = sorted(int(k) for k in msgs_all)
            start = r.choice(ids)
            v['msgs'] = {str(0x514 + i): msgs_all.get(str(0x514 + i), '') for i in range(4)}
            k = start
            while str(k) in msgs_all:
                v['msgs'][str(k)] = msgs_all[str(k)]; k += 1
        else:
            for k, s in enumerate(box_lines(r)):
                v['msgs'][str(start + k)] = s
        v.update(id=start, mode=r.choice([0, 0, 0, 1]), polls=[r.choice([0, 1, 5, 9, 10, 11, 19, 25, 40, 47]) for _ in range(8)],
                 tick=r.randrange(10), delay=r.randrange(0, 7), sndslot=r.choice([0xffff, 14, 20, 33]))
    elif kind == 'strip':
        start = r.randrange(2000, 2900)
        if retail:
            ids = sorted(int(k) for k in msgs_all)
            start = r.choice(ids)
            v['msgs'] = {str(0x514 + i): msgs_all.get(str(0x514 + i), '') for i in range(4)}
            v['msgs'][str(start)] = msgs_all[str(start)]
        else:
            v['msgs'][str(start)] = ''.join(r.choice(SYLL) for _ in range(r.choice([0, 1, 5, 12, 20, 33, 39, 40, 41, 50])))
        v.update(id=start, sound=r.randrange(0, 5), delayArg=r.randrange(0, 4))
    else:
        if not retail:
            v['cels'] = synth_cels(r)
        v.update(eff=[r.choice([0, 0, 1, 5, -3]) for _ in range(6)], toggle=r.randrange(2), facing=r.randrange(4), k18308=r.randrange(3))
        if r.random() < 0.3 and not retail:
            v['draw'] = bytes(r.getrandbits(8) for _ in range(960)).hex()
    return v


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['box', 'strip', 'top']); ap.add_argument('out')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    msgs_all = {}
    if a.retail:
        files = retail_files()
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    else:
        files = synth_files(r)
    V = []
    for k in range(a.n):
        v = make(a.kind, r, a.retail, msgs_all)
        res = run_box(v, files) if a.kind == 'box' else run_strip(v, files) if a.kind == 'strip' else run_top(v, files, a.retail)
        out = dict(v, **res)
        if a.retail:
            del out['msgs']                          # retail text is not committed; the test reads it from the user's assets
        V.append(out)
        print(k, res.get('end'), len(res.get('log', [])), file=sys.stderr)
    head = {'retail': a.retail, 'kind': a.kind}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    json.dump(dict(head, vectors=V), open(a.out, 'w'))


if __name__ == '__main__':
    main()
