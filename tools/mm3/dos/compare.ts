/**
 * `npx tsx tools/mm3/dos/compare.ts`: do the two copies' picture files agree frame by frame? For every file both have:
 * frame counts, each frame's box (offset, width, height), how far the silhouettes agree at the same place, and whether
 * the Amiga frame most like DOS frame i is frame i (with frame i+1 as the null control). Writes build/mm3-dos/compare.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { prepare } from '../paint.ts';
import { cellHeader, cellsOf, frameCount, paintDos, SEGMENT } from './paint.ts';
import { copies, PICTURE } from './files.ts';

const u16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32 = (b: Uint8Array, at: number) => u16(b, at) * 0x10000 + u16(b, at + 2);

/** how an Amiga cell is stored, told by its size and by whether the run lengths end where the next cell begins */
export function amigaForm(sheet: Uint8Array, frame: number): number | null {
  const frames = u16(sheet, 0);
  const starts = Array.from({ length: frames * 2 }, (_, i) => u32(sheet, 2 + 4 * i)).filter(v => v).sort((a, b) => a - b);
  const at = u32(sheet, 2 + 8 * frame), next = starts.find(v => v > at) ?? sheet.length;
  const h = u16(sheet, at + 4), width = u16(sheet, at + 6), row = 2 * Math.ceil(width / 16), size = next - at - 8;
  if (size === 6 * h * row) return 0x8000;
  if (size === row + 5 * h * row) return 0x4000;
  for (let p = at + 8; p + 2 <= next;) {
    const n = u16(sheet, p);
    p += 2;
    if (n === 0xffff) return 0;
    if (!(n & 0x8000)) p += 2 * n;
  }
  return null;
}

const W = 512, H = 400, M = 64;
interface Picture { rgb: Int32Array; box: [number, number, number, number] }

export function amigaFrame(sheet: Uint8Array, frame: number, data: Uint8Array, pal: number[][]): Picture | null {
  const form = amigaForm(sheet, frame);
  const c = form === null ? null : prepare(sheet, frame, form, data);
  if (!c) return null;
  const rgb = new Int32Array(W * H).fill(-1), maskSize = c.oneMask ? c.stride : c.h * c.stride;
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.width; x++) {
      const bit = 0x80 >> (x & 7), i = x >> 3;
      if (!(c.planes[(c.oneMask ? 0 : y * c.stride) + i]! & bit)) continue;
      let v = 0;
      for (let p = 0; p < 5; p++) if (c.planes[maskSize + y * c.stride + p * c.h * c.stride + i]! & bit) v |= 1 << p;
      const [r, g, b] = pal[v] as [number, number, number];
      rgb[(y + c.oy + M) * W + x + c.ox + M] = (r << 16) | (g << 8) | b;
    }
  }
  return { rgb, box: [c.ox, c.oy, c.width, c.h] };
}

export function dosFrame(sheet: Uint8Array, frame: number, pal: number[][], flags = 0, patterns: number[] = []): Picture {
  const screen = new Uint8Array(SEGMENT), cover = new Uint8Array(SEGMENT), rgb = new Int32Array(W * H).fill(-1);
  paintDos(screen, sheet, frame, 0, 0, flags, patterns, cover);
  for (let at = 0; at < 64000; at++) {
    if (!cover[at]) continue;
    const [r, g, b] = pal[screen[at]!] as [number, number, number];
    rgb[(Math.floor(at / 320) + M) * W + (at % 320) + M] = (r << 16) | (g << 8) | b;
  }
  const c = cellHeader(sheet, cellsOf(sheet, frame)[0]!);
  return { rgb, box: [c.x, c.y, c.width, c.h] };
}

export function alike(a: Picture, b: Picture): { iou: number; score: number } {
  let both = 0, either = 0, score = 0;
  for (let i = 0; i < a.rgb.length; i++) {
    const p = a.rgb[i]!, q = b.rgb[i]!;
    if (p < 0 && q < 0) continue;
    either++;
    if (p < 0 || q < 0) continue;
    both++;
    score += 1 - Math.hypot((p >> 16) - (q >> 16), ((p >> 8) & 255) - ((q >> 8) & 255), (p & 255) - (q & 255)) / 442;
  }
  return either ? { iou: both / either, score: score / either } : { iou: 1, score: 1 };
}

export interface FileReport {
  name: string; amigaFrames: number; dosFrames: number; frames: number; sameBox: number; iou: number; minIou: number;
  best: number; score: number; nullScore: number; failed: number; otherBoxes: string[];
  /** frames whose drawn pixels span the same rectangle; frames whose mirroring axis (2 x offset + width) is the same */
  sameInk: number; sameAxis: number;
  /** for each Amiga frame the DOS frame most like it and how alike they are; and the same number's likeness */
  map: number[]; mapScore: number[]; ownScore: number[];
}

/** the rectangle the drawn pixels span */
function ink(p: Picture): string {
  let l = W, t = H, r = -1, b = -1;
  for (let i = 0; i < p.rgb.length; i++) {
    if (p.rgb[i]! < 0) continue;
    const x = i % W, y = Math.floor(i / W);
    l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
  }
  return `${l - M},${t - M},${r - M},${b - M}`;
}

function main() {
  const c = copies();
  const pal = (JSON.parse(readFileSync('public/assets/mm3/amiga/engine/sheets.json', 'utf8')) as { palette: number[][] }).palette;
  const reports: FileReport[] = [], raws: string[] = [];
  for (const name of [...c.dos.keys()].filter(n => c.amiga.has(n) && PICTURE.test(n)).sort()) {
    const a = c.amiga.get(name)!, d = c.dos.get(name)!;
    if (name.endsWith('.raw')) {
      // no frames: one screen each; the Amiga's is five planes, the DOS one a byte a pixel
      let score = 0;
      if (a.length === 40000 && d.length === 64000) {
        for (let at = 0; at < 64000; at++) {
          let v = 0;
          for (let p = 0; p < 5; p++) if (a[p * 8000 + (at >> 3)]! & (0x80 >> (at & 7))) v |= 1 << p;
          const [r, g, b] = pal[v] as [number, number, number], [x, y, z] = c.dosPalette[d[at]!] as [number, number, number];
          score += 1 - Math.hypot(r - x, g - y, b - z) / 442;
        }
      }
      raws.push(`${name} ${a.length}/${d.length} ${(score / 64000).toFixed(3)}`);
      continue;
    }
    const na = u16(a, 0), nd = frameCount(d), n = Math.min(na, nd);
    const as: (Picture | null)[] = [], ds: Picture[] = [];
    for (let i = 0; i < na; i++) as.push(amigaFrame(a, i, c.amigaData, pal));
    for (let i = 0; i < nd; i++) ds.push(dosFrame(d, i, c.dosPalette));
    const r: FileReport = { name, amigaFrames: na, dosFrames: nd, frames: n, sameBox: 0, iou: 0, minIou: 1, best: 0, score: 0, nullScore: 0, failed: 0, otherBoxes: [], sameInk: 0, sameAxis: 0, map: [], mapScore: [], ownScore: [] };
    for (let i = 0; i < na; i++) {
      const x = as[i];
      const scores = x ? ds.map(y => alike(x, y).score) : [];
      const top = Math.max(...scores, -1);
      // the same number wins a tie
      r.map.push(x && (scores[i] ?? -1) >= top - 1e-9 ? i : scores.indexOf(top));
      r.mapScore.push(Number(top.toFixed(3)));
      r.ownScore.push(Number((scores[i] ?? 0).toFixed(3)));
    }
    let done = 0;
    for (let i = 0; i < n; i++) {
      const x = as[i], y = ds[i]!;
      if (!x) { r.failed++; continue; }
      done++;
      if (x.box.join() === y.box.join()) r.sameBox++;
      else r.otherBoxes.push(`${i}: ${x.box.join()} / ${y.box.join()}`);
      if (ink(x) === ink(y)) r.sameInk++;
      if (2 * x.box[0] + x.box[2] === 2 * y.box[0] + y.box[2]) r.sameAxis++;
      const own = alike(x, y);
      r.iou += own.iou;
      r.minIou = Math.min(r.minIou, own.iou);
      r.score += own.score;
      if (as.every(o => !o || alike(o, y).score <= own.score + 0.01)) r.best++;
      const other = as[(i + 1) % na];
      r.nullScore += other ? alike(other, y).score : 0;
    }
    if (done) { r.iou /= done; r.score /= done; r.nullScore /= done; }
    reports.push(r);
  }
  mkdirSync('build/mm3-dos', { recursive: true });
  writeFileSync('build/mm3-dos/compare.json', JSON.stringify({ reports, raws }, null, 1));
  const sum = (f: (r: FileReport) => number) => reports.reduce((t, r) => t + f(r), 0);
  console.log(`${reports.length} sprite files; same frame count ${reports.filter(r => r.amigaFrames === r.dosFrames).length}; every box equal ${reports.filter(r => r.amigaFrames === r.dosFrames && r.sameBox === r.frames).length}`);
  console.log(`frames compared ${sum(r => r.frames - r.failed)} (no verdict ${sum(r => r.failed)}); same box ${sum(r => r.sameBox)}; own index the best match ${sum(r => r.best)}`);
  console.log(`drawn pixels span the same rectangle ${sum(r => r.sameInk)}; same mirroring axis ${sum(r => r.sameAxis)}`);
  console.log('by extension: files, frames, same box, own best, mean silhouette IoU, score own / next frame');
  for (const ext of ['vga', 'mon', 'pic', 'fac', 'icn', 'out', 'til', 'brd', 'sky']) {
    const of = reports.filter(r => r.name.endsWith(`.${ext}`)), t = (f: (r: FileReport) => number) => of.reduce((s, r) => s + f(r), 0);
    const w = (f: (r: FileReport) => number) => (t(r => f(r) * (r.frames - r.failed)) / t(r => r.frames - r.failed)).toFixed(3);
    console.log(` ${ext} ${of.length} ${t(r => r.frames - r.failed)} ${t(r => r.sameBox)} ${t(r => r.best)} ${w(r => r.iou)} ${w(r => r.score)} / ${w(r => r.nullScore)}`);
  }
  console.log('other frame counts:', reports.filter(r => r.amigaFrames !== r.dosFrames).map(r => `${r.name} ${r.amigaFrames}/${r.dosFrames}`).join(', '));
  console.log('boxes differ:', reports.filter(r => r.sameBox < r.frames - r.failed).map(r => `${r.name} ${r.frames - r.failed - r.sameBox}/${r.frames}`).join(', '));
  console.log('silhouette below 0.9:', reports.filter(r => r.iou < 0.9).map(r => `${r.name} ${r.iou.toFixed(2)}`).join(', '));
  console.log('order doubtful (own index best in under 80%):', reports.filter(r => r.best < 0.8 * (r.frames - r.failed)).map(r => `${r.name} ${r.best}/${r.frames} iou ${r.iou.toFixed(2)}`).join(', '));
  console.log('mirroring axis differs:', reports.filter(r => r.sameAxis < r.frames - r.failed).map(r => `${r.name} ${r.frames - r.failed - r.sameAxis}/${r.frames}`).join(', '));
  const mons = reports.filter(r => r.name.endsWith('.mon') && r.amigaFrames === 6 && r.dosFrames === 12);
  console.log(`monsters with 6 Amiga and 12 DOS frames: ${mons.length}; most alike DOS frame for each Amiga frame number:`);
  for (let i = 0; i < 6; i++) {
    const count = new Map<number, number>();
    for (const r of mons) count.set(r.map[i]!, (count.get(r.map[i]!) ?? 0) + 1);
    const mean = (f: (r: FileReport) => number) => (mons.reduce((t, r) => t + f(r), 0) / mons.length).toFixed(3);
    console.log(` ${i}: ${[...count].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}x${v}`).join(' ')}  likeness best ${mean(r => r.mapScore[i]!)}, same number ${mean(r => r.ownScore[i]!)}`);
  }
  console.log('raw screens (name, sizes, colour score):', raws.join('; '));
  console.log('only Amiga:', [...c.amiga.keys()].filter(k => !c.dos.has(k)).join(' '));
}

if (process.argv[1]?.endsWith('/compare.ts')) main();
