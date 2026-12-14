"""Wizardry 6 (Amiga) play-screen oracle, round 5 (pass 14, game-rules section 19): the spell pick and the item pick of the combat order menu.

Builds the combat screen as screen4.py does (the play screen, LAB_0AB5's windows and the round start of LAB_0C9F, all Bane's own code), then
runs, for real:

  spell  LAB_0B92 (CODE+0x1bba8) on the group window for one member: its two windows, the realm panel LAB_0B83 (frame LAB_0B7A / LAB_0B79,
         realm icons LAB_0B72, the six spell-point counts LAB_0038, the power digits LAB_0B71), the list frame LAB_0B76, the realm's known
         spells LAB_0B89 (TestBit on record +392), the list LAB_0B8C, the realm / list / power loops with their regions, the blink state
         (A4-10596..-10534) and the blink LAB_0AFA, the target prompts after the pick (member pick LAB_0B45, group pick LAB_0B22)
  item   LAB_0BE4 (CODE+0x1cb96): its two windows, the item records (LoadRecord section 1), the list LAB_0BDB, the cancel entry, the target
         prompts by the item's spell word (record +28)
  menu   LAB_0C05 (CODE+0x1d1a6) whole with both picks running for real (screen4.py stubs them)

Replaced as in screen4.py (key ready / getkey, the click position before LAB_029F, the timer request, the frame wait LAB_0AFD), and:
  LoadRecord CODE+0x9fc for section 1    the vector's item records (synthetic) / the user's scenario.dbs (--retail)
  LAB_0AFD (frame wait)                  still a no-op, but a scripted "blink frame" event ('b', keyboard mode only) makes it leave the frame state
                                         A4-15132 at -2, so LAB_0B09 runs the blink LAB_0AFA as it does once per two animation cycles
Synthetic runs overwrite the DATA tables the picks read with values stored in the vector: the spell table A4-31698 (82 x 6), the realm pens
A4-31916 (6 words), the realm panel's frame table A4-31206 (49 x 4), the stackable-kind table A4-31716 (18 bytes); --retail keeps the user's.

Recorded: the script (k / c / b events), every wait's display hash and region table, the routine's return value (spell / item kinds), each
member's pseudo-record, the table A4-10534, the blink state A4-10596..-10535 (retail: its hash, it holds message text), the generator, the sounds, the item records read.
Committed vectors hold no retail bytes; retail subsets hold hashes and numbers only.
Usage: screen5.py spell|item|menu OUT.json [--n N] [--seed S] [--retail]
"""
import json, os, random as pyrandom, struct, sys, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import synth_files, retail_files, NREC, REC
from screen3 import alloc_groups, write_groups, sha
from screen4 import Emu4, Abort, setup4, synth_vector, synth_text, KEYMAP_ID, TEXT_IDS, MENU, SHORT
from w6 import *  # noqa: F401,F403

SPELL, ITEM = 0x1bba8, 0x1cb96
SEC1_OFF, SEC1_SIZE = 0x380, 74
PICK_IDS = [0xdb0, 0xdb1, 0xe13, 0xe14, 0xe19, 0xe1a] + list(range(0xf6e, 0xf76)) + list(range(4000, 4082))


class Emu5(Emu4):
    def __init__(self, files, msgs):
        super().__init__(files, msgs, picks=False)
        self.items = {}
        self.read = []

    def _load(self, e, ap):
        cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        if cat != 1: return super()._load(e, ap)
        self.uc.mem_write(dest, self.items.get(idx, bytes(SEC1_SIZE)))
        self.read.append(idx)
        return 0

    def _frame(self, e, ap):
        self.frames += 1
        self.w16(self.a4(-15132), 0)
        if self.pending and 'b' in self.pending[0]:
            self.events.append(self.pending.pop(0))
            self.w16(self.a4(-15132), 0xfffe)
        elif self.pending and 'c' in self.pending[0]:      # keyboard mode: the click is never read
            self.events.append(self.pending.pop(0))
        return 0


def synth_tables(r):
    spells = bytearray()
    for _ in range(82):
        spells += bytes([r.choice([0, 1, 2, 3, 4, 5, 5, r.randrange(8)]), r.randrange(0, 8), r.randrange(1, 13), r.randrange(4),
                         r.choice([0, 1, 1, 2, 2, 2]), r.randrange(16)])
    pens = [r.choice([2, 3, 5, 7, 9, 0xc, 0x11, 0x12, 0x13, 0xfffd]) for _ in range(6)]
    frame = bytearray()
    for _ in range(49):
        d = r.random()
        if d < 0.3: frame += bytes([r.randrange(23), r.randrange(7), r.randrange(256), 0])
        elif d < 0.65:
            x0 = r.randrange(23); frame += bytes([x0, r.randrange(7), r.randrange(256), r.randrange(x0, 24) & 0x7f])
        else:
            y0 = r.randrange(7); frame += bytes([r.randrange(23), y0, r.randrange(256), 0x80 | r.randrange(y0, 8)])
    stack = bytes(r.choice([0, 1]) for _ in range(18))
    return {'spells': spells.hex(), 'pens': pens, 'frame': frame.hex(), 'stack': stack.hex()}


def synth_item(r):
    name = ''.join(r.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZ -') for _ in range(r.randrange(1, 16)))
    b = bytearray(r.getrandbits(8) for _ in range(SEC1_SIZE))
    b[:len(name) + 1] = name.encode('latin1') + b'\0'
    # the spell word: spell = word mod 256 must index the 82-row table (a synthetic vector has no DATA past it); a negative word with low
    # byte 0 checks the DIVS remainder (spell 0)
    w = r.choice([0, 0, (r.randrange(1, 7) << 8) | r.randrange(82), (r.randrange(0x80) << 8) | r.randrange(82), r.randrange(0x80, 0x100) << 8])
    struct.pack_into('>H', b, 28, w)
    return bytes(b)


def pick_fields(r, m, retail):
    """record bytes the picks read: level +36, spell points +40 + 4 realm, spells known +392.., item slots (+64 id, +68 kind, +69, +70 count), +428"""
    f = {}
    lv = r.choice([1, 2, 4, 7, 12, r.randrange(0, 30)])
    f[36], f[37] = (lv >> 8) & 0xff, lv & 0xff
    for k in range(6):
        sp = r.choice([0, r.randrange(0, 20), r.randrange(0, 80), 0xffff & -r.randrange(1, 4)])
        f[40 + 4 * k], f[41 + 4 * k] = (sp >> 8) & 0xff, sp & 0xff
    p = r.choice([0.05, 0.3, 0.6])
    for k in range(11):
        f[392 + k] = sum(1 << b for b in range(8) if r.random() < p)
    for s in range(8):
        f[70 + 8 * s] = r.choice([0, 1, 5, 99, r.randrange(256)])
    if not retail:
        for s in range(8):
            if r.random() < 0.3: m['items'][s][0] = r.randrange(1, 60)
    return f


def run5(v, files, agent, kind, items):
    e = setup4(v, files, emu=Emu5)
    e.items = items
    e.call(FLUSH5)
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
    if v.get('tabs') is not None:
        t = v['tabs']
        e.uc.mem_write(e.a4(-31698), bytes.fromhex(t['spells']))
        e.uc.mem_write(e.a4(-31206), bytes.fromhex(t['frame']))
        e.uc.mem_write(e.a4(-31716), bytes.fromhex(t['stack']))
        for k, w in enumerate(t['pens']):
            e.w16(e.a4(-31916) + 2 * k, w)
    km = v['keymap'] if v.get('keymap') is not None else [ord(ch) for ch in v['msgs'].get(str(KEYMAP_ID), '')]
    e.uc.mem_write(e.a4(-15180), bytes(km) + b'\0')
    e.w16(e.a4(-10596), 0xffff)
    e.w16(e.a4(-15132), 0)
    e.w16(e.a4(-18598), v['mouse'])
    e.mouse = v['mouse']
    e.uc.mem_write(e.a4(-10534), bytes(45))
    e.set_rng(v['rng'])
    far = [e.r8(e.a4(REC) + i * NREC + 2108) for i in range(len(v['party']))]
    e.agent = agent
    e.log = []
    win = e.r32(e.a4(-15184))
    try:
        if kind == 'menu': ret = e.call(MENU, [(win, 4)], max_insn=600_000_000)
        else: ret = e.call(SPELL if kind == 'spell' else ITEM, [(win, 4), v['who']], max_insn=600_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    return {'events': e.events, 'far': far, 'waits': e.waits, 'ret': ((ret & 0xffff) ^ 0x8000) - 0x8000 if kind != 'menu' else None,
            'pseudo_out': [bytes(e.uc.mem_read(mem[0] + 44 * i, 44)).hex() for i in range(n)],
            'table': bytes(e.uc.mem_read(e.a4(-10534), 45)).hex(), 'blink': bytes(e.uc.mem_read(e.a4(-10596), 62)).hex(),
            'rng_out': e.rng(), 'sounds': [x[1] for x in e.log if x[0] == 'sound'], 'read': e.read, 'final': sha(e.picture())}


FLUSH5 = 0x2ad2


def phase(e):
    """where the spell pick is (for the agent's bias only): 'realm', 'list', 'power' or None"""
    if e.r16(e.a4(-10596)) == 0xffff: return None
    w = e.r32(e.a4(-10594))
    if e.r8(w + 2) == 0x16: return 'list'
    c = e.r16(e.a4(-10590))
    return 'power' if c >= 0xe else ('realm' if c in (1, 7) else None)


def make_agent(r, keymap, mouse):
    st = {'last': None}

    def click(regs, k):
        x0, y0, x1, y1 = regs[k]
        x1 = max(x0, x1)
        st['last'] = k
        return {'c': [r.randrange(x0 * 8, x1 * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}

    def agent(e, w):
        if 'pick' in w: raise Abort('stub pick reached')
        n = len(e.events)
        late = n > 40
        regs = w['regions']
        ph = phase(e)
        if mouse and regs and r.random() < (0.6 if not late else 0.9):
            if ph == 'realm' and r.random() < 0.85:
                return click(regs, st['last'] if st['last'] is not None and st['last'] < 6 and r.random() < 0.5 else r.randrange(6))
            if ph == 'list' and len(regs) >= 10 and r.random() < 0.5:
                return click(regs, 9)
            if ph == 'power' and len(regs) >= 2 and r.random() < 0.85:
                return click(regs, r.randrange(len(regs) - 1))
            if ph is None and len(regs) == 4 and r.random() < 0.5:      # the item list: its middle row selects
                return click(regs, 0)
            return click(regs, r.randrange(len(regs)))
        if r.random() < (0.05 if not late else 0.01):
            return {'c': [r.randrange(0, 320), r.randrange(0, 200)]}
        if not mouse and r.random() < 0.12:
            return {'b': 1}
        if late and r.random() < 0.5:
            return {'k': keymap[5]}
        x = r.random()
        if x < 0.04: return {'k': r.choice([0x20, 0x41, 0x7f, 0x30])}
        if x < 0.07: return {'k': keymap[0]}
        if x < 0.4: return {'k': keymap[5]}
        return {'k': keymap[r.randrange(1, 5)]}
    return agent


def make(kind, r, retail, sec1):
    v = synth_vector(r, retail)
    v['kind'] = kind
    for m in v['party']:
        for k, x in pick_fields(r, m, retail).items():
            m['menu'][str(k)] = x
        if kind != 'menu' and r.random() < 0.8: m['menu']['428'] = r.choice([1, 2, 3, 5, 8])
    # a member able to act is the usual caller; others still run the routine as the game would
    v['who'] = r.randrange(len(v['party']))
    items = {}
    if not retail:
        v['tabs'] = synth_tables(r)
        v['msgs'].update({str(i): synth_text(r, 15 if i >= 4000 else (9 if i == 0xdb1 else 18), dollar=i in (0xe13, 0xe14, 0xe19, 0xe1a)) for i in PICK_IDS})
        for m in v['party']:
            for iid, _ in m['items']:
                if iid not in items and r.random() < 0.9: items[iid] = synth_item(r)
        v['items'] = {str(k): b.hex() for k, b in items.items()}
    else:
        for m in v['party']:
            for iid, _ in m['items']:
                if 0 < iid < 470: items[iid] = sec1[SEC1_OFF + iid * SEC1_SIZE:SEC1_OFF + (iid + 1) * SEC1_SIZE]
    return v, items


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['spell', 'item', 'menu'])
    ap.add_argument('out'); ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    r = pyrandom.Random(a.seed)
    msgs_all, sec1 = {}, b''
    if a.retail:
        files = retail_files()
        msgs_all = json.load(open(os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')))['messages']
        sec1 = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()
    else:
        files = synth_files(r)
    V = []
    while len(V) < a.n:
        v, items = make(a.kind, r, a.retail, sec1)
        if a.retail:
            ids = [0x514, 0x515, 0x516, 0x517] + TEXT_IDS + PICK_IDS + [KEYMAP_ID]
            v['msgs'] = {str(i): msgs_all.get(str(i), '') for i in ids}
            keymap = [ord(c) for c in v['msgs'][str(KEYMAP_ID)]]
        else:
            keymap = v['keymap']
        agent = make_agent(pyrandom.Random(r.getrandbits(32)), keymap, v['mouse'])
        try:
            res = run5(v, files, agent, a.kind, items)
        except Abort as ex:
            print('abort', ex, file=sys.stderr)
            continue
        out = dict(v, **res)
        if a.retail:
            del out['msgs']
            # the blink buffers hold message text (spell names): a hash of them, without the window address A4-10594
            b = bytearray(bytes.fromhex(out['blink'])); b[2:6] = bytes(4)
            out['blink'] = 'sha:' + sha(bytes(b))
        V.append(out)
        print(len(V), a.kind, len(res['events']), res['ret'], res['read'][:4], file=sys.stderr)
    head = {'retail': a.retail, 'kind': a.kind}
    if not a.retail:
        head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    json.dump(dict(head, vectors=V), open(a.out, 'w'))


if __name__ == '__main__':
    main()
