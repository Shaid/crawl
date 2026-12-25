/**
 * The SNES version's dungeon walls for the Amiga game's 3D view (remake addition, off by default; the same switch as monster-art.ts). Presentation only.
 *
 * Both versions have the same mazes at the same global coordinates (all 9,536 cells of the regions; docs/wizardry6/snes/data-structure.md 3.14.14), so the SNES view walk
 * (snes/view-model.ts, equal to the game's under the 65816 oracle) runs on the SNES's own window of the maze with the Amiga's live walls and features written into it: what an entity
 * handler changes in the Amiga maze block shows here too. The wall styles and the palette are the SNES's own per region. The SNES view is 144 x 120 at (56, 24) of its
 * screen, the Amiga's 176 x 112 at (72, 32): row for row the same height, so it is shown without scaling, its top 8 rows cut and 16 columns black on either side.
 * Pure (no DOM).
 */
import type { CellPlanes } from '../evaluate-cell';
import { compositeSnesView, decodeMazeWindow, inCentreRegion, resolveRegionPaletteGroup, resolveViewWords, windowCell, windowIndexFor, type LevelPalettesFile, type MazeWindow, type MazeWindowsFile, type Palette16, type ViewPiecesFile } from '../snes/view-model';

const W = 176, H = 112, SIDE = 16, TOP = 8, ROW = 24;

export interface SnesWallFiles { windows: MazeWindowsFile; pieces: ViewPiecesFile; palettes: LevelPalettesFile; colours: ReadonlyMap<number, Palette16>; pool: Uint8Array; poolW: number }
/** what the picture is of: global coordinates (north = +y) and the live planes of the level with their origin */
export interface SnesWallPose { level: number; x: number; y: number; facing: number; planes: CellPlanes; origin: { x: number; y: number } }

/** the SNES feature byte for an Amiga cell. `was` is the SNES's own byte: kept where both agree or the SNES only dresses an empty cell (13, 14); feature 7 is often left out there */
export function featureByte(amiga: number, orient: number, was: number): number {
  const f = was & 15;
  if (amiga === f || (amiga === 0 && (f === 13 || f === 14)) || (amiga === 14 && f === 13) || (amiga === 7 && f === 0)) return amiga === f && f ? (was & 0xcf) | ((orient & 3) << 4) : was;
  return amiga ? amiga | ((orient & 3) << 4) : 0;
}

export class SnesWalls {
  private readonly f: SnesWallFiles;
  private window: MazeWindow | null = null;
  private last: { key: string; px: Uint32Array | null } = { key: '', px: null };
  private asked: { p: SnesWallPose; px: Uint32Array | null } | null = null;
  constructor(files: SnesWallFiles) { this.f = files; }

  /** the maze window for a pose with the live maze written into it; null where the SNES has none */
  windowAt(p: SnesWallPose): MazeWindow | null {
    if (!this.window || !inCentreRegion(this.window, p.level, p.x, p.y)) {
      const i = this.f.windows.cells[p.level] ? windowIndexFor(this.f.windows, p.level, p.x, p.y) : null;
      this.window = i === null ? null : decodeMazeWindow(this.f.windows, i);
    }
    const w = this.window, q = p.planes;
    if (!w) return null;
    const out: MazeWindow = { ...w, wall: w.wall.slice(), feature: w.feature.slice() }, c = windowCell(w, p.x, p.y);
    const at = (x: number, y: number) => { const lx = x - p.origin.x, ly = y - p.origin.y; return lx < 0 || ly < 0 || lx >= q.width || ly >= q.height ? -1 : ly * q.width + lx; };
    const known = (j: number) => j >= 0 && (q.region?.[j] ?? -1) >= 0;
    for (let row = 0; row < ROW; row++) for (let col = 0; col < ROW; col++) {
      const i = row * ROW + col, x = p.x + col - (c % ROW), y = p.y + Math.floor(c / ROW) - row, j = at(x, y);
      if (!known(j)) continue;
      const s = at(x, y - 1), e = at(x - 1, y), b = w.wall[i]!;
      out.wall[i] = q.wallA[j]! | (q.wallB[j]! << 2) | ((known(s) ? q.wallA[s]! : (b >> 4) & 3) << 4) | ((known(e) ? q.wallB[e]! : b >> 6) << 6);
      out.feature[i] = featureByte(q.feature?.[j] ?? 0, q.orient?.[j] ?? 0, w.feature[i]!);
    }
    return out;
  }

  /** the picture for the view window, 176 x 112 (0xAABBGGRR), or null where the SNES has no such place. The same object as long as nothing changed */
  picture(p: SnesWallPose): Uint32Array | null {
    const a = this.asked?.p;
    if (!a || a.planes !== p.planes || a.level !== p.level || a.x !== p.x || a.y !== p.y || a.facing !== p.facing) this.asked = { p, px: this.drawn(p) };
    return this.asked!.px;
  }

  private drawn(p: SnesWallPose): Uint32Array | null {
    const w = this.windowAt(p);
    if (!w) return null;
    const words = resolveViewWords(this.f.pieces, w, p.x, p.y, p.facing), group = resolveRegionPaletteGroup(this.f.palettes, p.level, w.region), key = `${group}:${words.join()}`;
    if (key === this.last.key) return this.last.px;
    const pal = this.f.colours.get(group);
    let px: Uint32Array | null = null;
    if (pal) {
      const v = compositeSnesView(this.f.pieces, this.f.pool, this.f.poolW, pal, words);
      px = new Uint32Array(W * H).fill(0xff000000);
      for (let y = 0; y < H; y++) for (let x = 0; x < v.width; x++) { const o = 4 * ((y + TOP) * v.width + x); px[y * W + SIDE + x] = (0xff000000 | (v.rgba[o + 2]! << 16) | (v.rgba[o + 1]! << 8) | v.rgba[o]!) >>> 0; }
    }
    this.last = { key, px };
    return px;
  }
}

/** the palettes the regions of every level use */
export const wallPalettes = (l: LevelPalettesFile): number[] => [...new Set([40, ...l.groups, ...l.perRegion.flat()].filter((g): g is number => typeof g === 'number' && g >= 0))];
