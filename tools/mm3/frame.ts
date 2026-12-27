/**
 * The play screen around the view: the party strip (`R+0xD1AE`), the click areas of the key wait (`R+0x7712`, `R+0x78D0`,
 * `R+0x7102`) and the portraits' file names (`R+0x8C20`). Tables are read from the user's data segment.
 * The strip and the two hit tests are checked against the program under Unicorn (rules_oracle/rules17.py,
 * __tests__/frame.test.ts); the view's six movement areas are read from the code only.
 */
import { g, type Mem } from './rules-mem.ts';
import { maxHp, worstCondition, CHAR0, CHAR_SIZE } from './rules.ts';
import type { Draw } from './view.ts';

/** where each sheet of the screen's lists is loaded to (the data-segment slot the program keeps its address in) */
export const FRAME = { portrait: 0xc26, dead: 0xc46, protect: 0xcb2, restore: 0xcae, bars: 0xca6, global: 0xc92, buttons: -0x1682, fight: -0x167e, hireBase: 0xd40 } as const;
/** the control panel's own list and the two sheet addresses inside it */
export const PANEL = { list: -0x2ad4, global: -0x2ad2, buttons: -0x2ac4 } as const;

const s16 = (v: number) => (v << 16) >> 16;

/** the strip under the view: faces, spell-effect marks, empty places, health bars. `mark` gives a slot's sheet value */
export function partyList(m: Mem, mark: (slot: number) => number, maximum: (m: Mem, c: number) => number = maxHp): Draw[] {
  const out: Draw[] = [], put = (sheet: number, x: number, y: number, frame: number) => out.push({ sheet: mark(sheet), x, y, flags: 0, frame });
  const fighting = m.r8(g(-0x104a)) === 2;
  const count = () => m.r8(g(fighting ? 0x1f74 : -0x1672));
  const who = (i: number) => (fighting ? m.r8(g(-0x0c81) + i) : i);
  const rec = (i: number) => g(CHAR0) + who(i) * CHAR_SIZE;
  const column = (i: number) => s16(m.r16(g(-0x2ff4) + 2 * i));
  for (let i = 0; i < count(); i++) {
    const c = rec(i);
    let face = m.r8(g(-0x568c) + worstCondition(m, c));
    const dead = face > 4 && m.r32(g(FRAME.hireBase)) === 0;
    if (face > 4) face -= 5;
    put(dead ? FRAME.dead : FRAME.portrait + 4 * who(i), column(i), 0x95, face);
    const x = i * 38;
    for (const [off, dx, y, frame] of [[0x102, 0x20, 0x96, 2], [0x103, 0xc, 0xa8, 1], [0x104, 0xc, 0x96, 3], [0x105, 0x1e, 0xa6, 0]] as const)
      if (m.r8(c + off)) put(FRAME.protect, x + dx, y, frame);
  }
  for (let i = count(); i < 8; i++) put(FRAME.restore, column(i) - 1, 0x94, i);
  if (m.r32(g(FRAME.bars))) for (let i = 0; i < count(); i++) {
    const c = rec(i), top = s16(maximum(m, c)), now = s16(m.r16(c + 0x126));
    put(FRAME.bars, i * 38 + 14, 0xb6, now < 1 ? 4 : now > top ? 3 : now === top ? 0 : now >= top >> 2 ? 1 : 2);
  }
  return out;
}

/**
 * What stands on the frame around the view (`R+0x86A8`, drawn with every redraw of it): the frame's two edges, the compass
 * with its needle for a party that knows directions, three figures that move while something is up (levitation, a weak
 * wall ahead, monsters near) and four gems for the protections in force. `skill` = `OV4+0x102B6`. The program counts
 * each figure's twelve steps in memory; `beat` moves them here, so that looking changes nothing.
 */
export const BORDER = { global: 0xc92, gargoyle: 0xc96, grabber: 0xc9a, bat: 0xc9e, gems: 0xca2 } as const;
export const BORDER_STEPS = 12;
const DIRECTIONS = 6, SPOT_WALLS = 0x10, DANGER_SENSE = 0x11;
export function borderList(m: Mem, mark: (slot: number) => number, skill: (k: number) => boolean, beat = 0): Draw[] {
  const out: Draw[] = [], put = (sheet: number, x: number, y: number, frame: number) => out.push({ sheet: mark(sheet), x, y, flags: 0, frame });
  const on = (d: number) => m.r8(g(d)) !== 0, step = (counter: number) => (m.r8(g(counter)) + beat) % BORDER_STEPS;
  put(BORDER.global, 8, 8, 1);
  put(BORDER.global, 8, 0x77, 0x18);
  put(BORDER.global, 0x64, 0x7c, 0xb);
  put(BORDER.global, 0x6e, 0x83, skill(DIRECTIONS) ? m.r8(g(-0x1668)) + 0xf : 0xe);
  put(BORDER.gargoyle, 8, 0x47, on(-0x1660) ? step(-0x330c) : 0);
  put(BORDER.grabber, 0xc5, 0x5d, on(0xd3e) && skill(SPOT_WALLS) ? step(-0x330d) : 0);
  put(BORDER.bat, 0x69, 8, on(-0x330b) && skill(DANGER_SENSE) ? step(-0x330e) : 0);
  ([[-0x1322, 3, 4], [-0x1320, 0xde, 4], [-0x131e, 2, 0x88], [-0x131c, 0xdf, 0x88]] as const).forEach(([d, x, y], i) => put(BORDER.gems, x, y, 2 * i + Number(m.r16(g(d)) === 0)));
  return out;
}

/** a click area: left, top, width, height; the far edges are outside it */
export type Rect = [number, number, number, number];
export const rectAt = (rects: readonly Rect[], x: number, y: number): number => rects.findIndex(([l, t, w, h]) => x >= l && x < l + w && y >= t && y < t + h);

/** the control panel's own table (the program points `-0x1056` and the three after it here: `R+0x12506`) */
export const MAIN_TABLE = [-0x3238, -0x321c, -0x320f, -0x3202] as const;

/** the areas of a button table: words for the left edges up to 0xFFFF, bytes for the tops, widths and heights (absolute addresses) */
export function buttonRects(m: Mem, xs: number, ys: number, ws: number, hs: number): Rect[] {
  const out: Rect[] = [];
  for (let i = 0; i < 64; i++) {
    const left = m.r16(xs + 2 * i);
    if (left === 0xffff) break;
    out.push([s16(left), m.r8(ys + i), m.r8(ws + i), m.r8(hs + i)]);
  }
  return out;
}

/** which button of the table now in force is under the pointer (`R+0x7712`): 0 based, -1 = none */
export function buttonAt(m: Mem, x: number, y: number): number {
  return rectAt(buttonRects(m, m.r32(g(-0x1056)), m.r32(g(-0x1048)), m.r32(g(-0x1be)), m.r32(g(-0x1c2))), x, y);
}

export function portraitRects(m: Mem): Rect[] {
  return Array.from({ length: m.r8(g(-0x1672)) }, (_, i): Rect => [s16(m.r16(g(-0x2ff4) + 2 * i)), 0x95, 0x20, 0x20]);
}

/** which portrait of the strip is under the pointer (`R+0x78D0`): the member's place, -1 = none */
export const portraitAt = (m: Mem, x: number, y: number): number => rectAt(portraitRects(m), x, y);

/** the view's movement areas outside a fight (`R+0x7102`): the movement code, 0 = none */
export function viewAreaAt(x: number, y: number): number {
  const col = x >= 8 && x <= 0x3d ? 0 : x >= 0x3e && x <= 0xa9 ? 1 : x >= 0xaa && x <= 0xda ? 2 : -1;
  const row = y >= 8 && y <= 0x47 ? 0 : y >= 0x48 && y <= 0x7c ? 1 : -1;
  return col < 0 || row < 0 ? 0 : [[0xf0, 0xf2, 0xf1], [0xf4, 0xf3, 0xf5]][row]![col]!;
}

/** the portrait file of a roster place (`R+0x8C20`); `names` are the program's five, in the order of its table */
export function faceFile(roster: number, names: readonly string[]): string {
  return roster < 0x14 ? `${names[roster >> 2] ?? ''}${(roster & 3) + 1}.fac` : `hire${roster - 0x14}.fac`;
}
