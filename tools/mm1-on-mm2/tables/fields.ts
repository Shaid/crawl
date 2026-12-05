/**
 * MM1 on the MM2 engine, round R3 (docs/mm1-on-mm2/design.md 2.2, 2.4): the member-record bridge. A translated handler reads and writes MM1 character
 * fields; on the MM2 engine those bytes live in the MM2 record of the same party slot (A4-10814 + slots[k] * 130, words big-endian in memory). This table
 * says where each MM1 byte lives, as integers: [MM1 offset, MM2 offset, transform]. Transform 0 = the same value; 1 = MM1 counts from 1 where MM2
 * counts from 0 (sex, alignment, race, class: MM2's own DOS import of MM1 characters, docs/mm1/mm1-vs-mm2.md 1.4, subtracts 1). Multi-byte numbers keep
 * their byte order by value: MM1 little-endian byte i is byte i of MM2's big-endian number (gold 24 of MM2's 32 bits, gems and HP words, XP 32 bits).
 * The quest / story bytes +0x6D..+0x7D are not here: they live in the extension quest shadow (ext.ts).
 *
 * PROVISIONAL parts (R4 replaces them): item ids (+0x40..+0x4B) and charges are copied as they are (R4's `itemId` permutation, design 1.4); the
 * condition byte is copied bit for bit (MM1 bits 0x80 dead / eradicated 0xFF, 0x40 unconscious, 0x20, 0x10 ... onto MM2's 0x80 dead, 0x40 unconscious,
 * 0x20 paralysed, 0x10 asleep, 0x08 poisoned, 0x04 diseased, 0x02 silenced, 0x01 cursed: the same order, not reviewed bit by bit).
 * MM1 bytes with no MM2 home (the name, the age-day counter, the AC base, the second byte of each resistance pair, fear) are absent: a handler that
 * touches one is refused (`field:<offset>`).
 */
export const FIELD_TABLE_PROVISIONAL = { items: true, condition: true } as const;
export const MM2_REC = 0x82, MM2_ROSTER = -10814, MM2_SLOTS = -31082;

/** [MM1 offset, MM2 offset, transform] */
export const FIELD_ROWS: readonly (readonly [number, number, number])[] = [
  [0x10, 0x0c, 1], [0x11, 0x0d, 1], [0x12, 0x6a, 1], [0x13, 0x0e, 1], [0x14, 0x0f, 1],
  // (base, current) pairs: intellect, might, personality, endurance, speed, accuracy, luck, level
  [0x15, 0x11, 0], [0x16, 0x6c, 0], [0x17, 0x10, 0], [0x18, 0x6b, 0], [0x19, 0x12, 0], [0x1a, 0x6d, 0], [0x1b, 0x27, 0], [0x1c, 0x73, 0],
  [0x1d, 0x13, 0], [0x1e, 0x6e, 0], [0x1f, 0x14, 0], [0x20, 0x6f, 0], [0x21, 0x15, 0], [0x22, 0x70, 0], [0x23, 0x71, 0], [0x24, 0x20, 0],
  [0x25, 0x21, 0],
  // experience u32, SP current / base, spell level (base, current), gems, HP current / base / max, gold (24 of 32 bits)
  [0x27, 0x65, 0], [0x28, 0x64, 0], [0x29, 0x63, 0], [0x2a, 0x62, 0],
  [0x2b, 0x59, 0], [0x2c, 0x58, 0], [0x2d, 0x5b, 0], [0x2e, 0x5a, 0], [0x2f, 0x72, 0], [0x30, 0x23, 0],
  [0x31, 0x5d, 0], [0x32, 0x5c, 0],
  [0x33, 0x5f, 0], [0x34, 0x5e, 0], [0x35, 0x61, 0], [0x36, 0x60, 0], [0x37, 0x75, 0], [0x38, 0x74, 0],
  [0x39, 0x69, 0], [0x3a, 0x68, 0], [0x3b, 0x67, 0],
  // AC (current), food, condition
  [0x3d, 0x24, 0], [0x3e, 0x25, 0], [0x3f, 0x26, 0],
  // items: equipped ids, pack ids, equipped charges, pack charges (MM2's structure of arrays: +0x28 / +0x3A ids, +0x2E / +0x40 charges)
  ...Array.from({ length: 6 }, (_, i) => [0x40 + i, 0x28 + i, 0] as const),
  ...Array.from({ length: 6 }, (_, i) => [0x46 + i, 0x3a + i, 0] as const),
  ...Array.from({ length: 6 }, (_, i) => [0x4c + i, 0x2e + i, 0] as const),
  ...Array.from({ length: 6 }, (_, i) => [0x52 + i, 0x40 + i, 0] as const),
  // resistances (base): magic, fire, cold, electricity, acid, poison, psychic (MM1 fear has no MM2 byte); the thief byte
  [0x58, 0x16, 0], [0x5a, 0x17, 0], [0x5c, 0x18, 0], [0x5e, 0x19, 0], [0x60, 0x1d, 0], [0x64, 0x1c, 0], [0x66, 0x1b, 0],
  [0x6c, 0x1e, 0],
];
const BY_MM1 = new Map(FIELD_ROWS.map(r => [r[0], r]));
/** where MM1 field `off` lives in the MM2 record, or null */
export const fieldRow = (off: number) => BY_MM1.get(off) ?? null;
export const toMm2 = (tr: number, v: number) => (tr === 1 ? v - 1 : v) & 0xff;
export const toMm1 = (tr: number, v: number) => (tr === 1 ? v + 1 : v) & 0xff;
