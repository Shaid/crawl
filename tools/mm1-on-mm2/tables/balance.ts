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
  version: 2, seed: 0, n: 400,
  bands: [
    { hp: 70, ac: 100, dmg: 150, spd: 100, xp: 95 },
    { hp: 40, ac: 100, dmg: 100, spd: 90, xp: 165 },
    { hp: 20, ac: 100, dmg: 100, spd: 115, xp: 195 },
    { hp: 70, ac: 100, dmg: 250, spd: 100, xp: 580 },
    { hp: 100, ac: 115, dmg: 115, spd: 100, xp: 555 },
    { hp: 50, ac: 90, dmg: 130, spd: 100, xp: 1000 },
    { hp: 115, ac: 100, dmg: 100, spd: 115, xp: 1000 },
    { hp: 130, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 130, ac: 80, dmg: 150, spd: 100, xp: 1000 },
    { hp: 100, ac: 90, dmg: 115, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
    { hp: 100, ac: 100, dmg: 100, spd: 100, xp: 1000 },
  ],
  areas: [
    { level: 1, wander: 158, limit: 2, ceil: 0, floor: 0, extra: 0 },   // 0
    { level: 1, wander: 149, limit: 3, ceil: 1, floor: 0, extra: 0 },   // 1
    { level: 1, wander: 133, limit: 2, ceil: 5, floor: 0, extra: 0 },   // 2
    { level: 18, wander: 160, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 3
    { level: 1, wander: 176, limit: 2, ceil: 1, floor: 0, extra: 0 },   // 4
    { level: 4, wander: 118, limit: 2, ceil: 2, floor: 0, extra: 0 },   // 5
    { level: 1, wander: 0, limit: 2, ceil: 2, floor: 0, extra: 0 },   // 6
    { level: 9, wander: 116, limit: 3, ceil: 6, floor: 2, extra: 0 },   // 7
    { level: 9, wander: 55, limit: 4, ceil: 6, floor: 0, extra: 0 },   // 8
    { level: 9, wander: 98, limit: 3, ceil: 0, floor: 0, extra: 0 },   // 9
    { level: 8, wander: 68, limit: 8, ceil: 5, floor: 2, extra: 0 },   // 10
    { level: 15, wander: 159, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 11
    { level: 9, wander: 94, limit: 5, ceil: 0, floor: 0, extra: 0 },   // 12
    { level: 17, wander: 87, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 13
    { level: 14, wander: 86, limit: 8, ceil: 0, floor: 0, extra: 0 },   // 14
    { level: 15, wander: 150, limit: 10, ceil: 9, floor: 0, extra: 5 },   // 15
    { level: 20, wander: 101, limit: 12, ceil: 9, floor: 0, extra: 2 },   // 16
    { level: 18, wander: 118, limit: 0, ceil: 7, floor: 0, extra: 0 },   // 17
    { level: 9, wander: 136, limit: 2, ceil: 0, floor: 2, extra: 0 },   // 18
    { level: 1, wander: 115, limit: 2, ceil: 3, floor: 0, extra: 0 },   // 19
    { level: 9, wander: 125, limit: 3, ceil: 0, floor: 0, extra: 8 },   // 20
    { level: 19, wander: 136, limit: 0, ceil: 0, floor: 2, extra: 3 },   // 21
    { level: 1, wander: 93, limit: 2, ceil: 1, floor: 0, extra: 0 },   // 22
    { level: 9, wander: 136, limit: 2, ceil: 5, floor: 0, extra: 0 },   // 23
    { level: 1, wander: 98, limit: 2, ceil: 1, floor: 0, extra: 0 },   // 24
    { level: 14, wander: 116, limit: 5, ceil: 0, floor: 0, extra: 0 },   // 25
    { level: 14, wander: 54, limit: 6, ceil: 0, floor: 0, extra: 0 },   // 26
    { level: 15, wander: 85, limit: 0, ceil: 6, floor: 0, extra: 0 },   // 27
    { level: 12, wander: 79, limit: 10, ceil: 7, floor: 2, extra: 0 },   // 28
    { level: 9, wander: 50, limit: 4, ceil: 3, floor: 0, extra: 4 },   // 29
    { level: 14, wander: 56, limit: 6, ceil: 7, floor: 0, extra: 0 },   // 30
    { level: 14, wander: 156, limit: 10, ceil: 7, floor: 1, extra: 0 },   // 31
    { level: 11, wander: 58, limit: 5, ceil: 7, floor: 3, extra: 0 },   // 32
    { level: 14, wander: 65, limit: 6, ceil: 0, floor: 0, extra: 0 },   // 33
    { level: 20, wander: 81, limit: 0, ceil: 12, floor: 4, extra: 0 },   // 34
    { level: 9, wander: 228, limit: 3, ceil: 5, floor: 2, extra: 0 },   // 35
    { level: 9, wander: 255, limit: 6, ceil: 5, floor: 2, extra: 0 },   // 36
    { level: 17, wander: 107, limit: 0, ceil: 0, floor: 1, extra: 0 },   // 37
    { level: 19, wander: 94, limit: 0, ceil: 0, floor: 4, extra: 0 },   // 38
    { level: 14, wander: 124, limit: 12, ceil: 0, floor: 0, extra: 0 },   // 39
    { level: 9, wander: 163, limit: 6, ceil: 6, floor: 0, extra: 0 },   // 40
    { level: 14, wander: 116, limit: 5, ceil: 7, floor: 2, extra: 0 },   // 41
    { level: 19, wander: 110, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 42
    { level: 1, wander: 220, limit: 2, ceil: 0, floor: 0, extra: 0 },   // 43
    { level: 14, wander: 109, limit: 5, ceil: 0, floor: 0, extra: 0 },   // 44
    { level: 14, wander: 73, limit: 8, ceil: 0, floor: 1, extra: 0 },   // 45
    { level: 18, wander: 94, limit: 0, ceil: 9, floor: 0, extra: 0 },   // 46
    { level: 20, wander: 71, limit: 12, ceil: 12, floor: 0, extra: 0 },   // 47
    { level: 20, wander: 76, limit: 0, ceil: 12, floor: 8, extra: 0 },   // 48
    { level: 20, wander: 70, limit: 0, ceil: 12, floor: 2, extra: 0 },   // 49
    { level: 17, wander: 86, limit: 10, ceil: 0, floor: 0, extra: 0 },   // 50
    { level: 18, wander: 122, limit: 8, ceil: 7, floor: 2, extra: 0 },   // 51
    { level: 20, wander: 209, limit: 0, ceil: 0, floor: 0, extra: 0 },   // 52
    { level: 20, wander: 52, limit: 0, ceil: 12, floor: 4, extra: 0 },   // 53
    { level: 20, wander: 143, limit: 0, ceil: 12, floor: 7, extra: 0 },   // 54
  ],
  metrics: [
    [953, 847, 930, 191, 264, 191, 38, 120, 84],
    [815, 268, 923, 337, 719, 194, 45, 88, 80],
    [833, 220, 533, 316, 775, 530, 44, 84, 65],
    [800, 764, 775, 436, 316, 306, 43, 72, 54],
    [803, 273, 915, 346, 721, 200, 44, 88, 86],
    [895, 210, 843, 312, 742, 258, 49, 118, 119],
    [830, 280, 720, 332, 727, 367, 44, 89, 65],
    [905, 610, 905, 334, 390, 192, 47, 123, 43],
    [873, 669, 880, 347, 377, 208, 45, 108, 46],
    [768, 690, 923, 465, 435, 173, 47, 78, 43],
    [870, 618, 863, 377, 431, 247, 54, 74, 49],
    [785, 598, 650, 500, 486, 441, 53, 84, 73],
    [820, 804, 918, 410, 293, 162, 50, 74, 44],
    [788, 705, 748, 483, 432, 409, 47, 87, 70],
    [618, 574, 725, 633, 513, 418, 44, 109, 73],
    [728, 645, 738, 540, 436, 383, 42, 75, 62],
    [840, 739, 823, 387, 328, 332, 38, 52, 48],
    [818, 745, 758, 433, 351, 401, 38, 71, 63],
    [933, 639, 875, 297, 405, 183, 36, 111, 51],
    [808, 248, 600, 340, 734, 447, 41, 81, 72],
    [993, 688, 898, 159, 399, 140, 27, 71, 39],
    [900, 648, 739, 362, 452, 402, 38, 77, 61],
    [798, 240, 880, 342, 746, 203, 42, 78, 77],
    [995, 648, 963, 155, 406, 84, 26, 72, 31],
    [838, 265, 845, 326, 731, 233, 43, 81, 95],
    [925, 463, 750, 405, 570, 318, 40, 86, 65],
    [898, 673, 875, 386, 445, 258, 37, 95, 65],
    [800, 637, 685, 493, 431, 485, 44, 79, 75],
    [923, 828, 760, 332, 289, 355, 41, 75, 55],
    [933, 579, 863, 308, 429, 170, 35, 110, 39],
    [735, 669, 833, 529, 384, 239, 39, 69, 49],
    [898, 662, 748, 375, 460, 364, 37, 88, 59],
    [793, 614, 840, 463, 490, 246, 42, 87, 53],
    [903, 697, 883, 368, 440, 237, 36, 93, 54],
    [468, 743, 575, 702, 433, 510, 50, 55, 58],
    [983, 675, 960, 200, 370, 109, 39, 66, 37],
    [978, 647, 895, 213, 390, 186, 39, 69, 48],
    [808, 692, 692, 445, 392, 365, 47, 77, 63],
    [715, 671, 648, 522, 459, 481, 46, 84, 81],
    [985, 895, 897, 288, 235, 234, 45, 68, 58],
    [780, 618, 770, 478, 466, 329, 50, 84, 60],
    [905, 678, 885, 388, 413, 187, 44, 92, 43],
    [685, 759, 748, 535, 407, 404, 46, 74, 62],
    [795, 228, 540, 352, 749, 498, 44, 85, 68],
    [923, 664, 898, 377, 454, 218, 46, 101, 62],
    [770, 729, 885, 515, 407, 256, 48, 72, 53],
    [785, 719, 749, 476, 377, 444, 44, 79, 71],
    [490, 680, 613, 697, 444, 507, 51, 75, 60],
    [250, 593, 573, 851, 519, 505, 47, 47, 46],
    [518, 755, 659, 644, 377, 455, 49, 59, 51],
    [770, 700, 788, 478, 386, 321, 48, 71, 59],
    [775, 637, 809, 489, 404, 270, 44, 83, 51],
    [680, 793, 760, 554, 365, 407, 49, 76, 59],
    [463, 745, 555, 719, 412, 531, 50, 52, 59],
    [502, 688, 600, 696, 505, 532, 46, 51, 45],
  ],
};
