/**
 * The fight's panel (`R+0x11B6E`) and the quick fight options (`R+0x1235C`). Every word is read from the user's
 * executable; the composed text is compared with the program on made-up strings (rules_oracle/rules38.py). The places
 * of the two windows are read from the code. Shown, never read by a rule.
 */
import { cformat } from './cformat.ts';
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';
import type { ServiceWindow } from './service-windows.ts';

export interface PanelWords {
  /** a string of the root */
  string(at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
  /** what stands for a draw list in the text */
  list(disp: number): number;
}

/** the draw lists the two name: the target mark, and the quick screen's buttons */
export const MARK_LIST = -0x3c7e, QUICK_LIST = -0x31b2;
const MONSTERS = -0x4bea, ACTIONS = -0x4d5a;
const ROWS = [0x11ce4, 0x11cf2, 0x11d00] as const, PANEL = 0x11d0e, QUICK = 0x124ae;
/** `R+0x188A`'s eight words (`R+0x115C4`, `+0x123D0`) */
const PANEL_WINDOW = [0xe7, 1, 0x59, 0x48, 1, 0x96, 4, 0x18], QUICK_WINDOW = [0xe2, 0, 0x5d, 0x92, 1, 0x96, 4, 0x18];

/** where the target mark stands in the panel: by the target letter, the first foe's row when that letter has none */
export function markHeight(m: Mem): number {
  const t = m.r8(g(0x715c));
  return 17 + 10 * ((t === 2 && m.r8(g(-0x1b9))) || (t === 1 && m.r8(g(-0x1ba))) ? t : 0);
}

/** the three engaged, each in the colour of its health: unhurt, at least a quarter, less */
export function panelWindow(m: Mem, w: PanelWords): ServiceWindow {
  const rows = [0x1f73, -0x1ba, -0x1b9].map((d, n) => {
    const id = m.r8(g(d));
    if (!id) return '';
    const type = m.r16(g(0x173a) + 2 * (id - 1)), full = m.r16(g(-0x6120) + 2 * type), hp = m.r16(g(0x1492) + 2 * (id - 1));
    const colour = hp === full ? 0x1f : hp < full >> 2 ? 0x0f : 0x1e;
    return cformat(w.string(ROWS[n]!), [colour, w.name(MONSTERS + 4 * type)]);
  });
  return { open: PANEL_WINDOW, texts: [cformat(w.string(PANEL), [...rows, w.list(MARK_LIST)])] };
}

export function quickWindow(m: Mem, w: PanelWords, member: number): ServiceWindow {
  const c = g(CHAR0) + member * CHAR_SIZE;
  let name = '';
  for (let k = 0; k < 24 && m.r8(c + k); k++) name += String.fromCharCode(m.r8(c + k));
  return { open: QUICK_WINDOW, texts: [cformat(w.string(QUICK), [w.list(QUICK_LIST), name, w.name(ACTIONS + 4 * m.r8(c + 0x7c))])] };
}
