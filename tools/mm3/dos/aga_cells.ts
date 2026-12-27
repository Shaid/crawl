/**
 * For the A1200 build (scripts/mm3_aga): the DOS pictures laid into the Amiga cells.
 *
 *     npx tsx tools/mm3/dos/aga_cells.ts OUT.json        (after `npm run mm3:extract` and `mm3:extract:vga`)
 *
 * Every Amiga frame that has a DOS stand in the frame map gets a pixel field of the Amiga cell's own size: the DOS
 * frame placed as compose.ts places it, cut to the cell. So the converted picture takes the same room on screen and in
 * memory, and the program's draw lists stay right. Values: -1 nothing, 0..255 a DOS colour, 256 + n the Amiga colour n
 * (where a cell has one mask row for all rows, the places the DOS picture leaves open keep the Amiga's pixel).
 * OUT holds game pictures: it belongs under build/ and is never committed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { prepare } from '../paint.ts';
import { amigaForm, amigaFrames, cellBitmap, columns, dosBitmap } from './bitmaps.ts';
import { aligned, type FrameMap } from './match.ts';
import { GROUND, MIDDLE, OUTDOOR, WALLS_FAR, WALLS_NEAR, type Graph, type Item } from '../view-tables.ts';
import { SHEET } from '../view.ts';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
const amiga = json('public/assets/mm3/amiga/engine/sheets.json') as { back: string; tables: string; files: Record<string, string> };
const film = json('public/assets/mm3/amiga/engine/film.json') as { files: Record<string, string> };
const dos = json('public/assets/mm3/dosvga/engine/sheets.json') as { palette: number[][]; patterns: number[]; files: Record<string, string> };
const map = json('public/assets/mm3/dosvga/engine/map.json') as FrameMap;

// The frame round the view is one DOS frame (216x133, drawn at 8,8) where the Amiga has a top and a bottom strip that
// are drawn at 8,8 and 8,119.  The frame map cannot say that: strip -> [DOS frame, rows of it above the strip].
const PIECES: Record<string, Record<number, [number, number]>> = { 'global.icn': { 1: [1, 0], 24: [1, 111] } };

const tables = bytes(amiga.tables);

// The DOS game draws these another way (one sheet of water under all the ground; other floor traps): they stay Amiga.
const OTHER = new Set(['water.vga', 'flrbeam.pic', 'flrsper.pic']);
// Below this share of outline in common, a stand is taken for the wrong picture (looked at on a contact sheet).
const UNLIKE = 0.3;

/**
 * How a cell is stored.  Run lengths are tried first: some cells' packed size happens to be a raw cell's, and
 * `amigaForm` alone takes them for raw.
 */
function formOf(sheet: Uint8Array, frame: number): number | null {
  const view = new DataView(sheet.buffer, sheet.byteOffset);
  const starts = Array.from({ length: amigaFrames(sheet) * 2 }, (_, i) => view.getUint32(2 + 4 * i)).filter(v => v);
  const at = view.getUint32(2 + 8 * frame), end = Math.min(sheet.length, ...starts.filter(v => v > at));
  const words = 3 * view.getUint16(at + 4) * 2 * Math.ceil(view.getUint16(at + 6) / 16);
  let p = at + 8, out = 0;
  while (p + 2 <= end) {
    const n = view.getUint16(p);
    p += 2;
    if (n === 0xffff) return out === words && end - p <= 1 ? 0 : amigaForm(sheet, frame);
    out += n & 0x8000 ? ~n & 0xffff : n;
    if (!(n & 0x8000)) p += 2 * n;
  }
  return amigaForm(sheet, frame);
}

// ── the ornaments of the frame under and over the view ──
// The Amiga backdrop holds them and the program does not draw them again: the scenery cells that reach them carry a
// copy of the ornament in the picture, or are cut round it.  The DOS pictures are plain there (that game draws its frame
// over the view afterwards).  So such a cell takes the DOS backdrop's pixel where it carries the ornament, and stays
// open where the Amiga cell is open.
interface Place { x: number; y: number; flags: number }
const places = new Map<string, Place[]>();
function place(kind: string, frame: number | 'torch', x: number, y: number, flags: number) {
  if (frame === 'torch') return;
  const key = `${kind}:${frame}`;
  let l = places.get(key);
  if (!l) places.set(key, (l = []));
  l.push({ x, y, flags });
}
/** every item a composer's graph can put out, under the sheet it is drawn from */
function walk(graph: Graph, sheet: number) {
  const seen = new Set<string>(), todo: [number, number][] = [[graph.root, sheet]];
  while (todo.length) {
    const [at, from] = todo.pop()!;
    if (at < 0 || seen.has(`${at},${from}`)) continue;
    seen.add(`${at},${from}`);
    const n = graph.nodes[at]!;
    if ('f' in n) { todo.push([n.t, from], [n.e, from]); continue; }
    let now = from;
    for (const it of n.d as readonly Item[]) {
      if (!Array.isArray(it)) now = (it as { sheet: number }).sheet;
      else place(`in:${now}`, it[3], it[0], it[1], it[2]);
    }
    todo.push([n.n, now]);
  }
}
walk(GROUND, SHEET.sky);
walk(MIDDLE, SHEET.wall3);
walk(WALLS_FAR, SHEET.wall2);
walk(WALLS_NEAR, SHEET.wall1);
// out of doors every ground picture's file has the same frames at the same places
for (const row of OUTDOOR) {
  if ('ground' in row) place('out', row.item[3], row.item[0], row.item[1], row.item[2]);
  else if ('thing' in row) for (const it of row.items) place('out', it[3], it[0], it[1], it[2]);
}
function placesOf(name: string, frame: number): Place[] {
  if (name.endsWith('.out')) return [{ x: 8, y: 8, flags: 0 }];
  if (!name.endsWith('.vga')) return [];
  const wall = /wl(\d)\.vga$/.exec(name);
  const slot = wall ? [SHEET.wall1, SHEET.wall2, SHEET.wall3, SHEET.wall4][Number(wall[1]) - 1]! : SHEET.sky;
  const indoor = wall || name === 'day.vga' || name === 'night.vga' ? places.get(`in:${slot}:${frame}`) ?? [] : [];
  return wall ? indoor : [...indoor, ...places.get(`out:${frame}`) ?? []];
}

/** the screen's ornament pixels: the masks of the two frame strips the backdrop was made with */
const ornament = new Uint8Array(64000);
for (const [f, x, y] of [[1, 8, 8], [24, 8, 119]] as const) {
  const sheet = bytes(amiga.files['global.icn']!), c = prepare(sheet, f, formOf(sheet, f)!, tables)!;
  for (let yy = 0; yy < c.h; yy++) {
    for (let xx = 0; xx < c.stride * 8; xx++) {
      if (c.planes[(c.oneMask ? 0 : yy * c.stride) + (xx >> 3)]! & (0x80 >> (xx & 7))) ornament[(y + c.oy + yy) * 320 + x + c.ox + xx] = 1;
    }
  }
}

const back = { amiga: bytes(amiga.back), dos: bytes(dos.files['back.raw']!) };
if (back.amiga.length !== 64000 || back.dos.length !== 64000) throw new Error('the backdrops are not 320x200 bytes');

const out = process.argv[2];
if (!out?.startsWith('build/')) throw new Error('the output holds game pictures: give a path under build/');
interface Frame { offsets: [number, number]; rows: number; width: number; pixels: string; overlap: number }
const files: Record<string, { sheet: string; frames: (Frame | null)[] }> = {};
let made = 0, kept = 0, cut = 0, unlike = 0, spared = 0, carried = 0, shown = 0, filled = 0;

for (const [name, stands] of Object.entries(map)) {
  const data = amiga.files[name];
  // the title, the lost party's scene and the ending film stay Amiga: the DOS game's are other pictures
  if (!data || film.files[name] || !stands || !dos.files[name] || OTHER.has(name)) continue;
  const sheet = bytes(data);
  const parts = [bytes(dos.files[name]!)];
  while (dos.files[`${name}#${parts.length}`]) parts.push(bytes(dos.files[`${name}#${parts.length}`]!));
  const view = new DataView(sheet.buffer, sheet.byteOffset);
  const frames: (Frame | null)[] = [];
  for (let f = 0; f < amigaFrames(sheet); f++) {
    const offsets: [number, number] = [view.getUint32(2 + 8 * f), view.getUint32(6 + 8 * f)];
    const piece = PIECES[name]?.[f];
    const stand = piece ? { f: piece[0] } : stands[f];
    const form = offsets[0] ? formOf(sheet, f) : null;
    const cell = form === null ? null : prepare(sheet, f, form, tables);
    const own = cell && cellBitmap(cell);
    if (!stand || !cell || !own || !own.w) { frames.push(null); kept++; continue; }
    const mirror = stand.m ?? 0, level = stand.s ?? 0;
    let d = dosBitmap(parts[stand.p ?? 0]!, stand.f, mirror | (level << 8), dos.patterns);
    if (stand.half) d = columns(d, own.x, own.x + own.w - 1);
    if (!d.w) { frames.push(null); kept++; continue; }
    const at = piece ? { x: cell.ox + d.x, y: cell.oy + d.y - piece[1] } : stand.half ? d : aligned(own, d, Boolean(mirror || level));
    const width = Math.min(cell.width, cell.stride * 8), pix = new Int16Array(width * cell.h).fill(-1);
    // would the cell's pixel land on an ornament at one of the places it is drawn at, full size?
    const spots = placesOf(name, f).filter(p => !(p.flags & 0x300));
    for (let y = 0; y < d.h; y++) {
      for (let x = 0; x < d.w; x++) {
        const v = d.pix[y * d.w + x]!;
        if (v < 0) continue;
        const cx = at.x + x - cell.ox, cy = at.y + y - cell.oy;
        if (cx < 0 || cy < 0 || cx >= width || cy >= cell.h) { cut++; continue; }
        pix[cy * width + cx] = v;
        shown++;
      }
    }
    for (const p of spots) {
      for (let cy = 0; cy < cell.h; cy++) {
        const sy = p.y + cell.oy + cy;
        if (sy < 0 || sy >= 200) continue;
        for (let cx = 0; cx < width; cx++) {
          const sx = p.x + cell.ox + (p.flags & 1 ? width - 1 - cx : cx), at = sy * 320 + sx;
          if (sx < 0 || sx >= 320 || !ornament[at]) continue;
          const bit = 0x80 >> (cx & 7), i = cx >> 3;
          if (!(cell.planes[(cell.oneMask ? 0 : cy * cell.stride) + i]! & bit)) {
            if (pix[cy * width + cx]! >= 0) { pix[cy * width + cx] = -1; spared++; }
            continue;
          }
          let v = 0;
          const col = (cell.oneMask ? cell.stride : cell.h * cell.stride) + cy * cell.stride + i;
          for (let q = 0; q < 5; q++) if (cell.planes[col + q * cell.h * cell.stride]! & bit) v |= 1 << q;
          if (v === back.amiga[at]) { pix[cy * width + cx] = back.dos[at]!; carried++; }
        }
      }
    }
    if (cell.oneMask) {
      // one mask row serves every row: open places keep the Amiga's pixel, and places outside its mask stay shut
      for (let y = 0; y < cell.h; y++) {
        for (let x = 0; x < width; x++) {
          const bit = 0x80 >> (x & 7), i = x >> 3;
          if (!(cell.planes[i]! & bit)) { pix[y * width + x] = -1; continue; }
          if (pix[y * width + x]! >= 0) continue;
          let v = 0;
          for (let p = 0; p < 5; p++) if (cell.planes[cell.stride + y * cell.stride + p * cell.h * cell.stride + i]! & bit) v |= 1 << p;
          pix[y * width + x] = 256 + v;
          filled++;
        }
      }
    }
    let both = 0, either = 0;
    for (let y = 0; y < cell.h; y++) {
      for (let x = 0; x < width; x++) {
        const a = Boolean(cell.planes[(cell.oneMask ? 0 : y * cell.stride) + (x >> 3)]! & (0x80 >> (x & 7))), b = pix[y * width + x]! >= 0;
        if (a && b) both++;
        if (a || b) either++;
      }
    }
    if (!piece && both / (either || 1) < UNLIKE) { frames.push(null); kept++; unlike++; continue; }
    frames.push({ offsets, rows: cell.h, width, pixels: Buffer.from(pix.buffer).toString('base64'), overlap: both / (either || 1) });
    made++;
  }
  files[name] = { sheet: data, frames };
}

writeFileSync(out, JSON.stringify({ palette: dos.palette, files }));
console.log(`${Object.keys(files).length} sheets: ${made} frames in DOS pictures, ${kept} kept Amiga; ${shown} DOS pixels placed, ` +
  `${cut} outside their Amiga cell left out, ${unlike} frames too unlike their Amiga outline kept Amiga, ${carried} frame ornament pixels from the DOS backdrop and ${spared} left open for it, ${filled} Amiga pixels kept in one-mask cells`);
