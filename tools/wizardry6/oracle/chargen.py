"""Wizardry 6 (Amiga) character-creation oracle (rules pass 8, game-rules section 13).

Runs Bane's whole creation routine LAB_123C (CODE+0x2fb10, `create(name*, slot)`) under the
Unicorn single-routine core. Only presentation and input are replaced:

  * LAB_105D (CODE+0x29e64, list menu)      -> scripted choice; the offered (enabled) entries are recorded
  * LAB_1047 (CODE+0x29bfe, command reader) -> scripted command; -18596 (keyboard flag) left at 0
  * LAB_111D (CODE+0x2c574, spell picker)   -> scripted spell id; the candidate bit set is recorded
  * jt -32604 (key/button poll)             -> scripted stop of the karma roll after N rolls
  * LAB_1223 (CODE+0x2f69a, portrait file)  -> no-op
  * LAB_1043 (CODE+0x29b72, PCFILE record)  -> records (record bytes, slot, mode)
  * file write (jt -32028) -> the header write is recorded (open/close are w6.py's file layer)
  * ReadSection (CODE+0x9fc) section 1      -> a synthetic item record from the vector
  * every other jt routine below CODE+0x54000 (screen, text, sound) -> recording no-op as in combat.py

Every retail table the routine reads is overwritten in emulator memory with synthetic values
first (race bases, class minimums, class raise strings, resistance strings, skill availability
strings, starting item ids, the 82 x 6 spell table), and the synthetic tables are stored in the
vector, so a committed vector holds no retail bytes. `--retail` keeps the retail tables (write
those vectors to generated/ only).

Usage: chargen.py vectors OUT.json [--n N] [--seed S] [--retail]
       chargen.py party OUT.json [--n N] [--seed S]
       chargen.py subset IN.json OUT.json --n N
"""
import json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from emu import *
from combat import Combat
from hunks import parse
from unicorn.m68k_const import *

A4 = DATA_BASE + 0x7FFE
CREATE = 0x2fb10
MENU, CMD, SPELLPICK, PORTRAIT, PCREC, READSEC = 0x29e64, 0x29bfe, 0x2c574, 0x2f69a, 0x29b72, 0x9fc
REC = -10452                      # new-character record (432 bytes)
POOL, FIXED = -10454, -10456      # bonus pool, fixed-pool flag
ROSTER_HDR = -29130               # PCFILE header (24 bytes)
SPELLS = -31698                   # 82 x 6 spell table
# caller ranges (CODE offsets) of the command reader
ATTR_SCREEN = (0x2db24, 0x2e01c)
SKILL_SCREEN = (0x2a930, 0x2bcaa)
PORTRAIT_SCREEN = (0x2f7f0, 0x2fb10)
KARMA = (0x2e01c, 0x2e0f0)

_code = None
def code_bytes():
    global _code
    if _code is None: _code = parse(BANE)[0]['data']
    return _code
def _u16(o): return struct.unpack_from('>H', code_bytes(), o)[0]
def _s16(o): return struct.unpack_from('>h', code_bytes(), o)[0]

def switch_targets(off):
    """Case targets of a SAS/C `CMP.L #n,D0 / BCC / ASL / MOVE.W tbl(PC,D0) / JMP` switch at CODE+off."""
    c = code_bytes()
    assert _u16(off) == 0xb0bc and _u16(off + 10) == 0x303b and _u16(off + 14) == 0x4efb
    n = struct.unpack_from('>I', c, off + 2)[0]
    d8 = c[off + 13]; d8 = d8 - 256 if d8 > 127 else d8
    return [off + 16 + _s16(off + 12 + d8 + 2 * i) for i in range(n)]

def case_operands(t):
    """PEA d16(PC) targets and MOVE.W #imm,-(A7) immediate offsets of one switch case."""
    peas, imms, a = [], [], t
    while a < t + 64:
        w = _u16(a)
        if w == 0x487a: peas.append(a + 2 + _s16(a + 2)); a += 4; continue
        if w == 0x3f3c: imms.append(a + 2); a += 4; continue
        if (w & 0xff00) == 0x6000: break
        a += 2
    return peas, imms

# switch sites (CODE offsets of the CMP.L) whose cases name the tables
SW_RACE, SW_ELIG, SW_RAISE, SW_RESIST, SW_SKILLS, SW_ITEMS = 0x2d6b8, 0x2d380, 0x2d576, 0x2e79e, 0x2b6b0, 0x2e65c

def table_layout():
    """(name, list of (code offset, length)) of every creation table, found from the switch cases."""
    lay = {}
    lay['race'] = [(case_operands(t)[0][0], 8) for t in switch_targets(SW_RACE)]
    lay['elig'] = [(case_operands(t)[0][0], 8) for t in switch_targets(SW_ELIG)]
    lay['raise'] = [(case_operands(t)[0][0], 8) for t in switch_targets(SW_RAISE)]
    lay['resist'] = [(case_operands(t)[0][0], 14) for t in switch_targets(SW_RESIST)]
    # skill strings: pushed last-first, so the 4 PEAs are pages 3,2,1,0
    lay['skills'] = [[(p, n) for p, n in zip(reversed(case_operands(t)[0]), (10, 7, 5, 8))] for t in switch_targets(SW_SKILLS)]
    # starting items: 5 immediates pushed last-first -> item k is imms[4-k]
    lay['items'] = [list(reversed(case_operands(t)[1])) for t in switch_targets(SW_ITEMS)]
    return lay


class Chargen(Combat):
    def __init__(self):
        super().__init__()
        self.lay = table_layout()
        for off, nm in ((MENU, 'menu'), (CMD, 'cmd'), (SPELLPICK, 'spellpick'), (PORTRAIT, 'portrait_load'),
                        (PCREC, 'pcrec'), (READSEC, 'readsec'), (0x5564a, 'fwrite')):
            self._stub(off, nm)
        self.side = {'menu': self._menu, 'cmd': self._cmd, 'spellpick': self._spell, 'pcrec': self._pcrec,
                     'readsec': self._readsec, 'fwrite': self._fwrite,
                     'jt-32604': self._poll, 'jt-32556': self._putc}
        # the poll is stubbed by Combat under the name 'jt-32604'
        self.retvals = {}

    # --- tables -------------------------------------------------------------
    def read_tables(self):
        c = code_bytes(); t = {}
        for k in ('race', 'elig', 'raise', 'resist'):
            t[k] = [c[o:o + n].decode('latin1') for o, n in self.lay[k]]
        t['skills'] = [[c[o:o + n].decode('latin1') for o, n in pages] for pages in self.lay['skills']]
        t['items'] = [[_s16(o) for o in offs] for offs in self.lay['items']]
        t['spells'] = list(self.uc.mem_read(A4 + SPELLS, 82 * 6))
        return t

    def write_tables(self, t):
        def put(o, b): self.uc.mem_write(CODE_BASE + o, bytes(b))
        for k in ('race', 'elig', 'raise', 'resist'):
            for (o, n), s in zip(self.lay[k], t[k]): put(o, s.encode('latin1'))
        for pages, ss in zip(self.lay['skills'], t['skills']):
            for (o, n), s in zip(pages, ss): put(o, s.encode('latin1'))
        for offs, ids in zip(self.lay['items'], t['items']):
            for o, v in zip(offs, ids): put(o, struct.pack('>h', v))
        self.uc.mem_write(A4 + SPELLS, bytes(t['spells']))
        self.uc.ctl_flush_tb()          # the item ids are instruction immediates: drop translated blocks

    # --- scripted stubs -----------------------------------------------------
    def _ret(self, sp): return self.r32(sp)
    def _menu(self, _, sp):
        arr = self.r32(sp + 10); offered = []
        i = 0
        while True:
            w = self.r16(arr + 2 * i)
            if w == 0xffff or i > 40: break
            offered.append(w); i += 1
        msg = self.r16(sp + 8)
        ch = self.policy.menu(msg, offered)
        self.events.append(['menu', msg, offered, ch])
        self.retvals['menu'] = ch & 0xffff
    def _cmd(self, _, sp):
        ret = self._ret(sp) - CODE_BASE
        scr = 'attr' if ATTR_SCREEN[0] <= ret < ATTR_SCREEN[1] else 'skill' if SKILL_SCREEN[0] <= ret < SKILL_SCREEN[1] \
            else 'portrait' if PORTRAIT_SCREEN[0] <= ret < PORTRAIT_SCREEN[1] else 'other@%x' % ret
        self.w16(A4 - 18596, 0)
        v = self.policy.cmd(scr, self)
        self.events.append(['cmd', scr, v])
        self.retvals['cmd'] = v & 0xffff
    def _spell(self, _, sp):
        cand = [i for i in range(96) if self.uc.mem_read(A4 - 10060 + i // 8, 1)[0] & (1 << (i % 8))]
        v = self.policy.spell(cand)
        self.events.append(['spell', cand, v])
        self.retvals['spellpick'] = v & 0xffff
    def _poll(self, _, sp):
        ret = self._ret(sp) - CODE_BASE
        stop = 0
        if KARMA[0] <= ret < KARMA[1]:
            self.polls += 1
            stop = 1 if self.polls > self.policy.karma_rolls else 0
        self.retvals['jt-32604'] = stop
    def _putc(self, _, sp):
        w = self.r32(sp + 4)           # character output advances the window's cursor column (+6)
        if w: self.uc.mem_write(w + 6, bytes([(self.uc.mem_read(w + 6, 1)[0] + 1) & 0xff]))
    def _pcrec(self, _, sp):
        rec = self.r32(sp + 4)
        self.events.append(['pcrec', bytes(self.uc.mem_read(rec, 432)).hex(), self.r16(sp + 8), self.r16(sp + 10)])
    def _fwrite(self, _, sp):
        p, n = self.r32(sp + 6), self.r16(sp + 10)
        self.events.append(['fwrite', bytes(self.uc.mem_read(p, n)).hex()])
    def _readsec(self, _, sp):
        sec, buf, iid = self.r16(sp + 4), self.r32(sp + 6), self.r16(sp + 10)
        if sec == 1:
            self.read_ids.append(iid)
            self.uc.mem_write(buf, bytes(self.items[iid][:74]))   # section 1 records are 74 bytes
        self.retvals['readsec'] = 0

    def run_create(self, tables, items, name, slot, fixed, hdr, seed, policy):
        self.write_tables(tables)
        self.items = items
        self.policy = policy; self.events = []; self.polls = 0; self.read_ids = []
        for w, a in ((-10012, 0xD00000), (-10016, 0xD01000), (-10020, 0xD02000)):
            self.uc.mem_write(a, bytes(0x1000)); self.w32(A4 + w, a)
        self.w16(A4 + FIXED, fixed)
        self.uc.mem_write(A4 + ROSTER_HDR, bytes(hdr))
        self.uc.mem_write(0xD03000, name.encode('latin1') + b'\0')
        self.seed(*seed)
        self.tracking = False
        self.call(CREATE, [(0xD03000, 4), slot], max_insn=60_000_000)
        out = {'rec': bytes(self.uc.mem_read(A4 + REC, 432)).hex(),
               'pool': self.r16(A4 + POOL), 'hdr': bytes(self.uc.mem_read(A4 + ROSTER_HDR, 24)).hex(),
               'elig': [self.r16(A4 - 10008 + 2 * i) for i in range(14)],
               'rng': list(self.state())}
        return out


class Policy:
    """Random but terminating player: spends the whole pool, leaves the skill pages, stops the karma roll."""
    def __init__(self, rng, save=True):
        self.r = rng; self.save = save
        self.karma_rolls = rng.choice([0, 1, 2, 3, 5, 9])
        self.n = 0
    def menu(self, msg, offered):
        en = [i for i, w in enumerate(offered) if w]
        if len(offered) == 2 and msg != 0x64 and msg >= 0x400:      # the save question
            return 0 if self.save else 1
        if not en: raise RuntimeError('nothing offered')
        return self.r.choice(en)
    def cmd(self, scr, c):
        """Commands are the reader's region numbers: 1 remove, 2 up, 3 add, 4 down, 5 done (attributes and
        skills); 1 previous, 3 next, 5 done (portrait). 0 and other values are no-ops in the game."""
        self.n += 1
        if self.n > 3000: raise RuntimeError('policy runaway')
        r = self.r.random()
        if scr == 'attr':
            pool = c.r16(A4 + POOL); pool = pool - 0x10000 if pool & 0x8000 else pool
            if pool <= 0: return 5 if r < 0.8 else self.r.choice([1, 2, 4])
            return 3 if r < 0.55 else 2 if r < 0.68 else 4 if r < 0.8 else 1 if r < 0.92 else self.r.choice([5, 0, 7])
        if scr == 'skill':
            a5 = c.uc.reg_read(UC_M68K_REG_A5)
            if c.r16(a5 + 22) == 0: return 5          # empty page: its list slot 0 is stale stack (not modelled)
            return 3 if r < 0.5 else 2 if r < 0.62 else 4 if r < 0.74 else 1 if r < 0.82 else 5 if r < 0.97 else 0
        if scr == 'portrait':
            return 5 if r < 0.25 else 1 if r < 0.55 else 3 if r < 0.9 else 2
        return 5
    def spell(self, cand):
        return self.r.choice(cand)


def synth_tables(r, base, lay):
    t = json.loads(json.dumps(base))
    L = lambda lo, hi: chr(ord('A') + r.randint(lo, hi))
    t['race'] = [''.join(L(3, 17) for _ in range(8)) for _ in t['race']]
    t['elig'] = [''.join(L(3, 18) if r.random() < 0.6 else 'A' for _ in range(8)) for _ in t['elig']]
    t['raise'] = [''.join(L(3, 18) if r.random() < 0.6 else 'A' for _ in range(8)) for _ in t['raise']]
    uniq = {}                     # classes share resistance strings: one synthetic string per string address
    for o, n in lay['resist']:
        if o not in uniq: uniq[o] = ''.join(chr(ord('A') + r.randint(0, 40)) for _ in range(14))
    t['resist'] = [uniq[o] for o, n in lay['resist']]
    t['skills'] = [[''.join(r.choice('0111') for _ in range(len(s))) for s in pages] for pages in t['skills']]
    t['items'] = [[r.choice([r.randint(1, 499), r.randint(1, 499), r.randint(1, 499), 0, -1]) for _ in ids] for ids in t['items']]
    sp = []
    for i in range(82):
        sp += [r.randint(0, 5), r.choice([1, 1, 2, 3, 5]), r.randint(0, 12), r.randint(0, 255), r.randint(0, 255),
               r.choice([0, 1, 2, 4, 8, 3, 12, 15])]
    t['spells'] = sp
    return t

def synth_item(r):
    b = bytearray(r.randint(0, 255) for _ in range(90))
    return list(b)


def make_vectors(n, seed, retail=False):
    c = Chargen()
    base = c.read_tables()
    r = pyrandom.Random(seed)
    V = []
    tries = 0
    while len(V) < n and tries < n * 4:
        tries += 1
        t = base if retail else synth_tables(r, base, c.lay)
        ids = sorted({i for row in t['items'] for i in row if i > 0})
        items = {i: synth_item(r) for i in ids} if not retail else None
        if retail:                                 # the game's own item records, read by an unstubbed ReadSection
            from combat4 import item_bytes
            if not hasattr(make_vectors, 'plain'): make_vectors.plain = Combat()
            items = {i: list(item_bytes(make_vectors.plain, i)) for i in ids}
        name = ''.join(r.choice('ABCDEFGHIJKLMNOP') for _ in range(r.randint(1, 7)))
        slot = r.randint(0, 15); fixed = 1 if r.random() < 0.15 else 0
        hdr = [r.randint(0, 255) for _ in range(24)]
        sd = (r.randint(1, 30000), r.randint(1, 30000), r.randint(1, 30000))
        pol = Policy(pyrandom.Random(r.random()), save=r.random() < 0.85)
        c2 = Chargen() if len(V) % 25 == 24 else c       # fresh emulator now and then (stale state guard)
        c = c2
        try:
            out = c.run_create(t, {int(k): v for k, v in items.items()}, name, slot, fixed, hdr, sd, pol)
        except RuntimeError as e:
            print('skip', e, file=sys.stderr); continue
        v = {'name': name, 'slot': slot, 'fixed': fixed, 'hdr0': bytes(hdr).hex(), 'seed': list(sd),
             'karma': pol.karma_rolls + 1, 'events': c.events, 'out': out}
        for e in v['events']:                     # the saved record is the final record: keep a flag, not a copy
            if e[0] == 'pcrec' and e[1] == out['rec']: e[1] = 'rec'
        if not retail:
            v['tables'] = t; v['items'] = {str(k): bytes(items[k][:74]).hex() for k in sorted(set(c.read_ids))}
        V.append(v)
    return V


# --- party formation from the roster (LAB_0410 add, LAB_0413 remove) ----------------------------------------------
PARTY_ADD, PARTY_REMOVE, ROSTER_PICK, PC_READ, PORTRAIT_POS, PARTY_DRAW = 0x8410, 0x84cc, 0x7f52, 0x5a4c, 0x6692, 0x77da
PARTY_N, PARTY_SLOT, PARTY_POS, ROSTER_LIST, PARTY = -15306, -15330, -15318, -11472, -17922

class Party(Combat):
    """LAB_0410 (CODE+0x8410) runs whole with the roster picker LAB_03F8 scripted (returns a list index; the list
    -11472 is the vector's), PCFILE reads LAB_033B returning a synthetic record, the portrait loader LAB_0371 and
    the party redraw LAB_03D8 stubbed. LAB_0413 (CODE+0x84cc) runs whole with the redraw stubbed."""
    def __init__(self):
        super().__init__()
        for off, nm in ((ROSTER_PICK, 'pick'), (PC_READ, 'pcread'), (PORTRAIT_POS, 'portrait'), (PARTY_DRAW, 'draw')):
            self._stub(off, nm, log=6 if nm in ('pcread', 'portrait') else 2)
        self.side = {'pcread': self._pcread}
    def _pcread(self, _, sp):
        self.uc.mem_write(self.r32(sp + 4), self.recbytes)

def make_party_vectors(n, seed):
    c = Party(); r = pyrandom.Random(seed); V = []
    for i in range(n):
        cnt = r.randint(0, 5) if r.random() < 0.6 else r.randint(1, 6)
        add = cnt < 6 and r.random() < 0.6
        W = []
        W.append((A4 + PARTY_N, struct.pack('>h', cnt)))
        W.append((A4 + PARTY_SLOT, b''.join(struct.pack('>h', r.randint(0, 15)) for _ in range(6))))
        W.append((A4 + PARTY_POS, b''.join(struct.pack('>h', r.randint(0, 5)) for _ in range(6))))
        W.append((A4 - 29122, bytes(r.choice([0, 1, 1, 2]) for _ in range(16))))
        W.append((A4 + PARTY, bytes(r.randint(0, 255) for _ in range(432 * 6))))
        c.apply(W)
        if add:
            idx = r.randint(0, 15); slot = r.randint(0, 15)
            c.uc.mem_write(A4 + ROSTER_LIST + 2 * idx, struct.pack('>h', slot))
            c.retvals = {'pick': idx if r.random() < 0.9 else 0xffff}
            c.recbytes = bytes(r.randint(0, 255) for _ in range(432))
            out = c.run_call(PARTY_ADD, [], (1, 2, 3))
            v = {'kind': 'add', 'idx': idx, 'pick': c.retvals['pick'], 'rec': c.recbytes.hex()}
        else:
            k = r.randint(0, max(0, cnt - 1))
            out = c.run_call(PARTY_REMOVE, [k], (1, 2, 3))
            v = {'kind': 'remove', 'n': k}
        v.update({'a4': A4, 'foot': {str(a): b for a, b in out['foot'].items()}, 'diff': {str(a): b for a, b in out['diff'].items()},
                  'seed': [1, 2, 3], 'effects': out['effects'], 'rng': out['rng']})
        V.append(v)
    return V


def pick_subset(V, n):
    """Greedy cover of (class, race, gender, spells, fixed pool, saved) features, then fill up to n."""
    def feat(v):
        if 'kind' in v:
            return {('k', v['kind']), ('pick', v.get('pick') == 0xffff), ('n', v.get('n'))}
        r = bytes.fromhex(v['out']['rec'])
        ev = v['events']
        return {('c', r[415]), ('r', r[413]), ('g', r[414]), ('sp', any(e[0] == 'spell' for e in ev)), ('fx', v['fixed']),
                ('sv', any(e[0] == 'pcrec' for e in ev)), ('sk', any(e[0] == 'cmd' and e[1] == 'skill' for e in ev)),
                ('kr', min(v['karma'], 4))}
    seen, out = set(), []
    for v in sorted(V, key=lambda v: -len(feat(v))):
        f = feat(v) - seen
        if f: out.append(v); seen |= feat(v)
    for v in V:
        if len(out) >= n: break
        if v not in out: out.append(v)
    return out[:max(n, len(out))]


if __name__ == '__main__':
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd'); ap.add_argument('out'); ap.add_argument('dest', nargs='?')
    ap.add_argument('--n', type=int, default=40); ap.add_argument('--seed', type=int, default=8)
    ap.add_argument('--retail', action='store_true')
    a = ap.parse_args()
    if a.cmd == 'subset':                     # subset IN.json OUT.json --n N (committed subsets of a generated set)
        V = pick_subset(json.load(open(a.out)), a.n)
        json.dump(V, open(a.dest, 'w'), separators=(',', ':'))
        print(len(V), 'vectors ->', a.dest); sys.exit(0)
    V = make_party_vectors(a.n, a.seed) if a.cmd == 'party' else make_vectors(a.n, a.seed, a.retail)
    json.dump(V, open(a.out, 'w'), separators=(',', ':'))
    print(len(V), 'vectors ->', a.out)
