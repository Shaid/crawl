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
    { hp: 60, ac: 100, dmg: 250, spd: 130, xp: 95 },
    { hp: 40, ac: 100, dmg: 115, spd: 115, xp: 160 },
    { hp: 35, ac: 100, dmg: 200, spd: 90, xp: 225 },
    { hp: 50, ac: 100, dmg: 250, spd: 100, xp: 365 },
    { hp: 130, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 50, ac: 100, dmg: 150, spd: 80, xp: 125 },
    { hp: 100, ac: 100, dmg: 150, spd: 100, xp: 1000 },
    { hp: 115, ac: 115, dmg: 115, spd: 100, xp: 1000 },
    { hp: 115, ac: 100, dmg: 130, spd: 100, xp: 1000 },
    { hp: 100, ac: 115, dmg: 100, spd: 115, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 },
  ],
  areas: [
    { level: 1, wander: 158, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 0
    { level: 1, wander: 149, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 1
    { level: 1, wander: 133, limit: 8, ceil: 6, floor: 0, extra: 0 },   // 2
    { level: 18, wander: 160, limit: 0, ceil: 9, floor: 0, extra: 0 },   // 3
    { level: 1, wander: 176, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 4
    { level: 4, wander: 118, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 5
    { level: 1, wander: 0, limit: 0, ceil: 3, floor: 0, extra: 0 },   // 6
    { level: 9, wander: 116, limit: 10, ceil: 5, floor: 0, extra: 0 },   // 7
    { level: 9, wander: 55, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 8
    { level: 9, wander: 98, limit: 8, ceil: 7, floor: 1, extra: 0 },   // 9
    { level: 8, wander: 68, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 10
    { level: 15, wander: 159, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 11
    { level: 9, wander: 94, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 12
    { level: 17, wander: 87, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 13
    { level: 14, wander: 86, limit: 0, ceil: 9, floor: 3, extra: 0 },   // 14
    { level: 15, wander: 150, limit: 10, ceil: 0, floor: 2, extra: 5 },   // 15
    { level: 20, wander: 101, limit: 0, ceil: 9, floor: 0, extra: 2 },   // 16
    { level: 18, wander: 118, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 17
    { level: 9, wander: 136, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 18
    { level: 1, wander: 115, limit: 10, ceil: 5, floor: 0, extra: 0 },   // 19
    { level: 9, wander: 125, limit: 8, ceil: 2, floor: 0, extra: 8 },   // 20
    { level: 19, wander: 136, limit: 10, ceil: 0, floor: 2, extra: 3 },   // 21
    { level: 1, wander: 93, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 22
    { level: 9, wander: 136, limit: 10, ceil: 2, floor: 0, extra: 0 },   // 23
    { level: 1, wander: 98, limit: 10, ceil: 2, floor: 0, extra: 0 },   // 24
    { level: 14, wander: 116, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 25
    { level: 14, wander: 54, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 26
    { level: 15, wander: 85, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 27
    { level: 12, wander: 79, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 28
    { level: 9, wander: 50, limit: 10, ceil: 0, floor: 1, extra: 4 },   // 29
    { level: 14, wander: 56, limit: 10, ceil: 7, floor: 0, extra: 0 },   // 30
    { level: 14, wander: 156, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 31
    { level: 11, wander: 58, limit: 10, ceil: 7, floor: 0, extra: 0 },   // 32
    { level: 14, wander: 65, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 33
    { level: 20, wander: 81, limit: 0, ceil: 11, floor: 4, extra: 0 },   // 34
    { level: 9, wander: 228, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 35
    { level: 9, wander: 255, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 36
    { level: 17, wander: 107, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 37
    { level: 19, wander: 94, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 38
    { level: 14, wander: 124, limit: 10, ceil: 0, floor: 1, extra: 0 },   // 39
    { level: 9, wander: 163, limit: 8, ceil: 8, floor: 0, extra: 0 },   // 40
    { level: 14, wander: 116, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 41
    { level: 19, wander: 110, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 42
    { level: 1, wander: 220, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 43
    { level: 14, wander: 109, limit: 10, ceil: 5, floor: 1, extra: 0 },   // 44
    { level: 14, wander: 73, limit: 10, ceil: 0, floor: 1, extra: 0 },   // 45
    { level: 18, wander: 94, limit: 10, ceil: 7, floor: 2, extra: 0 },   // 46
    { level: 20, wander: 71, limit: 0, ceil: 11, floor: 3, extra: 0 },   // 47
    { level: 20, wander: 76, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 48
    { level: 20, wander: 70, limit: 12, ceil: 11, floor: 0, extra: 0 },   // 49
    { level: 17, wander: 86, limit: 12, ceil: 0, floor: 1, extra: 0 },   // 50
    { level: 18, wander: 122, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 51
    { level: 20, wander: 209, limit: 0, ceil: 8, floor: 0, extra: 0 },   // 52
    { level: 20, wander: 52, limit: 0, ceil: 0, floor: 4, extra: 0 },   // 53
    { level: 20, wander: 143, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 54
  ],
  metrics: [
    [950, 792, 858, 190, 291, 307, 38, 123, 51, 680, 320],
    [817, 283, 758, 329, 685, 391, 45, 83, 57, 0, 680],
    [792, 200, 733, 364, 774, 417, 52, 83, 57, 160, 240],
    [800, 758, 783, 432, 311, 369, 44, 66, 64, 0, 483],
    [817, 267, 817, 343, 704, 358, 44, 102, 53, 0, 640],
    [892, 233, 725, 337, 727, 359, 50, 115, 115, 0, 257],
    [858, 333, 717, 299, 695, 444, 43, 93, 60, 0, 0],
    [900, 580, 808, 334, 362, 264, 47, 105, 52, 0, 0],
    [892, 650, 875, 350, 369, 207, 47, 98, 42, 0, 77],
    [767, 725, 825, 476, 408, 242, 48, 70, 58, 308, 77],
    [892, 617, 950, 363, 416, 151, 52, 72, 31, 0, 412],
    [808, 642, 717, 475, 413, 429, 51, 76, 64, 0, 0],
    [817, 833, 875, 429, 259, 250, 48, 71, 53, 0, 0],
    [783, 714, 675, 470, 424, 456, 45, 78, 70, 0, 0],
    [608, 550, 658, 639, 467, 489, 43, 120, 69, 0, 188],
    [708, 625, 817, 547, 431, 310, 44, 66, 56, 0, 83],
    [842, 733, 758, 383, 307, 327, 38, 58, 54, 0, 0],
    [850, 750, 708, 407, 342, 423, 36, 70, 58, 0, 69],
    [908, 642, 858, 338, 420, 247, 39, 108, 49, 0, 192],
    [842, 225, 633, 311, 754, 463, 41, 86, 55, 0, 0],
    [1000, 667, 992, 148, 408, 102, 27, 77, 33, 0, 654],
    [875, 627, 825, 395, 468, 321, 40, 72, 54, 69, 379],
    [792, 233, 625, 342, 744, 472, 40, 89, 57, 0, 480],
    [983, 667, 958, 171, 384, 128, 27, 66, 30, 0, 654],
    [867, 300, 650, 311, 719, 444, 43, 69, 54, 0, 320],
    [942, 417, 758, 377, 613, 329, 40, 90, 57, 0, 0],
    [942, 633, 800, 330, 480, 308, 35, 93, 55, 0, 0],
    [808, 689, 708, 509, 403, 452, 43, 64, 58, 0, 0],
    [942, 800, 850, 304, 320, 215, 40, 76, 45, 0, 0],
    [917, 600, 775, 307, 413, 306, 34, 103, 55, 0, 0],
    [708, 667, 742, 535, 394, 369, 43, 69, 55, 0, 0],
    [958, 630, 733, 339, 473, 364, 39, 86, 59, 0, 0],
    [825, 667, 783, 465, 472, 325, 41, 97, 61, 0, 0],
    [842, 655, 842, 389, 478, 280, 36, 99, 57, 0, 344],
    [525, 700, 717, 658, 493, 376, 48, 58, 61, 190, 0],
    [992, 758, 992, 184, 318, 74, 39, 62, 28, 0, 423],
    [983, 697, 983, 199, 356, 103, 38, 66, 26, 0, 731],
    [817, 664, 742, 426, 407, 368, 48, 83, 63, 0, 67],
    [658, 689, 617, 547, 474, 520, 45, 86, 82, 517, 517],
    [1000, 891, 842, 262, 231, 226, 42, 65, 63, 0, 63],
    [800, 550, 675, 466, 478, 407, 48, 74, 53, 0, 0],
    [892, 700, 800, 385, 384, 302, 43, 80, 41, 0, 0],
    [667, 782, 850, 539, 385, 364, 47, 81, 63, 0, 0],
    [758, 275, 758, 380, 692, 382, 44, 87, 58, 80, 320],
    [933, 739, 942, 387, 413, 162, 46, 93, 48, 0, 63],
    [742, 692, 800, 533, 419, 300, 45, 70, 40, 0, 63],
    [867, 655, 792, 401, 423, 349, 43, 83, 50, 0, 276],
    [492, 667, 700, 681, 425, 464, 49, 68, 55, 95, 95],
    [267, 583, 658, 839, 502, 479, 47, 46, 45, 190, 286],
    [542, 725, 792, 633, 391, 335, 47, 57, 48, 0, 95],
    [742, 683, 767, 507, 390, 327, 47, 69, 49, 67, 67],
    [758, 675, 650, 487, 418, 405, 46, 87, 66, 0, 0],
    [675, 750, 683, 547, 387, 379, 49, 74, 60, 0, 0],
    [475, 733, 658, 705, 431, 443, 49, 53, 57, 0, 0],
    [467, 683, 742, 713, 522, 420, 47, 50, 47, 238, 95],
  ],
};
