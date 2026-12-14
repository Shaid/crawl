"""Wizardry 6 (Amiga) equipment oracle (rules pass 9, game-rules section 14).

Runs Bane's EQUIP command LAB_15F5 (CODE+0x3b966, jump table -32250(A4), `equip(win*, win*, member)`) from start to
finish under the Unicorn single-routine core, with the footprint method of combat.py (every data/heap byte read with
its first value, every byte written, the generator state after). Inside it run for real: the derived-stat routine
LAB_15BC (CODE+0x3af7e) with LAB_15A3 / LAB_15A7 / LAB_15AF, the candidate list LAB_158C (CODE+0x3a85a), the
inventory reorder LAB_1583 (CODE+0x3a674), the use-a-charge routine LAB_1313 (CODE+0x32af4, jt -32292) with
LAB_1305 / LAB_12FF, Random, TestBit and the C runtime. Replaced:

  * jt -32280 (CODE+0x35d78, region / key reader)   -> scripted command; -18596 (1 = a mouse pick) written by the stub
  * jt -32304 (CODE+0x30bca, yes / no menu)          -> scripted answer to "invoke the item's power?"
  * ReadSection (CODE+0x9fc) section 1               -> a synthetic 74-byte item record from the vector
  * LAB_1519 (CODE+0x38e96, the sheet), LAB_15F2 (CODE+0x3b8e8, a list line) and every other jt routine below
    CODE+0x54000 (windows, text, regions) -> recording no-ops as in combat.py

The display tables A4-9758..A4-9065 (item names, colours, a redraw flag) and the message buffers are presentation and
left out of footprint and writes. The class tables LAB_15BC reads (14 resistance letter strings, 14 per-level digit
strings: PEA operands of the switch at CODE+0x3b09e; the attack-count arguments of LAB_15AF: MOVE.W immediates of the
switch at CODE+0x3b3a6) are overwritten with synthetic values stored in the vector (Unicorn's translation cache is
flushed), so a committed vector holds no retail bytes. `--retail` keeps the game's tables and item records (write those
vectors to generated/ only).

Usage: equip.py vectors OUT.json [--n N] [--seed S] [--retail]
       equip.py subset IN.json OUT.json --n N
"""
import json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from emu import *
from combat import Combat, RNG_ADDR
from chargen import switch_targets, case_operands, code_bytes
from unicorn.m68k_const import *

EQUIP = 0x3b966
READER, ASK, READSEC, SHEET, LINE, CHARGE = 0x35d78, 0x30bca, 0x9fc, 0x38e96, 0x3b8e8, 0x32af4
SW_RESIST, SW_SWING = 0x3b09e, 0x3b3a6
WIN1, WIN2 = 0xE80000, 0xE81000          # window structs outside the tracked ranges
DISPLAY = (-9758, -9064)                 # item-name / colour display tables (presentation)
TEXT = (-10836, -10596)                  # message buffers (presentation)


def table_layout():
    lay = {}
    # LAB_15A7(member, letters, digits): digits pushed first, so the case's first PEA is the digit string
    lay['resist'] = [tuple(case_operands(t)[0][:2]) for t in switch_targets(SW_RESIST)]
    # LAB_15AF(member, cap, a, b, c, d): pushed d, c, b, a, cap
    lay['swing'] = [case_operands(t)[1][:5] for t in switch_targets(SW_SWING)]
    return lay


class Equip(Combat):
    def __init__(self):
        super().__init__()
        self.lay = table_layout()
        for off, nm in ((READER, 'reader'), (ASK, 'ask'), (READSEC, 'readsec'), (SHEET, 'sheet'), (LINE, 'line')):
            self._stub(off, nm)
        self.side = {'reader': self._reader, 'ask': self._ask, 'readsec': self._readsec}
        self.retvals = {}
        self.disabled = {CHARGE, EQUIP}       # both are jump-table targets: run them for real

    # --- tables -------------------------------------------------------------
    def read_tables(self):
        c = code_bytes()
        s = lambda o: c[o:o + 14].decode('latin1')
        return {'letters': [s(l) for d, l in self.lay['resist']], 'digits': [s(d) for d, l in self.lay['resist']],
                'swing': [[struct.unpack_from('>h', c, o)[0] for o in reversed(imms)] for imms in self.lay['swing']]}

    def write_tables(self, t):
        put = lambda o, b: self.uc.mem_write(CODE_BASE + o, bytes(b))
        for (d, l), ls, ds in zip(self.lay['resist'], t['letters'], t['digits']):
            put(l, ls.encode('latin1')); put(d, ds.encode('latin1'))
        for imms, vals in zip(self.lay['swing'], t['swing']):
            for o, v in zip(reversed(imms), vals): put(o, struct.pack('>h', v))
        self.uc.ctl_flush_tb()

    # --- scripted stubs -----------------------------------------------------
    def frame(self):
        a5 = self.uc.reg_read(UC_M68K_REG_A5)
        return [struct.unpack('>h', bytes(self.uc.mem_read(a5 - 32 + 2 * j, 2)))[0] for j in range(16)]
    def _reader(self, _, sp):
        F = self.frame()
        cmd, mouse = self.policy.read(F)
        self.w16(self.A4 - 18596, 1 if mouse else 0)
        self.log.append(['read', F[15], F[10], F[11], F[:10], cmd, mouse])
        self.retvals['reader'] = cmd & 0xffff
    def _ask(self, _, sp):
        F = self.frame()
        a = self.policy.ask(F[15])
        self.log.append(['ask', F[15], a])
        self.retvals['ask'] = a & 0xffff
    def _readsec(self, _, sp):
        sec, buf, iid = self.r16(sp + 4), self.r32(sp + 6), self.r16(sp + 10)
        if sec == 1:
            self.log.append(['item', iid])
            self.uc.mem_write(buf, bytes(self.items[iid][:74]))
        self.retvals['readsec'] = 0

    def run_equip(self, tables, items, writes, who, seed, policy):
        self.write_tables(tables)
        self.items = items; self.policy = policy; self.log = []
        for w in (WIN1, WIN2): self.uc.mem_write(w, bytes(64))
        self.apply(writes)
        self.uc.mem_write(self.A4 + DISPLAY[0], bytes(DISPLAY[1] - DISPLAY[0]))
        self.w16(self.A4 - 18598, 0)
        self.uc.mem_write(RNG_ADDR, bytes(6))
        self.effects = []; self.written = {}; self.foot = {}; self.rargs = []
        self.seed(*seed)
        self.tracking = True
        try:
            self.call(EQUIP, [(WIN1, 4), (WIN2, 4), who], max_insn=40_000_000)
        finally:
            self.tracking = False
        skip = lambda a: (RNG_ADDR <= a < RNG_ADDR + 6) or any(self.A4 + lo <= a < self.A4 + hi for lo, hi in (DISPLAY, TEXT))
        return {'foot': {str(a): b for a, b in self.foot.items() if not skip(a)},
                'diff': {str(a): self.uc.mem_read(a, 1)[0] for a in self.written if not skip(a)},
                'rng': list(self.state()), 'log': self.log}


class Policy:
    """A player: per category either clicks a line (a mouse pick, possibly past the list = nothing) or walks the
    cursor with up (2) / down (4) and confirms (5); other commands are no-ops in the game. Answers the power question."""
    def __init__(self, r):
        self.r = r; self.n = 0
        self.yes = r.choice([0.0, 0.5, 0.9])
    def read(self, F):
        self.n += 1
        if self.n > 400: raise RuntimeError('policy runaway')
        r = self.r.random(); count = F[10]
        if r < 0.35: return self.r.randrange(0, max(1, count) + 1), True
        if r < 0.5: return 5, False
        return self.r.choice([2, 4, 4, 2, 4, 0, 7, 1, 3]), False
    def ask(self, k):
        return 1 if self.r.random() < self.yes else self.r.choice([0, 2])


SUBTYPES = [0, 1, 2, 4, 7, 11, 12, 13, 0x0b, 0x0c, 0x0d, 0x16, 0x17, 0x53, 0x18, 0x26, 0x30]
TYPES = list(range(17)) + [3, 3, 4, 4, 0, 0, 5, 6, 7, 8, 9, 10, 11, 17, 20]


def synth_tables(r, lay):
    lu, du = {}, {}
    for d, l in lay['resist']:
        if l not in lu: lu[l] = ''.join(chr(0x41 + r.randrange(0, 12)) for _ in range(14))
        if d not in du: du[d] = ''.join(chr(0x30 + r.randrange(0, 4)) for _ in range(14))
    sw = {}
    for imms in lay['swing']:
        k = tuple(imms)
        if k not in sw: sw[k] = [r.randrange(1, 6), r.randrange(1, 14), r.randrange(0, 12), r.randrange(1, 14), r.randrange(0, 12)]
    return {'letters': [lu[l] for d, l in lay['resist']], 'digits': [du[d] for d, l in lay['resist']],
            'swing': [sw[tuple(i)] for i in lay['swing']]}


def synth_item(r):
    b = bytearray(r.randrange(0, 8) for _ in range(74))
    b[24:26] = struct.pack('>h', r.randrange(-2, 6)); b[26] = r.randrange(0, 4); b[27] = r.randrange(1, 9)
    for j in range(32, 46): b[j] = r.choice([0, 0, 0, 5, 10, 30, 200])
    for j in range(46, 54): b[j] = r.choice([0, 0, 0, 10, 50])
    for j in range(54, 60): b[j] = 0xff if r.random() < 0.8 else r.randrange(256)
    b[60] = r.choice([0, 0, 1, 2, 3, 4, 4, 5, 9, 11])
    b[64] = r.randrange(0, 4); b[65] = r.randrange(0, 4)
    b[66] = r.choice([0, 0, 0, 1, 3]); b[67] = r.choice([0, 0, 0, 1, 2])
    b[68] = r.choice([0] * 8 + list(range(1, 15)) + [0xff, 0x80])
    b[70] = r.choice([0, 0, 1, 2, 3, 5, 0xfe]); b[71] = r.choice([0, 0, 1, 2, 0xff]); b[72] = r.choice([0x20, 0x21, 0x60, 0x00])
    return b


def make_record(r, ids):
    rec = bytearray(r.randrange(0, 6) for _ in range(432))
    rec[8:12] = struct.pack('>I', r.choice([r.randrange(6000, 9000), r.randrange(0, 400)]))
    hp = r.randrange(1, 120); rec[24:26] = struct.pack('>H', r.randrange(0, hp + 1)); rec[26:28] = struct.pack('>H', hp)
    st = r.randrange(1, 120); rec[28:30] = struct.pack('>H', r.randrange(0, st + 1)); rec[30:32] = struct.pack('>H', st)
    rec[36:38] = struct.pack('>H', r.choice([1, 1, 2, 4, 8, 12, 16, 17, 20, 21, 30]))
    for k in range(300, 308): rec[k] = r.choice([3, 8, 12, 15, 16, 17, 18, 19, 20])
    for k in range(308, 338): rec[k] = r.choice([0, 0, 5, 9, 20, 47, 80, 100])
    for k in range(338, 360): rec[k] = r.randrange(0, 60)
    rec[413] = r.randrange(0, 12) if r.random() < 0.95 else r.randrange(12, 16)   # TestBit(item+56, race) stays inside the 74-byte record
    rec[414] = r.randrange(0, 2); rec[415] = r.randrange(0, 14) if r.random() < 0.97 else r.randrange(14, 30)
    rec[431] = r.choice([0, 0, 0, 3, 9, 18, 25])
    for k in (417, 418, 419): rec[k] = r.choice([0, 0, 2])
    n = r.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])        # the carried list holds 10 (rows 10.. are the +429 list)
    rec[428] = n; rec[429] = r.randrange(0, 3)
    for s in range(22):
        o = 64 + 8 * s
        rec[o:o + 2] = struct.pack('>H', r.choice(ids)); rec[o + 2:o + 4] = struct.pack('>H', r.randrange(0, 4))
        rec[o + 4] = r.choice(TYPES); rec[o + 5] = r.choice(SUBTYPES)
        rec[o + 6] = r.choice([0, 1, 1, 2, 5]); rec[o + 7] = r.randrange(0, 16) | (0x30 if r.random() < 0.2 else 0)   # flags: bit 0 equipped, 2 off-hand, 3 two-handed
    for t in range(8): rec[272 + t] = r.choice([0xff, r.randrange(0, max(1, n))])
    return rec


def make_vectors(n, seed, retail=False):
    c = Equip(); r = pyrandom.Random(seed); V = []
    base = c.read_tables()
    tries = 0
    while len(V) < n and tries < n * 4:
        tries += 1
        t = base if retail else synth_tables(r, c.lay)
        if retail:
            from combat4 import item_bytes
            if not hasattr(make_vectors, 'plain'): make_vectors.plain = Combat()
            ids = [r.randrange(1, 500) for _ in range(12)]
            items = {i: bytes(item_bytes(make_vectors.plain, i)[:74]) for i in ids}
        else:
            ids = [r.randrange(1, 500) for _ in range(12)]
            items = {i: bytes(synth_item(r)) for i in ids}
        who = r.randrange(0, 6)
        rec = make_record(r, ids)
        writes = [(c.A4 - 17922 + who * 432, bytes(rec))]
        sd = (r.randrange(1, 30000), r.randrange(1, 30000), r.randrange(1, 30000))
        pol = Policy(pyrandom.Random(r.random()))
        if len(V) % 25 == 24: c = Equip()
        try:
            out = c.run_equip(t, items, writes, who, sd, pol)
        except RuntimeError as e:
            print('skip', str(e)[-100:], file=sys.stderr); continue
        read = sorted({e[1] for e in out['log'] if e[0] == 'item'})
        v = {'a4': c.A4, 'who': who, 'seed': list(sd), 'foot': out['foot'], 'diff': out['diff'], 'rng': out['rng'], 'log': out['log']}
        v['items'] = {str(i): items[i].hex() for i in read}       # retail runs: generated/ only
        if not retail: v['tables'] = t
        V.append(v)
    return V


def pick_subset(V, n):
    def feat(v):
        rec = lambda off: v['foot'].get(str(v['a4'] - 17922 + v['who'] * 432 + off))
        f = {('cls', rec(415)), ('race', rec(413))}
        for e in v['log']:
            if e[0] == 'read': f.add(('k', e[1], e[2] > 0, e[6]))
            if e[0] == 'ask': f.add(('ask', e[2] == 1))
        return f
    seen, out = set(), []
    for v in sorted(V, key=lambda v: -len(feat(v))):
        f = feat(v) - seen
        if f: out.append(v); seen |= feat(v)
    for v in V:
        if len(out) >= n: break
        if v not in out: out.append(v)
    return out


if __name__ == '__main__':
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd'); ap.add_argument('out'); ap.add_argument('dest', nargs='?')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=9)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    if a.cmd == 'subset':
        V = pick_subset(json.load(open(a.out)), a.n)
        json.dump(V, open(a.dest, 'w'), separators=(',', ':'))
        print(len(V), 'vectors ->', a.dest); sys.exit(0)
    V = make_vectors(a.n, a.seed, a.retail)
    json.dump(V, open(a.out, 'w'), separators=(',', ':'))
    print(len(V), 'vectors ->', a.out)
