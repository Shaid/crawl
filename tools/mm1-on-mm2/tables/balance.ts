/**
 * MM1 on the MM2 engine, round R5 "balance" (docs/mm1-on-mm2/design.md 4.5, 8 R5): the calibration table, integers only. Written by
 * `npx tsx tools/mm1-on-mm2/balance/fit.ts` (by hand; the full sampler output goes to build/m1m2-balance/), applied at load by content.ts (band factors on
 * the monster records) and world.ts (per-area attrib knobs and extra wandering squares). No retail value is held here: factors are percentages, knobs
 * are attrib byte values, metrics are aggregates of simulated fights in per mille.
 *
 * - `bands[b]` (MM1 monster level b + 1 = MM2 tier b + 1; the level-10 copies and water placeholders follow their source record): percent factors on the
 *   converted HP, AC, damage, initiative and XP before the MM2 code is chosen (100 = R4's factor 1).
 * - `areas[s]` (MM1 screen s): the reference level `level` (MM1's policy party wins about 80% of the area's random fights there; 0 = not calibrated),
 *   attrib knobs (`wander` +0x09, `limit` +0x0A, `ceil` +0x0B, `floor` +0x0C; 0 = keep MM1's byte) and `extra` = squares flagged as no-triplet event
 *   cells (each one MM2 random fight, once) to make up the wandering fights MM2's rule cannot give (set-10 water sectors).
 * - `metrics[s]`: per mille (rounds x 10) of [MM1 win, MM2 before win, MM2 after win, MM1 HP lost, before, after, MM1 rounds, before, after] at the
 *   final resample (N fights a side) at the reference level; R5c (version 3) adds [before, after] = the share of the area's level set (weighted) inside
 *   the tolerance, per mille.
 * - `difficulty` (R5c): the converted world's start value of MM2's encounter difficulty A4-31150 (0..3; the player's options screen still steps it;
 *   absent = MM2's 2). It scales the party power the generator fills (game-rules 4.8) and the tier window's base (10.1).
 * - `tierShift` (R5f): added to each entry of MM2's tier-base row u8[4] at A4-28608 (game-rules 10.1: the group's tier is
 *   rand(1, base[difficulty] + half the highest level + 1 + roll)) in the converted world's copy of the data image, floored at 0; the user's own
 *   entries are read at build time, only the shift is held here. Absent or 0 = MM2's row. MM1's window (`encGen`) is random(mod + half the highest
 *   level) with no base, so MM2's base 2 at difficulty 2 draws about two tiers above MM1 at every level: at low levels the ceiling does not clamp it.
 * - `limitCap` (R5f): `[base, from, step]`: while a random encounter is generated the map's monster limit A4-22032 is capped at
 *   base + step x max(0, level - from) (`level` = the highest member's working level +0x71), through the engine's optional hook H8 `encounterLimit`
 *   (the map's limit when lower; absent = no cap). MM2's budget is the party's max HP / 8 at difficulty 2 (game-rules 4.8), MM1's the party's levels / 2
 *   (`encGen`): with about the same HP at level 1 MM2 fills three times MM1's budget, and the gap closes as the area limits take over.
 */
export interface BandFactors { hp: number; ac: number; dmg: number; spd: number; xp: number }
export interface AreaKnobs { level: number; wander: number; limit: number; ceil: number; floor: number; extra: number }
export interface BalanceTable { version: number; seed: number; n: number; difficulty?: number; tierShift?: number; limitCap?: [number, number, number]; bands: BandFactors[]; areas: AreaKnobs[]; metrics: number[][] }

/** R5f: the encounter limit cap at a party level (`limitCap` = [base, from, step]) */
export const limitCapAt = (c: readonly [number, number, number], level: number) => c[0] + c[2] * Math.max(0, level - c[1]);
export const IDENTITY_BAND: BandFactors = { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 };
export const NO_KNOBS: AreaKnobs = { level: 0, wander: 0, limit: 0, ceil: 0, floor: 0, extra: 0 };
/** the R4 behaviour (factor 1, MM1's attrib bytes): the 'none' build and the fit's starting point */
export const IDENTITY: BalanceTable = { version: 0, seed: 0, n: 0, bands: Array.from({ length: 12 }, () => ({ ...IDENTITY_BAND })), areas: Array.from({ length: 55 }, () => ({ ...NO_KNOBS })), metrics: [] };

// ---- written by balance/fit.ts --------------------------------------------------------------------------------------------------------------------------------
export const BALANCE: BalanceTable = {
  version: 4, seed: 0, n: 120, difficulty: 2, tierShift: -2, limitCap: [5, 4, 1],
  bands: [
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 80 },
    { hp: 80, ac: 100, dmg: 90, spd: 115, xp: 125 },
    { hp: 45, ac: 100, dmg: 100, spd: 100, xp: 145 },
    { hp: 70, ac: 100, dmg: 130, spd: 100, xp: 215 },
    { hp: 115, ac: 100, dmg: 130, spd: 100, xp: 875 },
    { hp: 115, ac: 100, dmg: 150, spd: 90, xp: 260 },
    { hp: 130, ac: 100, dmg: 150, spd: 115, xp: 1000 },
    { hp: 130, ac: 130, dmg: 130, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 115, spd: 90, xp: 1000 },
    { hp: 130, ac: 100, dmg: 130, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 },
  ],
  areas: [
    { level: 1, wander: 158, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 0
    { level: 1, wander: 149, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 1
    { level: 1, wander: 133, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 2
    { level: 18, wander: 160, limit: 0, ceil: 9, floor: 0, extra: 0 },   // 3
    { level: 1, wander: 176, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 4
    { level: 4, wander: 118, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 5
    { level: 1, wander: 0, limit: 0, ceil: 3, floor: 0, extra: 0 },   // 6
    { level: 9, wander: 116, limit: 8, ceil: 3, floor: 0, extra: 0 },   // 7
    { level: 9, wander: 55, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 8
    { level: 9, wander: 98, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 9
    { level: 8, wander: 68, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 10
    { level: 15, wander: 159, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 11
    { level: 9, wander: 94, limit: 10, ceil: 6, floor: 0, extra: 0 },   // 12
    { level: 17, wander: 87, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 13
    { level: 14, wander: 86, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 14
    { level: 15, wander: 150, limit: 12, ceil: 7, floor: 0, extra: 5 },   // 15
    { level: 20, wander: 101, limit: 0, ceil: 0, floor: 0, extra: 2 },   // 16
    { level: 18, wander: 118, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 17
    { level: 9, wander: 136, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 18
    { level: 1, wander: 115, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 19
    { level: 9, wander: 125, limit: 8, ceil: 2, floor: 0, extra: 8 },   // 20
    { level: 19, wander: 136, limit: 0, ceil: 6, floor: 0, extra: 3 },   // 21
    { level: 1, wander: 93, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 22
    { level: 9, wander: 136, limit: 8, ceil: 4, floor: 0, extra: 0 },   // 23
    { level: 1, wander: 98, limit: 8, ceil: 4, floor: 0, extra: 0 },   // 24
    { level: 14, wander: 116, limit: 10, ceil: 7, floor: 0, extra: 0 },   // 25
    { level: 14, wander: 54, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 26
    { level: 15, wander: 85, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 27
    { level: 12, wander: 79, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 28
    { level: 9, wander: 50, limit: 8, ceil: 3, floor: 0, extra: 4 },   // 29
    { level: 14, wander: 56, limit: 10, ceil: 7, floor: 0, extra: 0 },   // 30
    { level: 14, wander: 156, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 31
    { level: 11, wander: 58, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 32
    { level: 14, wander: 65, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 33
    { level: 20, wander: 81, limit: 0, ceil: 11, floor: 4, extra: 0 },   // 34
    { level: 9, wander: 228, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 35
    { level: 9, wander: 255, limit: 10, ceil: 4, floor: 0, extra: 0 },   // 36
    { level: 17, wander: 107, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 37
    { level: 19, wander: 94, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 38
    { level: 14, wander: 124, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 39
    { level: 9, wander: 163, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 40
    { level: 14, wander: 116, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 41
    { level: 19, wander: 110, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 42
    { level: 1, wander: 220, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 43
    { level: 14, wander: 109, limit: 12, ceil: 7, floor: 0, extra: 0 },   // 44
    { level: 14, wander: 73, limit: 0, ceil: 8, floor: 0, extra: 0 },   // 45
    { level: 18, wander: 94, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 46
    { level: 20, wander: 71, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 47
    { level: 20, wander: 76, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 48
    { level: 20, wander: 70, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 49
    { level: 17, wander: 86, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 50
    { level: 18, wander: 122, limit: 0, ceil: 9, floor: 0, extra: 0 },   // 51
    { level: 20, wander: 209, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 52
    { level: 20, wander: 52, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 53
    { level: 20, wander: 143, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 54
  ],
  metrics: [
    [950, 992, 1000, 190, 101, 100, 38, 35, 33, 1000, 680],
    [817, 375, 892, 329, 630, 208, 45, 75, 42, 0, 320],
    [792, 325, 850, 364, 702, 248, 52, 72, 50, 160, 320],
    [800, 808, 825, 432, 282, 307, 44, 48, 51, 0, 69],
    [817, 433, 875, 343, 606, 223, 44, 74, 42, 0, 240],
    [892, 292, 933, 337, 684, 174, 50, 106, 43, 0, 629],
    [858, 433, 883, 299, 619, 223, 43, 73, 49, 80, 600],
    [900, 750, 975, 334, 273, 135, 47, 62, 31, 0, 154],
    [892, 783, 933, 350, 294, 159, 47, 57, 36, 0, 77],
    [767, 792, 933, 476, 376, 176, 48, 59, 40, 0, 346],
    [892, 708, 900, 363, 358, 167, 52, 58, 31, 0, 324],
    [808, 717, 825, 475, 359, 357, 51, 50, 50, 83, 292],
    [817, 925, 917, 429, 227, 219, 48, 45, 44, 154, 77],
    [783, 792, 767, 470, 362, 376, 45, 52, 55, 67, 400],
    [608, 750, 775, 639, 352, 387, 43, 60, 56, 0, 0],
    [708, 700, 742, 547, 392, 356, 44, 54, 41, 0, 292],
    [842, 767, 792, 383, 272, 301, 38, 43, 44, 95, 95],
    [850, 792, 775, 407, 299, 362, 36, 53, 47, 0, 138],
    [908, 842, 950, 338, 314, 176, 39, 61, 37, 0, 154],
    [842, 342, 900, 311, 674, 197, 41, 76, 38, 0, 160],
    [1000, 775, 1000, 148, 350, 78, 27, 58, 28, 0, 731],
    [875, 700, 683, 395, 421, 478, 40, 56, 61, 138, 207],
    [792, 375, 883, 342, 650, 218, 40, 78, 43, 0, 80],
    [983, 783, 892, 171, 326, 164, 27, 51, 35, 0, 269],
    [867, 333, 775, 311, 705, 298, 43, 63, 39, 0, 80],
    [942, 558, 733, 377, 548, 354, 40, 71, 45, 0, 63],
    [942, 742, 833, 330, 429, 285, 35, 70, 48, 0, 219],
    [808, 717, 842, 509, 367, 350, 43, 53, 47, 0, 167],
    [942, 883, 892, 304, 265, 176, 40, 49, 38, 0, 269],
    [917, 792, 908, 307, 319, 155, 34, 57, 31, 0, 77],
    [708, 750, 792, 535, 346, 323, 43, 47, 44, 0, 219],
    [958, 717, 767, 339, 421, 368, 39, 62, 51, 0, 219],
    [825, 758, 833, 465, 407, 292, 41, 62, 50, 0, 147],
    [842, 750, 850, 389, 415, 336, 36, 76, 54, 406, 469],
    [525, 750, 800, 658, 464, 341, 48, 53, 48, 190, 0],
    [992, 833, 908, 184, 273, 175, 39, 51, 33, 0, 0],
    [983, 773, 917, 199, 304, 171, 38, 54, 45, 0, 0],
    [817, 742, 758, 426, 351, 397, 48, 48, 66, 67, 67],
    [658, 783, 742, 547, 414, 405, 45, 55, 53, 0, 0],
    [1000, 950, 933, 262, 193, 171, 42, 52, 41, 219, 188],
    [800, 650, 817, 466, 428, 344, 48, 52, 51, 77, 154],
    [892, 775, 825, 385, 348, 329, 43, 62, 56, 94, 0],
    [667, 842, 783, 539, 341, 399, 47, 52, 50, 0, 207],
    [758, 375, 883, 380, 639, 229, 44, 77, 45, 80, 0],
    [933, 800, 808, 387, 376, 317, 46, 76, 52, 94, 0],
    [742, 767, 775, 533, 369, 382, 45, 51, 50, 0, 63],
    [867, 733, 858, 401, 369, 329, 43, 53, 47, 0, 414],
    [492, 742, 783, 681, 384, 350, 49, 51, 47, 95, 95],
    [267, 600, 675, 839, 493, 446, 47, 44, 43, 190, 190],
    [542, 783, 775, 633, 354, 404, 47, 46, 44, 95, 0],
    [742, 758, 867, 507, 338, 285, 47, 50, 47, 0, 233],
    [758, 733, 708, 487, 356, 425, 46, 53, 53, 0, 552],
    [675, 825, 783, 547, 337, 371, 49, 47, 51, 0, 95],
    [475, 792, 733, 705, 409, 408, 49, 49, 46, 0, 95],
    [467, 708, 800, 713, 504, 417, 47, 47, 43, 95, 190],
  ],
};
