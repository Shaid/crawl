/**
 * A member's page `OV7+0x0A96(n)`: its keys (I or the fourth button the item screen `OV7+0x0F1C(member, 0)`, 1-8
 * another member, Esc out). The stat boxes (keys 0..19) are `rules7.ts` `statBox`; what stands on screen is `member-windows.ts`. The quick reference is `member-windows.ts` `referenceWindow`.
 */
import { g, type Mem } from './rules-mem';
import { CHAR0, CHAR_SIZE } from './rules';
import { itemScreen, type ItemHost } from './items';

export interface MemberHost extends ItemHost {
  /** `place`: where the member stands in the strip (the program marks it); `index`: the record the program takes that place
   * for when it asks for the roster place (after an exchange in a fight the two differ from `member`) */
  page(member: number, place?: number, index?: number): number;
  /** the key wait of the exchange of places; absent = the page's own */
  exchange?(member: number, place?: number): number;
  /** the harness comparison stands in for the item screen */
  items?(ch: number): { used: boolean; member: number };
  /** a stat box (`OV7+0x2F42`, keys 0..19); it waits for a key */
  stat?(member: number, box: number, place?: number): void;
  /** the quick reference (`R+0xA698`), which waits for a key */
  reference?(): void;
}

/** Enter on the page: the box the cursor stands on. The program's key reader answers it itself (`R+0x76CE`); 13 is box 13 here */
export const PAGE_ENTER = 0x10d;

export function memberPage(m: Mem, who: number, host: MemberHost): void {
  const mode = m.r8(g(-0x104a));
  const at = (i: number) => (mode === 2 ? m.r8(g(-0xc81) + i) : i);
  m.w8(g(-0x104a), 10);
  let c = at(who);
  // the place the shown member was chosen by; the item screen's own switching leaves it (`8(a5)`)
  let place = who;
  // the stat boxes' cursor (`-0x1049`): the program's key reader moves it with the arrows and answers Enter with its box
  m.w8(g(-0x1049), 0);
  // what the page was last printed for: a box, an exchange or a key that means nothing leaves the print standing
  let printed = c, index = at(who);
  const print = () => { printed = c; index = at(place); };
  for (;;) {
    let k = host.page(printed, place, index);
    const cursor = m.r8(g(-0x1049));
    // columns of five: left and right arrows (240, 241) step a column, up and down (242, 243) a box
    if (k >= 240 && k <= 243) {
      const to = cursor + [-5, 5, -1, 1][k - 240]!;
      if (to >= 0 && to < 20) m.w8(g(-0x1049), to);
      continue;
    }
    if (k === PAGE_ENTER) k = cursor;
    else if (k >= 0 && k < 20) m.w8(g(-0x1049), k);
    if (k === 27 || k === 23) break;
    if (k >= 201 && k <= 208) { if (k - 201 < m.r8(g(mode === 2 ? 0x1f74 : -0x1672))) { place = k - 201; c = at(place); print(); } continue; }
    if (k === 69 || k === 22) {
      m.w8(g(-0x104a), mode);
      const was = place;
      [place, c] = exchange(m, place, () => (host.exchange ?? host.page)(printed, was, index));
      // the two records have changed places under the standing print: it follows its member
      if (place !== was) { const moved = (n: number) => (n === was ? place : n === place ? was : n); printed = moved(printed); index = moved(index); }
      m.w8(g(-0x104a), 10);
      continue;
    }
    // the awards take the page's place, which is printed again after them
    if (k >= 0 && k < 20) { host.stat?.(c, k, place); if (k === 14) print(); continue; }
    // the page is printed again after the quick reference
    if (k === 81 || k === 21) { host.reference?.(); print(); continue; }
    if (k !== 73 && k !== 20) continue;
    m.w8(g(-0x104a), mode);
    // using from the page is barred in a fight
    m.w8(g(-0x33a5), mode === 2 ? 1 : 0);
    const r = host.items ? host.items(g(CHAR0) + c * CHAR_SIZE) : itemScreen(m, g(CHAR0) + c * CHAR_SIZE, 0, host);
    if (r.used) { m.w8(g(-0x32e1), 1); break; }
    m.w8(g(-0x104a), 10);
    c = r.member;
    print();
  }
  m.w8(g(-0x33a5), 0);
  m.w8(g(-0x104a), mode);
}

/**
 * `OV7+0x24F6`: change places with another member. The records, roster places and portraits are swapped by place number
 * (in a fight too, where the program takes the place in the acting order for a record number). Returns the member's new
 * place and record number.
 */
export function exchange(m: Mem, place: number, key: () => number): [number, number] {
  for (;;) {
    const k = key();
    if (k === 27 || k === 6) return [place, place];
    if (k < 201 || k > 208) continue;
    const other = k - 201;
    if (other >= m.r8(g(-0x1672))) continue;
    const swap = (a: number, b: number, n: number) => {
      for (let i = 0; i < n; i++) { const v = m.r8(a + i); m.w8(a + i, m.r8(b + i)); m.w8(b + i, v); }
    };
    swap(g(CHAR0) + place * CHAR_SIZE, g(CHAR0) + other * CHAR_SIZE, CHAR_SIZE);
    swap(g(-0x1670) + place, g(-0x1670) + other, 1);
    swap(g(0xc26) + 4 * place, g(0xc26) + 4 * other, 4);
    return [other, other];
  }
}
