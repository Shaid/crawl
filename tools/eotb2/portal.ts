/**
 * The animation a script calls up with instruction 0xE6 0xFE, ported from `START.EXE` 0x6DA5A: a doorway of light drawn
 * over the view from two of the user's pictures, frame by frame from the program's list at DS:1505. Its calls equal the
 * program's under Unicorn (`rules_oracle/portal.py`). The other long instruction, 0xE6 0xFF, is the program's check out
 * of the manual (0x695A1) and is not ported.
 */
import type { Blit } from './picture.ts';

/** data segment: the two pictures' names and the list of frames (pairs, ended by a byte of 0x80 or more) */
export const PORTAL = { shapes: 0x1667, frames: 0x166f, list: 0x1505 } as const;
/** `rect`: cut at (column of 8 pixels, line, columns, lines); `page` 2 is the spare page, 0 the screen */
export type PortalCall = (string | number | number[])[];

const name = (ds: Uint8Array, at: number) => String.fromCharCode(...ds.subarray(at, ds.indexOf(0, at)));

export function portalCalls(ds: Uint8Array): PortalCall[] {
  const out: PortalCall[] = [
    ['load', name(ds, PORTAL.shapes), 5, 3], ['load2', name(ds, PORTAL.frames), 0, 0, 5, 3, 2], ['sound', 0x21], ['sound', 0x13],
    ['keep', 3, 0, 18, 104], ['copy', 3, 0, 3, 0, 18, 104, 0, 2],
  ];
  const sides = (f: number, page: number) => out.push(
    ['draw', [15, 18 * f, 15, 18], 28, 9, page, 0], ['draw', [3 * f, 0, 3, 75], 34, 28, page, 0], ['draw', [3 * f, 80, 3, 75], 120, 28, page, 0]);
  const middle = (page: number) => out.push(['draw', [30, 0, 8, 77], 56, 27, page, 0]);
  sides(0, 2); middle(2);
  // the first sight dissolves in; the spare page gets the frames' picture back
  out.push(['dissolve', 24, 0, 24, 0, 144, 104, 2, 0], ['restore', 3, 0, 18, 104], ['wait', 30]);
  for (let p: number = PORTAL.list; ds[p]! < 0x80 && p < PORTAL.list + 0x200; p += 2) {
    const f = ds[p]!, piece = ds[p + 1]!, k = piece ? piece - 1 : 0;
    sides(f, 0);
    if (f === 1 && ds[p - 2] === 0) out.push(['sound', 0x18], ['sound', 0x56]);
    if (piece) out.push(['copy', (k % 5) * 8, Math.floor(k / 5) * 77, 7, 27, 8, 77, 2, 0]);
    else middle(0);
    if (k === 1) out.push(['sound', 0x1f]);
    if (k === 3 && f === 3) out.push(['sound', 0x5a]);
    out.push(['wait', 2]);
  }
  return out;
}

export interface PortalStep { blits: Blit[]; sounds: number[]; wait: number }
/** those calls as what the screen shows: each step draws over the one before and stands for its wait */
export function portalSteps(ds: Uint8Array): PortalStep[] {
  const shapes = name(ds, PORTAL.shapes), frames = name(ds, PORTAL.frames), out: PortalStep[] = [];
  let step: PortalStep = { blits: [], sounds: [], wait: 0 };
  for (const c of portalCalls(ds)) {
    if (c[0] === 'sound') step.sounds.push(c[1] as number);
    else if (c[0] === 'draw') {
      const [sx, sy, w, h] = c[1] as number[];
      // what is drawn on the spare page is what the dissolve brings in
      step.blits.push({ file: shapes, sx: sx! * 8, sy: sy!, w: w! * 8, h: h!, x: c[2] as number, y: c[3] as number, key: true, ...(c[4] === 2 ? { fade: true } : {}) });
    } else if (c[0] === 'copy' && c[7] === 2 && c[8] === 0) {
      const [, sx, sy, x, y, w, h] = c as number[];
      step.blits.push({ file: frames, sx: sx! * 8, sy: sy!, x: x! * 8, y: y!, w: w! * 8, h: h! });
    } else if (c[0] === 'wait') {
      step.wait = c[1] as number;
      out.push(step);
      step = { blits: [], sounds: [], wait: 0 };
    }
  }
  return out;
}
