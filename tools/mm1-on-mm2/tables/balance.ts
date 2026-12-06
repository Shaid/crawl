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
  version: 3, seed: 0, n: 120, difficulty: 2,
  bands: [
    { hp: 90, ac: 100, dmg: 130, spd: 100, xp: 100 },
    { hp: 40, ac: 100, dmg: 100, spd: 115, xp: 140 },
    { hp: 20, ac: 100, dmg: 115, spd: 100, xp: 140 },
    { hp: 45, ac: 100, dmg: 175, spd: 100, xp: 205 },
    { hp: 60, ac: 100, dmg: 90, spd: 100, xp: 300 },
    { hp: 45, ac: 100, dmg: 115, spd: 100, xp: 95 },
    { hp: 115, ac: 100, dmg: 150, spd: 90, xp: 1000 },
    { hp: 130, ac: 115, dmg: 115, spd: 90, xp: 1000 },
    { hp: 100, ac: 100, dmg: 130, spd: 90, xp: 1000 },
    { hp: 100, ac: 90, dmg: 250, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 },
  ],
  areas: [
    { level: 1, wander: 158, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 0
    { level: 1, wander: 149, limit: 0, ceil: 0, floor: 2, extra: 0 },   // 1
    { level: 1, wander: 133, limit: 8, ceil: 6, floor: 2, extra: 0 },   // 2
    { level: 18, wander: 160, limit: 0, ceil: 7, floor: 1, extra: 0 },   // 3
    { level: 1, wander: 176, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 4
    { level: 4, wander: 118, limit: 0, ceil: 2, floor: 0, extra: 0 },   // 5
    { level: 1, wander: 0, limit: 0, ceil: 3, floor: 0, extra: 0 },   // 6
    { level: 9, wander: 116, limit: 10, ceil: 3, floor: 0, extra: 0 },   // 7
    { level: 9, wander: 55, limit: 8, ceil: 3, floor: 0, extra: 0 },   // 8
    { level: 9, wander: 98, limit: 8, ceil: 7, floor: 1, extra: 0 },   // 9
    { level: 8, wander: 68, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 10
    { level: 15, wander: 159, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 11
    { level: 9, wander: 94, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 12
    { level: 17, wander: 87, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 13
    { level: 14, wander: 86, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 14
    { level: 15, wander: 150, limit: 0, ceil: 0, floor: 0, extra: 5 },   // 15
    { level: 20, wander: 101, limit: 0, ceil: 9, floor: 0, extra: 2 },   // 16
    { level: 18, wander: 118, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 17
    { level: 9, wander: 136, limit: 8, ceil: 5, floor: 0, extra: 0 },   // 18
    { level: 1, wander: 115, limit: 10, ceil: 3, floor: 0, extra: 0 },   // 19
    { level: 9, wander: 125, limit: 8, ceil: 2, floor: 2, extra: 8 },   // 20
    { level: 19, wander: 136, limit: 0, ceil: 0, floor: 2, extra: 3 },   // 21
    { level: 1, wander: 93, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 22
    { level: 9, wander: 136, limit: 10, ceil: 2, floor: 2, extra: 0 },   // 23
    { level: 1, wander: 98, limit: 10, ceil: 2, floor: 0, extra: 0 },   // 24
    { level: 14, wander: 116, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 25
    { level: 14, wander: 54, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 26
    { level: 15, wander: 85, limit: 10, ceil: 0, floor: 2, extra: 0 },   // 27
    { level: 12, wander: 79, limit: 8, ceil: 0, floor: 2, extra: 0 },   // 28
    { level: 9, wander: 50, limit: 8, ceil: 3, floor: 1, extra: 4 },   // 29
    { level: 14, wander: 56, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 30
    { level: 14, wander: 156, limit: 12, ceil: 0, floor: 1, extra: 0 },   // 31
    { level: 11, wander: 58, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 32
    { level: 14, wander: 65, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 33
    { level: 20, wander: 81, limit: 0, ceil: 11, floor: 4, extra: 0 },   // 34
    { level: 9, wander: 228, limit: 8, ceil: 2, floor: 0, extra: 0 },   // 35
    { level: 9, wander: 255, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 36
    { level: 17, wander: 107, limit: 8, ceil: 0, floor: 3, extra: 0 },   // 37
    { level: 19, wander: 94, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 38
    { level: 14, wander: 124, limit: 8, ceil: 0, floor: 1, extra: 0 },   // 39
    { level: 9, wander: 163, limit: 8, ceil: 8, floor: 0, extra: 0 },   // 40
    { level: 14, wander: 116, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 41
    { level: 19, wander: 110, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 42
    { level: 1, wander: 220, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 43
    { level: 14, wander: 109, limit: 0, ceil: 7, floor: 1, extra: 0 },   // 44
    { level: 14, wander: 73, limit: 12, ceil: 6, floor: 0, extra: 0 },   // 45
    { level: 18, wander: 94, limit: 0, ceil: 0, floor: 2, extra: 0 },   // 46
    { level: 20, wander: 71, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 47
    { level: 20, wander: 76, limit: 0, ceil: 11, floor: 0, extra: 0 },   // 48
    { level: 20, wander: 70, limit: 0, ceil: 0, floor: 2, extra: 0 },   // 49
    { level: 17, wander: 86, limit: 0, ceil: 0, floor: 1, extra: 0 },   // 50
    { level: 18, wander: 122, limit: 0, ceil: 9, floor: 0, extra: 0 },   // 51
    { level: 20, wander: 209, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 52
    { level: 20, wander: 52, limit: 0, ceil: 0, floor: 6, extra: 0 },   // 53
    { level: 20, wander: 143, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 54
  ],
  metrics: [
    [950, 792, 833, 190, 291, 290, 38, 123, 96, 680, 560],
    [817, 283, 500, 329, 685, 565, 45, 83, 56, 0, 0],
    [792, 200, 250, 364, 774, 754, 52, 83, 67, 160, 240],
    [800, 758, 706, 432, 311, 368, 44, 66, 58, 0, 0],
    [817, 267, 575, 343, 704, 530, 44, 102, 84, 0, 320],
    [892, 233, 600, 337, 727, 464, 50, 115, 122, 0, 257],
    [858, 333, 517, 299, 695, 578, 43, 93, 78, 0, 0],
    [900, 580, 742, 334, 362, 313, 47, 105, 61, 0, 0],
    [892, 650, 842, 350, 369, 217, 47, 98, 43, 0, 0],
    [767, 725, 842, 476, 408, 245, 48, 70, 51, 308, 0],
    [892, 617, 950, 363, 416, 144, 52, 72, 31, 0, 441],
    [808, 642, 683, 475, 413, 412, 51, 76, 65, 0, 0],
    [817, 833, 883, 429, 259, 224, 48, 71, 54, 0, 0],
    [783, 714, 742, 470, 424, 401, 45, 78, 76, 0, 267],
    [608, 550, 742, 639, 467, 389, 43, 120, 80, 0, 0],
    [708, 625, 683, 547, 431, 395, 44, 66, 57, 0, 83],
    [842, 733, 717, 383, 307, 414, 38, 58, 59, 0, 0],
    [850, 750, 725, 407, 342, 397, 36, 70, 62, 0, 0],
    [908, 642, 900, 338, 420, 209, 39, 108, 46, 0, 77],
    [842, 225, 375, 311, 754, 660, 41, 86, 66, 0, 0],
    [1000, 667, 983, 148, 408, 121, 27, 77, 33, 0, 654],
    [875, 627, 714, 395, 468, 412, 40, 72, 58, 69, 69],
    [792, 233, 450, 342, 744, 609, 40, 89, 75, 0, 240],
    [983, 667, 950, 171, 384, 146, 27, 66, 31, 0, 654],
    [867, 300, 425, 311, 719, 619, 43, 69, 75, 0, 440],
    [942, 417, 683, 377, 613, 403, 40, 90, 47, 0, 63],
    [942, 633, 833, 330, 480, 289, 35, 93, 63, 0, 0],
    [808, 689, 758, 509, 403, 335, 43, 64, 58, 0, 208],
    [942, 800, 925, 304, 320, 186, 40, 76, 52, 0, 77],
    [917, 600, 883, 307, 413, 172, 34, 103, 41, 0, 0],
    [708, 667, 775, 535, 394, 377, 43, 69, 52, 0, 0],
    [958, 630, 767, 339, 473, 370, 39, 86, 73, 0, 188],
    [825, 667, 808, 465, 472, 336, 41, 97, 53, 0, 176],
    [842, 655, 833, 389, 478, 276, 36, 99, 56, 0, 0],
    [525, 700, 592, 658, 493, 464, 48, 58, 69, 190, 0],
    [992, 758, 992, 184, 318, 73, 39, 62, 29, 0, 346],
    [983, 697, 850, 199, 356, 210, 38, 66, 39, 0, 0],
    [817, 664, 700, 426, 407, 372, 48, 83, 92, 0, 0],
    [658, 689, 542, 547, 474, 578, 45, 86, 87, 517, 69],
    [1000, 891, 958, 262, 231, 124, 42, 65, 50, 0, 0],
    [800, 550, 717, 466, 478, 371, 48, 74, 57, 0, 0],
    [892, 700, 808, 385, 384, 284, 43, 80, 48, 0, 0],
    [667, 782, 767, 539, 385, 392, 47, 81, 70, 0, 0],
    [758, 275, 383, 380, 692, 637, 44, 87, 75, 80, 0],
    [933, 739, 723, 387, 413, 348, 46, 93, 61, 0, 0],
    [742, 692, 767, 533, 419, 362, 45, 70, 69, 0, 63],
    [867, 655, 733, 401, 423, 387, 43, 83, 71, 0, 0],
    [492, 667, 750, 681, 425, 390, 49, 68, 62, 95, 95],
    [267, 583, 608, 839, 502, 465, 47, 46, 51, 190, 286],
    [542, 725, 667, 633, 391, 450, 47, 57, 47, 0, 0],
    [742, 683, 675, 507, 390, 433, 47, 69, 60, 67, 0],
    [758, 675, 692, 487, 418, 453, 46, 87, 74, 0, 0],
    [675, 750, 742, 547, 387, 444, 49, 74, 65, 0, 0],
    [475, 733, 608, 705, 431, 559, 49, 53, 43, 0, 0],
    [467, 683, 683, 713, 522, 508, 47, 50, 42, 238, 143],
  ],
};
