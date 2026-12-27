/**
 * The inn's roster screen (`OV3+0x776`) and character creation (`OV6+0xA1C`) as the program orders them: what each key
 * does to the roster, the party and the screen's own choices. Drawing, files and words are the caller's.
 * Equal to the program on made-up state with scripted keys (`rules_oracle/rules21.py`, `__tests__/roster.test.ts`).
 *
 * Both read their keys through `io.key()`; a caller without one throws out of it, puts the memory back and runs the
 * screen again when the key is there (as the town services do).
 */
import { g, type Mem } from './rules-mem.ts';
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { buildCharacter, classRequirements, rollStats } from './rules5.ts';

export const ROSTER_SLOTS = 30;
/** places 0..19 are the player's characters, 20..29 hirelings */
export const OWN_SLOTS = 20;
/** what a command of these screens does with keys: the codes the program's input routine gives */
export const ROSTER_KEYS = { up: 242, down: 243, remove: 82, delete: 68, create: 67, exit: 27 } as const;

const PARTY_COUNT = -0x1672, PARTY_COUNT2 = -0x1671, PARTY = -0x1670, TOWN = -0x1661, LEFT_TOWN = -0x1665, SCREEN = -0x104a;
const rec = (roster: number, i: number) => roster + i * CHAR_SIZE;
const memberAt = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const copy = (m: Mem, to: number, from: number) => { for (let k = 0; k < CHAR_SIZE; k++) m.w8(to + k, m.r8(from + k)); };
const clear = (m: Mem, at: number) => { for (let k = 0; k < CHAR_SIZE; k++) m.w8(at + k, 0); };

export type RosterMsg =
  /** a hireling cannot be struck off the roster */
  | { what: 'hirelingKept' }
  /** the character carries an item the game needs */
  | { what: 'carries'; who: number }
  | { what: 'alone' } | { what: 'full' } | { what: 'noOwn' } | { what: 'tooMany' } | { what: 'hirelingsFirst' } | { what: 'short' };
export interface RosterView { stage: 'list' | 'pickDelete' | 'pickRemove'; top: number; listed: number[] }
export interface RosterIo {
  key(v: RosterView): number;
  confirm(what: 'delete' | 'hire', who: number, price: number): boolean;
  say(msg: RosterMsg): void;
  sound(n: number): void;
  /** the page of member `i` of the party */
  member(i: number): void;
  /** `OV6+0xA1C` */
  create(): void;
  /** `R+0x7B0E`: the roster is written out */
  store(): void;
  /** told at every place the program draws the list */
  drawn?(v: RosterView): void;
  /** the window asking which one opens (`on`) or closes */
  picking?(what: 'delete' | 'remove', on: boolean): void;
}
export interface RosterOpts { noStore?: boolean; anyTown?: boolean }

/** `OV3+0x2CA`: the party's records go back to their places in the roster */
export function partyToRoster(m: Mem, roster: number): void {
  for (let i = 0; i < m.r8(g(PARTY_COUNT)); i++) copy(m, rec(roster, m.r8(g(PARTY) + i)), memberAt(i));
}
/** the roster's copy of each party member goes to the party area */
export function rosterToParty(m: Mem, roster: number): void {
  for (let i = 0; i < m.r8(g(PARTY_COUNT)); i++) copy(m, memberAt(i), rec(roster, m.r8(g(PARTY) + i)));
}
/** who the inn lists: its hirelings on offer first, then the characters staying here */
export function innList(m: Mem, roster: number, o: RosterOpts = {}): number[] {
  const town = m.r8(g(TOWN)), here = (i: number) => m.r8(rec(roster, i)) !== 0 && (o.anyTown || m.r16(rec(roster, i) + 0x124) === town);
  const out: number[] = [];
  for (let i = OWN_SLOTS; i < ROSTER_SLOTS; i++) if (here(i) && m.r8(g(-0x1331) + i - OWN_SLOTS)) out.push(i);
  for (let i = 0; i < OWN_SLOTS; i++) if (here(i)) out.push(i);
  return out;
}
/** `R+0xBE54`: the party list closes up behind a place marked 0xFF, the record with it */
function closeUp(m: Mem): void {
  const n = () => m.r8(g(PARTY_COUNT));
  for (let d = 0; d < n(); d++) {
    if (m.r8(g(PARTY) + d) !== 0xff) continue;
    for (let s = d + 1; s < n(); s++) {
      if (m.r8(g(PARTY) + s) >= 0xff) continue;
      m.w8(g(PARTY) + d, m.r8(g(PARTY) + s));
      copy(m, memberAt(d), memberAt(s));
      m.w8(g(PARTY) + s, 0xff);
      clear(m, memberAt(s));
      break;
    }
  }
}
function drop(m: Mem, place: number): void {
  m.w8(g(PARTY) + place, 0xff);
  closeUp(m);
  m.w8(g(PARTY_COUNT), m.r8(g(PARTY_COUNT)) - 1);
}
/** `R+0x9CA0` */
const needed = (m: Mem, id: number) => Array.from({ length: 16 }, (_, i) => m.r8(g(-0x55ce) + i)).includes(id);
/** `R+0xC5BC`: members who are not hirelings */
const own = (m: Mem) => Array.from({ length: m.r8(g(PARTY_COUNT)) }, (_, i) => m.r8(g(PARTY) + i)).filter(i => i < OWN_SLOTS).length;

/** `OV3+0x19A2`: a member of the list (returns its place in the list) or of the party (its place); null when given up */
function pick(m: Mem, io: RosterIo, what: 'delete' | 'remove', top: number, listed: number[]): number | null {
  const v: RosterView = { stage: what === 'delete' ? 'pickDelete' : 'pickRemove', top, listed };
  io.picking?.(what, true);
  const done = (at: number | null) => { io.picking?.(what, false); return at; };
  for (;;) {
    let k = io.key(v);
    if (k === 6 || k === 27) return done(null);
    if (k >= 7 && k <= 10) { if (what === 'remove') continue; k += 0x2a; }
    if (what === 'delete') {
      if (k >= 201 && k <= 204) k -= 0x98;
      if (k >= 49 && k <= 52 && top + k - 49 < listed.length) return done(top + k - 49);
    } else if (k >= 201 && k <= 208 && k - 201 < m.r8(g(PARTY_COUNT))) return done(k - 201);
  }
}

/** the screen from its entry to its exit; `roster` is where the thirty records lie */
export function rosterScreen(m: Mem, roster: number, io: RosterIo, o: RosterOpts = {}): void {
  const store = () => { if (!o.noStore) io.store(); };
  // the entry, and again after creating a character: false when the inn was just left and there is no screen to show
  let listed: number[] = [], top = 0;
  const enter = () => {
    rosterToParty(m, roster);
    if (m.r16(g(-0x131a)) < 300) m.w8(g(-0x33a7), 1);
    if (m.r8(g(LEFT_TOWN))) { m.w8(g(SCREEN), 0); return false; }
    m.w8(g(SCREEN), 1);
    listed = innList(m, roster, o);
    top = 0;
    return true;
  };
  const view = (): RosterView => ({ stage: 'list', top, listed });
  if (!enter()) return;
  io.drawn?.(view());
  for (;;) {
    const k = io.key(view());
    const count = m.r8(g(PARTY_COUNT));
    if (k === 0 || k === 242) {
      if (top) { top -= 4; io.drawn?.(view()); }
    } else if (k === 1 || k === 243) {
      if (top <= listed.length - 5) { top += 4; io.drawn?.(view()); }
    } else if (k === 2 || k === 68) {
      if (!listed.length) continue;
      const at = pick(m, io, 'delete', top, listed);
      if (at === null) continue;
      const i = listed[at]!;
      if (i >= OWN_SLOTS) { io.say({ what: 'hirelingKept' }); continue; }
      if (Array.from({ length: 18 }, (_, s) => m.r8(rec(roster, i) + 0xdc + s)).some(id => needed(m, id))) { io.say({ what: 'carries', who: i }); continue; }
      if (!io.confirm('delete', i, 0)) continue;
      clear(m, rec(roster, i));
      listed = innList(m, roster, o);
      for (let p = 0; p < m.r8(g(PARTY_COUNT)); p++) if (m.r8(g(PARTY) + p) === i) drop(m, p);
      partyToRoster(m, roster);
      store();
      io.drawn?.(view());
    } else if (k === 3 || k === 82) {
      if (!count) continue;
      const at = pick(m, io, 'remove', top, listed);
      if (at === null) continue;
      partyToRoster(m, roster);
      drop(m, at);
      io.drawn?.(view());
    } else if (k === 4 || k === 67) {
      if (listed.length >= OWN_SLOTS) { io.say({ what: 'full' }); continue; }
      io.create();
      partyToRoster(m, roster);
      store();
      if (!enter()) return;
      io.drawn?.(view());
    } else if (k === 5 || k === 27 || k === 32 || k === 69 || k === 88) {
      if (!count) continue;
      if (!own(m)) { io.say({ what: 'alone' }); continue; }
      m.w8(g(PARTY_COUNT2), count);
      m.w8(g(LEFT_TOWN), m.r8(g(TOWN)));
      partyToRoster(m, roster);
      store();
      return;
    } else if ((k >= 7 && k <= 10) || (k >= 49 && k <= 52)) {
      const at = top + (k > 10 ? k - 0x2a : k) - 7;
      if (at >= listed.length) continue;
      const i = listed[at]!;
      if (Array.from({ length: count }, (_, p) => m.r8(g(PARTY) + p)).includes(i)) continue;
      if (count === 8) { io.sound(0x15); continue; }
      if (i >= OWN_SLOTS) {
        if (count === 7 && !own(m)) { io.say({ what: 'hirelingsFirst' }); continue; }
        const r = rec(roster, i), level = m.r8(r + 0x23), v = level + m.r8(r + 0x24);
        // the price named is not what is taken: the question says twenty times the level squared, the purse loses a hundred a level
        if (!io.confirm('hire', i, 20 * v * v)) continue;
        const fee = 100 * level, gold = m.r32(g(-0x1308));
        if (gold < fee) { io.say({ what: 'short' }); continue; }
        m.w32(g(-0x1308), gold - fee);
      } else if (own(m) > 5) { io.say({ what: 'tooMany' }); continue; }
      m.w8(g(PARTY) + count, i);
      m.w8(g(PARTY_COUNT), count + 1);
      copy(m, memberAt(count), rec(roster, i));
      io.drawn?.(view());
    } else if (k >= 201 && k <= 208) {
      if (k - 201 < count) io.member(k - 201);
    }
  }
}

// ---------------------------------------------------------------- creation

export interface CreateState {
  /** the free places of the roster and which of them is shown */
  free: number[]; at: number;
  stats: number[]; offered: number[];
  cls: number; align: number; column: 0 | 1; cursor: number;
  race: number; sex: number; place: number;
}
export interface CreateIo {
  key(c: CreateState, want: 'command' | 'swap' | 'notice', first: number): number;
  /** the name prompt's answer (empty: given up), at most 10 bytes */
  name(): number[];
  /** `R+0x971C` */
  sound(n: number): void;
  /** told where the program draws its choice */
  pick?(c: CreateState): void;
  /** told that a class and an alignment are still missing (a key dismisses it) */
  unchosen?(): void;
  /** where the mouse is, for the click that picks a line (key 86) */
  mouse?(): { x: number; y: number };
  /** what else the program draws, where it draws it (the cursor is `pick`) */
  draw?(c: CreateState, what: CreateMark): void;
}
export type CreateMark =
  /** the page of a new character, of another free place, or the figures alone */
  | ['page', 'full' | 'other' | 'stats']
  /** a class or alignment taken by Enter or a click, `old` (0xFF: none) giving way to `now` */
  | ['chosen', 'class' | 'align', 'enter' | 'click', number, number]
  /** an attribute's button */
  | ['attr', number, boolean]
  /** the question of the second attribute opens, and closes */
  | ['ask', number] | ['asked'];
export interface CreateOpts { keepRoll?: boolean; noExchange?: boolean }

/** `OV6+0x16EE`: the line under the pointer, 0 for none: 1..7 attributes, 8..17 classes, 18..20 alignments */
export function createHit(m: Mem, at: { readonly x: number; readonly y: number }): number {
  for (let i = 0; i === 0 || m.r16(g(-0x2f72) + 2 * i) !== 0xffff; i++) {   // the table of left edges ends the list
    const top = m.r8(g(-0x2f48) + i);
    if (at.y < top || at.y >= top + m.r8(g(-0x2f20) + i)) continue;
    const left = m.r16(g(-0x2f72) + 2 * i);
    if (at.x >= left && at.x < left + m.r8(g(-0x2f34) + i)) return i + 1;
  }
  return 0;
}

/** a click on line `h` of `createHit`'s numbering, for a caller that lays the screen out itself (ours) */
export const HIT_KEY = 1000;
const ATTR_KEYS: Record<number, number> = { 77: 0, 73: 1, 80: 2, 69: 3, 83: 4, 65: 5, 76: 6 };
/** work space of the screen (the program's own stack frame) */
const STATS = 0x3000000, FLAGS = 0x3000010;

/** the creation screen from its entry to its exit; the records are built in `roster` */
export function createScreen(m: Mem, roster: number, io: CreateIo, o: CreateOpts = {}): void {
  const back = m.r8(g(SCREEN));
  m.w8(g(SCREEN), 4);
  const c: CreateState = { free: [], at: 0, stats: Array<number>(7).fill(0), offered: Array<number>(10).fill(0), cls: 0xff, align: 0xff, column: 0, cursor: 0, race: 0, sex: 0, place: 0 };
  const read = () => {
    c.stats = Array.from({ length: 7 }, (_, i) => m.r8(STATS + i));
    c.offered = Array.from({ length: 10 }, (_, i) => m.r8(FLAGS + i));
  };
  const first = () => c.offered.findIndex(f => f !== 0);
  const shown = () => { read(); io.pick?.(c); };
  const slot = () => { c.place = c.free[c.at]!; c.race = c.place >> 2; c.sex = c.place & 1; };
  const draw = (what: CreateMark) => { read(); io.draw?.(c, what); };
  /** `OV6+0x670` with the choice highlighted when there is one */
  const offer = (kind: 'full' | 'stats') => {
    read();
    const d = first();
    c.cursor = d < 0 ? 0xff : d;
    draw(['page', kind]);
    if (d >= 0) shown();
  };
  const unchoose = () => { c.cls = 0xff; c.align = 0xff; c.column = 0; };
  const roll = () => { rollStats(m, STATS, FLAGS); };
  const hitOf = (k: number) => { if (k > HIT_KEY) return k - HIT_KEY; const at = io.mouse?.(); return at ? createHit(m, at) : 0; };
  const nextClass = (from: number) => { for (let j = from + 1; j <= 9; j++) if (c.offered[j]) { c.cursor = j; shown(); return; } };
  /** the move to the other column, with its highlight */
  const toggle = () => {
    if (c.column === 0 && c.cursor === 0xff) return;
    c.column = c.column ? 0 : 1;
    if (c.column === 1) { c.cursor = c.align !== 0xff ? c.align : 0; shown(); return; }
    c.cursor = c.cls;
    if (c.cursor === 0xff) nextClass(-1); else shown();
  };
  const exchange = (a: number) => {
    m.w8(g(SCREEN), 0x56);
    draw(['attr', a, true]);
    draw(['ask', a]);
    // `OV6+0x0`: a second attribute, by letter or click; Esc gives it up
    let b = -1;
    // while a second attribute is waited for, the list of lines to click ends after the seven attributes
    m.w16(g(-0x2f64), 0xffff);
    for (;;) {
      const k = io.key(c, 'swap', a);
      if (k === 0 || k === 27) break;
      let t = ATTR_KEYS[k];
      if (t === undefined && (k === 86 || k > HIT_KEY)) { const h = hitOf(k); if (h >= 1 && h <= 7) t = h - 1; }
      if (t !== undefined && t !== a) { b = t; break; }
    }
    m.w16(g(-0x2f64), 0xe3);
    draw(['asked']);
    draw(b >= 0 ? ['attr', b, true] : ['attr', a, false]);
    if (b >= 0) {
      if (!o.noExchange) { const x = m.r8(STATS + a); m.w8(STATS + a, m.r8(STATS + b)); m.w8(STATS + b, x); }
      classRequirements(m, STATS, FLAGS);
      unchoose();
      offer('stats');
    }
    m.w8(g(SCREEN), 4);
  };

  outer: for (;;) {
    unchoose();
    c.free = [];
    for (let i = 0; i < OWN_SLOTS; i++) if (!m.r8(rec(roster, i))) c.free.push(i);
    c.at = 0;
    if (!c.free.length) break;
    slot();
    roll();
    offer('full');
    for (;;) {
      const k = io.key(c, 'command', 0);
      io.sound(0x14);
      let change: number | null = null;
      if (k === 0 || k === 32 || k === 82) {
        if (!o.keepRoll) roll();
        unchoose();
        offer('stats');
      } else if (k === 1 || k === 67) {
        m.w8(g(SCREEN), 0xff);
        const built = buildCharacter(m, { name: c.cls !== 0xff && c.align !== 0xff ? io.name() : [] }, c.cls, c.race, c.align, c.sex, STATS, rec(roster, c.place));
        if (!built.ret && !built.calls.some(x => x[0] === 'name')) { io.unchosen?.(); io.key(c, 'notice', 0); }
        m.w8(g(SCREEN), 4);
        if (built.ret) continue outer;
      } else if (k === 2 || k === 13 + 14) break outer;
      else if (k === 3 || k === 242) { if (c.at) change = c.at - 1; }
      else if (k === 4 || k === 243) { if (c.at + 1 < c.free.length) change = c.at + 1; }
      else if (k === 9) toggle();
      else if (k === 13) {
        if (c.column === 0) { if (c.cursor !== 0xff) { draw(['chosen', 'class', 'enter', c.cls, c.cursor]); c.cls = c.cursor; toggle(); } }
        else { draw(['chosen', 'align', 'enter', c.align, c.cursor]); c.align = c.cursor; toggle(); }
      } else if (k === 240) {
        // with no class offered the program's cursor is 0xFF and it scans on past its list into its own frame: not reproduced
        if (c.column === 0) { for (let j = c.cursor === 0xff ? -1 : c.cursor - 1; j >= 0; j--) if (c.offered[j]) { c.cursor = j; shown(); break; } }
        else { c.cursor = Math.max(0, c.cursor - 1); shown(); }
      } else if (k === 241) {
        if (c.column === 0) nextClass((c.cursor << 24) >> 24);
        else { c.cursor = Math.min(2, c.cursor + 1); shown(); }
      } else if (k in ATTR_KEYS) exchange(ATTR_KEYS[k]!);
      else if (k === 86 || k > HIT_KEY) {
        const h = hitOf(k);
        if (h >= 1 && h <= 7) exchange(h - 1);
        else if (h >= 8 && h <= 17) {
          // a class by click: taken when offered; the other column is highlighted either way
          if (c.offered[h - 8]) { draw(['chosen', 'class', 'click', c.cls, h - 8]); c.cls = h - 8; }
          c.cursor = c.align !== 0xff ? c.align : 0;
          c.column = 1;
          shown();
        } else if (h >= 18) {
          draw(['chosen', 'align', 'click', c.align, h - 18]);
          c.align = h - 18;
          c.column = 0;
          if (c.cls !== 0xff) { c.cursor = c.cls; shown(); }
          else nextClass((c.cursor << 24) >> 24);   // from where the cursor stood
        }
      } else io.sound(0x15);
      if (change !== null) {
        c.at = change;
        c.cls = 0xff;
        c.align = 0xff;
        slot();
        read();
        const d = first();
        c.cursor = d < 0 ? 0xff : d;
        c.column = 0;
        draw(['page', 'other']);
        if (d >= 0) shown();
      }
    }
  }
  m.w8(g(SCREEN), back);
}
