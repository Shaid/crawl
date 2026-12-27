/**
 * The program's own pages of the inn's roster screen and of creation as the engine shows them: what `../roster-windows.ts`
 * composes, gathered into what stands on the screen, with the click places of the data segment. Shown, never read by a
 * rule.
 */
import { buttonRects, faceFile, type Rect } from '../frame.ts';
import { confirmOf, notice, shortNotice } from '../item-windows.ts';
import { HIT_KEY } from '../roster.ts';
import type { Draw, Lists, ScreenWords } from '../roster-windows.ts';
import { g, type Mem } from '../rules-mem.ts';
import { overlayString, type Box, type ListItem } from './boxes.ts';
import { dataStrings } from './data-hunk.ts';
import { askShown, itemWords, windowBox } from './item-boxes.ts';
import type { StatWords } from './statbox-text.ts';

export interface InnArea { rect: Rect; code: number }
/** what is painted on the screen itself, oldest first */
export type PageDraw = ['p', string, Lists] | ['s', string, number, number, number];
export interface InnPaper {
  /** a full-screen picture in place of the play screen */
  raw?: string | undefined;
  draws: PageDraw[];
  boxes: Box[];
  areas: InnArea[];
  /** `any`: a click or a key closes what is on top */
  prompt: 'ask' | 'any';
  /** the confirm asker's two buttons: yes, no */
  answers?: Rect[] | undefined;
  /** creation's dice while it waits for a key: the list's items (the first stands still) and the frames' sizes */
  dice?: { items: ListItem[]; wide: number[]; tall: number[] } | undefined;
}

export function screenWords(exe: Uint8Array, stat: StatWords): ScreenWords {
  const faces = Array.from({ length: 5 }, (_, i) => dataStrings(exe, [0x7ffe - 0x43fa + 4 * i])[0] ?? '');
  return {
    string: (overlay, at) => overlayString(exe, overlay, at),
    pointed: p => stat.names.get(p) ?? '',
    list: n => (typeof n === 'number' ? n & 0xffff : { S18: 0x18, S2c: 0x2c, esc: 0xe5c }[n]),
    face: place => faceFile(place, faces),
  };
}

/** the screen being put together; `paper()` is a copy of how it stands */
export class Sheet {
  raw: string | undefined;
  draws: PageDraw[] = [];
  boxes: Box[] = [];
  answers: Rect[] | undefined;
  private readonly m: Mem;
  private readonly exe: Uint8Array;
  constructor(m: Mem, exe: Uint8Array) { this.m = m; this.exe = exe; }

  emit = (d: Draw): void => {
    if (d[0] === 'w') {
      const [x, y, w, h, pen, , style, frame] = d[1] as number[];
      this.boxes.push({ x: x!, y: y!, w: w!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts: [d[2]], lists: d[3] });
    } else if (d[0] === 'p') {
      const top = this.boxes[this.boxes.length - 1];
      if (top) this.boxes[this.boxes.length - 1] = { ...top, texts: [...top.texts, d[1]], lists: { ...top.lists, ...d[2] } };
      else this.draws.push(d);
    } else if (d[0] === 's') this.draws.push(d);
    else if (d[0] === 'c') this.boxes.splice(Math.max(0, this.boxes.length - d[1]));
    else if (d[0] === 'raw') { this.raw = d[1]; this.draws = []; }
    else if (d[0] === 'box') this.boxes.push(windowBox(notice(itemWords(this.exe), d[1])));
    else {
      const shown = askShown(this.m, this.exe, confirmOf(itemWords(this.exe), d[1]));
      this.boxes.push(...shown.boxes);
      this.answers = shown.areas!.map(a => a.rect);
    }
  };
  /** the not-enough notice (`OV4+0xB6F8`), for too little gold to hire */
  short(): void { this.boxes.push(windowBox(shortNotice(itemWords(this.exe), 0, 0, 0))); }
  /** drop the window on top */
  close(): void { this.boxes.pop(); this.answers = undefined; }
  paper(areas: InnArea[], dice?: InnPaper['dice'], prompt: InnPaper['prompt'] = 'ask'): InnPaper {
    return { raw: this.raw, draws: this.draws.slice(), boxes: this.boxes.slice(), areas, prompt, ...(this.answers ? { answers: this.answers } : {}), ...(dice ? { dice } : {}) };
  }
}

const table = (m: Mem, x: number, y: number, w: number, h: number) => buttonRects(m, g(x), g(y), g(w), g(h));

/** the roster screen's places: the six buttons, the portraits on view and, over them, the question's Esc */
export function rosterAreas(m: Mem, rows: number, picking: 'pickDelete' | 'pickRemove' | 'list'): InnArea[] {
  const x = -0x3074, y = -0x305c, w = -0x3051, h = -0x3046;
  const at = (code: number, left = m.r16(g(x) + 2 * code)): InnArea => ({ rect: [left, m.r8(g(y) + code), m.r8(g(w) + code), m.r8(g(h) + code)], code });
  const out = [0, 1, 2, 3, 4, 5].map(code => at(code));
  for (let j = 0; j < rows; j++) out.push(at(7 + j, j & 1 ? 0x75 : 0x10));
  if (picking !== 'list') return [{ rect: [0xeb, picking === 'pickDelete' ? 0x78 : 0x54, 0x18, 0x14], code: 27 }, ...out.filter(a => a.code >= 7)];
  return out;
}

/** creation's places: the program's buttons and the lines of attributes, classes and alignments */
export function createAreas(m: Mem, stage: 'command' | 'swap'): InnArea[] {
  const lines = table(m, -0x2f72, -0x2f48, -0x2f34, -0x2f20).slice(0, stage === 'swap' ? 7 : 20).map((rect, i) => ({ rect, code: HIT_KEY + i + 1 }));
  if (stage === 'swap') {
    const esc = table(m, -0x2f8e, -0x2f82, -0x2f7d, -0x2f78)[0];
    return [{ rect: [0x85, 0x49, esc?.[2] ?? 0x18, esc?.[3] ?? 0x14], code: 27 }, ...lines];
  }
  return [...table(m, -0x2f8e, -0x2f82, -0x2f7d, -0x2f78).map((rect, code) => ({ rect, code })), ...lines];
}

/** the dice as they stand while creation waits */
export function diceShown(m: Mem): InnPaper['dice'] {
  const items: ListItem[] = [0, 1, 2, 3].map(i => {
    const at = g(-0x3a5a) + 6 + 8 * i, s = (v: number) => (v << 16) >> 16;
    return { sheet: 'dice.vga', x: s(m.r16(at)), y: s(m.r16(at + 2)), flags: m.r16(at + 4), frame: m.r16(at + 6) };
  });
  const sizes = (disp: number) => Array.from({ length: 7 }, (_, i) => m.r8(g(disp) + i));
  return { items, wide: sizes(-0x5663), tall: sizes(-0x565c) };
}
