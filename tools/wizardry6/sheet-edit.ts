/**
 * Wizardry 6 (Amiga): the character sheet's EDIT command (game-rules section 34, pass 29): rename, portrait, profession change. Original
 * TypeScript derived from the disassembly only, diffed against the game under Unicorn (oracle/sheet.py -> the sheet vectors).
 *
 *  - `editMenu`: LAB_14F6; `rename`: LAB_14F4; `portraitScreen`: LAB_14E8 (LAB_14DA loads, LAB_14E5 draws); `professionChange`: LAB_14D3
 *    (LAB_149A the professions offered, LAB_14C3 the race limits, LAB_14B0 the class minimums, then the EQUIP screen).
 *
 * The strings the rules use are read from the user's `Bane` (`readSheetClassTables`); none is stored here.
 */
import { caseOperands, switchTargets } from './chargen';
import { loadPortrait, printMessage, type W6Win } from './screen';
import { MD } from './combat-menu';
import { SD, drawSheet, equipScreen, input, lineInput, menu, panelFrame, positionOf, type SheetCtx, type SheetGen } from './sheet';

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const P = (c: SheetCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const u8 = (c: SheetCtx, i: number, o: number) => c.m.u8(P(c, i) + o);
const w8 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w8(P(c, i) + o, v & 0xff);
const w16 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w16(P(c, i) + o, v & 0xffff);

/** message ids */
export const EDIT_MSG = { menu: 0x28a, professions: 0x77, title: 0x294, title2: 0x295, portrait: 0x458, portrait2: 0x459, name: 0x468 } as const;

/** the class tables the skill pages and the profession change use */
export interface SheetClassTables {
  /** LAB_165C: per class the four availability strings ('1' = listed) of 10, 7, 5 and 8 skills */
  skillAvail: string[][];
  /** LAB_149A: per class the seven attribute letters a member needs to be offered it */
  prof: string[];
  /** LAB_14C3: per race the seven attribute letters a change lowers to */
  raceLim: string[];
  /** LAB_14B0: per class the seven attribute letters a change raises to */
  classMin: string[];
}
/** switch sites (CODE offsets) whose cases name the strings */
export const SHEET_SWITCHES = { prof: 0x37c20, raceLim: 0x37f9a, classMin: 0x37dfa, skillAvail: 0x3cfdc } as const;

export function readSheetClassTables(code: Uint8Array): SheetClassTables {
  const str = (o: number, n: number) => String.fromCharCode(...code.subarray(o, o + n));
  const cases = (k: keyof typeof SHEET_SWITCHES) => switchTargets(code, SHEET_SWITCHES[k]).map((t) => caseOperands(code, t).peas);
  const first = (k: keyof typeof SHEET_SWITCHES) => cases(k).map((p) => str(p[0]!, 7));
  return {
    skillAvail: cases('skillAvail').map((p) => p.slice().reverse().map((o, i) => str(o, [10, 7, 5, 8][i]!))),
    prof: first('prof'), raceLim: first('raceLim'), classMin: first('classMin'),
  };
}

/** the value a letter stands for, as the game compares it (16-bit unsigned: below 'A' is very large) */
const letter = (s: string, k: number) => (s8(s.charCodeAt(k)) - 0x41) & 0xffff;

/** LAB_14F4(low, member): a new name of up to 7 characters; an empty line keeps the old one */
export function* rename(c: SheetCtx, low: W6Win, ch: number): SheetGen<void> {
  const { s } = c;
  s.fill(low, 0x20, 3, 0);
  s.flush();
  s.gotoxy(low, 1, 1);
  printMessage(s, EDIT_MSG.name, low, 0x12, c.msg);
  const x = low.cx, y = low.cy;
  s.gotoxy(low, x, y); s.putsText(low, ' '.repeat(8), 0);      // LAB_0020
  s.gotoxy(low, x, y);
  const name = yield* lineInput(c, low, 7, false);
  if (name.length) [...name, 0].forEach((b, k) => w8(c, ch, k, b));
}

/** LAB_14E8(low, member): the 42 portraits; previous, next, done */
export function* portraitScreen(c: SheetCtx, low: W6Win, ch: number): SheetGen<void> {
  const { s, m } = c;
  const panel = s.create(0x14, 4, 0x14, 0x10, 0x1e, -1, 0, 0);
  s.fill(panel, 0x20, 3, 0);
  s.begin(panel);
  panelFrame(c, panel);
  s.end(panel);
  s.fill(low, 0x20, 3, 0);
  s.flush();
  s.gotoxy(low, 9, 1); printMessage(s, EDIT_MSG.portrait, low, 0x12, c.msg);
  s.gotoxy(low, 12, 2); printMessage(s, EDIT_MSG.portrait2, low, 0x12, c.msg);
  ([[9, 1], [10, 1], [18, 2]] as const).forEach(([x, y], k) => {
    const a = c.a4 + MD.regions + 4 * k;
    m.w8(a, low.x + x); m.w8(a + 1, low.y + y); m.w8(a + 2, low.x + x); m.w8(a + 3, low.y + y);
  });
  [0xff, 0, 0, 0].forEach((b, k) => m.w8(c.a4 + MD.regions + 12 + k, b));
  let shown = -1, k = 0;
  const pos = s16(m.u16(c.a4 + SD.orderB + 2 * ch));
  do {
    const id = u8(c, ch, 412);
    if (id !== shown) {
      if (c.wport) loadPortrait(s.fonts, c.wport as Uint8Array[], id, pos);
      shown = id;
    }
    for (let r = 0; r < 3; r++) {                               // LAB_14E5
      s.gotoxy(panel, 8, 6 + r);
      for (let i = 0; i < 3; i++) s.putTile(panel, (pos * 9 + 72 + r * 3 + i) & 0xff, 2);
    }
    k = yield* input(c, 'portrait');
    if (s16(m.u16(c.a4 + MD.clicked)) === 1) k = [1, 3, 5][k] ?? k;
    if (k === 1) w8(c, ch, 412, (u8(c, ch, 412) + 41) % 42);
    else if (k === 3) w8(c, ch, 412, (u8(c, ch, 412) + 1) % 42);
  } while (k !== 5);
  s.destroy(panel, 0);
}

/**
 * LAB_14D3(sheet, low, member): the professions the attributes allow (LAB_149A; one only for gender 1), the current one left out. A choice
 * sets the class, keeps the old level in +431 (below 250), level 1, spell tier 0, experience 0, lowers the attributes to the race's letters,
 * raises them to the class's, redraws the sheet and runs EQUIP.
 */
export function* professionChange(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  const { s } = c, t = c.classes();
  const attr = (k: number) => u8(c, ch, 300 + k);
  const elig = Array.from({ length: 14 }, (_, cls) => {
    if (cls === 8 && u8(c, ch, 414) !== 1) return 0;
    for (let k = 0; k < 7; k++) if (attr(k) < letter(t.prof[cls]!, k)) return 0;
    return 1;
  });
  const panel = s.create(0x14, 4, 0x14, 0x10, 0x1e, -1, 0, 0);
  s.fill(panel, 0x20, 3, 0);
  s.begin(panel);
  panelFrame(c, panel);
  s.end(panel);
  s.fill(low, 0x20, 3, 0);
  s.flush();
  const flags = [1, ...elig, -1];
  flags[u8(c, ch, 415) + 1] = 0;
  s.gotoxy(low, 4, 1); printMessage(s, EDIT_MSG.title, low, 0x12, c.msg);
  s.gotoxy(low, 6, 2); printMessage(s, EDIT_MSG.title2, low, 0x12, c.msg);
  const pick = yield* menu(c, panel, EDIT_MSG.professions, flags, 1, 1, 10, 11, 5, 0, 'menu');
  s.destroy(panel, 0);
  if (pick <= 0) return;
  const level = s16(c.m.u16(P(c, ch) + 36));
  w8(c, ch, 415, pick - 1);
  w8(c, ch, 431, level < 250 ? level : 0);
  w16(c, ch, 36, 1);
  w8(c, ch, 416, 0);
  w16(c, ch, 12, 0); w16(c, ch, 14, 0);
  const race = t.raceLim[u8(c, ch, 413)], cls = t.classMin[u8(c, ch, 415)];
  if (race) for (let k = 0; k < 7; k++) if (attr(k) > letter(race, k)) w8(c, ch, 300 + k, letter(race, k));
  if (cls) for (let k = 0; k < 7; k++) if (attr(k) < letter(cls, k)) w8(c, ch, 300 + k, letter(cls, k));
  drawSheet(c, win, low, ch, colours);
  yield* equipScreen(c, win, low, ch, colours);
}

/** LAB_14F6(sheet, low, member): rename, portrait, profession; the sheet is redrawn after each, until EXIT */
export function* editMenu(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  const { s } = c;
  let k = 0;
  do {
    s.fill(low, 0x20, 3, 0);
    s.flush();
    const flags = [1, 1, 1, 0, 1, -1];
    k = yield* menu(c, low, EDIT_MSG.menu, flags, 2, 1, 18, 2, 5, positionOf(flags, 4), 'menu');
    if (k === 0) yield* rename(c, low, ch);
    else if (k === 1) yield* portraitScreen(c, low, ch);
    else if (k === 2) yield* professionChange(c, win, low, ch, colours);
    drawSheet(c, win, low, ch, colours);
  } while (k !== 4);
}

