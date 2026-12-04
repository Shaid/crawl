/**
 * The text on MM1's EGA screen as the game drew it, read back at run time (the remaster's counterpart of MM2's `drawnRows`): every 8 x 8 cell of the four
 * planes is compared with the game's own text font (`puts`'s font DS:0x4D0C, 8 bytes a glyph, codes 0x20..0x60, read from the running image), any colour on
 * colour 0 counting as ink. A cell that is not a glyph (a picture, inverse text) reads as a blank. Nothing here is stored or committed: the text is the
 * user's game's, shown while it is on screen.
 *
 * `keyTokens` finds the keys the screen offers in the game's own notation: a quoted key (`'A'`, a range `'A'-'F'`, `'ESC'`, `'ENTER'` / `'RETURN'`) and a
 * list marker `N)` at the start of a field. The remaster turns them into buttons and click regions over the frame; each still goes through the adapter's
 * action list (a key the game does not read there is ignored by the game, as from the keyboard).
 */
import { PLANE } from '../../mm1/remake/video';

export const FONT_AT = 0x4d0c, COLS = 40, ROWS = 25;

/** the game's text font from the running image: glyph(code) -> 8 row bytes (lower case drawn upper case; outside 0x20..0x60 -> null) */
export function fontGlyph(r8: (a: number) => number, code: number): Uint8Array | null {
  let c = code;
  if (c >= 0x61 && c <= 0x7a) c -= 0x20;
  if (c < 0x20 || c > 0x60) return null;
  const g = new Uint8Array(8);
  for (let r = 0; r < 8; r++) g[r] = r8(FONT_AT + (c - 0x20) * 8 + r);
  return g;
}

/** the screen's 25 rows of 40 characters (unknown cells are blanks) */
export function screenText(planes: readonly Uint8Array[], r8: (a: number) => number): string[] {
  const glyphs = new Map<string, string>();
  for (let c = 0x60; c >= 0x20; c--) { const g = fontGlyph(r8, c)!; glyphs.set(Array.from(g).join(','), String.fromCharCode(c)); }
  glyphs.set('0,0,0,0,0,0,0,0', ' ');
  const rows: string[] = [];
  const cell = new Array<number>(8);
  for (let row = 0; row < ROWS; row++) {
    let s = '';
    for (let col = 0; col < COLS; col++) {
      for (let r = 0; r < 8; r++) {
        const o = (row * 8 + r) * COLS + col;
        cell[r] = o < PLANE ? planes[0][o] | planes[1][o] | planes[2][o] | planes[3][o] : 0;
      }
      s += glyphs.get(cell.join(',')) ?? ' ';
    }
    rows.push(s);
  }
  return rows;
}

export interface KeyToken {
  /** DOM key code */
  code: string;
  /** the key as the game names it, and the words after it on the screen (the game's own text, shown, not stored) */
  key: string; label: string;
  /** the cells it covers */
  row: number; col: number; len: number;
}

const NAMED: Record<string, string> = { ESC: 'Escape', ENTER: 'Enter', RETURN: 'Enter', SPACE: 'Space' };
const codeOf = (k: string): string | null => NAMED[k] ?? (/^[A-Z]$/.test(k) ? `Key${k}` : /^[0-9]$/.test(k) ? `Digit${k}` : null);
/** the words after a token: up to the next quote, a double blank or the end of the row */
function after(line: string, from: number): string {
  const rest = line.slice(from);
  const stop = rest.search(/'| {2,}/);
  // a lone non-letter after the words is a frame glyph read back (the creation screen's right border reads as '!'; browser audit 2026-12-05: 'Start over !')
  return (stop < 0 ? rest : rest.slice(0, stop)).replace(/^[.\-: ]+/, '').trim().replace(/\s+[^A-Za-z0-9\s]$/, '');
}

/** the keys a screen offers in the game's notation, in screen order, each code once (the first occurrence wins) */
export function keyTokens(rows: readonly string[]): KeyToken[] {
  const out: KeyToken[] = [];
  const seen = new Set<string>();
  const push = (t: KeyToken) => { if (!seen.has(t.code)) { seen.add(t.code); out.push(t); } };
  rows.forEach((line, row) => {
    // quoted keys and ranges: 'A', 'A'-'F', 'ESC'
    const q = /'([A-Z0-9]{1,6})'(?:-'([A-Z0-9])')?/g;
    for (let m = q.exec(line); m; m = q.exec(line)) {
      const a = m[1], b = m[2], label = after(line, m.index + m[0].length);
      if (b && a.length === 1) {
        const lo = a.charCodeAt(0), hi = b.charCodeAt(0);
        if (hi >= lo && hi - lo < 10) for (let c = lo; c <= hi; c++) { const k = String.fromCharCode(c), code = codeOf(k); if (code) push({ code, key: k, label, row, col: m.index, len: m[0].length }); }
        continue;
      }
      const code = codeOf(a);
      if (code) push({ code, key: a === 'RETURN' ? 'ENTER' : a, label, row, col: m.index, len: m[0].length + label.length + (label ? 1 : 0) });
    }
    // list markers: 'N)' at the start of the row or after a blank
    const l = /(^|[ +])([A-Z0-9])\)/g;
    for (let m = l.exec(line); m; m = l.exec(line)) {
      const col = m.index + m[1].length, code = codeOf(m[2]), label = after(line, col + 2);
      if (code) push({ code, key: m[2], label, row, col, len: 2 + (label ? label.length + 1 : 0) });
    }
  });
  return out;
}
