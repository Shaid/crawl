/** The 176 x 120 first-person picture of one view, from the walker's EOB compositor (DOM-free). */
import { renderView } from '../renderer.ts';
import type { VcnData } from '../decode-vcn.ts';
import type { VmpData, VmpTileRef } from '../decode-vmp.ts';
import type { Facing } from '../view-model.ts';
import type { EotbView } from './engine';

export interface WallSetJson { numTiles: number; palette: [number, number, number][]; tiles: number[][]; vmp: { header: number; backdrop: [number, boolean, boolean][][]; wallTiles: [number, boolean, boolean][][] } }
export interface WallSet { vcn: VcnData; vmp: VmpData; palette: [number, number, number][] }

const ref = (t: [number, boolean, boolean]): VmpTileRef => ({ tileIndex: t[0], mirrorX: t[1], zMask: t[2] });
export const parseWallSet = (j: WallSetJson): WallSet => ({
  vcn: { numTiles: j.numTiles, patchColors: [], tiles: j.tiles.map(t => Uint8Array.from(t)) },
  vmp: { header: j.vmp.header, backdrop: j.vmp.backdrop.map(c => c.map(ref)), wallTiles: j.vmp.wallTiles.map(c => c.map(ref)) },
  palette: j.palette,
});

/** RGBA, 176 x 120 */
export function drawView(v: EotbView, set: WallSet): { width: number; height: number; data: Uint8ClampedArray } {
  const maze = { width: 32, height: 32, cells: Array.from({ length: 1024 }, (_, i) => v.walls.subarray(4 * i, 4 * i + 4)) };
  const s = renderView(maze, v.x, v.y, v.facing as Facing, set.vcn, set.vmp, v.vmp);
  const data = new Uint8ClampedArray(s.width * s.height * 4);
  for (let i = 0; i < s.width * s.height; i++) data.set([...(set.palette[s.data[i]!] ?? [0, 0, 0]), 255], i * 4);
  // the door leaf is not decoded yet: a plain hatched shutter over a door that is not fully open (a placeholder)
  if (v.doorAhead !== null && v.doorAhead < 1) {
    const bottom = 24 + Math.round(64 * (1 - v.doorAhead));
    for (let y = 24; y < bottom; y++) for (let x = 56; x < 120; x++) {
      const c = (x + y) & 8 ? 96 : 72;
      data.set([c, c, c, 255], (y * s.width + x) * 4);
    }
  }
  return { width: s.width, height: s.height, data };
}
