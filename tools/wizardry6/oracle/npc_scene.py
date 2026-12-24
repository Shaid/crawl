"""Wizardry 6 (Amiga) pass-21 oracle (game-rules section 26): the NPC meeting's picture, scene, greeting box and pauses, run as the game's
own code under Unicorn on the play screen (screen3.py's Emu3 set-up: Bane's window code, fonts, the drawing BitMap and the cel drawer).

Families:
  scene  the NPC picture LAB_194A (CODE+0x4520c: LAB_1764 the picture into slot 4, the grid, LAB_1709 the animation, the sound choice,
         LAB_1776(0) the slide-in with its row-18 line) and then a script of scene operations as the meeting runs them: whole frames LAB_1774,
         single steps of the frame machine LAB_1769, a second picture into another column (script case 4: LAB_1764 + the grid word +
         LAB_1709 + LAB_1774), a column cleared, the flag A4-8960 and the forced sequences A4-9060 (script cases 43 / 44), and at the end the
         slide-out LAB_1776(1) and the release LAB_1A1A. The scene's own routines (LAB_170F the parts' cels, LAB_171E the sorted insert,
         LAB_1724 one cell, LAB_172F one entry, the cel drawer LAB_0229) run for real. Logged: every present (the drawing BitMap's hash, the
         generator, the timer waits since the previous present), redraws, sounds, the sample load LAB_1737; the memory state after every
         operation; the display after LAB_194A (its row-18 line).
  box    the greeting box LAB_17B4(msg, mode) (CODE+0x40944) with its line printer LAB_17A7 (controls ! % # & ] @ and the $ / ^ columns) and
         the end LAB_17A4, on synthetic messages (ids up to the first missing one); the key wait LAB_179C, the pause LAB_1796 and the scene
         calls LAB_1764 / LAB_1709 / LAB_1774 are logged stubs (the display's hash at each wait, as it stands: no flush, the grid word at each frame).
  pause  the pause LAB_1796(n) (CODE+0x406b8): n x 10 scene steps LAB_1769 (a counting stub), ended by the mouse button (JT -32604) or
         Return (JT -32538 / -32532; another key is read and dropped), with the input flush JT -32526.
  closing  the closing text LAB_1835(msg, arg) (CODE+0x41fdc; script case 41: the game's endings) whole, with its window, line printer LAB_1831,
         blinking mark and the close, with or without the talk unit's window (LAB_182F) open before it, on synthetic messages. The polls (mouse JT
         -32604, key ready -32538, key -32532) are scripted by pass; logged: the display at every pass where it changed; the display after the next
         flush, the position and state words, every member's +408 and the return.
  meeting  (pass 23, w6-npc-scene-rng) a whole meeting with the scene live: npc.py's menu family (LAB_1A1F whole on the play screen, LAB_19EB,
         LAB_17BB, LAB_178E; the member pick and the scripts answered by the agent; LAB_1A13 / LAB_1A0D / LAB_1A1A, the box, the talk unit and the
         other actions no-ops) with LAB_194A (picture, LAB_1709, sound choice, LAB_1776(0)), the frame machine LAB_1769 in the input waits and
         LAB_1776(1) at the end run as the game's code. LAB_1A13's scene set-up is written by the run (as the scene family). Logged at every input
         wait: the display, the regions and the generator; at the end the display, the scene's memory, the state words and the generator.

Replaced (OS / timing / I/O): the timer wait CODE+0x257e (counted), the sound player CODE+0xc86, the 3D view redraw CODE+0xa810 (a synthetic
background), LoadRecord CODE+0x9fc (section 8 from the vector), the path builder CODE+0xf66, the message fetch CODE+0x872, free CODE+0x555fe,
the sample loader LAB_1737 (file I/O into the sound buffer; logged with its number; its first write, A4-15098 = the number, kept).

Committed vectors hold no retail bytes (synthetic fonts, portraits, text, pictures, section-8 records); --retail runs (the user's fonts,
MON<NN>.PIC and section-8 records; made-up NPC records and messages) keep hashes only.
Usage: npc_scene.py scene|box|pause|closing|meeting OUT.json [--n N] [--seed S] [--retail]
"""
import base64, json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import ScreenEmu, setup, synth_files, retail_files, make_vector, SYLL, FLUSH
from screen3 import Emu3, background, synth_pool, retail_pool, sha, SEC8_SIZE, WIDE
from combat4 import c_off
from w6 import *  # noqa: F401,F403

REC = -8958


class EmuS(Emu3):
    """Emu3 with the timer wait counted, free and the sample loader stubbed"""
    def __init__(self, files, msgs, sec8=None, bg=0, rows=1):
        ScreenEmu.__init__(self, files, msgs)
        self.log = []
        self.sec8 = sec8 or {}
        self.bg, self.rows = bg, rows
        self.waits = 0
        self.missing = None
        install_cfunc(self, 0x257e, self._wait)
        install_cfunc(self, 0xc86, lambda e, ap: self.log.append(['sound', self.r16(ap)]) and 0)
        install_cfunc(self, 0xa810, self._redraw)
        install_cfunc(self, 0x9fc, self._load)
        install_cfunc(self, 0xf66, lambda e, ap: self.r32(ap))
        install_cfunc(self, 0x555fe, lambda e, ap: 0)
        install_cfunc(self, c_off('LAB_1737'), self._sample)
        self.snap = False

    def _sample(self, e, ap):
        # LAB_1737's first instruction (it stores its argument in A4-15098) is kept; the rest is file I/O into the sound buffer
        self.w16(self.a4(-15098), self.r16(ap))
        self.log.append(['sample', self.r16(ap)])
        return 0

    def _wait(self, e, ap):
        self.waits += 1
        return 0

    def _present(self, e, ap):
        ScreenEmu._present(self, e, ap)
        if self.snap:
            self.log.append(['present', self.drawsha(), list(self.rng()), self.waits])
            self.waits = 0
        return 0

    def _msg(self, e, ap):
        mid = self.r16(ap); buf = self.r32(ap + 2)
        if self.missing is not None and str(mid) not in self.msgs:
            self.uc.mem_write(buf, b'\0')
            self.w16(self.a4(-22718), 1)
            return 0
        return ScreenEmu._msg(self, e, ap)


# ---------------------------------------------------------------------------------------------------------------------------------
# scene

def scene_state(e):
    A = lambda d, n: bytes(e.uc.mem_read(e.a4(d), n)).hex()
    ents = [bytes(e.uc.mem_read(e.r32(e.a4(-15238) + 4 * k), 24)).hex() for k in range(12)]
    return {'grid': A(-15160, 20), 'jx': A(-15124, 10), 'jy': A(-15114, 10), 'anim': A(-11936, 200), 'slots': A(-15096, 10),
            'slotFlags': A(-15086, 10), 'count': e.r16(e.a4(-15190)), 'phase': e.r16(e.a4(-15132)), 'toggle': e.r16(e.a4(-11736)),
            'entries': ents, 'snd': e.r16(e.a4(-8814)), 'sample': e.r16(e.a4(-15098)), 'rng': e.rng()}


def run_scene(v, files, pics, sec8):
    f = dict(files)
    for p, b in pics.items():
        f[f'mon{p:02d}.pic'] = b
    e = setup(v, f, EmuS)
    e.sec8 = sec8; e.bg = v['bg']; e.rows = 1
    e.call(FLUSH)
    if v.get('tables'):
        e.uc.mem_write(e.a4(-31744), bytes(v['tables'][:10]))
        e.uc.mem_write(e.a4(-31724), bytes(v['tables'][10:26]))
    for k in range(12):                                   # LAB_1A13: the scene list, 12 x 24 bytes, key 0xff
        a = e.alloc(24); e.w32(e.a4(-15238) + 4 * k, a); e.w8(a + 20, 0xff)
    e.uc.mem_write(e.a4(-15096), bytes(v['slots']))
    e.uc.mem_write(e.a4(-15086), bytes(v['slotFlags']))
    for k in range(3): e.w8(e.a4(-15096) + 4 + k, 0xff)  # LAB_1A13
    for k in range(10): e.w8(e.a4(-15124) + k, 0); e.w8(e.a4(-15114) + k, 0)
    e.uc.mem_write(e.a4(-15160), bytes(20))
    e.uc.mem_write(e.a4(-11936), bytes(v['anim']))
    e.uc.mem_write(e.a4(-9060), bytes(100))
    e.w16(e.a4(-8960), 0)
    e.w16(e.a4(-11736), v['toggle0']); e.w16(e.a4(-15132), 0xfffe); e.w16(e.a4(-15190), 0)
    rec = bytearray(142); rec[135] = v['pic']; rec[140] = v['snd'] & 0xff
    e.uc.mem_write(e.a4(REC), bytes(rec))
    e.w16(e.a4(-15098), v['sample0'] & 0xffff)
    e.w16(e.a4(-8814), v['snd0'] & 0xffff)
    e.set_rng(v['rng'])
    e.snap = True; e.log = []; e.waits = 0
    e.call(c_off('LAB_194A'))
    e.call(FLUSH)
    opened = {'display': sha(e.picture()), 'state': scene_state(e)}
    states = []
    for op in v['ops']:
        k = op[0]
        if k == 'frame': e.call(c_off('LAB_1774'))
        elif k == 'steps':
            for _ in range(op[1]): e.call(c_off('LAB_1769'))
        elif k == 'pic':                                  # script case 4 with a picture: LAB_1764(pic, slot), grid[col] = slot, LAB_1709(slot, col), LAB_1774
            _, pic, slot, col = op
            e.call(c_off('LAB_1764'), [pic, slot])
            e.w16(e.a4(-15160) + 2 * col, slot)
            e.call(c_off('LAB_1709'), [slot, col])
            e.call(c_off('LAB_1774'))
        elif k == 'clear':
            e.w16(e.a4(-15160) + 2 * op[1], 0)
            e.call(c_off('LAB_1774'))
        elif k == 'f8960': e.w16(e.a4(-8960), op[1])
        elif k == 'force': e.w16(e.a4(-9060) + op[1], op[2])
        elif k == 'end': e.call(c_off('LAB_1776'), [1])
        elif k == 'free': e.call(c_off('LAB_1A1A'))
        states.append(scene_state(e))
    return {'opened': opened, 'states': states, 'log': e.log}


def make_scene(r, retail, pool):
    v = make_vector(r, retail)
    pics, _ = pool
    picks = sorted(pics)
    v['msgs'][str(0x7e9)] = ''.join(r.choice(SYLL) for _ in range(r.randrange(0, 18)))
    v['tables'] = None if retail else [r.randrange(0, 40) for _ in range(10)] + [r.randrange(0, 30) for _ in range(16)]
    v.update(bg=r.randrange(1000), slots=[r.choice([0xff, r.choice(picks)]) for _ in range(10)], slotFlags=[r.randrange(2) for _ in range(10)],
             anim=[r.randrange(256) for _ in range(200)], rng=[r.randrange(1, 30000) for _ in range(3)], toggle0=r.randrange(2),
             pic=r.choice(picks), snd=r.choice([0, 0, 3, 7, 13, 14, 15, 20, -1 & 0xff, 0x80]), snd0=r.choice([0, 5, 14]))
    v['sample0'] = r.choice([v['snd'], r.randrange(14, 40), -1])
    ops = []
    for _ in range(r.randrange(1, 6)):
        x = r.random()
        if x < 0.3: ops.append(['frame'])
        elif x < 0.5: ops.append(['steps', r.randrange(1, 20)])
        elif x < 0.7:
            slot = r.choice([5, 6]); pic = r.choice(picks)
            if slot == 6 and pic in WIDE: slot = 5
            ops.append(['pic', pic, slot, r.randrange(1, 5)])
        elif x < 0.78: ops.append(['clear', r.randrange(0, 5)])
        elif x < 0.88: ops.append(['f8960', r.choice([0, 1, 1, 2])])
        else: ops.append(['force', 2 * r.randrange(50), r.choice([0, 1, 2, 3, -1 & 0xffff])])
    ops += [['frame'], ['end'], ['free']] if r.random() < 0.8 else [['steps', r.randrange(1, 15)]]
    v['ops'] = ops
    return v


# ---------------------------------------------------------------------------------------------------------------------------------
# box

def run_box(v, files):
    e = setup(v, files, EmuS)
    e.call(FLUSH)
    e.missing = True
    if v.get('colour') is not None: e.w16(e.a4(-31918), v['colour'])
    e.w16(e.a4(-18604), v['delay'])
    e.w16(e.a4(-10900), 0x55); e.w16(e.a4(-10898), 0x33)
    e.w16(e.a4(-15160), v['grid0'])
    log = []

    def snap(name, extra):
        def f(e_, ap):
            log.append([name, extra(ap), sha(e.picture())])
            return 0
        return f
    install_cfunc(e, c_off('LAB_179C'), snap('LAB_179C', lambda ap: None))
    install_cfunc(e, c_off('LAB_1796'), snap('LAB_1796', lambda ap: e.r16(ap)))
    install_cfunc(e, c_off('LAB_1764'), lambda e_, ap: log.append(['LAB_1764', e.r16(ap), e.r16(ap + 2)]) and 0)
    install_cfunc(e, c_off('LAB_1709'), lambda e_, ap: log.append(['LAB_1709', e.r16(ap), e.r16(ap + 2)]) and 0)
    install_cfunc(e, c_off('LAB_1774'), lambda e_, ap: log.append(['LAB_1774', e.r16(e.a4(-15160))]) and 0)
    e.call(c_off('LAB_17B4'), [v['msg'], v['mode']])
    e.call(FLUSH)
    return {'log': log, 'final': sha(e.picture()),
            'words': [e.r16(e.a4(d)) for d in (-10900, -10898, -8800, -15160, -22718)], 'box': e.r32(e.a4(-7876))}


CTRL = '!%#&]@'


def box_text(r):
    s = ''
    for _ in range(r.choice([0, 0, 0, 1, 1, 2, 3])):
        c = r.choice(CTRL)
        s += c
        if c == '#': s += chr(r.randrange(0x30, 0x5b))
    if r.random() < 0.25: s += r.choice('$^')
    words = []
    while len(' '.join(words)) < r.randrange(0, 34):
        words.append(''.join(r.choice(SYLL[:-1]) for _ in range(r.randrange(1, 4))))
    return (s + ' '.join(words))[:38]


def make_box(r, retail):
    v = make_vector(r, retail)
    msg = r.choice([0x3000, 0x3100, 0x3200]) + r.randrange(0, 200)
    n = r.choice([0, 1, 1, 2, 3, 4, 5, 6, 8])
    for k in range(n):
        v['msgs'][str(msg + k)] = box_text(r)
    v.update(msg=msg, mode=r.choice([0, 0, 1, 2]), delay=r.choice([0, 1, 3, 5]), grid0=r.choice([0, 4]),
             colour=None if retail else r.choice([1, 5, 12, 15, 0x12]))
    return v


# ---------------------------------------------------------------------------------------------------------------------------------
# closing

CLOSE_WORDS = (-10900, -10898, -8800, -18338, -18336, -18334, -18332, -18330, -18340, -18328, -18610, -18608)


def run_closing(v, files):
    e = setup(v, files, EmuS)
    e.call(FLUSH)
    e.missing = True
    if v.get('colour') is not None: e.w16(e.a4(-31918), v['colour'])
    e.w16(e.a4(-10900), 0x55); e.w16(e.a4(-10898), 0x33)
    for d in CLOSE_WORDS[3:]: e.w16(e.a4(d), 0x1111)
    e.w32(e.a4(-7876), 0)
    n = len(v['party'])
    for i in range(6): e.w8(e.a4(-17514) + 0x1b0 * i, v['bits'][i])
    if v['open']: e.call(c_off('LAB_182F'))
    ev = {int(k): x for k, x in v['events'].items()}
    st = {'pass': -1, 'last': None, 'flush': 0}
    log = []

    def mouse(e_, ap):
        st['pass'] += 1
        p = sha(e.picture())
        if p != st['last']: st['last'] = p; log.append([st['pass'], p])
        if st['pass'] > 400: raise RuntimeError('no end')
        x = ev.get(st['pass'])
        return 1 if x and x[0] == 'mouse' else 0
    install_cfunc(e, 0xeb4, mouse)
    install_cfunc(e, 0x23cc, lambda e_, ap: 1 if (ev.get(st['pass']) or [''])[0] == 'key' else 0)
    install_cfunc(e, 0x24fc, lambda e_, ap: ev[st['pass']][1])
    install_cfunc(e, 0x253a, lambda e_, ap: st.__setitem__('flush', st['flush'] + 1) or 0)
    ret = e.call(c_off('LAB_1835'), [v['msg'], v['arg']]) & 0xffff
    after = sha(e.picture())
    e.call(FLUSH)
    return {'log': log, 'passes': st['pass'], 'waits': e.waits, 'after': after, 'final': sha(e.picture()), 'words': [e.r16(e.a4(d)) for d in CLOSE_WORDS],
            'out': [e.r8(e.a4(-17514) + 0x1b0 * i) for i in range(6)], 'open2': 1 if e.r32(e.a4(-7876)) else 0, 'ret': ret}


def make_closing(r, retail):
    v = make_vector(r, retail)
    msg = r.choice([0x3000, 0x3100]) + r.randrange(0, 200)
    for k in range(r.choice([0, 1, 2, 5, 9, 14, 18])):
        t = '!' * r.choice([0, 0, 0, 0, 1, 1, 2]) + r.choice(['', '', '', '^'])
        words = []
        while len(' '.join(words)) < r.randrange(0, 32): words.append(''.join(r.choice(SYLL[:-1]) for _ in range(r.randrange(1, 4))))
        v['msgs'][str(msg + k)] = (t + ' '.join(words))[:37]
    ev = {}
    for _ in range(r.choice([0, 1, 2])): ev[str(r.randrange(0, 70))] = ['key', r.choice([0x20, 0x41, 0x8d, 0x0b])]
    ev[str(r.randrange(70, 90) if r.random() < .5 else r.randrange(0, 60))] = r.choice([['mouse'], ['key', 0x0d]])
    ev['95'] = ['mouse']
    v.update(msg=msg, arg=r.choice([0, 1, 2, 3, 4, 9]), open=r.random() < .5, bits=[r.randrange(256) for _ in range(6)], events=ev,
             colour=None if retail else r.choice([1, 5, 12, 15]))
    return v


# ---------------------------------------------------------------------------------------------------------------------------------
# pause

def run_pause(v):
    e = EmuS({}, {})
    st = {'steps': 0}
    log = []
    ev = {int(k): x for k, x in v['events'].items()}

    def cur():
        return ev.get(st['steps'])
    install_cfunc(e, c_off('LAB_1769'), lambda e_, ap: st.__setitem__('steps', st['steps'] + 1) or 0)
    install_cfunc(e, 0x253a, lambda e_, ap: log.append(['flush']) and 0)

    def mouse(e_, ap):
        x = cur(); log.append(['mouse', st['steps']])
        return 1 if x and x[0] == 'mouse' else 0

    def avail(e_, ap):
        x = cur(); log.append(['avail', e.r16(ap)])
        return 1 if x and x[0] == 'key' else 0

    def getkey(e_, ap):
        x = cur(); log.append(['getkey', e.r16(ap)])
        ev.pop(st['steps'], None)                        # the key is read (a key other than Return is dropped)
        return x[1] if x else 0
    install_cfunc(e, 0xeb4, mouse)
    install_cfunc(e, 0x23cc, avail)
    install_cfunc(e, 0x24fc, getkey)
    e.call(c_off('LAB_1796'), [v['n'] & 0xffff])
    return {'steps': st['steps'], 'log': log}


def make_pause(r):
    n = r.choice([0, 1, 1, 2, 3, 5, -1 & 0xffff, 0x7fff // 10 + 5])
    if n > 1000 and n != 0xffff: n = r.randrange(4, 8)
    ev = {}
    for _ in range(r.choice([0, 0, 1, 1, 2, 3])):
        i = r.randrange(0, max(1, (n if n < 1000 else 0) * 10 + 2))
        ev[str(i)] = r.choice([['mouse'], ['key', 0x0d], ['key', 0x20], ['key', 0x41], ['key', 0x8d]])
    return {'n': n, 'events': ev}


# ---------------------------------------------------------------------------------------------------------------------------------
# meeting

def meeting_run(v, files, pics, sec8, agent):
    from screen4 import Emu4, setup4, Abort

    class EmuM(Emu4):
        def __init__(self, f, msgs):
            Emu4.__init__(self, f, msgs, picks=False)
            install_cfunc(self, 0x555fe, lambda e, ap: 0)
            install_cfunc(self, c_off('LAB_1737'), self._sample)
            self.steps = 0
            self.uc.hook_add(UC_HOOK_CODE, self._step, begin=self.code(c_off('LAB_1769')), end=self.code(c_off('LAB_1769')))

        def _sample(self, e, ap):
            self.w16(self.a4(-15098), self.r16(ap))
            self.log.append(['sample', self.r16(ap)])
            return 0

        def _step(self, uc, a, size, ud):
            # LAB_1769 entered: a click still pending is one the wait did not take (keyboard mode never reads it): it is gone
            self.steps += 1
            if self.pending and 'c' in self.pending[0]:
                self.events.append(self.pending.pop(0))

        def _need(self):
            Emu4._need(self)
            if self.waits: self.waits[-1]['rng'] = list(self.rng()); self.waits[-1]['steps'] = self.steps

    f = dict(files)
    for p, b in pics.items():
        f[f'mon{p:02d}.pic'] = b
    e = setup4(v, f, emu=lambda ff, msgs: EmuM(ff, msgs))
    e.sec8 = sec8; e.bg = v['bg']; e.rows = 1
    e.call(FLUSH)
    for nm in ('LAB_1A13', 'LAB_1A0D', 'LAB_1B2C', 'LAB_1A1A', 'LAB_17B4', 'LAB_18A5', 'LAB_19A0', 'LAB_19C9',
               'LAB_1975', 'LAB_1972', 'LAB_19D5', 'LAB_1B35'):
        install_cfunc(e, c_off(nm), lambda e_, ap: 0)

    def pick(e_, ap):
        val = agent(e, {'pick': e.r16(ap)})
        e.events.append({'p': val})
        return val & 0xffff

    def script(e_, ap):
        val = agent(e, {'script': e.r16(ap + 2)})
        e.events.append({'s': val})
        return val & 0xffff
    install_cfunc(e, c_off('LAB_17D9'), pick)
    install_cfunc(e, c_off('LAB_1848'), script)
    rec = bytearray.fromhex(v['record'])
    rec[135] = v['pic']; rec[140] = v['snd'] & 0xff
    e.uc.mem_write(e.a4(-8958), bytes(rec))
    e.w16(e.a4(-8816), v['npc']); e.w16(e.a4(-8808), v['bonus'] & 0xffff); e.w16(e.a4(-8814), 0)
    e.uc.mem_write(e.a4(-7886), bytes(v['keys']) + b'\0')
    e.w16(e.a4(-10596), 0xffff)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 5); e.w16(e.a4(-18608), 5)
    # LAB_1A13's scene part (as the scene family), the key / slide tables, the slots, the animation table
    e.uc.mem_write(e.a4(-31744), bytes(v['stables'][:10])); e.uc.mem_write(e.a4(-31724), bytes(v['stables'][10:26]))
    for k in range(12):
        a = e.alloc(24); e.w32(e.a4(-15238) + 4 * k, a); e.w8(a + 20, 0xff)
    e.uc.mem_write(e.a4(-15096), bytes(v['slots'])); e.uc.mem_write(e.a4(-15086), bytes(v['slotFlags']))
    for k in range(3): e.w8(e.a4(-15096) + 4 + k, 0xff)
    e.uc.mem_write(e.a4(-15124), bytes(20)); e.uc.mem_write(e.a4(-15160), bytes(20))
    e.uc.mem_write(e.a4(-11936), bytes(v['anim'])); e.uc.mem_write(e.a4(-9060), bytes(100))
    e.w16(e.a4(-8960), 0); e.w16(e.a4(-11736), v['toggle0']); e.w16(e.a4(-15132), 0xfffe); e.w16(e.a4(-15190), 0)
    e.w16(e.a4(-15098), v['sample0'] & 0xffff)
    e.set_rng(v['rng'])
    e.agent = agent
    e.log = []
    try:
        e.call(c_off('LAB_1A1F'), [], max_insn=800_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    st = scene_state(e)
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(), 'steps': e.steps,
            'scene': {k: st[k] for k in ('grid', 'jx', 'jy', 'anim', 'slots', 'slotFlags', 'count', 'phase', 'toggle', 'entries', 'snd', 'sample')},
            'state': [e.r16(e.a4(d)) for d in (-18610, -18608, -8806, -15102)], 'log': [x for x in e.log if x[0] in ('sound', 'sample')]}


def make_meeting(r, pool):
    from npc import menu_vector
    v = menu_vector(r, False)
    pics, _ = pool
    picks = sorted(pics)
    v['msgs'][str(0x7e9)] = ''.join(r.choice(SYLL) for _ in range(r.randrange(0, 18)))
    v.update(stables=[r.randrange(0, 40) for _ in range(10)] + [r.randrange(0, 30) for _ in range(16)], bg=r.randrange(1000),
             slots=[r.choice([0xff, r.choice(picks)]) for _ in range(10)], slotFlags=[r.randrange(2) for _ in range(10)],
             anim=[r.randrange(256) for _ in range(200)], toggle0=r.randrange(2), pic=r.choice(picks),
             snd=r.choice([0, 0, 3, 7, 13, 14, 15, 20]), sample0=r.choice([-1, 14, 20]))
    return v


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['scene', 'box', 'pause', 'closing', 'meeting']); ap.add_argument('out')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    V = []
    head = {'retail': a.retail, 'kind': a.kind}
    if a.kind == 'pause':
        while len(V) < a.n:
            v = make_pause(r)
            V.append(dict(v, **run_pause(v)))
        json.dump(dict(head, vectors=V), open(a.out, 'w'))
        return
    files = retail_files() if a.retail else synth_files(r)
    pool = retail_pool() if a.retail else synth_pool(r)
    if a.kind == 'meeting':
        from npc import make_menu_agent
        from screen4 import Abort
        while len(V) < a.n:
            v = make_meeting(r, pool)
            try:
                res = meeting_run(v, files, *pool, make_menu_agent(pyrandom.Random(r.getrandbits(32)), v['keys']))
            except Abort as ex:
                print('abort', ex, file=sys.stderr); continue
            V.append(dict(v, **res))
            print(len(V), res['steps'], len(res['waits']), res['state'], file=sys.stderr)
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
        head['pics'] = {str(p): base64.b64encode(b).decode() for p, b in pool[0].items()}
        head['sec8'] = {str(p): b.hex() for p, b in pool[1].items()}
        json.dump(dict(head, vectors=V), open(a.out, 'w'))
        return
    while len(V) < a.n:
        if a.kind == 'scene':
            v = make_scene(r, a.retail, pool)
            res = run_scene(v, files, *pool)
        elif a.kind == 'closing':
            v = make_closing(r, a.retail)
            res = run_closing(v, files)
        else:
            v = make_box(r, a.retail)
            res = run_box(v, files)
        out = dict(v, **res)
        if a.retail:
            # made-up messages stay (they are not the user's); states holding section-8 numbers become hashes
            if a.kind == 'scene':
                out['opened'] = sha(json.dumps(out['opened'], separators=(',', ':')).encode())
                out['states'] = [sha(json.dumps(s, separators=(',', ':')).encode()) for s in out['states']]
        V.append(out)
        print(len(V), json.dumps(res)[:140], file=sys.stderr)
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
        if a.kind == 'scene':
            head['pics'] = {str(p): base64.b64encode(b).decode() for p, b in pool[0].items()}
            head['sec8'] = {str(p): b.hex() for p, b in pool[1].items()}
    json.dump(dict(head, vectors=V), open(a.out, 'w'))


if __name__ == '__main__':
    main()
