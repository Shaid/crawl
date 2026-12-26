/** The game's disk font, drawn into a colour-index picture the way `Text()` places glyphs: pen + kerning, then the advance. */
export interface FontJson { ysize: number; baseline: number; lo: number; hi: number; modulo: number; data: string; loc: number[]; space: number[]; kern: number[] }
export interface Font extends Omit<FontJson, 'data'> { data: Uint8Array }

export const loadFont = (f: FontJson): Font => ({ ...f, data: Uint8Array.from(atob(f.data), c => c.charCodeAt(0)) });

const glyph = (f: Font, ch: number) => (ch >= f.lo && ch <= f.hi ? ch - f.lo : f.hi - f.lo + 1);

export function textWidth(f: Font, text: string): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const g = glyph(f, text.charCodeAt(i));
    w += (f.kern[g] ?? 0) + (f.space[g] ?? f.loc[2 * g + 1] ?? 0);
  }
  return w;
}

/** `x`, `y` = the top left of the line in a 320-wide picture; returns the pen after the text */
export function drawText(screen: Uint8Array, f: Font, x: number, y: number, text: string, colour: number): number {
  for (let i = 0; i < text.length; i++) {
    const g = glyph(f, text.charCodeAt(i)), at = f.loc[2 * g]!, width = f.loc[2 * g + 1]!, left = x + (f.kern[g] ?? 0);
    for (let row = 0; row < f.ysize; row++) for (let col = 0; col < width; col++) {
      const bit = at + col, px = left + col, py = y + row;
      if (px >= 0 && px < 320 && py >= 0 && py < 200 && (f.data[row * f.modulo + (bit >> 3)]! & (0x80 >> (bit & 7)))) screen[py * 320 + px] = colour;
    }
    x = left + (f.space[g] ?? width);
  }
  return x;
}

/** words into lines no wider than `width` pixels */
export function wrapText(f: Font, text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(f, next) > width) { out.push(line); line = word; } else line = next;
  }
  return line ? [...out, line] : out;
}
