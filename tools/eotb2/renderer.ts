/**
 * The first-person view of Eye of the Beholder II. Our own code: `START.EXE` holds the same wall compositor as the first
 * game (unit 6000 routine 04ba, checked under Unicorn by `tools/eotb/view_oracle/walls.py`), less the two level-
 * dependent wall numbers, and the same four decoration layout tables (`tools/eotb/dsc-tables.ts`). So the drawing is
 * `tools/eotb/renderer.ts`; what differs here is that a level may use two decoration tables, and that a wall set may
 * hold two view map types instead of six.
 */
import { IndexedSurface } from '@seer-project/dungeon';
import type { VcnData } from './decode-vcn.ts';
import type { VmpData } from './decode-vmp.ts';
import { resolveWallTypes, type Facing } from './view-model.ts';
import type { MazeData } from './decode-maze.ts';
import type { DecorationData } from '../eotb/decode-decorations.ts';
import type { WallDecorationAssignment } from './decode-inf.ts';
import {
  VIEWPORT_W, VIEWPORT_H, drawBackdrop, drawWallSlot, wallLayer, drawWallDecorations as drawDecorationsOfOneFile,
  drawWallLayer, type DecorationSheet, type ViewRules,
} from '../eotb/renderer.ts';

import type { DscTables } from '../eotb/dsc-tables.ts';

export { VIEWPORT_W, VIEWPORT_H, drawBackdrop, drawWallSlot, type DecorationSheet };

/** `drawWallDecorations` of the first game, taking each wall's table from the file its assignment names */
export function drawWallDecorations(
  surface: IndexedSurface,
  resolved: ReturnType<typeof resolveWallTypes>,
  wallDecorations: Record<number, WallDecorationAssignment>,
  decorationsByFile: Record<string, DecorationData>,
  sheets: Record<string, DecorationSheet>,
  tables: DscTables,
  /** (x + y + facing) & 1 */
  parity = 0,
): void {
  for (const face of resolved) {
    const assigned = wallDecorations[face.rawWallIndex];
    const table = assigned && decorationsByFile[assigned.decFile];
    if (table) drawDecorationsOfOneFile(surface, [face], wallDecorations, table, sheets, tables, parity);
  }
}

export function renderView(
  maze: MazeData,
  x: number,
  y: number,
  facing: Facing,
  vcn: VcnData,
  vmp: VmpData,
  wallTypeMap?: Uint8Array,
  decorationParams?: {
    wallDecorations: Record<number, WallDecorationAssignment>;
    decorationsByFile: Record<string, DecorationData>;
    sheets: Record<string, DecorationSheet>;
    tables: DscTables;
  },
  rules?: Pick<ViewRules, 'door'>,
): IndexedSurface {
  const surface = new IndexedSurface(VIEWPORT_W, VIEWPORT_H);
  const parity = (x + y + facing) & 1;
  drawBackdrop(surface, vcn, vmp, parity === 1);
  drawWallLayer(surface, vcn, wallLayer(maze, x, y, facing, vmp, wallTypeMap, { door: rules?.door }));
  if (decorationParams) {
    const { wallDecorations, decorationsByFile, sheets, tables } = decorationParams;
    const faces = resolveWallTypes(maze, x, y, facing, wallTypeMap);
    drawWallDecorations(surface, faces, wallDecorations, decorationsByFile, sheets, tables, parity);
  }
  return surface;
}
