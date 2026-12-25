/**
 * Abandoned Places 1 (Amiga): item and character records, the sixteen item places of a character and the
 * values derived from them (`module` 0x2F9A..0x3A68). Checked against the game's routines
 * (`__tests__/records.test.ts`, vectors from `oracle/records.py`). Every table is read from the user's
 * `module`; nothing is stored here but addresses.
 */

/** Item codes run 1..140; code 0 is "nothing". */
export const ITEM_CODES = 141;
/** Per-item word tables of `module`, one word per code, back to back. */
export const ITEM_TABLES = {
  damage: 0x15988,      // base damage
  damageMask: 0x15aa2,  // random bits added to it
  toHit: 0x15bbc,     // read by the attack command, meaning not traced
  recovery: 0x15cd6,    // added to the hand's busy timer by an attack
  classes: 0x15df0,    // bit n set: class n may attack with it (0 mage, 1 cleric, 2 fighter)
  weight: 0x15f0a,
  unread: 0x16024,     // no reader found in `module`
} as const;
export const ITEM_CLASS = 0x1613e;  // one byte per code (used to regroup item lists)
export const ITEM_NAMES = 0x161cc;  // one long pointer per code; text ends with 0xFF
/** The item code whose payload word is an amount of money (its weight is amount / 16). */
export const MONEY_CODE = 0x8c;

export interface Item {
  code: number; name: Uint8Array; class: number;
  damage: number; damageMask: number; toHit: number; recovery: number; classes: number; weight: number; unread: number;
}

const u8 = (m: Uint8Array, a: number): number => m[0x20 + a];
const u16 = (m: Uint8Array, a: number): number => (u8(m, a) << 8) | u8(m, a + 1);
const u32 = (m: Uint8Array, a: number): number => u16(m, a) * 0x10000 + u16(m, a + 2);

/** The 140 items of the user's `module` file (hunk file, header included). */
export function readItems(module: Uint8Array): Item[] {
  return Array.from({ length: ITEM_CODES - 1 }, (_, i) => {
    const code = i + 1;
    const word = (t: keyof typeof ITEM_TABLES): number => u16(module, ITEM_TABLES[t] + 2 * code);
    const at = u32(module, ITEM_NAMES + 4 * code);
    let end = at;
    while (u8(module, end) !== 0xff) end++;
    return {
      code, name: module.subarray(0x20 + at, 0x20 + end), class: u8(module, ITEM_CLASS + code),
      damage: word('damage'), damageMask: word('damageMask'), toHit: word('toHit'), recovery: word('recovery'),
      classes: word('classes'), weight: word('weight'), unread: word('unread'),
    };
  });
}

/**
 * A character is not one record: each field is its own array, reached through a table of four pointers.
 * The values here are the addresses of those pointer tables. Names are given only where a reader shows
 * the meaning; `defence` and the like are named by their array.
 */
export const CHARACTER_FIELDS = {
  name: 0x103fe,     // 12 bytes, 7 shown
  class: 0x1040e,    // word; the class names are at 0x3AD0, 8 bytes each
  maxHp: 0x1041e,
  hp: 0x1042e,
  maxPool: 0x1043e,
  experience: 0x104be, // long
  pool: 0x1044e,
  extraA: 0x1045e,   // a worn item outside the sixteen places
  s46e: 0x1046e,     // shown on the sheet
  limit: 0x1047e,    // carrying limit
  carried: 0x1048e,  // weight carried
  money: 0x1049e,    // counts a sixteenth towards the weight
  score1: 0x104ce,   // ability scores, 1-based indices into bonus tables
  score2: 0x104de,
  score3: 0x104ee,
  extraB: 0x1053e,   // a second item outside the sixteen places
  base55: 0x1054e,
  hitBonus: 0x1055e,
  defence: 0x1056e,    // an attack roll must exceed it; shown on the sheet
  recovery: 0x1057e,
  damageBonus: 0x1058e,
  base5a: 0x1059e,
  s5ae: 0x105ae,
  overloaded: 0x105be,
} as const;

/** What the item places and the derived values read and write for one character. */
export interface Member {
  /** Sixteen places, each item code and payload word; 0 and 1 take only listed items. */
  slots: [number, number][];
  extraA: number; extraB: number; money: number; limit: number;
  score1: number; score2: number; score3: number; base55: number; base5a: number;
  hitBonus: number; defence: number; damageBonus: number; s5ae: number; carried: number; overloaded: number; recovery: number;
}

export interface Globals {
  member: number;      // 0..3
  held: number; heldExtra: number;
  blessA: number;      // 0x8ED2: timed bonus for the fourth member
  blessB: number;      // 0x8ED4: timed bonus for the third member
  strong: number;      // 0x8ED6: raises the carrying limit by 200
  haste: number;       // 0x8EDA: halves recovery
  penalty: number;     // 0x076E: added to recovery
}

/** Item lists that end with 0xFF. */
const listIndex = (m: Uint8Array, list: number, code: number): { found: boolean; index: number } => {
  for (let i = 0; ; i++) {
    const v = u8(m, list + i);
    if (v === 0xff) return { found: false, index: i };
    if (v === (code & 0xff)) return { found: true, index: i };
  }
};

/**
 * Derived values (0x3414). Each one is a byte sum of bonuses: `slot0` / `slot1` add a bonus only for a
 * listed item, the extra items add the entry past the list's end when unlisted.
 */
export function derive(module: Uint8Array, c: Member, g: Globals): void {
  const [slot0, slot1] = [c.slots[0][0], c.slots[1][0]];
  const score = (table: number, v: number): number => u8(module, table + (((v - 1) << 16) >> 16));
  const listed = (list: number, table: number, code: number): number => {
    if (!code) return 0;
    const r = listIndex(module, list, code);
    return r.found ? u8(module, table + r.index) : 0;
  };
  const extra = (list: number, table: number, code: number, always: boolean): number =>
    always || code ? u8(module, table + listIndex(module, list, code).index) : 0;
  const bless = (a: number, b: number): number => (g.blessA && g.member === 3 ? a : 0) + (g.blessB && g.member === 2 ? b : 0);
  const signed = (v: number): number => ((v & 0xff) << 24) >> 24;

  // 0x343C
  let v = extra(0x10d68, 0x10c4c, c.extraA, true) + extra(0x10d60, 0x10c70, c.extraB, false) + score(0x10bcc, c.score2)
    + listed(0x10d52, 0x10d16, slot1) + listed(0x10d59, 0x10d34, slot0) + bless(4, 3);
  c.defence = signed(v) < 0 ? 0 : v & 0xff;
  // 0x3566
  v = c.base55 + score(0x10bec, c.score2) + score(0x10c1c, c.score1)
    + listed(0x10d52, 0x10d22, slot1) + listed(0x10d59, 0x10d40, slot0) + bless(1, 1);
  c.hitBonus = signed(v) & 0xffff;
  // 0x364A
  v = c.base5a + score(0x10bfc, c.score3) + listed(0x10d52, 0x10d2e, slot1) + listed(0x10d59, 0x10d4c, slot0) + bless(1, 1)
    + extra(0x10d68, 0x10c64, c.extraA, true) + extra(0x10d60, 0x10c7e, c.extraB, false);
  c.s5ae = signed(v) & 0xffff;
  // 0x377C
  v = score(0x10c0c, c.score1) + listed(0x10d52, 0x10d28, slot1) + listed(0x10d59, 0x10d46, slot0) + bless(1, 1);
  c.damageBonus = signed(v) & 0xffff;
  // 0x3990: weight
  let w = 0, money = 0;
  for (const [code, payload] of c.slots) {
    if (!code) continue;
    if (code === MONEY_CODE) money = (money + payload) & 0xffff;
    else w = (w + u16(module, ITEM_TABLES.weight + ((code << 17) >> 16))) & 0xffff;
  }
  for (const code of [c.extraB, c.extraA === 0x4f ? 0 : c.extraA]) { // code 0 weighs nothing
    w = (w + u16(module, ITEM_TABLES.weight + ((code << 17) >> 16))) & 0xffff;
  }
  w = (w + (((c.money + money) & 0xffff) >> 4)) & 0xffff;
  c.carried = w;
  const limit = (c.limit + (g.strong ? 200 : 0)) & 0xffff;
  c.overloaded = ((w << 16) >> 16) >= ((limit << 16) >> 16) ? 1 : 0;
  // 0x383A
  v = score(0x10bdc, c.score2) + listed(0x10d52, 0x10d1c, slot1) + listed(0x10d59, 0x10d3a, slot0) - bless(1, 1)
    + extra(0x10d68, 0x10c58, c.extraA, true) + extra(0x10d60, 0x10c77, c.extraB, false)
    + (c.overloaded ? 0x30 : 0) + g.penalty;
  let rec = signed(v) < 0 ? 0 : signed(v);
  if (g.haste) rec >>= 1;
  c.recovery = rec;
}

/**
 * A click on item place 0..15 of a character (0x2F9A, 0x3036, 0x30D6, 0x31B0..0x3290): swap the place with
 * the hand. Places 0 and 1 refuse items not in their list; an item left in place 2 is turned back to its
 * unused form (two torch-like pairs).
 */
export function clickSlot(module: Uint8Array, c: Member, g: Globals, place: number): void {
  if (place < 2 && g.held && !listIndex(module, place === 0 ? 0x10d59 : 0x10d52, g.held).found) return;
  const slot = c.slots[place];
  if (place === 2) {
    if (slot[0] === 0x25) slot[0] = 0x24;
    if (slot[0] === 0x27) slot[0] = 0x26;
  }
  if (g.held) {
    [slot[0], g.held] = [g.held, slot[0]];
    [slot[1], g.heldExtra] = [g.heldExtra, slot[1]];
  } else {
    g.held = slot[0];
    g.heldExtra = slot[1];
    slot[0] = 0;
  }
  if (place < 2) derive(module, c, g);
}
