/**
 * Black Crypt (Amiga): the SPELL-PAGE LEARNER `+0xF3A0`. HARNESS (pass 12, family `learn`, rules_oracle/make_vectors_learn.py): the real routine runs in musashi on synthetic A4 images with the 15-record page
 * table of S_2 (A4-0x7E0C, 6 bytes: key, owned, head-spell word, next-page word) and every changed byte is compared with `learnPage` (test `rules-learn.test.ts`, null controls).
 *
 * It is the face-box action of the inventory screen (`+0xF122`, region 5) when the cursor holds a class-0x0C item whose word +0xE is the current character (another character gets a message). Walk the current
 * character's page chain from its first page (byte +0x46): the first page whose owned byte is 0 is the SLOT d2; walk it again for the page whose KEY (byte 0) equals the item's word +0xC: d3. The slot is marked owned, and
 * the two records swap their key byte and head-spell word (so the page that was learnt now sits where the first unowned slot was, with the chain order and the owned flags unchanged). The item is freed (`+0x46`) and the
 * cursor emptied. UI (pointer sprite `+0x1FAC4`, redraws `+0x4AE`, `+0x255DA`) is hooked. The real routine never ends when the chain has no unowned page or no matching key (it reads past the table): the caller is
 * expected to hold a page item of a book that still has an unlearnt page, as the real face-box handler does not check; `learnPage` returns false instead of looping.
 */
import { A4Mem } from './rules-spell';
import { OBJ, freeObj } from './rules-spell9';

const CH = (k: number) => 0x1758 + 0xa8 * k;
export interface PageTable { pageKey: number[]; pageHead: number[]; owned: number[] }

/** the cursor item is a page the current character may read (class 0x0C, word +0xE = the character): the guard of the face box `+0xF122` */
export function isReadablePage(a: A4Mem): boolean {
  const it = a.w(0x1a22); return it !== 0 && a.b(OBJ(it) + 5) === 0x0c && a.w(OBJ(it) + 0xe) === a.w(0x1a16);
}

export function learnPage(a: A4Mem, pt: PageTable, pageNext: number[], h: { ui?: (off: number, args: number[]) => void } = {}): boolean {
  const ch = a.w(0x1a16), it = a.w(0x1a22), key = a.w(OBJ(it) + 0xc), first = a.b(CH(ch) + 0x46);
  let d2 = first, g = 0;
  while (pt.owned[d2]) { d2 = pageNext[d2] ?? 0xff; if (d2 >= pt.owned.length || ++g > 15) return false; }
  let d3 = first; g = 0;
  while (pt.pageKey[d3] !== key) { d3 = pageNext[d3] ?? 0xff; if (d3 >= pt.owned.length || ++g > 15) return false; }
  pt.owned[d2] = 1;
  const k2 = pt.pageKey[d2], h2 = pt.pageHead[d2];
  pt.pageKey[d2] = pt.pageKey[d3]; pt.pageHead[d2] = pt.pageHead[d3];
  pt.pageKey[d3] = k2; pt.pageHead[d3] = h2;
  h.ui?.(0x1fac4, [0]); h.ui?.(0x4ae, [7, 0, 0, 0]); h.ui?.(0x255da, [0, 1, 206, 83]);
  freeObj(a, it); a.setW(0x1a22, 0);
  return true;
}
