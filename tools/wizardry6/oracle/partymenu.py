"""Wizardry 6 (Amiga) pass-30 oracle: the party menu, LAB_043B (CODE+0x8b32), and the door opening LAB_036F (game-rules section 35).

The play windows are made as screen.py makes them (the background window and LAB_032B's windows, Bane's own code), then LAB_043B runs whole under
Unicorn: the picture (LAB_0364 / LAB_036E / LAB_036C / LAB_026F / LAB_026E / LAB_0229), the list menu LAB_0351, the input loop LAB_0347 with its frame
step, the add picker LAB_0410 / LAB_03F8 (PCFILE.DBS read by LAB_033B through the game's open / seek / read), the portrait loader, the member boxes,
the member pick LAB_041A, remove LAB_0413 / LAB_0431. `doors` vectors run LAB_036F on the screen with the picture loaded.

Replaced: key ready / getkey (scripted), the click (put where the input handler leaves it, at the hit test), timer waits and input flush (no-op),
the sound player (logged), LoadRecord (the picture's section-8 record from the vector), the message fetch (vector text), LAB_03CD (start / resume:
argument logged; it leaves the menu) and the window teardown LAB_0434 (no-op). The question LAB_0397 before entering the dungeon is inside LAB_03CD and
is never run.

Synthetic in every committed vector: fonts, portraits, the mazedata compose list and graphics, the MON02 / MON08 picture files and their records, the
cel places (bytes +8 / +58 of the records), the door step (A4-31886), the status-icon tables, the roster file, all text.
--retail keeps the user's files and tables (hashes only; generated/).

Each event of a script is {i: idle passes first, k: key | c: [x, y]}; at each event the display sha (before the idle passes) and the region table are recorded.

Usage: partymenu.py OUT.json [--n N] [--seed S] [--retail] [--doors N]
       partymenu.py subset IN OUT [--n N]
"""
import base64, hashlib, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import ScreenEmu, synth_files, retail_files, member_bytes, synth_member, FLUSH, REC, NREC, TABLES, FONT_LOAD, PORTRAIT_LOAD, SYLL
from w6 import *  # noqa: F401,F403
from combat4 import c_off, argv
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7

CLICK_FLAG, CLICK_X, CLICK_Y = 0x22b4, 0x22b6, 0x22b8
SEC8_OFF, SEC8_SIZE = 0x290b4, 314   # scenario.dbs section 8: the picture records
MESSAGES = os.path.join(ASSETS, 'data', 'messages-full.json')
MENU_IDS = [0x3e8, 0x3e9] + list(range(0x3ea, 0x3f2)) + [0x4b1, 0x4b2, 0x4b3, 0x4b6, 0x4b7, 0x4bc, 0x4bd, 0x7eb, 0x7ec] + \
    list(range(0x64, 0x6f)) + list(range(0x78, 0x86)) + [0x8c, 0x8d] + list(range(0x514, 0x518))
MIRRORED = [0x7b, 0x7c, 0x7d, 0x10, 0x11, 0x12, 0x14, 0x15, 0x16, 0x97, 0x98, 0x99]
PLAIN = [0x19, 0x1c, 0x1f, 0x22, 0x15a, 0x15d, 0x160, 0x163, 0x166, 0x169]
NCELS = {2: 15, 8: 6}


def sha(b): return hashlib.sha256(bytes(b)).hexdigest()[:16]


class Stop(Exception):
    pass


class Emu(ScreenEmu):
    def __init__(self, files, msgs, v, retail):
        super().__init__(files, msgs)
        self.v, self.retail = v, retail
        self.events, self.pending, self.agent, self.abort, self.log = [], None, None, None, []
        self.deliver = False
        install_cfunc(self, 0x23cc, self._keyready)
        install_cfunc(self, 0x24fc, self._getkey)
        install_cfunc(self, 0x253a, lambda e, ap: 0)          # input flush
        install_cfunc(self, 0x257e, lambda e, ap: 0)          # timer wait
        install_cfunc(self, 0x2558, lambda e, ap: 0)
        install_cfunc(self, 0xc86, lambda e, ap: self.on_sound(self.r16(ap)))
        install_cfunc(self, 0xeb4, lambda e, ap: 0)           # the mouse test of the pause LAB_033F
        install_cfunc(self, c_off('LAB_0434'), lambda e, ap: 0)
        install_cfunc(self, c_off('LAB_03CD'), self._enter)
        if not retail:
            install_cfunc(self, 0x9fc, self._load)
        self.uc.hook_add(UC_HOOK_CODE, self._hit, begin=self.code(0x4338), end=self.code(0x4338))

    def on_sound(self, n):
        self.log.append(['sound', n])
        return 0

    def _enter(self, e, ap):
        self.log.append(['enter', self.r16(ap)])
        self.w16(self.a4(-18610), 6)
        return 0

    def _load(self, e, ap):
        cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        assert cat == 8
        self.uc.mem_write(dest, bytes.fromhex(self.v['section8'][str(idx)]))
        return 0

    def _bltbitmap(self, e):
        """LAB_026E's clear (minterm 0, byte-aligned window): the slow per-pixel stand-in is not needed"""
        r = lambda x: self.reg(x)
        from unicorn.m68k_const import (UC_M68K_REG_A1, UC_M68K_REG_D2, UC_M68K_REG_D3, UC_M68K_REG_D4, UC_M68K_REG_D5, UC_M68K_REG_D6)
        if (r(UC_M68K_REG_D6) & 0xff) != 0:
            return super()._bltbitmap(e)
        dbm = r(UC_M68K_REG_A1)
        x, y, w, h = (r(k) & 0xffff for k in (UC_M68K_REG_D2, UC_M68K_REG_D3, UC_M68K_REG_D4, UC_M68K_REG_D5))
        assert not x & 7 and not w & 7
        for p in range(4):
            pl = self.r32(dbm + 8 + 4 * p)
            for row in range(y, y + h):
                self.uc.mem_write(pl + 40 * row + x // 8, bytes(w // 8))
        return 0

    def regions(self):
        out, a = [], self.a4(-18592)
        for k in range(16):
            b = bytes(self.uc.mem_read(a + 4 * k, 4))
            if b[0] == 0xff: break
            out.append(list(b))
        return out

    def _keyready(self, e, ap):
        if self.abort or self.agent is None: return 0
        if self.pending is None:
            w = {'pic': sha(self.picture()), 'regions': self.regions()}
            ev = self.agent(self, w)
            if ev is None:
                self.abort = 'end'; self.uc.emu_stop(); return 0
            self.events.append(dict(ev, w=w))
            self.pending = dict(ev)
        p = self.pending
        if p['i'] > 0:
            p['i'] -= 1
            return 0
        if 'c' in p:
            self.deliver = True                                # the hit test of this pass gets the click
            return 0
        return 1

    def _getkey(self, e, ap):
        k = self.pending['k']
        self.pending = None
        return k & 0xff

    def _hit(self, uc, a, size, ud):
        if self.deliver:
            self.deliver = False
            self.w8(self.code(CLICK_FLAG), 1)
            self.w16(self.code(CLICK_X), self.pending['c'][0]); self.w16(self.code(CLICK_Y), self.pending['c'][1])
            self.pending = None
        else:
            self.w8(self.code(CLICK_FLAG), 0)


# ---------------------------------------------------------------------------------------------------------------------------------
def synth_pic(r, ncels, wide):
    """a picture file: ncels 26-byte cel records (data offset, width, height, tile mask) and the tiles (4 planes of 8 bytes)"""
    head = 26 * ncels
    cels, data = bytearray(), bytearray()
    for _ in range(ncels):
        w, h = r.randrange(1, wide + 1), r.randrange(1, wide + 1)
        mask = bytearray(20)
        n = 0
        for t in range(w * h):
            if r.random() < 0.85:
                mask[t >> 3] |= 1 << (t & 7); n += 1
        cels += struct.pack('>IBB', head + len(data), w, h) + mask
        for _t in range(n):
            for p in range(4):
                data += bytes(r.getrandbits(8) for _ in range(8))
    return bytes(cels + data)


def synth_cels(r):
    dirs = []
    for _ in range(8):
        w, h = r.randrange(2, 6), r.randrange(4, 33)
        dirs.append({'w': w, 'h': h, 'data': bytes(r.getrandbits(8) for _ in range(w * h * 4)).hex()})
    comp = {}
    hmax = max(d['h'] for d in dirs)
    for i in PLAIN + MIRRORED:
        d = r.randrange(len(dirs)); g = dirs[d]
        clip = r.randrange(0, g['w'] - 1)
        comp[str(i)] = [d, r.randrange(0, 36), r.randrange(0, 144 - g['h']) if i not in (0x15a, 0x15d, 0x160, 0x163, 0x166, 0x169) else r.randrange(0, 8),
                        clip, r.randrange(1, g['w'] - clip)]
    # a mirrored pair takes its height from the graphic record and its width from the place record: keep the reads inside the graphic
    narrow = min(d['w'] for d in dirs)
    for i in MIRRORED:
        comp[str(i)][3] = r.randrange(0, narrow - 1)
        comp[str(i)][4] = r.randrange(1, narrow - comp[str(i)][3])
    return {'dirs': dirs, 'compose': comp}


def install_cels(e, cels):
    nd = len(cels['dirs'])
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


def synth_text(r, lo, hi):
    return ''.join(r.choice(SYLL) for _ in range(r.randrange(lo, hi + 1)))


def synth_msgs(r, keys):
    m = {str(0x3e8): ''.join(chr(c) for c in keys)}
    m[str(0x3e9)] = synth_text(r, 4, 24)
    for k in range(0x3ea, 0x3f2): m[str(k)] = synth_text(r, 1, 17)
    for k in (0x4b1, 0x4b2, 0x4b3): m[str(k)] = synth_text(r, 4, 18)
    m[str(0x4b6)] = synth_text(r, 2, 6); m[str(0x4b7)] = synth_text(r, 2, 8)
    for k in (0x4bc, 0x4bd): m[str(k)] = synth_text(r, 4, 38)
    for k in (0x7eb, 0x7ec): m[str(k)] = synth_text(r, 3, 8)
    for k in list(range(0x64, 0x6f)) + list(range(0x78, 0x86)): m[str(k)] = synth_text(r, 3, 9)
    for k in (0x8c, 0x8d): m[str(k)] = synth_text(r, 1, 3).strip() or 'Q'
    for k in range(0x514, 0x518): m[str(k)] = synth_text(r, 0, 9)
    return m


def roster_record(r):
    b = bytearray(member_bytes(synth_member(r)))
    b[413] = r.randrange(11); b[414] = r.randrange(2)
    b[7] = 0                                                 # names are at most seven characters and end in 0
    return bytes(b)


def pcfile(records, flags):
    head = struct.pack('>HHI', NREC, 16, 24) + bytes(flags)
    return head + b''.join(records)


def make_vector(r, retail, doors=False):
    n = r.choice([0, 1, 1, 2, 2, 3, 4, 5, 6, 6])          # party size
    free = r.choice([0, 1, 2, 3, 5, 6, 8, 10])            # roster characters not in the party
    free = min(free, 16 - n)
    slots = r.sample(range(16), n + free)
    flags = [0] * 16
    for s in slots[:n]: flags[s] = 2
    for s in slots[n:]: flags[s] = 1
    pos = r.sample(range(6), n)
    records = {str(s): roster_record(r).hex() for s in slots}
    v = {'party': slots[:n], 'pos': pos, 'flags': flags, 'records': records, 'mouse': r.choice([0, 1]), 'slots': r.choice([16, 16, 16, 12])}
    if not retail:
        keys = r.sample([c for c in range(0x21, 0x60)], 6)
        v['keys'] = keys
        v['msgs'] = synth_msgs(r, keys)
        v['cels'] = synth_cels(r)
        v['pics'] = {'2': synth_pic(r, NCELS[2], 3).hex(), '8': synth_pic(r, NCELS[8], 5).hex()}
        sec = {}
        for p in (2, 8):
            rec = bytearray(314)
            rec[4:8] = struct.pack('>I', len(v['pics'][str(p)]) // 2)
            for k in range(NCELS[p]):                        # the cel places: x at +8 (16-bit stride), y at +58
                rec[8 + 2 * k] = r.randrange(72, 200); rec[58 + k] = r.randrange(16, 100)
            sec[str(p)] = rec.hex()
        v['section8'] = sec
        v['doorStep'] = r.choice([1, 2, 3, 4, 7, -3])
        v['icons'] = [r.randrange(0, 12) for _ in range(16)]
    return v


SHARED = {}


def files_of(v, retail):
    if retail:
        f = retail_files()
        for name in ('mon02.pic', 'mon08.pic'):
            for real in os.listdir(DATA):
                if real.lower() == name: f[name] = open(os.path.join(DATA, real), 'rb').read()
    else:
        f = dict(SHARED)
        f['mon02.pic'] = bytes.fromhex(v['pics']['2']); f['mon08.pic'] = bytes.fromhex(v['pics']['8'])
    f = dict(f)
    f['pcfile.dbs'] = pcfile([bytes.fromhex(v['records'].get(str(s), '00' * NREC)) for s in range(16)], v['flags'])
    return f


def setup(v, retail):
    msgs = v.get('msgs')
    if retail:
        all_ = json.load(open(MESSAGES))['messages']
        msgs = {str(k): all_[str(k)] for k in MENU_IDS if str(k) in all_}
    e = Emu(files_of(v, retail), msgs, v, retail)
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    if retail:
        fd = e.open_fd(os.path.join(DATA, 'mazedata.ega'))
        e.call(0x3c56, [fd])
    e.run_range(0x4de0, 0x4e06)
    e.run_range(0x5816, 0x5984)
    if not retail:
        install_cels(e, v['cels'])
        e.w16(e.a4(-31886), v['doorStep'])
        for k, x in enumerate(v['icons']): e.w16(e.a4(TABLES) + 2 * k, x)
    else:
        sc = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()
        def load(e_, ap):
            dest, idx = e.r32(ap + 2), e.r16(ap + 6)
            e.uc.mem_write(dest, sc[SEC8_OFF + idx * SEC8_SIZE:SEC8_OFF + (idx + 1) * SEC8_SIZE])
            return 0
        install_cfunc(e, 0x9fc, load)
    # slot 2 holds MON02 from the start-up (LAB_032B's LAB_02B4(2, 2))
    for s in range(10):
        e.w8(e.a4(-15096) + s, 0xff); e.w8(e.a4(-15086) + s, 0)
    e.call(c_off('LAB_02B4'), [2, 2])
    # the roster header and the party, as the game holds them
    e.uc.mem_write(e.a4(-29130), struct.pack('>HHI', NREC, v['slots'], 24) + bytes(v['flags']))
    party = v['party']
    e.w16(e.a4(-15306), len(party))
    for i, s in enumerate(party):
        rec = bytes.fromhex(v['records'][str(s)])
        e.w16(e.a4(-15330) + 2 * i, s); e.w16(e.a4(-15318) + 2 * i, v['pos'][i])
        e.uc.mem_write(e.a4(REC) + i * NREC, rec)
        e.call(PORTRAIT_LOAD, [rec[412], v['pos'][i]])
    e.w16(e.a4(-18598), v['mouse'])
    e.w16(e.a4(-18610), 0xffff); e.w16(e.a4(-18608), 0); e.w16(e.a4(-15304), 0x7777)
    return e


def make_agent(r, v, keys):
    st = {'n': 0, 'limit': r.choice([6, 12, 20, 30, 45, 60])}

    def agent(e, w):
        st['n'] += 1
        if st['n'] > st['limit']: return None
        idle = r.choice([0, 0, 0, 0, 1, 1, 2, 9, 10, 11, 21])
        regs = w['regions']
        if v['mouse'] and regs and r.random() < 0.85:
            if r.random() < 0.08: return {'i': idle, 'c': [r.randrange(320), r.randrange(200)]}
            x0, y0, x1, y1 = r.choice(regs)
            return {'i': idle, 'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}
        if r.random() < 0.05: return {'i': idle, 'k': 0x7f}
        return {'i': idle, 'k': keys[r.choice([0, 1, 2, 3, 3, 4, 4, 4, 5, 5, 5, 5])]}
    return agent


def outcome(e, v):
    P = lambda i: e.a4(REC) + i * NREC
    n = e.r16(e.a4(-15306))
    return {'state': e.r16(e.a4(-18610)), 'state2': e.r16(e.a4(-18608)), 'member': e.r16(e.a4(-15304)), 'count': n,
            'list': [e.r16(e.a4(-15330) + 2 * i) for i in range(n)], 'pos': [e.r16(e.a4(-15318) + 2 * i) for i in range(n)],
            'flags': list(e.uc.mem_read(e.a4(-29122), 16)), 'party': [sha(e.uc.mem_read(P(i), NREC)) for i in range(n)],
            'log': e.log}


def run_menu(v, retail, r):
    e = setup(v, retail)
    e.call(FLUSH)
    keys = v.get('keys')
    if retail:
        keys = [ord(c) for c in e.msgs['1000']][:6]
    e.agent = make_agent(r, v, keys)
    done = False
    try:
        e.call(c_off('LAB_043B'), [], max_insn=600_000_000)
        done = e.abort is None
    except RuntimeError:
        if e.abort != 'end': raise
    v['events'] = e.events
    out = outcome(e, v)
    if done:
        e.call(FLUSH)
        out['final'] = sha(e.picture())
    v['done'] = done
    v['out'] = out
    return v


def run_doors(v, retail):
    e = setup(v, retail)
    e.call(c_off('LAB_0364'), [8, 4])
    e.call(c_off('LAB_036E'), [])
    e.call(FLUSH)
    frames = []
    e.on_sound = lambda n: frames.append([n, sha(e.picture())]) or 0
    a, b = e.cstr(e.msgs.get(str(0x4bc), '')), e.cstr(e.msgs.get(str(0x4bd), ''))
    e.call(c_off('LAB_036F'), [(a, 4), (b, 4)])
    v['frames'] = frames
    v['out'] = {'final': sha(e.picture()), 'tick': e.r16(e.a4(-11722)), 'toggle': e.r16(e.a4(-11736)), 'x': e.r16(e.a4(-11720)), 'y': e.r16(e.a4(-11718))}
    return v


def features(v):
    f = {'m%d' % v['mouse'], 'n%d' % len(v['party']), 'done%d' % v['done'], 'state%d' % v['out']['state']}
    for l in v['out']['log']: f.add(str(l))
    seen = {len(ev['w']['regions']) for ev in v['events']}
    f |= {'regs%d' % s for s in seen}
    if v['out']['count'] != len(v['party']): f.add('count%+d' % (v['out']['count'] - len(v['party'])))
    if any('c' in e for e in v['events']): f.add('click')
    return f


def pick(V, n):
    chosen, have = [], set()
    pool = sorted(V, key=lambda v: len(json.dumps(v)))
    while len(chosen) < n and pool:
        best = max(pool, key=lambda v: (len(features(v) - have), -len(v['events'])))
        chosen.append(best); have |= features(best); pool.remove(best)
    return chosen


def main():
    a = sys.argv[1:]
    if a[0] == 'subset':
        inp = json.load(open(a[1]))
        n = int(a[a.index('--n') + 1]) if '--n' in a else 24
        nd = 4
        head = {k: x for k, x in inp.items() if k not in ('menu', 'doors')}
        json.dump(dict(head, menu=pick(inp['menu'], n), doors=inp['doors'][:nd]), open(a[2], 'w'), separators=(',', ':'))
        return
    out = a[0]
    opt = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    n, seed, nd = opt('--n', 100), opt('--seed', 1), opt('--doors', 10)
    retail = '--retail' in a
    res = {'retail': retail, 'menu': [], 'doors': []}
    if not retail:
        SHARED.update(synth_files(pyrandom.Random(seed)))
        res['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(SHARED.items())}
    for k in range(n):
        r = pyrandom.Random(seed * 100003 + k)
        v = make_vector(r, retail)
        res['menu'].append(run_menu(v, retail, r))
    for k in range(nd):
        r = pyrandom.Random(seed * 200003 + k)
        v = make_vector(r, retail)
        res['doors'].append(run_doors(v, retail))
    json.dump(res, open(out, 'w'), separators=(',', ':'))
    print(len(res['menu']), 'menu', len(res['doors']), 'doors;', sum(len(v['events']) for v in res['menu']), 'waits;',
          'states', sorted({v['out']['state'] for v in res['menu']}))


if __name__ == '__main__':
    main()
