"""Wizardry 6 (Amiga) pass-33 oracle: the game's save LAB_0870 (CODE+0x13212) and the reader of a saved or new game LAB_039E (CODE+0x6e22), game-rules
section 38.

Both routines run whole under Unicorn on the party menu's screen (partymenu.py's set-up: windows, fonts, picture, portraits). The disk is held in
memory: open / seek / read / write / close are the only file calls replaced. Also replaced: the disk-change prompt LAB_0093 (logged; disk handling is
not ported), timer waits, the sound player (logged), and nothing else. The question before entering the dungeon (LAB_0397, in the caller LAB_03CD) is
not part of either routine and is never run.

The 16 level records are far too big for a vector: both sides build them from a seed (`block`, the same generator in savegame.test.ts). Every other
input is synthetic in committed vectors; --retail takes the user's level records, fonts, portraits, text and pictures (hashes only, generated/).

A `save` vector: the game state -> the file LAB_0870 writes (hash) and the memory it changes. A `load` vector: a file built from seeds (flag 1: a
saved game; flag 0: a new game; some cut short, some missing) -> LAB_039E's return, the memory and the display after its last flush.

Usage: savegame.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import hashlib, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import partymenu as PM
from screen import FLUSH, REC, NREC
from w6 import *  # noqa: F401,F403
from emu import install_cfunc
from combat4 import c_off

HDR, HDR_LEN, SEC2, SEC3, LEVELS, FILE_LEVELS = -30310, 414, 1346, 1740, 14, 16
WORDS = [-18340, -18338, -18336, -18334, -18332, -18330, -18328, -18326, -18324, -18322, -18320, -18318, -18316, -18314]
LONGS = [-18302, -18298, -18294]
EFFECTS, NEFFECTS = -18138, 12
SAVE_TEXT = [0x8d1, 0x8d2, 0x8d3, 0x4bc, 0x4bd]


def sha(b): return hashlib.sha256(bytes(b)).hexdigest()[:16]


def block(seed, n):
    out, x = bytearray(n), (seed * 2654435761 + 12345) & 0xffffffff
    for i in range(n):
        x = (x * 1103515245 + 12345) & 0xffffffff
        out[i] = (x >> 16) & 0xff
    return bytes(out)


def header(seed, v):
    """the 414-byte block: seeded, with the four 20-byte path strings (A4-29982.., offset 328) and the six configuration bytes (offset 408)"""
    b = bytearray(block(seed, HDR_LEN))
    for k, s in enumerate(v['paths']):
        b[328 + 20 * k:348 + 20 * k] = s.encode('latin1').ljust(20, b'\0')
    b[408:414] = bytes(v['config'])
    return bytes(b)


def level_blocks(v, retail):
    if retail:
        sc = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()
        return ([sc[0x9408 + SEC2 * l:0x9408 + SEC2 * (l + 1)] for l in range(LEVELS)],
                [sc[0xe828 + SEC3 * l:0xe828 + SEC3 * (l + 1)] for l in range(LEVELS)])
    s = v['seed']
    return [block(s + 2 * l, SEC2) for l in range(LEVELS)], [block(s + 2 * l + 1, SEC3) for l in range(LEVELS)]


def file_image(v, retail):
    """the file a load vector reads"""
    f = v['file']
    s = f['seed']
    out = bytearray(header(s, f))
    for l in range(FILE_LEVELS):
        out += block(s + 100 + 2 * l, SEC2) + block(s + 101 + 2 * l, SEC3)
    p = bytearray(66)
    for k in range(14):
        struct.pack_into('>H', p, 2 * k, f['words'][k])
    for k in range(3):
        struct.pack_into('>I', p, 28 + 4 * k, f['longs'][k])
    for k in range(NEFFECTS):
        struct.pack_into('>H', p, 40 + 2 * k, f['effects'][k])
    struct.pack_into('>H', p, 64, f['count'])
    out += p
    for rec in f['records']:
        out += bytes.fromhex(rec)
    return bytes(out[:f['cut']] if f['cut'] is not None else out)


class Emu(PM.Emu):
    disk = None

    def _open(self, e, ap):
        p = self.r32(ap); name = b''
        while self.r8(p):
            name += bytes([self.r8(p)]); p += 1
        base = name.decode('latin1').split(':')[-1].split('/')[-1].lower()
        if base not in ('savegame.dbs', 'newgame.dbs'):
            return super()._open(e, ap)
        self.opened = base
        if self.r16(ap + 4) == 0x301:
            if self.disk is None: self.disk = bytearray()
        elif self.disk is None:
            return 0xffff
        self.fds[99] = (None, 0)
        self.pos = 0
        return 99

    def _seek(self, e, ap):
        if self.r16(ap) != 99: return super()._seek(e, ap)
        assert self.r16(ap + 6) == 0
        self.pos = self.r32(ap + 2)
        return self.pos

    def _read(self, e, ap):
        if self.r16(ap) != 99: return super()._read(e, ap)
        buf, n = self.r32(ap + 2), self.r16(ap + 6)
        chunk = bytes(self.disk[self.pos:self.pos + n])
        if chunk: self.uc.mem_write(buf, chunk)
        self.pos += len(chunk)
        return len(chunk)


def build(v, retail):
    msgs = v.get('msgs')
    if retail:
        all_ = json.load(open(PM.MESSAGES))['messages']
        msgs = {str(k): all_[str(k)] for k in PM.MENU_IDS + SAVE_TEXT if str(k) in all_}
    real = PM.Emu
    PM.Emu = lambda files, _m, vv, rr: Emu(files, msgs, vv, rr)
    try:
        e = PM.setup(v, retail)
    finally:
        PM.Emu = real
    e.opened = None
    install_cfunc(e, 0x5564a, _write)                               # write(fd, buf, n)
    install_cfunc(e, c_off('LAB_0093'), lambda e_, ap: e_.log.append(['disk']) and 0)
    install_cfunc(e, 0xb58, lambda e_, ap: 0)
    install_cfunc(e, c_off('LAB_0784'), lambda e_, ap: 0)
    # the window the save shows again (LAB_03C7's command window), with the party menu's picture around it
    w = e.call(e.r32(e.a4(-32748) + 2) - CODE_BASE, [0x14, 0x13, 0x14, 5, 8, 0xffff, 0, 0])
    e.w32(e.a4(-18474), w)
    e.call(c_off('LAB_0364'), [8, 4])
    e.call(c_off('LAB_036E'), [])
    for i in range(len(v['party'])):
        e.call(0x77da, [i])
    e.call(FLUSH)
    for d, x in ((-29892, SEC2), (-29890, SEC3), (-29872, FILE_LEVELS)):
        e.w16(e.a4(d), x)
    two, three = level_blocks(v, retail)
    e.cache = []
    for l in range(LEVELS):
        a, b = e.alloc(SEC2), e.alloc(SEC3)
        e.uc.mem_write(a, two[l]); e.uc.mem_write(b, three[l])
        e.w32(e.a4(-18454) + 4 * l, a); e.w32(e.a4(-18398) + 4 * l, b)
        e.cache.append((a, b))
    s = v['state']
    live = (e.alloc(SEC2), e.alloc(SEC3))
    lv = s['words'][0]
    e.uc.mem_write(live[0], block(v['seed'] + 900, SEC2)); e.uc.mem_write(live[1], block(v['seed'] + 901, SEC3))
    e.w32(e.a4(-18462), live[0]); e.w32(e.a4(-18458), live[1])
    e.uc.mem_write(e.a4(HDR), header(v['seed'] + 500, v))
    e.uc.mem_write(e.a4(-18290), block(v['seed'] + 902, 160))
    for d, x in zip(WORDS, s['words']): e.w16(e.a4(d), x)
    for d, x in zip(LONGS, s['longs']): e.w32(e.a4(d), x)
    for k, x in enumerate(s['effects']): e.w16(e.a4(EFFECTS) + 2 * k, x)
    e.w16(e.a4(-18602), 0x1234); e.w16(e.a4(-18604), 3); e.w16(e.a4(-29830), 1)
    return e


def _write(e, ap):
    buf, n = e.r32(ap + 2), e.r16(ap + 6)
    data = bytes(e.uc.mem_read(buf, n))
    e.disk[e.pos:e.pos + n] = data
    e.pos += n
    return n


def outcome(e, v):
    n = e.r16(e.a4(-15306))
    u = lambda a, k: bytes(e.uc.mem_read(a, k))
    return {'count': n, 'list': [e.r16(e.a4(-15330) + 2 * i) for i in range(n)], 'pos': [e.r16(e.a4(-15318) + 2 * i) for i in range(n)],
            'party': [sha(u(e.a4(REC) + i * NREC, NREC)) for i in range(n)],
            'hdr': sha(u(e.a4(HDR), HDR_LEN)), 'trans': sha(u(e.a4(-18290), 160)),
            'levels': sha(b''.join(u(a, SEC2) + u(b, SEC3) for a, b in e.cache)),
            'words': [e.r16(e.a4(d)) for d in WORDS], 'longs': [e.r32(e.a4(d)) for d in LONGS],
            'effects': [e.r16(e.a4(EFFECTS) + 2 * k) for k in range(NEFFECTS)],
            'delay': e.r16(e.a4(-18602)), 'log': [x for x in e.log if x[0] != 'sound'], 'sounds': [x[1] for x in e.log if x[0] == 'sound']}


def path_string(r):
    return r.choice(['', '', 'DF0:', 'DH0:x/', 'QQ:' + 'Z' * r.randrange(0, 8) + '/', 'work/'])


def state_of(r):
    return {'words': [r.randrange(LEVELS)] + [r.choice([0, 1, r.getrandbits(8), r.getrandbits(16)]) for _ in range(13)],
            'longs': [r.getrandbits(32) for _ in range(3)], 'effects': [r.choice([0, 0, r.getrandbits(8), r.getrandbits(16)]) for _ in range(NEFFECTS)]}


def make_vector(r, retail):
    v = PM.make_vector(r, retail)
    v['seed'] = r.randrange(1, 1 << 30)
    v['paths'] = [path_string(r) for _ in range(4)]
    v['config'] = [r.randrange(6), r.randrange(256), r.choice([0, 1]), r.randrange(3), r.randrange(2), r.randrange(3)]
    v['state'] = state_of(r)
    if not retail:
        for k in SAVE_TEXT:
            v['msgs'][str(k)] = PM.synth_text(r, 3, 30)
    return v


def run_save(v, retail):
    e = build(v, retail)
    e.disk = None
    e.log = []
    ret = e.call(c_off('LAB_0870'), []) & 0xffff
    e.call(FLUSH)
    out = outcome(e, v)
    out.update(ret=ret, pic=sha(e.picture()), file=sha(e.disk), size=len(e.disk), name=e.opened)
    v['out'] = out
    return v


def run_load(v, r, retail):
    flag = r.choice([1, 1, 1, 0])
    f = {'seed': r.randrange(1, 1 << 30), 'paths': [path_string(r) for _ in range(4)],
         'config': [r.randrange(6), r.randrange(256), r.choice([0, 1]), r.randrange(3), r.randrange(2), r.randrange(3)],
         'count': r.choice([1, 2, 3, 4, 5, 6, 6]) if flag else 0, **state_of(r)}
    f['records'] = [PM.roster_record(r).hex() for _ in range(f['count'])]
    size = HDR_LEN + FILE_LEVELS * (SEC2 + SEC3) + 66 + f['count'] * NREC
    cut = None
    k = r.random()
    if k < 0.25:
        lv = r.randrange(FILE_LEVELS)
        cut = r.choice([0, 1, HDR_LEN - 1, HDR_LEN, HDR_LEN + lv * (SEC2 + SEC3), HDR_LEN + lv * (SEC2 + SEC3) + SEC2, HDR_LEN + FILE_LEVELS * (SEC2 + SEC3),
                        size - f['count'] * NREC, size - NREC, size - 1])
    f['cut'] = cut
    v['file'] = f
    v['flag'] = flag
    v['missing'] = r.random() < 0.08
    if flag == 0:
        v['state']['words'][0] = r.randrange(LEVELS)
    e = build(v, retail)
    e.disk = None if v['missing'] else bytearray(file_image(v, retail))
    e.log = []
    ret = e.call(c_off('LAB_039E'), [flag], max_insn=900_000_000) & 0xffff
    e.call(FLUSH)
    out = outcome(e, v)
    out.update(ret=ret, pic=sha(e.picture()), name=e.opened)
    v['out'] = out
    return v


def features(v):
    o = v['out']
    f = {'ret%d' % o['ret'], 'n%d' % o['count'], str(o['log']), 'sz%d' % len(o['sounds'])}
    if 'flag' in v:
        f |= {'flag%d' % v['flag'], 'miss%d' % v['missing'], 'cut%s' % v['file']['cut']}
    else:
        f |= {'drive%d' % v['config'][2], 'p%d' % bool(v['paths'][0])}
    return f


def pick(V, n):
    chosen, have, pool = [], set(), list(V)
    while len(chosen) < n and pool:
        best = max(pool, key=lambda v: len(features(v) - have))
        chosen.append(best); have |= features(best); pool.remove(best)
    return chosen


def main():
    a = sys.argv[1:]
    opt = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    n, seed, keep = opt('--n', 40), opt('--seed', 1), opt('--keep', 0)
    retail = '--retail' in a
    res = {'retail': retail, 'save': [], 'load': []}
    if not retail:
        PM.SHARED.update(PM.synth_files(pyrandom.Random(seed)))
        import base64
        res['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(PM.SHARED.items())}
    for kind, run in (('save', lambda v, r: run_save(v, retail)), ('load', lambda v, r: run_load(v, r, retail))):
        for k in range(n):
            r = pyrandom.Random(seed * 100003 + k + (0 if kind == 'save' else 50000))
            res[kind].append(run(make_vector(r, retail), r))
        total = len(res[kind])
        if keep: res[kind] = pick(res[kind], keep)
        print(kind, total, 'run', len(res[kind]), 'kept')
    json.dump(res, open(a[0], 'w'), separators=(',', ':'))


if __name__ == '__main__':
    main()
