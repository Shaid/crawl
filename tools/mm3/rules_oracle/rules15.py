"""Pass 15: the whole outdoor view (OV4+0x5068: sampler, object and monster places, composer, the four layers).
The setup of rules10.py, outdoors: wall words of made-up maps, map numbers that include the two outdoor sets read as
empty, made-up picture pointers. No missiles fly.
Usage: rules15.py OUT.json [--n N]   |   rules15.py subset IN OUT.gz [--n N]
       rules15.py retail OUT.json       the user's outdoor maps: hashes only (generated/, never committed)"""
import gzip, hashlib, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from harness import Rec
import rules7 as V
import rules10 as O

# the four pictures of the ground kinds, the sky, the plain ground and what a ground kind of 5 to 7 would name
SHEETS = tuple(range(0xc6a, 0xc8e, 4))
ENTRY = 0x5068

def setup_for(rnd):
    base = O.setup_for(rnd)
    def setup(e):
        base(e)
        g = e.g
        e.w8(g(-0x3305), 1)
        for i, d in enumerate(SHEETS): e.w32(g(d), 0x00AA0000 + d)
        e.w16(g(-0x219a), rnd.randrange(4))
        # walls: ground kind in bits 4-6, what stands there in bits 0-2
        V.made_up_maps(e, rnd, ids=rnd.sample(range(0x29, 0x3c), 4), style=rnd.choice(('open', 'mixed', 'solid', 'sparse')))
        e.w8(g(-0x32e0), 0)
    return setup

def part(addr):
    from emu import A4V
    d = addr - A4V
    return O.part(addr) or d in (-0x219a, -0x2199)

def emu():
    keep = {k: V.VIEW_STUBS.pop(k) for k in ('groups', 'views', 'near', 'far')}
    e = V.view_emu()
    V.VIEW_STUBS.update(keep)
    return e

def gen(rnd, n):
    e = emu(); r = Rec(e); out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        v = r.run(e.ov(4, ENTRY), setup=setup_for(rnd))
        v['wpre'] = {k: x for k, x in v['wpre'].items() if part(int(k))}
        v['fin'] = {k: x for k, x in v['fin'].items() if part(int(k))}
        v['init'] = {k: x for k, x in v['init'].items() if not 0x333a <= int(k) - V.A4V < 0x3342}
        del v['wset'], v['calls'], v['ret']
        out.append(v)
    return out

def retail(path):
    sys.path.insert(0, os.path.join(V.REPO, 'scripts'))
    from mm3lib.amiga_cc import amiga_hash, read_directory, extract_entry
    d = open(os.path.join(V.REPO, 'data', 'mm3', 'amiga', 'global.cc'), 'rb').read()
    cur = extract_entry(d, read_directory(d, 'global.cc')[80])[0]
    files = {x.key: x for x in read_directory(cur, 'cur')}
    def maze(i):
        x = files.get(amiga_hash('maze%02d.dat' % i))
        return cur[x.offset:x.offset + x.size] if x else None
    e = emu(); g = e.g
    rnd = random.Random(5); out = []
    for mid in range(41, 0x68):
        if maze(mid) is None: continue
        ids, recs = [0] * 4, [bytes(V.BLOCK)] * 4
        nxt = mid
        for i, src in enumerate((0, 0, 0, 2)):
            have = nxt
            if i: have = nxt = recs[src][0x308 + i % 2]
            if have and ids[src] != 0xff and maze(have) is not None: ids[i], recs[i] = have, maze(have)
            else: ids[i] = 0xff
        for k in range(40):
            pose = {'block': 0, 'x': rnd.randrange(16), 'y': rnd.randrange(16), 'f': k % 4}
            e.reset(); e.uc.ctl_flush_tb()
            for d_ in SHEETS: e.w32(g(d_), 0x00AA0000 + d_)
            for i in range(4):
                e.uc.mem_write(g(V.MAZE) + i * V.BLOCK, recs[i])
                e.w8(g(-0x3f2f) + i, ids[i])
            for a, val in ((0xdb9, pose['block']), (-0x1667, pose['x']), (-0x1666, pose['y']), (-0x1668, pose['f']), (-0x3305, 1), (-0x104a, 1)): e.w8(g(a), val)
            e.call(e.ov(4, ENTRY))
            lst = bytes(e.uc.mem_read(g(0x21fe), 0x500))
            end = lst.index(b'\xff\xff\x00\x00\x00\x00') + 6
            out.append({'map': mid, **pose, 'len': end, 'sha': hashlib.sha256(lst[:end]).hexdigest()})
    json.dump(out, open(path, 'w'))
    print('retail', len(out), 'views on', len({v['map'] for v in out}), 'maps')

def main():
    if sys.argv[1] == 'subset':
        v = json.load(open(sys.argv[2])); n = int(sys.argv[sys.argv.index('--n') + 1])
        with gzip.GzipFile(sys.argv[3], 'w', mtime=0) as f:
            f.write(json.dumps([V.scrub(x) for x in v[:n]], separators=(',', ':')).encode())
        return
    if sys.argv[1] == 'retail': return retail(sys.argv[2])
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 1000
    v = gen(random.Random(15), n)
    json.dump(v, open(sys.argv[1], 'w'), separators=(',', ':'))
    print('outview', len(v))

if __name__ == '__main__': main()
