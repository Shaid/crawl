/**
 * MM1 on the MM2 engine (docs/mm1-on-mm2/design.md section 1.2, round R1): the integer tables of the hybrid overland conversion. Integers only; no retail
 * bytes. The MM2 terrain ids themselves are not here: the builder picks, at load, the first visual id of each class from the class table in the user's MM2
 * executable (A4-29194, rules10 `terrainClass`).
 *
 * Grades: `OVERLAND_LANES` is the overland row of MM1's wall-set lookup (lane id -> WALLPIX entry 6..13), the same integers as crawl's
 * scripts/mm1lib/wallpix.py `TILE_AREA2` / `TILE_OFFSET` (checked against the decoded overlays: AREAA1 = entries 6 / 13 / 12, data-structure.md).
 * `BIOME_OF_ENTRY` is the biome reading of those WALLPIX entries (data-structure.md "WALLPIX", labels by eye: hyp until the art review, design section 6).
 * `CLASS_OF_BIOME` is this mode's choice (the user's hybrid decision, 2026-12-05): mountains -> MM2 class 1 (Mountaineering), trees and thick forest ->
 * class 3 (Pathfinding), water -> class 4 (Walk on Water, graphics set 10); lava and swamp have no MM2 movement skill and stay solid.
 */

/** MM2 terrain classes the overland passability CODE+0x9424 gates (rules10 `passability`) */
export const CLASS_MOUNTAIN = 1, CLASS_FOREST = 3, CLASS_WATER = 4;
/** the MM2 overland graphics set whose water class needs Walk on Water (A4-30304 == 10) */
export const WATER_SET = 10;

/** overland wall lane ids (overlay data +0x02 / +0x04 / +0x06, picked by the face's wall code 1 / 2 / 3) in WALLPIX entry order 6..13 */
export const OVERLAND_LANES: readonly number[] = [0x0b0b, 0x050a, 0x010d, 0x0f08, 0x0907, 0x011a, 0x0b18, 0x0517];
export const OVERLAND_FIRST_ENTRY = 6;

export type Biome = 'trees' | 'mountains' | 'lava' | 'swamp' | 'water' | 'thick-forest';
/** WALLPIX entry 6..13 -> biome */
export const BIOME_OF_ENTRY: Readonly<Record<number, Biome>> = {
  6: 'trees', 7: 'mountains', 8: 'trees', 9: 'lava', 10: 'swamp', 11: 'water', 12: 'thick-forest', 13: 'mountains',
};
/** biome -> MM2 terrain class (0 = no skill opens it: the face is a solid edge) */
export const CLASS_OF_BIOME: Readonly<Record<Biome, number>> = {
  trees: CLASS_FOREST, 'thick-forest': CLASS_FOREST, mountains: CLASS_MOUNTAIN, water: CLASS_WATER, lava: 0, swamp: 0,
};

/**
 * Gated regions the user chose to open: MM1 walking regions, each named by its lowest global square (screen * 256 + 16 y + x, world.ts `mm1Regions`). The
 * terrain faces into such a region then stay terrain (a skill opens them) instead of solid. Empty until the user has reviewed the reachability report
 * (`npx tsx tools/mm1-on-mm2/reach-report.ts`, design section 1.2), which lists every gated region with the step at which the skills would reach it.
 */
export const OPEN_GATES: readonly number[] = [];

/**
 * MM2 travel spells (attrib +0x1A, A4-22016; rules5): bit 0x40 refuses Lloyd's Beacon, Fly, Town Portal, Surface, Nature's Gate; 0x20 Etherealize; 0x10
 * Teleport. R1 sets all three on every screen (the user's decision: blocked where they would skip MM1's gates; every MM1 screen has a door, wall or
 * region gate a hop could skip, and Fly / Town Portal / Nature's Gate still name MM2 destinations until R4 patches their tables). Per-screen exceptions:
 * `[screen, bits to clear]`.
 */
export const TRAVEL_BITS = 0x70;
export const TRAVEL_EXCEPTIONS: readonly (readonly [number, number])[] = [];
