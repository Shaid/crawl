/**
 * The scroll menu (the reader `+0x10BCE`, screen mode 10) as draw operations (pure: no DOM), over the adventure screen. Everything is read from the user's files at load:
 * the art and the placement by `scripts/extract_adventure_ui.py` (`data/adventure-ui.json` `scroll`, read at the reader's own instructions, see `ScrollData`), the line names
 * and the heading and the level-line text from `messages.json` (S_1 strings; the S_2 pointer table A4-0x7DAA gives each line id's offset). Nothing of the game's text or art is in this file.
 *
 * What the code does (game-rules 21.7, **code**):
 *  - `+0x24428`: the parchment row (bcdfa entry 5 +0x6DEC, 112 x 1) copied to 84 rows from (208, 29); then the reader writes the lines into it with the micro font
 *    (`+0x20010` / `+0x20082`, colour 0x21): each line id's name centred on x = 0xD8 + 0x31 - 2 len (`+0x15C14`), at y = 0x25 + 14 i; the heading line (the S_1 string at the heading offset) at y = 0x5D and the level line
 *    7 rows below it: the level word +0x10 in digits, the suffix ST (1, 21) / ND (2, 22) / RD (3, 23) / TH, then the S_1 string at the level-line offset (`+0x10D2C..+0x10E28`);
 *  - opened from screen mode 1, `+0x24468(0x4D)`: the area is saved, the top roller (entry 5 +0x6A50, 112 x 11) copied to (208, 18), the bottom roller (descriptor +0x20D22,
 *    masked) drawn at (208, 29); then the unroll: y += the step bytes of table A until y >= 0x4D + 6, then table B, until the next byte is 0: each step restores the saved parchment
 *    above y and draws the bottom roller at y, one buffer flip per step. The parchment itself is on screen from the first flip (the rollers slide over it); the last step leaves the
 *    bottom roller at y = 111 (with the shipped tables);
 *  - the hand box shows the item's NEXT icon (`+0x20674(gfx, x, y, 1)`: icon LUT[gfx] + 1) while the reader is up (`+0x13BF8..+0x13C18`), the normal one after.
 * **hyp**: one unroll step per PAL vblank (20 ms; the flip `+0x203A0` waits for the vblank, the blits are assumed to fit in it); the world does not tick during the unroll in the
 * game (the loop has not started), here it does; opened from another screen mode (`+0x231FC`, no rollers) is not reachable from the weapon box and not drawn.
 */
import type { BcView } from './engine';
import { iconFrame, type DrawOp, type PanelLayout, type AdvUiData } from './panel';
import type { MessageText } from './messages';

/** `data/adventure-ui.json` `scroll` (generated from the user's S_1 / S_2) */
export interface ScrollData {
  piece: string; body: { x: number; y: number; rows: number };
  top: { frame: string; x: number; y: number; h: number };
  bottom: { frame: string; x: number; h: number };
  unroll: { y0: number; switchAt: number; a: number[]; b: number[] };
  text: { centre: number; y0: number; step: number; headY: number; levelDy: number; colour: number };
  /** S_1 offset of each line id's name (S_2 table A4-0x7DAA, 31 entries) */
  lineOff: number[]; headOff: number; levelOff: number;
}
export type AdvUiWithScroll = AdvUiData & { scroll?: ScrollData };

/** the bottom roller's y after each unroll step (+0x244A2..+0x244D8): the step loop, switching tables once y >= switchAt */
export function unrollSteps(u: ScrollData['unroll']): number[] {
  const out: number[] = [];
  let y = u.y0, tab = u.a, i = 0, switched = false;
  for (let guard = 0; guard < 256; guard++) {
    y += tab[i++] ?? 0;
    if (!(u.switchAt > y) && !switched) { tab = u.b; i = 0; switched = true; }
    out.push(y);
    if (!tab[i]) break;
  }
  return out;
}

/** the string covering S_1 offset `off`: a string start, or the tail of the string it sits in (the level-line text starts inside another string) */
export function textFrom(t: MessageText, off: number): string {
  const exact = t.strings[String(off)]; if (exact !== undefined) return exact;
  for (let s = off - 1; s >= off - 128; s--) { const str = t.strings[String(s)]; if (str !== undefined) return off - s < str.length ? str.slice(off - s) : ''; }
  return '';
}
/** the level line (+0x10D2C..+0x10E28): digits, the ordinal suffix of the level word, the S_1 text */
export function levelLine(level: number, tail: string): string {
  const suffix = level === 1 || level === 21 ? 'ST' : level === 2 || level === 22 ? 'ND' : level === 3 || level === 23 ? 'RD' : 'TH';
  return `${level}${suffix}${tail}`;
}
/** x of a micro-font string centred by +0x15C14 */
export const centred = (s: ScrollData, text: string) => s.text.centre - 2 * text.length;

/** the menu's lines (names by line id) in the reader's order, with the heading and level lines */
export function scrollTexts(s: ScrollData, t: MessageText, lines: readonly number[], level: number) {
  return { lines: lines.map(id => (s.lineOff[id] !== undefined ? textFrom(t, s.lineOff[id]) : '')), head: textFrom(t, s.headOff), level: levelLine(level, textFrom(t, s.levelOff)) };
}

/**
 * The reader's screen over `base` (the adventure screen's ops): parchment, text, rollers, the hand box's open-scroll icon. `elapsedMs` since the menu opened drives the unroll
 * (one step per 20 ms, hyp); `slot` / `hand` = where the reading character's hand box is.
 */
export function scrollMenuOps(v: BcView, L: PanelLayout, t: MessageText | null, elapsedMs: number): DrawOp[] {
  const ui = L.ui as AdvUiWithScroll, s = ui.scroll, r = v.reader;
  if (!s || !r) return [];
  const ops: DrawOp[] = [];
  // the hand box: icon LUT[gfx] + 1 (bank 0 order: the next record)
  const slot = v.order.indexOf(r.char), c = v.party[r.char];
  if (slot >= 0 && c) {
    const h = c.hands[1] === r.item ? 1 : 0, box = L.hands[slot][h];
    const n = Number(iconFrame(ui, r.gfx).slice(4)) + 1;
    ops.push({ k: 'sprite', atlas: 'items', frame: `item${String(n).padStart(3, '0')}`, x: box.x, y: box.y });
  }
  for (let i = 0; i < s.body.rows; i++) ops.push({ k: 'sprite', atlas: 'ui', frame: s.piece, x: s.body.x, y: s.body.y + i });
  if (t) {
    const tx = scrollTexts(s, t, r.lines, r.level), col = s.text.colour;
    tx.lines.forEach((name, i) => ops.push({ k: 'text', text: name, x: centred(s, name), y: s.text.y0 + s.text.step * i, colour: col }));
    ops.push({ k: 'text', text: tx.head, x: centred(s, tx.head), y: s.text.headY, colour: col });
    ops.push({ k: 'text', text: tx.level, x: centred(s, tx.level), y: s.text.headY + s.text.levelDy, colour: col });
  }
  ops.push({ k: 'sprite', atlas: 'ui', frame: s.top.frame, x: s.top.x, y: s.top.y });
  const ys = unrollSteps(s.unroll), step = Math.min(ys.length - 1, Math.floor(elapsedMs / UNROLL_STEP_MS));
  ops.push({ k: 'sprite', atlas: 'ui', frame: s.bottom.frame, x: s.bottom.x, y: elapsedMs < 0 ? s.unroll.y0 : ys[step] });
  return ops;
}
/** one unroll step per PAL vblank (hyp) */
export const UNROLL_STEP_MS = 20;

export const SCROLL_COVERAGE = [
  { area: 'scroll menu art and placement: parchment rows, top / bottom roller, text rows, heading and level lines, colour 0x21, centring', grade: 'code', note: 'read at the reader\'s instructions by extract_adventure_ui.py (scroll block)' },
  { area: 'scroll menu regions: lines 0-2 pick, 4 leaves, 0x6A ignored, others = the viewport handler; right press outside = leave; keys go to +0xD93E(0)', grade: 'code', note: 'rules-input.ts readerEvent (S_2 list A4-0x71AC)' },
  { area: 'unroll timing (one step per vblank), the hand box icon while open', grade: 'hyp', note: 'icon LUT + 1 is code; the timing is not traced' },
] as const;
