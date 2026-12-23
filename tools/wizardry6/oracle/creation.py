"""Wizardry 6 (Amiga) pass-32 oracle: the character creation screens LAB_123C (CODE+0x2fb10), game-rules section 37.

As training.py (pass 31), but the creation screens run too: LAB_1285 runs whole under Unicorn, its create item asks for the name and calls
LAB_123C, which draws and reads everything itself (race, gender and class menus LAB_119A / 119C / 119E, the attribute screen LAB_11A2, the karma
roll LAB_11B8, the portrait LAB_122E, the skill pages LAB_10FE / 10B8 / 10A1, the spell pick LAB_1144 / 111D, the save question) and writes the
roster file. The generator runs for real from the vector's seed.

Replaced (besides training.py's): ReadSection section 1 (CODE+0x9fc) -> the vector's item record. The karma loop polls the input each pass: a
scripted input is delivered after `polls` further passes, counted in the event.

Synthetic in every committed vector: fonts, portraits, all text, pens, the roster file, the creation tables (race, class, resistance, skill
availability strings, starting items, the spell table: written over the CODE / DATA of the emulator as chargen.py does) and the item records.
--retail keeps the user's fonts, portraits, text, pens, tables and items (hashes only).

Usage: creation.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import base64, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import synth_files, retail_files, FLUSH, NREC, FONT_LOAD
from w6 import *  # noqa: F401,F403
from combat4 import c_off, item_bytes
from combat import Combat
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A7
import training as T
import chargen as CG
from rules import Rules

SPELLS = -31698
IDS = T.IDS + [0x450, 0x451, 0x452, 0x45c, 0x45d, 0x45e, 0x460, 0x454, 0x455, 0x457, 0x262, 0x25e, 0x25f, 0x260, 0x261, 0x2bc, 0x2bf, 0x44f,
               0x45a, 0x45b, 0x453, 0x159a, 0xf74, 0xf75] + list(range(0x258, 0x25c)) + list(range(0x157c, 0x159a)) + list(range(0xf6e, 0xf74)) + \
    list(range(0xfa0, 0xfa0 + 82))
LAYOUT = None


class Emu(T.Emu):
    seed, state = Rules.seed, Rules.state
    STUB_CREATE = False

    def __init__(self, files, msgs, retail):
        super().__init__(files, msgs, retail)
        self.phase, self.items, self.rolls, self.wait_roll, self.hold, self.ev_open, self.skill_count = 'menu', {}, 0, 0, 0, None, 1
        self.clicked = False
        install_cfunc(self, 0x9fc, self._readsec)
        for label, name in (('LAB_119A', 'race'), ('LAB_119C', 'gender'), ('LAB_119E', 'class'), ('LAB_11A2', 'attr'), ('LAB_11B8', 'karma'),
                            ('LAB_122E', 'portrait'), ('LAB_10A1', 'skill'), ('LAB_111D', 'realm'), ('LAB_1242', 'confirm'), ('LAB_1255', 'menu')):
            a = self.code(c_off(label))
            self.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_, n=name: self._enter(n), begin=a, end=a)
        a = self.code(c_off('LAB_11B9'))
        self.uc.hook_add(UC_HOOK_CODE, lambda *x: setattr(self, 'rolls', self.rolls + 1), begin=a, end=a)
        a = self.code(c_off('LAB_1134'))                 # the spell list of the pick
        self.uc.hook_add(UC_HOOK_CODE, lambda *x: setattr(self, 'ctx', 'list'), begin=a, end=a)
        a = self.code(c_off('LAB_111F'))
        self.uc.hook_add(UC_HOOK_CODE, lambda *x: setattr(self, 'ctx', 'realm'), begin=a, end=a)

    def _enter(self, n):
        if n in ('confirm', 'menu'): self.phase = n; return
        self.phase = self.ctx = n
        if n == 'skill':
            sp = self.uc.reg_read(UC_M68K_REG_A7)
            self.skill_count = self.r16(sp + 18)        # LAB_10A1(low, win, page, map, count)

    def _readsec(self, e, ap):
        sec, buf, iid = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        assert sec == 1, sec
        self.uc.mem_write(buf, bytes(self.items[iid][:74]))
        return 0

    def _keyready(self, e, ap):
        if self.abort: return 0
        if self.ctx == 'karma' and self.clicked:          # the pass whose click poll took the click still asks for a key: none
            self.clicked = False
            return 0
        if self.ctx == 'karma':
            if self.pending is None:
                self._need()
                if self.pending is None: return 0
                self.wait_roll, self.hold, self.ev_open = self.rolls, self.pending.get('n', 0), self.events[-1]
            if self.hold > 0:
                self.hold -= 1
                return 0
            if 'c' in self.pending:
                self.deliver = True                       # the click poll of the next pass sees it
                return 0
            return 1
        return super()._keyready(e, ap)

    def _getkey(self, e, ap):
        if self.ctx == 'karma' and self.pending is not None:
            self.ev_open['polls'] = self.rolls - self.wait_roll
        return super()._getkey(e, ap)

    def _hit(self, uc, a, size, ud):
        if self.ctx == 'karma' and self.deliver:
            self.ev_open['polls'] = self.rolls - self.wait_roll
            self.clicked = True
        super()._hit(uc, a, size, ud)


def synth_msgs(r, keys):
    m = T.synth_msgs(r, keys)
    def put(ids, lo, hi):
        for k in ids: m[str(k)] = T.synth_text(r, lo, hi)
    put([0x450, 0x451, 0x452, 0x460, 0x454, 0x457, 0x262, 0x25e, 0x2bf, 0x44f, 0x260, 0x261], 2, 9)
    put([0x455, 0x25f], 1, 3); put([0x45c, 0x45d, 0x45e, 0x2bc], 2, 8); put([0x45a, 0x45b], 1, 4); put([0x453], 2, 2)
    put(range(0x258, 0x25c), 2, 6); put(range(0x157c, 0x159a), 1, 7); put([0x159a, 0xf75], 2, 3); put(range(0xf6e, 0xf74), 2, 3)
    put([0xf74], 2, 3); put(range(0xfa0, 0xfa0 + 82), 1, 9)
    return m


def layout():
    global LAYOUT
    if LAYOUT is None: LAYOUT = CG.table_layout()
    return LAYOUT


def read_tables(e):
    c = CG.code_bytes(); lay = layout()
    t = {k: [c[o:o + n].decode('latin1') for o, n in lay[k]] for k in ('race', 'elig', 'raise', 'resist')}
    t['skills'] = [[c[o:o + n].decode('latin1') for o, n in pages] for pages in lay['skills']]
    t['items'] = [[struct.unpack_from('>h', c, o)[0] for o in offs] for offs in lay['items']]
    t['spells'] = list(e.uc.mem_read(e.a4(SPELLS), 82 * 6))
    return t


def write_tables(e, t):
    lay = layout()
    def put(o, b): e.uc.mem_write(e.code(o), bytes(b))
    for k in ('race', 'elig', 'raise', 'resist'):
        for (o, n), s in zip(lay[k], t[k]): put(o, s.encode('latin1'))
    for pages, ss in zip(lay['skills'], t['skills']):
        for (o, n), s in zip(pages, ss): put(o, s.encode('latin1'))
    for offs, ids in zip(lay['items'], t['items']):
        for o, val in zip(offs, ids): put(o, struct.pack('>h', val))
    e.uc.mem_write(e.a4(SPELLS), bytes(t['spells']))
    e.uc.ctl_flush_tb()


def synth_tables(r, base):
    t = CG.synth_tables(r, base, layout())
    # a small pool keeps the attribute screen short, so most class minimums are low; spells of level 1 exist in every caster group
    t['elig'] = [''.join('A' if r.random() < 0.55 else chr(ord('A') + r.randint(3, 12)) for _ in range(8)) for _ in t['elig']]
    # mostly the raise charges what the gate asked for; a raise that asks for more leaves the pool below zero
    t['raise'] = [e if r.random() < 0.8 else x for e, x in zip(t['elig'], t['raise'])]
    for i in range(82):
        t['spells'][6 * i] = r.choice([0, 1, 2, 3, 4, 5]); t['spells'][6 * i + 1] = r.choice([1, 1, 1, 2, 3]); t['spells'][6 * i + 2] = r.randint(0, 12)
        t['spells'][6 * i + 5] = r.choice([0, 1, 2, 4, 8, 3, 12, 15])
    return t


def make_vector(r, retail):
    v = T.make_vector(r, retail)
    if not retail: v['msgs'] = synth_msgs(r, v['keys'])
    n = sum(1 for x in v['flags'] if x)
    if n >= v['slots'] or all(v['flags'][:v['slots']]):          # one slot free at least
        k = r.randrange(v['slots']); v['flags'][k] = 0; v['records'].pop(str(k), None)
    v['seed'] = [r.randint(1, 30000), r.randint(1, 30000), r.randint(1, 30000)]
    return v


SHARED = {}
BASE = None
PLAIN = None


def setup(v, retail):
    msgs = v.get('msgs')
    if retail:
        all_ = json.load(open(T.MESSAGES))['messages']
        msgs = {str(k): all_[str(k)] for k in IDS if str(k) in all_}
    files = dict(retail_files() if retail else SHARED)
    files['pcfile.dbs'] = T.pcfile(v)
    e = Emu(files, msgs, retail)
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    e.run_range(0x4de0, 0x4e06)
    e.run_range(0x5816, 0x5984)
    if not retail:
        for k, x in enumerate(v['pens']): e.w16(e.a4(-31916) + 2 * k, x)
        e.w16(e.a4(-18604), v['delay'])
        write_tables(e, v['tables'])
        e.items = {int(k): bytes.fromhex(x) for k, x in v['items'].items()}
    else:
        global PLAIN
        if PLAIN is None: PLAIN = Combat()
        ids = sorted({i for row in read_tables(e)['items'] for i in row if i > 0})
        e.items = {i: item_bytes(PLAIN, i)[:74] for i in ids}
    e.uc.mem_write(e.a4(-29130), struct.pack('>HHI', NREC, v['slots'], 24) + bytes(v['flags']))
    e.w16(e.a4(-15306), 0)
    e.w16(e.a4(-18598), v['mouse']); e.w16(e.a4(-18594), 0); e.w16(e.a4(-10456), 1)
    e.seed(*v['seed'])
    return e


def make_agent(r, v, keys):
    st = {'n': 0, 'made': False, 'queue': [], 'moved': 0, 'after': 0}
    mouse = v['mouse']
    p_save = r.random() < 0.85
    wander = r.choice([0.0, 0.01, 0.04])

    def agent(e, w):
        st['n'] += 1
        ctx, regs = e.ctx, w['regions']
        if st['n'] > 900: return None
        if st['queue']: return st['queue'].pop(0)

        def click(reg):
            x0, y0, x1, y1 = reg
            return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, max(y0, y1) * 8 + 8)]}

        def keyseq(ks):
            st['queue'] = [{'k': keys[k]} for k in ks[1:]]
            return {'k': keys[ks[0]]}
        if ctx == 'line':
            st['made'] = True
            name = ''.join(r.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZ') for _ in range(r.choice([1, 2, 4, 7, 9])))
            q = [{'k': ord(c)} for c in name] + [{'k': 13}]
            st['queue'] = q[1:]
            return q[0]
        if ctx == 'karma':
            ev = {'n': r.choice([0, 0, 1, 2, 3, 5])}
            if mouse and r.random() < 0.6: ev.update({'c': [r.randrange(320), r.randrange(200)]})
            else: ev['k'] = 13 if r.random() < 0.7 else r.choice([0x20, 0x41, keys[1], keys[3]])
            return ev
        if wander and r.random() < wander:
            return {'c': [r.randrange(320), r.randrange(200)]} if mouse and r.random() < 0.5 else {'k': r.choice([0x7f, 0x41, 27])}
        if ctx == 'menu' and e.phase == 'menu':                 # the roster menu: create once, then leave
            if not st['made']:
                if mouse and regs: return click(regs[0])
                return keyseq([1, 1, 1, 2, 2, 5])
            if mouse and regs: return click(regs[-1])
            return keyseq([3, 3, 3, 4, 5])
        if ctx == 'menu' and e.phase in ('race', 'gender', 'class'):
            if mouse and regs: return click(r.choice(regs))
            return {'k': keys[r.choice([2, 4, 4, 4, 1, 3, 5, 5])]}
        if ctx == 'menu':                                       # the save question
            want = 0 if p_save else 1
            if mouse and len(regs) == 2: return click(regs[want])
            return keyseq([1, 3, 5] if want else [1, 5])
        if ctx == 'attr':
            pool = e.r16(e.a4(-10454))
            if pool >= 0x8000: pool = 0
            if pool == 0 and len(regs) < 5: return {'k': keys[5]}      # a pool left below zero has no done region
            if mouse and len(regs) >= 4:
                if pool == 0: return click(regs[4]) if len(regs) > 4 and r.random() < 0.85 else click(regs[r.choice([0, 2, 3])])
                return click(regs[r.choice([1, 1, 1, 1, 3, 3, 2, 0])])
            if pool == 0: return {'k': keys[5 if r.random() < 0.85 else r.choice([1, 2, 4])]}
            x = r.random()
            return {'k': keys[3 if x < 0.62 else 4 if x < 0.8 else 2 if x < 0.88 else 1 if x < 0.95 else 5]}
        if ctx == 'portrait':
            x = r.random()
            if mouse and regs: return click(regs[2 if x < 0.35 else 0 if x < 0.6 else 1])
            return {'k': keys[5 if x < 0.35 else r.choice([1, 3, 3, 2])]}
        if ctx == 'skill':
            empty = e.skill_count == 0
            x = r.random()
            k = 5 if empty else 3 if x < 0.66 else 4 if x < 0.78 else 2 if x < 0.84 else 1 if x < 0.92 else 5
            if mouse and len(regs) >= 5: return click(regs[{1: 0, 2: 2, 3: 1, 4: 3, 5: 4}[k]])
            return {'k': keys[k]}
        if ctx == 'realm':
            if mouse and regs: return click(regs[r.choice([0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5, 6])])
            return {'k': keys[r.choice([1, 2, 3, 4, 5, 5])]}
        if ctx == 'list':
            if mouse and regs: return click(regs[r.choice([9, 9, 9, 7, 8, 8, 0, 3, 6])] if len(regs) > 9 else r.choice(regs))
            return {'k': keys[r.choice([5, 5, 5, 4, 4, 2, 1])]}
        raise AssertionError((ctx, e.phase))
    return agent


def run(v, retail, r):
    e = setup(v, retail)
    e.call(FLUSH)
    keys = v.get('keys')
    if retail: keys = [ord(c) for c in e.msgs['1000']][:6]
    e.agent = make_agent(r, v, keys)
    done = False
    try:
        e.call(c_off('LAB_1285'), [], max_insn=900_000_000)
        done = e.abort is None
    except RuntimeError:
        if e.abort != 'end': raise
    for ev in e.events:
        ev.pop('n', None)
    v['events'] = e.events
    out = {'flags': list(e.uc.mem_read(e.a4(-29122), 16)), 'file': T.sha(e.vfiles['pcfile.dbs']), 'record': T.sha(e.uc.mem_read(e.a4(-10452), NREC)),
           'rng': list(e.state()), 'log': [x for x in e.log if x[0] != 'write'], 'writes': [x[1:] for x in e.log if x[0] == 'write']}
    if done:
        e.call(FLUSH)
        out['final'] = T.sha(e.picture())
    v['done'] = done
    v['out'] = out
    return v


def features(v):
    f = {'m%d' % v['mouse'], 'done%d' % v['done']}
    for l in v['out']['log']: f.add('%s%s' % (l[0], l[1] if l[0] == 'sound' else ''))
    for w in v['out']['writes']: f.add('write%d' % w[1])
    for ev in v['events']:
        f.add('%s_%d_%s' % (ev['ctx'], v['mouse'], 'c' if 'c' in ev else 'k'))
        if ev['ctx'] == 'karma': f.add('polls%d_%d' % (min(ev.get('polls', 0), 3), v['mouse']))
    f.add('spell' if any(ev['ctx'] == 'list' for ev in v['events']) else 'nospell')
    return f | v.get('_f', set())


def pick(V, n):
    chosen, have = [], set()
    pool = [v for v in V if v['done']]
    while len(chosen) < n and pool:
        best = max(pool, key=lambda v: (len(features(v) - have) * 1000 - len(v['events'])))
        chosen.append(best); have |= features(best); pool.remove(best)
    return chosen


def main():
    a = sys.argv[1:]
    out = a[0]
    opt = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    n, seed, keep = opt('--n', 100), opt('--seed', 1), opt('--keep', 0)
    retail = '--retail' in a
    res = {'retail': retail, 'vectors': []}
    base_e = Emu({}, {}, retail)
    base = read_tables(base_e)
    if not retail:
        SHARED.update(synth_files(pyrandom.Random(seed)))
        res['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(SHARED.items())}
    for k in range(n):
        r = pyrandom.Random(seed * 100003 + k)
        v = make_vector(r, retail)
        if not retail:
            v['tables'] = synth_tables(r, base)
            ids = sorted({i for row in v['tables']['items'] for i in row if i > 0})
            v['items'] = {str(i): bytes(CG.synth_item(r)[:74]).hex() for i in ids}
        v = run(v, retail, r)
        rec_cls = next((ev for ev in v['events'] if ev['ctx'] == 'attr'), None)
        res['vectors'].append(v)
        if k % 10 == 9: print(k + 1, sum(x['done'] for x in res['vectors']), file=sys.stderr)
    V = res['vectors']
    cover = set()
    for v in V: cover |= features(v)
    if keep: res['vectors'] = pick(V, keep)
    for v in res['vectors']: v.pop('_f', None)
    json.dump(res, open(out, 'w'), separators=(',', ':'))
    print(len(V), 'run,', len(res['vectors']), 'kept;', sum(len(v['events']) for v in V), 'waits;', sum(v['done'] for v in V), 'left by exit;', sorted(cover))


if __name__ == '__main__':
    main()
