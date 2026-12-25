/**
 * The ending (`program 8`, routine at code +0x1217E): six pages, each a
 * `BigPic.tlb` picture put onto the screen and four lines below it. The pages
 * are read out of the user's executable: the routine is a straight run of
 * calls, and only their constant arguments are taken, in order. Nothing is run.
 */
import { hunkData } from './export-view.ts';

export interface EndingPage {
  /** `BigPic.tlb` block */
  picture: number;
  /** the cell of its top left corner; it goes over what is already there */
  col: number;
  row: number;
  lines: string[];
}
export interface Ending {
  /** 32 colours, A4-0x72B4 */
  palette: number[][];
  pages: EndingPage[];
}

const START = 0x1217e, END = 0x12642;
/** entries of the A4 jump table: load a picture, draw it, print a line, wait */
const LOAD = 0x7cf8, DRAW = 0x7cda, PRINT = 0x7c9e, WAIT = 0x7c5c;
const PALETTE = 0x7ffe - 0x72b4;

export function readEnding(exe: Uint8Array): Ending {
  const [code, data] = hunkData(exe);
  const word = (o: number) => (code[o] << 8) | code[o + 1];
  const signed = (o: number) => (word(o) << 16) >> 16;
  const string = (at: number) => {
    let s = '';
    for (let o = at; o < code.length && code[o]; o++) s += String.fromCharCode(code[o]);
    return s;
  };
  const pages: EndingPage[] = [];
  let page: EndingPage = { picture: 0, col: 0, row: 0, lines: [] };
  let args: (number | string)[] = [];
  for (let o = START; o < END;) {
    const op = word(o);
    if (op === 0x487a) { args.push(string(o + 2 + signed(o + 2))); o += 4; } else if (op === 0x3f3c) { args.push(word(o + 2)); o += 4; } else if (op === 0x1f3c) { args.push(word(o + 2) & 0xff); o += 4; } else if (op === 0x4267) { args.push(0); o += 2; } else if (op === 0x4eac) {
      const to = -signed(o + 2);
      if (to === LOAD) page.picture = args[args.length - 2] as number;
      else if (to === DRAW) [page.row, page.col] = args.slice(-2) as number[];
      else if (to === PRINT) page.lines.push(args[args.length - 4] as string);
      else if (to === WAIT) {
        pages.push(page);
        page = { picture: 0, col: 0, row: 0, lines: [] };
      }
      args = [];
      o += 4;
    } else o += 2;
  }
  if (pages.length !== 6 || pages.some((p) => !p.picture || p.lines.length !== 4)) throw new Error('GateWay: the ending is not where it was');
  const palette = Array.from({ length: 32 }, (_, i) => [0, 1, 2].map((c) => Math.min(15, (data[PALETTE + 3 * i + c] + 8) >> 4) * 17));
  return { palette, pages };
}
