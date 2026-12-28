/**
 * The first-person view of Eye of the Beholder: the backdrop, the walls and the wall decorations. Our own code.
 *
 * Walls follow the compositor of the DOS executable (`EOB.EXE`, overlay unit 679a routine 044b, and the tile drawer
 * behind it), checked against that routine under Unicorn (`view_oracle/walls.py`, `__tests__/renderer.test.ts`):
 * the view is a map of 22 x 15 tiles; the backdrop fills it (mirrored when x + y + facing is odd); each visible wall
 * face then puts its tiles into a second map in a fixed order, a later face replacing an earlier one; a tile with the
 * z bit shows the backdrop through its colour 0, any other wall tile is opaque. The faces shown (`decode-vmp.ts`
 * slots) depend on doors and, for two wall numbers, on the level.
 *
 * Decorations are placed by the game's tables (`dsc-tables.ts`; `scene.ts` is the port of the game's own object
 * pass). Unlike `scene.ts`, this draws them after all walls without the game's column clipping, which needs tables
 * that are not held here.
 */
import { IndexedSurface } from '@seer-project/dungeon';
import type { VcnData } from './decode-vcn.ts';
import { WALL_RENDER_SLOTS, type VmpData, type VmpTileRef, type WallRenderSlot } from './decode-vmp.ts';
import { resolveWallTypes, type Facing } from './view-model.ts';
import type { MazeData } from './decode-maze.ts';
import type { DecorationData } from './decode-decorations.ts';
import { decorationChain } from './decode-decorations.ts';
import type { WallDecorationAssignment } from './decode-inf.ts';
import { CELL_LETTERS, type DscTables } from './dsc-tables.ts';

export const VIEWPORT_W = 176;
export const VIEWPORT_H = 120;

const COLS = 22;
const ROWS = 15;
/** the view map type of the door walls */
const DOOR_TYPE = 3;

/** the order the game puts the faces in */
const DRAW_ORDER = [
  'A-east', 'G-west', 'B-east', 'F-west', 'C-east', 'E-west', 'B-south', 'F-south', 'C-south', 'E-south', 'D-south',
  'H-east', 'L-west', 'I-east', 'K-west', 'I-south', 'K-south', 'J-south', 'M-east', 'O-west', 'M-south', 'O-south',
  'N-south', 'P-east', 'Q-west',
];
const SLOTS = new Map(WALL_RENDER_SLOTS.map(s => [s.label, s]));

/** side faces that give way to the door frame of the face across the view behind them */
const DOOR_PARTNER: Record<string, string> = { 'B-east': 'C-south', 'F-west': 'E-south' };
/** faces across the view that are left out when the wall is a door: a door shows only straight ahead */
const NO_DOOR_FRONT = new Set(['B-south', 'F-south', 'C-south', 'E-south', 'I-south', 'K-south', 'M-south', 'O-south']);

export interface ViewRules {
  /** is this wall number a door? Default: its view map type is the door type */
  door?: (wallIndex: number) => boolean;
  /** the level number; without it the two level-dependent wall numbers are drawn like any other */
  level?: number;
}

/** wall numbers the two faces beside the party leave out on some levels */
function hiddenByLevel(label: string, wall: number, level: number): boolean {
  if (label !== 'P-east' && label !== 'Q-west') return false;
  if (level >= 7 && level <= 9) return label === 'Q-west' && (wall === 23 || wall === 24);
  return level > 3 && wall === (label === 'P-east' ? 24 : 23);
}

/** every tile of a slot: screen column and row, entry of the wall run, and whether it is mirrored */
function slotTiles(slot: WallRenderSlot, run: VmpTileRef[], put: (at: number, ref: VmpTileRef) => void) {
  const left = slot.offsetInViewport % COLS;
  const top = Math.floor(slot.offsetInViewport / COLS);
  for (let row = 0; row < slot.heightBlocks; row++) {
    for (let col = 0; col < slot.widthBlocks; col++) {
      const from = slot.flipX ? slot.widthBlocks - 1 - col : col;
      const ref = run[slot.baseOffset + row * (slot.widthBlocks + slot.skip) + from]!;
      // a zero word leaves the cell as it was
      if (!ref.tileIndex && !ref.mirrorX && !ref.zMask) continue;
      put((top + row) * COLS + left + col, slot.flipX ? { ...ref, mirrorX: !ref.mirrorX } : ref);
    }
  }
}

/** the wall layer of the view: 22 x 15 entries, row by row, null where the backdrop shows */
export function wallLayer(
  maze: MazeData, x: number, y: number, facing: Facing, vmp: Pick<VmpData, 'wallTiles'>, wallTypeMap?: Uint8Array, rules: ViewRules = {},
): (VmpTileRef | null)[] {
  const faces = new Map(resolveWallTypes(maze, x, y, facing, wallTypeMap).map(r => [r.slot.label, r]));
  const door = rules.door ?? ((wall: number) => (wallTypeMap ? wallTypeMap[wall] : wall) === DOOR_TYPE);
  const layer: (VmpTileRef | null)[] = Array(COLS * ROWS).fill(null);
  for (const label of DRAW_ORDER) {
    let face = faces.get(label)!;
    const wall = face.rawWallIndex;
    if (wall === 0) continue;
    const partner = DOOR_PARTNER[label];
    if (partner) {
      const behind = faces.get(partner)!;
      if (door(behind.rawWallIndex)) face = behind;
      else if (door(wall)) continue;
    } else if (NO_DOOR_FRONT.has(label) && door(wall)) continue;
    if (rules.level !== undefined && hiddenByLevel(label, wall, rules.level)) continue;
    // view map types 1..6; a set of the second game may hold fewer
    const run = vmp.wallTiles[face.wallType - 1];
    if (run) slotTiles(SLOTS.get(label)!, run, (at, ref) => { layer[at] = ref; });
  }
  return layer;
}

function drawTile(surface: IndexedSurface, tiles: Uint8Array[], ref: VmpTileRef, at: number, seeThrough: boolean) {
  const data = tiles[ref.tileIndex];
  if (!data) throw new Error(`view: tile ${ref.tileIndex} of ${tiles.length}`);
  const source = { data, width: 8, height: 8, mask: seeThrough ? data.map(v => (v ? 1 : 0)) : undefined };
  surface.blit(source, 0, 0, 8, 8, (at % COLS) * 8, Math.floor(at / COLS) * 8, ref.mirrorX, seeThrough ? 'mask' : 'replace');
}

export function drawBackdrop(surface: IndexedSurface, vcn: Pick<VcnData, 'tiles'>, vmp: Pick<VmpData, 'backdrop'>, xflip: boolean): void {
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const ref = vmp.backdrop[xflip ? COLS - 1 - col : col]![row]!;
      drawTile(surface, vcn.tiles, xflip ? { ...ref, mirrorX: !ref.mirrorX } : ref, row * COLS + col, false);
    }
  }
}

/** the entries `wallLayer` returns, onto a surface that holds the backdrop */
export function drawWallLayer(surface: IndexedSurface, vcn: Pick<VcnData, 'tiles' | 'wallTiles'>, layer: (VmpTileRef | null)[]): void {
  layer.forEach((ref, at) => {
    if (ref) drawTile(surface, vcn.wallTiles ?? vcn.tiles, ref, at, ref.zMask);
  });
}

/** one face on its own, over what the surface already holds */
export function drawWallSlot(
  surface: IndexedSurface, vcn: Pick<VcnData, 'tiles' | 'wallTiles'>, vmp: Pick<VmpData, 'wallTiles'>,
  slotIndex: number, wallType: number,
): void {
  const slot = WALL_RENDER_SLOTS[slotIndex];
  if (!slot) throw new Error(`drawWallSlot: no slot ${slotIndex}`);
  const run = vmp.wallTiles[wallType - 1];
  if (!run) return;
  slotTiles(slot, run, (at, ref) => drawTile(surface, vcn.wallTiles ?? vcn.tiles, ref, at, ref.zMask));
}

/** a picture the decoration rectangles cut from: one palette index per pixel, 0 transparent */
export interface DecorationSheet {
  width: number;
  height: number;
  indices: Uint8Array;
}

export function drawWallDecorations(
  surface: IndexedSurface,
  resolved: ReturnType<typeof resolveWallTypes>,
  wallDecorations: Record<number, WallDecorationAssignment>,
  decorations: DecorationData,
  sheets: Record<string, DecorationSheet>,
  tables: DscTables,
  /** (x + y + facing) & 1: front decorations with flag 2 are mirrored when it is set */
  parity = 0,
): void {
  const masks = new Map<DecorationSheet, Uint8Array>();
  for (const face of resolved) {
    const assigned = wallDecorations[face.rawWallIndex];
    const sheet = assigned && sheets[assigned.cpsFile];
    if (!assigned || !sheet) continue;
    const cell = CELL_LETTERS.indexOf(face.cellLetter);
    const front = face.slot.label.endsWith('south');
    const index = tables.shapeIndex[2 * cell + (front ? 0 : 1)]!;
    if (!index) continue;
    let mask = masks.get(sheet);
    if (!mask) masks.set(sheet, mask = sheet.indices.map(v => (v ? 1 : 0)));
    const source = { data: sheet.indices, width: sheet.width, height: sheet.height, mask };
    for (const record of decorationChain(decorations, assigned.decIndex)) {
      const flags = front ? record.flags : 0;
      const signed = flags & 1 || (flags & 2 && parity) ? -index : index;
      const k = Math.abs(signed) - 1;
      const rect = decorations.rects[record.shapeIndex[k]!];
      if (!rect) continue;
      const mirrored = signed < 0;
      let x = mirrored ? VIEWPORT_W - record.shapeX[k]! - rect.w : record.shapeX[k]!;
      if (front) x += flags & 4 ? tables.coords[cell * 10 + 8]! : tables.shapeX[cell]!;
      surface.blit(source, rect.x, rect.y, rect.w, rect.h, x, record.shapeY[k]!, mirrored, 'mask');
    }
  }
}

export function renderView(
  maze: MazeData,
  x: number,
  y: number,
  facing: Facing,
  vcn: VcnData,
  vmp: VmpData,
  wallTypeMap: Uint8Array,
  decorationParams?: {
    wallDecorations: Record<number, WallDecorationAssignment>;
    decorations: DecorationData;
    sheets: Record<string, DecorationSheet>;
    tables: DscTables;
  },
  rules?: ViewRules,
): IndexedSurface {
  const surface = new IndexedSurface(VIEWPORT_W, VIEWPORT_H);
  const parity = (x + y + facing) & 1;
  drawBackdrop(surface, vcn, vmp, parity === 1);
  drawWallLayer(surface, vcn, wallLayer(maze, x, y, facing, vmp, wallTypeMap, rules));
  if (decorationParams) {
    const { wallDecorations, decorations, sheets, tables } = decorationParams;
    drawWallDecorations(surface, resolveWallTypes(maze, x, y, facing, wallTypeMap), wallDecorations, decorations, sheets, tables, parity);
  }
  return surface;
}
