/**
 * Wizardry 6 (Amiga): the skill pages (game-rules section 34, pass 29): the sheet's SKILL command and the level-up's point spending. Original
 * TypeScript derived from the disassembly only, diffed against the game under Unicorn (oracle/sheet.py -> the sheet and level-up vectors).
 *
 *  - `skillPage`: LAB_165C (CODE+0x3cdea) with LAB_162F: one of the four pages of a member's skills.
 *  - `skillView`: LAB_143E (CODE+0x34828): the sheet's SKILL, the pages only looked at.
 *  - `spendScreen`: LAB_16A4 with LAB_1645 (CODE+0x3c804): the level-up's points, spent page by page until none is left.
 */
import { printMessage, type W6Win } from './screen';
import { MD } from './combat-menu';
import { load } from './options-menu';
import { announce } from './levelup';
import { cell, input, menu, num, positionOf, type SheetCtx, type SheetGen } from './sheet';

const s16 = (v: number) => (v << 16) >> 16;
const P = (c: SheetCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const u8 = (c: SheetCtx, i: number, o: number) => c.m.u8(P(c, i) + o);
const w8 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w8(P(c, i) + o, v & 0xff);
const sound = (c: SheetCtx, n: number) => c.fx.push(['jt-32634', (n & 0xffff).toString(16).padStart(4, '0')]);

/** message ids */
export const SKILL_MSG = { pages: 600, names: 0x157c, points: 0x159a, spendTitle: 0x25d, keys: 0x25e, keys2: 0x25f, more: 0x260, none: 0x261 } as const;
/** per page: the two heading tiles of font 4 (less one), the first and last skill, the names' colour (instruction immediates of LAB_165C) */
const PAGES: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [1, 1, 0, 9, 2], [0x24, 0x25, 10, 16, 14], [0x24, 0x25, 17, 21, 12], [0x21, 0x21, 22, 29, 11]];
/** the first skill of each of the four availability strings (LAB_162F) */
const STRING_AT = [0, 10, 17, 22] as const;
/** a member with a skill of page 2 has it offered; else it is skipped */
function special(c: SheetCtx, ch: number): boolean {
  for (let k = 17; k < 22; k++) if (u8(c, ch, 308 + k) > 0) return true;
  return false;
}

/** LAB_165C(win, low, member, page, map): a skill is listed when the class's string has '1' there or the skill is above 0. Returns the count. */
export function skillPage(c: SheetCtx, win: W6Win, ch: number, page: number, map: number[]): number {
  return drawSkillPage(c, win, P(c, ch), c.classes().skillAvail[u8(c, ch, 415)] ?? [], page, map);
}

/** the page's drawing on the record at `rec` with the class's four strings: LAB_165C, and the creation screen's LAB_10B8 (the same picture) */
export function drawSkillPage(c: Pick<SheetCtx, 's' | 'm' | 'msg'>, win: W6Win, rec: number, strings: readonly string[], page: number, map: number[]): number {
  const { s } = c;
  const at = (o: number) => c.m.u8(rec + o);
  const shown: boolean[] = new Array(30).fill(false);
  strings.forEach((str, g) => { for (let k = 0; k < str.length; k++) shown[STRING_AT[g]! + k] = str[k] === '1' || at(308 + STRING_AT[g]! + k) > 0; });
  s.fill(win, 0, 1, 0);
  const t = (x: number, y: number, v: number) => cell(win, x, y, v);
  t(0, 0, 0x0e); t(19, 0, 0x0a); t(0, 15, 0x0b); t(19, 15, 8);
  for (let x = 1; x < 19; x++) { t(x, 0, 0x0c); t(x, 2, 0x0c); t(x, 13, 0x0c); t(x, 15, 7); }
  for (let y = 1; y < 15; y++) { t(0, y, 0x0d); t(19, y, 5); }
  t(0, 2, 0x21); t(0, 9, 0x0f); t(0, 11, 0x0f); t(0, 13, 0x10); t(19, 2, 0x0a); t(19, 13, 0x0a);
  s.begin(win);
  s.gotoxy(win, 1, 1); s.putsTile(win, ' '.repeat(18), 3);
  s.gotoxy(win, 6, 1); printMessage(s, SKILL_MSG.pages + page, win, 0x12, c.msg);
  const [left, right, first, last, colour] = PAGES[page]!;
  s.gotoxy(win, 2, 1); s.putTile(win, left + 1, 4);
  s.gotoxy(win, 17, 1); s.putTile(win, right + 1, 4);
  let n = 0;
  for (let k = first; k <= last; k++) {
    if (!shown[k]) continue;
    s.gotoxy(win, 1, n + 3); printMessage(s, SKILL_MSG.names + k, win, colour, c.msg);
    s.gotoxy(win, 16, n + 3); num(c as SheetCtx, win, at(308 + k), 3, 1);
    map[n] = k;
    n++;
  }
  s.gotoxy(win, 1, 14); printMessage(s, SKILL_MSG.points, win, 9, c.msg);
  s.gotoxy(win, 16, 14); num(c as SheetCtx, win, at(424), 3, 1);
  s.end(win);
  s.redraw(win);
  return n;
}

/** LAB_143E(low, member): the four pages (the third only with one of its skills), until EXIT */
export function* skillView(c: SheetCtx, low: W6Win, ch: number): SheetGen<void> {
  const { s } = c;
  const sp = special(c, ch);
  const win = s.create(0x14, 4, 0x14, 0x10, 0x19, -1, 0, 0);
  let page = 0;
  do {
    const map: number[] = [], n = skillPage(c, win, ch, page, map);
    const flags = [1, 1, 1, 1, 1, -1];
    flags[page] = 0;
    if (!sp) flags[2] = 0;
    const sel = positionOf(flags, page + 1 === 2 && !sp ? page + 2 : page + 1);
    s.fill(low, 0x20, 3, 0);
    s.redraw(low);
    page = yield* menu(c, low, SKILL_MSG.pages, flags, 2, 1, 10, 2, 5, sel, 'menu', { page, list: map.slice(0, n) });
  } while (page !== 4);
  s.fill(low, 0x20, 3, 0);
  s.destroy(win, 1);
}

/** LAB_1645(low, win, member, page, map, count): the points moved on one page; NEXT ends it. Only points given on this visit can be taken back. */
function* spendPage(c: SheetCtx, low: W6Win, win: W6Win, ch: number, map: number[], count: number, page: number): SheetGen<void> {
  const { s, m } = c;
  let points = u8(c, ch, 424);
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  s.gotoxy(low, 2, 1); printMessage(s, SKILL_MSG.keys, low, 0x12, c.msg);
  low.cx = (low.cx + 3) & 0xff;
  printMessage(s, SKILL_MSG.keys2, low, 0x12, c.msg);
  const added = new Map<number, number>();
  let cur = 0;
  const region = (k: number, x: number, y: number) => {
    const a = c.a4 + MD.regions + 4 * k;
    m.w8(a, x); m.w8(a + 1, y); m.w8(a + 2, x); m.w8(a + 3, y);
  };
  region(0, low.x + 2, low.y + 1); region(1, low.x + 3, low.y + 1); region(2, low.x + 22, low.y + 1); region(3, low.x + 23, low.y + 1);
  region(4, low.x + 13, low.y + 2);
  m.w8(c.a4 + MD.regions + 20, 0xff); m.w8(c.a4 + MD.regions + 21, 0); m.w8(c.a4 + MD.regions + 22, 0); m.w8(c.a4 + MD.regions + 23, 0);
  const cursor = (ch_: number, colour: number) => { s.gotoxy(win, 15, cur + 3); s.putText(win, ch_, colour); };
  const show = (y: number, v: number) => { s.gotoxy(win, 16, y); num(c, win, v, 3, 1); };
  cursor(0x64, 4);
  let k = 0;
  do {
    s.gotoxy(low, 7, 2); printMessage(s, points > 0 ? SKILL_MSG.more : SKILL_MSG.none, low, 0x12, c.msg);
    region(4, low.x + (points > 0 ? 13 : 18), low.y + 2);
    k = yield* input(c, 'spend', { pick: { page, list: map.slice(0, count), sel: cur, amount: points, given: Array.from({ length: count }, (_, i) => added.get(i) ?? 0) } });
    if (s16(m.u16(c.a4 + MD.clicked)) === 1) k = [1, 3, 2, 4, 5][k] ?? k;
    const at = 308 + (map[cur] ?? 0), given = added.get(cur) ?? 0;
    if (k === 1) {
      if (given > 0) {
        w8(c, ch, at, u8(c, ch, at) - 1); added.set(cur, given - 1); points++;
        sound(c, 1); show(cur + 3, u8(c, ch, at)); show(14, points);
      } else sound(c, 0);
    } else if (k === 3) {
      if (u8(c, ch, at) < 100 && points > 0) {
        w8(c, ch, at, u8(c, ch, at) + 1); added.set(cur, given + 1); points--;
        sound(c, 1); show(cur + 3, u8(c, ch, at)); show(14, points);
      } else sound(c, 0);
    } else if (k === 2 || k === 4) {
      cursor(0x20, 7);
      cur = k === 2 ? (cur > 0 ? cur - 1 : count - 1) : cur + 1 < count ? cur + 1 : 0;
      cursor(0x64, 4);
    }
  } while (k !== 5);
  cursor(0x20, 7);
  w8(c, ch, 424, points);
}

/** LAB_16A4(low, member): the pages in turn until the level's points are spent */
export function* spendScreen(c: SheetCtx, low: W6Win, ch: number): SheetGen<void> {
  const { s } = c;
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  announce(c, low, load(c, SKILL_MSG.spendTitle), 1);
  const win = s.create(0x14, 4, 0x14, 0x10, 0x19, -1, 0, 0);
  const sp = special(c, ch), map: number[] = [];
  let page = 0;
  do {
    const n = skillPage(c, win, ch, page, map);
    yield* spendPage(c, low, win, ch, map, n, page);
    page = (page + 1) % 4;
    if (page === 2 && !sp) page++;
  } while (u8(c, ch, 424) > 0);
  s.destroy(win, 0);
}

