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
/** `key`: colour 0 lets what is under it show; `fade`: it comes in by the program's dissolve */
export interface Blit { file: string; sx: number; sy: number; x: number; y: number; w: number; h: number; key?: boolean; fade?: boolean }
/** what those calls leave on the screen, in the order to draw it: the pages between are followed through */
export function pictureBlits(ds: Uint8Array, calls: PictureCall[], name: string): Blit[] {
  const frame = String.fromCharCode(...ds.subarray(FRAME.name, ds.indexOf(0, FRAME.name)));
  let spare = name;                                               // what is still there when nothing is loaded
  const pages = new Map<number, Blit[]>();
  for (const c of calls) {
    if (c[0] === 'load') { spare = c[1] === 'frame' ? frame : name; continue; }
    const [op, sx, sy, x, y, w, h, src, to] = c;
    const u = op === 'copy' ? 8 : 1, fade = op === 'dissolve' ? { fade: true } : {};
    const moved = src === 2 ? [{ file: spare, sx: sx * u, sy, x: x * u, y, w: w * u, h, ...fade }] : pages.get(src) ?? [];
    pages.set(to, [...(pages.get(to) ?? []), ...moved]);
  }
  return pages.get(0) ?? [];
}

/** the conversation's text window (window 9 of the table at DS:1CFC) in the small font: pixels, characters a line */
export const TALK = { x: 8, y: 125, pitch: 6, cols: 50 } as const;
/** the lines a text takes there */
export function talkRows(text: string): string[] {
  const rows = [''];
  for (const w of text.replace(/\n/g, ' \n ').split(/[ \t\r]+/).filter(Boolean)) {
    if (w === '\n') { if (rows.at(-1)) rows.push(''); continue; }
    if (`${rows.at(-1)} ${w}`.length > TALK.cols && rows.at(-1)) rows.push(w);
    else rows[rows.length - 1] = `${rows.at(-1)} ${w}`.trim();
  }
  if (rows.length > 1 && !rows.at(-1)) rows.pop();
  return rows;
}

/** ticks a dissolve takes here: the program's (at 0x6E080) draws as fast as the machine can, so this is a choice */
export const DISSOLVE = 6;
/** the order it draws in, as a share of its whole, for each pixel of a `w` by `h` piece: columns and rows shuffled,
 * then `h` passes, each taking one pixel of every column, a row further on in the next column. The shuffles are ours */
export function dissolveOrder(w: number, h: number): Float32Array {
  let seed = 1;
  const shuffled = (n: number) => {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 0x343fd) + 0x269ec3) >>> 0;
      const j = (seed >>> 16) % n;
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  const cols = shuffled(w), rows = shuffled(h), out = new Float32Array(w * h);
  for (let pass = 0; pass < h; pass++) for (let x = 0; x < w; x++) out[rows[(x + pass) % h]! * w + cols[x]!] = pass / h;
  return out;
}
