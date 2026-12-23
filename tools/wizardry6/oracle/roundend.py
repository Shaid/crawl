"""Wizardry 6 (Amiga) pass-35 oracle: what the game does between two combat rounds, run whole under Unicorn on the combat screen.

  LAB_0AB0 (CODE+0x192c2, state 0xe)  after every round: LAB_0A03 (the party's upkeep, a death's box, name and sound, write-back, sort, the
           outcome), LAB_09DC (the monsters' upkeep, the regrouping LAB_09B5, the picture slots LAB_09D7, the identification LAB_09D0),
           LAB_09C8(6), LAB_0AA2, the windows cleared; at the fight's end the boxes and the teardown LAB_0A99.
  LAB_0A9E (CODE+0x190fe, state 0xb)  before every round: the boxes, the formation LAB_0A69, the entry LAB_0A89, the group advance LAB_09E9.

Set-up: the play screen (screen4.py setup4), screen3.py's scene (slot picks LAB_098A, a first formation LAB_0A69), LAB_0AB5's windows and one
round's opening and closing code (CODE+0x1ea22..0x1ea74, 0x1eb48..0x1eb80, 0x1eb84..0x1eb98); then the members' bytes as the vector's round left
them. LAB_0AB0, a flush, and when the state is 0xb LAB_0A9E and a flush.

Replaced (OS / timing / I/O only): what screen3.py replaces (view redraw, timer, sound player, LoadRecord 8, message fetch), no key and no
click ever arrive (CODE+0x23cc, CODE+0xeb4: the pauses LAB_0973 run out), the sample loader LAB_0979 (its word A4-15098 is written, the
file is not read; logged), the memory free (JT -32034).

Recorded: the display after both parts, the drawing BitMap and generator at every present, the party records, the group arrays and records,
the scene state, the sounds, the state words. Committed vectors are synthetic; --retail holds hashes and numbers only.
Usage: roundend.py OUT.json [--n N] [--seed S] [--retail] | roundend.py --subset FULL.json OUT.json (the committed choice)
"""
import argparse, base64, json, os, random as pyrandom, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import synth_files, retail_files, make_vector, SYLL, FLUSH, REC, NREC   # noqa: E402
from screen3 import Emu3, alloc_groups, write_groups, synth_groups, synth_pool, retail_pool, scene_state, sha, WIDE   # noqa: E402
from screen4 import setup4, synth_menu_fields                                          # noqa: E402
from combat4 import c_off                                                             # noqa: E402
from w6 import *                                                                      # noqa: E402,F401,F403

WORDS = (-18610, -18608, -15130, -10838, -15140, -15098, -15154, -15152, -15148, -15146, -18122, -18120)
FREE = -32034
TEXTS = (0xdaf, 0xdb6, 0xdb7, 0x7e9)


class EmuRound(Emu3):
    def __init__(self, files, msgs):
        super().__init__(files, msgs)
        install_cfunc(self, 0x23cc, lambda e, ap: 0)
        install_cfunc(self, 0xeb4, lambda e, ap: 0)
        install_cfunc(self, c_off('LAB_0979'), self._sample)
        install_cfunc(self, self.r32(self.a4(FREE) + 2) - self.code(0), lambda e, ap: 0)

    def _sample(self, e, ap):
        self.w16(self.a4(-15098), self.r16(ap)); self.log.append(['sample', self.r16(ap)])
        return 0


def run(v, files, pics, sec8):
    f = dict(files)
    for p, b in pics.items(): f['mon%02d.pic' % p] = b
    e = setup4(v, f, emu=EmuRound)
    e.sec8 = sec8; e.bg = v['bg']; e.rows = v['rows']
    e.call(FLUSH)
    if v.get('tables2'):
        e.uc.mem_write(e.a4(-31744), bytes(v['tables2'][:10])); e.uc.mem_write(e.a4(-31724), bytes(v['tables2'][10:26]))
        e.uc.mem_write(e.a4(-31734), bytes(v['cellMap']))
    mem, rec = alloc_groups(e)
    for k in range(12):
        a = e.alloc(24); e.w32(e.a4(-15238) + 4 * k, a); e.w8(a + 20, 0xff)
    for d, n in ((-15096, 10), (-15086, 10), (-15124, 10), (-15114, 10), (-15160, 20), (-11936, 200), (-10860, 20), (-30150, 40)):
        e.uc.mem_write(e.a4(d), bytes(n))
    e.uc.mem_write(e.a4(-15096), b'\xff' * 10)
    for d in (-10840, -10862, -15132, -15190, -11736) + WORDS: e.w16(e.a4(d), 0)
    e.w16(e.a4(-15104), v['rows'])
    e.w16(e.a4(-18340), v['level'])
    write_groups(e, mem, rec, v['groups'])
    for g in v['recs']:
        for o, x in v['recs'][g].items(): e.w8(rec[int(g)] + int(o), x)
    e.set_rng(v['rng'])
    for gi, g in enumerate(v['groups']): e.w8(mem[gi + 1] + 411, e.call(0x15ebc, [g['pic']]) & 0xffff)
    if 0xff in [e.r8(mem[k] + 411) for k in range(1, min(3, len(v['groups'])) + 1)]: return None
    e.call(0x18bcc)                                                          # LAB_0A69
    e.run_range(0x1944a, 0x194c6); e.run_range(0x1ea22, 0x1ea74)
    e.run_range(0x1eb48, 0x1eb80); e.run_range(0x1eb84, 0x1eb98); e.call(FLUSH)
    # the round's results: member bytes (the formation cell +42 stays the formation's), the party's structs, the trailers
    for g, ms in v['members'].items():
        for i, m in enumerate(ms):
            for o, x in m.items(): e.w8(mem[int(g)] + 44 * i + int(o), x)
    for g, t in v['trailers'].items():
        for o, x in t.items(): e.w8(mem[int(g)] + int(o), x)
    for i, c in v['mist']: e.w8(mem[1] + 44 * i + 42, c)
    for d, x in v['words']: e.w16(e.a4(d), x)
    A = lambda a, n: bytes(e.uc.mem_read(a, n)).hex()
    ng, np_ = 6, len(v['party'])

    def snap():
        st = scene_state(e, mem, e.r16(e.a4(-15140)))
        return {'pic': sha(e.picture()), 'words': [e.r16(e.a4(d)) for d in WORDS], 'scene': st,
                'groups': sha(b''.join(bytes(e.uc.mem_read(mem[k], 0x1a0)) for k in range(7)) + b''.join(bytes(e.uc.mem_read(rec[k], 0xde)) for k in range(1, 7))),
                'party': [sha(bytes(e.uc.mem_read(e.a4(REC) + NREC * i, NREC))) for i in range(np_)],
                'pos': [e.r16(e.a4(-15318) + 2 * i) for i in range(np_)], 'slain': A(e.a4(-30150), 40)}
    e.snap = True; e.log = []
    e.call(c_off('LAB_0AB0'), max_insn=2_000_000_000); e.call(FLUSH)
    out = {'end': snap(), 'log': e.log}
    if e.r16(e.a4(-18610)) == 0xb:
        e.log = []
        e.call(c_off('LAB_0A9E'), max_insn=2_000_000_000); e.call(FLUSH)
        out.update(start=snap(), log2=e.log)
    return out


def struct44(r, dead=0.0):
    m = {}
    mx = r.randrange(1, 90); st = r.randrange(1, 60)
    hp = r.choice([mx, r.randrange(0, mx + 1), 1, 1])
    s = 3 if r.random() < dead else r.choice([0, 0, 0, 0, 0, 1, 2])
    if s == 3: hp = 0
    for o, w in ((0, r.randrange(1, 20)), (2, hp), (4, mx), (6, r.choice([st, r.randrange(0, st + 1), 0])), (8, st)): m[o], m[o + 1] = w >> 8, w & 255
    for k in range(10): m[14 + k] = r.choice([0] * 9 + [1, 2, 9, 0xff])
    m[34] = s; m[35] = r.choice([0, 0, 0, 1, 7]); m[36] = r.choice([0, 0, 2]); m[41] = r.choice([0, 0, 1, 3, 0xfe]); m[43] = r.choice([0, 0, 0, 1, 3])
    return m


def make(r, retail, pool):
    v = make_vector(r, retail)
    pics, sec8 = pool
    v['explore'] = True
    picks = [p for p in pics if p not in WIDE or r.random() < 0.1]
    v['groups'] = synth_groups(r, picks)
    for g in v['groups']: g['snd'] = 0
    for i, m in enumerate(v['party']): m['menu'] = {str(k): x for k, x in synth_menu_fields(r, i).items()}
    n = len(v['groups'])
    v.update(bg=r.randrange(1000), rows=r.choice([0, 1, 1]), level=r.randrange(1, 13), rng=[r.randrange(1, 30000) for _ in range(3)])
    v['tables2'] = None if retail else [r.randrange(0, 40) for _ in range(10)] + [r.randrange(0, 30) for _ in range(16)]
    if not retail:
        v['cellMap'] = [r.choice([0xff, c, c]) for c in (r.sample([0, 1, 2, 3, 4], 5) + r.sample([0, 1, 2, 3, 4], 5))]
        v['msgs'].update({str(i): ''.join(r.choice(SYLL) for _ in range(r.randrange(0, 18))) for i in TEXTS})
    v['recs'] = {}
    for g in range(1, n + 1):
        v['recs'][g] = {168: r.choice([0, 0, 5, 35, 100]), 170: r.choice([0, 0, 20, 100]), 171: r.choice([0, 0, 50]), 209: v['groups'][g - 1]['pic'],
                        210: r.choice([0, 1, 7, 12]), 215: r.choice([0, 0, 1, 6]), 218: r.randrange(200), 220: r.randrange(2)}
    dead = r.choice([0.1, 0.3, 0.6, 0.9])
    gone = [g for g in range(1, n + 1) if r.random() < (0.35 if r.random() < 0.8 else 1)]
    v['members'] = {g: [struct44(r, 1 if g in gone else dead) for _ in range(v['groups'][g - 1]['count'])] for g in range(1, n + 1)}
    lively = r.random() < 0.5                              # able monsters behind a weakened front group: groups that change places
    if lively:
        for g, ms in v['members'].items():
            for m in ms:
                hp = r.randrange(1, 6) if g == 1 else r.randrange(20, 90)
                m.update({2: 0, 3: hp, 5: max(hp, m[5]), 34: 0, 35: 0, **{14 + k: 0 for k in range(10)}})
    pd = 0 if lively else r.choice([0, 0, 0.2, 1 if r.random() < 0.3 else 0])
    v['members'][0] = [struct44(r, pd) for _ in v['party']]
    if r.random() < 0.15: v['members'][0][r.randrange(len(v['party']))][43] = 2
    v['trailers'] = {g: {396 + k: r.choice([0, 0, 1, 5, 30, 200]) for k in range(10)} for g in range(7)}
    if r.random() < 0.3:
        k = r.randrange(1, 4)
        v['trailers'][6][413] = k; v['members'][6] = [struct44(r, dead) for _ in range(k)]
    for g in v['members']:
        for m in v['members'][g]:
            if g in (0, 6): m[42] = 0xff
    v['mist'] = [[r.randrange(v['groups'][0]['count']), r.choice([0xb, 0xc])]] if r.random() < 0.08 else []
    v['words'] = [[-10838, r.choice([0, 0, 0, 0, 1])], [-18122, r.choice([0, 1])], [-18120, r.randrange(3)], [-15098, r.choice([7, 0xffff])]]
    return v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1); ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    files = retail_files() if a.retail else synth_files(r)
    pool = retail_pool() if a.retail else synth_pool(r)
    msgs_all = json.load(open(os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')))['messages'] if a.retail else {}
    V = []
    while len(V) < a.n:
        v = make(r, a.retail, pool)
        if a.retail: v['msgs'] = {str(i): msgs_all.get(str(i), '') for i in (0x514, 0x515, 0x516, 0x517) + TEXTS}
        v = json.loads(json.dumps(v))
        try: res = run(v, files, *pool)
        except RuntimeError as ex: print('skip', str(ex)[:80], file=sys.stderr); continue
        if res is None: continue
        out = dict(v, **res)
        if a.retail:
            del out['msgs']
            for k in ('end', 'start'):
                if k in out: out[k] = sha(json.dumps(out[k], separators=(',', ':')).encode())
        for k in ('weights', 'explore'): out.pop(k, None)
        V.append(out)
        if len(V) % 25 == 0: print(len(V), 'of', a.n, file=sys.stderr)
    head = {'retail': a.retail}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
        head['pics'] = {str(p): base64.b64encode(b).decode() for p, b in pool[0].items()}
        head['sec8'] = {str(p): b.hex() for p, b in pool[1].items()}
    json.dump(dict(head, vectors=V), open(a.out, 'w'), separators=(',', ':'))
    print(len(V), 'vectors', file=sys.stderr)


def subset(src, dst):
    """by outcome, half of the fights that go on with a group that changed places (sound 0 in the second part)"""
    d = json.load(open(src)); V = d['vectors']
    if not d['retail']:
        by = {}
        for v in V: by.setdefault(v['end']['words'][0], []).append(v)
        moved = [v for v in by[11] if ['sound', 0] in v['log2']]
        d['vectors'] = moved[:24] + [v for v in by[11] if v not in moved][:18] + by[15][:8] + by[8][:6] + by[23][:8]
    else: d['vectors'] = V[:40]
    json.dump(d, open(dst, 'w'), separators=(',', ':'))


if __name__ == '__main__':
    if sys.argv[1] == '--subset': subset(sys.argv[2], sys.argv[3])
    else: main()
