/**
 * Making a party of four in EOB2's order: a box, race and sex, class, alignment, the roll, a face, the sheet with its
 * buttons (roll again, change the numbers, another face, keep), the name; PLAY when four stand. The drawing and the
 * steps of the face row and the editor are the harnessed ports (`../create-draw.ts`), the rolls, gear and first spells
 * `../create.ts`; the order of the screens and their keys are read from the program (+0x266F, +0x2392, +0x0DC7,
 * +0x0ED6), not harnessed. The first question (new party, saved party or the first game's) is the remake's, as are
 * the two lists behind the third answer; the program's screen for choosing the four is not ported, only its rule.
 */
import * as create from '../create.ts';
import * as draw from '../create-draw.ts';
import { CH } from '../items.ts';
import { recalcArmor } from '../party.ts';
import { eob1Members } from '../transfer.ts';
import type { Game2 } from './rules.ts';

export type Creation =
  | { at: 'ask' }
  /** where the first game's party is to come from */
  | { at: 'source' }
  /** which four of it go: `save` is that game's `EOBDATA.SAV` in base64, `chosen` a bit for each member */
  | { at: 'transfer'; label: string; save: string; chosen: number }
  | { at: 'pick' }
  | { at: 'view'; slot: number }
  | { at: 'race'; slot: number }
  | { at: 'class'; slot: number }
  | { at: 'alignment'; slot: number }
  | { at: 'faces'; slot: number; faces: draw.Faces }
  | { at: 'sheet'; slot: number }
  | { at: 'modify'; slot: number; editor: draw.Editor }
  | { at: 'name'; slot: number; name: string };
/** `step`: the screen; `line`: the list line or button the keys stand on; `keys`: the last input was a key */
export interface Making { step: Creation; line: number; keys: boolean; /** saved games of the first game to take a party from; the front end offers them, a save of this game does not keep them */ offers?: Offer[] }
export interface Offer { label: string; /** `EOBDATA.SAV`, or the same parts of it, in base64 */ save: string }
export type Input = { key: 'up' | 'down' | 'left' | 'right' | 'take' | 'back' } | { press: [number, number]; right?: boolean } | { char: string };
export type Done = 'made' | 'saved' | { save: Uint8Array; chosen: number } | null;

/** what the picture is made of */
export interface CreateView {
  at: Creation['at'];
  ops: draw.Op[]; mark: [number, number, number, number] | null; portraits: number[];
  /** the front end has said what it has to offer */ offered: boolean;
  /** where the stars turn while a member is being made */ stars: [number, number] | null;
  /** the remake's own lines, drawn over the picture */ lines: { text: string; x: number; y: number; lit: boolean }[];
}

const rec = create.member;
const named = (g: Game2, c: number) => g.u8(rec(c) + create.C.name) !== 0;
const complete = (g: Game2) => [0, 1, 2, 3].every(c => named(g, c));
const ASK = ['New party', 'Saved party', 'First game party'];
const askBox = (i: number) => ({ x: 156, y: 90 + 14 * i });
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
/** the lines of the two lists behind 'First game party', one under the other */
const listBox = (i: number) => ({ x: 156, y: 62 + 12 * i });
/** the members of the save that are in its party, by their number in it */
const inParty = (save: string) => eob1Members(unb64(save)).map((m, c) => ({ ...m, c })).filter(m => m.present);
const bits = (v: number) => [0, 1, 2, 3, 4, 5].filter(c => v & (1 << c)).length;
function listLines(m: Making): { text: string; on: boolean }[] {
  const s = m.step;
  if (s.at === 'source') return [...(m.offers ?? []).map(o => ({ text: o.label, on: true })), ...(m.offers?.length ? [] : [{ text: 'No saved game', on: false }]), { text: 'Back', on: true }];
  if (s.at !== 'transfer') return [];
  return [...inParty(s.save).map(p => ({ text: `${s.chosen & (1 << p.c) ? '+' : '-'} ${p.name}`, on: true })),
    { text: `Take ${bits(s.chosen)} of 4`, on: bits(s.chosen) === 4 }, { text: 'Back', on: true }];
}
const BACK = { x: 0x108, y: 0xab, w: 0x28, h: 0x11 };

export function openCreation(g: Game2, ask: boolean): Making {
  g.d.fill(0, rec(0), rec(0) + 6 * CH.size);
  g.d.fill(0, draw.A.faces, draw.A.faces + 4);
  g.w16(draw.A.cursor, 0);
  g.w8(0x6288, 8);                                              // the size of the program's large font, FONT8
  g.w8(0x6289, 8);
  return { step: ask ? { at: 'ask' } : { at: 'pick' }, line: 0, keys: false };
}

const cursor = (g: Game2) => g.u16(draw.A.cursor);
const scratch = (g: Game2, t: draw.CreateTables) => { g.w8(draw.A.keys, 0); return draw.context(g, t); };
const listScreen = (c: draw.Ctx, s: { at: string; slot: number }, marked: boolean) => (s.at === 'race' ? draw.raceScreen(c, s.slot, marked)
  : s.at === 'class' ? draw.classScreen(c, c.g.s8(rec(s.slot) + create.C.sexRace), marked)
    : draw.alignmentScreen(c, c.g.s8(rec(s.slot) + create.C.cls), marked));

export function createView(g: Game2, t: draw.CreateTables, m: Making): CreateView {
  const s = m.step, c = draw.context(g, t), lines: CreateView['lines'] = [];
  g.w8(draw.A.keys, m.keys ? 1 : 0);
  let mark: CreateView['mark'] = null;
  const box = (i: number): CreateView['mark'] => { const h = t.hits[i]; return h ? [h[0]! * 8, h[1]!, h[2]!, h[3]!] : null; };
  if (s.at === 'pick') draw.prompt(c);
  else draw.slots(c);
  const was = cursor(g);
  for (let n = 0; n < 4; n++) if (named(g, n)) {
    g.w16(draw.A.cursor, n);
    draw.slotPicture(c, 0);
    draw.slotName(c, n, draw.cstr(g, rec(n) + create.C.name).length, 2);
  }
  g.w16(draw.A.cursor, was);
  if (s.at === 'ask') ASK.forEach((text, i) => lines.push({ text, ...askBox(i), lit: i === m.line }));
  else if (s.at === 'pick') { if (m.keys) mark = box(was); }
  else if (s.at === 'view') draw.view(c, s.slot);
  else if (s.at === 'source' || s.at === 'transfer') {
    const list = listLines(m);
    c.ops.push(['fill', 0x93, 56, 0x135, 62 + 12 * list.length, 0]);
    list.forEach((l, i) => lines.push({ text: l.text.slice(0, 18), ...listBox(i), lit: i === m.line }));
  }
  else if (s.at === 'race' || s.at === 'class' || s.at === 'alignment') {
    const menu = listScreen(c, s, false);
    if (m.keys && menu.lines[m.line] !== undefined) c.ops.push(['plain', 0, menu.lines[m.line]!, menu.x, menu.y + menu.step * m.line, g.u16(draw.A.menus + 16 * (s.at === 'race' ? 1 : s.at === 'class' ? 2 : 3) + 12), 0]);
  } else if (s.at === 'faces') { draw.facesPicture(c, s.faces); if (m.keys) mark = [s.faces.hl * 32 + 0xb0, 0x42, 32, 32]; }
  else if (s.at === 'sheet') { draw.sheet(c, s.slot, 1); if (m.keys) mark = box(0x1b + m.line); }
  else if (s.at === 'modify') draw.editorPicture(c, s.editor);
  else {
    draw.sheet(c, s.slot, 0);
    c.ops.push(['text', 0, draw.cstr(g, 0xad2), 0x95, 0x64, 9, 0], ['text', 0, `${s.name}_`, 0x18 * 8, 0x64, 0xf, 0]);
  }
  return {
    at: s.at, ops: c.ops, mark, lines, portraits: [0, 1, 2, 3].map(n => g.s8(rec(n) + 0x24)),
    offered: m.offers !== undefined,
    stars: s.at === 'ask' || s.at === 'source' || s.at === 'transfer' || s.at === 'pick' || s.at === 'view' ? null : [g.s16(draw.A.boxX + 2 * s.slot), g.s16(draw.A.boxY + 2 * s.slot) + 1],
  };
}

function roll(g: Game2, slot: number): void {
  g.w16(draw.A.cursor, slot);
  create.rollCharacter(g, slot);
  draw.abilityLimits(g);
}
function toFaces(g: Game2, t: draw.CreateTables, slot: number): Creation {
  const sex = g.s8(rec(slot) + create.C.sexRace) % 2;
  g.w16(draw.A.sex, sex);
  return { at: 'faces', slot, faces: draw.openFaces(scratch(g, t), slot, sex) };
}
/** the party of four sets out */
function finish(g: Game2, far: (segment: number, offset: number) => number): Done {
  create.startingGear(g, far, c => recalcArmor(g, c));
  create.firstSpells(g);
  create.settle(g);
  g.w16(draw.A.cursor, 0);
  return 'made';
}

/** one key, press or letter. Returns when the party is settled */
export function input(g: Game2, t: draw.CreateTables, far: (segment: number, offset: number) => number, m: Making, i: Input): Done {
  const s = m.step;
  if ('char' in i) {
    if (s.at === 'name') {
      if (i.char === 'Backspace') s.name = s.name.slice(0, -1);
      else if (/^[A-Za-z0-9 .'-]$/.test(i.char) && s.name.length < 10) s.name += i.char.toUpperCase();
    } else if (s.at === 'pick' && i.char.toUpperCase() === 'P' && complete(g)) return finish(g, far);
    return null;
  }
  const key = 'key' in i ? i.key : null;
  m.keys = key !== null;
  const press = 'press' in i ? i.press : null, right = 'press' in i && !!i.right;
  const within = (x: number, y: number, w: number, h: number) => !!press && press[0] >= x && press[0] < x + w && press[1] >= y && press[1] < y + h;
  /** which of the program's press boxes `from`.. is under the pointer */
  const hit = (from: number, count: number) => {
    for (let k = 0; k < count; k++) { const h = t.hits[from + k]; if (h && within(h[0]! * 8, h[1]!, h[2]!, h[3]!)) return k; }
    return -1;
  };
  const next = (step: Creation) => { m.step = step; m.line = 0; };
  const moveCursor = (): boolean => {
    if (key !== 'left' && key !== 'right' && key !== 'up' && key !== 'down') return false;
    g.w16(draw.A.cursor, cursor(g) ^ (key === 'left' || key === 'right' ? 1 : 2));
    return true;
  };
  const select = () => { const n = cursor(g); next(named(g, n) ? { at: 'view', slot: n } : { at: 'race', slot: n }); };

  if (s.at === 'ask') {
    if (key === 'up' || key === 'down') m.line = (m.line + (key === 'up' ? 2 : 1)) % 3;
    const at = key === 'take' ? m.line : ASK.findIndex((_, k) => within(askBox(k).x, askBox(k).y, 150, 11));
    if (at === 0) next({ at: 'pick' });
    if (at === 2) next({ at: 'source' });
    return at === 1 ? 'saved' : null;
  }
  if (s.at === 'source' || s.at === 'transfer') {
    const list = listLines(m), n = list.length;
    if (key === 'up' || key === 'down') m.line = (m.line + (key === 'up' ? n - 1 : 1)) % n;
    const at = key === 'take' ? m.line : list.findIndex((_, k) => within(listBox(k).x, listBox(k).y - 1, 150, 12));
    const back = key === 'back' || right || (at >= 0 && at === n - 1);
    if (s.at === 'source') {
      const offer = m.offers?.[at];
      if (back) next({ at: 'ask' });
      // the first four of the party are marked to begin with
      else if (offer) next({ at: 'transfer', label: offer.label, save: offer.save, chosen: inParty(offer.save).slice(0, 4).reduce((v, p) => v | (1 << p.c), 0) });
      return null;
    }
    if (back) { next({ at: 'source' }); return null; }
    if (at < 0) return null;
    const who = inParty(s.save)[at];
    if (who) { s.chosen ^= 1 << who.c; m.line = at; return null; }
    // the program lets exactly four go
    return at === n - 2 && bits(s.chosen) === 4 ? { save: unb64(s.save), chosen: s.chosen } : null;
  }
  if (s.at === 'pick') {
    if (moveCursor()) return null;
    if (key === 'take') select();
    const at = press ? hit(0, 5) : -1;
    if (at === 4 && complete(g)) return finish(g, far);
    if (at >= 0 && at < 4) { g.w16(draw.A.cursor, at); select(); }
  } else if (s.at === 'view') {
    if (moveCursor()) { const n = cursor(g); next(named(g, n) ? { at: 'view', slot: n } : { at: 'pick' }); return null; }
    const at = press ? hit(0, 7) : -1;
    if (at >= 0 && at < 4) { g.w16(draw.A.cursor, at); next(named(g, at) ? { at: 'view', slot: at } : { at: 'pick' }); }
    else if (at === 4 && complete(g)) return finish(g, far);
    else if (at === 6) {                                        // Delete: the box is made anew at once
      draw.deleteMember(scratch(g, t), s.slot);
      next({ at: 'race', slot: s.slot });
    } else if (at === 5 || key === 'take' || key === 'back' || right) next({ at: 'pick' });
  } else if (s.at === 'race' || s.at === 'class' || s.at === 'alignment') {
    const menu = listScreen(scratch(g, t), s, false), count = menu.lines.length;
    let taken = -1;
    if (key === 'up' || key === 'down') m.line = (m.line + (key === 'up' ? count - 1 : 1)) % count;
    else if (key === 'take') taken = m.line;
    else if (press && !right && within(menu.x, menu.y, menu.w, menu.step * count)) taken = Math.floor((press[1] - menu.y) / menu.step);
    if (key === 'back' || right || (s.at !== 'race' && within(BACK.x, BACK.y, BACK.w, BACK.h))) {
      if (s.at === 'race') next({ at: 'pick' });
      else next({ at: s.at === 'class' ? 'race' : 'class', slot: s.slot });
      return null;
    }
    const value = menu.values[taken];
    if (value === undefined) return null;
    if (s.at === 'race') { g.w8(rec(s.slot) + create.C.sexRace, value); next({ at: 'class', slot: s.slot }); }
    else if (s.at === 'class') { g.w8(rec(s.slot) + create.C.cls, value); next({ at: 'alignment', slot: s.slot }); }
    else { g.w8(rec(s.slot) + create.C.alignment, value); roll(g, s.slot); next(toFaces(g, t, s.slot)); }
  } else if (s.at === 'faces') {
    const at = press ? hit(0x15, 6) : -1;
    const code = at >= 0 ? 0x8001 + at : key === 'left' ? draw.KEY.left : key === 'right' ? draw.KEY.right : key === 'take' ? draw.KEY.take : 0;
    if (!code) return null;
    g.w8(draw.A.keys, m.keys ? 1 : 0);
    if (draw.facesInput(draw.context(g, t), s.faces, g.u16(draw.A.sex), code)) next({ at: 'sheet', slot: s.slot });
  } else if (s.at === 'sheet') {
    if (key === 'left' || key === 'up') m.line = (m.line + 3) % 4;          // the remake's mark for the keys
    else if (key === 'right' || key === 'down') m.line = (m.line + 1) % 4;
    const at = press ? hit(0x1b, 4) : key === 'take' ? m.line : -1;
    if (at === 0) roll(g, s.slot);
    else if (at === 1) next({ at: 'modify', slot: s.slot, editor: draw.openEditor(scratch(g, t), s.slot) });
    else if (at === 2) next(toFaces(g, t, s.slot));
    else if (at === 3) next({ at: 'name', slot: s.slot, name: '' });
  } else if (s.at === 'modify') {
    const at = press ? hit(0x1f, 10) : -1;
    const code = at >= 0 ? 0x8001 + at : right || key === 'take' || key === 'back' ? 0x800a
      : key === 'up' ? draw.KEY.up : key === 'down' ? draw.KEY.down : key === 'left' ? 0x0c : key === 'right' ? 0x0d : 0;
    if (code && !draw.editorInput(scratch(g, t), s.editor, code)) next({ at: 'sheet', slot: s.slot });
  } else if (key === 'take' && s.name.trim()) {
    const at = rec(s.slot) + create.C.name, name = s.name.trim();
    g.d.fill(0, at, at + 11);
    for (let k = 0; k < name.length; k++) g.w8(at + k, name.charCodeAt(k));
    next({ at: 'pick' });
  } else if (key === 'back') next({ at: 'sheet', slot: s.slot });
  return null;
}
