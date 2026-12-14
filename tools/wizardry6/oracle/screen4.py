"""Wizardry 6 (Amiga) play-screen oracle, round 4 (pass 13, game-rules section 18): the party's combat order menu.

Builds the combat screen as screen3.py does (the play screen, LAB_0AB5's windows CODE+0x1944a..0x194c6 and the round start of LAB_0C9F
CODE+0x1ea22..0x1ea74, all Bane's own code), then runs LAB_0C05 (CODE+0x1d1a6) whole on the group window, as LAB_0C9F does at CODE+0x1eae4:
the initiative pass, the member loop with the option menu LAB_0B11, the attack-mode and parry menus (LAB_0B11), the group pick LAB_0B22, the
member pick LAB_0B45 (its own window), the member-in-group pick LAB_0B5C, the confirm menu, backup / cancel, the last pass (A[15] check).

Input comes from a script. Replaced (OS / timing only):
  key ready CODE+0x23cc and getkey CODE+0x24fc     the next scripted key (getkey's queue read; the code is the byte getkey returns)
  LAB_029F CODE+0x4338 (pointer hit test)           runs for real; a scripted click is put where the input handler leaves it
                                                    (the click flag LAB_014F CODE+0x22b4, x at +0x22b6, y at +0x22b8, pixels)
  CODE+0x2558 (timer request after a click)         no-op
  LAB_0AFD CODE+0x1a4e0 (the wait loop's frame)     no-op (the monsters' animation is not part of the menu; a click in keyboard mode is dropped here)
  LAB_0B92 CODE+0x1bba8 (spell pick), LAB_0BE4 CODE+0x1cb96 (item pick)   a scripted return value (not ported yet: game-rules 18.6)
  sound CODE+0xc86, message fetch CODE+0x872         logged / vector text (as in screen3.py)
Synthetic runs overwrite the DATA table A4-31774 (6 x 5 bytes, LAB_0B5C's column order by member) and the key map A4-15180 (message 0xf3c's
text, filled by LAB_0984 at run time) with values stored in the vector; --retail keeps the user's table and takes the user's key map.

The script is made as the run goes (a seeded agent picks a click inside an offered region, a stray click, a mapped or unmapped key) and
stored in the vector; the TS side replays it. Recorded at every input the game waits for: the display (sha of the 64,000 index picture) and
the region table A4-18592 up to its 0xff terminator. At the end: each member's 44-byte pseudo-record (group 0 array), the 45-byte table
A4-10534, the generator, the sounds.

Committed vectors hold no retail bytes (synthetic fonts, portraits, text, tables); retail subsets hold hashes only.
Usage: screen4.py OUT.json [--n N] [--seed S] [--retail]
"""
import hashlib, json, os, random as pyrandom, struct, sys, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import ScreenEmu, synth_files, retail_files, make_vector, member_bytes, SYLL, FLUSH, REC, NREC, TABLES, FONT_LOAD, PORTRAIT_LOAD, EXPLORE, MEMBER
from screen3 import Emu3, alloc_groups, write_groups, synth_groups, sha
from w6 import *  # noqa: F401,F403
from unicorn import UC_HOOK_CODE

MENU = 0x1d1a6
CLICK_FLAG, CLICK_X, CLICK_Y = 0x22b4, 0x22b6, 0x22b8
KEYMAP_ID = 0xf3c
TEXT_IDS = list(range(0xbb8, 0xbc3)) + list(range(0xbea, 0xbf2)) + list(range(0xc1c, 0xc20)) + \
    [0xdac, 0xdad, 0xdae, 0xdaf, 0xdb2, 0xdb3, 0xdb4, 0xdb5, 0xe10, 0xe12, 0xe15, 0xe16, 0xe17, 0xe18, 0xe1b]
# the longest text each buffer takes (LAB_0B11: 20-byte entries; LAB_0B22: 10 bytes for 0xe16; LAB_0B45: 10 bytes for 0xe18)
SHORT = {0xe16: 9, 0xe18: 9}


class Abort(Exception):
    pass


class Emu4(Emu3):
    def __init__(self, files, msgs, picks=True):
        super().__init__(files, msgs)
        self.events = []          # the script as consumed (key / click / pick)
        self.pending = []
        self.waits = []
        self.agent = None
        self.mouse = 0
        self.abort = None
        self.frames = 0
        install_cfunc(self, 0x23cc, self._keyready)
        install_cfunc(self, 0x24fc, self._getkey)
        install_cfunc(self, 0x2558, lambda e, ap: 0)
        install_cfunc(self, 0x1a4e0, self._frame)
        if picks:      # pass 13 stubs the picks; screen5.py (pass 14) runs them and the blink LAB_0AFA for real
            install_cfunc(self, 0x1a440, lambda e, ap: self._stop('LAB_0AFA reached'))
            install_cfunc(self, 0x1bba8, lambda e, ap: self._pick('spell'))
            install_cfunc(self, 0x1cb96, lambda e, ap: self._pick('use'))
        self.uc.hook_add(UC_HOOK_CODE, self._hit, begin=self.code(0x4338), end=self.code(0x4338))

    def _stop(self, why):
        self.abort = why
        self.uc.emu_stop()
        return 0

    def regions(self):
        out = []
        a = self.a4(-18592)
        for k in range(40):
            b = bytes(self.uc.mem_read(a + 4 * k, 4))
            if b[0] == 0xff: break
            out.append(list(b))
        return out

    def _need(self):
        """the game polls for input and nothing is queued: record the display and the regions, ask the agent"""
        if len(self.waits) > 400:
            return self._stop('too many waits')
        w = {'pic': sha(self.picture()), 'regions': self.regions()}
        self.waits.append(w)
        ev = self.agent(self, w)
        self.pending.append(ev)

    def _keyready(self, e, ap):
        if self.abort: return 0
        if not self.pending: self._need()
        return 1 if self.pending and 'k' in self.pending[0] else 0

    def _getkey(self, e, ap):
        ev = self.pending.pop(0)
        self.events.append(ev)
        return ev['k'] & 0xff

    def _hit(self, uc, a, size, ud):
        if self.pending and 'c' in self.pending[0]:
            ev = self.pending.pop(0)
            self.events.append(ev)
            self.w8(self.code(CLICK_FLAG), 1)
            self.w16(self.code(CLICK_X), ev['c'][0]); self.w16(self.code(CLICK_Y), ev['c'][1])
        else:
            self._stop('hit test without a click')

    def _frame(self, e, ap):
        self.frames += 1
        if self.pending and 'c' in self.pending[0]:      # keyboard mode: the click is never read
            self.events.append(self.pending.pop(0))
        return 0

    def _pick(self, kind):
        v = self.agent(self, {'pick': kind})
        self.events.append({'p': v})
        return v & 0xffff


# ---------------------------------------------------------------------------------------------------------------------------------
def synth_text(r, n, dollar=False):
    s = ''.join(r.choice(SYLL) for _ in range(r.randrange(0, n + 1)))
    if dollar and r.random() < 0.8:
        k = r.randrange(0, len(s) + 1)
        s = (s[:k] + '$' + s[k:])[:n]
    return s


def synth_menu_fields(r, i):
    """the record bytes LAB_0C05 reads, {offset: byte}"""
    f = {253: r.choice([0, 0, 1, 2, 3]), 255: r.choice([0, 1, 0x10, r.randrange(256), r.randrange(256)]), 269: r.choice([0, 1]),
         271: r.choice([0, 0x10, r.randrange(256)]), 306: r.randrange(0, 40), 324: r.choice([0, 0, 1]),
         413: r.choice([0, 1, 2, 7, 7, r.randrange(11)]), 415: r.randrange(14), 417: r.choice([0, 0, 0, 0, 0, 1, 2, 3]),
         426: r.choice([1, 1, 2, 3, 4]), 427: r.randrange(0, 25), 428: r.choice([0, 1, 3, 8]),
         292: r.choice([0] * 9 + [1]), 293: r.choice([0] * 9 + [2])}
    p = r.choice([0xff, r.randrange(8), r.randrange(8)])
    s = r.choice([0xff, r.randrange(8), r.randrange(8)])
    f[272], f[273] = p, s
    for slot in range(8):
        f[68 + 8 * slot] = r.choice([0, 1, 2, 3, 3, 4, 4, 0x0b, 0x0c, 0x10, r.randrange(20)])
        f[69 + 8 * slot] = r.choice([0x0b, 0x0c, 0x0d, 0x16, 0x17, 0x53, r.randrange(256)])
    return f


def setup4(v, files, emu=None):
    """screen.py setup with the menu's record bytes patched in before the screen reads the records"""
    e = emu(files, v['msgs']) if emu else Emu4(files, v['msgs'])
    if v.get('tables') is not None:
        for k, w in enumerate(v['tables']):
            e.w16(e.a4(TABLES) + 2 * k, w)
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    e.run_range(0x4de0, 0x4e06)
    e.run_range(0x5816, 0x5984)
    party = v['party']
    e.w16(e.a4(-15306), len(party))
    for i, m in enumerate(party):
        b = bytearray(member_bytes(m))
        for off, val in m['menu'].items():
            b[int(off)] = val
        e.uc.mem_write(e.a4(REC) + i * NREC, bytes(b))
        e.w16(e.a4(-15318) + 2 * i, v['pos'][i])
        e.call(PORTRAIT_LOAD, [m['portrait'], v['pos'][i]])
    e.call(EXPLORE)
    for i in range(len(party)):
        e.call(MEMBER, [i])
    return e


def run(v, files, agent):
    e = setup4(v, files)
    e.call(FLUSH)
    mem, rec = alloc_groups(e)
    write_groups(e, mem, rec, v['groups'])
    e.uc.mem_write(e.a4(-15160), bytes(20))
    for row, col, g in v['grid']:
        e.w16(e.a4(-15160) + row * 10 + col * 2, g)
    for gi, g in enumerate(v['groups']):
        for i, c in enumerate(g['cells']):
            e.w8(mem[gi + 1] + 44 * i + 42, c)
    for i, a in enumerate(v['pseudo']):
        e.uc.mem_write(mem[0] + 44 * i, bytes.fromhex(a))
    e.run_range(0x1944a, 0x194c6)
    e.run_range(0x1ea22, 0x1ea74)
    if v.get('order') is not None:
        e.uc.mem_write(e.a4(-31774), bytes(v['order']))
    km = v['keymap'] if v.get('keymap') is not None else [ord(ch) for ch in v['msgs'].get(str(KEYMAP_ID), '')]
    e.uc.mem_write(e.a4(-15180), bytes(km) + b'\0')
    e.w16(e.a4(-10596), 0xffff)
    e.w16(e.a4(-18598), v['mouse'])
    e.mouse = v['mouse']
    e.uc.mem_write(e.a4(-10534), bytes(45))
    e.set_rng(v['rng'])
    far = [e.r8(e.a4(REC) + i * NREC + 2108) for i in range(len(v['party']))]
    e.agent = agent
    e.log = []
    win = e.r32(e.a4(-15184))
    try:
        e.call(MENU, [(win, 4)], max_insn=400_000_000)
    except RuntimeError as ex:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    out = {'events': e.events, 'far': far, 'waits': e.waits,
           'pseudo_out': [bytes(e.uc.mem_read(mem[0] + 44 * i, 44)).hex() for i in range(n)],
           'table': bytes(e.uc.mem_read(e.a4(-10534), 45)).hex(), 'rng_out': e.rng(), 'sounds': [x[1] for x in e.log if x[0] == 'sound'],
           'final': sha(e.picture())}
    return out


def make_agent(r, keymap):
    def agent(e, w):
        if 'pick' in w:
            return r.choice([-1, -1, r.randrange(0, 0x400), r.randrange(0, 0x10000) - 0x8000])
        n = len(e.events)
        late = n > 30
        regs = w['regions']
        if e.mouse and regs and r.random() < (0.55 if not late else 0.85):
            k = 0 if late and r.random() < 0.8 else r.randrange(len(regs))
            x0, y0, x1, y1 = regs[k]
            x1 = max(x0, x1)
            return {'c': [r.randrange(x0 * 8, x1 * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}
        if r.random() < (0.06 if not late else 0.01):
            return {'c': [r.randrange(0, 320), r.randrange(0, 200)]}
        if late and r.random() < 0.7:
            return {'k': keymap[5]}
        x = r.random()
        if x < 0.05: return {'k': r.choice([0x20, 0x41, 0x7f, 0x30])}
        if x < 0.1: return {'k': keymap[0]}
        if x < 0.45: return {'k': keymap[5]}
        return {'k': keymap[r.randrange(1, 5)]}
    return agent


def synth_vector(r, retail):
    v = make_vector(r, retail)
    v['explore'] = True
    for i, m in enumerate(v['party']):
        m['name'] = m['name'][:r.choice([1, 3, 5, 7, 7])]
        m['menu'] = {str(k): x for k, x in synth_menu_fields(r, i).items()}
        m['hands'] = [m['menu']['272'], m['menu']['273']]
    v['groups'] = synth_groups(r)
    # the formation: some groups placed on the 2 x 5 grid (A4-15160), their members on the group's cells, others 0xff
    cells = [(row, col) for row in range(2) for col in range(5)]
    r.shuffle(cells)
    grid = []
    for gi, g in enumerate(v['groups']):
        if r.random() < 0.5:
            mine = [cells.pop() for _ in range(r.randrange(1, 3)) if cells]
            grid += [[row, col, gi + 1] for row, col in mine]
            g['cells'] = [r.choice([row * 10 + col for row, col in mine] + ([0xff] if r.random() < 0.3 else [])) for _ in range(g['count'])]
        else:
            g['cells'] = [0xff] * g['count']
    v['grid'] = grid
    v['pseudo'] = []
    for i in range(len(v['party'])):
        a = bytearray(r.getrandbits(8) for _ in range(44))
        a[15] = r.choice([0, 0, 0, 1, 5])
        a[36] = r.choice([0, 0, 1])
        a[41] = r.randrange(-15, 35) & 0xff
        a[43] = r.choice([0, 0, 1, 2])
        v['pseudo'].append(bytes(a).hex())
    v['mouse'] = r.choice([0, 1, 1])
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    if not retail:
        v['order'] = [x for _ in range(6) for x in r.sample(range(5), 5)]
        v['keymap'] = r.sample(range(1, 0x20), 6)
        v['msgs'].update({str(i): synth_text(r, SHORT.get(i, 18), dollar=i in (0xdac, 0xdad, 0xdae, 0xe10)) for i in TEXT_IDS})
        v['msgs'][str(0xdaf)] = synth_text(r, 17)
    return v


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    msgs_all = {}
    if a.retail:
        files = retail_files()
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    else:
        files = synth_files(r)
    V = []
    tries = 0
    while len(V) < a.n:
        tries += 1
        v = synth_vector(r, a.retail)
        if a.retail:
            ids = [0x514, 0x515, 0x516, 0x517] + TEXT_IDS + [KEYMAP_ID]
            v['msgs'] = {str(i): msgs_all.get(str(i), '') for i in ids}
            keymap = [ord(c) for c in v['msgs'][str(KEYMAP_ID)]]
        else:
            keymap = v['keymap']
        agent = make_agent(pyrandom.Random(r.getrandbits(32)), keymap)
        try:
            res = run(v, files, agent)
        except Abort as ex:
            print('abort', ex, file=sys.stderr)
            continue
        out = dict(v, **res)
        if a.retail:
            del out['msgs']
        V.append(out)
        print(len(V), len(res['events']), res['sounds'][:4], res['table'][:20], file=sys.stderr)
    head = {'retail': a.retail}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    json.dump(dict(head, vectors=V), open(a.out, 'w'))


if __name__ == '__main__':
    main()
