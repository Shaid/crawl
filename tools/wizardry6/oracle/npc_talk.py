"""Wizardry 6 (Amiga) pass-19 oracle: the NPC talk unit (JT -32166 = LAB_1B35, JT -32172 = LAB_1B2D, init JT -32178 = LAB_1B2C) run as the
game's own code under Unicorn on the meeting screen of npc.py's `menu` maker (screen4.py's play screen, real fonts / windows / text layer).

Modes:
  meet   LAB_1A1F whole (as npc.py menu --pick) with LAB_1B2C, LAB_17D9 and the talk unit LAB_1B35 run for real: the agent chooses TALK, picks a
         member, types lines (characters, Backspace, Return, over-long lines, lower case, punctuation, clicks that the line reader drops) built
         from the vector's synthetic word lists, and ends the talk with the synthetic end verb; the run stops at the next meeting-menu wait.
  reply  the play screen, LAB_1B2C, the message window LAB_182F, then JT -32172 = LAB_1B2D(member, op, arg) and LAB_1830: the script case-6
         reply with a synthetic keyword table, typed lines until a keyword is found (arg 0) or the first miss (arg 1); its return is recorded.

Stubs (logged): LAB_1848 (a script: answered by the agent, events {'s'}), LAB_1796 (delay), the sound JT (Emu3), and LAB_179C (the talk unit's
key wait: Return or a click ends it, other keys are read and dropped; its blinking marker is not drawn). The message reader (CODE+0x872) is
served from the vector; an id with no text sets A4-22718 and leaves the buffer alone, as LAB_004B does. Everything else is the game's code.

Every word list, topic, reply and keyword table is made up (SYLL letters); no retail text is in a vector. --retail runs the user's fonts,
portraits and messages with made-up typed words that are checked (without printing) not to be any word of the user's dictionary messages,
topic messages or the NPC's record; such a run stores picture hashes only and never types the end verb (it stops after its lines).

Usage: npc_talk.py <meet|reply> OUT.json [--n N] [--seed S] [--retail] [--cover M (M runs, N kept by the answers they reach)]
"""
import json, os, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
from emu import install_cfunc, REPO                 # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from combat4 import c_off, argv                     # noqa: E402
from npc import MENU_TEXT, PICK_TEXT, menu_vector   # noqa: E402

DICT = (0x1b58, 0x1c1e)             # the parser's word-list messages (LAB_1B2C)
TALK_TEXT = [0x5e9] + list(range(0x640, 0x669))
VERB_END = 1                        # class-3 index 1 sets A4-7810 (the end of the talk)


class Done(Exception):
    pass


def emu_class():
    from screen4 import Emu4

    class EmuT(Emu4):
        answers = None

        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            self.answers = set()
        def _msg(self, e, ap):
            mid = self.r16(ap); buf = self.r32(ap + 2)
            if 0x640 <= mid <= 0x668: self.answers.add(mid)
            t = self.msgs.get(str(mid))
            if t is None:
                self.w16(self.a4(-22718), 1)
                return 0
            self.uc.mem_write(buf, t.encode('latin1')[:79] + b'\0')
            self.w16(self.a4(-22718), 0)
            return 0

        def _getkey(self, e, ap):
            k = super()._getkey(e, ap)
            return k & 0xdf if 0x61 <= k < 0x80 else k      # getkey (CODE+0x24fc) upper-cases a..z, as the ports model it
    return EmuT


def install_talk(e, agent):
    """the stubs shared by both modes"""
    e.where = None
    for nm, tag in (('LAB_17BB', 'menu'), ('LAB_17D9', 'pick'), ('LAB_1781', 'line')):
        a = e.code(c_off(nm))
        e.uc.hook_add(UC_HOOK_CODE, (lambda t: lambda uc, ad, sz, ud: setattr(e, 'where', t))(tag), begin=a, end=a)

    def more(e_, ap):
        e.where = 'more'
        e.log.append(['more'])
        while True:
            if e.abort or getattr(e, 'finished', False): return 0
            if not e.pending: e._need()
            if not e.pending: return 0
            ev = e.pending.pop(0)
            e.events.append(ev)
            if 'c' in ev or (ev['k'] & 0xff) == 0x0d: return 0

    def script(e_, ap):
        val = agent(e, {'script': e.r16(ap + 2)})
        e.events.append({'s': val})
        e.log.append(['script', e.r16(ap), e.r16(ap + 2)])
        return val & 0xffff
    install_cfunc(e, c_off('LAB_179C'), more)
    install_cfunc(e, c_off('LAB_1796'), lambda e_, ap: e.log.append(['delay', e.r16(ap)]) and 0)
    install_cfunc(e, c_off('LAB_1848'), script)


def state_of(e, v):
    from screen4 import sha
    n = len(v['party'])
    P = lambda i: e.a4(-17922) + i * 0x1b0
    return {'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'log': e.log,
            'talk': [e.r16(e.a4(d)) for d in range(-7872, -7790, 2)],
            'tabsha': sha(bytes(e.uc.mem_read(e.a4(-7790), -3246 + 7790))),
            'att': [e.r8(P(i) + 360 + v['npc']) for i in range(n)]}


def meet_run(v, files, agent):
    from screen4 import setup4, Abort
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: emu_class()(f, msgs, picks=False))
    e.call(FLUSH)
    for nm in ('LAB_1A13', 'LAB_194A', 'LAB_1A0D', 'LAB_1A1A', 'LAB_17B4', 'LAB_18A5', 'LAB_1776', 'LAB_19A0', 'LAB_19C9',
               'LAB_1975', 'LAB_1972', 'LAB_19D5'):
        install_cfunc(e, c_off(nm), lambda e_, ap: 0)
    install_cfunc(e, c_off('LAB_1769'), e._frame)
    e.log = []
    install_talk(e, agent)
    e.uc.mem_write(e.a4(-8958), bytes.fromhex(v['record']))
    e.w16(e.a4(-8816), v['npc']); e.w16(e.a4(-8808), v['bonus'] & 0xffff); e.w16(e.a4(-8814), 0)
    e.uc.mem_write(e.a4(-7886), bytes(v['keys']) + b'\0')
    e.w16(e.a4(-10596), 0xffff); e.w16(e.a4(-15132), 0xfffe)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 5); e.w16(e.a4(-18608), 5)
    e.set_rng(v['rng'])
    e.agent = agent
    e.finished = False
    try:
        e.call(c_off('LAB_1A1F'), [], max_insn=900_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        if not e.finished: raise
    if e.abort: raise Abort(e.abort)
    return dict(state_of(e, v), events=e.events, _answers=sorted(e.answers))


def reply_run(v, files, agent):
    from screen4 import setup4, Abort
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: emu_class()(f, msgs, picks=False))
    e.call(FLUSH)
    install_cfunc(e, c_off('LAB_1769'), e._frame)
    e.log = []
    install_talk(e, agent)
    e.uc.mem_write(e.a4(-8958), bytes.fromhex(v['record']))
    e.w16(e.a4(-8816), v['npc'])
    e.w8(e.a4(-18592), 0xff)                          # an empty click-region table (the line reader reads keys only)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.set_rng(v['rng'])
    e.agent = agent
    e.finished = False
    try:
        e.call(c_off('LAB_1B2C'), [], max_insn=50_000_000)
        e.call(c_off('LAB_182F'), [], max_insn=50_000_000)
        ret = e.call(c_off('LAB_1B2D'), [v['who'], v['op'], v['arg']], max_insn=900_000_000) & 0xffff
        e.call(c_off('LAB_1830'), [], max_insn=50_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    return dict(state_of(e, v), events=e.events, ret=ret)


# ---- synthetic content ----------------------------------------------------------------------------------------------------------------
LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'


def words(r, n):
    out, seen = [], set()
    while len(out) < n:
        w = ''.join(r.choice(LET) for _ in range(r.randrange(2, 7)))
        if any(w.startswith(x) or x.startswith(w) for x in seen): continue
        seen.add(w); out.append(w)
    return out


def text(r, n):
    return ' '.join(''.join(r.choice(LET) for _ in range(r.randrange(1, 7))) for _ in range(r.randrange(1, n + 1)))


def synth_talk(r, v):
    """the dictionary, the topics and the record fields; returns the vocabulary the agent types from"""
    W = words(r, 160)
    take = lambda n: [W.pop() for _ in range(n)]
    m = v['msgs']
    voc = {'q': take(10), 'c8': take(7), 'p5': take(1), 'p6': take(1), 'c4': take(7), 'pairs': take(10), 'c9': take(11),
           'verbs': take(10), 'c2': take(7)}
    for k, w in enumerate(voc['q']): m[str(0x1b58 + k)] = w
    for k, w in enumerate(voc['c8']): m[str(0x1b76 + k)] = w
    m[str(0x1b80)] = voc['p5'][0]; m[str(0x1b81)] = voc['p6'][0]
    for k, w in enumerate(voc['c4']): m[str(0x1b8a + k)] = w
    for k, w in enumerate(voc['pairs']): m[str(0x1b9e + k)] = w
    for k, w in enumerate(voc['c9']): m[str(0x1bb2 + k)] = w
    for k, w in enumerate(voc['verbs']): m[str(0x1bd0 + k)] = w
    for k, w in enumerate(voc['c2']): m[str(0x1be4 + k)] = w
    if r.random() < 0.2: m[str(0x1b58 + r.randrange(10))] = ''           # an empty slot matches nothing
    # topics: the NPC's at record +104, the common ones at 0x1f40; link byte, word with a plural marker
    topics = []

    def topic(base, n, start):
        for i in range(n):
            st = W.pop()
            kind = r.choice('%%@^')
            if kind == '^' and len(st) >= 2:
                d = r.randrange(0, min(len(st), 9) + 1)
                tail = ''.join(r.choice(LET) for _ in range(r.randrange(0, 4)))
                body = st + '^' + str(d) + tail
                plural = st[:len(st) - d] + tail
            elif kind == '@':
                body, plural = st + '@', st
            else:
                body, plural = st + '%', st + 'S'
            x = r.random()
            link = 0 if (start + i == 0 or x < 0.7) else (r.randrange(1, 4) if x < 0.8 else -r.randrange(1, start + i + 1))
            m[str(base + 5 * i)] = chr(0x20 + link) + body
            topics.append((st, plural))
            for j in range(1, 5):
                x = r.random()
                if x < 0.15: t = ''
                elif x < 0.3: t = '$' + chr(r.randrange(1, 40))
                else: t = r.choice(['', '', '!', '%', '@', '!!']) + text(r, 6) + r.choice(['', ' ^'])
                m[str(base + 5 * i + j)] = t
    nb = r.randrange(0x2000, 0x3000)
    nn = r.choice([0, 1, 2, 3, 5])
    topic(nb, nn, 0)
    topic(0x1f40, r.randrange(1, 5), nn)
    # synonym lines: canonical / alternatives / (canonicals drawn from the lists so a synonym lands in a class)
    pool = voc['q'] + voc['verbs'] + [t[0] for t in topics] + voc['c4'] + voc['c8']
    syn = []
    for k in range(38):
        alts = [W.pop() for _ in range(r.randrange(1, 3))] if len(W) > 4 else ['ZZQ']
        c = r.choice(pool)
        m[str(0x1bf8 + k)] = '/'.join([c] + alts) + '/'
        syn.append((c, alts))
    for i in TALK_TEXT:
        m[str(i)] = text(r, 5) + r.choice(['', ' ^', ' ^ ' + text(r, 2)])
    for i in r.sample(range(0x640, 0x669), 6):
        m[str(i)] = r.choice(['!', '%', '@', '!@']) + m[str(i)]
    m[str(0x5e9)] = text(r, 2) + ' ^' + r.choice(['', ' ' + text(r, 1)])
    # record words +104 (NPC topics), +108 / +110 (verb replies), +112 (rumours)
    rec = bytearray.fromhex(v['record'])
    va, vb = 0x3100, r.choice([0, 0x3101, 0x3101, 0xfff0])
    rid = r.choice([0, 0x3102, 0x3102])
    for off, w in ((104, nb), (108, va), (110, vb), (112, rid)):
        rec[off:off + 2] = w.to_bytes(2, 'big')
    v['record'] = bytes(rec).hex()
    m[str(va)] = text(r, 4); m[str(0x3101)] = text(r, 4)
    if rid:
        pieces = [r.choice(topics)[r.randrange(2)] if r.random() < 0.8 else W.pop() for _ in range(r.randrange(1, 5))]
        m[str(rid)] = chr(r.randrange(1, 6)) + chr(r.randrange(1, 3)) + '/'.join(pieces) + '/'
    return {**voc, 'topics': topics, 'syn': syn}


def make_line(r, voc):
    """a typed line: up to 5 words of the vocabulary or made up (or a sentence pattern), punctuation, the odd lower-case letter"""
    parts = []
    if r.random() < 0.5 and voc.get('c8'):
        tp = voc['topics'][0] if r.random() < 0.4 else r.choice(voc['topics'])
        tw = tp[r.randrange(2)]
        pat = r.choice([['c8', 'q', 'T'], ['q', 'c8', 'T'], ['c8', 'T'], ['q', 'c4', 'T'], ['c4', 'T'], ['p6', 'q', 'T'], ['q', 'T', 'c8'],
                        ['c4', 'q', 'T'], ['q', 'pairs', 'T'], ['c9', 'q'], ['q', 'c9'], ['q', 'q', 'T'], ['T', 'T'], ['q', 'T', 'p5']])
        for x in pat:
            if x == 'T': parts.append(tw)
            elif x == 'pairs': parts.append(r.choice(voc['pairs'][::2]))
            elif x == 'q' and r.random() < 0.5: parts.append(voc['q'][min(r.choice([0, 0, 1, 2, 3, 9]), len(voc['q']) - 1)])
            elif x == 'c8' and r.random() < 0.4: parts.append(voc['c8'][min(r.choice([0, 1]), len(voc['c8']) - 1)])
            else: parts.append(r.choice(voc[x]))
    for _ in range(0 if parts else r.randrange(1, 6)):
        x = r.random()
        if x < 0.25: w = r.choice(voc['q'])
        elif x < 0.5: t = r.choice(voc['topics']); w = t[r.randrange(2)]
        elif x < 0.6: w = r.choice(voc['verbs'][:1] + voc['verbs'][2:])
        elif x < 0.7: c, alts = r.choice(voc['syn']); w = r.choice(alts)
        elif x < 0.8: w = r.choice(voc['c4'] + voc['c8'] + voc['c9'] + voc['c2'] + voc['pairs'][::2])
        elif x < 0.85: w = r.choice(voc['p5'] + voc['p6']) + ('' if voc.get('retail') else ''.join(r.choice(LET) for _ in range(r.randrange(0, 3))))
        elif voc.get('retail'): w = r.choice(voc['q'])          # the user's files: checked made-up words only
        else: w = ''.join(r.choice(LET) for _ in range(r.randrange(1, 6)))
        parts.append(w)
    if voc.get('retail'):                 # the user's files: whole words within the reader's limit (no word cut short)
        while len(' '.join(parts)) > 20 and len(parts) > 1: parts.pop()
        if len(parts[0]) > 20: parts = [r.choice(voc['q'])]
    s = ' '.join(parts) + r.choice(['', '', '?', '?', '.', '!', ','])
    if r.random() < 0.15: s = s.lower()
    if r.random() < 0.1: s = '  ' + s
    return s


def key_script(r, s, mouse, voc=None):
    """the keys for a typed line: characters, a Backspace now and then, the odd ignored key / click, Return"""
    out = []
    for ch in s:
        if r.random() < 0.05: out += [{'k': ord(r.choice(LET))}, {'k': 8}]
        if r.random() < 0.02: out.append({'k': r.choice([0x01, 0x1b, 0x9b])})
        if r.random() < 0.02: out.append({'c': [r.randrange(320), r.randrange(200)]})
        out.append({'k': ord(ch)})
    if r.random() < 0.05: out = [{'k': 8}] + out
    if r.random() < 0.05:                                                           # past the line's length
        # past the reader's limit; on the user's files blanks only, so no word is cut short at the limit
        fill = ' ' * 45 if voc and voc.get('retail') else ''.join(r.choice(LET) for _ in range(40))
        out += [{'k': ord(ch)} for ch in fill]
    return out + [{'k': 13}]


def make_agent(r, v, voc, retail, mode):
    st = {'talks': 0, 'lines': 0, 'queue': [], 'maxlines': r.randrange(1, 9), 'ended': False}
    keys = v['keys']

    def line(e):
        if not st['queue']:
            st['lines'] += 1
            if mode == 'reply':
                kw = v['kw']
                if st['lines'] >= st['maxlines'] or r.random() < 0.3:
                    w = r.choice(kw)
                    s = (r.choice(['', make_line(r, voc)[:6] + ' ']) + w + ' ' + make_line(r, voc))[:16]
                else: s = make_line(r, voc)
            elif st['lines'] > st['maxlines'] and not retail:
                s = r.choice(['', make_line(r, voc) + ' ']) + voc['verbs'][VERB_END]
                st['ended'] = True
            else: s = make_line(r, voc)
            st['queue'] = key_script(r, s, e.mouse, voc)
        return st['queue'].pop(0)

    def agent(e, w):
        if 'script' in w:
            return 1 if r.random() < 0.08 else r.choice([0, 0, 2])
        where = e.where
        if where == 'line':
            if retail and mode == 'meet' and st['lines'] > st['maxlines'] and not st['queue']:
                e.finished = True; e.uc.emu_stop(); return {'k': 13}
            return line(e)
        if where == 'more':
            return {'c': [r.randrange(320), r.randrange(200)]} if e.mouse and r.random() < 0.4 else {'k': r.choice([13, 13, 0x41])}
        regs = w['regions']
        if where == 'pick':
            np_ = e.r16(e.a4(-15306))
            if e.mouse and regs:
                x0, y0, x1, y1 = regs[r.randrange(min(np_, len(regs)))]
                return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), y0 * 8 + 3]}
            st.setdefault('pk', [keys[4]] + [keys[r.choice([3, 3, 4])] for _ in range(r.randrange(0, 3))] + [keys[5]])
            if not st['pk']: st['pk'] = [keys[5]]
            return {'k': st['pk'].pop(0)}
        # the meeting menu: TALK until the talk has been held, then stop
        st.pop('pk', None)
        if st['ended'] or st['talks'] > 3:
            e.finished = True; e.uc.emu_stop(); return {'k': keys[0]}
        st['talks'] += 1
        if e.mouse and regs:
            x0, y0, x1, y1 = regs[0]
            return {'c': [x0 * 8 + 2, y0 * 8 + 3]}
        return {'k': keys[5]}
    return agent


def vector(r, retail, mode):
    v = menu_vector(r, retail)
    v['pickReal'] = True
    for mm in v['party']:
        mm['menu'][str(360 + v['npc'])] = r.choice([1, 11, 30, 50, 0x40, 0x9c]) if r.random() < 0.92 else 0
        mm['menu'][str(417)] = mm['cond'] = r.choice([0, 0, 0, 0, 1])
    if not retail:
        from screen4 import synth_text
        v['msgs'].update({str(i): synth_text(r, 9) for i in PICK_TEXT})
    return v


def retail_words(msgs, rec_hex):
    """every word of the user's dictionary, topic and record messages, as a set (never printed or stored)"""
    out = set()
    ids = list(range(*DICT)) + [0x1f40 + 5 * i for i in range(200)]
    for i in ids:
        t = msgs.get(str(i))
        if t: out.update(x.strip('/%@^0123456789') for x in t.replace('/', ' ').replace('^', ' ').replace('%', ' ').replace('@', ' ').split())
    rec = bytes.fromhex(rec_hex)
    for off in (104,):
        b = int.from_bytes(rec[off:off + 2], 'big')
        for i in range(60):
            t = msgs.get(str((b + 5 * i) & 0xffff))
            if t: out.update(t[1:].replace('^', ' ').replace('%', ' ').replace('@', ' ').split())
    return {x.upper() for x in out if x}


def make(mode, n, seed, retail=False, cover=0):
    """n vectors; with `cover` > n, `cover` runs of which n are kept: first greedily by the answer messages (0x640..0x668) each run loaded,
    then in run order"""
    from screen import synth_files, retail_files
    from screen4 import Abort
    import base64
    r = pyrandom.Random(seed)
    files = retail_files() if retail else synth_files(r)
    msgs_all = {}
    if retail:
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    V = []
    tries = 0
    want = max(n, cover)
    while len(V) < want and tries < 4 * want:
        tries += 1
        v = vector(r, retail, mode)
        if retail:
            # the user's own record is not used: a synthetic record with the user's topic base range left as the game's messages
            v['msgs'] = msgs_all
            voc = {k: [''.join(r.choice(LET) for _ in range(r.randrange(4, 8))) for _ in range(12)]
                   for k in ('q', 'c8', 'p5', 'p6', 'c4', 'pairs', 'c9', 'verbs', 'c2')}
            rec = bytearray.fromhex(v['record'])
            for off, w in ((104, r.randrange(0x2000, 0x3000)), (108, r.randrange(0x2000, 0x3000)), (110, 0), (112, 0)):
                rec[off:off + 2] = w.to_bytes(2, 'big')
            v['record'] = bytes(rec).hex()
            known = retail_words(msgs_all, v['record'])
            for k in voc: voc[k] = [w for w in voc[k] if w not in known and not any(w.startswith(x) or x.startswith(w) for x in known if x)]
            if not all(voc.values()): continue
            voc['topics'] = [(w, w) for w in voc['q']]; voc['syn'] = [(w, [w]) for w in voc['c4']]; voc['retail'] = True
            v['keys'] = [ord(ch) for ch in msgs_all.get(str(0x5dc), '')]
            if len(v['keys']) < 6: continue
        else:
            voc = synth_talk(r, v)
        if mode == 'reply':
            v['who'] = r.randrange(len(v['party']))
            v['arg'] = r.choice([0, 0, 1])
            if retail:
                v['op'] = next(i for i in range(0x7ff0, 0x7000, -8) if all(str(i + j) not in msgs_all for j in range(8)))   # no id of the user's
                kw = voc['q'][:3]
                v['msgs'] = dict(msgs_all)
            else:
                v['op'] = r.randrange(0x3200, 0x3f00)
                kw = r.sample(voc['q'] + voc['verbs'] + [t[1] for t in voc['topics']] + [w for c, a in voc['syn'] for w in a], 4)
            table = ''.join(chr(r.randrange(1, 40)) + w + '/' for w in kw)
            v['msgs'][str(v['op'])] = table
            for j in range(2, 2 + r.randrange(0, 3)): v['msgs'][str(v['op'] + j)] = text(r, 6)
            v['kw'] = kw
            if not retail:      # LAB_1B2D's prompt buffer is 20 bytes (a pointer follows it): a shorter prompt
                v['msgs'][str(0x5e9)] = ''.join(r.choice(LET) for _ in range(r.randrange(1, 7))) + ' ^'
        try:
            run = meet_run if mode == 'meet' else reply_run
            res = run(v, files, make_agent(pyrandom.Random(r.getrandbits(32)), v, voc, retail, mode))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        out = dict(v, **res)
        if retail:
            out.pop('msgs', None); out.pop('keys', None)      # the user's key string is read from their messages by the test
            out['msgsExtra'] = {k: x for k, x in v['msgs'].items() if k not in msgs_all}
        V.append(out)
    if len(V) > n:
        keep, got = [], set()
        while True:
            i = max(range(len(V)), key=lambda j: -1 if j in keep else len(set(V[j].get('_answers', [])) - got))
            if i in keep or not set(V[i].get('_answers', [])) - got: break
            keep.append(i); got |= set(V[i]['_answers'])
        keep += [j for j in range(len(V)) if j not in keep][:max(0, n - len(keep))]
        V = [V[j] for j in sorted(keep)]
    for x in V: x.pop('_answers', None)
    head = {'retail': retail, 'mode': mode}
    if not retail: head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    return dict(head, vectors=V)


if __name__ == '__main__':
    mode, outp = sys.argv[1], sys.argv[2]
    out = make(mode, argv('--n', 30), argv('--seed', 1), '--retail' in sys.argv, argv('--cover', 0))
    print(len(out['vectors']), 'vectors')
    json.dump(out, open(outp, 'w'), separators=(',', ':'))
