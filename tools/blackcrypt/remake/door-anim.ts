/**
 * The door's slide animation, from the game's own routine (decompressed bcdft S_1; data-structure.md "Slot `$0C` tail ... the door-animation clip stencil").
 *
 * The routine (code, read off the disassembly):
 *   `+0x262C2` close / `+0x262CC` open: `LEA script(PC),A4` (close `+0x26456`, open `+0x26432`), then the leaf descriptor by the door's gfxNumber
 *   (`CMPI.W #$35,D0`: 0x35 -> `+0x261D2` = Door Type 0, anything else -> `+0x261EE` = Door Type 1), `BSR +0x26482` with inline (x 64, y 18, w 80, h 92) saves
 *   that rect of the draw buffer as the background. Then one STEP per script byte:
 *     1. `+0x26538` restore the saved rect (`BLTCON0 $09F0`);
 *     2. rows = the byte; when rows != 0: the leaf blit `+0x2630E` (`$0FCA`, A = leaf mask, B = leaf colour, both from leaf row `92 - rows`, 10 B/row,
 *        `BLTSIZE (rows<<6)|5`) at dest (64, 18) - the bottom `rows` rows of the leaf drawn from the top of the doorway; then the stencil pass `+0x26380`
 *        (`$0FCA`, A = slot `$0C` + 0xA61C = stencil row 9, B = the saved background, 23 rows x 80 px at dest (64, 18)): where the stencil is set the saved
 *        background is put back, which re-clips the leaf to the closed door's silhouette;
 *     3. `+0x203A0` the buffer flip: it sets `+0x46D(A5)` and spins until the level-3 interrupt `+0x1E928` (INTENA `$C020` at `+0x1DF6E`: VERTB only) commits
 *        the bitplane pointers at `+0x1E9A2` and clears it. So ONE STEP = ONE VERTICAL BLANK (PAL 50 Hz, 20 ms), as long as the three small blits of a step
 *        finish inside one frame (3 x 80x92x6 / 80x23x6 blits; estimated, not measured).
 *   Script bytes (`+0x262F4`..`+0x26426`): the first byte is always a step; after each step the next byte is read: >= 0 -> a step; < 0 -> a MARKER byte is read:
 *   marker < 0 -> end; marker >= 0 -> SOUND (`+0x26C64` twice: sample 2 of the 6-byte table at `+0x26C9A`, word 0x40, audio channels 0 and 1) and the next
 *   byte is read: >= 0 -> a step, < 0 -> end (no further marker). Only the signs of the marker bytes are tested.
 *   After the script `+0x249DA` copies the viewport (0, 0, 208, 140) to the other buffer.
 *
 * The door click `+0x1110A` around it (code): open = redraw (door closed, switch record +2 = 1: the pulled chain) + flip, state = 1, redraw (open, pulled) into
 * the back buffer, sound `+0x4AE`(3), the OPEN script, sound `+0x4AE`(1); close = redraw (open, pulled) + flip + `+0x249DA`, state = 0, sound `+0x4AE`(3), the
 * CLOSE script. Both: switch +2 = 0 at `+0x114DC`, then redraw `+0x114E0` + flip `+0x114EA` (the hanging chain again). The saved background is therefore the
 * OPEN view with the pulled chain in both directions. The slide is skipped (code) when the party's own square has bit 29 (dark: `+0x1E02C`, a 10 x A5+0x156
 * vblank wait instead), or when A4+0x1E5C == 5 or A4+0x1E60 != 0 (`+0x237E0` instead: not traced). 0x1E5C is the level number and 0x1E60 the water re-tint
 * state (the walker reads both that way, games.ts; hyp here).
 *
 * The generated table (`data/door-anim.json`, `door-anim-build.ts`) carries the scripts, the leaf descriptors and the stencils from the user's own files.
 */
import type { DrawItem } from '@seer-project/dungeon';

/** a parsed script: `rows[i]` = the leaf rows drawn at step i; `soundBefore` = step indices that a sound marker precedes */
export interface DoorScript { rows: number[]; soundBefore: number[]; bytes: number }

/** walk a script the way `+0x262F4`..`+0x26426` does (see the module comment) */
export function parseDoorScript(b: ArrayLike<number>, start = 0, limit = 256): DoorScript {
  const s8 = (v: number) => (v & 0x80 ? v - 256 : v);
  const rows: number[] = [], soundBefore: number[] = [];
  let p = start;
  const rd = () => { if (p >= b.length || p - start >= limit) throw new Error('door script: ran off the end'); return s8(b[p++]); };
  let d = rd();
  for (;;) {
    rows.push(d);
    d = rd();
    if (d >= 0) continue;
    if (rd() < 0) break;
    soundBefore.push(rows.length);
    d = rd();
    if (d < 0) break;
  }
  return { rows, soundBefore, bytes: p - start };
}

/** one leaf (Door Type 0 / 1) as the descriptor describes it, mapped to the walker atlas frame of the same sub-image */
export interface DoorLeaf { gfx: number; descriptor: number; frame: string; w: number; h: number; destX: number; destY: number }

/** the generated table (`public/assets/blackcrypt/amiga/data/door-anim.json`; from the user's S_1 and tileset files, never committed) */
export interface DoorAnimTable {
  source: string;
  /** raw script bytes (open `+0x26432`, close `+0x26456`), up to their terminator */
  open: number[]; close: number[];
  /** gfx 0x35 -> Door Type 0, any other -> Door Type 1 (`CMPI.W #$35,D0` at `+0x262DC`) */
  leaf0x35: DoorLeaf; leafOther: DoorLeaf;
  /** the saved rect / blit destination (inline args of `+0x262E8`) */
  rect: { x: number; y: number; w: number; h: number };
  /** stencil pass: the first stencil row read (0xA61C - 42,434 = 90 B = 9 rows) and the rows per pass (`BLTSIZE $05C5`) */
  stencilRow0: number; stencilRows: number;
  /** per tileset: the 80x32 stencil (slot `$0C` bytes 42,434..42,754), 10 bytes per row, MSB = leftmost pixel */
  stencils: Record<string, number[]>;
  /** one step per vertical blank (the flip `+0x203A0`); PAL */
  msPerStep: number;
}

/** the leaf the routine picks for a door's gfxNumber (record word +0) */
export const leafFor = (t: DoorAnimTable, gfx: number): DoorLeaf => (gfx === 0x35 ? t.leaf0x35 : t.leafOther);

/** is stencil pixel (x, row) set */
export const stencilBit = (st: ArrayLike<number>, x: number, row: number) => ((st[row * 10 + (x >> 3)] >> (7 - (x & 7))) & 1) === 1;

/**
 * The draw items of one step's leaf: the bottom `rows` rows of the leaf frame at (destX, destY), minus the stencil-set pixels of the first `stencilRows` dest
 * rows (stencil rows `stencilRow0`..). Equivalent to the game's blit pair because the restore leaves the screen = saved background before the leaf, so after the
 * stencil pass a pixel shows the leaf exactly where leafMask AND NOT stencil. Rows with a clear stencil row are merged into one item; a stencil row splits into
 * one 1-row item per clear run. Painted at depth -1 (after everything in the view list, as the blit is after the whole redraw).
 */
export function leafItems(o: { bank: string; frame: { x: number; y: number; w: number; h: number }; rows: number; destX: number; destY: number; stencil: ArrayLike<number> | null; stencilRow0: number; stencilRows: number; frameName: string }): DrawItem[] {
  const out: DrawItem[] = [];
  const { frame: f, rows } = o;
  if (rows <= 0) return out;
  const n = Math.min(rows, f.h);
  const base = { kind: 'prop' as const, depth: -1, lateral: 0, propType: 'door-anim', bank: o.bank, frame: o.frameName, blend: 'mask' as const, origin: 'bcdft S_1 +0x2630E leaf slice / +0x26380 stencil pass (door animation)' };
  const rowClear = (r: number) => { if (!o.stencil || r >= o.stencilRows) return true; for (let x = 0; x < f.w; x++) if (stencilBit(o.stencil, x, o.stencilRow0 + r)) return false; return true; };
  let r = 0;
  while (r < n) {
    if (rowClear(r)) {
      let e = r + 1; while (e < n && rowClear(e)) e++;
      out.push({ ...base, srcX: f.x, srcY: f.y + f.h - n + r, srcW: f.w, srcH: e - r, destX: o.destX, destY: o.destY + r });
      r = e; continue;
    }
    for (let x = 0; x < f.w;) {
      if (stencilBit(o.stencil!, x, o.stencilRow0 + r)) { x++; continue; }
      let e = x + 1; while (e < f.w && !stencilBit(o.stencil!, e, o.stencilRow0 + r)) e++;
      out.push({ ...base, srcX: f.x + x, srcY: f.y + f.h - n + r, srcW: e - x, srcH: 1, destX: o.destX + x, destY: o.destY + r });
      x = e;
    }
    r++;
  }
  return out;
}

/** a running slide: the frames it shows (step rows; frame 0 is the click's first redraw + flip, shown for one vblank: hyp, its redraw time is not measured) */
export class DoorSlide {
  readonly frames: number[];
  readonly soundAt: number[];
  private ms = 0;
  readonly dir: 'open' | 'close';
  readonly msPerStep: number;
  readonly where: { map: number; x: number; y: number; px: number; py: number; facing: number; gfx: number };
  constructor(dir: 'open' | 'close', script: DoorScript, msPerStep: number, where: { map: number; x: number; y: number; px: number; py: number; facing: number; gfx: number }) {
    this.dir = dir; this.msPerStep = msPerStep; this.where = where;
    // the click's first flip shows the door as it was: closed (all 92 rows) before an opening, open (0 rows) before a closing
    this.frames = [dir === 'open' ? 92 : 0, ...script.rows];
    this.soundAt = script.soundBefore.map(i => i + 1);
  }
  get index() { return Math.min(this.frames.length - 1, Math.floor(this.ms / this.msPerStep)); }
  get done() { return this.ms >= this.frames.length * this.msPerStep; }
  get rows() { return this.frames[this.index]; }
  /** advance real time; returns true when the shown frame changed (or the slide ended) */
  advance(dtMs: number): boolean {
    const a = this.index, wasDone = this.done;
    this.ms += Math.max(0, dtMs);
    return this.index !== a || this.done !== wasDone;
  }
}

/** the base list with the front door's leaf removed (the saved background is the OPEN view): door pieces drawn from a `door-type*-1` frame at depth 1, lateral 0 on the cell */
export function withoutFrontLeaf(base: DrawItem[], cell: { x: number; y: number }): DrawItem[] {
  const out = base.filter(it => !(it.propType === 'door' && it.depth === 1 && it.lateral === 0 && it.cellX === cell.x && it.cellY === cell.y && typeof it.frame === 'string' && /^door-type\d-1$/.test(it.frame)));
  return out.length === base.length ? base : out;
}

/** the generated table, or null when it was not generated (`npx tsx tools/blackcrypt/remake/door-anim-build.ts` / `npm run build-assets`) */
export async function fetchDoorAnim(assetBase: string): Promise<DoorAnimTable | null> {
  try { const r = await fetch(`${assetBase}/data/door-anim.json`); if (!r.ok) return null; const j = (await r.json()) as DoorAnimTable; return Array.isArray(j?.open) && Array.isArray(j?.close) ? j : null; } catch { return null; }
}
