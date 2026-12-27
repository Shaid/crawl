/**
 * The program's window printer `R+0x3BC` and window frame `R+0x15FC`, as lists of drawing requests. All codes of the
 * printer are ported: 1, 2 fonts; 3 with b, c, d, k, l, m, q, r; 4 wipe a field; 5 draw list; 8 rub out; 9 tab; 10 new
 * line; 11 line position; 12 colour; 13 clear and home; words, spaces and the full window.
 * Equal to the program on made-up text, widths and windows (`rules_oracle/rules26.py`, `rules28.py`).
 */
export interface PrintFont { height: number; baseline: number; width(s: string): number }
export interface PrintWindow { x: number; y: number; w: number; h: number; pen: number }
export type Run = [x: number, y: number, font: 1 | 2, pen: number, text: string];

/** a window's record as the printer keeps it between prints */
export interface Win extends PrintWindow {
  bpen: number;
  /** -4: code 13 does not redraw the frame; other values decide what closing does */
  style: number;
  /** where the current line starts, its baseline, and where the last run ended */
  margin: number; ty: number; tx: number;
  /** 0 left, 1 centred, 2 right */
  mode: number;
  font: 1 | 2;
}

export type Op =
  | ['text', number, number, 1 | 2, number, string]
  /** corners inclusive */
  | ['fill', number, number, number, number, number]
  | ['frame', number, number, number, number]
  /** a draw list by its handle, moved by (dx, dy) */
  | ['list', number, number, number]
  /** the view darkened with pattern 1..4 */
  | ['dim', number];

export interface PrintContext {
  fonts: Record<1 | 2, PrintFont>;
  /** how many windows are open: 0 writes on the screen itself, without the 8 pixel inset */
  index: number;
  /** `A4-0x35A2`: lines two rows closer */
  tight: boolean;
  /** the rectangle code 3 `d` writes into (the data segment's first region) */
  region: [x: number, y: number, w: number, h: number];
}

export function newWindow(x: number, y: number, w: number, h: number, pen: number, style: number, baseline: number, bpen = 17): Win {
  return { x, y, w, h, pen: pen < 1 ? 1 : pen, bpen, style, margin: x + 8, tx: x + 8, ty: y + 8 + baseline, mode: 0, font: 1 };
}

const atoi = (s: string) => { const n = parseInt(s, 10); return Number.isNaN(n) ? 0 : n; };

export function print(text: string, win: Win, c: PrintContext, out: Op[] = []): Op[] {
  const code = (i: number) => text.charCodeAt(i) || 0;
  const printable = (ch: number) => ch >= 0x20 && ch <= 0x7f;
  let pen = win.pen, cpx = win.tx, cpy = win.ty, free = 0, kept: [number, number, number, number] | null = null;
  const inset = () => (c.index !== 0 && !free ? 8 : 0);
  const face = () => c.fonts[win.font];
  const draw = (s: string, colour = pen) => {
    if (!s) return;
    out.push(['text', cpx, cpy, win.font, colour, s]);
    cpx += face().width(s);
  };
  /** `R+0x11CC`: down a row and a pixel (two rows less while the flag is set), not once the window is full */
  const newLine = () => {
    const low = cpy + face().height;
    if (win.mode === 0) win.margin = win.x + 8;
    if (win.y + win.h - 9 > low) win.ty += face().height + 1 - (c.tight ? 2 : 0);
    cpx = win.margin; cpy = win.ty;
  };
  const limit = () => {
    const from = win.margin - win.x - 5, to = win.w - (win.margin - win.x) - 5;
    return win.mode === 1 ? 2 * Math.min(from, to) : win.mode === 2 ? from : to;
  };

  let i = 0;
  while (code(i)) {
    const ch = code(i);
    if (ch === 1 || ch === 2) { win.font = ch; i++; }
    else if (ch === 3) {
      const what = text[++i] ?? '';
      if (what === 'b' || what === 'k' || what === 'q') free++;
      else if (what === 'c') { win.mode = 1; win.margin = win.tx = win.x + Math.trunc(win.w / 2); }
      else if (what === 'd') {
        free++;
        if (!kept) { kept = [win.x, win.y, win.w, win.h]; [win.x, win.y, win.w, win.h] = c.region; }
      } else if (what === 'l') win.mode = 0;
      else if (what === 'r') win.mode = 2;
      else if (what === 'm') {
        const n = code(++i) - 0x30;
        if (n >= 1 && n <= 4) out.push(['dim', n]);
        // `0` (nothing) and `4` (solid) leave the pen they had taken; the patterns give it back
        if (n === 0 || n === 4) pen = 2;
      }
      i++;
    } else if (ch === 4) {
      const n = atoi(text.slice(i + 1, i + 4));
      i += 4;
      const top = cpy - face().baseline, low = top + face().height - 1;
      if (win.mode === 0) out.push(['fill', cpx, top, cpx + n, low, win.bpen]);
      else if (win.mode === 2) out.push(['fill', cpx - n, top, cpx, low, win.bpen]);
      pen = win.pen;
    } else if (ch === 5) {
      const handle = parseInt(text.slice(i + 1, i + 9), 16) || 0;
      i += 9;
      out.push(['list', handle, free ? 0 : win.x + (c.index ? 8 : 0), free ? 0 : win.y + (c.index ? 8 : 0)]);
    } else if (ch === 8) {
      const glyph = text[i + 1] ?? '';
      i += 2;
      if (glyph === ' ') cpx += 4;
      else {
        const w = face().width(glyph);
        cpx -= w;
        draw(glyph, win.bpen);
        cpx -= w;
      }
      win.tx = win.margin = cpx;
    } else if (ch === 9) {
      const n = atoi(text.slice(i + 1, i + 4));
      i += 4;
      if (win.w < n) continue;
      win.margin = win.tx = n === 0 && win.mode === 1 ? win.x + Math.trunc(win.w / 2) : win.x + inset() + n;
      cpx = win.margin; cpy = win.ty;
    } else if (ch === 10) { newLine(); i++; }
    else if (ch === 11) {
      const n = atoi(text.slice(i + 1, i + 4));
      i += 4;
      if (win.h < n) continue;
      win.ty = win.y + inset() + n + face().baseline;
      cpx = win.margin; cpy = win.ty;
    } else if (ch === 13) {
      if (win.style !== -4) out.push(['frame', win.x, win.y, win.w, win.h]);
      win.tx = win.x + inset();
      win.ty = win.y + inset() + face().baseline;
      i++;
    } else if (ch !== 12 && !printable(ch)) i++;
    else {
      let stuck = false;
      for (let first = true; printable(code(i)) || code(i) === 12; first = false) {
        while (code(i) === 32) i++;
        if (!first) newLine();
        const parts: (string | number)[] = [];
        let width = 0;
        for (;;) {
          if (code(i) === 12) {
            if (text[i + 1] === 'd') { parts.push(win.pen & 0xff); i += 2; }
            else { parts.push(atoi(text.slice(i + 1, i + 3)) & 0xff || 1); i += 3; }
          }
          const from = i;
          while (code(i) > 32 && code(i) <= 0x7f) i++;
          const word = text.slice(from, i), w = face().width(word);
          if (width + w > limit()) {
            // a first word that does not fit goes to the next line, where a left margin is set anew
            // ours: one that does not fit there either is written anyway (the program would feed lines for ever)
            const empty = !parts.some(p => typeof p === 'string' && p);
            if (!empty || !stuck) { stuck = empty; i = from; break; }
          }
          stuck = false;
          width += w;
          parts.push(word);
          if (code(i) === 32 && width + 3 <= limit()) { parts.push(' '); i++; width += 4; continue; }
          if (code(i) !== 12) break;
        }
        // one space at the end of the line is dropped, also one that stands before a last colour change
        const solid = parts.filter(p => p !== '');
        if (solid[solid.length - 1] === ' ') solid.pop();
        else if (typeof solid[solid.length - 1] === 'number' && solid[solid.length - 2] === ' ') solid.splice(solid.length - 2, 1);
        const words = solid.filter((p): p is string => typeof p === 'string').join('');
        const length = face().width(words);
        cpx = win.mode === 0 ? win.margin : win.margin - (win.mode === 2 ? length : Math.trunc(length / 2));
        cpy = win.ty;
        let run = '';
        for (const p of solid) {
          if (typeof p === 'number') { draw(run); run = ''; pen = p; }
          else run += p;
        }
        draw(run);
        win.tx = cpx; win.ty = cpy;
      }
    }
  }
  if (kept) [win.x, win.y, win.w, win.h] = kept;
  return out;
}

/** `R+0x15FC`: the eight kinds of edge tile (16 x 8, `scroll.dat`) and the pen 17 inside */
export function frameOps(x: number, y: number, w: number, h: number): ({ tile: number; x: number; y: number } | { fill: [number, number, number, number, number] })[] {
  const out: ReturnType<typeof frameOps> = [];
  const tile = (n: number, tx: number, ty: number) => out.push({ tile: n, x: tx, y: ty });
  const across = Math.trunc((w - 9) / 8), down = Math.trunc((h - 9) / 8);
  tile(0, x, y);
  for (let i = 0; i < across; i++) tile(4 + (i % 4), x + 8 + 8 * i, y);
  tile(1, x + w - 9, y);
  for (let i = 0; i < down; i++) { tile(16 + (i % 4), x, y + 8 + 8 * i); tile(8 + (i % 4), x + w - 9, y + 8 + 8 * i); }
  tile(3, x, y + h - 9);
  for (let i = 0; i < across; i++) tile(12 + (i % 4), x + 8 + 8 * i, y + h - 9);
  tile(2, x + w - 9, y + h - 9);
  out.push({ fill: [x + 8, y + 8, x + w - 10, y + h - 10, 17] });
  return out;
}

/** the text runs of one print into a fresh window (the ending film's captions and pages) */
export function printWindow(text: string, at: PrintWindow, fonts: Record<1 | 2, PrintFont>, start: 1 | 2, tight: boolean): Run[] {
  const win = newWindow(at.x, at.y, at.w, at.h, at.pen, -4, fonts[start].baseline);
  win.font = start;
  return print(text, win, { fonts, index: 1, tight, region: [at.x, at.y, at.w, at.h] })
    .flatMap((o): Run[] => (o[0] === 'text' ? [[o[1], o[2], o[3], o[4], o[5]]] : []));
}
