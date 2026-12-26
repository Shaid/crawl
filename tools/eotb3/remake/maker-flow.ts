/**
 * Making a party of four in the maker's order: a box, race and sex, class, alignment, the roll, a face, the sheet with
 * its buttons (roll again, change the numbers, another face, keep), the name; the party sets out when four stand. The
 * drawing, the face row and the editor are the compared ports (`maker-draw.ts`), the rolls, gear and first spells
 * `chargen.ts`. The order of the screens and their clicks and keys are read from the program (6000:0688, 03bc, 0db6,
 * 0ec6; code grade). Ours: Escape on the party screen goes back to the menu (the program has no way out), the mark
 * that the keys move, the name line, and going back with Escape or the right button.
 */
import { C, DS, type Maker } from './chargen.ts';
import * as draw from './maker-draw.ts';
import { farOf, makerMemory, type MakerData } from './maker.ts';

export type Step =
  | { at: 'pick' } | { at: 'leave' }
  | { at: 'view'; slot: number }
  | { at: 'race'; slot: number } | { at: 'class'; slot: number } | { at: 'alignment'; slot: number }
  | { at: 'faces'; slot: number; faces: draw.Faces }
  | { at: 'sheet'; slot: number }
  | { at: 'modify'; slot: number; editor: draw.Editor }
  | { at: 'name'; slot: number; name: string };
/** `line`: the list line or button the keys stand on; `keys`: the last input was a key */
export interface Making {
  g: Maker; t: draw.ScreenTables; far: (segment: number, offset: number) => number;
  step: Step; line: number; keys: boolean;
}
export type Input = { key: number } | { press: [number, number]; right?: boolean };
export type Done = { file: Uint8Array } | 'quit' | null;

export interface MakerScreen {
  at: Step['at']; ops: draw.Op[];
  /** the remake's mark for the keys */ mark: [number, number, number, number] | null;
  /** where the stars turn while a member is being made */ stars: [number, number] | null;
  /** the remake's own lines */ lines: { text: string; x: number; y: number }[];
}

const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4b00, RIGHT = 0x4d00, ENTER = 13, ESC = 27, BACKSPACE = 8, SPACE = 32;
/** the small box under the class and alignment lists */
const BACK = { x: 0x108, y: 0xab, w: 0x28, h: 0x11 };

export function screenTables(data: MakerData): draw.ScreenTables {
  const far = farOf(data);
  const rows = (segment: number, count: number, size: number, stride = size) => Array.from({ length: count }, (_, i) => Array.from({ length: size }, (_, k) => far(segment, stride * i + k)));
  return { buttons: rows(0x2367, 17, 9), rects: rows(0x2363, 16, 4), hits: rows(0x234e, 42, 5, 8) };
}

export function openMaker(data: MakerData, seed: number): Making {
  const g = makerMemory(data, seed);
  // what the program's start-up sets: the text window of the panel, the fonts' sizes and the screen's colours
  g.w16(draw.A.window, g.u16(draw.A.windows + 32)); g.w16(draw.A.window + 2, g.u16(draw.A.windows + 34));
  g.w8(draw.A.fontWidth, 6); g.w8(draw.A.fontHeight, 8); g.w16(draw.A.colours, 3);
  g.w16(DS.member, 0);
  return { g, t: screenTables(data), far: farOf(data), step: { at: 'pick' }, line: 0, keys: false };
}

const cursor = (g: Maker) => g.u16(DS.member);
const complete = (g: Maker) => [0, 1, 2, 3].every(n => draw.named(g, n));
const scratch = (m: Making) => { m.g.w8(draw.A.keys, 0); return draw.context(m.g, m.t); };
const listScreen = (c: draw.Ctx, s: { at: string; slot: number }) => (s.at === 'race' ? draw.raceScreen(c, s.slot)
  : s.at === 'class' ? draw.classScreen(c, c.g.s8(c.g.at(s.slot) + C.sexRace))
    : draw.alignmentScreen(c, c.g.s8(c.g.at(s.slot) + C.cls)));
const sexOf = (g: Maker, slot: number) => g.s8(g.at(slot) + C.sexRace) % 2;

export function makerScreen(m: Making): MakerScreen {
  const g = m.g, s = m.step, c = draw.context(g, m.t), lines: MakerScreen['lines'] = [];
  g.w8(draw.A.keys, m.keys ? 1 : 0);
  let mark: MakerScreen['mark'] = null;
  const box = (i: number): MakerScreen['mark'] => { const h = m.t.hits[i]; return h ? [h[0]! * 8, h[1]!, h[2]!, h[3]!] : null; };
  if (s.at === 'pick') draw.prompt(c);
  else draw.slots(c);
  const was = cursor(g);
  for (let n = 0; n < 4; n++) if (draw.named(g, n)) {
    g.w16(DS.member, n);
    draw.slotPicture(c, 0);
    draw.slotName(c, n, draw.cstr(g, g.at(n) + C.name).length, 2);
  }
  g.w16(DS.member, was);
  if (s.at === 'pick') { if (m.keys) mark = box(was); }
  else if (s.at === 'leave') {                                  // the empty panel under our question
    c.ops.push(['copy', 0, 0, 0x12, 0x40, 0x14, 0x80, 2, 0]);
    lines.push({ text: 'Back to the menu?', x: 156, y: 92 }, { text: 'The party is lost.', x: 156, y: 102 }, { text: 'Y or N', x: 156, y: 120 });
  } else if (s.at === 'view') draw.view(c, s.slot);
  else if (s.at === 'race' || s.at === 'class' || s.at === 'alignment') {
    const menu = listScreen(c, s), r = draw.A.menus + 16 * (s.at === 'race' ? 1 : s.at === 'class' ? 2 : 3);
    if (m.keys && menu.lines[m.line] !== undefined) c.ops.push(['plain', 0, menu.lines[m.line]!, menu.x, menu.y + menu.step * m.line, g.u16(r + 12), 0]);
  } else if (s.at === 'faces') { draw.facesPicture(c, s.faces); if (m.keys) mark = [s.faces.hl * 32 + 0xb0, 0x42, 32, 32]; }
  else if (s.at === 'sheet') { draw.sheet(c, s.slot, 1); if (m.keys) mark = box(0x1b + m.line); }
  else if (s.at === 'modify') draw.editorPicture(c, s.editor);
  else {
    draw.sheet(c, s.slot, 0);
    c.ops.push(['text', 0, draw.cstr(g, 0x471), 0x95, 0x64, 9, 0], ['text', 0, s.name, 0x18 * 8, 0x64, 0xf, 0]);
  }
  return {
    at: s.at, ops: c.ops, mark, lines,
    stars: s.at === 'pick' || s.at === 'leave' || s.at === 'view' ? null : [g.s16(draw.A.boxX + 2 * s.slot), g.s16(draw.A.boxY + 2 * s.slot) + 1],
  };
}

function roll(m: Making, slot: number): void {
  m.g.w16(DS.member, slot);
  m.g.rollCharacter(slot, m.far);
}
function toFaces(m: Making, slot: number): Step {
  const sex = sexOf(m.g, slot);
  m.g.w16(draw.A.sex, sex);
  return { at: 'faces', slot, faces: draw.openFaces(scratch(m), slot, sex) };
}
/** the four set out: gear, first spells, and the party file the game reads */
function finish(g: Maker, far: (segment: number, offset: number) => number): Done {
  g.startingGear(far);
  g.firstSpells();
  g.settle();
  g.w16(DS.member, 0);
  return { file: g.partyFile() };
}

/** one key or press. Returns when the party is made or given up */
export function makerInput(m: Making, i: Input): Done {
  const s = m.step, g = m.g;
  const key = 'key' in i ? i.key : null, letter = key !== null && key < 128 ? String.fromCharCode(key).toUpperCase() : '';
  m.keys = key !== null;
  const press = 'press' in i ? i.press : null, right = 'press' in i && !!i.right;
  const within = (x: number, y: number, w: number, h: number) => !!press && press[0] >= x && press[0] < x + w && press[1] >= y && press[1] < y + h;
  /** which of the program's press boxes from `from` is under the pointer */
  const hit = (from: number, count: number) => {
    if (!press || right) return -1;
    for (let k = 0; k < count; k++) { const h = m.t.hits[from + k]; if (h && within(h[0]! * 8, h[1]!, h[2]!, h[3]!)) return k; }
    return -1;
  };
  const next = (step: Step) => { m.step = step; m.line = 0; };
  const moveCursor = (): boolean => {
    if (key !== LEFT && key !== RIGHT && key !== UP && key !== DOWN) return false;
    g.w16(DS.member, cursor(g) ^ (key === LEFT || key === RIGHT ? 1 : 2));
    return true;
  };
  const select = () => { const n = cursor(g); next(draw.named(g, n) ? { at: 'view', slot: n } : { at: 'race', slot: n }); };
  const take = key === ENTER || key === SPACE;

  if (s.at === 'pick') {
    if (moveCursor()) return null;
    if (key === ESC) { if (![0, 1, 2, 3].some(n => draw.named(g, n))) return 'quit'; next({ at: 'leave' }); return null; }
    if (letter === 'P' && complete(g)) return finish(g, m.far);
    if (take) select();
    const at = hit(0, 5);
    if (at === 4 && complete(g)) return finish(g, m.far);
    if (at >= 0 && at < 4) { g.w16(DS.member, at); select(); }
  } else if (s.at === 'leave') {
    if (letter === 'Y') return 'quit';
    if (letter === 'N' || key === ESC || right) next({ at: 'pick' });
  } else if (s.at === 'view') {
    if (moveCursor()) { const n = cursor(g); next(draw.named(g, n) ? { at: 'view', slot: n } : { at: 'pick' }); return null; }
    if (letter === 'P' && complete(g)) return finish(g, m.far);
    const at = hit(0, 7);
    if (at >= 0 && at < 4) { g.w16(DS.member, at); next(draw.named(g, at) ? { at: 'view', slot: at } : { at: 'pick' }); }
    else if (at === 4 && complete(g)) return finish(g, m.far);
    else if (at === 6) {                                        // delete: the box is made anew at once
      draw.deleteMember(scratch(m), s.slot);
      next({ at: 'race', slot: s.slot });
    } else if (at === 5 || take || key === ESC || right) next({ at: 'pick' });
  } else if (s.at === 'race' || s.at === 'class' || s.at === 'alignment') {
    const menu = listScreen(scratch(m), s), count = menu.lines.length;
    let taken = -1;
    if (key === UP || key === DOWN) m.line = (m.line + (key === UP ? count - 1 : 1)) % count;
    else if (take) taken = m.line;
    else if (!right && within(menu.x, menu.y, menu.w, menu.step * count)) taken = Math.floor((press![1] - menu.y) / menu.step);
    if (key === ESC || key === BACKSPACE || right || (s.at !== 'race' && within(BACK.x, BACK.y, BACK.w, BACK.h))) {
      next(s.at === 'race' ? { at: 'pick' } : { at: s.at === 'class' ? 'race' : 'class', slot: s.slot });
      return null;
    }
    const value = menu.values[taken];
    if (value === undefined) return null;
    if (s.at === 'race') { g.w8(g.at(s.slot) + C.sexRace, value); next({ at: 'class', slot: s.slot }); }
    else if (s.at === 'class') { g.w8(g.at(s.slot) + C.cls, value); next({ at: 'alignment', slot: s.slot }); }
    else { g.w8(g.at(s.slot) + C.alignment, value); roll(m, s.slot); next(toFaces(m, s.slot)); }
  } else if (s.at === 'faces') {
    const at = hit(0x15, 6);
    const code = at >= 0 ? 0x8001 + at : key === LEFT ? draw.KEY.left : key === RIGHT ? draw.KEY.right : take ? draw.KEY.take : 0;
    if (!code) return null;
    g.w8(draw.A.keys, m.keys ? 1 : 0);
    if (draw.facesInput(draw.context(g, m.t), s.faces, sexOf(g, s.slot), code)) next({ at: 'sheet', slot: s.slot });
  } else if (s.at === 'sheet') {
    if (key === LEFT || key === UP) m.line = (m.line + 3) % 4;
    else if (key === RIGHT || key === DOWN) m.line = (m.line + 1) % 4;
    const at = take ? m.line : hit(0x1b, 4);
    if (at === 0) roll(m, s.slot);
    else if (at === 1) next({ at: 'modify', slot: s.slot, editor: draw.openEditor(scratch(m), s.slot) });
    else if (at === 2) next(toFaces(m, s.slot));
    else if (at === 3) next({ at: 'name', slot: s.slot, name: '' });
  } else if (s.at === 'modify') {
    const at = hit(0x1f, 10);
    const code = at >= 0 ? 0x8001 + at : right || take || key === ESC ? 0x800a
      : key === UP ? draw.KEY.up : key === DOWN ? draw.KEY.down : key === LEFT ? 0x0c : key === RIGHT ? 0x0d : 0;
    if (code && !draw.editorInput(scratch(m), s.editor, code)) next({ at: 'sheet', slot: s.slot });
  } else if (key === ENTER && s.name.trim()) {
    const at = g.at(s.slot) + C.name, name = s.name.trim();
    for (let k = 0; k < 11; k++) g.w8(at + k, k < name.length ? name.charCodeAt(k) : 0);
    next({ at: 'pick' });
  } else if (key === BACKSPACE) s.name = s.name.slice(0, -1);
  else if (key === ESC) next({ at: 'sheet', slot: s.slot });
  else if (key !== null && key >= 32 && key < 127 && s.name.length < 10) s.name += String.fromCharCode(key);
  return null;
}

/** what a saved state keeps of the maker: where it stands and the bytes of its data segment that changed */
export interface SavedMaking { step: Step; line: number; keys: boolean; changed: [number, number[]][] }
export function saveMaker(data: MakerData, m: Making): SavedMaking {
  const base = makerMemory(data, 0).m, changed: SavedMaking['changed'] = [];
  for (let o = 0; o < base.length; o++) {
    if (base[o] === m.g.m[o]) continue;
    const last = changed[changed.length - 1];
    if (last && last[0] + last[1].length === o) last[1].push(m.g.m[o]!);
    else changed.push([o, [m.g.m[o]!]]);
  }
  return { step: m.step, line: m.line, keys: m.keys, changed };
}
export function restoreMaker(data: MakerData, s: SavedMaking): Making {
  const g = makerMemory(data, 0);
  for (const [o, b] of s.changed) g.m.set(b, o);
  return { g, t: screenTables(data), far: farOf(data), step: s.step, line: s.line, keys: s.keys };
}
