/**
 * Black Crypt (Amiga): the SPELL-BOOK screen's page-turning and character clicks, handler `+0xF548` (screen mode 3). HARNESS (pass 11, rules_oracle/make_vectors_book.py: the real routine in musashi,
 * the redraws hooked and logged): ids 0x0A next character, 0x14 next page, 0x1F-0x23 the page strip, 0x28 / 0x29 status icons (UI; the icon argument is 3 id + (x - 89) / 9 + 1 - 120 with x = A4+0x1EB8), 0x47-0x49 character tabs 1-3. Ids 0-3 (memorise a row) and 0x50-0x54
 * (cast) are other handlers (`memoriseClick`, `+0x7044`). All but the page strip and the status icons need the ready flag A4+0x1A18.
 *  - 0x0A: sel (A4+0x1A14) = (sel + 1) & 3, skipping the Fighter (0, no book) and any character with hp < 1; current character (A4+0x1A16) = sel.
 *  - 0x14: the page after the open one (byte +0x47 of the character) from the page table (`pageNext`, S_2+0x1F2 + 6 p + 4, 0xFF = end), the page number byte +0x48 += 1; at the end of the book the first page
 *    (+0x46) with +0x48 = 1.
 *  - 0x1F-0x23: page number n = id - 0x1E: if +0x48 == n nothing; else +0x48 = n and the open page is the (n-1)th successor of the first page.
 *  - 0x47-0x49: character id - 0x46: needs hp >= 1 and a character other than sel; sel = current = that character.
 */
import { A4Mem } from './rules-spell';

const CH = (k: number) => 0x1758 + 0xa8 * k;
export interface BookHooks { ui?: (off: number, args: number[]) => void }

/** returns whether the id belongs to this handler (and was applied) */
export function bookClick(a: A4Mem, pageNext: number[], id: number, h: BookHooks = {}): boolean {
  const ui = h.ui ?? (() => {}), ready = a.w(0x1a18) !== 0;
  const redraw = (extra: boolean) => { ui(0x152d8, []); ui(0x1ff9c, []); ui(0x203a0, []); if (extra) ui(0x24a1a, []); ui(0x24a34, []); };
  if (id === 0x0a) {
    if (!ready) return true;
    let s = (a.w(0x1a14) + 1) & 3;
    for (let g = 0; g < 8 && (s === 0 || (a.w(CH(s) + 0x4e) << 16 >> 16) < 1); g++) s = (s + 1) & 3;
    a.setW(0x1a14, s); a.setW(0x1a16, s);
    ui(0xfdd8, [s]); ui(0x247b8, []);
    return true;
  }
  if (id === 0x14) {
    if (!ready) return true;
    const c = CH(a.w(0x1a14));
    let nx = pageNext[a.b(c + 0x47)] ?? 0xff;
    a.setB(c + 0x48, (a.b(c + 0x48) + 1) & 0xff);
    if (nx === 0xff) { nx = a.b(c + 0x46); a.setB(c + 0x48, 1); }
    a.setB(c + 0x47, nx);
    redraw(false);
    return true;
  }
  if (id >= 0x1f && id <= 0x23) {
    const c = CH(a.w(0x1a14)), n = id - 0x1e;
    if (a.b(c + 0x48) === n) return true;
    a.setB(c + 0x48, n);
    let p = a.b(c + 0x46);
    for (let d = 1; n > d; d++) p = pageNext[p] ?? 0xff;
    a.setB(c + 0x47, p);
    redraw(true);
    return true;
  }
  if (id === 0x28 || id === 0x29) { ui(0xe01e, [a.w(0x1a14), (3 * id + Math.floor(((a.w(0x1eb8) - 89) & 0xffff) / 9) + 1 - 120) & 0xffff]); return true; }
  if (id >= 0x47 && id <= 0x49) {
    if (!ready) return true;
    const d = id - 0x46;
    if ((a.w(CH(d) + 0x4e) << 16 >> 16) < 1 || a.w(0x1a14) === d) return true;
    a.setW(0x1a14, d); a.setW(0x1a16, d);
    ui(0xfdd8, [d]); ui(0x247b8, []);
    return true;
  }
  return false;
}
