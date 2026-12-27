/**
 * What the inn's roster screen (`OV3+0x776`) and character creation (`OV6+0xA1C`) put on the screen: the windows and
 * prints with the draw lists their text names, and the sprites. Words come from the user's executable; compared with the
 * program at every wait on made-up strings (rules_oracle/rules39.py). The steps are `roster.ts`'s.
 */
import { cformat } from './cformat.ts';
import { notice, type ItemWords } from './item-windows.ts';
import type { CreateMark, CreateState, RosterMsg, RosterView } from './roster.ts';
import { CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';

export interface ScreenWords {
  /** a string of the root hunk (overlay 0) or of an overlay */
  string(overlay: number, at: number): string;
  /** the string at an address a data-segment pointer table holds */
  pointed(address: number): string;
  /** what `%8x` prints for a draw list: of the data segment by its displacement, or one the program keeps on its stack */
  list(name: number | 'S18' | 'S2c' | 'esc'): number;
  /** what names a portrait's sheet, by roster place */
  face(place: number): string;
}

export interface Sprite { sheet: string; x: number; y: number; flags: number; frame: number }
export type Lists = Record<number, Sprite[]>;
export type Draw =
  /** a window opened and printed into: the program's eight words */
  | ['w', number[], string, Lists]
  | ['p', string, Lists]
  | ['c', number]
  /** a sprite painted on the screen */
  | ['s', string, number, number, number]
  /** a full-screen picture */
  | ['raw', string]
  | ['confirm', string]
  /** a notice with its own window and key wait (`R+0xBEF6`) */
  | ['box', string];

const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const chars = (m: Mem, at: number, n: number) => {
  let s = '';
  for (let i = 0; i < n; i++) { const c = m.r8(at + i); if (!c) break; s += String.fromCharCode(c); }
  return s;
};

/** the items of a list of the data segment: four words each behind its header, up to the next 0xFFFF */
function items(m: Mem, disp: number, sheet: string, most = 32): Sprite[] {
  const out: Sprite[] = [];
  for (let at = g(disp) + 6; out.length < most && m.r16(at) !== 0xffff; at += 8)
    out.push({ sheet, x: s16(m.r16(at)), y: s16(m.r16(at + 2)), flags: m.r16(at + 4), frame: m.r16(at + 6) });
  return out;
}
const item = (sheet: string, x: number, y: number, frame: number): Sprite => ({ sheet, x, y, flags: 0, frame });

// ---------------------------------------------------------------- the roster screen

const INN_SHEET = 'inn.icn', ESC_SHEET = 'esc.icn', SHEET = 'create.icn';
const FACE_LIST = -0x2b72, INN_LIST = -0x2b10;
export const ROSTER_OPEN = [8, 8, 0xd8, 0x84, 1, 0x96, 4, 0x18];

/** `OV3+0x15FA`: the four on view as one text of four columns, and their portraits */
function listPage(m: Mem, w: ScreenWords, roster: number, v: RosterView, inParty: (place: number) => boolean): { text: string; faces: Sprite[] } {
  const rows: string[] = [], faces: Sprite[] = [];
  let ended = false;
  for (let j = 0; j < 4; j++) {
    const at = v.top + j, place = ended ? undefined : v.listed[at];
    if (place === undefined) { ended = true; rows.push('', '', '', ''); continue; }
    const c = roster + place * CHAR_SIZE, cls = w.pointed(m.r32(g(-0x483e) + 4 * m.r8(c + 0x13)));
    const race = w.pointed(m.r32(g(-0x4812) + 4 * m.r8(c + 0x11))).slice(0, 5);
    const name = inParty(place) ? w.string(3, 0x18ee).slice(0, 16) : chars(m, c, 16);
    if (place > 0x13) rows.push(name, race, cls, w.string(3, 0x18e0));
    else rows.push(name, race, w.pointed(m.r32(g(-0x47ee) + 4 * m.r8(c + 0x10))), cls);
    const item = g(FACE_LIST) + 14 * j + 6;
    faces.push({ sheet: w.face(place), x: s16(m.r16(item)), y: s16(m.r16(item + 2)), flags: m.r16(item + 4), frame: m.r16(item + 6) });
  }
  return { text: cformat(w.string(3, 0x18fd), rows), faces };
}

/** the screen's window (`open`) or the page printed into it again */
export function rosterPage(m: Mem, w: ScreenWords, roster: number, v: RosterView, inParty: (place: number) => boolean, open: boolean): Draw {
  const page = listPage(m, w, roster, v, inParty), faces = w.list(FACE_LIST), buttons = w.list(INN_LIST);
  const text = cformat(w.string(3, open ? 0x11c6 : 0x121b), [page.text, faces, buttons]);
  const lists: Lists = { [faces]: page.faces, [buttons]: items(m, INN_LIST, INN_SHEET) };
  return open ? ['w', ROSTER_OPEN, text, lists] : ['p', text, lists];
}

/** `OV3+0x19A2`: the window that asks which one (the list's to delete, the party's to remove) */
export function pickWindow(m: Mem, w: ScreenWords, what: 'delete' | 'remove'): Draw {
  const d = what === 'delete' ? 1 : 0, esc = w.list('esc');
  const text = cformat(w.string(3, 0x1b92), [w.pointed(m.r32(g(-0x52a2) + 4 * d)), esc]);
  return ['w', [0x32, 0x4c + 0x24 * d, 0xd8, 0x24, 1, 0x96, 4, 0x18], text, { [esc]: [item(ESC_SHEET, 0xb1, 0, 0)] }];
}

/** the askers of `R+0x8A40`: delete a character, or hire a hireling at the price named */
export function rosterConfirm(m: Mem, w: ScreenWords, roster: number, what: 'delete' | 'hire', who: number, price: number): Draw {
  const c = roster + who * CHAR_SIZE, name = chars(m, c, 20);
  return ['confirm', what === 'hire' ? cformat(w.string(3, 0x1391), [name, price])
    : cformat(w.string(3, 0x12af), [name, w.pointed(m.r32(g(-0x483e) + 4 * m.r8(c + 0x13)))])];
}

/** what the screen's notices say; null where the program has its not-enough notice instead (too little gold) */
export function rosterNotice(m: Mem, w: ScreenWords, roster: number, msg: RosterMsg): Draw | null {
  const at = { hirelingKept: 0x12da, full: 0x12f8, alone: 0x130d, hirelingsFirst: 0x134f, tooMany: 0x13c6 } as const;
  if (msg.what === 'carries') {
    const c = roster + msg.who * CHAR_SIZE;
    return ['box', cformat(w.string(3, 0x1270), [chars(m, c, 16), w.string(3, m.r8(c + 0x10) ? 0x12ac : 0x12ae)])];
  }
  return msg.what === 'short' || msg.what === 'noOwn' ? null : ['box', w.string(3, at[msg.what])];
}

/** the window of a notice (`R+0xBEF6`), as the other notices are */
export const noticeWindow = (words: ItemWords, text: string) => notice(words, text);

// ---------------------------------------------------------------- creation

/** the attribute rows' colour of a class that may be taken, and of one that may not */
const OFFERED = 1, REFUSED = 0x15;
const FACE_AT = -0x2cfc, ATTR_LIST = -0x2cba, CLASS_LIST = -0x2c26, ALIGN_LIST = -0x2c02, CURSOR_LIST = -0x2b8e;
const sheetList = (m: Mem, w: ScreenWords, disp: number): [number, Sprite[]] => [w.list(disp), items(m, disp, SHEET)];

/** `OV6+0x670`: the attributes, race, sex, the ten classes and the three alignments */
export function statsText(m: Mem, w: ScreenWords, c: CreateState): { text: string; lists: Lists } {
  const lists = [ATTR_LIST, CLASS_LIST, ALIGN_LIST].map(d => sheetList(m, w, d));
  const text = cformat(w.string(6, 0x834), [
    ...lists.map(l => l[0]), w.pointed(m.r32(g(-0x4812) + 4 * c.race)), w.pointed(m.r32(g(-0x47ee) + 4 * c.sex)),
    ...c.stats.map(s8), ...c.offered.map(f => (f ? OFFERED : REFUSED)),
  ]);
  return { text, lists: Object.fromEntries(lists) };
}
/** the portrait, and behind it in the same list the fixed pictures of the page's left side */
const faceItems = (m: Mem, w: ScreenWords, c: CreateState): Sprite[] => [...items(m, FACE_AT, w.face(c.place), 1), ...items(m, FACE_AT + 14, SHEET)];

/** the whole page of a new character (`full`), of another free place (`other`), or the figures alone after a roll */
export function createPage(m: Mem, w: ScreenWords, c: CreateState, kind: 'full' | 'other' | 'stats'): Draw {
  const s = statsText(m, w, c);
  if (kind === 'stats') return ['p', s.text, s.lists];
  const face = w.list(FACE_AT), lists = { ...s.lists, [face]: faceItems(m, w, c) };
  return ['p', kind === 'full' ? cformat(w.string(6, 0x1557), [face, s.text]) : cformat(w.string(6, 0x167c), [s.text, face]), lists];
}

/** `OV6+0x9B0`: the cursor in its column */
export function cursorDraws(m: Mem, w: ScreenWords, row: number, column: number): Draw[] {
  const list = w.list(CURSOR_LIST);
  return [
    ['p', cformat(w.string(6, 0xa16), [list]), { [list]: items(m, CURSOR_LIST, SHEET) }],
    ['s', SHEET, 0x3f, 0xdc, column ? 12 * row + 0x95 : 11 * row + 0x15],
  ];
}

const hitX = (m: Mem, line: number) => s16(m.r16(g(-0x2f72) + 2 * line));
const hitY = (m: Mem, line: number) => m.r8(g(-0x2f48) + line);

/** the taken class or alignment is marked and the one before it unmarked; `by` is Enter's or the click's copy of the words */
export function chosenDraw(m: Mem, w: ScreenWords, what: 'class' | 'align', by: 'enter' | 'click', old: number, now: number): Draw {
  const k = what === 'class'
    ? { at: by === 'enter' ? [0x1613, 0x161e] : [0x1684, 0x168f], table: -0x483e, y: (n: number) => 0x14 + 11 * n, line: 7 + now, buttons: ATTR_LIST, head: [0xa2, 0x3b] as const }
    : { at: by === 'enter' ? [0x1648, 0x1653] : [0x16b9, 0x16c4], table: -0x47fa, y: (n: number) => 0x94 + 12 * n, line: 17 + now, buttons: CLASS_LIST, head: [0xac, 0x3c] as const };
  const word = (n: number) => w.pointed(m.r32(g(k.table) + 4 * n));
  const before = old === 0xff ? '' : cformat(w.string(6, k.at[0]!), [k.y(old), word(old)]);
  const head = w.list('S2c'), mark = w.list('S18'), [buttons, buttonItems] = sheetList(m, w, k.buttons);
  const text = cformat(w.string(6, k.at[1]!), [before, head, word(now), buttons, mark, k.y(now), word(now)]);
  return ['p', text, {
    [head]: [item(SHEET, 0x3e, k.head[0], k.head[1])], [buttons]: buttonItems,
    [mark]: [item(SHEET, hitX(m, k.line), hitY(m, k.line), 2 * k.line + 0xb)],
  }];
}

/** an attribute's button, pressed (`on`) or let go */
export const attrDraw = (m: Mem, a: number, on: boolean): Draw => ['s', SHEET, 2 * a + (on ? 0xb : 0xa), hitX(m, a), hitY(m, a)];

/** `OV6+0x0`: with which attribute is `a` to be exchanged */
export function exchangeAsk(m: Mem, w: ScreenWords, a: number): Draw {
  const esc = w.list('esc');
  const text = cformat(w.string(6, 0x186), [w.pointed(m.r32(g(-0x478e) + 4 * a)), esc]);
  return ['w', [7, 7, 0x9e, 0x5e, 1, 0x96, 4, 0x18], text, { [esc]: [item(ESC_SHEET, 0x76, 0x3a, 0)] }];
}

const PROMPT = [0x32, 0x4c, 0xd8, 0x30, 1, 0x96, 4, 0x18];
/** the two windows of `OV6+0x1A0`: what is missing, or the name's line */
export const createPrompt = (w: ScreenWords, what: 'unchosen' | 'name'): Draw => ['w', PROMPT, w.string(6, what === 'name' ? 0x468 : 0x434), {}];

// ---------------------------------------------------------------- the three dice

export interface Die { x: number; y: number; dx: number; dy: number; count: number; frame: number }
/** the dice as `OV6+0xA1C` sets them out */
export const diceStart = (): Die[] => [
  { x: 0x14, y: 0x11, dx: 10, dy: -10, count: 0, frame: 0 }, { x: 0x70, y: 0x23, dx: -10, dy: -10, count: 2, frame: 0 }, { x: 0x3d, y: 0x32, dx: -10, dy: 10, count: 4, frame: 0 },
];
/**
 * `R+0xAA80`, called while creation waits for a key: the dice tumble inside their box (`wide`, `tall`: a frame's size,
 * the data at `A4-0x5663` and `-0x565C`). Shown only; code, not compared.
 */
export function diceStep(dice: Die[], wide: readonly number[], tall: readonly number[]): void {
  for (const d of dice) {
    d.count = (d.count + 1) % 7;
    d.x += d.dx;
    d.y += d.dy;
    if (d.x < 13) { d.x = 13; d.dx = -d.dx; }
    const right = 0xa3 - (wide[d.count] ?? 0);
    if (right < d.x) { d.x = right; d.dx = -d.dx; }
    if (d.y < 12) { d.y = 12; d.dy = -d.dy; }
    const room = 0x5d - (tall[d.count] ?? 0);
    if (d.y > room) { d.y = room; d.dy = -d.dy; }
    d.frame = d.count;
  }
}

// ---------------------------------------------------------------- the screens' hooks, for the engine and the comparison

/** what the roster screen's steps draw, in the program's order (`rosterScreen`'s hooks of the same names) */
export function rosterDraws(m: Mem, w: ScreenWords, roster: number, emit: (d: Draw) => void) {
  const count = () => m.r8(g(-0x1672));
  const inParty = (place: number) => { for (let i = 0; i < count(); i++) if (m.r8(g(-0x1670) + i) === place) return true; return false; };
  let open = false;
  return {
    drawn(v: RosterView) { emit(rosterPage(m, w, roster, v, inParty, !open)); open = true; },
    picking(what: 'delete' | 'remove', on: boolean) { emit(on ? pickWindow(m, w, what) : ['c', 1]); },
    /** the way out: the window closes (the program's dimming transition before it is not ported) */
    exit() { if (open) emit(['c', 1]); open = false; },
    /** the screen closes its window for creation and opens it anew after */
    leaving() { emit(['c', 1]); open = false; },
    confirm(what: 'delete' | 'hire', who: number, price: number) { emit(rosterConfirm(m, w, roster, what, who, price)); },
    say(msg: RosterMsg) { const d = rosterNotice(m, w, roster, msg); if (d) emit(d); },
  };
}

/** what creation's steps draw (`createScreen`'s hooks) */
export function createDraws(m: Mem, w: ScreenWords, emit: (d: Draw) => void) {
  return {
    start() { emit(['raw', 'create.raw']); },
    pick(c: CreateState) { for (const d of cursorDraws(m, w, c.cursor, c.column)) emit(d); },
    draw(c: CreateState, what: CreateMark) {
      if (what[0] === 'page') emit(createPage(m, w, c, what[1]));
      else if (what[0] === 'chosen') emit(chosenDraw(m, w, what[1], what[2], what[3], what[4]));
      else if (what[0] === 'attr') emit(attrDraw(m, what[1], what[2]));
      else if (what[0] === 'ask') emit(exchangeAsk(m, w, what[1]));
      else emit(['c', 1]);
    },
    prompt(what: 'unchosen' | 'name') { emit(createPrompt(w, what)); },
    closePrompt() { emit(['c', 1]); },
  };
}
