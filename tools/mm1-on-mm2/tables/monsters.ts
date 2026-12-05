/**
 * MM1 on the MM2 engine (docs/mm1-on-mm2/design.md 1.3, 4.1, 8 R4): where MM1's 195 monster records sit in the world's `monsters.dat`, and the integer rules
 * that turn an MM1 record into an MM2 one (content.ts `mm2MonsterRecord`).
 *
 * Placement (R4): MM2 draws a random monster as record (tier - 1) * 16 + rand(1, 16) - 1 with tier <= 14 (game-rules 10.1) and MM1 as (level - 1) * 16 +
 * type - 1 (MM1 game-rules 10), so **tier = MM1 level and record = MM1 index** (0..0xC2). The slots MM1 has no record for are filled the way MM1 fills
 * them: tier 13's slots 3..15 and tier 14 (MM1 level > 12 or index >= 0xC3) hold copies of a level-10 monster of the same type (MM1 picks a random type;
 * the copy keeps the slot's type, so the roll is MM2's). Opcode 0x12 reads id 0 as an empty slot: MM1 record 0 in a fixed fight uses the mirror slot 0xE0.
 * MM2's water encounters (graphics set 10) use 0xE1 + rand(1, 5): MM1 has no water list, those slots hold MM1 level 1..5 monsters of type 1 (a content
 * choice, hyp). R6: their picture is no longer a placeholder question: like every slot, the view draws the picture of the MM1 record a slot holds through
 * the art table's reviewed-row gate (art.ts `monsterArt`: MM1's EGA picture until the user reviews that picture's row). MM1's own aquatic records (the
 * seven that share MM1's last monster picture) are all level 11..12, too strong for MM2's set-10 water rolls, so they do not replace these slots (open:
 * `m1m2-water-slots`). Slots 0xE7..0xFF keep MM2's records (no MM1 rule reaches them).
 *
 * Fixed-fight top-up: MM1's `encountr` tops a fixed group up from its random generator when the screen's budget allows (CODE+0x45FD); MM2's opcode 0x12
 * has no such step. Not translated in R4 (open, design 8 R4): a fixed fight is exactly the group the handler wrote.
 */
/** MM1 monster records (MM.EXE + 0x1B312, 0x20 bytes; game-rules 10: index < 0xC4 is a record, as `encGen`'s check) */
export const MM1_MONSTERS = 0xc4;
/** the mirror slot of MM1 record 0 (opcode 0x12 id 0 = empty) */
export const MIRROR_0 = 0xe0;
/** world slot -> MM1 record index (-1 = MM2's own record kept) */
export const MONSTER_SLOTS: readonly number[] = Array.from({ length: 256 }, (_, s) => {
  if (s <= 0xc2) return s;
  if (s <= 0xdf) return 9 * 16 + (s & 15);
  if (s === MIRROR_0) return 0;
  if (s >= 0xe1 && s <= 0xe6) return Math.max(0, s - 0xe2) * 16;
  return -1;
});
/** MM1 (level 1..12, type 1..16) -> the record index, or -1 when MM1's generator would replace it (level 0 or > 12, index >= 0xC4: level 10, a random type) */
export function mm1MonsterIndex(level: number, type: number): number {
  if (level === 0 || level > 12 || type === 0) return -1;   // type 0 would make encGen's record walk wrap (not a record)
  const idx = (((level - 1) << 4) + type) & 0xff;   // encGen's check uses type 1..16 as is (CODE+0x3137)
  if (idx >= MM1_MONSTERS) return -1;
  return (((level - 1) << 4) + type - 1) & 0xff;
}
/** the MM2 id (opcode 0x12) of an MM1 record index */
export const mm2MonsterId = (index: number): number => (index === 0 ? MIRROR_0 : index);
/** inverse of `mm2MonsterId` (the differential reads the group back) */
export const mm1IndexOfId = (id: number): number => (id === MIRROR_0 ? 0 : id);
/** MM2's opcode 0x12 operands for an MM1 group: ten slot ids (0 = empty), slot 10's id and its queued count (MM2 adds the count to the ten: CODE+0x12C6E) */
export function mm2FightSlots(indices: number[]): number[] {
  const ids = indices.map(mm2MonsterId);
  const slots = [...ids.slice(0, 10), ...new Array(Math.max(0, 10 - ids.length)).fill(0)];
  if (ids.length <= 10) return [...slots, 0, 0];
  return [...slots, ids[10], ids.length - 10];
}

// ---- conversion rules (content.ts) ------------------------------------------------------------------------------------------------------------------------------------------
/**
 * MM1 touch effect (record +0x1B, 1..25; MM1 game-rules 4 / rules.ts touch handlers) -> MM2 special-attack effect (sabil low five bits, game-rules 11.3),
 * by what the effect does to the member (condition, drain, damage kind): code grade, reviewed against both rule texts.
 */
export const TOUCH_TO_EFFECT: readonly number[] = [0, 16, 4, 8, 3, 2, 24, 5, 8, 4, 1, 13, 3, 6, 25, 11, 21, 25, 10, 9, 22, 22, 14, 19, 12, 29];
/** the MM1 touches that roll a resistance / save before applying (sabil bit 5 = MM2's luck save) */
export const TOUCH_SAVES: readonly number[] = [3, 4, 7, 8, 12, 15, 16, 18, 19];
/**
 * MM1 ability (record +0x1C & 0x7F, 1..32) -> MM2 monster spell verb (pabil low five bits, game-rules 13.5 / 29.4), -1 = none (MM2 has no such verb: curse,
 * blindness). Breaths go to verb 0 (damage = the monster's HP), condition spells to the verbs that apply the same condition to the party, damage spells
 * to the one-member / every-member verbs of the nearest size.
 */
export const ABILITY_TO_VERB: readonly number[] = [
  -1, -1, 17, 18, -1, 15, 15, 16, 30, 11, 22, 27, 9, 21, 0, 10, 17, 23, 26, 23, 11, 19, 23, 20, 21, 17, 22, 26, 27, 18, 18, 17, 14,
];
/** MM2's chance tiers (pabil / oabil / mres bits 5-7) */
export const CHANCE_TIERS: readonly number[] = [0, 10, 20, 35, 50, 75, 90, 100];
export const chanceTier = (pct: number) => CHANCE_TIERS.reduce((b, v, i) => (Math.abs(v - pct) < Math.abs(CHANCE_TIERS[b] - pct) ? i : b), 0);
/** the code c (value bits `mask`, multiplier index from bit `shift`) whose ((c & mask) + 1) * muls[c >> shift] is nearest `v` */
export function mm2Code(v: number, muls: readonly number[], mask: number, shift: number): number {
  let best = 0, err = Infinity;
  for (let c = 0; c < muls.length << shift; c++) { const e = Math.abs(((c & mask) + 1) * muls[c >> shift] - v); if (e < err) { err = e; best = c; } }
  return best;
}
/** MM2's small code (AC, damage die, initiative: low five bits + 1, x10 with bit 5) nearest `v` */
export const mm2Small = (v: number) => mm2Code(v, [1, 10], 0x1f, 5);
