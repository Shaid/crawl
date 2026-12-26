/**
 * A member's page `OV7+0x0A96(n)`: its keys (I or the fourth button the item screen `OV7+0x0F1C(member, 0)`, 1-8
 * another member, Esc out). The stat boxes (keys 0..19) are `rules7.ts` `statBox`; the page's layout and the quick reference are not ported.
 */
import { g, type Mem } from './rules-mem';
import { CHAR0, CHAR_SIZE } from './rules';
import { itemScreen, type ItemHost } from './items';

export interface MemberHost extends ItemHost {
  page(member: number): number;
  /** the key wait of the exchange of places; absent = the page's own */
  exchange?(member: number): number;
  /** the harness comparison stands in for the item screen */
  items?(ch: number): { used: boolean; member: number };
  /** a stat box (`OV7+0x2F42`, keys 0..19); it waits for a key */
  stat?(member: number, box: number): void;
}

export function memberPage(m: Mem, who: number, host: MemberHost): void {
  const mode = m.r8(g(-0x104a));
  const at = (i: number) => (mode === 2 ? m.r8(g(-0xc81) + i) : i);
  m.w8(g(-0x104a), 10);
  let c = at(who);
  // the place the shown member was chosen by; the item screen's own switching leaves it (`8(a5)`)
  let place = who;
  for (;;) {
    const k = host.page(c);
    if (k === 27 || k === 23) break;
    if (k >= 201 && k <= 208) { if (k - 201 < m.r8(g(mode === 2 ? 0x1f74 : -0x1672))) { place = k - 201; c = at(place); } continue; }
    if (k === 69 || k === 22) {
      m.w8(g(-0x104a), mode);
      [place, c] = exchange(m, place, () => (host.exchange ?? host.page)(c));
      m.w8(g(-0x104a), 10);
      continue;
    }
    if (k >= 0 && k < 20) { host.stat?.(c, k); continue; }
    if (k !== 73 && k !== 20) continue;
    m.w8(g(-0x104a), mode);
    // using from the page is barred in a fight
    m.w8(g(-0x33a5), mode === 2 ? 1 : 0);
    const r = host.items ? host.items(g(CHAR0) + c * CHAR_SIZE) : itemScreen(m, g(CHAR0) + c * CHAR_SIZE, 0, host);
    if (r.used) { m.w8(g(-0x32e1), 1); break; }
    m.w8(g(-0x104a), 10);
    c = r.member;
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
