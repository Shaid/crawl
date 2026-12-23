"""Wizardry 6 (Amiga) pass-36 oracle: the two in-game puzzle entity kinds (game-rules section 44), run as the game's own code under Unicorn on the
play screen of screen4.py, on SYNTHETIC worlds and made-up text only. There is no --retail mode and there must not be one: the answers of
the user's files are never read here.

  k12  LAB_0674 (CODE+0xdae2): the picks from a list (LAB_07D2 with its input wait LAB_0798) checked against a digit string, or, with word bit 13,
       one pick that clears a flag.
  k13  LAB_068C (CODE+0xe06c): the typed line (LAB_058B with its key reader LAB_0586) compared with a run of messages.
Below both, for real: LAB_066D (the two trigger flags), LAB_05CD (the mark), the window calls, the string calls, the ambient sound LAB_072B.

Stubs (logged): the message box LAB_05B1 ('box': its own harness is screen2.py), the view redraw LAB_057D ('view'), the sound player
('sound'), timers, key ready / getkey (the script; getkey upper-cases a..z as the game's does). A message id with no text sets A4-22718 and
leaves the buffer alone, as LAB_004B does.

Script: {'k': key}, {'c': [x, y]} or {'t': n} (n idle passes) at each wait. Recorded: every wait's picture and regions, the final picture, both trigger
tables, the globals, the generator, the log.
Usage: puzzle.py k12|k13 OUT.json [--n N] [--seed S] [--keep K]
"""
import argparse, base64, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu import install_cfunc                       # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from combat4 import c_off                           # noqa: E402
from screen import synth_files, make_vector, FLUSH  # noqa: E402
from screen4 import setup4, Emu4, Abort, sha, CLICK_FLAG  # noqa: E402

BLOCK = 2048
GLOBALS = (-10920, -11736, -11722, -18312, -18148, -22718, -18596, -18594)
LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
TEXT0 = 0x6000                                      # made-up message ids


def text(r, lo, hi):
    return ''.join(r.choice(LET + ' ') for _ in range(r.randrange(lo, hi + 1)))


class EmuPuzzle(Emu4):
    def __init__(self, files, msgs):
        super().__init__(files, msgs, picks=False)
        self.idle = 0

    def _msg(self, e, ap):
        t = self.msgs.get(str(self.r16(ap)))
        if t is None:
            self.w16(self.a4(-22718), 1)
            return 0
        self.uc.mem_write(self.r32(ap + 2), t.encode('latin1')[:79] + b'\0')
        self.w16(self.a4(-22718), 0)
        return 0

    def _need(self):
        if len(self.waits) > 200: return self._stop('too many waits')
        super()._need()

    def _hit(self, uc, a, size, ud):
        if self.pending and 'c' in self.pending[0]: return super()._hit(uc, a, size, ud)
        self.w8(self.code(CLICK_FLAG), 0)

    def _keyready(self, e, ap):
        if self.abort: return 0
        if self.idle:
            self.idle -= 1
            return 0
        if not self.pending:
            self._need()
            if self.pending and 't' in self.pending[0]:
                ev = self.pending.pop(0)
                self.events.append(ev)
                self.idle = ev['t'] - 1
                return 0
        return 1 if self.pending and 'k' in self.pending[0] else 0

    def _getkey(self, e, ap):
        k = super()._getkey(e, ap)
        return k & 0xdf if 0x61 <= k < 0x80 else k


def run(v, files, agent):
    e = setup4(v, files, emu=EmuPuzzle)
    e.call(FLUSH)
    install_cfunc(e, c_off('LAB_05B1'), lambda e_, ap: e.log.append(['box', e.r16(ap), e.r16(ap + 2)]) and 0)
    install_cfunc(e, c_off('LAB_057D'), lambda e_, ap: e.log.append(['view']) and 0)

    def idle(uc, a_, s_, u_):                       # keyboard mode: a click is never read; the loop takes its idle step
        if e.pending and 'c' in e.pending[0]: e.events.append(e.pending.pop(0))
    a = e.code(0x11248); e.uc.hook_add(UC_HOOK_CODE, idle, begin=a, end=a)
    blk, k = e.alloc(BLOCK), v['idx']
    e.uc.mem_write(blk, bytes(BLOCK))
    e.w16(blk + 2 * k, v['w0']); e.w16(blk + 288 + 2 * k, v['w1']); e.w16(blk + 576 + 2 * k, v['e'])
    e.w8(blk + 864 + k, 12 if v['kind'] == 'k12' else 13); e.w8(blk + 1440 + k, v['trig']); e.w8(blk + 1584 + k, v['op'])
    e.w32(e.a4(-18458), blk)
    e.uc.mem_write(e.a4(-10874), bytes(v['keys']) + b'\0')
    e.uc.mem_write(e.a4(-18290), bytes.fromhex(v['trans'])); e.uc.mem_write(e.a4(-30310), bytes.fromhex(v['pers']))
    for d, w in ((-18148, k), (-18340, v['level']), (-18328, v['facing']), (-18598, v['mouse']), (-11736, v['torch']), (-11722, v['tick']),
                 (-10920, 0), (-18312, 0xffff), (-22718, 0), (-18596, 0), (-18594, 0)): e.w16(e.a4(d), w & 0xffff)
    e.w8(e.a4(-18592), 0xff)
    e.mouse, e.log, e.agent = v['mouse'], [], agent
    e.set_rng(v['rng'])
    try:
        e.call(c_off('LAB_0674' if v['kind'] == 'k12' else 'LAB_068C'), [], max_insn=1_500_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': e.log,
            'transOut': bytes(e.uc.mem_read(e.a4(-18290), 140)).hex(), 'persOut': bytes(e.uc.mem_read(e.a4(-30310), 140)).hex(),
            'globals': [e.r16(e.a4(d)) for d in GLOBALS]}


def make_agent(r, v):
    """k12: walks to the wanted digit (`good`: the made-up answer, else any item); k13: types a line"""
    q, st = [], {'i': 0, 'gone': set()}
    K = lambda i: {'k': v['keys'][i]}
    good = r.random() < 0.5
    if v['kind'] == 'k13':
        line = r.choice([v['right'] or 'X', v['right'] or 'X', text(r, 0, 12), text(r, 18, 24)]) if not good else (v['right'] or text(r, 1, 9))
        for ch in line:
            if r.random() < 0.08: q += [{'k': ord(r.choice(LET))}, {'k': 8}]
            if r.random() < 0.06: q.append(r.choice([{'t': r.choice([1, 3, 11, 25])}, {'k': 0x1b}, {'k': 0x0b}]))
            q.append({'k': ord(ch.lower() if r.random() < 0.4 else ch)})
        if r.random() < 0.15: q = [{'k': 8}] + q
        return lambda e, w: q.pop(0) if q else {'k': 13}
    n, f13, f14 = v['e'] & 15, v['e'] >> 13 & 1, v['e'] >> 14 & 1

    def agent(e, w):
        if q: return q.pop(0)
        if r.random() < 0.1: return r.choice([{'t': r.choice([1, 2, 10, 23])}, {'k': 0x7f}, {'c': [r.randrange(320), r.randrange(8)]}])
        left = [x for x in range(n) if x not in st['gone']]
        i = st['i']
        want = r.choice(left)
        if good and not f13 and i < len(v['digits']) and ord(v['digits'][i]) - 48 in left: want = ord(v['digits'][i]) - 48
        elif not f13 and want == n - 1 and len(left) > 1 and r.random() < 0.7: want = left[0]
        st['i'] += 1
        if f14: st['gone'].add(want)
        p = left.index(want)
        if e.mouse:
            x0, y0, x1, y1 = w['regions'][p]
            return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), y0 * 8 + r.randrange(8)]}
        rows = 4 if f13 else (n - 1) // 2 + 1
        q.extend([K(3)] * (p // rows) + [K(4)] * (p % rows))
        if r.random() < 0.2: q.extend([K(4), K(2)] if p % rows < rows - 1 and p + 1 < len(left) else [K(0)])
        q.append(K(5))
        return q.pop(0)
    return agent


def vector(r, kind):
    v = make_vector(r, False)
    v['explore'] = True
    for m in v['party']: m['menu'] = {}
    m = v['msgs']
    v['kind'], v['idx'], v['level'], v['facing'] = kind, r.randrange(144), r.randrange(14), r.randrange(4)
    v['trig'] = r.choice([0, r.randrange(1, 80)])
    v['trans'] = bytes(r.randrange(256) for _ in range(140)).hex(); v['pers'] = bytes(r.randrange(256) for _ in range(140)).hex()
    v['mouse'], v['torch'], v['tick'] = r.choice([0, 1]), r.randrange(2), r.randrange(10)
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    v['keys'] = r.sample([c for c in range(1, 0x20) if c not in (8, 13)], 6)
    if kind == 'k12':
        v['op'] = r.choice([0, 0, 1, 5])
        v['w0'] = TEXT0
        n, ln = r.randrange(2, 10), r.randrange(1, 7)
        f12, f13, f14, f15 = r.randrange(2), int(r.random() < 0.25), r.randrange(2), r.randrange(2)
        if f13: n = r.randrange(1, 9)
        v['e'] = n | ln << 4 | r.choice([0, 0, 3, 14]) << 8 | f12 << 12 | f13 << 13 | f14 << 14 | f15 << 15
        flag = lambda: r.choice([0, r.randrange(1, 80), r.randrange(1, 80)])
        v['w1'] = flag() | flag() << 8
        mid = TEXT0
        m[str(0x7f6)] = text(r, 1, 30)
        if not f13: m[str(mid)] = text(r, 1, 30); mid += 1
        pool = [str(x) for x in range(n - 1)] or ['0']
        if f13: v['digits'] = ''.join('%02d' % r.choice([0, 1, 79, 80, 99, r.randrange(1, 80), r.randrange(1, 80)]) for _ in range(n))
        elif f14 and len(pool) >= ln: v['digits'] = ''.join(r.sample(pool, ln))
        else: v['digits'] = ''.join(r.choice(pool) for _ in range(ln if r.random() < 0.9 else r.randrange(1, ln + 1)))
        m[str(mid)] = v['digits']; mid += 1
        w = r.randrange(1, 14)
        for i in range(n): m[str(mid + i)] = text(r, 1, w).replace(' ', 'Q')
        if not f13:                                  # the columns are label 0's length + 3 apart: no label may reach into the next one (the agent clicks labels)
            for i in range(1, n): m[str(mid + i)] = m[str(mid + i)][:len(m[str(mid)]) + 2]
    else:
        off = r.choice([1, 3, 200])
        v['w0'], v['w1'], v['op'] = TEXT0, r.choice([0, r.randrange(1, 80)]), r.choice([0, r.randrange(1, 80)])
        v['e'] = off | r.randrange(2) << 8 | r.randrange(4) << 9 | int(r.random() < 0.4) << 11
        if v['e'] >> 11 & 1 and r.random() < 0.7: v['facing'] = v['e'] >> 9 & 3
        m[str(0x7f7)] = text(r, 1, 14)
        words = []
        for i in range(r.choice([0, 1, 1, 2, 3, 4])):
            t = text(r, 1, 9).strip() or 'Q'
            words.append(r.choice(['', '', '$']) + t)
            m[str(TEXT0 + off + i)] = words[-1]
        if words and r.random() < 0.1: m[str(TEXT0 + off + len(words))] = '$'      # an empty key word
        v['right'] = ''
        if words:
            x = r.choice(words)
            v['right'] = (text(r, 0, 4) + x[1:] + text(r, 0, 4))[:20] if x[0] == '$' else x
    return v


def features(v):
    f = {'mouse%d' % v['mouse'], 'level%d' % v['level'], 'moved%d' % (v['transOut'] != v['trans']), 'pers%d' % (v['persOut'] != v['pers']), 'waits%d' % min(len(v['waits']), 6)}
    f |= {'log%s' % x[0] for x in v['log']}
    if v['kind'] == 'k12': f |= {'bit%d%d' % (b, v['e'] >> b & 1) for b in (12, 13, 14, 15)} | {'n%d' % (v['e'] & 15)}
    else: f |= {'bit%d%d' % (b, v['e'] >> b & 1) for b in (8, 11)}
    return f


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['k12', 'k13']); ap.add_argument('out')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1); ap.add_argument('--keep', type=int, default=0)
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    files, V, tries = synth_files(r), [], 0
    while len(V) < a.n and tries < 3 * a.n:
        tries += 1
        v = vector(r, a.kind)
        try:
            res = run(v, files, make_agent(pyrandom.Random(r.getrandbits(32)), v))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        V.append(dict(v, **res))
    if a.keep and len(V) > a.keep:
        import camp
        camp.features = features
        V = camp.pick_rich(V, a.keep)
    from collections import Counter
    print(len(V), dict(sorted(Counter(x for v in V for x in features(v)).items())), file=sys.stderr)
    json.dump({'files': {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}, 'vectors': V}, open(a.out, 'w'), separators=(',', ':'))


if __name__ == '__main__':
    main()
