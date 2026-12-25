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
import { BOOK, shrunk } from './play.ts';
import { MEETING_TEXT } from './meeting-screen.ts';
import { CAMP_PANEL } from './camp-screen.ts';
import { paintCamp } from './camp-window.ts';
import { drawCreation } from './create-render.ts';

export interface WallSetJson { numTiles: number; palette: [number, number, number][]; tiles: number[][]; /** the tiles in the walls' colours (absent in older extractions) */ wallTiles?: number[][]; vmp: { header: number; backdrop: [number, boolean, boolean][][]; wallTiles: [number, boolean, boolean][][] } }
export interface WallSet { vcn: VcnData; vmp: VmpData; palette: [number, number, number][] }
export interface Image { width: number; height: number; data: Uint8ClampedArray }
export interface Text { x: number; y: number; s: string; light?: boolean; /** greyed: the face's dark blue */ dim?: boolean }

const ref = (t: [number, boolean, boolean]): VmpTileRef => ({ tileIndex: t[0], mirrorX: t[1], zMask: t[2] });
export const parseWallSet = (j: WallSetJson): WallSet => ({
  vcn: { numTiles: j.numTiles, patchColors: [], tiles: j.tiles.map(t => Uint8Array.from(t)), ...(j.wallTiles ? { wallTiles: j.wallTiles.map(t => Uint8Array.from(t)) } : {}) },
  vmp: { header: j.vmp.header, backdrop: j.vmp.backdrop.map(c => c.map(ref)), wallTiles: j.vmp.wallTiles.map(c => c.map(ref)) },
  palette: j.palette,
});

interface Rect { x: number; y: number; w: number; h: number }

/** copy a rectangle of a 320 x 200 page; colour 0 is transparent unless `solid` */
export function blit(out: Image, set: WallSet, page: Uint8Array | undefined, src: Rect, x: number, y: number, clip: Rect, mirror = false, solid = false, flash = false) {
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
      // a monster that was hit flashes: every colour of its picture becomes colour 15 (679a:0fec, table DS:1CD3)
      out.data.set([...(flash ? set.palette[15] ?? rgb : rgb), 255], (ty * out.width + tx) * 4);
    }
  }
}

/** the picture with every third column and row dropped, `times` times, as a page of its own (27a6:0ffa) */
export function shrinkPicture(page: Uint8Array, src: Rect, times: number): { page: Uint8Array; src: Rect } {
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

export const MESSAGES = { x: 8, y: 179, step: 6, lines: 3, columns: 45 } as const;
/** break at spaces into lines of at most `width` characters */
export function wrap(s: string, width: number): string[] {
  const out: string[] = [];
  for (const word of s.split(' ')) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= width) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  return out;
}

/** 69a0:00a1: which figures a meeting shows, as (cell, x, y) with x the middle and y the foot; after a raising, that one */
function figures(n: number, npc: number | null): [number, number, number][] {
  const extra: [number, number, number][] = npc === null ? [] : [[[9, 8, 8, 9, 9, 10][npc]!, 116, 104], [[13, 11, 12, 14, 15, 16][npc]!, 116, [52, 49, 49, 52, 52, 69][npc]!]];
  if (n === 1) return npc === null ? [[0, 88, 104]] : [[0, 60, 104], [5, 116, 104]];
  if (n === 2) return npc === null ? [[3, 88, 104]] : [[3, 60, 104], ...(npc < 6 ? extra : [])];
  return ([[[2, 88, 104]], [], [], [[7, 88, 104]], [[6, 88, 104]], [[18, 88, 88]], [[17, 88, 104]], [[4, 88, 104]]] as [number, number, number][][])[n]!;
}

/**
 * A line in the game's font (`.FNT`: u16 size - 2, 128 glyph offsets, then height and width, one byte a row). Light text
 * has the game's drop shadow of colour 12 to the left and below (182c:0898); dark text is that colour alone.
 */
export function write(out: Image, set: WallSet, font: Uint8Array, t: Text): void {
  const height = font[258]!, width = font[259]!;
  const put = (dx: number, dy: number, colour: number) => {
    const rgb = set.palette[colour] ?? [0, 0, 0];
    for (let i = 0; i < t.s.length; i++) {
      const c = t.s.charCodeAt(i) & 127, at = font[2 + 2 * c]! | (font[3 + 2 * c]! << 8);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const px = t.x + dx + i * width + x, py = t.y + dy + y;
        if ((font[at + y]! & (128 >> x)) && px >= 0 && px < out.width && py >= 0 && py < out.height) out.data.set([...rgb, 255], (py * out.width + px) * 4);
      }
    }
  };
  if (t.light) { put(-1, 0, 12); put(0, 1, 12); put(-1, 1, 12); put(0, 0, 15); } else put(0, 0, t.dim ? 0x87 : 12);
}

/** 17a9:010c / 2bb1:0002: the game's pointer, a cell of the icon page: the arrow (cell 0) held by its corner, or the
 * item in hand held by its middle. 16 x 16, colour 0 transparent */
export function pointerShape(set: WallSet, gfx: Gfx, icon: number | null): { data: Uint8ClampedArray; hot: number } | null {
  const page = gfx.pages.ITEMICN, n = icon !== null && icon > 0 ? icon : 0;
  if (!page) return null;
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const c = page[(Math.floor(n / 20) * 16 + y) * 320 + (n % 20) * 16 + x] ?? 0;
    if (c) data.set([...(set.palette[c] ?? [0, 0, 0]), 255], (y * 16 + x) * 4);
  }
  return { data, hot: n ? 8 : 0 };
}

/** the play screen: RGBA 320 x 200 and the lines of text over it */
export function drawScreen(v: EotbView, set: WallSet, gfx: Gfx, rect: (button: number) => Rect): { image: Image; texts: Text[] } {
  const out: Image = { width: 320, height: 200, data: new Uint8ClampedArray(320 * 200 * 4) };
  const whole = { x: 0, y: 0, w: 320, h: 200 };
  const texts: Text[] = [];
  if (v.create && drawCreation(out, set, gfx, v.create)) return { image: out, texts };
  blit(out, set, gfx.pages.PLAYFLD, whole, 0, 0, whole, false, true);
  const view = drawView(v, set, gfx);
  for (let y = 0; y < view.height; y++) out.data.set(view.data.subarray(y * view.width * 4, (y + 1) * view.width * 4), y * 320 * 4);
  const icon = (n: number | null | undefined, x: number, y: number) => {
    if (n !== null && n !== undefined) blit(out, set, gfx.pages.ITEMICN, { x: (n % 20) * 16, y: Math.floor(n / 20) * 16, w: 16, h: 16 }, x, y, whole);
  };
  // the faces made with a member are on CHARGENA; those of the people met (numbers below 0) along the foot of OUTTAKE
  const portrait = (n: number, x: number, y: number) => n >= 0 ? blit(out, set, gfx.pages.CHARGENA, { x: (n % 10) * 32, y: Math.floor(n / 10) * 32, w: 32, h: 32 }, x, y, whole)
    : blit(out, set, gfx.pages.OUTTAKE, { x: (-n - 1) * 32, y: 160, w: 32, h: 32 }, x, y, whole, false, true);
  /** the splash of a blow (2547:0af8 on a face, 2547:0642 on a hand), cut from the THROWN page */
  const splash = (sy: number, h: number, x: number, y: number) => blit(out, set, gfx.pages.THROWN, { x: 128, y: sy, w: 40, h }, x, y, whole);
  const centred = (s: string, x: number, y: number) => texts.push({ x: x - 3 * s.length, y, s, light: true });
  if (v.page) {
    const m = v.members[v.page.char];
    blit(out, set, gfx.pages.INVENT, { x: 176, y: 0, w: 144, h: 168 }, 176, 0, whole, false, true);
    if (m) {
      portrait(m.portrait, rect(49).x, rect(49).y);
      texts.push({ x: 219, y: 6, s: m.name });
      if (v.bars && gfx.font) paintCamp(out, set, gfx.font, v.bars);
      else {
        texts.push({ x: 250, y: 17, s: `${m.hp} of ${m.max}` });
        // the remake's own bar when the data has none of the game's: 64 pixels for a full stomach
        for (let j = 0; j < 5; j++) for (let i = 0; i < 64; i++) out.data.set(i < (m.food * 64) / 100 ? [60, 170, 60, 255] : [40, 40, 60, 255], ((26 + j) * 320 + 248 + i) * 4);
      }
    }
    if (!v.info) v.page.icons.forEach((n, slot) => { if (slot < 25) { const r = rect(22 + slot); icon(n, r.x, r.y); } });
  } else {
    v.members.forEach((m, c) => {
      if (!m || c > 3) return;                           // the screen of a party of four
      const name = rect(18 + c), face = rect(10 + c), hand = rect(14 + c);
      texts.push({ x: name.x + 2, y: name.y + 1, s: v.swap?.char === c ? v.swap.word : m.name, ...(v.camp?.window?.dim.includes(c) ? { dim: true } : {}) });
      if (!v.bars) texts.push({ x: face.x, y: face.y + 34, s: `HP ${m.hp}/${m.max}` });
      portrait(m.portrait, face.x, face.y);
      icon(m.hands[0], hand.x + 8, hand.y);
      icon(m.hands[1], hand.x + 8, hand.y + 16);
      // damage taken: at the member's box, 13 across and 30 down from the name
      if (m.hurt > 0) { splash(144, 24, name.x + 13, name.y + 30); centred(String(m.hurt), name.x + 34, name.y + 42); }
      // what a hand's blow did: a number or a word on the splash, a plain box for a blow that could not be made
      m.marks.forEach((n, h) => {
        if (!n) return;
        const x = hand.x, y = hand.y + 1 + 16 * h;
        if (n > -3) splash(168, 16, x - 1, y);
        else for (let j = 0; j < 16; j++) for (let i = 0; i < 31; i++) out.data.set([90, 90, 100, 255], ((y + j) * 320 + x + i) * 4);
        const words = n > 0 ? [String(n)] : v.markWords[-n - 1] ?? [];
        if (words.length === 1) centred(words[0]!, x + 16, y + (n === -1 ? 6 : 5));
        else words.forEach((s, k) => centred(s, x + 16, y + 2 + 7 * k));
      });
    });
  }
  if (!v.page && v.bars && gfx.font) paintCamp(out, set, gfx.font, v.bars);
  icon(v.held, 270, 181);                              // the item on the pointer, shown in the message bar
  for (const p of v.compass) blit(out, set, gfx.pages.DECORATE, { x: p.sx, y: p.sy, w: p.w, h: p.h }, p.x, p.y, whole);
  if (v.book) {                                          // the book at its own buttons; the colours are the remake's
    const fill = (r: Rect, c: number[]) => { for (let y = r.y; y < r.y + r.h && y < 200; y++) for (let x = r.x; x < r.x + r.w; x++) out.data.set(c, (y * 320 + x) * 4); };
    const level = v.book.level;
    BOOK.tabs.forEach((b, i) => { const r = rect(b); fill(r, i === level ? [110, 90, 160, 255] : [50, 44, 80, 255]); texts.push({ x: r.x + 8, y: r.y + 1, s: String(i + 1), light: true }); });
    BOOK.lines.forEach((b, i) => {
      const r = rect(b), l = v.book!.spells.find(s => s.level === level && s.index === i);
      fill(r, [24, 20, 40, 255]);
      if (l) texts.push({ x: r.x + 1, y: r.y - 1, s: l.name.slice(0, 22), light: true });
    });
    const c = rect(BOOK.close);
    fill(c, [50, 44, 80, 255]);
    texts.push({ x: c.x + 30, y: c.y - 1, s: 'close', light: true });
  }
  const window = v.create ?? v.camp;                 // the creation's lines only without its pictures
  if (!v.create && v.camp?.window && gfx.font8) paintCamp(out, set, gfx.font8, v.camp.window.ops);
  else if (window) {                                     // the camp's and the creation's window: the remake's frame around the game's words
    const fill = (x: number, y: number, w: number, h: number, c: number[]) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) out.data.set(c, (j * 320 + i) * 4); };
    fill(CAMP_PANEL.x, CAMP_PANEL.y, CAMP_PANEL.w, CAMP_PANEL.h, [60, 52, 44, 255]);
    window.title.forEach((s, i) => texts.push({ x: 6, y: 4 + 8 * i, s, light: true }));
    if (window.portrait !== undefined) portrait(window.portrait, 140, 4);
    window.lines.forEach((l, i) => {
      const y = (window.top ?? CAMP_PANEL.top) + CAMP_PANEL.step * i;
      fill(4, y, CAMP_PANEL.w - 8, CAMP_PANEL.step - 1, i === window.cursor ? [90, 74, 40, 255] : [30, 26, 22, 255]);
      texts.push({ x: 8, y: y + 1, s: l.text, light: true });
    });
  }
  if (v.meeting) {          // a meeting: the game's figures stand in the dungeon view and its lower screen is cleared for words
    const page = gfx.pages.OUTTAKE, cells = gfx.meetings.cells;
    const fill = (x: number, y: number, w: number, h: number, c: number[]) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) out.data.set(c, (j * 320 + i) * 4); };
    for (const [cell, x, y] of figures(v.meeting.n, v.meeting.npc)) {
      const at = 4 * cell, w = cells[at + 2]! * 8, h = cells[at + 3]!;
      blit(out, set, page, { x: cells[at]! * 8, y: cells[at + 1]!, w, h }, x - w / 2, y - h, { x: 0, y: 0, w: 176, h: 120 });
    }
    fill(0, 121, 320, 79, [0, 0, 0, 255]);                 // 69a0:021c
    const t = MEETING_TEXT, m = v.meeting;
    for (let i = texts.length - 1; i >= 0; i--) if (texts[i]!.y >= 114) texts.splice(i, 1);
    m.lines.forEach((s, i) => texts.push({ x: t.x, y: t.top + t.step * i, s, light: true }));
    m.choices.forEach((s, i) => {
      const y = t.top + t.step * (m.lines.length + i);
      if (i === m.cursor) fill(t.x - 2, y - 1, 312, t.step, [90, 74, 40, 255]);
      texts.push({ x: t.x + 4, y, s, light: true });
    });
    if (m.more) texts.push({ x: 280, y: t.top + t.step * (t.rows - 1), s: 'MORE', light: true });
  }
  // the game's message window (entry 7 of its window table): x 8, y 179, 272 x 18, so three lines of 6, 45 characters
  if (!v.meeting) v.log.flatMap(s => wrap(s, MESSAGES.columns)).slice(-MESSAGES.lines).forEach((s, i) => texts.push({ x: MESSAGES.x, y: MESSAGES.y + MESSAGES.step * i, s, light: true }));
  if (!gfx.font) return { image: out, texts };
  for (const t of texts) write(out, set, gfx.font, t);
  return { image: out, texts: [] };
}
