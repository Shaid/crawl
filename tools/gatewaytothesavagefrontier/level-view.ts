/**
 * The game's own view of a map square, from the data export-view.ts writes.
 * Used by the walker page; a walker has no running script, so the three wall
 * sets and the sky and floor words come from static reads of the level's
 * script (they can differ from what a played game would have loaded).
 */
import { outdoorCells } from './overland.ts';
import { composeView, loadWallSet, newWallSlots, paintView, squareAt, WINDOW, type Facing, type PaintSources } from './view.ts';

interface StoredImage { width: number; height: number; x: number; y: number; pixels: string }

export interface ViewData {
  palette: number[][];
  colourTable: number[];
  maps: Record<string, string>;
  walls: Record<string, string>;
  tiles: Record<string, string>;
  skies: StoredImage[];
  colours: Record<string, { open?: number; roof?: number }>;
}

export interface WallBinding { slot1?: number; slot2?: number; slot3?: number }

const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const UNIVERSAL_BLOCK = 203;
const SKY_TILE_BLOCK = 202;

/** what a running game knows better than the static reads: the planes with its door bits, the script block (the wrap rule) and the sky / floor words */
export interface LiveMap { planes?: Uint8Array; script?: number; words?: { open?: number; roof?: number }; outdoor?: boolean }

export class LevelView {
  private readonly data: ViewData;
  private readonly banks = new Map<number, Uint8Array>();

  constructor(data: ViewData) {
    this.data = data;
  }

  private bank(block: number): Uint8Array {
    let b = this.banks.get(block);
    if (!b) {
      b = bytes(this.data.tiles[block] ?? '');
      this.banks.set(block, b);
    }
    return b;
  }

  /** RGBA of the 88x88 view, or null if the level has no map or no wall set to show */
  render(level: number, x: number, y: number, facing: Facing, binding: WallBinding = {}, hour = 12, live: LiveMap = {}): Uint8ClampedArray<ArrayBuffer> | null {
    const planes = live.planes ?? this.data.maps[level];
    if (!planes) return null;
    const map = { planes: typeof planes === 'string' ? bytes(planes) : planes, level: live.script ?? level };
    const slots = newWallSlots();
    const blocks = [UNIVERSAL_BLOCK, 0, 0, 0, SKY_TILE_BLOCK];
    for (const [i, set] of [binding.slot1, binding.slot2, binding.slot3].entries()) {
      // outdoors a set is only its tile block
      if (set === undefined || (!live.outdoor && !this.data.walls[set])) continue;
      for (const [block, bank] of loadWallSet(slots, set, i + 1, (s) => bytes(this.data.walls[s]), !live.outdoor)) blocks[bank] = block;
    }
    if (!blocks[1] && !blocks[2] && !blocks[3]) return null;

    const words = live.words ?? this.data.colours[level] ?? {};
    const word = squareAt(map, x, y) > 0x7f ? words.roof : words.open;
    const sources: PaintSources = {
      tile: (bank, index) => {
        const all = this.bank(blocks[bank]);
        return (index + 1) * 64 <= all.length ? all.subarray(index * 64, (index + 1) * 64) : undefined;
      },
      sky: (index) => {
        const s = this.data.skies[index];
        return s && { ...s, pixels: bytes(s.pixels) };
      },
    };
    const scene = {
      map, x, y, facing, walls: slots.walls, large: slots.large,
      sky: this.data.colourTable[word ?? 0] ?? 0, floor: 8, hour,
    };
    const ops = live.outdoor
      ? outdoorCells(map.planes, x, y, facing).map(([col, row, tile]) => ({ kind: 'tile' as const, cellX: col, cellY: row, tile }))
      : composeView(scene);
    const indexed = paintView(ops, sources);
    const rgba = new Uint8ClampedArray(WINDOW.width * WINDOW.height * 4);
    indexed.forEach((c, i) => rgba.set([...(this.data.palette[c] ?? [0, 0, 0]), 255], i * 4));
    return rgba;
  }
}
