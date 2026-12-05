/**
 * Might & Magic II (Amiga): the party's battle command menu, ported from the retail `mm2` (game-rules section 21, harness unit `bcmenu` in
 * `rules_oracle/rules13.py`). CODE+0x119C2 is the party half of the round loop CODE+0x12A22: `fight()` calls it for the member whose turn it is (A4-1269).
 * It was run WHOLE in the oracle with a scripted key stream and the text screen recorded as a cell picture on the game's two drawing pages; the port must read
 * only what the game read, write the same bytes, consume the same keys, log the same host calls and show the same picture at every key wait
 * (`__tests__/rules11.test.ts`).
 *
 * - CODE+0x119C2 the menu: counts the member's turn (A4-24128), skips a member who cannot act (condition >= 0x10), draws the prompt CODE+0x11866 (which of
 *   attack / fight / shoot / cast this member may use, then the always-present orders), polls for an Esc, else reads through the key filter CODE+0x1175C, and
 *   dispatches: Ctrl-A (quick: shoot target A, else attack target A), A attack A, B block, C cast (the spell picker CODE+0x79C6, the cast test CODE+0x13708,
 *   the dispatchers, the cost CODE+0x6DC6), D the options screen, E exchange places CODE+0x20FF2, F fight (target prompt), P the protection page CODE+0x133EC
 *   and the monster list CODE+0x129CC, Q / V the character sheet, R run CODE+0x116B0, S shoot (target prompt), U use CODE+0x1394A. B, A, Ctrl-A, R, a fight
 *   or shot that was not cancelled, a cast that happened and a use that did something end the turn; everything else asks again.
 * - Drawing: the battle screen's party lines CODE+0x12848, the monster list CODE+0x1265E, the message line CODE+0x64F8, the pop-up window of the exchange
 *   CODE+0x20DE0 (the window layer CODE+0x21624 / 0x21B9A / 0x21C1E with the screen saved under it).
 *
 * Host calls (`BcIo.call`): `resolve` [damage, hits, crit] (CODE+0x11040, the hit application: rules3 `resolvePartyHit`), `castCB` / `castNC` [spell]
 * (CODE+0xCFD0 / 0xCD90, the spell dispatchers: rules4 `castCombat` / `castNonCombat`; the host's return value is what the handler leaves in A4-31064, 1 = the
 * spell happened), `view` [key] (CODE+0x907A, the character sheet), `options` (CODE+0x13CCE, the options screen), `imsg` [n] (CODE+0x1374A, the item-use
 * message), `save` [x0, y0, x1, y1] / `restore` (the window layer's save-under, graphics driver commands 0x0B / 0x0C). Retail text and tables are never in this file.
 */
import { type Mem, g, itemRecAt } from './rules-mem.ts';
import { charPtr, unpackMonster, partyAttack, spellSpCost, spellGemGate, spellSpGate } from './rules.ts';
import { spellCombatGate, spellLocationGate } from './rules3.ts';
import { characterFlee } from './rules2.ts';
import { anywhereSpell, castSpell, useItem } from './rules4.ts';
import { chargeCast } from './rules5.ts';
import { type FeTty, type FeText, keyCursor, selectPage } from './rules9.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
const ESC = 0x1b;
const toupper = (c: number) => { c &= 0xffff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; };
const CODE_BASE = 0x100000, CODE_LEN = 0x2593c;
const MEMBER = -1269, MODE = -31154, PSIZE = -31066, PSIZE0 = -31065, FRONT = -24141, MCOUNT = -30654, MELEE = -1316;

/** a window of the text layer (the game's 20-byte records at A4-914: rectangle, cursor, pens, flags); TextScreen's own window type */
export interface BcWindow { x0: number; y0: number; x1: number; y1: number; cx: number; cy: number; pen: number; bpen: number; flags: number }
/** the text layer the menu draws with: rules9's primitives plus the window in use and the save-under of the pop-up windows */
export interface BcTty extends FeTty {
  win: BcWindow;
  select(w: BcWindow): void;
  /** the cells of the page being drawn on whose top-left pixel (pixel-window coordinates) is in the rectangle, to put back later */
  saveCells(x0: number, y0: number, x1: number, y1: number): unknown;
  restoreCells(s: unknown): void;
}
export interface BcIo {
  /** a key the routine waits for (CODE+0x97A2, or CODE+0x22586 under the cursor reader CODE+0x3D8C) */
  key(ctx?: string): number;
  /** the menu's own poll of the input port (CODE+0x22586 from CODE+0x119FE): the key waiting, 0 when none */
  poll(): number;
  call(name: string, args: number[]): number;
}
export interface Bc { m: Mem; t: BcTty; s: FeText; io: BcIo }
export interface BcOpts {
  /** null controls */
  noFrontMark?: boolean; castAlwaysEnds?: boolean; noShootRank?: boolean;
}

// ---- text helpers ------------------------------------------------------------------------------------------------------------------------------------------------
/** the strings the routines print: CODE addresses (pointer tables in DATA point into the code hunk); the game patches three of them (a digit, a letter) */
const patches = new WeakMap<Bc, Map<number, number>>();
function codeStr(B: Bc, p: number): number[] {
  if (p >= CODE_BASE && p < CODE_BASE + CODE_LEN) {
    const raw = Array.from(B.s.code(p) ?? []);
    const pt = patches.get(B);
    if (pt) for (const [a, v] of pt) { const i = a - p; if (i >= 0 && i < raw.length) raw[i] = v; }
    return raw;
  }
  const out: number[] = [];
  for (let q = p; ; q++) { const b = B.m.r8(q); if (b === 0) break; out.push(b); }
  return out;
}
function patch(B: Bc, addr: number, v: number) {
  let pt = patches.get(B); if (!pt) { pt = new Map(); patches.set(B, pt); }
  pt.set(addr, v & 0xff);
}
const ptrStr = (B: Bc, d: number) => codeStr(B, B.m.r32(A(d)));
const tblStr = (B: Bc, d: number, i: number) => codeStr(B, B.m.r32(A(d) + 4 * i));
const putsPea = (B: Bc, site: number) => B.t.puts(B.s.pea(site));
/** CODE+0x6DA6: the bottom row's 'Esc' line (the string pointer A4-0x7874) */
const back6DA6 = (B: Bc) => { B.t.gotoxy(0x0b, 0x17); B.t.puts(ptrStr(B, -0x7874)); };
/** CODE+0x44E0: a rule over the bottom row in the frame pen, then the text pen back */
function rule44E0(B: Bc) { B.t.pen(B.m.r8(A(-31313))); B.t.gotoxy(2, 0x17); for (let i = 0; i < 0x24; i++) B.t.putc(5); B.t.pen(B.m.r8(A(-31314))); }
/** CODE+0x1119E(n): clear the menu row 15 + n (to row 0x11) and put the cursor at its start */
function clearRow(B: Bc, n: number) { B.t.clear(1, n + 0x0f, 0x26, 0x11); B.t.gotoxy(1, n + 0x0f); }
/** CODE+0x3E02: a key in lo..hi (unsigned bytes) or Esc through the cursor reader CODE+0x3D8C */
function keyIn(B: Bc, lo: number, hi: number, ctx: string): number {
  const F = { m: B.m, t: B.t, s: B.s, io: { key: () => B.io.key(ctx), call: B.io.call } };
  for (;;) { const k = keyCursor(F) & 0xff; if (k === ESC) return k; if (k < (lo & 0xff) || k > (hi & 0xff)) continue; return k; }
}
/** CODE+0x9980: the length of the string at `p` without its trailing blanks */
function trimLen(m: Mem, p: number): number {
  let q = p; while (m.r8(q) !== 0) q++;
  q--; while (m.r8(q) === 0x20) q--;
  return q + 1 - p;
}
/** CODE+0x5030 / 0x5070: the monster name A4-4562 without its trailing blanks */
function monsterName(B: Bc) { const p = A(-4562), n = trimLen(B.m, p); for (let i = 0; i < n; i++) B.t.putc(s8(B.m.r8(p + i)) & 0xffff); }
/** CODE+0x64F8: message n on the message line (row 15 in battle, else 20): the table A4-29636's first string, the message, its second string; then a timed wait */
export function message(B: Bc, n: number) {
  const { m, t } = B;
  const r = m.r8(A(MODE)) === 2 ? 0x0f : 0x14;
  t.clear(1, r, 0x26, r + 2);
  const s = tblStr(B, -29636, n);
  t.gotoxy(16 - Math.trunc(s.length / 2), r + 1);
  t.puts(tblStr(B, -29636, 0)); t.puts(s); t.puts(tblStr(B, -29636, 1));
}

// ---- the window layer (CODE+0x21624 open, 0x21B9A select, 0x21C1E close) ---------------------------------------------------------------------------------------
export interface Win { w: BcWindow; type: number; level: number; saved: unknown }
const layers = new WeakMap<Bc, Win[]>();
/** the pool of three text windows; slot 0 is the start-up window (OVL+0x618: (0, 0)-(39, 23), selected once, so its level is 2) */
function pool(B: Bc): Win[] {
  let p = layers.get(B);
  if (!p) { p = [{ w: B.t.win, type: 0, level: 2, saved: null }]; layers.set(B, p); }
  return p;
}
const clampC = (v: number) => Math.min(v & 0xff, 39), clampR = (v: number) => Math.min(v & 0xff, 23);
export function winOpen(B: Bc, x0: number, y0: number, x1: number, y1: number): Win {
  let a = clampC(x0), b = clampR(y0), c = clampC(x1), d = clampR(y1);
  if (a > c) [a, c] = [c, a];
  if (b > d) [b, d] = [d, b];
  const p = pool(B);
  const w: Win = { w: { x0: a, y0: b, x1: c, y1: d, cx: 0, cy: 0, pen: 1, bpen: 0, flags: 0 }, type: 0, level: 0x80, saved: null };
  p.push(w);
  return w;
}
/** the window's record in the text window pool (CODE+0x21624 hands out the records at A4-914, 20 bytes each, the start-up window in the first): its address */
export function winAddr(B: Bc, w: Win): number { return A(-914) + 20 * pool(B).indexOf(w); }
export function winSelect(B: Bc, w: Win) {
  B.t.select(w.w);
  if ((w.type & 0x7f) === 1) {
    const r = [w.w.x0 * 8, w.w.y0 * 8, w.w.x1 * 8 + 7, w.w.y1 * 8 + 7];
    w.saved = B.t.saveCells(r[0], r[1], r[2], r[3]);
    B.io.call('save', r);
  }
  w.level = 1 + pool(B).filter(x => x.level !== 0).length;
  if (w.type < 0x80) B.t.putc(0x100);
}
export function winClose(B: Bc, w: Win) {
  if ((w.type & 0x7f) === 1) { if (w.saved) B.t.restoreCells(w.saved); w.saved = null; B.io.call('restore', []); }
  w.level = 0;
  const p = pool(B);
  p.splice(p.indexOf(w), 1);
  let top = p[0];
  for (const x of p) if (x.level > top.level) top = x;
  B.t.select(top.w);
  B.m.r8(A(-31207));   // a redraw flag the close tests (CODE+0x21CA8: with it set the view is redrawn, CODE+0x5080; never set in battle)
}

// ---- the battle screen -------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x12848: the party in two columns on rows 19..22: a mark for the front rank (A4-24141), the number, the name (inverse with a condition), the hit points */
export function partyLines(B: Bc, o: BcOpts = {}) {
  const { m, t } = B;
  let col = 1;
  for (let i = 0; i < 8; i++) {
    const row = Math.trunc(i / 2) + 0x13;
    if (i < s16(m.r16(A(PSIZE)))) {
      const ch = charPtr(m, i);
      t.gotoxy(col, row);
      t.putc(i < m.r8(A(FRONT)) && !o.noFrontMark ? 0x17 : 0x20);
      t.putc(i + 0x31); t.putc(0x29);
      if (m.r8(ch + 38) !== 0) t.inverse(true);
      t.putc(0x20); t.puts(codeStr(B, ch)); t.putc(0x20); t.inverse(false); t.putc(0x2f);
      const hp = m.r16(ch + 94);
      if (hp < 1000) { t.number(hp, 1, 0x20); if (hp < 100) t.putc(0x20); if (hp < 10) t.putc(0x20); }
      else putsPea(B, 0x1295a);
    } else t.clear(col, row, col + 0x12, row);
    col = col === 1 ? 0x14 : 1;
  }
}
/** CODE+0x1265E: monster line `i` (rows 3..13 from column 16): the reach mark (A4-1316), the letter, the name, or for a condition the name, dots and the
 * condition word (A4-28604 by the highest status bit); line 10 sums up the monsters past the tenth ('+' count, the eleventh's name, an 's') */
export function monsterLine(B: Bc, i: number) {
  const { m, t } = B;
  if (i > 10) i = 10;
  t.gotoxy(0x10, i + 3);
  if (i === 10) {
    const extra = (m.r8(A(MCOUNT)) - 10) & 0xff;
    t.gotoxy(0x10, 0x0d); t.putc(0x2b); t.number(extra, 1, 0x20); t.putc(0x20);
    unpackMonster(m, 10);
    monsterName(B);
    if (extra !== 1) {
      const last = (trimLen(m, A(-4562)) - 1) & 0xff;
      if (m.r8(A(MCOUNT)) > 10 && m.r8(A(-4562) + last) !== 0x73) t.putc(0x73);
    }
    t.putc(0x20);
    return;
  }
  t.putc(i < m.r8(A(MELEE)) ? 0x17 : 0x20);
  t.putc(i + 0x41); t.putc(0x29); t.putc(0x20);
  unpackMonster(m, i);
  const st = m.r8(A(-1305) + i);
  if (st === 0) { t.puts(codeStr(B, A(-4562))); putsPea(B, 0x127a6); return; }
  monsterName(B);
  let n = trimLen(m, A(-4562)) & 0xff;
  for (;;) { const d = n; n = (n + 1) & 0xff; if (d >= 0x0e) break; t.putc(0x2e); }
  t.putc(0x2f);
  let s = st, c = 0;
  while (s < 0x80) { c = (c + 1) & 0xff; s = (s << 1) & 0xff; }
  if (c > 7) c = 7;
  t.puts(tblStr(B, -28604, c));
}
/** CODE+0x129CC: the monster list (eleven lines; a line past the monster count is cleared) */
export function monsterList(B: Bc) {
  for (let i = 0; i < 11; i++) {
    if (i < B.m.r8(A(MCOUNT))) monsterLine(B, i);
    else B.t.clear(0x10, i + 3, 0x26, i + 3);
  }
}
/** CODE+0x133EC: the protection page in the monster list's place (the active protections A4-31133.. with their names, the two resistances in %, the
 * monsters' armour penalty A4-31141 when set), until Esc */
export function protectionPage(B: Bc) {
  const { m, t } = B;
  let row = 5;
  t.clear(0x10, 3, 0x26, 0x0d);
  t.gotoxy(0x13, 3); putsPea(B, 0x1341a);
  for (let j = 0; j < 5; j++) {
    const v = m.r8(m.r32(A(-28080) + 4 * j));
    if (v === 0) continue;
    t.gotoxy(0x11, row++); t.puts(tblStr(B, -28060, j));
    if (j === 4) t.number(v, 1, 0x20);
  }
  t.gotoxy(0x11, row++); putsPea(B, 0x134ba); t.number(m.r8(A(-31146)), 1, 0x20); t.putc(0x25);
  t.gotoxy(0x11, row++); putsPea(B, 0x134fc); t.number(m.r8(A(-31145)), 1, 0x20); t.putc(0x25);
  if (m.r8(A(-31141))) { t.gotoxy(0x11, row++); putsPea(B, 0x13544); t.number(m.r8(A(-31141)), 1, 0x20); putsPea(B, 0x13564); }
  back6DA6(B);
  while ((B.io.key('protection') & 0xffff) !== ESC) { /* again */ }
  rule44E0(B);
}

// ---- the menu --------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1181E: menu label `kind` (A4-28572) at the position table entry `idx` (A4-28500 columns, A4-28491 rows) */
function label(B: Bc, kind: number, idx: number) {
  B.t.gotoxy(B.m.r8(A(-28500) + idx), B.m.r8(A(-28491) + idx));
  B.t.puts(tblStr(B, -28572, kind));
}
/** what the prompt allows: A4-24118 attack / fight, A4-24117 shoot, A4-24116 cast */
export interface BcAllowed { melee: boolean; shoot: boolean; cast: boolean }
/** CODE+0x11866: the prompt for member A4-1269: the member's name, then the orders it may give (attack and fight in the front rank, shoot for an Archer or
 * from the back with a missile weapon, cast with spell levels and spell points and not silenced) and the five that are always there */
export function prompt(B: Bc, o: BcOpts = {}): BcAllowed {
  const { m, t } = B;
  for (const d of [-24115, -24116, -24117, -24118]) m.w8(A(d), 0);
  clearRow(B, 0);
  const me = m.r8(A(MEMBER)), ch = charPtr(m, me);
  putsPea(B, 0x11898);
  t.gotoxy(2, 0x10);
  t.puts(codeStr(B, ch));
  if (me < m.r8(A(FRONT))) m.w8(A(-24118), m.r8(A(-24118)) + 1);
  if ((m.r8(ch + 15) === 2 || me >= m.r8(A(FRONT)) || o.noShootRank) && m.r8(ch + 78) !== 0) m.w8(A(-24117), m.r8(A(-24117)) + 1);
  if (!(m.r8(ch + 38) & 2) && m.r8(ch + 114) !== 0 && m.r16(ch + 88) !== 0) m.w8(A(-24116), m.r8(A(-24116)) + 1);
  let row = 0;
  if (m.r8(A(-24118))) { label(B, 0, row++); label(B, 1, row++); }
  if (m.r8(A(-24117))) label(B, 2, row++);
  if (m.r8(A(-24116))) label(B, 3, row++);
  for (let i = 0; i < 5; i++) label(B, i + 4, row++);
  return { melee: m.r8(A(-24118)) !== 0, shoot: m.r8(A(-24117)) !== 0, cast: m.r8(A(-24116)) !== 0 };
}
/** CODE+0x1175C: keys (case folded) until one the member may use: B D P Q V U E R Ctrl-A always, A and F with A4-24118, S with A4-24117, C with A4-24116 */
export function keyFilter(B: Bc): number {
  const m = B.m;
  m.w8(A(-29148), 0xfd);
  for (;;) {
    const k = toupper(B.io.key('menu'));
    let ok = [0x42, 0x44, 0x50, 0x51, 0x56, 0x55, 0x45, 0x52, 0x01].includes(k);
    if ((k === 0x41 || k === 0x46) && m.r8(A(-24118))) ok = true;
    if (k === 0x53 && m.r8(A(-24117))) ok = true;
    if (k === 0x43 && m.r8(A(-24116))) ok = true;
    if (ok) return k;
  }
}
/**
 * CODE+0x111DA with its two entries CODE+0x11610 (shoot: A4-24114 = 1) and CODE+0x1162C (attack: A4-24114 = 0): target 0xFF asks for the target (letters
 * A.. up to the monsters in reach; the prompt string's last letter is patched in), Esc cancels (returns 0); otherwise the attack itself (rules `partyAttack`,
 * harness 4.2) and the hit application (host `resolve`); returns 1.
 */
export function attack(B: Bc, target: number, ranged: boolean): number {
  const { m, t } = B;
  m.w8(A(-24114), ranged ? 1 : 0);
  let n = ranged ? m.r8(A(MCOUNT)) : m.r8(A(MELEE));
  if (n > 10) n = 10;
  if (n <= 1) target = 0;
  let go = 1;
  if ((target & 0xff) === 0xff) {
    const last = (n + 0x40) & 0xff;
    patch(B, m.r32(A(-28482)) + 12, last);
    clearRow(B, 0);
    putsPea(B, ranged ? 0x11252 : 0x11246);
    t.puts(ptrStr(B, -28482));
    back6DA6(B);
    let k: number;
    for (;;) { k = toupper(B.io.key('target')); if (k === ESC || (s16(k) >= 0x41 && k <= last)) break; }
    rule44E0(B);
    if (k === ESC) go = 0; else target = (k - 0x41) & 0xff;
  }
  if (!go) return 0;
  const r = partyAttack(m, target & 0xff);
  B.io.call('resolve', r.calls[0][1]);
  return 1;
}
/** the cast that follows a spell pick (the menu's C, CODE+0x11A9C..0x11AF6): the handler through the dispatcher the cast test picks (host `castNC` / `castCB`) */
function castPicked(B: Bc, sp: number, o: BcOpts): number {
  const m = B.m;
  m.w16(A(-1342), 0); m.w8(A(-1339), 0); m.w8(A(-31209), 1);
  m.w32(A(-18380), charPtr(m, m.r8(A(MEMBER))));
  dispatch(B, anywhereSpell(m, sp) !== 0 ? 'castNC' : 'castCB', sp);
  if (m.r8(A(-31064)) || o.castAlwaysEnds) { chargeCast(m); partyLines(B, o); return 1; }
  return 0;
}
/** a dispatcher call: the host runs the handler and answers A4-31064 (did the spell happen) */
function dispatch(B: Bc, name: 'castNC' | 'castCB', sp: number) {
  const ok = B.io.call(name, [sp]);
  B.m.w8(A(-31064), ok);
}
/** CODE+0x79C6: the spell picker for the caster `ch`: a level 1..(+0x72), then a number 1..7 among the level's spells (A4-29653 counts, A4-29662 bases) that the
 * caster knows (book bits +0x51.., masks A4-29644); the sorcerous classes (Archer 2, Sorcerer 4) pick from the first 48, the others the clerical 48. Then the
 * cost (CODE+0x4BBC) and the gates (combat, location, gems, SP: rules 12.4, each with its message). Returns the spell, or 0xFFFF (Esc, or a gate refused). */
export function spellPicker(B: Bc, ch: number): number {
  const { m, t } = B;
  const row = m.r8(A(MODE)) === 2 ? 0x0f : 0x15;
  m.w8(A(-31064), 0);
  const known: number[] = [];
  for (let b = 0; b < 6; b++) { const v = m.r8(ch + 81 + b); for (let j = 0; j < 8; j++) known.push(v & m.r8(A(-29644) + j) ? 1 : 0); }
  t.gotoxy(2, row); putsPea(B, 0x79fe);
  const lk = keyIn(B, 0x31, (m.r8(ch + 114) + 0x30) & 0xff, 'level');
  if (lk === ESC) return 0xffff;
  t.putc(lk);
  const lv = lk - 0x31;
  t.gotoxy(0x0c, row + 1); putsPea(B, 0x7a5a);
  let n: number, idx = 0;
  for (;;) {
    n = keyIn(B, 0x31, 0x37, 'spell');
    if (n !== ESC && ((n - 0x31) & 0xff) >= m.r8(A(-29653) + lv)) continue;
    idx = (m.r8(A(-29662) + lv) + n - 0x31) & 0xffff;
    if (n === ESC) break;
    if (known[s16(idx)]) break;
  }
  if (n === ESC) return 0xffff;
  t.putc(n);
  let sp = idx;
  if (m.r8(ch + 15) !== 2 && m.r8(ch + 15) !== 4) sp = (sp + 0x30) & 0xffff;
  const rec = A(-11006) + 2 * s16(sp);
  spellSpCost(m, ch, rec);
  const gates: (() => { ok: number; calls: [string, number[]][] })[] = [() => spellCombatGate(m, rec), () => spellLocationGate(m, rec), () => spellGemGate(m, ch, rec), () => spellSpGate(m, ch)];
  for (const gt of gates) { const r = gt(); for (const [nm, a] of r.calls) if (nm === 'msg') message(B, a[0]); if (!r.ok) return 0xffff; }
  return sp;
}
/** CODE+0x1394A: use an item: A-F the pack, 1-6 the equipped ones (an empty slot is not taken), Esc; no use power: message 15; else the item routines
 * (rules4 `useItem`, harness 13.6) with their cast CODE+0x13AE2 (rules4 `castSpell`, the party lines after it) */
export function useCommand(B: Bc) {
  const { m, t } = B;
  const ch = charPtr(m, m.r8(A(MEMBER)));
  m.w8(A(-16140), 0); m.w8(A(-31064), 0);
  clearRow(B, 0); t.gotoxy(9, 0x0f); putsPea(B, 0x13982); back6DA6(B);
  let k: number;
  for (;;) {
    k = toupper(B.io.key('item'));
    if (k === ESC) break;
    if (k >= 0x41 && k <= 0x46 && m.r8(ch + 58 + k - 0x41) !== 0) break;
    if (k >= 0x31 && k <= 0x36 && m.r8(ch + 40 + k - 0x31) !== 0) break;
  }
  rule44E0(B);
  if (k === ESC) return;
  const id = k >= 0x41 ? m.r8(ch + 58 + k - 0x41) : m.r8(ch + 40 + k - 0x31);
  const rec = itemRecAt(m, id, k >= 0x41 ? ch + 0x46 + k - 0x41 : ch + 0x34 + k - 0x31);   // MM2: A4-16126 + 20 * id (item page: rules-mem)
  if (m.r8(rec + 15) === 0) { B.io.call('imsg', [0x0f]); return; }
  const calls = useItem(m, k >= 0x41 ? 'pack' : 'equip', ch, rec, k >= 0x41 ? k - 0x41 : k - 0x31);
  for (const [nm, a] of calls) {
    if (nm === 'msg') B.io.call('imsg', [a[0]]);
    else if (nm === 'cast') {
      const cc = castSpell(m, ch, a[2], { dispatch: (which, sp) => dispatch(B, which === 'dispNC' ? 'castNC' : 'castCB', sp) });
      for (const [n2, a2] of cc) if (n2 === 'msg') message(B, a2[0]);
      if (cc.some(c => c[0] === 'dispNC' || c[0] === 'dispCB')) partyLines(B);
    }
  }
}
/** CODE+0x20DE0: the exchange pop-up (a save-under window at (9, 8)-(30, 13)): the first place (the member, or a digit when `first` is 0xFF), then the second
 * (digits 1..`maxch`); returns the two places 0-based, or Esc in either */
function exchangePick(B: Bc, maxch: number, first: number): [number, number] {
  const { m, t } = B;
  let b = ESC;
  patch(B, m.r32(A(-25730)) + 14, maxch); patch(B, m.r32(A(-25726)) + 10, maxch);
  selectPage({ m, t, s: B.s, io: { key: () => B.io.key(), call: B.io.call } }, 0);
  const w = winOpen(B, 9, 8, 0x1e, 0x0d);
  w.type = 1;
  w.w.bpen = m.r8(A(-31308));
  winSelect(B, w);
  t.pen(m.r8(A(-31312)));
  t.box(0x10, 0x11, 0x12, 0x13, 0x0e, 0x0f, 0x14, 0x15);
  t.gotoxy(2, 1); t.puts(ptrStr(B, -25730));
  t.gotoxy(6, 2); t.puts(ptrStr(B, -25726));
  t.gotoxy(2, 4); t.puts(ptrStr(B, -30836));
  t.gotoxy(0x13, 1);
  let a = (first & 0xff) === 0xff ? keyIn(B, 0x31, maxch, 'place') : (first + 0x31) & 0xff;
  if (a !== ESC) {
    t.putc(a);
    t.gotoxy(0x13, 2);
    b = keyIn(B, 0x31, maxch, 'place');
    if (b !== ESC) { t.putc(b); a = (a - 0x31) & 0xff; b = (b - 0x31) & 0xff; }
  }
  winClose(B, w);
  return [a, b];
}
/** CODE+0x20FF2: exchange two places of the party order (A4-31082 slots, A4-24128 turn counts); 1 when done */
export function exchange(B: Bc, size: number, member: number): number {
  const m = B.m;
  const [p, q] = exchangePick(B, (size + 0x30) & 0xff, member);
  if (p === ESC || q === ESC) return 0;
  const sl = A(-31082), tc = A(-24128);
  const w = m.r16(sl + 2 * p); m.w16(sl + 2 * p, m.r16(sl + 2 * q)); m.w16(sl + 2 * q, w);
  const c = m.r8(tc + p); m.w8(tc + p, m.r8(tc + q)); m.w8(tc + q, c);
  return 1;
}
/** the menu's outcome for the engine: how the turn ended */
export type BcEnd = 'skip' | 'quick' | 'attack' | 'block' | 'cast' | 'exchange' | 'fight' | 'run' | 'shoot' | 'use';
/** CODE+0x119C2: one member's turn (A4-1269) */
export function commandMenu(B: Bc, o: BcOpts = {}): BcEnd {
  const { m } = B;
  const me = m.r8(A(MEMBER));
  m.w8(A(-24128) + me, m.r8(A(-24128) + me) + 1);
  if (m.r8(charPtr(m, me) + 38) >= 0x10) return 'skip';
  let redraw = 1, done = 0, end: BcEnd = 'block';
  const F = () => ({ m, t: B.t, s: B.s, io: { key: () => B.io.key(), call: B.io.call } });
  do {
    if (redraw) prompt(B, o);
    let k = B.io.poll() & 0xffff;
    if (k !== ESC) k = keyFilter(B);
    redraw = 0; done = 0;
    switch (k) {
      case 0x01:
        if (m.r8(A(-24117))) attack(B, 0, true); else if (m.r8(A(-24118))) attack(B, 0, false);
        done = 1; end = 'quick'; break;
      case 0x41: attack(B, 0, false); done = 1; end = 'attack'; break;
      case 0x42: done = 1; end = 'block'; break;
      case 0x43: {
        back6DA6(B); clearRow(B, 0);
        const sp = spellPicker(B, charPtr(m, me));
        if (sp !== 0xffff) { done = castPicked(B, sp, o); end = 'cast'; }
        m.w8(A(-31209), 0); redraw = 1; rule44E0(B);
        break;
      }
      case 0x44: B.io.call('options', []); selectPage(F(), 0); break;
      case 0x45: done = exchange(B, m.r8(A(PSIZE0)), me); if (done) { partyLines(B, o); end = 'exchange'; } break;
      case 0x46: done = attack(B, 0xff, false); redraw = 1; end = 'fight'; break;
      case 0x50: protectionPage(B); monsterList(B); break;
      case 0x51: case 0x56: B.io.call('view', [k === 0x56 ? me + 0x31 : k]); selectPage(F(), 0); break;
      case 0x52: if (characterFlee(m).length) partyLines(B, o); done = 1; end = 'run'; break;
      case 0x53: done = attack(B, 0xff, true); redraw = 1; end = 'shoot'; break;
      case 0x55: useCommand(B); if (m.r8(A(-16140))) { done = 1; m.w8(A(-16140), 0); end = 'use'; } redraw = 1; break;
      default: break;
    }
  } while (!done);
  return end;
}
/** the keys the menu takes, and what they do (the engine's and the view's list) */
export const MENU_KEYS: Record<number, string> = {
  0x01: 'quick attack', 0x41: 'attack', 0x42: 'block', 0x43: 'cast', 0x44: 'options', 0x45: 'exchange', 0x46: 'fight', 0x50: 'protection',
  0x51: 'view', 0x52: 'run', 0x53: 'shoot', 0x55: 'use', 0x56: 'view',
};
/** a text layer that draws nothing, with the window bookkeeping the menu needs (the engine runs the menu for its state; a view replays it onto a TextScreen) */
export function nullBcTty(): BcTty {
  const f = () => {};
  const t: BcTty = {
    win: { x0: 0, y0: 0, x1: 39, y1: 23, cx: 0, cy: 0, pen: 1, bpen: 0, flags: 0 }, advance: 1,
    gotoxy: (c, r) => { t.win.cx = c & 0xff; t.win.cy = r & 0xff; }, pen: f, inverse: f, putc: f, puts: f, number: f, clear: f, box: f, hline: f, vline: f, backspace: f,
    lineMode: f, setPage: f, copyPage: f, copyRect: f, fillPen: f, fillPx: f,
    select: w => { t.win = w; }, saveCells: () => null, restoreCells: f,
  };
  return t;
}
