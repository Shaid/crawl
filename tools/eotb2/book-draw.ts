/**
 * The spell book on the panel as `START.EXE` draws it (0x21F47), under the view's left side: six level tabs, the six
 * lines shown, the bottom line that closes it, the two arrows, and the grid over the lines while the hands wait. The
 * program's own drawing calls in order (`rules_oracle/spells.py`); strings are places in the data segment.
 */
import { memberAt } from './party.ts';
import { BOOK, M, nameAt } from './spells.ts';
import type { Game2 } from './remake/rules.ts';

export type BookOp =
  | ['box', number, number, number, number, number, number, number]
  | ['number', number, number, number, number, number]
  | ['text', number, number, number, number, number]
  | ['fill' | 'line', number, number, number, number, number]
  | ['dot', number, number, number]
  | ['wait' | 'noMore', number, number];
/** the panel's colours, the same three dimmed for the tabs not open, and the bottom buttons' */
const C = { lit: [0xeef0, 0xe5c2, 0xe606], dim: [0xe444, 0xdf32, 0xdf44], foot: [0x9364, 0x929a, 0x6d81] } as const;
const S = { close: 0x57a5, closeMarked: 0x57b1, arrowFrom: 0x56a5, arrowTo: 0x56aa, waitX: 0x56b0, waitY: 0x56b4 } as const;

export function bookOps(g: Game2): BookOp[] {
  const ops: BookOp[] = [], col = (of: readonly number[]) => of.map(at => g.u8(at)) as [number, number, number];
  const level = g.s8(BOOK.level), marked = g.s8(BOOK.line), page = g.s8(BOOK.page), priest = g.u8(BOOK.priest) === 1;
  const m = memberAt(g.s8(BOOK.member)), list = m + (g.u8(BOOK.priest) ? M.priestList : M.mageList) + 10 * level;
  for (let i = 0; i < 6; i++) {
    const x = 0x44 + 18 * i;
    ops.push(['box', x, 0x79, x + 0x11, 0x81, ...col(level === i ? C.lit : C.dim)]);
    ops.push(['number', i + 1, 0x4b + 18 * i, 0x7b, 0x0c, 0]);
  }
  ops.push(['box', 0x44, 0x82, 0xaf, 0xb0, ...col(C.lit)]);
  for (const [x1, x2] of [[0x44, 0x91], [0x92, 0x9f], [0xa0, 0xaf]] as const) ops.push(['box', x1, 0xa8, x2, 0xb0, ...col(C.foot)]);
  for (const [x, down] of [[0x96, false], [0xa5, true]] as const) {
    ops.push(['dot', x + 3, down ? 0xae : 0xa9, 0x0c]);
    for (let i = 1; i < 6; i++) {
      const y = down ? 0xae - i : 0xa9 + i;
      ops.push(['line', x + g.s8(S.arrowFrom + i), y, x + g.s8(S.arrowTo + i), y, 0x0c]);
    }
  }
  const face = g.u8(C.lit[2]);
  for (let i = 0; i < 7; i++) {
    const spell = g.s8(list + i + page), y = 0x84 + 6 * i, here = marked === i;
    const named = spell >= 0 && i < 6 && page + i < 9;
    const name = () => nameAt(g, priest, spell);
    if (!here) {
      if (named) ops.push(['text', name(), 0x47, y, 0x0f, face]);
      else if (i === 6) ops.push(['text', S.close, 0x4a, 0xaa, 0x0c, g.u8(C.foot[2])]);
    } else if (named) ops.push(['text', name(), 0x47, y, 0x0f, 8]);
    else {
      ops.push(['fill', 0x45, 0xa9, 0x90, 0xaf, 8]);
      if (i === 6) ops.push(['text', S.closeMarked, 0x4a, 0xaa, 0x0f, 8]);
    }
  }
  if (g.u8(m + M.hands) & 4) for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++) ops.push(['wait', g.u8(S.waitX + i), g.u8(S.waitY + row)]);
  if (g.s8(list + 6) <= 0) ops.push(['noMore', 0x92, 0xa8]);
  return ops;
}
