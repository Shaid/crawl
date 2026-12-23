"""Wizardry 6 (Amiga) pass-31 oracle: the roster maintenance screens (state 0x10), LAB_1285 (CODE+0x308ca), game-rules section 36.

The play windows are made as screen.py makes them, then LAB_1285 runs whole under Unicorn: its windows and frame (LAB_1250 / LAB_1072), the item menu
LAB_105D with the input loop LAB_1047, create LAB_1251 up to the creation screens, the name line LAB_104D with LAB_124A / LAB_1245 / LAB_124F, the
picker LAB_126D / LAB_1265, the record screen LAB_1256, view LAB_1264, delete LAB_125C, rename LAB_125F, portrait LAB_1262 / LAB_122E. PCFILE.DBS is
read and written through the game's own open / seek / read / write calls on a file held in memory (never the user's file).

Replaced: key ready / getkey (scripted), the click (put where the input handler leaves it, at the hit test), input flush and timer requests (no-op), the sound player
and the timed delay LAB_005E's routine CODE+0xb58 (logged with the display), the creation screens LAB_123C (logged with name and slot; not run).

Synthetic in every committed vector: fonts, portraits, all text, the pens A4-31916, the delay word, the roster file and its characters.
--retail keeps the user's fonts, portraits, text and pens (hashes only; the characters are made up).

Usage: training.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import base64, hashlib, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import ScreenEmu, synth_files, retail_files, member_bytes, synth_member, FLUSH, NREC, FONT_LOAD, SYLL
from w6 import *  # noqa: F401,F403
from combat4 import c_off
from unicorn import UC_HOOK_CODE

CLICK_FLAG, CLICK_X, CLICK_Y = 0x22b4, 0x22b6, 0x22b8
MESSAGES = os.path.join(ASSETS, 'data', 'messages-full.json')
IDS = [0x3e8, 0x461, 0x462, 0x463, 0x464, 0x465, 0x466, 0x467, 0x468, 0x469] + list(range(0x46a, 0x470)) + \
    [0x44c, 0x44e, 0x453, 0x456, 0x458, 0x459, 0x45f] + list(range(0x64, 0x6f)) + list(range(0x78, 0x86)) + [0x8c, 0x8d] + \
    list(range(0xc8, 0xd6)) + list(range(0x320, 0x3ac))
NSLOT = 16


def sha(b): return hashlib.sha256(bytes(b)).hexdigest()[:16]


class Emu(ScreenEmu):
    STUB_CREATE = True          # creation.py (pass 32) runs the creation screens

    def __init__(self, files, msgs, retail):
        super().__init__(files, msgs)
        self.events, self.pending, self.agent, self.abort, self.log = [], None, None, None, []
        self.deliver, self.ctx, self.names = False, 'menu', {}
        install_cfunc(self, 0x23cc, self._keyready)
        install_cfunc(self, 0x24fc, self._getkey)
        install_cfunc(self, 0x253a, lambda e, ap: 0)          # input flush
        install_cfunc(self, 0x2558, lambda e, ap: 0)          # timer request after a click
        install_cfunc(self, 0x257e, lambda e, ap: 0)
        install_cfunc(self, 0xc86, self._sound)
        install_cfunc(self, 0xb58, self._delay)
        if self.STUB_CREATE: install_cfunc(self, c_off('LAB_123C'), self._create)
        install_cfunc(self, 0x5564a, self._write)
        self.uc.hook_add(UC_HOOK_CODE, self._hit, begin=self.code(0x4338), end=self.code(0x4338))
        for label, name in (('LAB_105D', 'menu'), ('LAB_126D', 'roster'), ('LAB_122E', 'portrait'), ('LAB_104D', 'line'), ('LAB_1257', 'press')):
            a = self.code(c_off(label))
            self.uc.hook_add(UC_HOOK_CODE, lambda uc, a_, s_, u_, n=name: setattr(self, 'ctx', n), begin=a, end=a)

    def _open(self, e, ap):
        fd = super()._open(e, ap)
        if fd != 0xffff: self.names[fd] = self.open_log[-1]
        return fd

    def _write(self, e, ap):
        fd, buf, n = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        data, pos = self.fds[fd]
        data = bytearray(data)
        data[pos:pos + n] = bytes(self.uc.mem_read(buf, n))
        self.fds[fd] = (bytes(data), pos + n)
        self.vfiles[self.names[fd]] = bytes(data)
        self.log.append(['write', pos, n])
        return n

    def _sound(self, e, ap):
        self.log.append(['sound', self.r16(ap)])
        return 0

    def _delay(self, e, ap):
        self.log.append(['delay', self.r16(ap), sha(self.picture())])
        return 0

    def _create(self, e, ap):
        p, name = self.r32(ap), b''
        while self.r8(p):
            name += bytes([self.r8(p)]); p += 1
        self.log.append(['create', name.decode('latin1'), self.r16(ap + 4)])
        return 0

    def regions(self):
        out, a = [], self.a4(-18592)
        for k in range(16):
            b = bytes(self.uc.mem_read(a + 4 * k, 4))
            if b[0] == 0xff: break
            out.append(list(b))
        return out

    def _need(self):
        w = {'pic': sha(self.picture()), 'regions': [] if self.ctx == 'line' else self.regions()}
        ev = self.agent(self, w)
        if ev is None:
            self.abort = 'end'; self.uc.emu_stop(); return
        self.events.append(dict(ev, w=w, ctx=self.ctx))
        self.pending = dict(ev)

    def _keyready(self, e, ap):
        if self.abort: return 0
        if self.pending is None:
            self._need()
            if self.pending is None: return 0
        if 'c' in self.pending:
            self.deliver = True
            return 0
        return 1

    def _getkey(self, e, ap):
        if self.pending is None:
            self._need()
            if self.pending is None: return 13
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
def synth_text(r, lo, hi):
    return ''.join(r.choice(SYLL) for _ in range(r.randrange(lo, hi + 1)))


def synth_msgs(r, keys):
    m = {str(0x3e8): ''.join(chr(c) for c in keys)}
    def put(ids, lo, hi):
        for k in ids: m[str(k)] = synth_text(r, lo, hi)
    put([0x461, 0x462, 0x463, 0x469], 3, 30); put([0x464], 2, 8); put([0x465], 3, 20); put([0x466, 0x467], 1, 3)
    put(range(0x46a, 0x470), 1, 11); put([0x44c, 0x468], 2, 14); put([0x44e, 0x456, 0x458, 0x459], 3, 18); put([0x45f, 0x453], 2, 14)
    put(range(0x64, 0x6f), 3, 9); put(range(0x78, 0x86), 3, 9)
    for k in (0x8c, 0x8d): m[str(k)] = synth_text(r, 1, 3).strip() or 'Q'
    put(range(0xc8, 0xcc), 1, 6); put(range(0xcc, 0xd4), 3, 3); put([0xd4, 0xd5], 2, 3); put(range(0x320, 0x3ac), 0, 12)
    return m


def character(r, name=None):
    b = bytearray(member_bytes(synth_member(r)))
    b[0:8] = bytes(8)
    nm = (name or ''.join(r.choice(SYLL[:-1]) for _ in range(r.choice([1, 3, 5, 6, 7])))).encode()
    b[0:len(nm)] = nm
    big = lambda: r.choice([r.randrange(0, 100), r.randrange(0, 100000), r.randrange(0, 0x7fffffff)])
    struct.pack_into('>III', b, 8, r.randrange(0, 40000), big(), big())
    for o in (24, 26, 28, 30, 36, 38):
        struct.pack_into('>h', b, o, r.choice([r.randrange(0, 30), r.randrange(0, 1000), r.randrange(0, 30000), -r.randrange(1, 30)]))
    for k in range(12):
        struct.pack_into('>h', b, 40 + 2 * k, r.choice([0, r.randrange(0, 99), r.randrange(0, 1500)]))
    for k in range(8): b[300 + k] = r.choice([r.randrange(0, 19), r.randrange(0, 120)])
    b[412] = r.randrange(42); b[413] = r.randrange(11); b[414] = r.randrange(2); b[415] = r.randrange(14); b[416] = r.randrange(10)
    return bytes(b)


def make_vector(r, retail):
    n = r.choice([0, 1, 1, 2, 3, 5, 7, 8, 12, 16])
    slots = r.sample(range(NSLOT), n)
    flags = [0] * NSLOT
    for s in slots: flags[s] = 1
    if n == 16 and r.random() < 0.3: flags[r.choice(slots)] = 2
    names = r.sample([a + b for a in 'BDKLMR' for b in ('AR', 'EN', 'IK', 'OSH', 'UNA')], n)
    records = {str(s): character(r, names[i]).hex() for i, s in enumerate(slots)}
    v = {'flags': flags, 'records': records, 'mouse': r.choice([0, 1]), 'slots': r.choice([16, 16, 16, 12])}
    if not retail:
        keys = r.sample([c for c in range(0x21, 0x30)], 6)
        v['keys'] = keys
        v['msgs'] = synth_msgs(r, keys)
        v['pens'] = [r.choice([1, 3, 5, 9, 15, 17, 18, 19]) for _ in range(6)]
        v['delay'] = r.randrange(1, 40)
    return v


def pcfile(v):
    head = struct.pack('>HHI', NREC, v['slots'], 24) + bytes(v['flags'])
    body = b''.join(bytes.fromhex(v['records'].get(str(s), '00' * NREC)) for s in range(NSLOT))
    return head + body


SHARED = {}


def setup(v, retail):
    msgs = v.get('msgs')
    if retail:
        all_ = json.load(open(MESSAGES))['messages']
        msgs = {str(k): all_[str(k)] for k in IDS if str(k) in all_}
    files = dict(retail_files() if retail else SHARED)
    files['pcfile.dbs'] = pcfile(v)
    e = Emu(files, msgs, retail)
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    e.run_range(0x4de0, 0x4e06)
    e.run_range(0x5816, 0x5984)
    if not retail:
        for k, x in enumerate(v['pens']): e.w16(e.a4(-31916) + 2 * k, x)
        e.w16(e.a4(-18604), v['delay'])
    e.uc.mem_write(e.a4(-29130), struct.pack('>HHI', NREC, v['slots'], 24) + bytes(v['flags']))
    e.w16(e.a4(-15306), 0)
    e.w16(e.a4(-18598), v['mouse']); e.w16(e.a4(-18594), 0); e.w16(e.a4(-10456), 1)
    return e


def make_agent(r, v, keys, msgs):
    limit = r.choice([8, 14, 22, 30, 45, 60])
    st = {'n': 0, 'moved': False, 'queue': []}
    names = [bytes.fromhex(x)[:8].split(b'\0')[0] for x in v['records'].values()]

    def agent(e, w):
        st['n'] += 1
        ctx, regs, tired = e.ctx, w['regions'], st['n'] > limit
        if st['queue']: return st['queue'].pop(0)
        if st['n'] > limit + 40: return None
        mouse = v['mouse']

        def click(reg):
            x0, y0, x1, y1 = reg
            return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}
        if ctx == 'line':
            if names and r.random() < 0.35:
                q = [{'k': c} for c in r.choice(names)]
            else:
                q = [{'k': r.choice([0x41, 0x42, 0x5a, 0x20, 0x30, 0x39, 0x7f, 8, 8, 9, 27, 0x61, 0xe9])} for _ in range(r.choice([0, 1, 2, 3, 5, 7, 10]))]
            q.append({'k': 13})
            st['queue'] = q[1:]
            return q[0]
        if mouse and r.random() < 0.05: return {'c': [r.randrange(320), r.randrange(200)]}
        if r.random() < 0.05: return {'k': 0x7f}
        if ctx == 'press':
            if mouse and r.random() < 0.6: return {'c': [r.randrange(320), r.randrange(200)]}
            return {'k': r.choice([13, 13, 13, keys[5], 0x41])}
        if ctx == 'menu':
            yesno = e.r16(e.a4(-18592) + 0) is not None and len(regs) == 2 and regs[0][1] == 21 and regs[1][1] == 21 and regs[1][0] - regs[0][0] == 4
            if mouse and regs:
                if yesno: return click(regs[r.choice([0, 1])])
                return click(regs[-1] if tired else r.choice(regs[:-1] or regs))
            if tired and not yesno:                       # to the exit item: the last column, the lower row
                st['queue'] = [{'k': keys[k]} for k in (3, 3, 3, 4, 5)]
                return st['queue'].pop(0)
            k = r.choice([1, 1, 1, 2, 2, 3, 4, 5, 5])
            if k != 5: st['moved'] = True
            elif not yesno and not st['moved']: k = r.choice([1, 2])
            else: st['moved'] = False
            return {'k': keys[k]}
        if ctx == 'roster':
            if mouse and regs: return click(regs[r.choice([0, 0, 0, 1, 2, 2, 2, 3])])
            return {'k': keys[5 if tired else r.choice([1, 2, 3, 4, 4, 4, 5, 5])]}
        if ctx == 'portrait':
            if mouse and regs: return click(regs[2] if tired else regs[r.choice([0, 0, 1, 1, 1, 2])])
            return {'k': keys[5 if tired else r.choice([1, 1, 3, 3, 3, 2, 5])]}
        raise AssertionError(ctx)
    return agent


def run(v, retail, r):
    e = setup(v, retail)
    e.call(FLUSH)
    keys = v.get('keys')
    if retail:
        keys = [ord(c) for c in e.msgs['1000']][:6]
    e.agent = make_agent(r, v, keys, e.msgs)
    done = False
    try:
        e.call(c_off('LAB_1285'), [], max_insn=900_000_000)
        done = e.abort is None
    except RuntimeError:
        if e.abort != 'end': raise
    v['events'] = e.events
    out = {'flags': list(e.uc.mem_read(e.a4(-29122), NSLOT)), 'file': sha(e.vfiles['pcfile.dbs']), 'record': sha(e.uc.mem_read(e.a4(-10452), NREC)),
           'fixedPool': e.r16(e.a4(-10456)), 'log': [x for x in e.log if x[0] != 'write'], 'writes': [x[1:] for x in e.log if x[0] == 'write']}
    if done:
        e.call(FLUSH)
        out['final'] = sha(e.picture())
    v['done'] = done
    v['out'] = out
    return v


def features(v):
    f = {'m%d' % v['mouse'], 'done%d' % v['done'], 'slots%d' % v['slots'], 'n%d' % min(8, sum(1 for x in v['flags'] if x))}
    for l in v['out']['log']: f.add('%s%s' % (l[0], l[1] if l[0] == 'sound' else ''))
    for w in v['out']['writes']: f.add('write%d' % w[1])
    for ev in v['events']:
        g = ev['w']['regions']
        f.add('%s_%d_%s' % (ev['ctx'], v['mouse'], 'c' if 'c' in ev else 'k'))
        f.add('regs%d_%d_%d' % (len(g), v['mouse'], 'c' in ev))
        if len(g) == 2 and g[0][1] == 21: f.add('yesno%d' % v['mouse'])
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
    out = a[0]
    opt = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    n, seed, keep = opt('--n', 100), opt('--seed', 1), opt('--keep', 0)
    retail = '--retail' in a
    res = {'retail': retail, 'vectors': []}
    if not retail:
        SHARED.update(synth_files(pyrandom.Random(seed)))
        res['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(SHARED.items())}
    for k in range(n):
        r = pyrandom.Random(seed * 100003 + k)
        v = make_vector(r, retail)
        res['vectors'].append(run(v, retail, r))
    V = res['vectors']
    cover = set()
    for v in V: cover |= features(v)
    if keep: res['vectors'] = pick(V, keep)
    json.dump(res, open(out, 'w'), separators=(',', ':'))
    print(len(V), 'run,', len(res['vectors']), 'kept;', sum(len(v['events']) for v in V), 'waits;', sum(v['done'] for v in V), 'left by exit;', sorted(cover))


if __name__ == '__main__':
    main()
