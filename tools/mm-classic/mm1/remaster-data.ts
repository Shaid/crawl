/**
 * What the MM1 remaster shows beyond `Mm1View`, read from the running image at run time (nothing decoded is stored or committed): item names and the class
 * restriction byte from the game's own item records (`getinfo` 0x46CB's tables, game-rules 6.3), item categories from `equip`'s id groups (game-rules 6.2,
 * harness), monster names from the encounter's 32-byte records (DS:0x2E80 + 32 x slot, the battle's order table DS:0x3C58 points into them), the member
 * the battle or the sheet is about (the current-character word DS:0x3BD6), the battle's option letters (`poption`, DS:0x38B4..0x38B7) and which of the
 * character sheet's key waits the game is at (return addresses of its `wait_` calls, read off the engine's run). Labels are the remake's own words.
 */
import { waitOf, type Mm1State } from '../../mm1/remake/engine';
import { PARTYTAB, NPARTY } from '../../mm1/remake/image';
import type { CellFont } from '../remaster/raster';
import type { IconId } from '../remaster/icons';
import { fontGlyph } from './screen-text';

type R8 = (a: number) => number;
const CHARP = 0x3bd6, NMON = 0x3c1d, ORDER = 0x3c58, MONREC = 0x2e80;
/** `getinfo`: ids below 0x56 in the table at DS:0x917A, the rest at DS:0x9972; 24-byte records, name 14 bytes, the class / alignment byte at +14 */
const ITEMS_LO = 0x917a, ITEMS_HI = 0x9972;

function ascii(r8: R8, a: number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) { const c = r8(a + i); if (!c) break; s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : ' '; }
  return s.trim();
}

export interface ItemInfo { id: number; name: string; restrict: number }
export function itemInfo(r8: R8, id: number): ItemInfo | null {
  if (id <= 0 || id > 0xff) return null;
  const rec = id < 0x56 ? ITEMS_LO + (id - 1) * 24 : ITEMS_HI + (id - 0x55 - 1) * 24;
  return { id, name: ascii(r8, rec, 14), restrict: r8(rec + 14) };
}

/** `equip`'s id groups (game-rules 6.2, harness): one item of each group can be equipped at a time; the words are the remake's */
const GROUPS: [number, IconId, string][] = [
  [0x3c, 'sword', 'weapon'], [0x55, 'bow', 'missile weapon'], [0x78, 'axe', 'two-handed weapon'], [0x9b, 'armour', 'armour'], [0xaa, 'shield', 'shield'],
];
export function itemCategory(id: number): { icon: IconId; label: string } {
  for (const [hi, icon, label] of GROUPS) if (id <= hi) return { icon, label };
  return { icon: 'pouch', label: 'other item' };
}
/** the class bit `equip` tests against the item's byte (Knight 0x20 .. Robber 0x01 for class 1..6); data shown as a tint, never a refusal (alignment not shown) */
export function usableBy(restrict: number, cls: number): boolean { return cls < 1 || cls > 6 || !(restrict & (0x40 >> cls)); }

/** class badges by MM1 class number 1..6 (the remake's original vector icons) */
export const CLASS_ICON: Record<number, IconId> = { 1: 'sword', 2: 'cross', 3: 'bow', 4: 'ankh', 5: 'star', 6: 'dagger' };
export const CLASS_NAME: Record<number, string> = { 1: 'Knight', 2: 'Paladin', 3: 'Archer', 4: 'Cleric', 5: 'Sorcerer', 6: 'Robber' };
export const RACE_NAME: Record<number, string> = { 1: 'human', 2: 'elf', 3: 'dwarf', 4: 'gnome', 5: 'half-orc' };
export const SEX_NAME: Record<number, string> = { 1: 'male', 2: 'female' };
export const ALIGN_NAME: Record<number, string> = { 1: 'good', 2: 'neutral', 3: 'evil' };
/** the record's attribute order (intellect, might, personality, endurance, speed, accuracy, luck), the remake's words */
export const STAT_NAMES = ['Intellect', 'Might', 'Personality', 'Endurance', 'Speed', 'Accuracy', 'Luck'];

/** the encounter's monsters in the order the game letters them: the battle's order table, else (the greeting) the records in turn */
export function monsterNames(st: Mm1State, slots?: number[]): string[] {
  const m = st.mem;
  const list = slots ?? Array.from({ length: Math.min(15, m.r8(NMON)) }, (_, k) => {
    const p = m.r16(ORDER + 2 * k);
    return p >= MONREC && p < MONREC + 32 * 15 ? (p - MONREC) >> 5 : k;
  });
  return list.map(s => ascii(a => m.r8(a), MONREC + 32 * s, 15));
}

/** what the game's monster list prints after a name (`pmonst` 0xB958, `moncon` 0xB9E2): the condition word by the highest bit of the condition byte DS:0x3879 +
 *  slot (table DS:0x37B4; 0xFF the ninth), else, when the hit points DS:0x3888 + slot differ from the record's byte 0x11, the game's mark for a hurt monster
 *  (DS:0x37A9), else nothing. Read from the running image at run time */
export function monsterState(st: Mm1State, slot: number): string {
  const m = st.mem, r8 = (a: number) => m.r8(a), cond = r8(0x3879 + slot);
  if (cond) {
    let b = 8;
    if (cond !== 0xff) for (b = 0; b < 7 && !(cond & (0x80 >> b)); b++) ;
    return ascii(r8, m.r16(0x37b4 + 2 * b), 15);
  }
  return r8(0x3888 + slot) !== r8(MONREC + 32 * slot + 0x11) ? ascii(r8, 0x37a9, 15) : '';
}

/** the party index of the record the current-character word points at (null when none) */
export function currentMember(st: Mm1State): number | null {
  const m = st.mem, p = m.r16(CHARP);
  for (let i = 0; i < m.r8(NPARTY); i++) if (m.r16(PARTYTAB + 2 * i) === p) return i;
  return null;
}

/** the battle's option line for the acting member: which of fight / shoot / cast / attack the game offers (a blank letter = not offered) */
export function battleOptions(st: Mm1State): { F: boolean; S: boolean; C: boolean; A: boolean } {
  const m = st.mem, on = (a: number) => m.r8(a) !== 0x20;
  return { F: on(0x38b4), S: on(0x38b5), C: on(0x38b6), A: on(0x38b7) };
}

/** the character sheet's key waits (return addresses of its `wait_` calls; code, read off the engine's runs) */
export const SHEET_WAITS = {
  command: 0x6e49, equip: 0x7a9f, remove: 0x7eb3, discard: 0x7460, trade: 0x82e4, tradeItem: 0x806b, use: 0x863a, share: 0x7782, gather: 0x74db,
} as const;
export type SheetWait = keyof typeof SHEET_WAITS;
/** which sheet wait the game is at, or null (another screen) */
export function sheetWait(st: Mm1State): SheetWait | null {
  if (st.mode !== 'event' || st.event?.kind !== 'explore') return null;
  const at = st.event.waitAt;
  for (const [k, v] of Object.entries(SHEET_WAITS)) if (v === at) return k as SheetWait;
  return null;
}

/** the quick reference's key waits (the party table: from explore `Q`, from the sheet's `Q`, from the battle's `Q` = `doqr`) and the battle's member sheet
 *  (`doview`, a member digit at the option line); return addresses of their `wait_` calls, read off the engine's runs */
export const QUICKREF_WAITS = [0x4d10, 0x6eb2, 0xc19e];
export const BATTLE_VIEW_WAIT = 0xc1f1;
/** the battle's option line (`getcharg`, the return address of its `wait_` call; battle.ts `WAITS`): only there are the remaster's option buttons the
 *  game's options. The engine calls every other battle wait it has no name for 'command' too (a sub-screen such as the protection list: fuzz audit
 *  2026-12-05, the mouse-only check), which the remaster shows as the game's frame with the keys it offers */
export const BATTLE_COMMAND_WAIT = 0x980c;
export const quickRefWait = (st: Mm1State): boolean => !!st.event && QUICKREF_WAITS.includes(st.event.waitAt ?? -1);
export const battleViewWait = (st: Mm1State): boolean => st.mode === 'battle' && waitOf(st) === BATTLE_VIEW_WAIT;

/** the encounter menu's wait (`encounter` 0x2F87's option line: A attack, B bribe, R retreat, S surrender) */
export const GREETING_WAIT = 0x32e9;

/** the game's text font as a cell font for the Node raster (read from the running image) */
export function cellFont(r8: R8): CellFont {
  return { w: 8, h: 8, glyph: c => fontGlyph(r8, c) ?? fontGlyph(r8, 0x3f) };
}
