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
 *   final resample (N fights a side).
 */
export interface BandFactors { hp: number; ac: number; dmg: number; spd: number; xp: number }
export interface AreaKnobs { level: number; wander: number; limit: number; ceil: number; floor: number; extra: number }
export interface BalanceTable { version: number; seed: number; n: number; bands: BandFactors[]; areas: AreaKnobs[]; metrics: number[][] }

export const IDENTITY_BAND: BandFactors = { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 100 };
export const NO_KNOBS: AreaKnobs = { level: 0, wander: 0, limit: 0, ceil: 0, floor: 0, extra: 0 };
/** the R4 behaviour (factor 1, MM1's attrib bytes): the 'none' build and the fit's starting point */
export const IDENTITY: BalanceTable = { version: 0, seed: 0, n: 0, bands: Array.from({ length: 12 }, () => ({ ...IDENTITY_BAND })), areas: Array.from({ length: 55 }, () => ({ ...NO_KNOBS })), metrics: [] };

// ---- written by balance/fit.ts --------------------------------------------------------------------------------------------------------------------------------
export const BALANCE: BalanceTable = {
  version: 1, seed: 0, n: 400,
  bands: [
    { hp: 100, ac: 100, dmg: 115, spd: 100, xp: 105 },
    { hp: 40, ac: 100, dmg: 100, spd: 100, xp: 175 },
    { hp: 70, ac: 100, dmg: 100, spd: 100, xp: 350 },
    { hp: 60, ac: 100, dmg: 250, spd: 100, xp: 935 },
    { hp: 100, ac: 90, dmg: 115, spd: 100, xp: 765 },
    { hp: 60, ac: 90, dmg: 150, spd: 100, xp: 1000 },
    { hp: 115, ac: 100, dmg: 130, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 175, spd: 100, xp: 1000 },
    { hp: 115, ac: 90, dmg: 150, spd: 100, xp: 1000 },
    { hp: 100, ac: 90, dmg: 115, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
  ],
  areas: [
    { level: 1, wander: 158, limit: 2, ceil: 0, floor: 0, extra: 0 },   // 0
    { level: 1, wander: 134, limit: 3, ceil: 1, floor: 0, extra: 0 },   // 1
    { level: 1, wander: 130, limit: 2, ceil: 5, floor: 2, extra: 0 },   // 2
    { level: 18, wander: 159, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 3
    { level: 1, wander: 176, limit: 2, ceil: 1, floor: 0, extra: 0 },   // 4
    { level: 4, wander: 118, limit: 2, ceil: 2, floor: 0, extra: 0 },   // 5
    { level: 1, wander: 0, limit: 2, ceil: 2, floor: 0, extra: 0 },   // 6
    { level: 9, wander: 116, limit: 3, ceil: 6, floor: 2, extra: 0 },   // 7
    { level: 9, wander: 55, limit: 4, ceil: 6, floor: 0, extra: 0 },   // 8
    { level: 9, wander: 98, limit: 4, ceil: 0, floor: 0, extra: 0 },   // 9
    { level: 8, wander: 68, limit: 0, ceil: 5, floor: 2, extra: 0 },   // 10
    { level: 15, wander: 159, limit: 8, ceil: 8, floor: 0, extra: 0 },   // 11
    { level: 9, wander: 94, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 12
    { level: 17, wander: 87, limit: 12, ceil: 9, floor: 0, extra: 0 },   // 13
    { level: 14, wander: 86, limit: 6, ceil: 0, floor: 3, extra: 0 },   // 14
    { level: 15, wander: 150, limit: 12, ceil: 9, floor: 0, extra: 5 },   // 15
    { level: 20, wander: 101, limit: 0, ceil: 9, floor: 0, extra: 2 },   // 16
    { level: 18, wander: 118, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 17
    { level: 9, wander: 136, limit: 5, ceil: 0, floor: 2, extra: 0 },   // 18
    { level: 1, wander: 115, limit: 2, ceil: 2, floor: 0, extra: 0 },   // 19
    { level: 9, wander: 125, limit: 3, ceil: 0, floor: 2, extra: 8 },   // 20
    { level: 19, wander: 136, limit: 5, ceil: 8, floor: 0, extra: 3 },   // 21
    { level: 1, wander: 93, limit: 2, ceil: 1, floor: 0, extra: 0 },   // 22
    { level: 9, wander: 136, limit: 2, ceil: 4, floor: 0, extra: 0 },   // 23
    { level: 1, wander: 98, limit: 2, ceil: 1, floor: 0, extra: 0 },   // 24
    { level: 14, wander: 116, limit: 5, ceil: 0, floor: 0, extra: 0 },   // 25
    { level: 14, wander: 54, limit: 8, ceil: 7, floor: 0, extra: 0 },   // 26
    { level: 15, wander: 85, limit: 8, ceil: 6, floor: 2, extra: 0 },   // 27
    { level: 12, wander: 79, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 28
    { level: 9, wander: 50, limit: 5, ceil: 6, floor: 0, extra: 4 },   // 29
    { level: 14, wander: 56, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 30
    { level: 14, wander: 156, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 31
    { level: 11, wander: 58, limit: 6, ceil: 0, floor: 0, extra: 0 },   // 32
    { level: 14, wander: 65, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 33
    { level: 20, wander: 81, limit: 10, ceil: 12, floor: 4, extra: 0 },   // 34
    { level: 9, wander: 228, limit: 2, ceil: 4, floor: 2, extra: 0 },   // 35
    { level: 9, wander: 255, limit: 3, ceil: 5, floor: 2, extra: 0 },   // 36
    { level: 17, wander: 107, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 37
    { level: 19, wander: 94, limit: 0, ceil: 7, floor: 4, extra: 0 },   // 38
    { level: 14, wander: 124, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 39
    { level: 9, wander: 163, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 40
    { level: 14, wander: 116, limit: 6, ceil: 7, floor: 2, extra: 0 },   // 41
    { level: 19, wander: 110, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 42
    { level: 1, wander: 220, limit: 2, ceil: 0, floor: 0, extra: 0 },   // 43
    { level: 14, wander: 109, limit: 4, ceil: 0, floor: 1, extra: 0 },   // 44
    { level: 14, wander: 73, limit: 6, ceil: 8, floor: 3, extra: 0 },   // 45
    { level: 18, wander: 94, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 46
    { level: 20, wander: 71, limit: 0, ceil: 12, floor: 0, extra: 0 },   // 47
    { level: 20, wander: 76, limit: 0, ceil: 12, floor: 0, extra: 0 },   // 48
    { level: 20, wander: 70, limit: 0, ceil: 0, floor: 2, extra: 0 },   // 49
    { level: 17, wander: 86, limit: 0, ceil: 9, floor: 0, extra: 0 },   // 50
    { level: 18, wander: 122, limit: 5, ceil: 7, floor: 0, extra: 0 },   // 51
    { level: 20, wander: 209, limit: 0, ceil: 10, floor: 0, extra: 0 },   // 52
    { level: 20, wander: 52, limit: 0, ceil: 12, floor: 4, extra: 0 },   // 53
    { level: 20, wander: 143, limit: 0, ceil: 12, floor: 7, extra: 0 },   // 54
  ],
  metrics: [
    [928, 618, 710, 239, 473, 346, 40, 103, 87],
    [730, 198, 733, 444, 849, 334, 46, 79, 85],
    [765, 175, 340, 412, 858, 721, 47, 76, 58],
    [850, 796, 857, 454, 349, 385, 41, 68, 66],
    [748, 218, 712, 422, 848, 339, 46, 83, 89],
    [713, 138, 657, 503, 858, 393, 54, 122, 114],
    [760, 218, 625, 432, 853, 470, 46, 84, 62],
    [850, 619, 900, 417, 461, 221, 47, 127, 44],
    [865, 647, 850, 407, 443, 266, 45, 105, 50],
    [750, 690, 868, 544, 494, 256, 47, 82, 50],
    [718, 675, 813, 559, 492, 395, 60, 82, 60],
    [780, 617, 732, 577, 521, 424, 51, 88, 81],
    [755, 838, 885, 499, 322, 259, 51, 81, 53],
    [833, 731, 790, 509, 447, 461, 44, 81, 75],
    [665, 574, 811, 689, 538, 349, 46, 108, 58],
    [715, 727, 722, 634, 468, 491, 47, 81, 67],
    [860, 837, 848, 428, 348, 432, 40, 59, 56],
    [830, 781, 743, 474, 369, 453, 37, 71, 70],
    [860, 628, 800, 448, 463, 303, 46, 127, 67],
    [733, 198, 600, 437, 842, 484, 43, 72, 67],
    [978, 735, 920, 254, 437, 160, 38, 78, 47],
    [920, 715, 852, 409, 482, 262, 40, 86, 65],
    [755, 218, 750, 414, 840, 307, 42, 72, 76],
    [988, 703, 873, 248, 443, 178, 38, 85, 42],
    [810, 228, 693, 395, 856, 353, 43, 77, 94],
    [920, 555, 783, 536, 612, 357, 47, 100, 69],
    [905, 692, 829, 495, 498, 346, 46, 91, 51],
    [785, 709, 776, 593, 479, 398, 50, 92, 68],
    [813, 852, 615, 470, 303, 538, 50, 77, 68],
    [875, 615, 815, 443, 502, 312, 45, 114, 50],
    [743, 758, 725, 631, 434, 476, 46, 85, 66],
    [895, 687, 775, 474, 529, 420, 45, 88, 67],
    [700, 624, 795, 593, 568, 356, 50, 92, 59],
    [890, 678, 799, 471, 514, 345, 42, 90, 66],
    [518, 775, 635, 724, 434, 480, 48, 53, 62],
    [980, 742, 880, 239, 430, 201, 40, 75, 53],
    [983, 715, 913, 241, 440, 166, 39, 86, 47],
    [868, 771, 777, 451, 419, 387, 46, 80, 63],
    [755, 767, 623, 532, 472, 492, 44, 90, 76],
    [960, 917, 913, 354, 258, 279, 47, 69, 64],
    [675, 643, 723, 591, 509, 445, 49, 88, 72],
    [910, 720, 883, 446, 464, 246, 45, 90, 43],
    [720, 779, 865, 540, 445, 316, 43, 79, 58],
    [725, 155, 420, 454, 871, 642, 45, 79, 71],
    [910, 703, 898, 459, 532, 210, 46, 98, 46],
    [788, 771, 832, 568, 420, 325, 45, 70, 63],
    [813, 765, 734, 486, 413, 452, 41, 79, 70],
    [538, 704, 590, 708, 471, 565, 46, 73, 67],
    [293, 703, 560, 865, 545, 628, 47, 50, 47],
    [553, 790, 790, 656, 409, 452, 46, 64, 56],
    [805, 762, 755, 493, 415, 467, 46, 73, 67],
    [800, 707, 890, 514, 438, 238, 41, 85, 55],
    [735, 838, 693, 581, 396, 499, 46, 70, 63],
    [490, 830, 580, 740, 425, 573, 50, 53, 65],
    [560, 753, 650, 717, 528, 546, 44, 50, 46],
  ],
};
