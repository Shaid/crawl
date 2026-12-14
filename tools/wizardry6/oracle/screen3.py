"""Wizardry 6 (Amiga) play-screen oracle, round 3 (pass 12, game-rules section 17): the combat screen.

Builds the play screen as screen.py does (Bane's own window code under Unicorn) and then runs, for real:

  win    the combat windows: LAB_0AB5's window part (CODE+0x1944a..0x194c6: the group window (0,19,19,5; 11; border -4) and the
         combat command window (20,19,20,5; 10), both deferred, the message window cleared), the round start of LAB_0C9F
         (CODE+0x1ea22..0x1ea74: LAB_0AC4 = the row-18 header LAB_0AC2 and the group list with the able counts +414, the two windows
         undeferred, divider marks), the allies' view shrink (CODE+0x1ea7e..0x1eae0 with LAB_0ACD) and its restore
         (CODE+0x1eaf0..0x1eb36), the round end (CODE+0x1eb48..0x1eb80 and 0x1eb84..0x1eb98) and the teardown LAB_0A99
         (CODE+0x18fce..0x1907a). The display is hashed after a flush at every stage.
  scene  the monsters in the view: the picture slot pick LAB_098A (CODE+0x15ebc) with LAB_097E's section-8 record and .PIC load, the
         formation LAB_0A69 (CODE+0x18bcc: LAB_0A64 / LAB_0A5C / LAB_09AF), the entry animation LAB_0A89 (CODE+0x18e10) and whole
         frames LAB_0A87 (CODE+0x18df6) = the frame state machine LAB_0A7C (scene build LAB_0A49 with the animator LAB_0A34 and the
         sorted insert LAB_0A41, entry draw LAB_0A54, the cel drawer LAB_0229 CODE+0x35e6, present). The drawing BitMap is hashed at
         every present.
  cel    LAB_0229 (CODE+0x35e6) alone: a few calls with random slots, positions, clips and flags on a random drawing BitMap.

Replaced (OS / timing / I/O only): the 3D view redraw LAB_0554 (CODE+0xa810: logged; the drawing BitMap gets the vector's background
and -15104 the vector's row count, as the redraw would set it), the timer wait CODE+0x257e, the sound player CODE+0xc86 (logged), the
record loader LoadRecord CODE+0x9fc (section 8 served from the vector), the resource path CODE+0xf66 (the name itself), the message
fetch CODE+0x872 (vector text). Synthetic runs also overwrite the DATA tables A4-31744 (10 bytes, the sort-key base by cell) and
A4-31724 (16 bytes, the entry slide offsets) with values stored in the vector; --retail keeps the user's.

Committed vectors hold no retail bytes (synthetic fonts, portraits, text, pictures, section-8 records); retail subsets hold hashes only.
Usage: screen3.py win|scene|cel OUT.json [--n N] [--seed S] [--retail]
"""
import hashlib, json, os, random as pyrandom, struct, sys, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import ScreenEmu, setup, synth_files, retail_files, make_vector, SYLL, FLUSH
from w6 import *  # noqa: F401,F403
from unicorn.m68k_const import UC_M68K_REG_A5

RNG_OFF = 0x1728
SLOT_OFF = [0, 0x1c00, 0x3c00, 0x6c00, 0x8000, 0xe400, 0x14800, 0x1ac00, 0x1c000, 0x1d400]
WIDE = {9, 13, 27, 28, 32, 34, 45, 47, 50, 54}
SPECIAL = [3, 9, 13, 0x14, 0x23, 0x24, 0x28, 0x2e, 0x36, 0x39, 50]
SEC8_OFF, SEC8_SIZE = 0x290b4, 314


def sha(b):
    return hashlib.sha256(b).hexdigest()[:16]


class Emu3(ScreenEmu):
    def __init__(self, files, msgs, sec8=None, bg=0, rows=1):
        super().__init__(files, msgs)
        self.log = []
        self.sec8 = sec8 or {}
        self.bg, self.rows = bg, rows
        install_cfunc(self, 0x257e, lambda e, ap: 0)
        install_cfunc(self, 0xc86, lambda e, ap: self.log.append(['sound', self.r16(ap)]) and 0)
        install_cfunc(self, 0xa810, self._redraw)
        install_cfunc(self, 0x9fc, self._load)
        install_cfunc(self, 0xf66, lambda e, ap: self.r32(ap))
        self.snap = False

    def _load(self, e, ap):
        cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        assert cat == 8, cat
        rec = self.sec8.get(idx, bytes(SEC8_SIZE))
        self.uc.mem_write(dest, rec)
        self.log.append(['sec8', idx])
        return 0

    def _redraw(self, e, ap):
        self.uc.mem_write(self.screen, background(self.bg))
        self.w16(self.a4(-15104), self.rows)
        self.log.append(['redraw'])
        return 0

    def _present(self, e, ap):
        super()._present(e, ap)
        if self.snap:
            self.log.append(['present', self.drawsha(), list(self.rng())])
        return 0

    def drawsha(self):
        return sha(b''.join(bytes(self.uc.mem_read(self.screen + p * 0x2000, 8000)) for p in range(4)))

    def rng(self):
        return [self.r16(self.code(RNG_OFF) + 2 * k) for k in range(3)]

    def set_rng(self, s):
        for k in range(3):
            self.w16(self.code(RNG_OFF) + 2 * k, s[k])


def background(seed):
    """the drawing BitMap the stubbed view redraw leaves: 4 planes 0x2000 apart, 8000 bytes each (the same formula in the TS test)"""
    out = bytearray(4 * 0x2000)
    for p in range(4):
        for i in range(8000):
            out[p * 0x2000 + i] = (i * 7 + p * 13 + seed * 31 + (i // 40) * 3) & 0xff
    return bytes(out)


# ---------------------------------------------------------------------------------------------------------------------------------
# synthetic pictures and section-8 records

def synth_pic(r):
    """a .PIC file: 650-byte directory (25 x 26), then the present tiles (32 bytes each, plane-major rows); colour 15 is transparent"""
    n = r.randrange(1, 7)
    w0, h0 = r.randrange(1, 5), r.randrange(1, 5)
    dirb = bytearray(650)
    data = bytearray()
    for k in range(n):
        w, h = (w0, h0) if r.random() < 0.85 else (r.randrange(1, 5), r.randrange(1, 5))
        mask = bytearray(20)
        bits = [1 if r.random() < 0.75 else 0 for _ in range(w * h)]
        for i, b in enumerate(bits):
            if b: mask[i >> 3] |= 1 << (i & 7)
        struct.pack_into('>I', dirb, k * 26, 650 + len(data))
        dirb[k * 26 + 4] = w; dirb[k * 26 + 5] = h
        dirb[k * 26 + 6:k * 26 + 26] = mask
        for b in bits:
            if not b: continue
            tile = bytearray(32)
            for y in range(8):
                for x in range(8):
                    v = 15 if r.random() < 0.3 else r.randrange(15)
                    for p in range(4):
                        if (v >> p) & 1: tile[p * 8 + y] |= 0x80 >> x
            data += tile
    return bytes(dirb + data), n


def synth_sec8(r, ncel, flen):
    b = bytearray(SEC8_SIZE)
    struct.pack_into('>I', b, 4, flen if r.random() < 0.9 else r.randrange(flen // 2, flen + 64))
    for k in range(50): b[8 + k] = r.randrange(0, 70)
    for k in range(26): b[58 + k] = r.randrange(0, 60)
    parts = r.randrange(1, 5)
    b[312] = parts
    nseq = r.randrange(1, 9)
    for k in range(parts):
        b[84 + k] = r.randrange(0, nseq)
        b[94 + k] = r.randrange(0, nseq - b[84 + k] + 1)
    nfr = r.randrange(1, 30)
    for s in range(10):
        b[104 + s] = r.randrange(0, nfr)
        b[114 + s] = r.randrange(1, 4) if r.random() < 0.9 else 0
    for f in range(40):
        b[124 + 4 * f] = r.randrange(0, ncel + 1) if r.random() < 0.15 else r.randrange(1, ncel + 1)
        b[125 + 4 * f] = r.randrange(0, 4)
        b[126 + 4 * f] = r.randrange(0, 4)
        b[127 + 4 * f] = 0 if r.random() < 0.3 else r.randrange(1, 40)
    for k in range(20): b[284 + k] = r.randrange(-8, 9) & 0xff
    b[306] = 0 if r.random() < 0.25 else r.randrange(1, ncel + 1)
    b[308] = r.choice([0, 0, 1])
    b[309] = r.choice([0, 0, 0, 0xff, r.randrange(1, 250)])
    b[310] = r.randrange(0, 9); b[311] = r.randrange(0, 9)
    return bytes(b)


def synth_pool(r):
    pics, sec8 = {}, {}
    for p in SPECIAL:
        f, n = synth_pic(r)
        pics[p] = f
        sec8[p] = synth_sec8(r, n, len(f))
    return pics, sec8


def retail_pool():
    sc = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()
    pics, sec8 = {}, {}
    for p in range(59):
        path = None
        for real in os.listdir(DATA):
            if real.lower() == f'mon{p:02d}.pic': path = os.path.join(DATA, real)
        if not path: continue
        pics[p] = open(path, 'rb').read()
        sec8[p] = sc[SEC8_OFF + p * SEC8_SIZE:SEC8_OFF + (p + 1) * SEC8_SIZE]
    return pics, sec8


# ---------------------------------------------------------------------------------------------------------------------------------
# group structs (as LAB_0AB5 allocates them: 7 x 0x1a0 member arrays + trailer, 7 x 0xde monster records)

def alloc_groups(e):
    mem = [e.alloc(0x1a0) for _ in range(7)]
    rec = [e.alloc(0xde) for _ in range(7)]
    for g in range(7):
        e.w32(e.a4(-15266) + 4 * g, mem[g]); e.w32(e.a4(-15294) + 4 * g, rec[g])
    return mem, rec


def synth_groups(r, retail_pics=None):
    n = r.choice([1, 1, 2, 2, 3, 3, 3, 4])
    G = []
    for g in range(n):
        cnt = r.choice([1, 1, 2, 3, 4, 5, 6, 9])
        G.append({'count': cnt, 'flag': r.randrange(2),
                  'names': [''.join(r.choice(SYLL[:-1]) for _ in range(r.randrange(1, 16))) for _ in range(4)],
                  'pic': r.choice(retail_pics if retail_pics else SPECIAL),
                  'members': [{'state': r.choice([0, 0, 0, 0, 1, 2, 3]), 'b16': r.choice([0, 0, 0, 0, 1]), 'b17': r.choice([0, 0, 0, 0, 2]),
                               'hp': r.randrange(0, 40)} for _ in range(cnt)]})
    return G


def write_groups(e, mem, rec, G):
    e.w16(e.a4(-15140), len(G))
    for gi, g in enumerate(G):
        k = gi + 1
        for i, s in enumerate(g['names']):
            e.uc.mem_write(rec[k] + 16 * i, s.encode('latin1')[:15].ljust(16, b'\0'))
        rb = bytearray(e.uc.mem_read(rec[k], 0xde))
        e.w8(rec[k] + 210, g.get('snd', 0))
        e.w8(mem[k] + 410, 1); e.w8(mem[k] + 412, g['flag']); e.w8(mem[k] + 413, g['count'])
        for i, m in enumerate(g['members']):
            a = mem[k] + 44 * i
            e.w16(a + 2, m['hp']); e.w8(a + 34, m['state']); e.w8(a + 16, m['b16']); e.w8(a + 17, m['b17']); e.w8(a + 42, 0xff)


# ---------------------------------------------------------------------------------------------------------------------------------

def run_win(v, files):
    e = setup(v, files, Emu3)
    e.call(FLUSH)
    mem, rec = alloc_groups(e)
    write_groups(e, mem, rec, v['groups'])
    if v.get('allies'):
        a = v['allies']
        for i, s in enumerate(a['names']):
            e.uc.mem_write(rec[6] + 16 * i, s.encode('latin1')[:15].ljust(16, b'\0'))
        e.w8(mem[6] + 412, a['flag']); e.w8(mem[6] + 413, a['count'])
        for i, m in enumerate(a['members']):
            x = mem[6] + 44 * i
            e.w8(x + 34, m['state']); e.w8(x + 16, m['b16']); e.w8(x + 17, m['b17'])
    out = {}
    e.run_range(0x1944a, 0x194c6); e.call(FLUSH); out['open'] = sha(e.picture())
    e.run_range(0x1ea22, 0x1ea74); e.call(FLUSH); out['round'] = sha(e.picture())
    if v.get('allies'):
        e.run_range(0x1ea7e, 0x1eae0); e.call(FLUSH); out['shrunk'] = sha(e.picture())
        e.run_range(0x1eaf0, 0x1eb36); e.call(FLUSH); out['restored'] = sha(e.picture())
    e.run_range(0x1eb48, 0x1eb80); e.run_range(0x1eb84, 0x1eb98); e.call(FLUSH); out['ended'] = sha(e.picture())
    e.run_range(0x18fce, 0x1907a); e.call(FLUSH); out['closed'] = sha(e.picture())
    out['able'] = [e.r8(mem[k] + 414) for k in range(1, len(v['groups']) + 1)]
    if v.get('allies'): out['ableAllies'] = e.r8(mem[6] + 414)
    return out


def scene_setup(v, files, pics, sec8):
    f = dict(files)
    for p, b in pics.items():
        f[f'mon{p:02d}.pic'] = b
    e = setup(v, f, Emu3)
    e.sec8 = sec8; e.bg = v['bg']; e.rows = v['rows']
    e.call(FLUSH)
    if v.get('tables'):
        e.uc.mem_write(e.a4(-31744), bytes(v['tables'][:10]))
        e.uc.mem_write(e.a4(-31724), bytes(v['tables'][10:26]))
    mem, rec = alloc_groups(e)
    for k in range(12):                                   # LAB_0AB5: the scene list, 12 x 24 bytes, key 0xff
        a = e.alloc(24); e.w32(e.a4(-15238) + 4 * k, a); e.w8(a + 20, 0xff)
    e.uc.mem_write(e.a4(-15096), bytes(v['slots']))      # the slot cache's picture numbers (10 bytes) left from before
    e.uc.mem_write(e.a4(-15086), bytes(v['slotFlags']))
    for k in range(3): e.w8(e.a4(-15086) + 4 + k, 0)
    for k in range(10): e.w8(e.a4(-15124) + k, 0); e.w8(e.a4(-15114) + k, 0)
    e.uc.mem_write(e.a4(-15160), bytes(20))
    e.uc.mem_write(e.a4(-11936), bytes(v['anim']))
    e.uc.mem_write(e.a4(-10860), bytes(20))
    e.w16(e.a4(-10840), v['f10840']); e.w16(e.a4(-10862), 0); e.w16(e.a4(-15104), v['rows'])
    # DATA-hunk words read before the code writes them: set from the vector so the TS side needs no Bane bytes
    e.w16(e.a4(-11736), v['toggle0']); e.w16(e.a4(-15132), 0); e.w16(e.a4(-15190), 0)
    write_groups(e, mem, rec, v['groups'])
    e.w32(e.a4(-15290), rec[1])
    e.set_rng(v['rng'])
    return e, mem, rec


def scene_state(e, mem, ngroups):
    A = lambda d, n: bytes(e.uc.mem_read(e.a4(d), n)).hex()
    ents = [bytes(e.uc.mem_read(e.r32(e.a4(-15238) + 4 * k), 24)).hex() for k in range(12)]
    return {'grid': A(-15160, 20), 'jx': A(-15124, 10), 'jy': A(-15114, 10), 'placed': A(-10860, 20), 'anim': A(-11936, 200),
            'slots': A(-15096, 10), 'slotFlags': A(-15086, 10), 'count': e.r16(e.a4(-15190)), 'phase': e.r16(e.a4(-15132)),
            'toggle': e.r16(e.a4(-11736)), 'entries': ents,
            'cells': [[e.r8(mem[k] + 44 * i + 42) for i in range(e.r8(mem[k] + 413))] for k in range(1, ngroups + 1)],
            'slotOf': [e.r8(mem[k] + 411) for k in range(1, ngroups + 1)], 'rng': e.rng()}


def run_scene(v, files, pics, sec8):
    e, mem, rec = scene_setup(v, files, pics, sec8)
    for gi, g in enumerate(v['groups']):
        s = e.call(0x15ebc, [g['pic']]) & 0xffff
        e.w8(mem[gi + 1] + 411, s)
    pick = scene_state(e, mem, len(v['groups']))
    if 0xff in pick['slotOf'][:3]:
        return None                                       # a placed group without a picture slot (the game would draw from slot 255): not generated
    e.call(0x18bcc)                                       # LAB_0A69
    placed = scene_state(e, mem, len(v['groups']))
    e.snap = True
    e.log = []
    if v['entry'] is not None:
        e.call(0x18e10, [v['entry']])                     # LAB_0A89
    for _ in range(v['frames']):
        e.call(0x18df6)                                   # LAB_0A87
    return {'pick': pick, 'placed': placed, 'log': e.log, 'end': scene_state(e, mem, len(v['groups']))}


def run_cel(v, files, pics, sec8):
    e = setup(v, files, Emu3)
    e.uc.mem_write(e.screen, background(v['bg']))
    base = e.r32(e.code(0x16f0))
    for slot, p in v['load']:
        e.uc.mem_write(base + SLOT_OFF[slot], pics[p])
    res = []
    for c in v['calls']:
        ptr = e.alloc(32)
        e.uc.mem_write(ptr, bytes(c['cels']) + b'\0')
        e.call(0x35e6, [c['slot'], c['x'], c['y'], c['c0'], c['c1'], c['flags'], 0, (ptr, 4)])
        res.append(e.drawsha())
    return {'shas': res}


def make(kind, r, retail, pool):
    v = make_vector(r, retail)
    pics, sec8 = pool
    if kind == 'win':
        v['explore'] = True                               # the combat code begins and ends the exploration command window -18474
        v['groups'] = synth_groups(r)
        v['msgs'].update({'3503': ''.join(r.choice(SYLL) for _ in range(r.randrange(0, 18))),
                          '3516': ''.join(r.choice(SYLL) for _ in range(r.randrange(0, 18)))})
        if r.random() < 0.4:
            a = synth_groups(r)[0]
            v['allies'] = {k: a[k] for k in ('count', 'flag', 'names', 'members')}
        return v
    picks = list(pics)
    v['tables'] = None if retail else [r.randrange(0, 40) for _ in range(10)] + [r.randrange(0, 30) for _ in range(16)]
    if kind == 'scene':
        v['groups'] = synth_groups(r, picks)
        for g in v['groups']: g['snd'] = r.choice([0, 0, 3])
        v.update(bg=r.randrange(1000), rows=r.choice([0, 1, 1]), slots=[r.choice([0xff, r.choice(picks)]) for _ in range(10)],
                 slotFlags=[r.randrange(2) for _ in range(10)], anim=[r.randrange(256) for _ in range(200)], f10840=r.choice([0, 1]),
                 rng=[r.randrange(1, 30000) for _ in range(3)], entry=r.choice([None, 0, 0, 1, 2, 3]), frames=r.randrange(1, 4),
                 toggle0=r.randrange(2))
    else:
        load = [[s, r.choice(picks)] for s in (4, 5, 6)]
        v['load'] = load
        v['bg'] = r.randrange(1000)
        calls = []
        for _ in range(r.randrange(1, 5)):
            slot, p = r.choice(load)
            ncel = sum(1 for k in range(25) if struct.unpack_from('>I', pics[p], k * 26)[0])
            ncel = max(1, ncel)
            cels = [r.randrange(1, ncel + 1) for _ in range(r.choice([1, 1, 2, 3]))]
            calls.append({'slot': slot, 'x': r.choice([0, r.randrange(0, 320), r.randrange(60, 260)]), 'y': r.randrange(0, 150),
                          'c0': r.choice([0, 72, r.randrange(0, 200)]), 'c1': r.choice([248, 320, r.randrange(60, 320)]),
                          'flags': r.randrange(4), 'cels': cels})
        v['calls'] = calls
    return v


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['win', 'scene', 'cel']); ap.add_argument('out')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    msgs_all = {}
    if a.retail:
        files = retail_files()
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
        pool = retail_pool()
    else:
        files = synth_files(r)
        pool = synth_pool(r)
    V = []
    k = 0
    while len(V) < a.n:
        v = make(a.kind, r, a.retail, pool)
        if a.retail:
            v['msgs'] = {str(i): msgs_all.get(str(i), '') for i in (0x514, 0x515, 0x516, 0x517, 0xdaf, 0xdbc, 0x7e9)}
        res = run_win(v, files) if a.kind == 'win' else run_scene(v, files, *pool) if a.kind == 'scene' else run_cel(v, files, *pool)
        if res is None:
            continue
        k += 1
        out = dict(v, **res)
        if a.retail:
            del out['msgs']
            if a.kind == 'scene':                         # states hold numbers from the user's section-8 records: hashes only
                for key in ('pick', 'placed', 'end'):
                    out[key] = sha(json.dumps(out[key], separators=(',', ':')).encode())
        V.append(out)
        print(k, json.dumps(res)[:120], file=sys.stderr)
    head = {'retail': a.retail, 'kind': a.kind}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
        head['pics'] = {str(p): base64.b64encode(b).decode() for p, b in pool[0].items()}
        head['sec8'] = {str(p): b.hex() for p, b in pool[1].items()}
    json.dump(dict(head, vectors=V), open(a.out, 'w'))


if __name__ == '__main__':
    main()
