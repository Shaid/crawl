/**
 * Which maze wall each of the walker view's 25 wall slots shows. Our own code: the cell letters and slots are
 * `decode-vmp.ts`'s, and the turning of cells and sides with the facing is what `EOB.EXE` holds in its view tables
 * (DS:199D, 18 block offsets per facing, and DS:1991, the side facing the viewer; `scene.ts` `setupView`,
 * compared in `__tests__/view-model.test.ts`).
 */
import { decodeMaze, wallTypeAt, SIDES, type MazeData, type Side } from './decode-maze.ts';
import { WALL_RENDER_SLOTS, CELL_OFFSETS, type WallRenderSlot } from './decode-vmp.ts';

export { decodeMaze };

/** 0 north, 1 east, 2 south, 3 west */
export type Facing = 0 | 1 | 2 | 3;

/** an offset given for a party facing north (x right, y back), turned `facing` quarter turns clockwise */
export function rotateOffset(dxRel: number, dyRel: number, facing: Facing): [number, number] {
  let x = dxRel;
  let y = dyRel;
  for (let turn = 0; turn < facing; turn++) [x, y] = [0 - y, x];
  return [x, y];
}

/** facing north: the wall across the view is a cell's south side; a cell left of the middle shows its east side */
const NORTH_SIDE = { front: 2, left: 1, right: 3 } as const;

export function roleSide(role: 'left' | 'right' | 'front', facing: Facing): Side {
  return SIDES[(NORTH_SIDE[role] + facing) % 4]!;
}

export interface ResolvedSlot {
  slot: WallRenderSlot;
  wallType: number;
  rawWallIndex: number;
  cellLetter: string;
}

/** the end of a slot's label names the side of the cell it shows with the party facing north */
const LAST_VIEW_TYPE = 6;
const ROLES: Record<string, 'left' | 'right' | 'front'> = { east: 'left', west: 'right', south: 'front' };

export function resolveWallTypes(maze: MazeData, x: number, y: number, facing: Facing, wallTypeMap?: Uint8Array): ResolvedSlot[] {
  return WALL_RENDER_SLOTS.map((slot) => {
    const [cellLetter, side] = slot.label.split('-') as [string, string];
    const [dx, dy] = rotateOffset(...CELL_OFFSETS[cellLetter]!, facing);
    const rawWallIndex = wallTypeAt(maze, x + dx, y + dy, roleSide(ROLES[side]!, facing));
    // without a level's map the wall byte stands for itself, or for a plain wall when there is no such view type
    const wallType = wallTypeMap ? wallTypeMap[rawWallIndex]! : rawWallIndex <= LAST_VIEW_TYPE ? rawWallIndex : 1;
    return { slot, wallType, rawWallIndex, cellLetter };
  });
}

/**
 * The walker's rule: open when the party's own cell has no wall byte on the side `roleSide('front', facing)`, which is
 * the side opposite the facing. That is not the game's movement test (the target block's side facing the party, by the
 * wall's flags; `rules.ts`); see docs/eotb/dosvga/data-structure.md.
 */
export function canStepForward(maze: MazeData, x: number, y: number, facing: Facing): boolean {
  return wallTypeAt(maze, x, y, roleSide('front', facing)) === 0;
}
