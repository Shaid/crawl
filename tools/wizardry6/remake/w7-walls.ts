/**
 * Wizardry 7's walls for the Wizardry 6 3D view (remake addition, off by default; presentation only).
 *
 * Both games keep a level as 8x8 blocks on a common grid with a value on each square's north and east edge, and Wizardry 6's four
 * values (open, doorway, wall, door) mean the same to Wizardry 7's view. So the live Wizardry 6 maze is written into a Wizardry 7
 * level record and drawn by the port of Wizardry 7's own view walk (tools/wizardry7/walk.ts). Its window is 352 x 224 of a doubled
 * 320 x 200 screen; every second pixel of its .VGA art is Wizardry 6's 176 x 112 exactly. Which style a square gets is our choice.
 * Pure (no DOM).
 */
import type { CellPlanes } from '../evaluate-cell';
import { walkView } from '../../wizardry7/walk';
import { drawView, viewLimits, viewWindow, SCREEN_W, SCREEN_H, type ViewAssets } from '../../wizardry7/view';
import type { ProgramData } from '../../wizardry7/program';
import { parseMazeSet, parsePalette, parsePic, type Rgb } from '../../wizardry7/pictures';
import { slotAnchors } from '../../wizardry7/setup';
import type { SnesWallPose } from './snes-walls';

const W = 176, H = 112, NOON = 720, BLOCKS = 16, RECORD = 2768;
/** Wizardry 6 levels whose flagged squares are water or a pit (game-rules 4.7.9) */
const WATER_LEVELS = [2, 3, 6, 11, 13];
/** ... and those where the second flag is not open sky */
const NOT_SKY = [2, 5, 7, 9];

export type W7Style = 'stone' | 'trees';
/** one environment of Wizardry 7: its type and what goes with it */
export interface W7Environment { type: number; outdoor: boolean; art: ViewAssets; anchors: Uint8Array }
export interface W7WallFiles { program: ProgramData; tables: Uint8Array; palette: Rgb[]; styles: Record<W7Style, W7Environment> }

export const openSky = (q: CellPlanes, i: number): boolean => !!q.flagQ?.[i] && !NOT_SKY.includes(q.level ?? -1);

/** the level as a Wizardry 7 record: one block for each of Wizardry 6's twelve regions */
export function w7Record(q: CellPlanes, origin: { x: number; y: number }, style: W7Style): Uint8Array {
  const out = new Uint8Array(RECORD), corner = new Map<number, { x: number; y: number }>();
  for (let i = 0; i < q.width * q.height; i++) {
    const r = q.region?.[i] ?? -1;
    if (r < 0) continue;
    const c = corner.get(r), x = (i % q.width) + origin.x, y = Math.floor(i / q.width) + origin.y;
    corner.set(r, { x: Math.min(x, c?.x ?? x), y: Math.min(y, c?.y ?? y) });
  }
  const put = (base: number, cell: number, v: number) => { out[base + (cell >> 1)]! |= v << ((cell & 1) * 4); };
  for (let block = 0; block < BLOCKS; block++) {
    const at = corner.get(block);
    out[0x490 + block] = at?.x ?? 240;
    out[0x4a0 + block] = at?.y ?? 240;
    if (!at) continue;
    for (let cell = 0; cell < 64; cell++) {
      const x = at.x + (cell & 7) - origin.x, y = at.y + (cell >> 3) - origin.y;
      if (x < 0 || y < 0 || x >= q.width || y >= q.height) continue;
      const i = y * q.width + x, n = block * 64 + cell;
      // among trees, a solid wall is a thicket (value 4)
      const value = (v: number) => (style === 'trees' && v === 2 ? 4 : v);
      put(0x90, n, value(q.wallA[i]!));
      put(0x290, n, value(q.wallB[i]!));
      if (q.flagP?.[i] && WATER_LEVELS.includes(q.level ?? -1)) out[0x9b0 + (n >> 3)]! |= 1 << (n & 7);
    }
  }
  return out;
}

export class W7Walls {
  private readonly f: W7WallFiles;
  private readonly window: ReturnType<typeof viewWindow>;
  private readonly screen = new Uint8Array(SCREEN_W * SCREEN_H);
  private last: { p: SnesWallPose; px: Uint32Array | null } | null = null;
  constructor(files: W7WallFiles) { this.f = files; this.window = viewWindow(files.program); }

  /** the picture for the view window, 176 x 112 (0xAABBGGRR). The same object as long as nothing changed */
  picture(p: SnesWallPose): Uint32Array | null {
    const a = this.last?.p;
    if (!a || a.planes !== p.planes || a.level !== p.level || a.x !== p.x || a.y !== p.y || a.facing !== p.facing) this.last = { p, px: this.drawn(p) };
    return this.last!.px;
  }

  private drawn(p: SnesWallPose): Uint32Array | null {
    const q = p.planes, lx = p.x - p.origin.x, ly = p.y - p.origin.y;
    if (lx < 0 || ly < 0 || lx >= q.width || ly >= q.height || (q.region?.[ly * q.width + lx] ?? -1) < 0) return null;
    const style: W7Style = openSky(q, ly * q.width + lx) ? 'trees' : 'stone';
    const env = this.f.styles[style], maze = w7Record(q, p.origin, style);
    let block = 0;
    while (block < BLOCKS && !(p.x >= maze[0x490 + block]! && p.x < maze[0x490 + block]! + 8 && p.y >= maze[0x4a0 + block]! && p.y < maze[0x4a0 + block]! + 8)) block++;
    if (block === BLOCKS) return null;
    this.screen.fill(0);
    drawView(walkView({
      level: -1, type: env.type, outdoor: env.outdoor, maze, anchors: env.anchors, tables: this.f.tables, program: this.f.program,
      block, col: p.x - maze[0x490 + block]!, row: p.y - maze[0x4a0 + block]!, gx: p.x, gy: p.y, facing: p.facing, time: NOON, door: 0,
    }), env.art, this.screen);
    const px = new Uint32Array(W * H), { x: x0, y: y0 } = this.window;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = this.f.palette[this.screen[(y0 + 2 * y) * SCREEN_W + x0 + 2 * x]!]!;
      px[y * W + x] = (0xff000000 | (c.b << 16) | (c.g << 8) | c.r) >>> 0;
    }
    return px;
  }
}

/** Read what the walls need from the files `tools/wizardry7/export-data.ts` writes; null without them */
export async function loadW7Walls(get: (path: string) => Promise<Uint8Array | null>): Promise<W7Walls | null> {
  const need = async (path: string) => { const b = await get(path); if (!b) throw new Error(path); return b; };
  try {
    const program = JSON.parse(new TextDecoder().decode(await need('walk/program.json'))) as ProgramData;
    const tables = await need('walk/tables.bin'), records = await need('walk/pictures.bin'), shadeLimit = await need('walk/shade-limit.bin');
    const environment = async (type: number, outdoor: boolean): Promise<W7Environment> => {
      const { sets, pics } = program.loads[type]!;
      const art: ViewAssets = { sets: [], pics: [], shadeLimit, limits: viewLimits(program) };
      for (const [slot, name] of Object.entries(sets)) art.sets[Number(slot)] = parseMazeSet(await need(`files/${name}.VGA`));
      for (const [slot, n] of Object.entries(pics)) art.pics[Number(slot)] = parsePic(await need(`files/MON${String(n).padStart(2, '0')}.PIC`)) ?? undefined;
      return { type, outdoor, art, anchors: slotAnchors(records, pics) };
    };
    return new W7Walls({ program, tables, palette: parsePalette(await need('files/PALETTE.DEF')), styles: { stone: await environment(1, false), trees: await environment(2, true) } });
  } catch {
    return null;
  }
}
