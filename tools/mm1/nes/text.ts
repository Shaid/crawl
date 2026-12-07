/**
 * Text codes of the NES Might & Magic I. Spec: docs/mm1/nes/data-structure.md section 7.
 *
 * The game text is NOT compressed: one byte per character through this table (confirmed: the name
 * and stat loaders at CPU $8066 / $809C of PRG bank 12 copy the bytes verbatim, and the decoded
 * monster / item / class / area names match the DOS build's lists).
 *   0x00-0x09 digits   0x0A-0x23 capital A-Z   0x40-0x59 lowercase a-z
 *   0x24 . 0x25 , 0x26 + 0x27 - 0x28 / 0x29 = 0x2A [ 0x2B ] 0x2C : 0x2D ' 0x2E ! 0x2F ? 0x79 & 0x7A open quote 0x7B close quote
 * The same codes are the tile numbers of the text font (CHR 1 KiB banks 0 and 1, tile = code): the glyph sheet confirms
 * every assignment above (rendered, `chr/font.png`). Codes 0x30-0x3F and 0x5A-0x77 are special glyphs (HP / MP / GEM / FOOD labels, italic capitals).
 *   0xFE space   0xFF line break / terminator
 */

const PUNCT: Record<number, string> = {
  0x24: '.', 0x25: ',', 0x26: '+', 0x27: '-', 0x28: '/', 0x29: '=', 0x2a: '[', 0x2b: ']', 0x2c: ':', 0x2d: "'", 0x2e: '!', 0x2f: '?',
  0x79: '&', 0x7a: '“', 0x7b: '”', 0xfe: ' ',
};

/** One text byte -> a character, or `null` when the code is not part of the text set. */
export function nesChar(b: number): string | null {
  if (b <= 9) return String(b);
  if (b <= 0x23) return String.fromCharCode(55 + b);
  if (b >= 0x40 && b <= 0x59) return String.fromCharCode(97 + b - 0x40);
  return PUNCT[b] ?? null;
}

/** Decode up to the first 0xFF (or `max` bytes). Unknown codes become `<hh>`. */
export function decodeNesString(bytes: ArrayLike<number>, max = 64): string {
  let s = '';
  for (let i = 0; i < bytes.length && i < max; i++) {
    const b = bytes[i];
    if (b === 0xff) break;
    s += nesChar(b) ?? `<${b.toString(16).padStart(2, '0')}>`;
  }
  return s;
}

/** Decode a message: 0xFF is a line break, two in a row end it. */
export function decodeNesMessage(bytes: ArrayLike<number>, start: number, max = 600): { text: string; end: number } {
  let s = '';
  let i = start;
  while (i < bytes.length && i - start < max) {
    const b = bytes[i];
    if (b === 0xff) {
      if (bytes[i + 1] === 0xff) {
        i += 2;
        break;
      }
      s += '\n';
    } else s += nesChar(b) ?? `<${b.toString(16).padStart(2, '0')}>`;
    i++;
  }
  return { text: s, end: i };
}

/** Inverse of `nesChar` for plain text (upper and lower case letters, digits, punctuation, space). Unknown characters -> space. */
export function encodeNesString(s: string): number[] {
  const rev = new Map<string, number>();
  for (let b = 0; b < 0x80; b++) {
    const c = nesChar(b);
    if (c !== null && !rev.has(c)) rev.set(c, b);
  }
  rev.set(' ', 0xfe);
  return [...s].map((ch) => rev.get(ch) ?? 0xfe);
}
