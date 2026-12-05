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
 */
export interface BandFactors { hp: number; ac: number; dmg: number; spd: number; xp: number }
export interface AreaKnobs { level: number; wander: number; limit: number; ceil: number; floor: number; extra: number }
export interface BalanceTable { version: number; seed: number; n: number; difficulty?: number; bands: BandFactors[]; areas: AreaKnobs[]; metrics: number[][] }

export const IDENTITY_BAND: BandFactors = { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 };
export const NO_KNOBS: AreaKnobs = { level: 0, wander: 0, limit: 0, ceil: 0, floor: 0, extra: 0 };
/** the R4 behaviour (factor 1, MM1's attrib bytes): the 'none' build and the fit's starting point */
export const IDENTITY: BalanceTable = { version: 0, seed: 0, n: 0, bands: Array.from({ length: 12 }, () => ({ ...IDENTITY_BAND })), areas: Array.from({ length: 55 }, () => ({ ...NO_KNOBS })), metrics: [] };

// ---- written by balance/fit.ts --------------------------------------------------------------------------------------------------------------------------------
export const BALANCE: BalanceTable = {
  version: 3, seed: 0, n: 120, difficulty: 0,
  bands: [
    { hp: 80, ac: 100, dmg: 300, spd: 70, xp: 130 },
    { hp: 60, ac: 100, dmg: 200, spd: 90, xp: 235 },
    { hp: 60, ac: 100, dmg: 200, spd: 100, xp: 305 },
    { hp: 100, ac: 100, dmg: 250, spd: 80, xp: 415 },
    { hp: 100, ac: 100, dmg: 200, spd: 150, xp: 1000 },
    { hp: 130, ac: 100, dmg: 200, spd: 115, xp: 295 },
    { hp: 115, ac: 100, dmg: 150, spd: 100, xp: 1000 },
    { hp: 150, ac: 100, dmg: 130, spd: 90, xp: 1000 },
    { hp: 100, ac: 100, dmg: 115, spd: 100, xp: 1000 },
    { hp: 100, ac: 90, dmg: 115, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 },
  ],
  areas: [
    { level: 1, wander: 158, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 0
    { level: 1, wander: 149, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 1
    { level: 1, wander: 133, limit: 0, ceil: 8, floor: 0, extra: 0 },   // 2
    { level: 18, wander: 160, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 3
    { level: 1, wander: 176, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 4
    { level: 4, wander: 118, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 5
    { level: 1, wander: 0, limit: 0, ceil: 3, floor: 0, extra: 0 },   // 6
    { level: 9, wander: 116, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 7
    { level: 9, wander: 55, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 8
    { level: 9, wander: 98, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 9
    { level: 8, wander: 68, limit: 8, ceil: 2, floor: 2, extra: 0 },   // 10
    { level: 15, wander: 159, limit: 0, ceil: 6, floor: 4, extra: 0 },   // 11
    { level: 9, wander: 94, limit: 0, ceil: 6, floor: 2, extra: 0 },   // 12
    { level: 17, wander: 87, limit: 0, ceil: 6, floor: 4, extra: 0 },   // 13
    { level: 14, wander: 86, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 14
    { level: 15, wander: 150, limit: 0, ceil: 0, floor: 0, extra: 5 },   // 15
    { level: 20, wander: 101, limit: 0, ceil: 7, floor: 0, extra: 2 },   // 16
    { level: 18, wander: 118, limit: 0, ceil: 7, floor: 3, extra: 0 },   // 17
    { level: 9, wander: 136, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 18
    { level: 1, wander: 115, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 19
    { level: 9, wander: 125, limit: 8, ceil: 2, floor: 0, extra: 8 },   // 20
    { level: 19, wander: 136, limit: 0, ceil: 0, floor: 0, extra: 3 },   // 21
    { level: 1, wander: 93, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 22
    { level: 9, wander: 136, limit: 0, ceil: 2, floor: 2, extra: 0 },   // 23
    { level: 1, wander: 98, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 24
    { level: 14, wander: 116, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 25
    { level: 14, wander: 54, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 26
    { level: 15, wander: 85, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 27
    { level: 12, wander: 79, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 28
    { level: 9, wander: 50, limit: 8, ceil: 5, floor: 1, extra: 4 },   // 29
    { level: 14, wander: 56, limit: 0, ceil: 7, floor: 3, extra: 0 },   // 30
    { level: 14, wander: 156, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 31
    { level: 11, wander: 58, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 32
    { level: 14, wander: 65, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 33
    { level: 20, wander: 81, limit: 0, ceil: 11, floor: 4, extra: 0 },   // 34
    { level: 9, wander: 228, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 35
    { level: 9, wander: 255, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 36
    { level: 17, wander: 107, limit: 0, ceil: 0, floor: 3, extra: 0 },   // 37
    { level: 19, wander: 94, limit: 0, ceil: 10, floor: 4, extra: 0 },   // 38
    { level: 14, wander: 124, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 39
    { level: 9, wander: 163, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 40
    { level: 14, wander: 116, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 41
    { level: 19, wander: 110, limit: 0, ceil: 10, floor: 3, extra: 0 },   // 42
    { level: 1, wander: 220, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 43
    { level: 14, wander: 109, limit: 0, ceil: 0, floor: 1, extra: 0 },   // 44
    { level: 14, wander: 73, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 45
    { level: 18, wander: 94, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 46
    { level: 20, wander: 71, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 47
    { level: 20, wander: 76, limit: 0, ceil: 0, floor: 6, extra: 0 },   // 48
    { level: 20, wander: 70, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 49
    { level: 17, wander: 86, limit: 0, ceil: 0, floor: 1, extra: 0 },   // 50
    { level: 18, wander: 122, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 51
    { level: 20, wander: 209, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 52
    { level: 20, wander: 52, limit: 0, ceil: 0, floor: 6, extra: 0 },   // 53
    { level: 20, wander: 143, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 54
  ],
  metrics: [
    [950, 792, 867, 190, 295, 261, 38, 124, 53, 680, 320],
    [817, 283, 800, 329, 689, 297, 45, 84, 53, 0, 1000],
    [792, 200, 725, 364, 777, 371, 52, 83, 58, 80, 80],
    [800, 773, 900, 432, 295, 217, 44, 58, 47, 0, 0],
    [817, 267, 775, 343, 713, 335, 44, 103, 48, 0, 400],
    [892, 233, 758, 337, 730, 342, 50, 115, 86, 0, 257],
    [858, 333, 817, 299, 704, 299, 43, 94, 54, 0, 320],
    [900, 588, 917, 334, 370, 165, 47, 106, 44, 0, 0],
    [892, 650, 933, 350, 365, 178, 47, 99, 42, 0, 154],
    [767, 750, 850, 476, 400, 228, 48, 71, 55, 308, 0],
    [892, 617, 967, 363, 421, 133, 52, 73, 28, 0, 265],
    [808, 650, 808, 475, 415, 330, 51, 75, 88, 0, 0],
    [817, 833, 867, 429, 263, 241, 48, 72, 47, 0, 0],
    [783, 714, 767, 470, 418, 371, 45, 78, 93, 0, 267],
    [608, 558, 808, 639, 469, 252, 43, 117, 48, 0, 0],
    [708, 633, 842, 547, 431, 221, 44, 66, 49, 0, 0],
    [842, 733, 842, 383, 312, 200, 38, 58, 41, 0, 0],
    [850, 758, 817, 407, 342, 320, 36, 71, 52, 0, 276],
    [908, 583, 892, 338, 452, 197, 39, 108, 40, 0, 77],
    [842, 225, 725, 311, 756, 361, 41, 87, 54, 0, 160],
    [1000, 692, 967, 148, 407, 127, 27, 76, 31, 0, 577],
    [875, 610, 808, 395, 481, 279, 40, 72, 46, 69, 0],
    [792, 233, 708, 342, 753, 362, 40, 89, 57, 0, 440],
    [983, 675, 925, 171, 389, 154, 27, 67, 29, 0, 269],
    [867, 300, 733, 311, 727, 322, 43, 69, 45, 0, 240],
    [942, 408, 817, 377, 621, 292, 40, 96, 46, 0, 0],
    [942, 608, 825, 330, 491, 302, 35, 93, 61, 0, 0],
    [808, 689, 825, 509, 399, 289, 43, 65, 53, 0, 83],
    [942, 792, 875, 304, 325, 187, 40, 76, 45, 0, 154],
    [917, 583, 917, 307, 429, 173, 34, 107, 41, 0, 269],
    [708, 683, 775, 535, 394, 265, 43, 71, 56, 0, 0],
    [958, 630, 817, 339, 477, 298, 39, 86, 53, 0, 0],
    [825, 664, 842, 465, 472, 239, 41, 90, 61, 0, 59],
    [842, 664, 867, 389, 477, 243, 36, 99, 49, 0, 0],
    [525, 692, 808, 658, 494, 266, 48, 58, 55, 190, 95],
    [992, 758, 950, 184, 320, 106, 39, 63, 30, 0, 808],
    [983, 689, 992, 199, 372, 77, 38, 66, 28, 0, 346],
    [817, 664, 792, 426, 408, 285, 48, 84, 60, 0, 0],
    [658, 697, 850, 547, 467, 259, 45, 86, 68, 517, 0],
    [1000, 908, 817, 262, 223, 326, 42, 65, 57, 0, 0],
    [800, 567, 850, 466, 478, 255, 48, 75, 44, 0, 0],
    [892, 700, 858, 385, 385, 234, 43, 79, 48, 0, 63],
    [667, 773, 808, 539, 386, 293, 47, 79, 54, 0, 0],
    [758, 275, 817, 380, 702, 315, 44, 88, 51, 80, 360],
    [933, 731, 875, 387, 418, 209, 46, 94, 59, 0, 0],
    [742, 700, 867, 533, 418, 244, 45, 71, 45, 94, 63],
    [867, 664, 842, 401, 413, 257, 43, 83, 55, 0, 69],
    [492, 667, 842, 681, 421, 244, 49, 68, 48, 95, 0],
    [267, 592, 900, 839, 504, 250, 47, 47, 36, 190, 95],
    [542, 725, 875, 633, 397, 237, 47, 57, 36, 0, 0],
    [742, 683, 900, 507, 395, 193, 47, 69, 45, 67, 0],
    [758, 667, 800, 487, 415, 277, 46, 87, 45, 0, 138],
    [675, 758, 875, 547, 388, 252, 49, 74, 47, 0, 0],
    [475, 742, 892, 705, 433, 247, 49, 54, 34, 95, 95],
    [467, 683, 875, 713, 524, 240, 47, 50, 36, 238, 95],
  ],
};
