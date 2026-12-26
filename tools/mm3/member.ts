/**
 * A member's page `OV7+0x0A96(n)`: its keys (I or the fourth button the item screen `OV7+0x0F1C(member, 0)`, 1-8
 * another member, Esc out). The page's layout, the stat boxes, the quick reference and exchanging places are not ported.
 */
import { g, type Mem } from './rules-mem';
import { CHAR0, CHAR_SIZE } from './rules';
import { itemScreen, type ItemHost } from './items';

export interface MemberHost extends ItemHost {
  page(member: number): number;
  /** the harness comparison stands in for the item screen */
  items?(ch: number): { used: boolean; member: number };
}

export function memberPage(m: Mem, who: number, host: MemberHost): void {
  const mode = m.r8(g(-0x104a));
  const at = (i: number) => (mode === 2 ? m.r8(g(-0xc81) + i) : i);
  m.w8(g(-0x104a), 10);
  let c = at(who);
  for (;;) {
    const k = host.page(c);
    if (k === 27) break;
    if (k >= 201 && k <= 208) { if (k - 201 < m.r8(g(mode === 2 ? 0x1f74 : -0x1672))) c = at(k - 201); continue; }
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
