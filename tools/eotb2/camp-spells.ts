/**
 * Memorising, praying and scribing in `START.EXE` (overlay unit at 0x65020): who may (+0x3E4), how many spells of
 * each level (+0x9DF), the list built from what a member holds (+0x8C), the window's keys, what is written back
 * (+0x212) and the scroll list (+0x176C). The routines work in the program's own scratch bytes (0x6C76-0x6D01), so
 * these do too. Compared with the program under Unicorn (`rules_oracle/camp_spells.py`); game-rules.md section 22.
 * Drawing is not ported.
 */
import { memberAt, present } from './party.ts';
import { B, type Game2 } from './remake/rules.ts';

/**
 * Data-segment places. Scratch: one level per spell (`levels`, copied from the program's string), eight levels of
 * eleven bytes (how many known, then their numbers), the slots used per level, and two counts per spell (chosen, of
 * which held). Tables: slots by class level, a priest's extra by wisdom, the class flags.
 */
const S = { levels: 0x6c76, list: 0x6c9a, used: 0x6cf2, counts: 0x6cf8, waiting: 0x6d42, mageLevels: 0x0bbb, priestLevels: 0x0bdc,
  priest: 0x0c05, wisdom: 0x0c8d, paladin: 0x0ccd, mage: 0x0d55, classFlags: 0x1f9a, classes: 0x3262 } as const;
const M = { mageList: 0x39, priestList: 0x89, book: 0xd9, wisdom: 0x13, cls: 0x22, food: 0x25, level: 0x26, items: 0xdd } as const;
/** spell 29 sits in a priest's first slot and is never counted */
const TURNING = 0x1d, BOOK = 0x1d, SCROLL = 0x22, PRIESTS = 0xf7ffffff, PALADINS = 0x0a9bbd1d;

const place = (g: Game2, c: number, want: number) => [0, 1, 2].findIndex(i => g.s8(S.classes + 3 * g.s8(memberAt(c) + M.cls) + i) === want);
const itemByte = (item: number, at: number) => (B.items + 14 * item + at) & 0xffff;
/** 0x1E38B: the first slot of 27 holding an item of this type and value (-1: any value), or -1 */
export function findItem(g: Game2, c: number, type: number, value: number): number {
  for (let s = 0; s < 27; s++) {
    const item = g.u16(memberAt(c) + M.items + 2 * s);
    if (item && g.s8(itemByte(item, 4)) === type && (value === -1 || g.s8(itemByte(item, 13)) === value)) return s;
  }
  return -1;
}
/** 0x1E401: a ring of this value on either hand's ring slot */
const ring = (g: Game2, c: number, value: number) => [25, 26].some(s => {
  const item = g.u16(memberAt(c) + M.items + 2 * s);
  return !!item && g.s8(itemByte(item, 4)) === 0x2f && g.s8(itemByte(item, 13)) === value;
});

export type CampAsk = 0x17 | 0x1a | 0x31 | 0x35;          // memorise, pray, scribe, drop a member
export type Choice = { member: number } | { message: number };
/**
 * 0x65407: the member for a camp action, or the program's message for why there is none. A lone candidate is taken
 * without asking (and without the book test); else `pick` chooses among those offered (-1: nobody)
 */
export function chooseMember(g: Game2, what: CampAsk, pick: (offered: number[]) => number): Choice {
  const want = what === 0x1a ? 0x14 : 2, offered: number[] = [];
  let blocked = false;
  for (let c = 0; c < 6; c++) {
    const m = memberAt(c);
    if (!(present(g, c, 1) && (g.s8(S.classFlags + g.s8(m + M.cls)) & want)) && !(what === 0x35 && present(g, c, 1))) continue;
    if (what === 0x35 || (g.u8(m + M.food) && present(g, c, 4))) offered.push(c);
    else blocked = true;
  }
  if (!offered.length) return { message: what === 0x17 ? (blocked ? 0x1c : 0x48) : what === 0x1a ? (blocked ? 0x1b : 0x49) : what === 0x31 ? 0x34 : 0 };
  if (offered.length === 1) {
    const c = offered[0]!, at = place(g, c, 4);
    return at !== -1 && g.s8(memberAt(c) + M.level + at) <= 8 ? { message: 0x18 } : { member: c };
  }
  const c = pick(offered);
  if (c < 0 || what === 0x35) return { member: c };
  const m = memberAt(c);
  if (want === 0x14 && (g.s8(S.classFlags + g.s8(m + M.cls)) & 0x10) && g.s8(m + M.level) <= 8) return { message: 0x18 };
  if (want === 2 && findItem(g, c, BOOK, -1) === -1) return { message: 0x19 };
  return { member: c };
}

export interface SpellWindow { member: number; priest: boolean; slots: number[]; level: number; cursor: number; drawn: number }

/** 0x65A02: slots by level and the spells there are to choose from */
export function spellSlots(g: Game2, c: number, priest: boolean): { slots: number[]; known: number } {
  const m = memberAt(c), wis = Math.max(g.s8(m + M.wisdom) - 12, 0), slots = new Array<number>(8).fill(0);
  const level = (cls: number) => g.s8(m + M.level + place(g, c, cls));
  if (priest) {
    if (place(g, c, 2) !== -1) {
      const at = level(2) - 1;
      for (let i = 0; i < 8; i++) {
        let n = g.u8((S.priest + 8 * at + i) & 0xffff);
        if (n) n = (n + g.u8(S.wisdom + 8 * wis + i)) & 0xff;
        slots[i] = n;
      }
      return { slots, known: PRIESTS };
    }
    if (place(g, c, 4) !== -1) {
      const at = Math.max(level(4) - 1, 0);
      for (let i = 0; i < 8; i++) slots[i] = g.u8(S.paladin + 8 * at + i);
      return { slots, known: PALADINS };
    }
    return { slots, known: 0 };
  }
  if (place(g, c, 1) === -1) return { slots, known: 0 };
  const at = level(1) - 1;
  for (let i = 0; i < 8; i++) slots[i] = g.u8((S.mage + 8 * at + i) & 0xffff);
  if (ring(g, c, 1)) { slots[3] = (slots[3]! << 1) & 0xff; slots[4] = (slots[4]! << 1) & 0xff; }
  return { slots, known: g.u32(m + M.book) };
}

/** 0x650AC: count what the member holds and list what may be chosen */
export function openSpells(g: Game2, c: number, priest: boolean): SpellWindow {
  const { slots, known } = spellSlots(g, c, priest), m = memberAt(c);
  g.d.fill(0, S.list, S.list + 0x50);
  g.d.fill(0, S.used, S.used + 8);
  g.d.fill(0, S.used + 8, S.used + 8 + 0x48);
  g.d.fill(0, S.levels, S.levels + 0x20);
  for (let i = 0, from = priest ? S.priestLevels : S.mageLevels; g.u8(from + i); i++) g.w8(S.levels + i, g.u8(from + i));
  const bump = (at: number, by: number) => g.w8(at & 0xffff, g.u8(at & 0xffff) + by);
  const list = m + (priest ? M.priestList : M.mageList);
  for (let i = 0; i < 80; i++) {
    let v = g.s8(list + i);
    if (!v || v === TURNING) continue;
    if (v > 0) bump(S.counts + 2 * v + 1, 1);
    else v = -v;
    bump(S.counts + 2 + 2 * (v - 1), 1);
    bump(S.used - 1 + g.s8(S.levels + v - 1), 1);
  }
  for (let i = 0; i < 32; i++) {
    if (!(known & (1 << i))) continue;
    const at = g.s8(S.levels + i) - 1;
    if (priest && !slots[at]) continue;
    if (at < 0) continue;
    bump(S.list + 11 * at, 1);
    g.w8(S.list + 11 * at + g.s8(S.list + 11 * at), i + 1);
  }
  const w: SpellWindow = { member: c, priest, slots, level: 0, cursor: 0, drawn: -1 };
  settle(g, w);
  return w;
}

/** before each key: the cursor is brought into the level's list */
function settle(g: Game2, w: SpellWindow): void {
  const n = g.s8(S.list + 11 * w.level);
  if (w.cursor < 0) w.cursor = n - 1;
  if (n <= w.cursor) w.cursor = 0;
  w.drawn = w.cursor;
}

/** the program's key codes for the window, the buttons' (0x8000 up) among them */
export const SPELL_KEYS = { home: 0x5b, left: 0x5c, end: 0x5d, up: 0x60, take: 0x61, down: 0x62, right: 0x66, drop: 0x69, close: 0x6e,
  clear: 0x8017, done: 0x8018, takeButton: 0x8019, level: 0x801a } as const;
const TAKE = [0x2b, 0x3d, 0x0d, 0x61, 0x6a, 0x8019], DROP = [0x0c, 0x42, 0x69];

/** one key; false when the window closes (then `commitSpells`) */
export function spellKey(g: Game2, w: SpellWindow, key: number): boolean {
  if (key === SPELL_KEYS.left) key = w.level ? 0x8019 + w.level : 0x8020;   // (as compiled: one more than the last tab)
  else if (key === SPELL_KEYS.right) key = 0x801a + ((w.level + 1) % 8);   // (from the seventh level nothing happens)
  else if (key === SPELL_KEYS.close) key = SPELL_KEYS.done;
  const lv = w.level, rows = S.list + 11 * lv, n = () => g.s8(rows);
  const countAt = (row: number) => (S.counts + 2 * g.s8(rows + 1 + row)) & 0xffff;
  const bump = (at: number, by: number) => g.w8(at, g.u8(at) + by);
  if (key === SPELL_KEYS.done) return false;
  if (key >= SPELL_KEYS.level && key < SPELL_KEYS.level + 7) {
    const next = key - SPELL_KEYS.level;
    if (next !== lv) { w.level = next; w.cursor = 0; }
  } else if (key === SPELL_KEYS.clear) {
    if (g.u8(S.used + lv)) for (let i = 0; i < n(); i++) { bump(S.used + lv, -g.u8(countAt(i))); g.w8(countAt(i), 0); }
  } else if (key === SPELL_KEYS.home) w.cursor = 0;
  else if (key === SPELL_KEYS.end) w.cursor = n() - 1;
  else if (key === SPELL_KEYS.up) w.cursor = w.drawn - 1;
  else if (key === SPELL_KEYS.down) w.cursor = w.drawn + 1;
  else if (TAKE.includes(key)) {
    if (((w.slots[lv]! << 24) >> 24) - g.s8(S.used + lv) > 0 && w.drawn > -1) { bump(countAt(w.drawn), 1); bump(S.used + lv, 1); }
  } else if (DROP.includes(key)) {
    if (w.slots[lv] && g.u8(countAt(w.drawn))) { bump(countAt(w.drawn), -1); bump(S.used + lv, -1); }
  }
  settle(g, w);
  return true;
}

/** 0x65235: write the choice back: held spells first, then those waiting for a rest, ten slots a level */
export function commitSpells(g: Game2, w: SpellWindow): void {
  const m = memberAt(w.member), list = m + (w.priest ? M.priestList : M.mageList);
  g.d.fill(0, list, list + 80);
  if (w.priest) g.w8(list, TURNING);
  for (let i = 0; i < 32; i++) {
    const total = S.counts + 2 + 2 * i, held = total + 1;
    if (g.s8(total) < g.s8(held)) g.w8(held, g.u8(total));
    for (;;) {
      const has = g.u8(held) !== 0;
      if (!has && !g.u8(total)) break;
      if (has) g.w8(held, g.u8(held) - 1);
      g.w8(total, g.u8(total) - 1);
      const at = list + 10 * (g.s8(S.levels + i) - 1);
      if (!has) g.w8(S.waiting, 1);
      for (let s = 0; s < 10; s++) if (!g.u8(at + s)) { g.w8(at + s, has ? i + 1 : -(i + 1)); break; }
    }
  }
}

export interface ScrollEntry { spell: number; member: number; slot: number }
/** 0x6678C: the mage's scroll of each spell the party carries, one per spell */
export function partyScrolls(g: Game2): ScrollEntry[] {
  const found: ScrollEntry[] = [];
  for (let spell = 0; spell < 32; spell++) {
    for (let c = 0; c < 6; c++) {
      const slot = findItem(g, c, SCROLL, spell + 1);
      if (slot >= 0) { found.push({ spell, member: c, slot }); break; }
    }
  }
  return found;
}
/** those the mage has not got, six at most */
export const offered = (g: Game2, c: number, scrolls: ScrollEntry[]) =>
  scrolls.filter(s => !(g.u32(memberAt(c) + M.book) & (1 << s.spell))).slice(0, 6);

/** copy one into the book: the scroll is gone */
export function scribe(g: Game2, c: number, s: ScrollEntry): void {
  const book = memberAt(c) + M.book, held = memberAt(s.member) + M.items + 2 * s.slot, item = g.u16(held);
  g.w32(book, (g.u32(book) | (1 << s.spell)) >>> 0);
  g.w16(held, 0);
  g.w16(itemByte(item, 6), 0xffff);
}
