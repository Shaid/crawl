/**
 * How the program's printer `R+0x3BC` lays text into a window: where lines break, what a letter counts, where each run
 * goes. Equal to the program on made-up text and widths (`rules_oracle/rules26.py`), for words and spaces, the two
 * fonts, colour, new line (10), home (13, in a window of style -4), left and centred lines, and the full window.
 * Right-aligned lines, tab (9), line position (11), sprites and justification are not part of that comparison.
 */
export interface PrintFont { height: number; baseline: number; width(s: string): number }
export interface PrintWindow { x: number; y: number; w: number; h: number; pen: number }
export type Run = [x: number, y: number, font: 1 | 2, pen: number, text: string];

/** `y` of a run is the baseline, as the program gives it to `Move` */
export function printWindow(text: string, win: PrintWindow, fonts: Record<1 | 2, PrintFont>, start: 1 | 2, tight: boolean): Run[] {
  const out: Run[] = [];
  let which = start, pen = win.pen, centre = false;
  let margin = win.x + 8, line = win.y + 8 + fonts[start].baseline, cursor = line;
  const code = (i: number) => text.charCodeAt(i) || 0;
  const printable = (c: number) => c >= 0x20 && c <= 0x7f;
  /** `R+0x11CC`: down a row and a pixel (two rows less while the flag is set), not once the window is full */
  const newLine = () => {
    const low = cursor + fonts[which].height;
    if (!centre) margin = win.x + 8;
    if (win.y + win.h - 9 > low) line += fonts[which].height + 1 - (tight ? 2 : 0);
    cursor = line;
  };
  const limit = () => {
    const from = margin - win.x - 5, to = win.w - (margin - win.x) - 5;
    return centre ? 2 * Math.min(from, to) : to;
  };
  let i = 0;
  const colour = () => {
    if (text[i + 1] === 'd') { i += 2; return win.pen; }
    const n = Number(text.slice(i + 1, i + 3));
    i += 3;
    return n || 1;
  };

  while (code(i)) {
    const c = code(i);
    if (c === 1 || c === 2) { which = c; i++; }
    else if (c === 3) { centre = text[i + 1] === 'c'; if (centre) { margin = win.x + (win.w >> 1); line = cursor; } i += 2; }
    else if (c === 10) { newLine(); i++; }
    else if (c === 13) { line = win.y + 8 + fonts[which].baseline; i++; }
    else if (!printable(c) && c !== 12) i++;
    else {
      const font = fonts[which];
      let stuck = false;
      for (let first = true; printable(code(i)) || code(i) === 12; first = false) {
        while (code(i) === 32) i++;
        if (!first) newLine();
        const parts: (string | number)[] = [];
        let width = 0;
        for (;;) {
          if (code(i) === 12) parts.push(colour());
          const from = i;
          while (code(i) > 32 && code(i) <= 0x7f) i++;
          const word = text.slice(from, i), w = font.width(word);
          if (width + w > limit()) {
            const empty = !parts.some(p => typeof p === 'string' && p);
            // a first word that does not fit goes to the next line, where a left margin is set anew
            // ours: one that does not fit there either is written anyway (the program would feed lines for ever)
            if (!empty || !stuck) { stuck = empty; i = from; break; }
          }
          stuck = false;
          width += w;
          parts.push(word);
          if (code(i) === 32 && width + 3 <= limit()) { parts.push(' '); i++; width += 4; continue; }
          if (code(i) !== 12) break;
        }
        const words = parts.filter((p): p is string => typeof p === 'string').join('').replace(/ $/, '');
        let x = margin;
        if (centre) x -= font.width(words) >> 1;
        let left = words.length, run = '';
        const flush = () => { if (run) { out.push([x, line, which, pen, run]); x += font.width(run); run = ''; } };
        for (const p of parts) {
          if (typeof p === 'number') { flush(); pen = p; continue; }
          run += p.slice(0, Math.max(0, left));
          left -= p.length;
        }
        flush();
        cursor = line;
      }
    }
  }
  return out;
}
