/**
 * MM1 on the MM2 engine, round R4 "content" (docs/mm1-on-mm2/design.md 4.1, 4.2, 5, 8 R4): MM1's monster and item records as MM2 records, built at load
 * from the user's MM.EXE into the world's `monstersRaw` / `itemsRaw` (names are the user's own bytes, copied in memory, never written anywhere). The
 * placement and conversion rules are integers in tables/monsters.ts and tables/items.ts; the record layouts are the MM2 harness ones (game-rules 7, 10.1).
 */
import { MM1_ITEM_TO_MM2, ITEM_PAGE, MM1_SPELL_TO_MM2, MM1_BONUS_TO_MM2, MM1_USE_TO_MM2, mm2ClassMask, MM1_CLASS, type ItemClass } from './tables/items.ts';
import { MONSTER_SLOTS, TOUCH_TO_EFFECT, TOUCH_SAVES, ABILITY_TO_VERB, mm2Code, mm2Small, chanceTier } from './tables/monsters.ts';
import { BALANCE, IDENTITY_BAND, type BalanceTable, type BandFactors } from './tables/balance.ts';

// ---- MM1 records ---------------------------------------------------------------------------------------------------------------------------------------------------------
export const MM1_ITEMS_AT = 0x19b2a, MM1_ITEM_SIZE = 24, MM1_MONSTERS_AT = 0x1b312, MM1_MONSTER_SIZE = 32, MM1_MONSTER_COUNT = 195;

export interface Mm1ItemRec {
  id: number; name: Uint8Array; disable: number; cbId: number; cbVal: number; tbId: number; tbVal: number; charges: number; cost: number; damage: number; acDmg: number; cls: ItemClass | null;
}
export function mm1ClassOf(id: number): ItemClass | null {
  for (const [c, [lo, hi]] of Object.entries(MM1_CLASS)) if (id >= lo && id <= hi) return c as ItemClass;
  return null;
}
/** MM1 item `id` (1..255) from MM.EXE (game-rules: the 24-byte record; cost big-endian) */
export function mm1ItemRec(exe: Uint8Array, id: number): Mm1ItemRec {
  const o = MM1_ITEMS_AT + (id - 1) * MM1_ITEM_SIZE, r = exe.subarray(o, o + MM1_ITEM_SIZE);
  return { id, name: r.subarray(0, 14), disable: r[14], cbId: r[15], cbVal: r[16], tbId: r[17], tbVal: r[18], charges: r[19], cost: (r[20] << 8) | r[21], damage: r[22], acDmg: r[23], cls: mm1ClassOf(id) };
}

export interface Mm1MonsterRec {
  index: number; name: Uint8Array; count: number; flee: number; hp: number; ac: number; damage: number; attacks: number; speed: number; xp: number; loot: number;
  undead: boolean; magicRes: number; resist: number; touch: number; ability: number; chance: number; flags: number; image: number;
}
/** MM1 monster record `index` (0..194; game-rules 10, MM.EXE + 0x1B312) */
export function mm1MonsterRec(exe: Uint8Array, index: number): Mm1MonsterRec {
  const o = MM1_MONSTERS_AT + index * MM1_MONSTER_SIZE, r = exe.subarray(o, o + MM1_MONSTER_SIZE);
  return {
    index, name: r.subarray(0, 15), count: r[0x0f], flee: r[0x10], hp: r[0x11], ac: r[0x12], damage: r[0x13], attacks: r[0x14], speed: r[0x15], xp: r[0x16] | (r[0x17] << 8),
    loot: r[0x18], undead: (r[0x19] & 0x80) !== 0, magicRes: r[0x19] & 0x7f, resist: r[0x1a], touch: r[0x1b], ability: r[0x1c], chance: r[0x1d], flags: r[0x1e], image: r[0x1f],
  };
}

// ---- monsters ------------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * One MM2 monster record (26 bytes, unpack CODE+0x4C8E, game-rules 10.1) from an MM1 record; `tpl` is the MM2 record whose picture and the bytes MM1 has
 * no counterpart for (sex immunity) are kept. R6: the kept picture byte 0x15 only feeds the engine's own encounter load (its screen palette record); this
 * mode's view never draws it: the encounter picture goes through the art table's reviewed-row gate by the MM1 record's picture (art.ts `monsterArt`), so
 * art stays presentation only and a review never changes the built world. Rules (design 4.1 factor 1, R4):
 * - HP: MM1 rolls d8 per hit die (`+0x11`), mean 4.5 per die; MM2's code nearest to that mean. XP, AC, damage die, initiative (speed): nearest MM2 code.
 * - attacks per round: byte +0x14 low nibble = MM1 attacks - 1; high nibble = MM1's use count - 1 (corrects design 4.1: +0x14 is attacks / uses).
 * - touch -> sabil effect (TOUCH_TO_EFFECT), luck save where MM1 rolls one; undead bit; MM1's missile ability -> ranged (sabil bit 6).
 * - ability -> pabil group verb (ABILITY_TO_VERB) at MM1's chance (nearest tier); none = 0.
 * - treasure: MM1's gems bit -> MM2 gems (bit 2); MM1 gold mode (bits 1-2) -> MM2 gold mode (bits 3-4); loot tier = min(2, band / 4).
 * - magic resistance: tier nearest MM1's percentage (bits 5-7); MM1's resist bits 0-1 -> mres bits 0-1 (never bit 2: weapon immunity, R7); flee chance tier from MM1's flee byte; advance / multiplies as oabil bit 7 off.
 * R5: `f` = the band's calibration factors (tables/balance.ts, percent) on HP, XP, AC, damage and initiative before the nearest code is chosen.
 */
export function mm2MonsterRecord(m: Mm1MonsterRec, band: number, tpl: Uint8Array, f: BandFactors = IDENTITY_BAND): Uint8Array {
  const sc = (v: number, pct: number) => (v * pct) / 100;
  const out = Uint8Array.from(tpl.subarray(0, 26));
  for (let i = 0; i < 14; i++) out[i] = ((m.name[i] ?? 0x20) || 0x20) | 0x80;
  out[0x0e] = mm2Code(Math.max(1, Math.round(sc(m.hp * 4.5, f.hp))), [1, 10, 100, 1000], 0x3f, 6);
  out[0x0f] = xpCode(sc(m.xp, f.xp));
  const gold = (m.loot >> 1) & 3;
  out[0x10] = (m.loot & 1 ? 0x04 : 0) | (gold << 3) | Math.min(2, band >> 2);
  const ab = m.ability & 0x7f, verb = ab ? ABILITY_TO_VERB[ab] ?? -1 : -1;
  out[0x11] = verb >= 0 ? (chanceTier(m.chance) << 5) | verb : 0;
  const t = m.touch & 0x80 ? 0 : m.touch, eff = TOUCH_TO_EFFECT[t] ?? 0;
  out[0x12] = eff | (TOUCH_SAVES.includes(t) ? 0x20 : 0) | (m.ability & 0x80 ? 0x40 : 0) | (m.undead ? 0x80 : 0);
  out[0x13] = (Math.max(0, Math.min(15, m.count - 1))) | (chanceTier(Math.min(100, m.flee)) & 3) << 5;
  const uses = Math.max(1, m.flags & 15);
  out[0x14] = (Math.max(0, Math.min(15, m.attacks - 1))) | (Math.min(15, uses - 1) << 4);
  out[0x16] = mm2Small(Math.max(1, sc(m.ac, f.ac)));
  out[0x17] = mm2Small(Math.min(250, Math.max(1, sc(m.damage, f.dmg))));
  out[0x18] = mm2Small(Math.max(1, sc(m.speed, f.spd)));
  // R7 play audit (finding: weapon-immune monsters): MM2's mres bit 2 (A4-4516) makes a monster immune to every weapon blow (CODE+0x11040,
  // game-rules 13.x 'party hit applied') as well as to element 7; MM1's +0x1A is a spell-kind resist mask only (a kind-resist quarters that spell's
  // damage, MM1 game-rules 'engines'), so MM1's bit 2 must not land there: 139 of 256 records had become unhittable by weapons. Bits 0-1 (MM2's
  // elements 6 / 5) keep MM1's bits 0-1 as in R4.
  out[0x19] = (out[0x19] & 0x18) | (chanceTier(m.magicRes) << 5) | (m.resist & 3);
  return out;
}
/** MM2's XP code nearest `xp`: ((c & 0x1F) + 1) * {1, 10, 100, 1000}[(c & 0x60) >> 5], x1000 with bit 7 (game-rules 10.1) */
export function xpCode(xp: number): number {
  let best = 0, err = Infinity;
  for (let c = 0; c < 256; c++) {
    const v = ((c & 0x1f) + 1) * [1, 10, 100, 1000][(c & 0x60) >> 5] * (c & 0x80 ? 1000 : 1);
    const e = Math.abs(v - xp);
    if (e < err) { err = e; best = c; }
  }
  return best;
}
/** the world's `monsters.dat` (256 x 26 bytes) from the user's MM1 records, placed by MONSTER_SLOTS onto copies of MM2's buffer; R5: with the band
 *  factors of `bal` (default the committed calibration; tables/balance.ts IDENTITY = R4's factor 1) */
export function buildMonstersRaw(exe: Uint8Array, mm2Raw: Uint8Array, bal: BalanceTable = BALANCE): Uint8Array {
  const out = mm2Raw.slice();
  for (let slot = 0; slot < MONSTER_SLOTS.length; slot++) {
    const idx = MONSTER_SLOTS[slot];
    if (idx < 0) continue;
    const band = idx >> 4, rec = mm2MonsterRecord(mm1MonsterRec(exe, idx), band, mm2Raw.subarray(slot * 26, slot * 26 + 26), bal.bands[band] ?? IDENTITY_BAND);
    out.set(rec, slot * 26);
  }
  return out;
}

// ---- items ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** the base value of an MM2 record: weapons carry MM1's damage die, armour / shields their AC minus the enchantment their flags carry (0 except paged armour) */
const isArmour = (c: ItemClass | null) => c === 'D' || c === 'C';
/** the MM2 item record (20 bytes) for MM1 item `r`; `enchant` = the armour enchantment its flags carry (MM2 adds it back: AC = record + enchant) */
export function mm2ItemRecord(r: Mm1ItemRec, tpl: Uint8Array, enchant: number): Uint8Array {
  const out = Uint8Array.from(tpl.subarray(0, 20));
  for (let i = 0; i < 12; i++) out[i] = r.name[i] || 0x20;
  out[0x0d] = mm2ClassMask(r.disable);
  const bt = MM1_BONUS_TO_MM2[r.cbId];
  // 0xF0 = not equippable (MM2's equip command, game-rules 13.6): MM1 misc items with no constant bonus; weapons and armour with none get 0x00
  out[0x0e] = bt === undefined ? (r.cls === 'M' ? 0xf0 : 0) : (bt << 4) | Math.min(15, r.cbVal);
  let use = 0;
  if (r.tbId === 0xff) { const s = MM1_SPELL_TO_MM2[r.tbVal] ?? -1; if (s >= 0) use = 0x80 | (s + 1); }
  else { const u = MM1_USE_TO_MM2[r.tbId]; if (u !== undefined) use = (u << 4) | Math.min(15, r.tbVal); }
  out[0x0f] = use;
  out[0x10] = isArmour(r.cls) ? Math.max(0, r.acDmg - enchant) : r.damage;
  out[0x12] = r.cost & 0xff; out[0x13] = (r.cost >> 8) & 0xff;
  return out;
}
/** the instance flags an MM1 item gets in MM2 (MM1_ITEM_TO_MM2) */
export const mm2Flags = (mm1: number) => (MM1_ITEM_TO_MM2[mm1] ?? 0) >> 8;
/** the world's `items.dat` (256 x 20 bytes): every MM1 item that owns an MM2 id writes its record over MM2's (unused MM2 ids keep MM2's records: they are never stocked or rolled) */
export function buildItemsRaw(exe: Uint8Array, mm2Raw: Uint8Array): Uint8Array {
  const out = mm2Raw.slice(), owner = new Map<number, number>(), paged = new Set(ITEM_PAGE.map(f => f[0]));
  // the owner of an id is the MM1 item stored with it that is not paged
  for (let i = 1; i < 256; i++) { const id = (MM1_ITEM_TO_MM2[i] ?? 0) & 0xff; if (id && !paged.has(i)) owner.set(id, i); }
  for (const [id, i] of owner) {
    const r = mm1ItemRec(exe, i), fl = (MM1_ITEM_TO_MM2[i] >> 8);
    out.set(mm2ItemRecord(r, mm2Raw.subarray(id * 20, id * 20 + 20), fl === 0xff ? 0 : fl & 0x3f), id * 20);
  }
  return out;
}
/**
 * R4b: the item page (engine hook H6, `Mm2World.xitems`): records 256 + k for the paged MM1 items of `ITEM_PAGE`, each keyed by its (MM2 id, flags) pair.
 * A record is built like an owned one, on the sibling's MM2 record as the template (bytes MM1 has no counterpart for). Names are the user's own bytes, in memory.
 */
export function buildItemPage(exe: Uint8Array, mm2Raw: Uint8Array): { raw: Uint8Array; keys: number[] } {
  const raw = new Uint8Array(ITEM_PAGE.length * 20), keys: number[] = [];
  ITEM_PAGE.forEach(([mm1, , wide], k) => {
    if (wide !== 256 + k) throw new Error('item page: records out of order');
    const v = MM1_ITEM_TO_MM2[mm1], id = v & 0xff, fl = v >> 8;
    raw.set(mm2ItemRecord(mm1ItemRec(exe, mm1), mm2Raw.subarray(id * 20, id * 20 + 20), fl === 0xff ? 0 : fl & 0x3f), k * 20);
    keys.push(v);
  });
  return { raw, keys };
}
