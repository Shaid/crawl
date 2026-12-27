/**
 * The engine's Amiga draw lists painted with the DOS pictures, into a true-colour 320x200 picture. Presentation only:
 * reads the lists, writes nothing else. Browser safe.
 *
 * Geometry stays the engine's: each item's DOS picture is put where the Amiga picture's pixels would lie (the two are
 * the same outline in nearly every frame). A plain full-size picture keeps the engine's draw point; a mirrored one,
 * whose axis the DOS files set elsewhere, and a shrunk one, whose size differs, are centred on the same bottom line.
 * Anything with no DOS picture is painted with the Amiga's own, in the Amiga's colours.
 */
import { prepare, type Cell } from '../paint.ts';
import type { Draw } from '../view.ts';
import { amigaFrames, cellBitmap, columns, dosBitmap, type Bitmap } from './bitmaps.ts';
import { aligned, type FrameMap, type Stand } from './match.ts';
import type { Patterns } from './paint.ts';

/** what the painter reads of a draw list's item (its sheet is named by the caller) */
export type Item = Pick<Draw, 'x' | 'y' | 'frame' | 'flags' | 'again'>;

export interface VgaArt {
  amiga: { palette: number[][]; files: ReadonlyMap<string, Uint8Array>; tables: Uint8Array };
  dos: { palette: number[][]; patterns: Patterns; files: ReadonlyMap<string, Uint8Array> };
  map: FrameMap;
}

/** what stands in for the Amiga's far water tiles: the DOS game draws one sheet of water under all the ground */
export const WATER = 'water.vga';
const WATER_AT = [8, 67] as const;
const SKY = /^(day|night)\.vga$|\.sky$/;

/** an Amiga item's picture ready to blit: the bitmap, which palette, and where from the draw point */
interface Ready { bitmap: Bitmap; palette: number[][]; x: number; y: number; vga: boolean }

interface Kept { ready: Ready; name: string }

export class VgaPainter {
  private readonly art: VgaArt;
  private readonly cache = new Map<string, Ready | null>();
  /** items (by file name) that were painted with the Amiga's picture since the painter was made */
  readonly fallbacks = new Set<string>();
  constructor(art: VgaArt) { this.art = art; }

  private ready(name: string, frame: number, flags: number): Ready | null {
    // mirror, form and shrink bits are what change the picture; clipping is applied at the blit
    const key = `${name}:${frame}:${flags & 0xff01}`;
    let r = this.cache.get(key);
    if (r !== undefined) return r;
    const bytes = this.art.amiga.files.get(name);
    // a frame the file does not have names no picture (the Amiga painter would read other bytes as one)
    const cell: Cell | null = bytes && frame < amigaFrames(bytes) ? prepare(bytes, frame, flags, this.art.amiga.tables) : null;
    const own = cell ? cellBitmap(cell) : null;
    r = own ? { bitmap: own, palette: this.art.amiga.palette, x: own.x, y: own.y, vga: false } : null;
    const stand: Stand | undefined = this.art.map[name]?.[frame];
    const sheet = stand && this.art.dos.files.get(stand.p ? `${name}#${stand.p}` : name);
    if (own && sheet && stand) {
      // Amiga flag bits 14 and 15 say how the cell is stored; 8..9 are the shrink level
      const level = Math.min(3, ((flags >> 8) & 3) + (stand.s ?? 0));
      const mirror = (flags & 1) ^ (stand.m ?? 0);
      let d = dosBitmap(sheet, stand.f, mirror | (level << 8), this.art.dos.patterns);
      if (stand.half) d = columns(d, own.x, own.x + own.w - 1);
      if (d.w) {
        const at = stand.half ? d : aligned(own, d, Boolean(mirror || level || (flags & 1)));
        r = { bitmap: d, palette: this.art.dos.palette, x: at.x, y: at.y, vga: true };
      }
    }
    this.cache.set(key, r);
    return r;
  }

  /**
   * paint a list over `rgba` (320x200x4); returns the items that named no picture. `cover` (320x200) gets 255 at every
   * pixel written: the shell's index screen, so that the picture shows through what was drawn there before it.
   */
  paintList<T extends Item>(rgba: Uint8ClampedArray | Uint8Array, list: readonly T[], nameOf: (d: T) => string | null, cover?: Uint8Array): T[] {
    const missed: T[] = [];
    const water = this.art.dos.files.get(WATER);
    let wet = water !== undefined && list.some(d => nameOf(d) === WATER);
    let last = null as Kept | null;
    for (const d of list) {
      const name = nameOf(d);
      if (wet && water && name && !SKY.test(name)) {
        const b = dosBitmap(water, 0, 0, this.art.dos.patterns);
        blit(rgba, b, this.art.dos.palette, WATER_AT[0] + b.x, WATER_AT[1] + b.y, false, cover);
        wet = false;
      }
      if (name === WATER && water) continue;
      // an item with flag bit 7 after a second run of the same file draws the cell prepared before it (`R+0x23CE`)
      const kept: Kept | null = d.again && d.flags & 0x80 ? last : null;
      const ready: Ready | null = kept ? kept.ready : name ? this.ready(name, d.frame, d.flags) : null;
      if (!ready || !name) { missed.push(d); continue; }
      last = { ready, name: kept?.name ?? name };
      if (!ready.vga) this.fallbacks.add(last.name);
      blit(rgba, ready.bitmap, ready.palette, d.x + ready.x, d.y + ready.y, (d.flags & 0x7f) !== 0, cover);
    }
    return missed;
  }
}

/** rows and columns outside the picture are left out; `clip` = the view window, columns 8..223 */
export function blit(rgba: Uint8ClampedArray | Uint8Array, b: Bitmap, palette: number[][], left: number, top: number, clip: boolean, cover?: Uint8Array): void {
  const from = clip ? 8 : 0, to = clip ? 224 : 320;
  for (let y = Math.max(0, -top); y < b.h && top + y < 200; y++) {
    for (let x = Math.max(0, from - left); x < b.w && left + x < to; x++) {
      const v = b.pix[y * b.w + x]!;
      if (v < 0) continue;
      const at = ((top + y) * 320 + left + x) * 4, c = palette[v]!;
      rgba[at] = c[0]!;
      rgba[at + 1] = c[1]!;
      rgba[at + 2] = c[2]!;
      rgba[at + 3] = 255;
      if (cover) cover[at >> 2] = 255;
    }
  }
}
