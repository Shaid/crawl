/**
 * The program's windows that stand on the play screen: what the engine keeps of them (place, raw text with the program's
 * codes, the draw lists the text names) and how they are painted (`../printer.ts`, `../window.ts`). Their words and
 * numbers come from the user's files; nothing here is state the rules read.
 */
import { g, type Mem } from '../rules-mem.ts';
import { newWindow, print, type Op, type PrintFont, type Win } from '../printer.ts';
import { paintFrame, paintOps, type PaintSet } from '../window.ts';
import { paintCell, prepare } from '../paint.ts';
import { codeHunks } from '../sound/tables.ts';
import { textWidth, type Font } from './font.ts';

export interface ListItem {
  sheet: string; x: number; y: number; flags: number; frame: number;
  /** a picture that moves: its frames, one a beat of the view's clock (shown only), and a sound heard at some of them */
  cycle?: { frames: number[]; sound?: { n: number; at: number[] } };
}
export interface Box {
  x: number; y: number; w: number; h: number; pen: number; style: number; frame: boolean;
  /** what has been printed into it, oldest first */
  texts: string[];
  /** the texts after the first are printed one by one, this many milliseconds apart: shown only, a key ends it */
  reveal?: number | undefined;
  /** the draw lists those texts name, by handle */
  lists?: Record<number, ListItem[]>;
  /** pictures painted on the screen after the texts, at their own places */
  after?: ListItem[];
}

/** places in the overlays of the format strings the program composes these windows from */
export const FORMAT = {
  events: 4, again: 0xb594, sign: 0xb598, sign2: 0xb5ad, sign3: 0xb5be, arrive: 0xb5cf,
  answer: 0x13c26, buttons: 0x13d3d,
  speaker: 5, talk: 0x25ea, talkButtons: 0x2611,
} as const;

export function overlayString(exe: Uint8Array, overlay: number, at: number): string {
  const b = codeHunks(exe).overlays[overlay]!;
  let s = '';
  for (let i = at; b[i]; i++) s += String.fromCharCode(b[i]!);
  return s;
}

/** the program's `sprintf` for the conversions these strings use (`%s`, `%8x`, `%u`, `%d`) */
export function format(text: string, args: readonly (string | number)[]): string {
  let n = 0;
  return text.replace(/%(\d*)([sxud])/g, (_, width: string, kind: string) => {
    const a = args[n++] ?? '';
    const s = kind === 'x' ? Number(a).toString(16) : String(a);
    return s.padStart(Number(width || 0));
  });
}

/**
 * A draw list of the data segment as items: `0xFFFF` and a sheet, then items of x, y, flags, frame. The sheet longs are
 * addresses the program writes; `sheets` names them in the order they stand, `at` overrides an item's place.
 */
export function readList(m: Mem, list: number, sheets: readonly string[], place: (item: number) => Partial<ListItem> = () => ({}), most = 16): ListItem[] {
  const out: ListItem[] = [];
  const word = (o: number) => m.r16(g(list) + o);
  let o = 0, header = 0, sheet = '';
  while (out.length < most) {
    if (word(o) === 0xffff) {
      if (word(o + 2) === 0 && word(o + 4) === 0 && header >= sheets.length) break;
      sheet = sheets[header++] ?? '';
      o += 6;
      if (!sheet) break;
      continue;
    }
    out.push({ sheet, x: (word(o) << 16) >> 16, y: (word(o + 2) << 16) >> 16, flags: word(o + 4), frame: word(o + 6), ...place(out.length) });
    o += 8;
  }
  return out;
}

// ── painting ────────────────────────────────────────────────────────────────────

export interface BoxArt {
  fonts: Record<1 | 2, Font>;
  border: Uint8Array;
  files: (name: string) => Uint8Array | null;
  /** the painter's size tables */
  tables: Uint8Array;
  exe: Uint8Array;
  /** the data segment as loaded: the printer's region table and area patterns */
  data: Uint8Array;
  /** another copy's picture for a list item, painted instead of ours (the shell's DOS art); absent = the files above */
  picture?: (screen: Uint8Array, item: ListItem) => void;
  /** the view's clock for moving pictures; absent = their first frame */
  beat?: number;
}

export function paintSet(art: BoxArt): Omit<PaintSet, 'list'> & { region: [number, number, number, number]; print: Record<1 | 2, PrintFont> } {
  const at = (disp: number) => 0x7ffe + disp;
  const word = (disp: number) => ((art.data[at(disp)]! << 8) | art.data[at(disp) + 1]!);
  const face = (f: Font): PrintFont => ({ height: f.ysize, baseline: f.baseline, width: s => textWidth(f, s) });
  // the darkened rectangle stands in the printer's own instructions (`R+0x13A8`: the two corners as immediates)
  const root = codeHunks(art.exe).root;
  const imm = (o: number) => ((root[o]! << 8) | root[o + 1]!);
  return {
    fonts: art.fonts, border: art.border,
    patterns: [-0x76f6, -0x76ee, -0x76e6].map(d => art.data.subarray(at(d), at(d) + 8)),
    view: [root[0x1405] ?? 0, root[0x1403] ?? 0, imm(0x1400), imm(0x13fa)],
    // the first region: x, y, w, h in four tables
    region: [word(-0x7716), word(-0x770e), word(-0x76fe), word(-0x7706)],
    print: { 1: face(art.fonts[1]), 2: face(art.fonts[2]) },
  };
}

/** paint a draw list with every item moved by (dx, dy) */
function paintItems(screen: Uint8Array, art: BoxArt, items: readonly ListItem[], dx: number, dy: number) {
  for (const item of items) {
    const c = item.cycle?.frames, i = c?.length ? { ...item, frame: c[(art.beat ?? 0) % c.length]! } : item;
    if (art.picture) { art.picture(screen, { ...i, x: i.x + dx, y: i.y + dy }); continue; }
    const bytes = art.files(i.sheet);
    const cell = bytes && prepare(bytes, i.frame, i.flags, art.tables);
    if (cell) paintCell(screen, cell, i.x + dx, i.y + dy, i.flags);
  }
}

/** one print of `text` into `win` (window number `index`), painted */
function printInto(screen: Uint8Array, art: BoxArt, set: ReturnType<typeof paintSet>, win: Win, index: number, text: string, lists: Box['lists']) {
  const out: Op[] = print(text, win, { fonts: set.print, index, tight: false, region: set.region });
  paintOps(screen, out, { ...set, list: (handle, dx, dy) => paintItems(screen, art, lists?.[handle] ?? [], dx, dy) });
}

export function paintBoxes(screen: Uint8Array, art: BoxArt, boxes: readonly Box[]) {
  const set = paintSet(art);
  boxes.forEach((box, i) => {
    const win = newWindow(box.x, box.y, box.w, box.h, box.pen, box.style, set.print[1].baseline);
    if (box.frame) paintFrame(screen, art.border, box.x, box.y, box.w, box.h);
    for (const text of box.texts) printInto(screen, art, set, win, i + 1, text, box.lists);
    if (box.after) paintItems(screen, art, box.after, 0, 0);
  });
}

/** prints and sprites on the screen itself, in order: window 0 keeps its place and font from one print to the next */
export function paintPage(screen: Uint8Array, art: BoxArt, draws: readonly (['p', string, NonNullable<Box['lists']>] | ['s', string, number, number, number])[]) {
  const set = paintSet(art);
  const win = newWindow(0, 0, 320, 200, 1, -4, set.print[1].baseline);
  for (const d of draws) {
    if (d[0] === 'p') printInto(screen, art, set, win, 0, d[1], d[2]);
    else paintItems(screen, art, [{ sheet: d[1], frame: d[2], x: d[3], y: d[4], flags: 0 }], 0, 0);
  }
}

/** items of a list, painted as they are */
export const paintList = (screen: Uint8Array, art: BoxArt, items: readonly ListItem[]) => paintItems(screen, art, items, 0, 0);

/** text printed on the screen itself (window 0): a sign over the view */
export function paintScreenText(screen: Uint8Array, art: BoxArt, text: string, lists: Box['lists']) {
  const set = paintSet(art);
  const win = newWindow(0, 0, 320, 200, 1, -4, set.print[1].baseline);
  printInto(screen, art, set, win, 0, text, lists);
}
