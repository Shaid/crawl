/**
 * Which DOS frame stands for each Amiga frame, worked out from the two copies' own pictures (no table of ours). Pure;
 * run offline by `translate.ts`.
 *
 * What the files show (compare.ts): most have the same frames under the same numbers. Monsters often have twice as many
 * on DOS, the Amiga keeping every second one. The Amiga stores some wall pieces already mirrored and one pillar frame
 * as two halves, and outdoors it stores the far sizes of scenery that the DOS driver shrinks as it draws.
 */
import { amigaBitmap, amigaForm, amigaFrames, columns, dosBitmap, type Bitmap } from './bitmaps.ts';
import { frameCount, type Patterns } from './paint.ts';

/**
 * `f` DOS frame, `m` 1 = draw it mirrored (on top of the item's own), `s` shrink levels added, `half` = only the Amiga's
 * columns, `p` = which of the DOS files the frame stands in, where the DOS game has one picture's frames in several
 */
export interface Stand { f: number; m?: 1; s?: number; half?: 1; p?: number }
/** per file: one entry per Amiga frame; null = the file's pictures have nothing in common, keep the Amiga's */
export type FrameMap = Record<string, Stand[] | null>;

export interface Palettes { amiga: number[][]; dos: number[][] }

/** 0..1: silhouette overlap and colour closeness at the same place, half each */
export function likeness(a: Bitmap, d: Bitmap, pal: Palettes): { score: number; overlap: number } {
  const left = Math.min(a.x, d.x), top = Math.min(a.y, d.y), right = Math.max(a.x + a.w, d.x + d.w), bottom = Math.max(a.y + a.h, d.y + d.h);
  const at = (b: Bitmap, x: number, y: number) => (x < b.x || y < b.y || x >= b.x + b.w || y >= b.y + b.h ? -1 : b.pix[(y - b.y) * b.w + x - b.x]!);
  let both = 0, either = 0, colour = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const p = at(a, x, y), q = at(d, x, y);
      if (p < 0 && q < 0) continue;
      either++;
      if (p < 0 || q < 0) continue;
      both++;
      const u = pal.amiga[p]!, v = pal.dos[q]!;
      colour += 1 - Math.hypot(u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!) / 442;
    }
  }
  return either ? { score: (both + colour) / (2 * either), overlap: both / either } : { score: 1, overlap: 1 };
}

/**
 * Where the composer puts the DOS picture. Drawn plain and full size it keeps the engine's draw point, as the DOS game's
 * own composer does for the same places; mirrored (the two files set the axis elsewhere) or shrunk (the sizes differ) it
 * is centred on the Amiga picture's bottom line instead.
 */
export function aligned(a: Bitmap, d: Bitmap, moved: boolean): Bitmap {
  return !moved ? d : { ...d, x: d.x + Math.round(a.x + a.w / 2 - (d.x + d.w / 2)), y: d.y + a.y + a.h - (d.y + d.h) };
}

/** how far apart two sizes are, as a share of the second */
const off = (d: Bitmap, a: Bitmap) => Math.max(Math.abs(d.w - a.w) / a.w, Math.abs(d.h - a.h) / a.h);

/** the usual number is kept unless another candidate is this much closer */
const PREFER = 0.03;
/** below this nothing is taken for "the same picture" */
const SAME = 0.6;
/** a file none of whose frames overlaps the DOS one by this much, at any number, holds something else */
const NOTHING = 0.15;

export function matchFile(name: string, amiga: Uint8Array, dos: Uint8Array | readonly Uint8Array[], tables: Uint8Array, patterns: Patterns, pal: Palettes): Stand[] | null {
  // several DOS files under one Amiga name (`guild1.out`, `guild2.out`): their frames are numbered through here
  const parts = dos instanceof Uint8Array ? [dos] : dos;
  const all = parts.flatMap((sheet, p) => Array.from({ length: frameCount(sheet) }, (_, f) => ({ sheet, p, f })));
  const na = amigaFrames(amiga), nd = all.length;
  const drawn = new Map<number, Bitmap>();
  const get = (f: number, m: number, s: number) => {
    const k = f * 8 + m + 2 * s;
    let b = drawn.get(k);
    if (!b) drawn.set(k, b = dosBitmap(all[f]!.sheet, all[f]!.f, m | (s << 8), patterns));
    return b;
  };
  let overlapMost = 0;
  const out: Stand[] = [];
  for (let i = 0; i < na; i++) {
    const form = amigaForm(amiga, i);
    const a = form === null ? null : amigaBitmap(amiga, i, form, tables);
    const usual = name.endsWith('.mon') && nd > na && 2 * i < nd ? 2 * i : i % nd;
    if (!a || !a.w) { out.push({ f: usual }); continue; }
    const score = (stand: Stand) => {
      let d = get(stand.f, stand.m ?? 0, stand.s ?? 0);
      // a half stays where it is; everything else is placed as the composer will place it
      d = stand.half ? columns(d, a.x, a.x + a.w - 1) : aligned(a, d, Boolean(stand.m || stand.s));
      const l = likeness(a, d, pal);
      overlapMost = Math.max(overlapMost, l.overlap);
      return l.score;
    };
    const first = score({ f: usual });
    let best: Stand = { f: usual }, top = first, fitted = false;
    const wall = /wl\d\.vga$/.test(name), monster = name.endsWith('.mon'), sizes = !wall && !monster && na > nd;
    if (parts.length > 1) {
      // the backdrop is most of every frame, so the closest one wins, however little it wins by
      for (let f = 0; f < nd; f++) {
        const v = score({ f });
        if (v > top + 1e-9) { best = { f }; top = v; }
      }
      out.push(best);
      continue;
    }
    // the usual one is near enough to the best there can be, or nothing about the file says it could be another
    if (first < 0.9 && (wall || monster || sizes)) {
      // a far size stored ready-made: only a DOS picture shrunk to about that size stands for it
      let near = 0.25;
      if (sizes) {
        let least = Infinity;
        for (let f = 0; f < nd; f++) for (const s of [0, 1, 2, 3]) least = Math.min(least, off(get(f, 0, s), a));
        near = Math.max(near, least + 0.1);
      }
      for (let f = 0; f < nd; f++) {
        for (const s of sizes ? [0, 1, 2, 3] : [0]) {
          for (const m of [0, 1] as const) {
            const full = get(f, m, s);
            if (sizes && off(full, a) > near) continue;
            const tries: Stand[] = [{ f, ...(m ? { m } : {}), ...(s ? { s } : {}) }];
            if (wall && full.w > 2 * a.w) tries.push({ ...tries[0]!, half: 1 });
            for (const t of tries) {
              const v = score(t);
              if (sizes && !fitted && i >= nd) { best = t; top = v; fitted = true; }
              else if (v > top + 1e-9) { best = t; top = v; }
            }
          }
        }
      }
    }
    out.push(fitted || (top >= SAME && top > first + PREFER) ? best : { f: usual });
  }
  if (overlapMost < NOTHING) return null;
  return out.map(s => (all[s.f]!.p ? { ...s, f: all[s.f]!.f, p: all[s.f]!.p } : { ...s, f: all[s.f]!.f }));
}
