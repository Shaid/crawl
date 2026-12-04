/** The row digest the `uiscreen` vectors store (rules_oracle/rules10.py `Screen.rows`): FNV-1a of a row's 40 character codes, then the pens and draw modes as hex digits. */
import type { TextScreen } from './textscreen';

export function fnv(bs: ArrayLike<number>): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bs.length; i++) h = Math.imul(h ^ bs[i], 0x01000193) >>> 0;
  return h >>> 0;
}
const hx = (v: number) => (v < 16 ? v.toString(16) : '+');
export function rowsOf(s: TextScreen): [number, string, string, string][] {
  return s.cells.map(row => [fnv(row.map(c => (c ? c.ch : 0x20))), row.map(c => (c ? hx(c.fg) : '.')).join(''), row.map(c => (c ? hx(c.bg) : '.')).join(''), row.map(c => (c ? String(c.mode & 7) : '.')).join('')]);
}
