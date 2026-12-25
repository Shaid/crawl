/**
 * Abandoned Places 2 (Amiga): item and character records, and the values derived from them (`main`
 * 0x104D0, 0x1091A..0x10BDA, 0xC58E). Checked against the game's routines (`__tests__/records.test.ts`,
 * vectors from `oracle/records.py`). Tables are read from the user's `main` at run time.
 */

/** Things (`item.dat`): 10 bytes, word 0 description number, word 4 next in the pile, word 6 quadrant. */
export const THING_BYTES = 10;
/**
 * Descriptions (`itemdesc.dat`): 76 bytes. Word 0 graphics row, word 8 weight, word 0x16 the class it
 * serves (2 = any), words 0x2E..0x4A bonuses added to the character who wears it.
 */
export const DESC_BYTES = 76;

/** Four records of 650 bytes at 0x8110 of the save block; a new game's block is inside `menu`. */
export const CHARACTER_BYTES = 0x28a;
export const SAVE_BLOCK = { address: 0x80c2, length: 0x130a, fileOffsetInMenu: 0x20 + 0x28f0 } as const;

/** Word offsets in a character record. */
export const FIELD = {
  abilityBase: 0x0a,   // five words 0x0A..0x12
  hitPointRolls: 0x14, // one word per level, up to 20
  klass: 0xde,         // 0 or 1.. : picks the per-level tables
  abilityExtra: 0xe2,  // five words added to the abilities
  abilityLoss: 0xf8,   // subtracted from all five
  maxHitPoints: 0x108,
  carryLimit: 0x112,
  ability: 0x114,      // five words 0x114..0x11C, 0..19
  level: 0x130,
  overloaded: 0x142,
  places: 0x144,       // item places: thing numbers, up to 0x194
  gear: 0x242,         // bonus sums 0x242..0x25E
  carried: 0x260,
  experience: 0x27a,   // long
} as const;

const rd = (b: Uint8Array, o: number): number => (b[o] << 8) | b[o + 1];
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = (v >>> 8) & 0xff; b[o + 1] = v & 0xff; };

export interface RecordFiles { main: Uint8Array; items: Uint8Array; itemDesc: Uint8Array }

/**
 * Recompute a character's derived words from abilities, level and what is worn or carried. Level advance
 * (0x10704), hit point rolls (0x10C08) and spell timers are not part of it.
 */
export function derive(files: RecordFiles, c: Uint8Array): void {
  const { main } = files;
  const word = (a: number): number => rd(main, 0x20 + a);
  const table = (a: number, i: number): number => word(a + ((i << 17) >> 16));
  const places = (list: number): number[] => {
    const out: number[] = [];
    for (let a = list; !(word(a) & 0x8000); a += 2) out.push(word(a));
    return out;
  };
  const sum = (list: number, bonus: number, to: number, filtered: boolean): void => {
    let total = 0;
    for (const place of places(list)) {
      const thing = rd(c, place);
      if (!thing) continue;
      const at = DESC_BYTES * rd(files.items, THING_BYTES * thing);
      const serves = rd(files.itemDesc, at + 0x16);
      if (filtered && serves !== 2 && serves !== rd(c, FIELD.klass)) continue;
      total = (total + rd(files.itemDesc, at + bonus)) & 0xffff;
    }
    wr(c, to, total);
  };
  const clamp = (v: number): number => (v & 0x8000 ? 0 : v & 0xffff);

  // 0x104D0: bonuses of what is worn (list 0x10640) or held only (0x10644); weight of everything
  for (let o = 0x262; o <= 0x274; o += 2) wr(c, o, 0);
  for (let i = 0; i < 10; i++) sum(0x10640, 0x2e + 2 * i, 0x242 + 2 * i, true);
  sum(0x10640, 0x44, 0x258, true);
  sum(0x10640, 0x42, 0x256, true);
  sum(0x1060e, 0x08, 0x260, false);
  sum(0x10644, 0x46, 0x25a, true);
  sum(0x10644, 0x48, 0x25c, true);
  sum(0x10640, 0x4a, 0x25e, true);
  // 0x1091A: the five abilities
  for (let i = 0; i < 5; i++) {
    const v = (rd(c, 0x0a + 2 * i) + rd(c, 0x242 + 2 * i) + rd(c, 0xe2 + 2 * i) - rd(c, FIELD.abilityLoss)) & 0xffff;
    wr(c, 0x114 + 2 * i, v & 0x8000 ? 0 : Math.min(v, 19));
  }
  const [a0, a2, a3, a4] = [rd(c, 0x114), rd(c, 0x118), rd(c, 0x11a), rd(c, 0x11c)];
  const level = rd(c, FIELD.level);
  const byClass = (a: number): number => {
    const p = word(a + 4 * rd(c, FIELD.klass)) * 0x10000 + word(a + 4 * rd(c, FIELD.klass) + 2);
    return table(p, level);
  };
  wr(c, 0x12a, clamp(table(0x11824, a3) + rd(c, 0x258)));
  wr(c, 0x12c, clamp(byClass(0x11ae4) + table(0x1170c, a0) + table(0x11874, a3) + rd(c, 0x25a)));
  wr(c, 0x12e, clamp(table(0x116e4, a0) + rd(c, 0x25c)));
  wr(c, 0x136, clamp(byClass(0x11acc) + (((table(0x1193c, a4) << 16) >> 17) & 0xffff) + table(0x117d4, a2)));
  wr(c, 0x138, clamp(byClass(0x11ad4) + table(0x117d4, a2)));
  wr(c, 0x13a, byClass(0x11adc));
  // 0x10B56
  let v = (table(0x1184c, a3) + rd(c, 0x256) + 0x19) & 0xffff;
  [6, 10, 6, 8, 14, 12].forEach((bonus, i) => { if (rd(c, 0x236 + 2 * i)) v = (v + bonus) & 0xffff; });
  if (rd(c, FIELD.overloaded)) v = ((v + 6) << 1) & 0xffff;
  wr(c, 0x128, clamp(v));
  // 0x10BDC, then 0xC58E
  wr(c, FIELD.carryLimit, (table(0x11734, a0) + rd(c, 0xdc)) & 0xffff);
  wr(c, FIELD.overloaded, ((rd(c, FIELD.carried) << 16) >> 16) >= ((rd(c, FIELD.carryLimit) << 16) >> 16) ? 0xffff : 0);
}

/**
 * Level from experience (0x10704) and maximum hit points (0x10C08): a die is rolled once for every level
 * reached that has none yet (fighting class 7..16, the other 4..9, from the bytes of `rnd.dat`), plus a
 * bonus per level. Returns the advanced random position.
 */
export function advance(files: RecordFiles, c: Uint8Array, random: Uint8Array, rnd: number): number {
  const word = (a: number): number => rd(files.main, 0x20 + a);
  const xp = ((rd(c, FIELD.experience) * 0x10000 + rd(c, FIELD.experience + 2)) | 0);
  let level = 0;
  for (let a = 0x1078e; level < 64 && !(word(a) & 0x8000) && xp >= word(a) * 0x10000 + word(a + 2); a += 4) level++;
  wr(c, 0x280, level);
  level = (level + rd(c, 0x25e)) << 16 >> 16;
  level = Math.min(Math.max(level, 0), 19);
  wr(c, 0x132, rd(c, FIELD.level));
  wr(c, FIELD.level, level);
  let total = 0, at = FIELD.hitPointRolls as number, left = 19, todo = level;
  for (;;) {
    if (!rd(c, at)) {
      rnd = (rnd + 1) & 0x1ff;
      const die = rd(c, FIELD.klass) ? 6 : 10;
      wr(c, at, ((random[rnd]! * die) >>> 8) + 1 + (die === 10 ? 6 : 3));
    }
    total = (total + rd(c, at)) & 0xffff;
    at += 2;
    if (--left < 0) break;
    if (--todo < 0) {
      for (; left >= 0; left--, at += 2) wr(c, at, 0);
      break;
    }
  }
  const bonus = word(0x118ec + 2 * rd(c, 0x11c));
  total = (total + bonus * level + rd(c, 0x24c)) & 0xffff;
  wr(c, FIELD.maxHitPoints, (total << 16 >> 16) >= 1 ? total : 1);
  return rnd;
}
