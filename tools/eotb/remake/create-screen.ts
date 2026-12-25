/**
 * Making a party of four, in the game's order: a box is chosen, then race and sex, class and alignment (the lists and
 * their restrictions are the game's), the roll, a face, the sheet with its buttons (roll again, change the numbers,
 * another face, keep) and the name. Drawing and the steps of the face row and the editor are the harnessed ports
 * (`../create-draw.ts`); the rolls, the gear and the first spells `../create.ts`.
 */
import type { Game } from '../rules.ts';
import * as create from '../create.ts';
import * as draw from '../create-draw.ts';
import { handFree } from '../combat.ts';
import { armorClass } from '../spells.ts';
import { dsText, takeSavedParty, type EotbCmd, type EotbState } from './engine.ts';
import type { CampView } from './camp-screen.ts';

export type CreateScreen =
  | { at: 'pick' }
  | { at: 'member'; slot: number }
  | { at: 'race'; slot: number }
  | { at: 'class'; slot: number }
  | { at: 'alignment'; slot: number }
  | { at: 'faces'; slot: number; faces: draw.Faces; keys: boolean }
  | { at: 'sheet'; slot: number }
  | { at: 'modify'; slot: number; editor: draw.Editor }
  | { at: 'name'; slot: number; name: string };

/** what the screen shows beside the lines of text: the game's own picture, and a mark for the keys (the remake's) */
export interface CreateView extends CampView { at: CreateScreen['at']; slot: number; ops: draw.Op[]; mark: [number, number, number, number] | null; portraits: number[]; /** where the stars turn, while a member is being made */ stars: [number, number] | null }

const chr = (ch: number) => 0xf580 + 0xf3 * ch;
const CURSOR = 0xdcb0, SEX = 0xfc8a;
export const FACES = draw.FACE_COUNT;
const listed = (g: Game, table: number, i: number) => dsText(g, g.u16(table + 4 * i));
const bits = (mask: number, n: number) => Array.from({ length: n }, (_, i) => i).filter(i => mask & (1 << i));
export const classList = (g: Game, slot: number) => bits(create.classesFor(g, g.s8(chr(slot) + create.C.sexRace), create.evilInParty(g)), create.MENUS.count.classes);
export const alignmentList = (g: Game, slot: number) => bits(create.alignmentsFor(g, g.s8(chr(slot) + create.C.cls), create.paladinInParty(g)), create.MENUS.count.alignments);
const named = (g: Game, slot: number) => g.u8(chr(slot) + create.C.name) !== 0;
const complete = (g: Game) => [0, 1, 2, 3].every(c => named(g, c));
const race = (g: Game, slot: number) => g.s8(chr(slot) + create.C.sexRace);

export function openCreation(st: EotbState): void {
  const g = st.g;
  g.d.fill(0, chr(0), chr(0) + 6 * 0xf3);
  // the game's text window 2 (2de7:0009), which its lists are placed from
  g.w16(0xfe64, g.u16(0x9f + 32));
  g.w16(0xfe66, g.u16(0x9f + 34));
  st.create = { at: 'pick' };
}

/** the remake's own second choice, offered before the first member is begun when the data holds a saved game */
export const SAVED_LINE = 'Saved party (EOBDATA.SAV)';
const savedOffered = (st: EotbState) => st.create?.at === 'pick' && !named(st.g, 0) && !!st.world.save;

/** the text lines of a screen, in the order `camp-line` counts them */
function lines(st: EotbState, s: CreateScreen): { title: string; lines: string[] } {
  const g = st.g;
  if (s.at === 'pick') return { title: complete(g) ? 'Your party is complete' : 'Choose a box',
    lines: [...[0, 1, 2, 3].map(c => (named(g, c) ? dsText(g, chr(c) + create.C.name) : `Box ${c + 1}`)), ...(complete(g) ? ['PLAY'] : savedOffered(st) ? [SAVED_LINE] : [])] };
  const who = `Member ${s.slot + 1} of 4`;
  if (s.at === 'member') return { title: who, lines: ['OK', 'Delete', ...(complete(g) ? ['PLAY'] : [])] };
  if (s.at === 'race') return { title: dsText(g, 0x623f), lines: Array.from({ length: create.MENUS.count.races }, (_, i) => listed(g, create.MENUS.races, i)) };
  if (s.at === 'class') return { title: dsText(g, 0x624c), lines: classList(g, s.slot).map(i => listed(g, create.MENUS.classes, i)) };
  if (s.at === 'alignment') return { title: dsText(g, 0x625a), lines: alignmentList(g, s.slot).map(i => listed(g, create.MENUS.alignments, i)) };
  if (s.at === 'faces') return { title: who, lines: s.faces.shown.map(n => `Face ${n + 1}`) };
  if (s.at === 'sheet') return { title: who, lines: ['Roll again', 'Change', 'Faces', 'Keep'] };
  if (s.at === 'modify') return { title: who, lines: ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA', 'HP', '+', '-', 'OK'] };
  return { title: `${dsText(g, 0x626c)} ${s.name}-`, lines: ['OK'] };
}

/** the picture: the empty screen, the boxes already filled, then what this step shows */
function picture(st: EotbState, s: CreateScreen): { ops: draw.Op[]; mark: CreateView['mark'] } {
  const g = st.g, t = st.world.gfx?.create;
  if (!t) return { ops: [], mark: null };
  const c = draw.context(g, t), cur = st.cursor, keys = st.createKeys;
  let mark: CreateView['mark'] = null;
  const box = (i: number): CreateView['mark'] => { const h = t.hits[i]; return h ? [h[0]! * 8, h[1]!, h[2]!, h[3]!] : null; };
  if (s.at === 'pick' || s.at === 'member') draw.prompt(c);
  else draw.slots(c);
  const cursorWas = g.u16(CURSOR);
  for (let n = 0; n < 4; n++) if (named(g, n)) {
    g.w16(CURSOR, n);
    draw.slotPicture(c, 0);
    draw.slotName(c, n, dsText(g, chr(n) + create.C.name).length, 2);
  }
  g.w16(CURSOR, cursorWas);
  if (s.at === 'pick') { if (keys && (cur < 4 || complete(g))) mark = box(cur); }
  else if (s.at === 'member') { draw.sheet(c, s.slot, 2); if (keys) mark = box([5, 6, 4][cur] ?? 5); }
  else if (s.at === 'race') draw.raceScreen(c, s.slot, cur, true);
  else if (s.at === 'class') draw.classScreen(c, race(g, s.slot), cur, true);
  else if (s.at === 'alignment') draw.alignmentScreen(c, g.s8(chr(s.slot) + create.C.cls), cur, true);
  else if (s.at === 'faces') { draw.facesPicture(c, s.faces); if (s.keys) mark = [s.faces.hl * 32 + 0xb0, 0x42, 32, 32]; }
  else if (s.at === 'sheet') { draw.sheet(c, s.slot, 1); if (keys) mark = box(0x1b + cur); }
  else if (s.at === 'modify') { draw.editorPicture(c, s.editor); if (keys && cur >= 7) mark = box(0x1f + cur); }
  else {
    draw.sheet(c, s.slot, 0);
    c.ops.push(['text', 0, dsText(g, 0x626c), 0x95, 0x64, 9, 0], ['text', 0, `${s.name}_`, 0x18 * 8, 0x64, 0xf, 0]);
  }
  return { ops: c.ops, mark };
}

export function createView(st: EotbState): CreateView | null {
  const s = st.create;
  if (!s) return null;
  const l = lines(st, s);
  return {
    at: s.at, slot: s.at === 'pick' ? 0 : s.slot, title: [l.title], lines: l.lines.map(text => ({ text })), top: 26, cursor: st.cursor,
    portraits: [0, 1, 2, 3].map(c => st.g.u8(chr(c) + create.C.portrait)),
    ...picture(st, s),
    stars: s.at === 'pick' || s.at === 'member' ? null : [st.g.s16(0x5e54 + 2 * s.slot), st.g.s16(0x5e5c + 2 * s.slot) + 1],
  };
}

/** the party sets out */
function finish(st: EotbState): void {
  const g = st.g;
  create.startingGear(g, c => armorClass(g, c, handFree));
  create.firstSpells(g);
  create.settle(g);
  st.create = null;
  st.party = 'made';
}

/** a letter of the name (the game takes ten), or `Backspace` */
export function nameKey(st: EotbState, key: string): void {
  const s = st.create;
  if (s?.at !== 'name') return;
  if (key === 'Backspace') s.name = s.name.slice(0, -1);
  else if (/^[A-Za-z .'-]$/.test(key) && s.name.length < 10) s.name += key.toUpperCase();
}

function roll(st: EotbState, slot: number): void {
  st.g.w16(CURSOR, slot);
  create.rollCharacter(st.g, slot);
}
/** the drawing context of a step whose drawing calls are not kept (the picture is made again for each view) */
const scratch = (st: EotbState) => draw.context(st.g, st.world.gfx!.create ?? { buttons: [], rects: [], hits: [] });
function toFaces(st: EotbState, slot: number, keys: boolean): void {
  const sex = race(st.g, slot) % 2;
  st.g.w16(SEX, sex);
  st.create = { at: 'faces', slot, faces: draw.openFaces(scratch(st), slot, sex), keys };
}

/** line `n` of the screen is taken */
function choose(st: EotbState, n: number): void {
  const s = st.create!, g = st.g;
  if (s.at === 'pick') {
    if (n === 4 && complete(g)) finish(st);
    else if (n === 4 && savedOffered(st)) takeSavedParty(st);
    else if (n >= 0 && n < 4) {
      g.w16(CURSOR, n);
      st.create = named(g, n) ? { at: 'member', slot: n } : { at: 'race', slot: n };
    }
  } else if (s.at === 'member') {
    if (n === 0) st.create = { at: 'pick' };
    else if (n === 1) { g.w8(chr(s.slot) + create.C.name, 0); st.create = { at: 'pick' }; }
    else if (n === 2 && complete(g)) finish(st);
  } else if (s.at === 'race') {
    if (n >= create.MENUS.count.races) return;
    g.w8(chr(s.slot) + create.C.sexRace, n);
    st.create = { at: 'class', slot: s.slot };
  } else if (s.at === 'class') {
    const cls = classList(g, s.slot)[n];
    if (cls === undefined) return;
    g.w8(chr(s.slot) + create.C.cls, cls);
    st.create = { at: 'alignment', slot: s.slot };
  } else if (s.at === 'alignment') {
    const a = alignmentList(g, s.slot)[n];
    if (a === undefined) return;
    g.w8(chr(s.slot) + create.C.alignment, a);
    roll(st, s.slot);
    toFaces(st, s.slot, st.createKeys);
  } else if (s.at === 'faces') {
    if (n < 4 && draw.facesInput(scratch(st), s.faces, g.u16(SEX), 0x8003 + n, s.keys)) st.create = { at: 'sheet', slot: s.slot };
  } else if (s.at === 'sheet') {
    if (n === 0) roll(st, s.slot);
    else if (n === 1) st.create = { at: 'modify', slot: s.slot, editor: draw.openEditor(scratch(st), s.slot) };
    else if (n === 2) toFaces(st, s.slot, st.createKeys);
    else if (n === 3) st.create = { at: 'name', slot: s.slot, name: '' };
  } else if (s.at === 'modify') edit(st, 0x8001 + n);
  else {
    const name = s.name.trim();
    if (!name) { st.events.push({ type: 'message', text: 'A name is needed.' }); return; }
    const o = chr(s.slot);
    g.d.fill(0, o + create.C.name, o + create.C.name + 11);
    for (let i = 0; i < name.length; i++) g.w8(o + create.C.name + i, name.charCodeAt(i));
    st.create = { at: 'pick' };
  }
}
function edit(st: EotbState, code: number): void {
  const s = st.create;
  if (s?.at === 'modify' && !draw.editorInput(scratch(st), s.editor, code)) st.create = { at: 'sheet', slot: s.slot };
}

/** one step back (the remake's Esc; the game's lists have a BACK button from the class list on) */
function back(st: EotbState): void {
  const s = st.create!;
  if (s.at === 'member' || s.at === 'race') st.create = { at: 'pick' };
  else if (s.at === 'class') st.create = { at: 'race', slot: s.slot };
  else if (s.at === 'alignment') st.create = { at: 'class', slot: s.slot };
  else if (s.at === 'modify') edit(st, 0x800a);
  else if (s.at === 'name') st.create = { at: 'sheet', slot: s.slot };
}

/** the line under a point of the screen, by the game's press boxes and list lines */
function lineAt(st: EotbState, x: number, y: number): number | 'back' | { code: number } | null {
  const s = st.create!, g = st.g, t = st.world.gfx?.create;
  if (!t) return null;
  const inside = (i: number) => { const h = t.hits[i]; return !!h && x >= h[0]! * 8 && x < h[0]! * 8 + h[2]! && y >= h[1]! && y < h[1]! + h[3]!; };
  const first = (from: number, count: number) => { for (let i = 0; i < count; i++) if (inside(from + i)) return i; return null; };
  if (s.at === 'pick') { const i = first(0, complete(g) ? 5 : 4); return i ?? (savedOffered(st) && x >= 144 && y >= 184 ? 4 : null); }
  if (s.at === 'member') {
    if (inside(5)) return 0;
    if (inside(6)) return 1;
    if (inside(4) && complete(g)) return 2;
    const i = first(0, 4);
    if (i !== null) { st.create = { at: 'pick' }; return i; }
    return null;
  }
  if (s.at === 'race' || s.at === 'class' || s.at === 'alignment') {
    if (s.at !== 'race' && x >= 0x108 && x <= 0x12f && y >= 0xab && y <= 0xbb) return 'back';
    const c = draw.context(g, t);
    const m = s.at === 'race' ? draw.raceScreen(c, s.slot, 0, false) : s.at === 'class' ? draw.classScreen(c, race(g, s.slot), 0, false)
      : draw.alignmentScreen(c, g.s8(chr(s.slot) + create.C.cls), 0, false);
    const i = Math.floor((y - m.y) / m.step);
    return x >= m.x && x < m.x + m.w && i >= 0 && i < m.lines.length ? i : null;
  }
  if (s.at === 'faces') { const i = first(0x15, 6); return i === null ? null : { code: 0x8001 + i }; }
  if (s.at === 'sheet') return first(0x1b, 4);
  if (s.at === 'modify') return first(0x1f, 10);
  return null;
}

/** one command with a party being made: by the pointer or the keys */
export function actCreate(st: EotbState, c: EotbCmd): void {
  const s = st.create;
  if (!s) return;
  const count = lines(st, s).lines.length, step = `${s.at} ${s.at === 'pick' ? '' : s.slot}`;
  const face = (code: number, keys: boolean) => {
    if (s.at !== 'faces') return;
    s.keys = keys;
    if (draw.facesInput(scratch(st), s.faces, st.g.u16(SEX), code, keys)) st.create = { at: 'sheet', slot: s.slot };
  };
  if (c.kind === 'name-key') nameKey(st, c.key);
  else if (c.kind === 'camp-line') { if (c.line >= 0 && c.line < count) choose(st, c.line); }
  else if (c.kind === 'open') { if (c.char >= 0 && c.char < count) choose(st, c.char); }
  else if (c.kind === 'close' || c.kind === 'camp') back(st);
  else if (c.kind === 'click') {
    st.createKeys = true;
    if (s.at === 'faces') face(0x8003 + s.faces.hl, true);
    else choose(st, s.at === 'name' ? 0 : st.cursor);
  } else if (c.kind === 'move' || c.kind === 'turn') {
    st.createKeys = true;
    const dir = c.dir, sideways = dir === 'left' || dir === 'right';
    if (s.at === 'faces' && sideways) face(dir === 'left' ? draw.KEY.left : draw.KEY.right, true);
    else if (s.at === 'modify') edit(st, dir === 'left' ? 0x0c : dir === 'right' ? 0x0d : dir === 'forward' ? draw.KEY.up : draw.KEY.down);
    else if (!sideways || s.at === 'pick' || s.at === 'sheet' || s.at === 'member') st.cursor = (st.cursor + (dir === 'back' || dir === 'right' ? 1 : count - 1)) % count;
  } else if (c.kind === 'press') {
    st.createKeys = false;
    const at = lineAt(st, c.x, c.y);
    if (at === 'back' || (at === null && c.right)) back(st);
    else if (typeof at === 'number') { if (s.at === 'modify') edit(st, 0x8001 + at); else choose(st, at); }
    else if (at) face(at.code, false);
  }
  const now = st.create;
  if (!now || `${now.at} ${now.at === 'pick' ? '' : now.slot}` !== step) st.cursor = 0;
}
