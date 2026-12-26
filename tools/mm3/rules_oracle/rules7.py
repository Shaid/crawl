"""Walking and the indoor view: vectors for tools/mm3/walk.ts and view.ts from the retail executable under Unicorn.

  rules7.py view|walk|cross|blocks|startsq OUT.json --n N      made-up maps and party state
  rules7.py subset IN.json OUT.json.gz --n N
  rules7.py retailview OUT.json                                 the user's maps: hashes only (generated/, never committed)

Every global the routines read is made up except the program's own constant tables."""
import gzip, hashlib, json, random, struct, sys
from unicorn.m68k_const import *
from emu import *
from emu import A4V
from harness import Rec

MAZE, BLOCK = -0xde, 0x340
SHEETS = (0xc6a, 0xc6e, 0xc72, 0xc76, 0xc86)

def jt(e, d):
    a = e.g(d)
    assert e.r16(a) == 0x4ef9, hex(d)
    return e.r32(a + 2)

def made_up_maps(e, rnd, ids=None, style=None):
    """four blocks of random walls; `style` picks how open the maze is"""
    style = rnd.choice(('open', 'mixed', 'solid', 'sparse')) if style is None else style
    pick = {'open': lambda: 0, 'mixed': lambda: rnd.choice((0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 13)),
            'solid': lambda: rnd.randrange(1, 16), 'sparse': lambda: rnd.choice((0,) * 9 + (1, 2, 3, 4, 5, 6, 7))}[style]
    ids = ids or rnd.sample(range(1, 0x60), 4)
    for b in range(4):
        base = e.g(MAZE + b * BLOCK)
        for y in range(16):
            for x in range(16):
                e.w16(base + y * 32 + x * 2, pick() << 12 | pick() << 8 | pick() << 4 | pick())
        for i in range(256):
            e.w8(base + 0x200 + i, rnd.choice((0, 0, 0, 8, rnd.randrange(256))))
        for i in range(0x300, BLOCK):
            e.w8(base + i, rnd.randrange(256) if rnd.random() < .3 else 0)
        e.w8(base + 0x308, rnd.choice((ids[2], ids[2], 0)))
        e.w8(base + 0x309, rnd.choice((ids[1], ids[1], 0)))
    for i in range(4):
        e.w8(e.g(-0x3f2f) + i, ids[i] if rnd.random() < .9 else 0)
    return ids

def made_up_pose(e, rnd, out):
    e.w8(e.g(0xdb9), rnd.randrange(4))
    e.w8(e.g(-0x1667), rnd.randrange(16))
    e.w8(e.g(-0x1666), rnd.randrange(16))
    e.w8(e.g(-0x1668), rnd.randrange(4))
    e.w8(e.g(-0x3305), out)

# ── the view ────────────────────────────────────────────────────────────────
VIEW_STUBS = {'3bc': -0x7fe6, 'sprintf': -0x7c98, 'cue': -0x7e4e, 'mview': -0x7e48, 'free': -0x7ec6, 'load': -0x7f5c,
              'blit': -0x7f32, 'f86a8': -0x7ea2, 'f94cc': -0x7e54, 'keys': -0x7d28, 'events': -0x7b86, 'bounds': -0x7b26,
              'groups': -0x7bb6, 'views': -0x7bae, 'near': -0x7a8e, 'far': -0x7a86}

def view_emu():
    e = Emu()
    for name, d in VIEW_STUBS.items():
        at = jt(e, d)
        if name in ('near', 'far'):   # the object layers inside the wall builder: empty here, they hand the list pointer back
            e.stub(at, name, fn=lambda e2, sp: e2.r32(sp), nargs=0, quiet=True)
        else:
            e.stub(at, name, nargs=0, quiet=True)
    return e

def view_setup(rnd):
    def setup(e):
        made_up_maps(e, rnd)
        made_up_pose(e, rnd, 0)
        for d in SHEETS: e.w32(e.g(d), 0x00AA0000 + d)
        for d in (-0x332b, -0x332a, -0x3329): e.w8(e.g(d), rnd.randrange(18))
        e.w8(e.g(-0x3303), rnd.randrange(3))
        e.w8(e.g(-0x32e1), rnd.randrange(2))
        e.w16(e.g(-0x1324), rnd.choice((0, 1, 5)))
        e.w8(e.g(0x21fb), 0)
        e.w8(e.g(0x1f72), 0); e.w8(e.g(0x3344), 0); e.w8(e.g(0x1f73), 0)
        for i in range(8): e.w8(e.g(0x21e8) + i, 0)
        e.w32(e.g(0xdca), 0)
        e.w8(e.g(-0x104a), rnd.choice((0, 1, 2)))
    return setup

# only what the port models is compared; the rest of the composer's writes belong to the display and monster code
def view_part(addr):
    d = addr - A4V
    return 0x6fde <= d <= 0x709a or 0x21fb <= d <= 0x2900 or d in (0xd3e, -0x1324, -0x1323, -0x332b, -0x332a, -0x3329, -0x3303) or 0x333a <= d < 0x3342

def gen_view(rnd, n):
    e = view_emu(); r = Rec(e)
    out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        v = r.run(e.ov(4, 0), setup=view_setup(rnd))
        v['wpre'] = {k: x for k, x in v['wpre'].items() if view_part(int(k))}
        v['fin'] = {k: x for k, x in v['fin'].items() if view_part(int(k))}
        v['init'] = {k: x for k, x in v['init'].items() if not 0x333a <= int(k) - A4V < 0x3342}
        del v['wset'], v['calls'], v['ret']
        out.append(v)
    return out

# ── walking ─────────────────────────────────────────────────────────────────
KEYS = (0x20, 0xf0, 0xf1, 0xf2, 0xf2, 0xf2, 0xf2, 0xf3, 0xf4, 0xf5)

def walk_emu():
    e = Emu()
    e.script = {}
    scripted = lambda name: (lambda e2, sp: e2.script[name])
    e.stub(e.ov(4, 0x108ec), 'tick', nargs=0)
    e.stub(jt(e, -0x7e4e), 'sound', nargs=1)
    e.stub(e.ov(4, 0x102b6), 'skill', fn=scripted('skill'), nargs=1)
    e.stub(e.ov(4, 0xc222), 'pick', fn=scripted('pick'), nargs=0)
    e.stub(jt(e, -0x7b0e), 'thievery', fn=scripted('thievery'), nargs=0)
    e.stub(e.ov(4, 0xed8e), 'trap', nargs=3)
    e.stub(jt(e, -0x7d64), 'level', fn=scripted('level'), nargs=0)
    e.stub(jt(e, -0x7de8), 'message', nargs=0)
    for name, d in (('compass', None), ('mview', -0x7e48), ('pics', -0x7e3c), ('free', -0x7ec6), ('load', -0x7f5c),
                    ('sprintf', -0x7c98), ('text', -0x7f62), ('cutpic', -0x7a5e), ('wait', -0x7fda)):
        e.stub(e.ov(4, 0x8046) if d is None else jt(e, d), name, nargs=0)
    return e

def walk_setup(rnd, key, out, meta):
    def setup(e):
        made_up_maps(e, rnd, style=None)
        made_up_pose(e, rnd, out)
        e.w8(e.g(-0x1672), rnd.choice((1, 6, 8)))
        e.w8(e.g(-0x165d), rnd.choice((0, 0, 0, 1)))
        e.w8(e.g(-0x32e0), rnd.choice((0, 0, 3)))
        e.w8(e.g(-0x32d8), rnd.randrange(2)); e.w8(e.g(-0x3399), rnd.randrange(2))
        e.w8(e.g(0x241), 0x16 if rnd.random() < .12 else rnd.randrange(0x16))
        if e.r8(e.g(0x241)) == 0x16:
            e.w8(e.g(-0x1666), rnd.randrange(22))
            e.w8(e.g(-0x33a2), rnd.randrange(2)); e.w8(e.g(-0x33a1), rnd.randrange(2))
            empty = rnd.random() < .5
            for i in range(146):
                e.w16(e.g(0xdee) + i * 2, 0x80 if empty else rnd.choice((0x80, 3)))
                e.w16(e.g(0xf42) + i * 2, 0x80 if empty else rnd.choice((0x80, 5)))
        who = rnd.randrange(8)
        meta.update(key=key, skill=rnd.randrange(2), pick=rnd.choice((who, who, who, 0xffff)),
                    thievery=rnd.randrange(0, 60), level=rnd.randrange(1, 40), seed=rnd.getrandbits(32))
        e.script = dict(meta)
        e.w32(e.g(SEED), meta['seed'])
        for i in range(8): e.w32(e.g(-0xc78) + i * 0x130 + 0x12c, rnd.getrandbits(24))
    return setup

STACK_FRAME = 0x5e0000
SEED = -0x2104   # the C runtime's RNG state (rules.ts)

def gen_walk(rnd, n):
    e = walk_emu(); r = Rec(e)
    out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        key = rnd.choice(KEYS); outdoors = int(rnd.random() < .35); meta = {}
        v = r.run(e.ov(4, 0x72ae), setup=walk_setup(rnd, key, outdoors, meta),
                  regs={'D4': key, 'A5': STACK_FRAME}, stops=(e.ov(4, 0x7d2e),))
        keep = ('tick', 'sound', 'skill', 'pick', 'thievery', 'trap', 'level', 'message')
        v['calls'] = [[n_, a] for n_, a in v['calls'] if n_ in keep]
        del v['ret']; v.pop('stop', None)
        v['meta'] = meta
        out.append(v)
    return out

# ── edges, blocks, start square ─────────────────────────────────────────────
def maze_record(seed, map_id):
    rnd = random.Random(seed * 1000 + map_id)
    b = bytearray(rnd.randrange(256) for _ in range(BLOCK))
    for i in (0x308, 0x309, 0x30a, 0x30b): b[i] = rnd.choice((0, rnd.randrange(1, 0x60), rnd.choice((0x2e, 0x2f))))
    for i in range(0x300, 0x308): b[i] = rnd.randrange(3)
    b[0x313] = rnd.choice((0, rnd.randrange(256)))
    return bytes(b)

def block_emu():
    e = Emu()
    e.script = {}
    buf = e.alloc(BLOCK)
    def load(e2, sp):
        # the file name was built by sprintf, stubbed below: the map id is its third argument
        e2.uc.mem_write(buf, maze_record(e2.script['seed'], e2.script['id']))
        return buf
    def name(e2, sp):
        e2.script['id'] = e2.r32(sp + 8) & 0xff
        e2.log.append(('maze', (e2.script['id'],)))
    e.stub(jt(e, -0x7c98), 'sprintf', fn=name, nargs=0, quiet=True)
    e.stub(jt(e, -0x7f6e), 'read', fn=load, nargs=0, quiet=True)
    e.stub(jt(e, -0x7ed8), 'f7edc', nargs=0, quiet=True)
    e.stub(jt(e, -0x7ec6), 'free', nargs=0, quiet=True)
    e.stub(jt(e, -0x7d8e), 'flag', fn=lambda e2, sp: e2.script['flag'], nargs=0, quiet=True)
    return e

def strip(v):
    del v['ret'], v['wset']
    return v

def gen_blocks(rnd, n):
    e = block_emu(); r = Rec(e)
    out = []
    for k in range(n):
        e.reset(); e.uc.ctl_flush_tb()
        meta = {'seed': rnd.randrange(10000), 'flag': int(rnd.random() < .4), 'map': rnd.choice((rnd.randrange(1, 0x60), 0x2e, 0x2f))}
        def setup(e2):
            e2.script = dict(meta)
            for i in range(4): e2.w8(e2.g(-0x3f2f) + i, rnd.randrange(256))
        v = r.run(e.ov(4, 0x9618), args=(meta['map'] - 1,), setup=setup)
        v['init'] = {k_: x for k_, x in v['init'].items() if int(k_) < HEAP}
        v['calls'] = [c for c in v['calls'] if c[0] == 'maze']
        strip(v)
        v['fin'] = {k_: x for k_, x in v['fin'].items() if int(k_) < HEAP}
        v['wpre'] = {k_: x for k_, x in v['wpre'].items() if int(k_) < HEAP}
        v['meta'] = meta
        import base64
        v['mazes'] = {str(c[1][0]): base64.b64encode(maze_record(meta['seed'], c[1][0])).decode() for c in v['calls']}
        out.append(v)
    return out

def gen_cross(rnd, n):
    e = block_emu(); r = Rec(e)
    log = lambda name: (lambda e2, sp: e2.log.append((name, ())))
    e.stub(e.ov(4, 0x9618), 'blocks', fn=lambda e2, sp: e2.log.append(('blocks', ((e2.r16(sp) + 1) & 0xffff,))), nargs=0, quiet=True)
    e.stub(jt(e, -0x7e3c), 'pics', nargs=0, quiet=True)
    e.stub(jt(e, -0x7eba), 'f84ce', nargs=0, quiet=True)
    e.stub(jt(e, -0x7e7e), 'graphics', nargs=1)
    e.stub(e.ov(4, 0x14348), 'entered', nargs=1)
    e.stub(jt(e, -0x7fda), 'wait', nargs=0, quiet=True)
    out = []
    for k in range(n):
        e.reset(); e.uc.ctl_flush_tb()
        def setup(e2):
            e2.script = {'seed': 1, 'flag': 0}
            ids = made_up_maps(e2, rnd, ids=rnd.sample(range(0x22, 0x60), 4), style='sparse')
            made_up_pose(e2, rnd, 0)
            e2.w8(e2.g(-0x1665), rnd.choice((ids[e2.r8(e2.g(0xdb9))], ids[0], rnd.randrange(1, 0x60), 5)))
            e2.w8(e2.g(-0x1667), rnd.choice((rnd.randrange(16), 0xff, 16, 0, 15, 7, 8)))
            e2.w8(e2.g(-0x1666), rnd.choice((rnd.randrange(16), 0xff, 16, 0, 15, 7, 8)))
            for b in range(4):
                for i in (0x30a, 0x30b): e2.w8(e2.g(MAZE) + b * BLOCK + i, rnd.choice((0, ids[3])))
            for d in (0x22d, 0x22c, 0x581, 0x8c1): e2.w8(e2.g(d), rnd.choice((0, 0, rnd.randrange(1, 0x60))))
        v = r.run(e.ov(4, 0x98b4), setup=setup)
        v['calls'] = [c for c in v['calls'] if c[0] in ('blocks', 'graphics', 'entered')]
        strip(v)
        out.append(v)
    return out

def gen_startsq(rnd, n):
    e = Emu(); r = Rec(e)
    out = []
    for k in range(n):
        e.reset(); e.uc.ctl_flush_tb()
        def setup(e2):
            b = rnd.randrange(4)
            e2.w8(e2.g(0x6fdd), b)
            e2.w8(e2.g(MAZE) + b * BLOCK + 0x313, rnd.randrange(256))
        out.append(strip(r.run(e.ov(4, 0x60), setup=setup)))
    return out

# ── the user's maps: hashes only ────────────────────────────────────────────
def retailview(path):
    sys.path.insert(0, os.path.join(REPO, 'scripts'))
    from mm3lib.amiga_cc import amiga_hash, read_directory, extract_entry
    d = open(os.path.join(REPO, 'data', 'mm3', 'amiga', 'global.cc'), 'rb').read()
    cur = extract_entry(d, read_directory(d, 'global.cc')[80])[0]
    files = {x.key: x for x in read_directory(cur, 'cur')}
    def maze(i):
        x = files.get(amiga_hash('maze%02d.dat' % i))
        return cur[x.offset:x.offset + x.size] if x else None
    e = view_emu()
    rnd = random.Random(3)
    out = []
    for mid in range(1, 41):
        if maze(mid) is None: continue
        # the four blocks as the loader sets them
        ids, recs = [0] * 4, [bytes(BLOCK)] * 4
        nxt = mid
        for i, src in enumerate((0, 0, 0, 2)):
            have = nxt
            if i: have = nxt = recs[src][0x308 + i % 2]
            if have and ids[src] != 0xff and maze(have) is not None: ids[i], recs[i] = have, maze(have)
            else: ids[i] = 0xff
        for k in range(48):
            pose = {'block': 0, 'x': rnd.randrange(16), 'y': rnd.randrange(16), 'f': k % 4}
            e.reset(); e.uc.ctl_flush_tb()
            for d_ in SHEETS: e.w32(e.g(d_), 0x00AA0000 + d_)
            for i in range(4):
                e.uc.mem_write(e.g(MAZE) + i * BLOCK, recs[i])
                e.w8(e.g(-0x3f2f) + i, ids[i])
            for a, val in ((0xdb9, pose['block']), (-0x1667, pose['x']), (-0x1666, pose['y']), (-0x1668, pose['f'])): e.w8(e.g(a), val)
            e.call(e.ov(4, 0))
            lst = bytes(e.uc.mem_read(e.g(0x21fe), 0x500))
            end = lst.index(b'\xff\xff\x00\x00\x00\x00') + 6
            out.append({'map': mid, **pose, 'len': end, 'sha': hashlib.sha256(lst[:end]).hexdigest()})
    json.dump(out, open(path, 'w'))
    print('retailview', len(out), 'views on', len({v['map'] for v in out}), 'maps')

GEN = {'view': gen_view, 'walk': gen_walk, 'cross': gen_cross, 'blocks': gen_blocks, 'startsq': gen_startsq}

# the program's constant tables these routines read; committed vectors name the addresses, never the bytes
CONSTANTS = ((-0x4c60, -0x4c00), (-0x3dd0, -0x3dc0), (-0x3398, -0x3397), (-0x25e4, -0x21ac), (-0x32ff, -0x32e2), (-0x3da1, -0x3d99), (-0x3f24, -0x3efc))

_file = []
def file_byte(d):
    if not _file:
        from emu import load_exe
        _file.append([h for h in load_exe()['hunks'] if h.get('data') is not None][1]['data'])
    at = 0x7ffe + d
    return _file[0][at] if at < len(_file[0]) else 0

def scrub(v):
    # a value the setup made up over a constant table differs from the file's and stays: it is not the game's
    rom = [int(k) for k in v['init'] if any(lo <= int(k) - A4V < hi for lo, hi in CONSTANTS) and v['init'][k] == file_byte(int(k) - A4V)]
    for k in rom: del v['init'][str(k)]
    assert not any(any(lo <= int(k) - A4V < hi for lo, hi in CONSTANTS) for k in v['wpre']), 'a constant was written'
    v['rom'] = rom
    return v

def main():
    cmd = sys.argv[1]
    if cmd == 'subset':
        v = json.load(open(sys.argv[2]))
        n = int(sys.argv[sys.argv.index('--n') + 1])
        # rare cases past the first n that a null control needs
        also = [int(i) for i in sys.argv[sys.argv.index('--also') + 1].split(',')] if '--also' in sys.argv else []
        with gzip.GzipFile(sys.argv[3], 'w', mtime=0) as f:
            f.write(json.dumps([scrub(x) for x in v[:n] + [v[i] for i in also]], separators=(',', ':')).encode())
        return
    if cmd == 'retailview':
        return retailview(sys.argv[2])
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 1000
    v = GEN[cmd](random.Random(int.from_bytes(cmd.encode(), 'big') & 0xffffff), n)
    json.dump(v, open(sys.argv[2], 'w'), separators=(',', ':'))
    print(cmd, len(v))

if __name__ == '__main__': main()
