/**
 * MM1 on the MM2 engine (docs/mm1-on-mm2/design.md 1.3, 4.1): MM1 monster -> MM2 monster id for the fixed fights the translator emits (opcode 0x12).
 *
 * PROVISIONAL (R3). Round R4 converts MM1's 195 monster records into the world's `monsters.dat` buffer at calibrated tiers (design 4.1); until then a fixed
 * fight names MM1's monster by a placeholder MM2 id: record index + 1 (MM1's index is (level - 1) * 16 + type - 1, 0..195; MM2 reads id 0 as an empty
 * slot, so the placeholder starts at 1). The placeholder is injective, so the differential check can read MM1's group back from the MM2 slots; the MM2
 * monster drawn for a placeholder id is MM2's own record of that number until R4 replaces the buffer. Integers only.
 */
export const MONSTER_TABLE_PROVISIONAL = true;
/** MM1 monster records (MM.EXE + 0x1B312, 0x20 bytes; game-rules 10: index < 0xC4 is a record, as `encGen`'s check) */
export const MM1_MONSTERS = 0xc4;
/** MM1 (level 1..12, type 1..16) -> the record index, or -1 when MM1's generator would replace it (level 0 or > 12, index >= 0xC4: level 10, a random type) */
export function mm1MonsterIndex(level: number, type: number): number {
  if (level === 0 || level > 12 || type === 0) return -1;   // type 0 would make encGen's record walk wrap (not a record)
  const idx = (((level - 1) << 4) + type) & 0xff;   // encGen's check uses type 1..16 as is (CODE+0x3137)
  if (idx >= MM1_MONSTERS) return -1;
  return (((level - 1) << 4) + type - 1) & 0xff;
}
/** the provisional MM2 id of an MM1 record index */
export const mm2MonsterId = (index: number): number => index + 1;
/** inverse of `mm2MonsterId` (the differential reads the group back) */
export const mm1IndexOfId = (id: number): number => id - 1;
/** MM2's opcode 0x12 operands for an MM1 group: ten slot ids (0 = empty), slot 10's id and its queued count (MM2 adds the count to the ten: CODE+0x12C6E) */
export function mm2FightSlots(indices: number[]): number[] {
  const ids = indices.map(mm2MonsterId);
  const slots = [...ids.slice(0, 10), ...new Array(Math.max(0, 10 - ids.length)).fill(0)];
  if (ids.length <= 10) return [...slots, 0, 0];
  return [...slots, ids[10], ids.length - 10];
}
