/**
 * MM1 on the MM2 engine, round R5 "balance" (docs/mm1-on-mm2/design.md 4.5, 8 R5): the two reference parties, built from the user's files by each title's
 * own rules.
 *
 * - MM1: the six characters of the user's ROSTER.DTA slots 0..5 (one per MM1 class), raised to level L by MM1's training commit `levelUp` (CODE+0x1B68,
 *   harness: hit die + endurance bonus, spell level), then equipped from the pack by the game's own equip command run from the image (the character
 *   sheet's E key through the MM1 engine: `equip` 0x7A67, harness-replayed; it writes +0x68 / +0x6A and the AC through `doneequ`).
 * - MM2: the six characters of the user's MM2 roster.dat slots 0..5 (K, P, A, C, S, R), raised to level L by MM2's hall training `train` (CODE+0x20232,
 *   harness; Sorpigal's hall row 0 by default, R5e `hall` / `hpPct` options, spell levels through `learn_spell_level`), then equipped by MM2's equip command (rules4 `equipCommand`, harness 13.6).
 * - Gear (the design's integer recipe): for party level L the towns whose shops the party has reached (`GEAR_TOWNS`), the best item each member may use of
 *   each class in their MM1 stock lists (`townTables`, DS:0x1538..): one-handed weapon (damage, then price), missile weapon, armour, shield (AC, then
 *   price). The MM2 party carries the same items converted by `tables/items.ts`. Items with an alignment restriction are skipped (both sides).
 *
 * Level of equal progress: the design asks for the MM2 level whose XP-to-next ratio matches MM1's; both curves agree to level 8 (study probe 1.2b) and
 * the calibration areas sit at levels 1..15, so the same level number is used on both sides (stated divergence above 8).
 */
import { Mm1Engine, type Mm1World, type Mm1State, type Mm1Cmd } from '../../mm1/remake/engine.ts';
import { Mm1Mem, member, NPARTY } from '../../mm1/remake/image.ts';
import { CHARP, levelUp, xpThreshold } from '../../mm1/rules.ts';
import { townTables } from '../../mm1/export-events.ts';
import { Rest } from '../../mm1/world.ts';
import { newGameState, type Mm2State } from '../../mm2/remake/engine.ts';
import { charPtr, train } from '../../mm2/rules.ts';
import { equipCommand } from '../../mm2/rules4.ts';
import { g } from '../../mm2/rules-mem.ts';
import { mm1ItemRec } from '../content.ts';
import { mm2Item } from '../tables/items.ts';
import type { M1m2World } from '../world.ts';
import { scaleHpGain } from '../hp-option.ts';

/** MM1 class byte (+0x14: 1 K, 2 P, 3 A, 4 C, 5 S, 6 R) -> the item's class-restriction bit (MM1 game-rules 6.2) */
export const mm1ClassBit = (cls: number) => (cls >= 1 && cls <= 6 ? 0x20 >> (cls - 1) : 0xff);
/** towns (MM1 order: Sorpigal, Portsmith, Algary, Dusk, Erliquin) whose stock a party of level L uses: the recipe (integers) */
export function gearTowns(L: number): number[] {
  if (L <= 2) return [0];
  if (L <= 5) return [0, 1, 4];
  if (L <= 8) return [0, 1, 2, 4];
  return [0, 1, 2, 3, 4];
}
/** the recipe's items (MM1 ids, 0 = none) for an MM1 class at level L: [weapon, missile, armour, shield] */
export function gearFor(exe: Uint8Array, cls: number, L: number): number[] {
  const t = townTables(exe.subarray(0x200)), bit = mm1ClassBit(cls), ids = new Set<number>();
  for (const k of [0, 1, 2]) for (const town of gearTowns(L)) for (const id of t.shopStock[k].towns[town]) if (id) ids.add(id);
  const ok = [...ids].map(id => mm1ItemRec(exe, id)).filter(r => (r.disable & bit) === 0 && (r.disable & 0xc0) === 0);
  const best = (cls2: string, key: (r: ReturnType<typeof mm1ItemRec>) => number) => {
    const c = ok.filter(r => r.cls === cls2).sort((a, b) => key(b) - key(a) || b.cost - a.cost || a.id - b.id);
    return c.length ? c[0].id : 0;
  };
  return [best('A', r => r.damage + r.acDmg), best('R', r => r.damage + r.acDmg), best('D', r => r.acDmg), best('C', r => r.acDmg)];
}

// ---- MM1 ------------------------------------------------------------------------------------------------------------------------------------------------------
/** raise the current member (CHARP) one level by MM1's training commit (gold check passed: the recipe pays) */
function mm1LevelUp(m: Mm1Mem): void {
  const c = m.r16(CHARP);
  m.w8(0x15e5, 1); m.w8(0x15e4, 1);
  for (let i = 0; i < 3; i++) m.w8(0x15e1 + i, m.r8(c + 0x39 + i));
  levelUp(m);
}
/** MM1 XP threshold of the next level for the current member (CODE+0x2A92, harness `xpThreshold`) */
export function mm1XpNext(m: Mm1Mem): number {
  const c = m.r16(CHARP);
  m.w8(0x15d1, m.r8(c + 0x23));
  xpThreshold(m);
  return m.r8(0x15d3) | (m.r8(0x15d4) << 8) | (m.r8(0x15d5) << 16) | (m.r8(0x15d6) << 24);
}
/** `gear[cls]` = the recipe of MM1 class `cls` (1..6) */
export interface Mm1Party { mem: Mm1Mem; level: number; gear: number[][] }
/**
 * The MM1 reference party at level `L` (MM1 engine state on Sorpigal; the memory is the base for every MM1 fight of that level). Equipment goes through the
 * game's equip command: every equip slot is emptied (the derived bytes +0x3C base AC, +0x68 / +0x6A weapon dice cleared with it), the recipe's items are
 * put in the pack, and the sheet's keys `1`..`6`, `E`, `A` equip them one by one (the first pack item each time).
 */
export function mm1Party(w: Mm1World, L: number, seed = 1): Mm1Party {
  const st: Mm1State = Mm1Engine.newGame(w, seed, {});
  const m = st.mem, n = m.r8(NPARTY), gear: number[][] = [];
  for (let cls = 0; cls <= 6; cls++) gear.push(cls ? gearFor(w.files.exe, cls, L) : []);
  for (let i = 0; i < n; i++) {
    const c = member(m, i);
    m.w16(CHARP, c);
    for (let k = 1; k < L; k++) mm1LevelUp(m);
    // XP at the level's own threshold (the threshold of the level just reached)
    m.w8(c + 0x23, m.r8(c + 0x23) - 1); const xp = L > 1 ? mm1XpNext(m) : 0; m.w8(c + 0x23, m.r8(c + 0x23) + 1);
    for (let b = 0; b < 4; b++) m.w8(c + 0x27 + b, (xp >>> (8 * b)) & 0xff);
    const items = gear[m.r8(c + 0x14)] ?? [];
    for (let s = 0; s < 6; s++) { m.w8(c + 0x40 + s, 0); m.w8(c + 0x4c + s, 0); m.w8(c + 0x46 + s, 0); m.w8(c + 0x52 + s, 0); }
    m.w8(c + 0x3c, 0); m.w8(c + 0x68, 0); m.w8(c + 0x69, 0); m.w8(c + 0x6a, 0); m.w8(c + 0x6b, 0);
    items.filter(Boolean).forEach((id, s) => m.w8(c + 0x46 + s, id));
  }
  const key = (k: number) => Mm1Engine.step(st, [{ kind: 'key', key: k } as Mm1Cmd]);
  for (let i = 0; i < n; i++) {
    key(0x31 + i);
    for (let k = 0; k < 4; k++) { key(0x45); key(0x41); }
    for (let k = 0; k < 3 && st.mode !== 'explore'; k++) key(0x1b);
  }
  // HP at the maximum (the sheet changes nothing there); spell points: the maximum by the rest's own routine `maxSp` CODE+0x71CD (world.ts `Rest`,
  // harness; level-up leaves +0x2D at the creation value, the game raises it at the next rest), current = maximum (R5b: R5's casters had creation SP)
  for (let i = 0; i < n; i++) {
    const c = member(st.mem, i);
    st.mem.w8(c + 0x33, st.mem.r8(c + 0x37)); st.mem.w8(c + 0x34, st.mem.r8(c + 0x38));
    st.mem.w16(CHARP, c);
    (new Rest(st.mem, []) as unknown as { maxSp(): void }).maxSp();
    st.mem.w8(c + 0x2b, st.mem.r8(c + 0x2d)); st.mem.w8(c + 0x2c, st.mem.r8(c + 0x2e));
  }
  return { mem: st.mem, level: L, gear };
}

// ---- MM2 ------------------------------------------------------------------------------------------------------------------------------------------------------
export interface Mm2Party { st: Mm2State; level: number }
/** MM2 party options (R5b): `book` 'all' = every spell of the levels the caster has (the guild beside each inn sells them; 'trained' = only what hall
 *  training's `learn_spell_level` gives); `variant` 'NB' = the design's N / B variant: roster slot 0 trained as a Barbarian (class 7) with the Knight's
 *  recipe, slot 5 as a Ninja (class 6) with the Robber's (the user's roster holds no N / B character: the class byte is set before training) */
export interface Mm2PartyOpts { book?: 'all' | 'trained'; variant?: 'KR' | 'NB';
  /** R5e: the town screen (0..4) whose hall row trains the party (the world's rows: R5e's permutation unless built with `halls: 'mm2'`); default 0 = Sorpigal */
  hall?: number;
  /** R5e: the HP setting's percent applied to each training's HP gain (hp-option.ts `scaleHpGain`); default 100 */
  hpPct?: number }
/** the book's first spell of each level (A4-29662) and the count (A4-29653) */
const bookLevel = (m: Mm2State['mem'], n: number) => { for (let lv = 8; lv >= 0; lv--) if (n >= m.r8(g(-29662) + lv)) return lv; return 0; };
/**
 * The MM2 reference party at level `L` on `screen` (the world must be built with `roster: 'mm2'`): roster 0..5, hall training (row 0, cost 0 = the
 * recipe pays) to L, the converted recipe items of the same class (MM2 class c = MM1 class c + 1) equipped by MM2's equip command, HP and SP at their maxima.
 */
export function mm2Party(w: M1m2World, gear: number[][], L: number, screen: number, seed = 1, o: Mm2PartyOpts = {}): Mm2Party {
  const st = newGameState(w, seed, { party: [0, 1, 2, 3, 4, 5], screen, equipAll: false, difficulty: w.difficulty });
  const m = st.mem, n = (m.r16(g(-31066)) << 16) >> 16;
  m.w8(g(-31218), o.hall ?? 0);   // the hall row the training reads (R5e: any town; default Sorpigal's)
  for (let i = 0; i < n; i++) {
    const ch = charPtr(m, i);
    m.w8(ch + 38, 0);
    const gearCls = m.r8(ch + 15) + 1;
    if (o.variant === 'NB' && (gearCls === 1 || gearCls === 6)) m.w8(ch + 15, gearCls === 1 ? 7 : 6);
    for (let k = 1; k < L; k++) {
      const hp = m.r16(ch + 0x60);
      train(m, i, 0);
      // R5e: the HP setting, as the engine's hook H7 applies it after a hall's training (the three HP fields by the same difference)
      const gain = (m.r16(ch + 0x60) - hp) & 0xffff, d = scaleHpGain(gain, o.hpPct ?? 100) - gain;
      if (d) for (const f of [0x5e, 0x60, 0x74]) m.w16(ch + f, (m.r16(ch + f) + d) & 0xffff);
    }
    for (let s = 0; s < 6; s++) { m.w8(ch + 0x28 + s, 0); m.w8(ch + 0x34 + s, 0); m.w8(ch + 0x3a + s, 0); m.w8(ch + 0x46 + s, 0); m.w8(ch + 0x2e + s, 0); m.w8(ch + 0x40 + s, 0); }
    (gear[gearCls] ?? []).filter(Boolean).forEach((id1, s) => { const it = mm2Item(id1); m.w8(ch + 0x3a + s, it.id); m.w8(ch + 0x46 + s, it.flags); });
    for (let k = 0; k < 4; k++) equipCommand(m, ch, { keys: [], picks: [0x41], kills: [] });
    m.w16(ch + 94, m.r16(ch + 116));
    m.w16(ch + 90, m.r16(ch + 88));
    // the spell book (+0x51..+0x56, bit n & 7 of byte n >> 3 for spell n of the school's 48): every spell of the levels below the cap +0x72
    if ((o.book ?? 'all') === 'all' && m.r8(ch + 0x72) > 0) for (let k = 0; k < 48; k++) if (bookLevel(m, k) < m.r8(ch + 0x72)) m.w8(ch + 0x51 + (k >> 3), m.r8(ch + 0x51 + (k >> 3)) | (1 << (k & 7)));
  }
  m.w8(g(-31218), 0);
  return { st, level: L };
}
