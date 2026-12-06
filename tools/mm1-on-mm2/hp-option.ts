/**
 * MM1 on the MM2 engine, R5e: the training halls by MM1's progression (`m1m2-halls`) and the player's HP-per-level setting (`m1m2-hp-option`); user's
 * decisions 2026-12-06, docs/mm1-on-mm2/design.md 8 R5e note.
 *
 * Halls. MM2's training reads its HP rate and its price from two u16 tables indexed by the screen byte A4-31218 (game-rules 5.4, 12.2): the multiplier
 * hallMul at A4-25838 (also the price factor: cost = hallMul x (level + 1) x 50) and the divisor hallDiv at A4-25828; only rows 0..4 are towns
 * (hallDiv[0..4] are stored right after hallMul[0..4], so hallMul[5..9] alias them and are never touched). In this mode MM1 screen n = engine screen n,
 * so MM1's towns would inherit MM2's rows by map number. The world builder instead writes, into its own copy of the data image, the row of the MM2 town
 * named below for each MM1 town (the values are the user's own bytes, permuted; the indices are the only committed data). No rule changes: `train` and
 * `trainingCost` (rules.ts / rules3.ts, harness) read the permuted words.
 *
 * HP setting. A remake-only engine hook (H7, `Mm2WorldExt.trainHp`) hands the world the HP a training just added (the delta `train` wrote to +0x5E,
 * +0x60, +0x74: hall die share plus endurance bonus); the world keeps `scaleHpGain` of it and the engine moves all three fields by the difference.
 * Rounding: half up, `floor((gain x pct + 50) / 100)`, never below 1 per level. The setting is a byte of the extension state (ext.ts `HPOPT`), saved
 * with the game; a state without it (a save before R5e) is Normal.
 */
import { HPOPT } from './ext.ts';

/** MM2 hall rows (game-rules 5.4: 0 Middlegate 1/2 x1, 1 Atlantium 5/5 x5, 2 Tundara 2/3 x2, 3 Vulcania 3/4 x3, 4 Sandsobar 2/3 x2) */
export const MM2_HALL = { middlegate: 0, atlantium: 1, tundara: 2, vulcania: 3, sandsobar: 4 } as const;
/** the MM2 hall row each MM1 town (by its map slug) trains at: Sorpigal 1/2 x1, Portsmith and Algary 2/3 x2, Erliquin 3/4 x3, Dusk full x5 */
export const HALL_OF_TOWN: Readonly<Record<string, number>> = {
  sorpigal: MM2_HALL.middlegate, portsmit: MM2_HALL.tundara, algary: MM2_HALL.sandsobar, erliquin: MM2_HALL.vulcania, dusk: MM2_HALL.atlantium,
};
export const HALL_MUL = -25838, HALL_DIV = -25828, HALL_ROWS = 5;

/** the settings: index = the state byte */
export const HP_SETTINGS = [
  { id: 'normal', pct: 100, label: 'Normal: full HP per level' },
  { id: 'hardy', pct: 75, label: 'Hardy foes: 75% HP per level' },
  { id: 'attrition', pct: 50, label: 'MM1 attrition: 50% HP per level' },
] as const;
export type HpSetting = 0 | 1 | 2;
/** a setting from a query value or a stored one ('100' / '75' / '50', 'normal' / 'hardy' / 'attrition', '0' / '1' / '2'); null = not one */
export function parseHpSetting(v: string | null | undefined): HpSetting | null {
  if (v == null) return null;
  const k = HP_SETTINGS.findIndex(s => s.id === v || String(s.pct) === v);
  if (k >= 0) return k as HpSetting;
  return v === '0' || v === '1' || v === '2' ? (Number(v) as HpSetting) : null;
}
/** the setting a state holds (Normal when the byte is absent: no extension state, or a save before R5e) */
export const hpSettingOf = (state?: Uint8Array | null): HpSetting => {
  const v = state?.[HPOPT];
  return v === 1 || v === 2 ? v : 0;
};
/** the HP a training keeps of `gain` at `pct` percent: half up, never below 1 */
export function scaleHpGain(gain: number, pct: number): number {
  if (pct >= 100) return gain;
  return Math.max(1, Math.floor((gain * pct + 50) / 100));
}
