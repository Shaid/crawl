/**
 * The first-person view (walls from the walker's EOB compositor, then decorations, doors and floor items by the draw
 * calls of `../scene.ts`) and the 320 x 200 play screen around it, DOM-free. The screen is the game's pages and button
 * rectangles; where a picture or a line of text goes inside a panel is the remake's choice.
 */
import { renderView } from '../renderer.ts';
import type { VcnData } from '../decode-vcn.ts';
import type { VmpData, VmpTileRef } from '../decode-vmp.ts';
import type { Facing } from '../view-model.ts';
import type { EotbView } from './engine';
import type { Gfx } from './levels';
import { shrunk } from './play.ts';

export interface WallSetJson { numTiles: number; palette: [number, number, number][]; tiles: number[][]; /** the tiles in the walls' colours (absent in older extractions) */ wallTiles?: number[][]; vmp: { header: number; backdrop: [number, boolean, boolean][][]; wallTiles: [number, boolean, boolean][][] } }
export interface WallSet { vcn: VcnData; vmp: VmpData; palette: [number, number, number][] }
export interface Image { width: number; height: number; data: Uint8ClampedArray }
export interface Text { x: number; y: number; s: string; light?: boolean }

const ref = (t: [number, boolean, boolean]): VmpTileRef => ({ tileIndex: t[0], mirrorX: t[1], zMask: t[2] });
export const parseWallSet = (j: WallSetJson): WallSet => ({
  vcn: { numTiles: j.numTiles, patchColors: [], tiles: j.tiles.map(t => Uint8Array.from(t)), ...(j.wallTiles ? { wallTiles: j.wallTiles.map(t => Uint8Array.from(t)) } : {}) },
  vmp: { header: j.vmp.header, backdrop: j.vmp.backdrop.map(c => c.map(ref)), wallTiles: j.vmp.wallTiles.map(c => c.map(ref)) },
  palette: j.palette,
});

interface Rect { x: number; y: number; w: number; h: number }

/** copy a rectangle of a 320 x 200 page; colour 0 is transparent unless `solid` */
function blit(out: Image, set: WallSet, page: Uint8Array | undefined, src: Rect, x: number, y: number, clip: Rect, mirror = false, solid = false, flash = false) {
  if (!page) return;
  for (let j = 0; j < src.h; j++) {
    const ty = y + j;
    if (ty < clip.y || ty >= clip.y + clip.h || ty < 0 || ty >= out.height) continue;
    for (let i = 0; i < src.w; i++) {
      const tx = x + i;
      if (tx < clip.x || tx >= clip.x + clip.w || tx < 0 || tx >= out.width) continue;
      const c = page[(src.y + j) * 320 + src.x + (mirror ? src.w - 1 - i : i)] ?? 0;
      if (!c && !solid) continue;
      const rgb = set.palette[c] ?? [0, 0, 0];
      // a monster that was hit flashes: the original recolours it through a driver table, here it is washed out
      out.data.set([...(flash ? rgb.map(v => (v + 2 * 255) / 3) : rgb), 255], (ty * out.width + tx) * 4);
    }
  }
}

/** the picture with every third column and row dropped, `times` times, as a page of its own (27a6:0ffa) */
function shrinkPicture(page: Uint8Array, src: Rect, times: number): { page: Uint8Array; src: Rect } {
  let pic = new Uint8Array(src.w * src.h), w = src.w, h = src.h;
  for (let y = 0; y < h; y++) pic.set(page.subarray((src.y + y) * 320 + src.x, (src.y + y) * 320 + src.x + w), y * w);
  for (let t = 0; t < times; t++) {
    const out = shrunk({ w: w / 8, h }, 1), nw = out.w * 8, next = new Uint8Array(nw * out.h);
    for (let y = 0; y < out.h; y++) {
      const sy = y + (y >> 1);
      for (let x = 0; x < nw; x++) {
        const sx = x + (x >> 1);
        if (sx < w && sy < h) next[y * nw + x] = pic[sy * w + sx]!;
      }
    }
    pic = next; w = nw; h = out.h;
  }
  const full = new Uint8Array(320 * h);
  for (let y = 0; y < h; y++) full.set(pic.subarray(y * w, (y + 1) * w), y * 320);
  return { page: full, src: { x: 0, y: 0, w, h } };
}

/** RGBA, 176 x 120 */
export function drawView(v: EotbView, set: WallSet, gfx: Gfx | null = null): Image {
  const maze = { width: 32, height: 32, cells: Array.from({ length: 1024 }, (_, i) => v.walls.subarray(4 * i, 4 * i + 4)) };
  const s = renderView(maze, v.x, v.y, v.facing as Facing, set.vcn, set.vmp, v.vmp);
  const out: Image = { width: s.width, height: s.height, data: new Uint8ClampedArray(s.width * s.height * 4) };
  for (let i = 0; i < s.width * s.height; i++) out.data.set([...(set.palette[s.data[i]!] ?? [0, 0, 0]), 255], i * 4);
  let clip: Rect = { x: 0, y: 0, w: 176, h: 120 };
  for (const op of v.ops) {
    if (op.op === 'clip') { clip = { x: op.x * 8, y: op.y, w: Math.max(0, op.w * 8), h: Math.max(0, op.h) }; continue; }
    const shape = v.shapes.get(op.ptr);
    if (!shape) continue;
    const src = { x: shape.x * 8, y: shape.y, w: shape.w * 8, h: shape.h };
    const page = gfx?.pages[shape.page];
    if (op.scale && page) {
      const small = shrinkPicture(page, src, op.scale);
      blit(out, set, small.page, small.src, op.x, op.y, clip, op.mirror, false, op.grey);
    } else blit(out, set, page, src, op.x, op.y, clip, op.mirror, false, op.grey);
  }
  return out;
}

/** the play screen: RGBA 320 x 200 and the lines of text over it */
export function drawScreen(v: EotbView, set: WallSet, gfx: Gfx, rect: (button: number) => Rect): { image: Image; texts: Text[] } {
  const out: Image = { width: 320, height: 200, data: new Uint8ClampedArray(320 * 200 * 4) };
  const whole = { x: 0, y: 0, w: 320, h: 200 };
  const texts: Text[] = [];
  blit(out, set, gfx.pages.PLAYFLD, whole, 0, 0, whole, false, true);
  const view = drawView(v, set, gfx);
  for (let y = 0; y < view.height; y++) out.data.set(view.data.subarray(y * view.width * 4, (y + 1) * view.width * 4), y * 320 * 4);
  const icon = (n: number | null | undefined, x: number, y: number) => {
    if (n !== null && n !== undefined) blit(out, set, gfx.pages.ITEMICN, { x: (n % 20) * 16, y: Math.floor(n / 20) * 16, w: 16, h: 16 }, x, y, whole);
  };
  const portrait = (n: number, x: number, y: number) => blit(out, set, gfx.pages.CHARGENA, { x: (n % 10) * 32, y: Math.floor(n / 10) * 32, w: 32, h: 32 }, x, y, whole);
  const mark = (x: number, y: number, s: string) => {
    for (let j = 0; j < 9; j++) for (let i = 0; i < 17; i++) out.data.set([150, 16, 16, 255], ((y + j) * 320 + x + i) * 4);
    texts.push({ x: x + 1, y: y + 1, s, light: true });
  };
  if (v.page) {
    const m = v.members[v.page.char];
    blit(out, set, gfx.pages.INVENT, { x: 176, y: 0, w: 144, h: 168 }, 176, 0, whole, false, true);
    if (m) {
      portrait(m.portrait, rect(49).x, rect(49).y);
      texts.push({ x: 219, y: 6, s: m.name }, { x: 250, y: 17, s: `${m.hp} of ${m.max}` });
      // the food bar, the remake's own: 64 pixels for a full stomach
      for (let j = 0; j < 5; j++) for (let i = 0; i < 64; i++) out.data.set(i < (m.food * 64) / 100 ? [60, 170, 60, 255] : [40, 40, 60, 255], ((26 + j) * 320 + 248 + i) * 4);
    }
    v.page.icons.forEach((n, slot) => { if (slot < 25) { const r = rect(22 + slot); icon(n, r.x, r.y); } });
  } else {
    v.members.forEach((m, c) => {
      if (!m || c > 3) return;                           // the screen of a party of four
      const name = rect(18 + c), face = rect(10 + c), hand = rect(14 + c);
      texts.push({ x: name.x + 2, y: name.y + 1, s: m.name }, { x: face.x, y: face.y + 34, s: `HP ${m.hp}/${m.max}` });
      portrait(m.portrait, face.x, face.y);
      icon(m.hands[0], hand.x + 8, hand.y);
      icon(m.hands[1], hand.x + 8, hand.y + 16);
      // damage taken and dealt: the remake's own marks (the original draws a splash picture with the number)
      if (m.hurt) mark(face.x + 8, face.y + 12, String(m.hurt));
      m.marks.forEach((v, h) => { if (v) mark(hand.x + 8, hand.y + 16 * h + 4, v > 0 ? String(v) : v === -1 ? 'miss' : '--'); });
    });
  }
  icon(v.held, 270, 181);                              // the item on the pointer, shown in the message bar
  for (const p of v.compass) blit(out, set, gfx.pages.DECORATE, { x: p.sx, y: p.sy, w: p.w, h: p.h }, p.x, p.y, whole);
  v.log.slice(-2).forEach((s, i) => texts.push({ x: 6, y: 179 + 7 * i, s: s.slice(0, 62), light: true }));
  return { image: out, texts };
}
