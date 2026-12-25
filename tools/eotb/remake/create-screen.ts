/**
 * Making a party of four: race and sex, class, alignment (the lists and their restrictions are the game's), then a
 * sheet with the face, the rolled abilities and the name. The rolls, the gear and the mages' first spells are the
 * harnessed ports (`../create.ts`); the screens' layout is the remake's, and changing single abilities by hand is not
 * offered.
 */
import type { Game } from '../rules.ts';
import * as create from '../create.ts';
import { handFree } from '../combat.ts';
import { armorClass } from '../spells.ts';
import { dsText, takeSavedParty, type EotbState } from './engine.ts';
import type { CampView } from './camp-screen.ts';

export type CreateScreen =
  | { at: 'race'; slot: number }
  | { at: 'class'; slot: number }
  | { at: 'alignment'; slot: number }
  | { at: 'sheet'; slot: number; name: string };

const chr = (ch: number) => 0xf580 + 0xf3 * ch;
export const FACES = 44;
const listed = (g: Game, table: number, i: number) => dsText(g, g.u16(table + 4 * i));
const bits = (mask: number, n: number) => Array.from({ length: n }, (_, i) => i).filter(i => mask & (1 << i));
export const classList = (g: Game, slot: number) => bits(create.classesFor(g, g.s8(chr(slot) + create.C.sexRace), create.evilInParty(g)), create.MENUS.count.classes);
export const alignmentList = (g: Game, slot: number) => bits(create.alignmentsFor(g, g.s8(chr(slot) + create.C.cls), create.paladinInParty(g)), create.MENUS.count.alignments);

export function openCreation(st: EotbState): void {
  st.g.d.fill(0, chr(0), chr(0) + 6 * 0xf3);
  st.create = { at: 'race', slot: 0 };
}

function roll(st: EotbState, slot: number): void {
  st.g.w16(0xdcb0, slot);
  create.rollCharacter(st.g, slot);
}

/** the remake's own second choice, offered before the first member is begun when the data holds a saved game */
export const SAVED_LINE = 'Saved party (EOBDATA.SAV)';
const savedOffered = (st: EotbState) => st.create?.at === 'race' && st.create.slot === 0 && !!st.world.save;

export function createView(st: EotbState): CampView | null {
  const s = st.create, g = st.g;
  if (!s) return null;
  const who = `Member ${s.slot + 1} of 4`, head = (at: number) => [who, dsText(g, at)], o = chr(s.slot);
  const list = (title: string[], lines: string[]) => ({ title, lines: lines.map(text => ({ text })), top: 26, cursor: st.cursor });
  if (s.at === 'race') return list(head(0x623f), [...Array.from({ length: create.MENUS.count.races }, (_, i) => listed(g, create.MENUS.races, i)),
    ...(savedOffered(st) ? [SAVED_LINE] : [])]);
  if (s.at === 'class') return list(head(0x624c), classList(g, s.slot).map(i => listed(g, create.MENUS.classes, i)));
  if (s.at === 'alignment') return list(head(0x625a), alignmentList(g, s.slot).map(i => listed(g, create.MENUS.alignments, i)));
  const v = (k: number) => g.u8(o + k), pct = g.u8(o + 0xf);
  return {
    title: [who, listed(g, create.MENUS.classes, g.s8(o + create.C.cls)).slice(0, 28)],
    lines: [{ text: `< face ${v(create.C.portrait) + 1} >` }, { text: 'Roll again' }, { text: `Name: ${s.name}-` }, { text: 'Keep' },
      { text: `STR ${v(0xd)}${pct ? `/${pct % 100}` : ''}  INT ${v(0x11)}  WIS ${v(0x13)}` }, { text: `DEX ${v(0x15)}  CON ${v(0x17)}  CHA ${v(0x19)}` },
      { text: `AC ${g.s8(o + create.C.ac)}   HP ${g.s8(o + create.C.hp)}` }],
    top: 48, choices: 4, cursor: st.cursor, portrait: v(create.C.portrait),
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
  if (s?.at !== 'sheet') return;
  if (key === 'Backspace') s.name = s.name.slice(0, -1);
  else if (/^[A-Za-z .'-]$/.test(key) && s.name.length < 10) s.name += key.toUpperCase();
}

/** one line picked; `back` steps to the screen before */
export function createPick(st: EotbState, line: number | 'back', right = false): void {
  const s = st.create, g = st.g;
  if (!s) return;
  const o = chr(s.slot), set = (at: number, v: number) => g.w8(o + at, v);
  if (line === 'back') {
    if (s.at === 'class') st.create = { at: 'race', slot: s.slot };
    else if (s.at === 'alignment') st.create = { at: 'class', slot: s.slot };
    else if (s.at === 'sheet') st.create = { at: 'alignment', slot: s.slot };
    return;
  }
  if (s.at === 'race') {
    if (line === create.MENUS.count.races && savedOffered(st)) { takeSavedParty(st); return; }
    if (line >= create.MENUS.count.races) return;
    set(create.C.sexRace, line);
    st.create = { at: 'class', slot: s.slot };
  } else if (s.at === 'class') {
    const cls = classList(g, s.slot)[line];
    if (cls === undefined) return;
    set(create.C.cls, cls);
    st.create = { at: 'alignment', slot: s.slot };
  } else if (s.at === 'alignment') {
    const a = alignmentList(g, s.slot)[line];
    if (a === undefined) return;
    set(create.C.alignment, a);
    set(create.C.portrait, s.slot);
    roll(st, s.slot);
    st.create = { at: 'sheet', slot: s.slot, name: '' };
  } else if (line === 0) set(create.C.portrait, (g.u8(o + create.C.portrait) + (right ? FACES - 1 : 1)) % FACES);
  else if (line === 1) roll(st, s.slot);
  else if (line === 3) {
    const name = s.name.trim();
    if (!name) { st.events.push({ type: 'message', text: 'A name is needed.' }); return; }
    g.d.fill(0, o + create.C.name, o + create.C.name + 11);
    for (let i = 0; i < name.length; i++) set(create.C.name + i, name.charCodeAt(i));
    if (s.slot < 3) st.create = { at: 'race', slot: s.slot + 1 };
    else finish(st);
  }
}
