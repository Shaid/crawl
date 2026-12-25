/**
 * The SNES version's monsters in the Amiga game's fights (remake addition, off by default: `?w6art=snes`, F8, title store `art`). Presentation only: the scene
 * routines run as they always do (combat-screen.ts), and where they would draw a monster's cels this draws the SNES picture on a layer of true colour over the
 * view window; the engine, its generator, the scene list and the saves never see it. Pure (no DOM).
 *
 * Which picture belongs to which monster is not a judgement: the SNES game's picture table (file 0x200000) is indexed by the same monster number as the
 * Amiga's scenario section 4 (docs/wizardry6/snes/data-structure.md 3.11.1). The pictures come from `npm run w6:snes:monsters` (gitignored assets).
 *
 * Placement: the figure's height above the floor is the SNES record's own (its view window has the same rows 32..143); left to right it stands
 * where the Amiga figure of that formation cell stands; the back row is raised by what the Amiga record raises it (both engine choices, the SNES game has
 * three places and no second row). The frame time is the record's period in 60ths of a second (the unit is hyp).
 */
import { D, SEC8_SIZE, drawEntry, type W6MonsterSkin, type W6SceneCtx, type W6SceneTag } from '../combat-screen';
import type { W6Screen, W6Win } from '../screen';

const X0 = 72, Y0 = 32, W = 176, H = 112, SNES_MID = 128;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;

/** the index file `monsters/index.json`: integers only */
export interface MonsterArtIndex {
  v: 1;
  /** by monster number: [picture record, palette], null = no monster */
  monsters: ([number, number] | null)[];
  /** 32 colours as 0xRRGGBB (0 and 16 are clear) */
  palettes: number[][];
  /** `frames`: the animation, each a sheet cell; it goes on from `loop` after the last. Cells: [x, y, w, h, dx, dy], dx / dy from the figure's place */
  records: { period: number; y: number; x: number; loop: number; frames: number[]; cells: [number, number, number, number, number, number][]; }[];
}
/** a record's sheet: one byte a pixel, the colour's number in its 32-colour palette (0 = clear) */
export interface ArtSheet { width: number; height: number; px: Uint8Array }

/** what is over the view window: the figures' colours (0xAABBGGRR, 0 = nothing), the picture they stand in front of, which 8 x 8 cells of the window no other window covers, and where the game's own pictures lie on the 3D view (1) */
export interface ArtLayer { rgba: Uint32Array | null; under: Uint8Array; cells: Uint8Array; cover: Uint8Array }

export function checkIndex(j: unknown): MonsterArtIndex | null {
  const i = j as MonsterArtIndex | null;
  return i && i.v === 1 && Array.isArray(i.monsters) && Array.isArray(i.palettes) && Array.isArray(i.records) ? i : null;
}

/** the view window's pixels of a four-plane picture as colour numbers */
function viewOf(d: Uint8Array): Uint8Array {
  const plane = d.length / 4, out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (Y0 + y) * 40 + ((X0 + x) >> 3), k = 7 - (x & 7);
    let v = 0;
    for (let p = 0; p < 4; p++) v |= ((d[p * plane + o]! >> k) & 1) << p;
    out[y * W + x] = v;
  }
  return out;
}

export class MonsterArt implements W6MonsterSkin {
  tags: (W6SceneTag | null)[] = [];
  tag: W6SceneTag | null = null;
  /** the animations' clock, ms */
  now = 0;
  /** the layer as last put on the display (a new object only when it changed) */
  shown: Uint32Array | null = null;
  private work = new Uint32Array(W * H);
  private any = false;
  /** switched on; off, every monster is the game's own picture */
  on = false;
  /** a record's sheet; 'coming' while it is fetched, null when there is none */
  private readonly sheets = new Map<number, ArtSheet | 'coming' | null>();
  private readonly mids = new Map<string, number>();
  index: MonsterArtIndex | null;
  private readonly load: (record: number) => Promise<ArtSheet | null>;

  constructor(index: MonsterArtIndex | null, load: (record: number) => Promise<ArtSheet | null>) { this.index = index; this.load = load; }

  /** fetch the pictures of these monsters. While one is on its way the figure is not drawn yet; when there is none the game's own picture stands in */
  async want(ids: readonly number[]): Promise<void> {
    const ix = this.index;
    if (!ix || !this.on) return;
    const need = [...new Set(ids.map(id => ix.monsters[id]?.[0]).filter((r): r is number => r !== undefined && !this.sheets.has(r)))];
    for (const r of need) this.sheets.set(r, 'coming');
    await Promise.all(need.map(async r => { let s: ArtSheet | null = null; try { s = await this.load(r); } catch { /* the Amiga picture stays */ } this.sheets.set(r, s); }));
  }

  begin(): void { this.work.fill(0); this.any = false; }

  present(): void {
    if (!this.any) { this.shown = null; return; }
    if (!this.shown?.every((v, i) => v === this.work[i])) this.shown = this.work.slice();
  }

  /** the frame of `record` at the clock, for the figure in formation cell `cell` (each cell starts elsewhere in the animation, as the game's random start does) */
  frameAt(record: number, cell: number): number {
    const r = this.index!.records[record]!, n = r.frames.length, t = Math.floor(this.now * 60 / 1000 / Math.max(1, r.period)) + cell * 5;
    const at = t < n ? t : r.loop + ((t - r.loop) % (n - r.loop)), f = r.frames[at]!, c = r.cells[f]!;
    // see-through figures: the SNES switches a dotted picture on and off up to 30 times a second. At this view's pace that would be a strobe, so the dotted picture stays (engine choice)
    return r.period < 6 && c[2] <= 8 && c[3] <= 8 ? r.frames[at ? at - 1 : n - 1]! : f;
  }

  entry(c: W6SceneCtx, k: number): boolean {
    const t = this.tags[k], ix = this.index;
    if (t && ix && this.on) {
      const m = c.m, id = m.u8(m.u32(c.a4 + D.members + 4 * t.g) + 410), who = ix.monsters[id], sheet = who && this.sheets.get(who[0]);
      if (sheet === 'coming') return true;
      if (who && sheet) { this.figure(c, k, t, who[0], sheet, ix.palettes[who[1]]!); return true; }
    }
    if (this.any) this.touched(c, k, i => { this.work[i] = 0; });   // the game's own picture in front of a figure
    return false;
  }

  private figure(c: W6SceneCtx, k: number, t: W6SceneTag, record: number, sheet: ArtSheet, pal: readonly number[]): void {
    const { m, a4 } = c, e = m.u32(a4 + D.scene + 4 * k), slot = m.u8(e + 21), base = a4 + D.slotRec + slot * SEC8_SIZE, first = m.u8(e + 8), cell = t.row * 5 + t.col;
    // the cell's place without the picture's own offset and the sway the Amiga gives its still figures
    const at = s16(m.u16(e)) - m.u8(base + 8 + (first - 1) * 2 + (m.u8(e + 22) & 1)) - m.u8(a4 + D.jx + cell);
    const key = `${m.u8(a4 + D.slotPic + slot)}:${t.row}:${t.col}`;
    let mid = this.mids.get(key);
    if (mid === undefined) {
      let lo = 1e9, hi = -1e9;
      this.touched(c, k, i => { const x = X0 + (i % W); lo = Math.min(lo, x); hi = Math.max(hi, x); });
      mid = hi < lo ? 0 : (lo + hi + 1) / 2 - at;
      // a figure cut off by the window's edge (it is sliding in) tells nothing lasting
      if (hi >= lo && lo > X0 && hi < X0 + W - 1) this.mids.set(key, mid);
    }
    const r = this.index!.records[record]!, raise = s8(m.u8(base + 285 + t.row * 10 + t.col * 2)) - s8(m.u8(base + 285));
    const [sx, sy, w, h, dx, dy] = r.cells[this.frameAt(record, cell)]!;
    const x0 = Math.round(at + mid) - (SNES_MID - r.x) + dx - X0, y0 = r.y + raise + dy - Y0;
    for (let y = Math.max(0, -y0); y < h && y0 + y < H; y++) for (let x = Math.max(0, -x0); x < w && x0 + x < W; x++) {
      const v = sheet.px[(sy + y) * sheet.width + sx + x]!;
      if (!v) continue;
      const q = pal[v]!;
      this.work[(y0 + y) * W + x0 + x] = (0xff000000 | ((q & 0xff) << 16) | (q & 0xff00) | (q >> 16)) >>> 0;
    }
    this.any = true;
  }

  /** the view pixels the game's own drawing of entry `k` covers: drawn once on a clear and once on a full picture, they come out the same */
  private touched(c: W6SceneCtx, k: number, f: (i: number) => void): void {
    const n = 4 * (c.plane ?? 8000), a = new Uint8Array(n), b = new Uint8Array(n).fill(0xff), bare: W6SceneCtx = { ...c, io: { ...c.io, wait: () => {} } };
    delete bare.skin;
    drawEntry({ ...bare, draw: a }, k); drawEntry({ ...bare, draw: b }, k);
    const p = viewOf(a), q = viewOf(b);
    for (let i = 0; i < p.length; i++) if (p[i] === q[i]) f(i);
  }
}

/** the layer as it lies on `screen` now (`art` null: no figures of this set, only what is known of the game's own) */
export function layerOf(art: MonsterArt | null, screen: W6Screen, view: W6Win): ArtLayer {
  const cells = new Uint8Array((W / 8) * (H / 8));
  for (let y = 0; y < H / 8; y++) for (let x = 0; x < W / 8; x++) cells[y * (W / 8) + x] = screen.owns(view, X0 / 8 + x, Y0 / 8 + y) ? 1 : 0;
  const cover = new Uint8Array(W * H);
  for (let i = 0; i < cover.length; i++) { const x = X0 + (i % W); cover[i] = (screen.shownCover[(Y0 + Math.floor(i / W)) * 40 + (x >> 3)]! >> (7 - (x & 7))) & 1; }
  return { rgba: art?.shown ?? null, under: viewOf(screen.shown), cells, cover };
}

/** put the layer over a 320 x 200 RGBA picture whose colour numbers are `idx`: only where the view window is on top and still shows the picture the figures stood in
 * front of. `walls` (snes-walls.ts): another picture for the 3D view, shown where neither figures nor the game's own pictures are */
export function paintLayer(l: ArtLayer, idx: Uint8Array, out: Uint8ClampedArray, walls: Uint32Array | null = null): void {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = l.rgba?.[i] || (walls && !l.cover[i] ? walls[i]! : 0), o = (Y0 + y) * 320 + X0 + x;
    if (!v || !l.cells[(y >> 3) * (W / 8) + (x >> 3)] || idx[o] !== l.under[i]) continue;
    out[4 * o] = v & 0xff; out[4 * o + 1] = (v >> 8) & 0xff; out[4 * o + 2] = (v >> 16) & 0xff;
  }
}
