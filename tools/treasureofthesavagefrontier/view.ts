/**
 * Treasures of the Savage Frontier (Amiga): the 3D view and the wall queries.
 *
 * The walk over the squares is Gateway's (`../gatewaytothesavagefrontier/view.ts`);
 * what differs is here, checked against the game's composer (image 0x3EA7E) and
 * wall routines (0x3E3B6, 0x3E4B4, 0x3E946) under Unicorn (oracle/view.py,
 * vectors/view.json.gz):
 * - a square outside the map has no walls on any level;
 * - a tile is named by bank and index (bank 0 universal, 1..3 the wall slots);
 * - the backdrop: horizon, floor and ceiling colours, the sun and moon.
 */
import {
  composeView, inMap, squareAt, wallAt, type DrawOp, type Facing, type ViewMap, type ViewRules, type ViewScene, type WallSlots,
} from '../gatewaytothesavagefrontier/view.ts';

export function wallAtTreasures(map: ViewMap, x: number, y: number, facing: Facing): number {
  return inMap(x, y) ? wallAt(map, x, y, facing) : 0;
}

/** the game's colours that are not fixed; `sky` of the scene is the horizon band's */
export interface Colours { floor: number; night: number }

const ROOFED = 6;
const DAY = 9;

export function backdropTreasures(colours: Colours): ViewRules['backdrop'] {
  return (scene: ViewScene, out: DrawOp[]) => {
    const fill = (y: number, height: number, colour: number) => out.push({ kind: 'fill', x: 16, y, width: 88, height, colour });
    const image = (cellX: number, cellY: number, index: number) => out.push({ kind: 'sky', cellX, cellY, index });
    fill(60, 2, scene.sky);
    fill(62, 42, colours.floor);
    if (squareAt(scene.map, scene.x, scene.y) >= 0x80) fill(16, 44, ROOFED);
    else if (scene.hour < 7 || scene.hour > 18) fill(16, 44, colours.night);
    else {
      fill(16, 44, DAY);
      if (scene.hour <= 12) {
        if (scene.facing === 2) image(9, 14 - scene.hour, 1);
      } else if (scene.facing === 6) image(2, scene.hour - 11, 1);
      if (scene.facing === 0) image(2, 2, 0);
    }
    image(2, 7, 2);
  };
}

export function treasureRules(colours: Colours): ViewRules {
  return {
    wallAt: wallAtTreasures,
    tile: (code, slot) => (code < 46 ? code - 1 : slot * 256 + code - 46),
    backdrop: backdropTreasures(colours),
    forgetsOutside: false,
  };
}

export const composeTreasureView = (scene: ViewScene, colours: Colours): DrawOp[] => composeView(scene, treasureRules(colours));

/**
 * Put wall set `set` into slot 1..3, as 0x3F22C does indoors: the definitions
 * go in unchanged (no renumbering of codes), one image block per 780-byte part
 * into the banks from the slot on. Returns those blocks as [id, bank].
 */
export function loadWallSetTreasures(
  slots: WallSlots, set: number, slot: number, block: (set: number) => Uint8Array,
): [block: number, bank: number][] {
  if (slot < 1 || slot > 3) return [];
  if (set === 15) set = 0x20;
  const data = block(set);
  const parts = Math.ceil(data.length / 780);
  slots.walls.set(data.subarray(0, (4 - slot) * 780), (slot - 1) * 780);
  const loads: [number, number][] = [];
  for (let part = 1; part <= parts && slot + part - 1 <= 3; part++) {
    loads.push([parts > 1 ? (set * 10 + part) & 0xff : set, slot + part - 1]);
    slots.large[slot + part - 2] = set === 15 || set > 0x1d;
  }
  return loads;
}
