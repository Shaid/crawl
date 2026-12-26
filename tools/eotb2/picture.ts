/**
 * The pictures a script shows in a conversation (instruction 0xE3 with 0xD3), ported from `START.EXE` 0x6D5DE and
 * compared with it under Unicorn through the drawing calls (`rules_oracle/picture.py`). Pictures are the user's `.CPS`
 * files, drawn in the level's colours.
 */
/** the frame file the program names at DS:1646, and where its table of the two places stands */
export const FRAME = { name: 0x1646, table: 0x14b7 } as const;

/** `load`: a file into the spare page; `copy`: as the program's region copy (columns of 8 pixels across); `dissolve`: the
 * same with a fade, in pixels throughout. Both end in source page, destination page */
export type PictureCall = ['load', 'frame' | 'picture'] | ['copy' | 'dissolve', number, number, number, number, number, number, number, number];
export interface PictureArgs { place: number; x: number; y: number; flags: number }

/** the calls made to show `name` when `last` is the picture loaded in this conversation (null for none) */
export function pictureCalls(ds: Uint8Array, last: string | null, name: string, a: PictureArgs): PictureCall[] {
  const word = (k: number) => ds[FRAME.table + 2 * (2 * k + a.place)]! | (ds[FRAME.table + 2 * (2 * k + a.place) + 1]! << 8);
  const [w, h, dx, dy] = [word(0), word(1), word(2), word(3)];
  const dst = !(a.flags & 2) && a.place === 0 ? 6 : 0, out: PictureCall[] = [];
  const view = (src: number, to: number): PictureCall => ['copy', 0, 0, 0, 0, 23, 121, src, to];
  if (last !== name) {
    if (a.place === 0) {
      if (!(a.flags & 1)) {
        out.push(['load', 'frame'], view(2, dst));
        if (!dst) out.push(view(2, 6));
      } else if (dst) out.push(view(0, dst));
    }
    out.push(['load', 'picture']);
  }
  if (a.flags & 2) out.push(['dissolve', a.x * 8, a.y, dx * 8, dy, w * 8, h, 2, 0]);
  else out.push(['copy', a.x, a.y, dx, dy, w, h, 2, dst]);
  if (dst === 6) out.push(view(6, 0));
  return out;
}

/** a part of a picture on the screen: pixels */
export interface Blit { file: string; sx: number; sy: number; x: number; y: number; w: number; h: number }
/** what those calls leave on the screen, in the order to draw it: the pages between are followed through */
export function pictureBlits(ds: Uint8Array, calls: PictureCall[], name: string): Blit[] {
  const frame = String.fromCharCode(...ds.subarray(FRAME.name, ds.indexOf(0, FRAME.name)));
  let spare = name;                                               // what is still there when nothing is loaded
  const pages = new Map<number, Blit[]>();
  for (const c of calls) {
    if (c[0] === 'load') { spare = c[1] === 'frame' ? frame : name; continue; }
    const [op, sx, sy, x, y, w, h, src, to] = c;
    const u = op === 'copy' ? 8 : 1;
    const moved = src === 2 ? [{ file: spare, sx: sx * u, sy, x: x * u, y, w: w * u, h }] : pages.get(src) ?? [];
    pages.set(to, [...(pages.get(to) ?? []), ...moved]);
  }
  return pages.get(0) ?? [];
}
