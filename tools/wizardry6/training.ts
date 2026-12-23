/**
 * Wizardry 6 (Amiga): the roster maintenance screens (game state 0x10, LAB_1042 -> LAB_1285 CODE+0x308ca), game-rules section 36, pass 31. Original
 * TypeScript derived from the disassembly only, harness-checked against Bane's own code under Unicorn (`oracle/training.py`,
 * `__tests__/training.test.ts`): the 320 x 200 display and the pointer region table at every wait, the roster file, the record buffer and the log.
 *
 *  - `trainingMenu`: LAB_1285 with its item menu LAB_105D, input loop LAB_1047 and frame LAB_1250 / LAB_1072;
 *  - create LAB_1251 (name line LAB_104D, name check LAB_124A, free slot LAB_1245), then the creation screens LAB_123C (creation-screens.ts,
 *    game-rules section 37; a caller that gives no `createScreens` gets a `create` step instead);
 *  - view LAB_1264, delete LAB_125C, rename LAB_125F, portrait LAB_1262 (picker LAB_122E);
 *  - the character picker LAB_126D / LAB_1265 and the record screen LAB_1256 (LAB_1223, LAB_1085, LAB_1089, LAB_108A, LAB_1152, LAB_1081).
 *
 * All text is the user's messages; the only protection-free screens of state 0x10 are these.
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import { printMessage, type W6Screen, type W6Win } from './screen';
import { MD, hitRegion, regionsOf, type MenuInput } from './combat-menu';
import { load } from './options-menu';
import { cell, lineInput, num, type SheetCtx, type SheetGen } from './sheet';

/** message ids */
export const TR_MSG = {
  keys: 0x3e8, items: 0x46a, pickView: 0x469, pickDelete: 0x461, pickRename: 0x462, pickPortrait: 0x463, pickExit: 0x464, sure: 0x465, yesNo: 0x466,
  newName: 0x468, createName: 0x44c, nameTaken: 0x44e, portrait: 0x458, portrait2: 0x459, portraitTitle: 0x45f, press: 0x456,
  race: 0x64, cls: 0x78, gender: 0x8c, rank: 0x320, labels: 0xc8, attrs: 0xcc, hp: 0xd4, stamina: 0xd5, karma: 0x453,
} as const;
/** the menu's items in the game's order (the jump table of LAB_1285) */
export const TR_ITEM = { create: 0, view: 1, delete: 2, rename: 3, portrait: 4, exit: 5 } as const;
/** A4 displacements */
export const TR = {
  record: -10452, karma: -10454, fixedPool: -10456, keys: -9920, flags: -29122, slots: -29128, pens: -31916, delayWord: -18604,
} as const;
export const RS = 0x1b0;

export interface TrWait {
  /** `karma`: the creation's karma roll, which the game re-rolls until a key or click (creation-screens.ts) */
  kind: 'input' | 'line' | 'press' | 'karma';
  prompt: 'menu' | 'roster' | 'portrait' | 'name' | 'record' | 'race' | 'gender' | 'class' | 'attr' | 'karma' | 'skill' | 'realm' | 'list' | 'confirm';
  regions: [number, number, number, number][];
  /** a karma wait: one more pass of the game's roll loop (rolls on the run's generator and redraws the number); the input that ends the wait
   *  carries the number of passes made as `polls` */
  spin?: () => void;
}
/**
 * `loop`: the menu is back at its head with everything of the last action written; `delay`: the game's timed pause over the display as it stands
 * (units of LAB_005E); `create`: the game calls its creation screens LAB_123C with this name and free slot. Each is resumed with no input.
 */
export type TrStep = TrWait | { kind: 'loop' } | { kind: 'delay'; units: number } | { kind: 'create'; name: string; slot: number };
export type TrGen<T> = Generator<TrStep, T, MenuInput>;

export interface TrCtx {
  s: W6Screen; m: W6Bytes; a4: number;
  msg(id: number): string | undefined;
  fx: Effect[];
  /** the roster file's record of `slot` (LAB_1043 mode 0) */
  record(slot: number): Uint8Array;
  /** LAB_1043 mode 1: write the record (the header's slot flags are the ones in memory, A4-29122) */
  write(slot: number, rec: Uint8Array): void;
  /** LAB_1223: portrait `id` into the tiles of position 0 (font 2, tiles 72..80) */
  portrait(id: number): void;
  /** LAB_123C, the creation screens (creation-screens.ts). Without it the menu only announces the call (a `create` step) */
  createScreens?: (c: TrCtx, wins: Wins, name: string, slot: number) => TrGen<void>;
}

export interface Wins { top: W6Win; low: W6Win; panel: W6Win }

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
export const W = (c: TrCtx, d: number) => s16(c.m.u16(c.a4 + d));
export const w = (c: TrCtx, d: number, v: number) => c.m.w16(c.a4 + d, v & 0xffff);
export const text = (c: TrCtx, id: number) => load(c, id);
export const mouse = (c: TrCtx) => W(c, MD.mouse) !== 0;
export function region(c: TrCtx, k: number, x0: number, y0: number, x1: number, y1: number): void {
  const a = c.a4 + MD.regions + 4 * k;
  c.m.w8(a, x0 & 0xff); c.m.w8(a + 1, y0 & 0xff); c.m.w8(a + 2, x1 & 0xff); c.m.w8(a + 3, y1 & 0xff);
}
function cstr(c: TrCtx, a: number, max: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = c.m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
const zName = (r: Uint8Array): Uint8Array => { const n = r.indexOf(0); return r.subarray(0, n < 0 ? r.length : n); };
const chars = (b: Uint8Array): string => String.fromCharCode(...b);
const sheetCtx = (c: TrCtx) => ({ s: c.s, fx: c.fx }) as unknown as SheetCtx;

// the record buffer
export const rec = (c: TrCtx, o: number) => c.m.u8(c.a4 + TR.record + o);
export const rec16 = (c: TrCtx, o: number) => s16(c.m.u16(c.a4 + TR.record + o));
const rec32 = (c: TrCtx, o: number) => c.m.u32(c.a4 + TR.record + o) | 0;
function readRecord(c: TrCtx, slot: number): void { c.record(slot).subarray(0, RS).forEach((b, k) => c.m.w8(c.a4 + TR.record + k, b)); }
function writeRecord(c: TrCtx, slot: number): void { c.write(slot, Uint8Array.from({ length: RS }, (_, k) => rec(c, k))); }

// ---- input and the item menu -----------------------------------------------------------------------------------------------------------------------------------

/** LAB_1047 (CODE+0x29bfe): the index of a key of the key string, or of the region clicked in mouse mode */
export function* input(c: TrCtx, prompt: TrWait['prompt']): TrGen<{ k: number; click: boolean }> {
  w(c, MD.clicked, 0);
  for (;;) {
    const inp = yield { kind: 'input', prompt, regions: regionsOf(c.m, c.a4) };
    if ('key' in inp) {
      const k = cstr(c, c.a4 + TR.keys, 64).indexOf(inp.key & 0xff);
      if (k >= 0) return { k, click: false };
    } else if ('click' in inp && W(c, MD.mouse) === 1) {
      const k = hitRegion(c.m, c.a4, inp.click[0], inp.click[1]);
      w(c, MD.click, k >= 0 ? 1 : 0);
      if (k >= 0) { w(c, MD.clicked, 1); return { k, click: true }; }
    }
  }
}

/** LAB_105D (CODE+0x29e64): the items of `flags` (1 = shown, -1 = end) from message `base`, `rows` to a column; returns the item's index */
export function* menu(c: TrCtx, win: W6Win, base: number, flags: readonly number[], x0: number, y0: number, colStep: number, rows: number, colour: number, sel: number,
  prompt: TrWait['prompt'] = 'menu'): TrGen<number> {
  const { s } = c;
  const pos = (n: number) => ({ x: trunc(n / rows) * colStep + x0, y: (n % rows) + y0 });
  const items: { at: number; t: Uint8Array }[] = [];
  for (let i = 0; flags[i] !== -1; i++) {
    if (flags[i] !== 1) continue;
    const n = items.length, { x, y } = pos(n), t = text(c, base + i);
    s.gotoxy(win, x, y);
    if (!mouse(c) && sel === n) s.putsText(win, t, -colour); else s.putsTile(win, t, 3);
    items.push({ at: i, t });
    region(c, n, win.x + x, win.y + y, t.length + win.x + x - 1, win.y + y);
  }
  const n = items.length;
  region(c, n, 0xff, 0, 0, 0);
  const goto = (k: number) => { const { x, y } = pos(k); s.gotoxy(win, x, y); };
  const plain = () => { goto(sel); s.putsTile(win, items[sel]?.t ?? '', 3); };
  for (;;) {
    if (!mouse(c)) { goto(sel); s.putsText(win, items[sel]?.t ?? '', -colour); }
    const r = yield* input(c, prompt);
    if (r.click) return items[r.k]?.at ?? 0;
    if (r.k === 1) { if (sel - rows >= 0) { plain(); sel -= rows; } }
    else if (r.k === 2) { if (sel % rows > 0) { plain(); sel--; } }
    else if (r.k === 3) { if (sel + rows < n) { plain(); sel += rows; } }
    else if (r.k === 4) { if (sel % rows < rows - 1 && sel + 1 < n) { plain(); sel++; } }
    else if (r.k === 5) return items[sel]?.at ?? 0;
  }
}

// ---- drawing -----------------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_106E: the top window's row 5 right of the frame blanked */
export function clearTitle(c: TrCtx, top: W6Win): void {
  c.s.gotoxy(top, 0x15, 5);
  do c.s.putTile(top, 0x20, 3); while (top.cx < 0x27);
}
/** LAB_1070: message `id` centred on that row */
export function title(c: TrCtx, top: W6Win, id: number): void {
  clearTitle(c, top);
  const t = text(c, id);
  c.s.gotoxy(top, 30 - trunc((t.length + 1) / 2), 5);
  c.s.putsTile(top, t, 3);
}

/** LAB_1072: the record screen's frame, written into the deferred top window's cells */
export function frame(c: TrCtx, win: W6Win): void {
  const t = (x: number, y: number, v: number) => cell(win, x, y, v);
  t(0, 0, 1); t(39, 0, 3); t(0, 19, 6);
  for (let x = 1; x < 39; x++) t(x, 0, 2);
  for (let x = 1; x < 20; x++) t(x, 19, 7);
  for (let y = 1; y < 19; y++) t(0, y, 4);
  for (let y = 1; y < 6; y++) t(39, y, 5);
  for (const y of [4, 13, 15, 17]) t(0, y, 9);
  t(39, 4, 10); t(2, 19, 11); t(10, 19, 11); t(12, 19, 11); t(20, 19, 8);
  for (let x = 1; x < 39; x++) t(x, 4, 12);
  for (let x = 21; x < 39; x++) t(x, 6, 7);
  t(20, 4, 14); t(20, 5, 13);
  for (let y = 7; y < 19; y++) t(20, y, 5);
  t(20, 6, 21);
  for (const y of [13, 15, 17]) t(20, y, 10);
  t(39, 6, 8);
  for (let x = 1; x < 20; x++) { t(x, 13, 12); t(x, 15, 12); t(x, 17, 12); }
  for (const x of [2, 10, 12]) t(x, 13, 14);
  for (let y = 14; y < 19; y++) for (const x of [2, 10, 12]) t(x, y, 13);
  for (const x of [2, 10, 12]) { t(x, 15, 16); t(x, 17, 16); }
  clearTitle(c, win);
}

/** LAB_1250(top, low): the two windows and the panel emptied, the frame drawn */
export function screenStart(c: TrCtx, { top, low, panel }: Wins): void {
  const { s } = c;
  s.fill(top, 0, 1, 0);
  s.fill(low, 0x20, 3, 0);
  s.fill(panel, 0x20, 3, 0);
  s.begin(top);
  frame(c, top);
  s.end(top);
  s.flush();
}

/** LAB_1085(win, x, y): the portrait's 3 x 3 tiles */
export function portraitTiles(c: TrCtx, win: W6Win, x: number, y: number): void {
  for (let r = 0; r < 3; r++) {
    c.s.gotoxy(win, x, y + r);
    for (let i = 0; i < 3; i++) c.s.putTile(win, 72 + 3 * r + i, 2);
  }
}

export const say = (c: TrCtx, win: W6Win, id: number, x: number, y: number, colour: number) => { c.s.gotoxy(win, x, y); c.s.putsText(win, text(c, id), colour); };
export const bump = (win: W6Win, n = 1) => { win.cx = (win.cx + n) & 0xff; };
export const number = (c: TrCtx, win: W6Win, n: number, width: number, pen: number) => num(sheetCtx(c), win, n, width, pen);
/** LAB_1089: name, gender and race, class */
function identity(c: TrCtx, top: W6Win): void {
  const { s } = c;
  s.gotoxy(top, 4, 1); s.putsText(top, cstr(c, c.a4 + TR.record, RS), 5);
  s.gotoxy(top, 13, 1);
  s.putText(top, text(c, TR_MSG.gender + rec(c, 414))[0] ?? 0, 1);
  s.putText(top, 0x2d, 1);
  s.putsText(top, text(c, TR_MSG.race + rec(c, 413)), 1);
  say(c, top, TR_MSG.cls + rec(c, 415), 13, 2, 1);
}

/** LAB_108A with LAB_1081: age, level, rank, experience, gold, the icons and the six spell point pools */
export function stats(c: TrCtx, top: W6Win): void {
  const { s } = c;
  s.gotoxy(top, 4, 1); s.putsText(top, cstr(c, c.a4 + TR.record, RS), 5);
  s.gotoxy(top, 4, 2); s.putText(top, 0x1e, 5); number(c, top, s16(trunc(rec32(c, 8) / 365)), 3, 14);
  s.gotoxy(top, 4, 3); s.putText(top, 0x1f, 5); number(c, top, rec16(c, 38), 3, 12);
  say(c, top, TR_MSG.labels, 13, 3, 8); bump(top); number(c, top, rec16(c, 36), 3, 9);
  say(c, top, TR_MSG.labels + 1, 25, 1, 11);
  const rank = text(c, TR_MSG.rank + rec(c, 415) * 10 + rec(c, 416));
  s.gotoxy(top, 39 - rank.length, 1); s.putsText(top, rank, 3);
  say(c, top, TR_MSG.labels + 2, 25, 2, 14); bump(top); number(c, top, rec32(c, 12), 10, 6);
  say(c, top, TR_MSG.labels + 3, 25, 3, 14); bump(top); number(c, top, rec32(c, 16), 10, 6);
  ([[1, 14, 0x23], [1, 16, 0x24], [1, 18, 0x25], [11, 14, 0x26], [11, 16, 0x27], [11, 18, 0x28]] as const).forEach(([x, y, t]) => { s.gotoxy(top, x, y); s.putTile(top, t, 2); });
  pools(c, top);
}

/** LAB_1081: the six spell point pools, current / maximum */
export function pools(c: TrCtx, top: W6Win): void {
  const { s } = c;
  for (let k = 0; k < 6; k++) {
    const pen = W(c, TR.pens + 2 * k);
    s.gotoxy(top, k < 3 ? 3 : 13, (k % 3) * 2 + 14);
    number(c, top, rec16(c, 40 + 4 * k), 3, pen);
    s.putText(top, 0x2f, 9);
    number(c, top, rec16(c, 42 + 4 * k), 3, pen);
  }
}

/** LAB_1152: the eight attributes, the bonus pool while there is one (creation), hit points and stamina */
export function attributes(c: TrCtx, top: W6Win): void {
  const { s } = c;
  for (let i = 0; i < 8; i++) { say(c, top, TR_MSG.attrs + i, 1, i + 5, 5); bump(top); number(c, top, rec(c, 300 + i), 2, 1); }
  if (W(c, TR.karma) >= 0) { s.gotoxy(top, 10, 11); printMessage(s, TR_MSG.karma, top, 0xfff9, c.msg); bump(top); number(c, top, W(c, TR.karma), 2, 7); }
  say(c, top, TR_MSG.hp, 10, 5, 4); bump(top); number(c, top, rec16(c, 24), 4, 6);
  s.putText(top, 0x2f, 8); s.gotoxy(top, 14, 6); number(c, top, rec16(c, 26), 4, 6);
  say(c, top, TR_MSG.stamina, 10, 8, 4); bump(top, 2); number(c, top, rec16(c, 28), 3, 6);
  s.putText(top, 0x2f, 8); s.gotoxy(top, 15, 9); number(c, top, rec16(c, 30), 3, 6);
}

/** LAB_1256(slot): the record screen of a roster character */
function recordScreen(c: TrCtx, wins: Wins, slot: number): void {
  screenStart(c, wins);
  readRecord(c, slot);
  w(c, TR.karma, 0xffff);
  c.portrait(rec(c, 412));
  portraitTiles(c, wins.top, 1, 1);
  identity(c, wins.top);
  stats(c, wins.top);
  attributes(c, wins.top);
}

/** LAB_1257: the prompt on the bottom window; Return, or in mouse mode any click */
function* pressKey(c: TrCtx, { low }: Wins): TrGen<void> {
  const { s } = c;
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  s.gotoxy(low, 12, 1);
  printMessage(s, TR_MSG.press, low, 0x12, c.msg);
  for (;;) {
    if (W(c, MD.mouse) === 1) { region(c, 0, 0, 0, 39, 24); region(c, 1, 0xff, 0, 0, 0); }
    const inp = yield { kind: 'press', prompt: 'record', regions: regionsOf(c.m, c.a4) };
    if ('key' in inp) { if ((inp.key & 0xff) === 13) return; }
    else if ('click' in inp && W(c, MD.mouse) === 1) {
      const k = hitRegion(c.m, c.a4, inp.click[0], inp.click[1]);
      w(c, MD.click, k >= 0 ? 1 : 0);
      if (k >= 0) return;
    }
  }
}

// ---- the character picker ------------------------------------------------------------------------------------------------------------------------------------

/** LAB_1107(panel, 0): the list's arrow column */
function listFrame(c: TrCtx, win: W6Win): void {
  const { s } = c;
  s.fill(win, 0x20, 3, 0);
  s.begin(win);
  const t = (y: number, v: number) => { s.gotoxy(win, 0, y); s.putTile(win, v, 2); };
  t(0, 0x45);
  for (let y = 1; y < 6; y++) t(y, 0x47);
  t(6, 0x46);
  s.end(win);
}

interface Entry { slot: number; name: Uint8Array; gender: number; race: number; cls: number }

/** LAB_1265: the seven rows of the list around `sel` */
function listRows(c: TrCtx, win: W6Win, sel: number, lit: boolean, list: readonly Entry[]): void {
  const { s } = c;
  listFrame(c, win);
  s.begin(win);
  for (let d = -3; d <= 3; d++) {
    const e = list[sel + d];
    if (sel + d < 0 || !e) continue;
    s.gotoxy(win, 1, d + 3);
    const gender = text(c, TR_MSG.gender + e.gender)[0] ?? 0, race = text(c, TR_MSG.race + e.race).subarray(0, 3), cls = text(c, TR_MSG.cls + e.cls).subarray(0, 3);
    if (lit && d === 0) {
      s.putsText(win, e.name, 5);
      while (win.cx < 9) s.putText(win, 0x20, 1);
      s.putText(win, gender, 7);
      s.putText(win, 0x2d, 9);
      s.putsText(win, race, 6);
      s.putText(win, 0x20, 1);
      s.putsText(win, cls, 3);
    } else {
      s.putsTile(win, e.name, 3);
      while (win.cx < 9) s.putTile(win, 0x20, 3);
      s.putTile(win, gender, 3);
      s.putTile(win, 0x2d, 3);
      s.putsTile(win, race, 3);
      bump(win);
      s.putsTile(win, cls, 3);
    }
  }
  s.end(win);
  s.redraw(win);
}

/** LAB_126D(low, panel, msg): the slot of a roster character (flag 1), or -1 */
function* pick(c: TrCtx, { low, panel }: Wins, msgId: number): TrGen<number> {
  const { s } = c;
  const list: Entry[] = [];
  for (let slot = 0; slot < W(c, TR.slots); slot++) {
    if (c.m.u8(c.a4 + TR.flags + slot) !== 1) continue;
    readRecord(c, slot);
    list.push({ slot, name: Uint8Array.from(cstr(c, c.a4 + TR.record, RS)), gender: rec(c, 414), race: rec(c, 413), cls: rec(c, 415) });
  }
  if (!list.length) return -1;   // unreachable from the menu: the items are hidden then
  const n = list.length;
  s.fill(low, 0x20, 3, 0);
  s.fill(panel, 0x20, 3, 0);
  s.begin(low);
  const head = text(c, msgId);
  s.gotoxy(low, 20 - trunc((head.length + 1) / 2), 1);
  s.putsTile(low, head, 3);
  s.end(low);
  listFrame(c, panel);
  s.flush();
  const exit = text(c, TR_MSG.pickExit);
  let sel = 0, onExit = false;
  region(c, 0, panel.x + 1, panel.y + 3, panel.x + 19, panel.y + 3);
  region(c, 1, panel.x, panel.y, panel.x, panel.y);
  region(c, 2, panel.x, panel.y + 6, panel.x, panel.y + 6);
  region(c, 3, low.x + 17, low.y + 3, exit.length + low.x + 16, low.y + 3);
  region(c, 4, 0xff, 0, 0, 0);
  for (;;) {
    s.gotoxy(low, 17, 3);
    if (onExit) s.putsText(low, exit, 0xfffb); else s.putsTile(low, exit, 3);
    listRows(c, panel, sel, !onExit, list);
    const r = yield* input(c, 'roster');
    let k = r.k;
    if (r.click) {
      if (k === 0) k = 5;
      else if (k === 1) k = 2;
      else if (k === 2) k = 4;
      else if (k === 3) { onExit = true; k = 5; }
    }
    if (k === 1) onExit = true;
    else if (k === 2) { if (onExit) onExit = false; else if (sel > 0) sel--; }
    else if (k === 3) onExit = false;
    else if (k === 4) { if (onExit) onExit = false; else if (sel + 1 < n) sel++; }
    if (k === 5) break;
  }
  return onExit ? -1 : list[sel]!.slot;
}

// ---- the actions ---------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_124A: a used roster slot already holds this name */
function nameTaken(c: TrCtx, name: string): boolean {
  for (let slot = 0; slot < W(c, TR.slots); slot++) {
    if (c.m.u8(c.a4 + TR.flags + slot) === 0) continue;
    if (chars(zName(c.record(slot))) === name) return true;
  }
  return false;
}
/** LAB_1245: the first free slot, or -1 */
function freeSlot(c: TrCtx): number {
  for (let slot = 0; slot < W(c, TR.slots); slot++) if (c.m.u8(c.a4 + TR.flags + slot) === 0) return slot;
  return -1;
}
/** LAB_124F: the name is taken: the line, the beep, the timed pause */
function* refuseName(c: TrCtx, { low }: Wins): TrGen<void> {
  c.s.gotoxy(low, 6, 2);
  printMessage(c.s, TR_MSG.nameTaken, low, 0x12, c.msg);
  c.fx.push(['jt-32634', '0000']);
  yield { kind: 'delay', units: c.m.u16(c.a4 + TR.delayWord) };
}
/** the eight cells of a name field blanked (JT -32724) and the line typed there (LAB_104D: 7 characters) */
function* nameLine(c: TrCtx, { low }: Wins): TrGen<string> {
  const { s } = c, x = low.cx, y = low.cy;
  s.gotoxy(low, x, y); s.putsText(low, ' '.repeat(8), 0);
  s.gotoxy(low, x, y);
  const buf = yield* lineInput(sheetCtx(c), low, 7, false) as unknown as SheetGen<number[]> as unknown as TrGen<number[]>;
  return String.fromCharCode(...buf);
}

/** LAB_1251 */
function* create(c: TrCtx, wins: Wins): TrGen<void> {
  screenStart(c, wins);
  const slot = freeSlot(c);
  if (slot === -1) return;
  c.s.gotoxy(wins.low, 1, 1);
  printMessage(c.s, TR_MSG.createName, wins.low, 0x12, c.msg);
  const name = yield* nameLine(c, wins);
  w(c, TR.fixedPool, 0);
  if (!name) return;
  if (nameTaken(c, name)) yield* refuseName(c, wins);
  else if (c.createScreens) yield* c.createScreens(c, wins, name, slot);
  else yield { kind: 'create', name, slot };
}

/** LAB_1264 */
function* view(c: TrCtx, wins: Wins, slot: number): TrGen<void> {
  recordScreen(c, wins, slot);
  yield* pressKey(c, wins);
}

/** LAB_125C: the record screen, yes or no; yes frees the slot */
function* remove(c: TrCtx, wins: Wins, slot: number): TrGen<void> {
  recordScreen(c, wins, slot);
  const { low } = wins;
  c.s.gotoxy(low, 5, 1);
  printMessage(c.s, TR_MSG.sure, low, 0x12, c.msg);
  const k = yield* menu(c, low, TR_MSG.yesNo, [1, 1, -1], low.cx + 1, 1, 4, 1, 5, 1);
  if (k === 0) c.m.w8(c.a4 + TR.flags + slot, 0);
}

/** LAB_125F */
function* rename(c: TrCtx, wins: Wins, slot: number): TrGen<void> {
  recordScreen(c, wins, slot);
  const { top, low } = wins, { s } = c;
  s.gotoxy(low, 1, 1);
  printMessage(s, TR_MSG.newName, low, 0x12, c.msg);
  const name = yield* nameLine(c, wins);
  if (!name) return;
  if (nameTaken(c, name)) { yield* refuseName(c, wins); return; }
  [...name, '\0'].forEach((ch, k) => c.m.w8(c.a4 + TR.record + k, ch.charCodeAt(0)));
  writeRecord(c, slot);
  s.gotoxy(top, 4, 1); s.putsText(top, ' '.repeat(8), 0);
  identity(c, top);
  yield* pressKey(c, wins);
}

/** LAB_122E: previous / next over the 42 portraits in the panel, done */
export function* portraitPick(c: TrCtx, { top, low, panel }: Wins): TrGen<void> {
  const { s } = c;
  s.fill(panel, 0x20, 3, 0); s.redraw(panel);
  s.fill(low, 0x20, 3, 0); s.redraw(low);
  s.gotoxy(low, 9, 1); printMessage(s, TR_MSG.portrait, low, 0x12, c.msg);
  s.gotoxy(low, 12, 2); printMessage(s, TR_MSG.portrait2, low, 0x12, c.msg);
  title(c, top, TR_MSG.portraitTitle);
  region(c, 0, low.x + 9, low.y + 1, low.x + 9, low.y + 1);
  region(c, 1, low.x + 10, low.y + 1, low.x + 10, low.y + 1);
  region(c, 2, low.x + 18, low.y + 2, low.x + 18, low.y + 2);
  region(c, 3, 0xff, 0, 0, 0);
  const at = c.a4 + TR.record + 412;
  let shown = -1;
  for (;;) {
    const id = c.m.u8(at);
    if (id !== shown) { c.portrait(id); shown = id; }
    portraitTiles(c, panel, 8, 3);
    const r = yield* input(c, 'portrait');
    const k = r.click ? [1, 3, 5][r.k] ?? r.k : r.k;
    if (k === 1) c.m.w8(at, (c.m.u8(at) + 41) % 42);
    else if (k === 3) c.m.w8(at, (c.m.u8(at) + 1) % 42);
    if (k === 5) break;
  }
  clearTitle(c, top);
  s.fill(panel, 0x20, 3, 0); s.redraw(panel);
  s.fill(low, 0x20, 3, 0); s.redraw(low);
  portraitTiles(c, top, 1, 1);
}

/** LAB_1262 */
function* portrait(c: TrCtx, wins: Wins, slot: number): TrGen<void> {
  recordScreen(c, wins, slot);
  const old = rec(c, 412);
  yield* portraitPick(c, wins);
  if (rec(c, 412) !== old) { writeRecord(c, slot); yield* pressKey(c, wins); }
}

// ---- the menu -------------------------------------------------------------------------------------------------------------------------------------------------

/** which items the menu shows (CODE+0x3094e..0x309d8) */
export function trainingFlags(c: TrCtx): number[] {
  let used = 0;
  for (let slot = 0; slot < W(c, TR.slots); slot++) if (c.m.u8(c.a4 + TR.flags + slot) === 1) used = 1;
  return [freeSlot(c) === -1 ? 0 : 1, used, used, used, used, 1, -1];
}

/** LAB_1285: the roster maintenance menu until its exit item */
export function* trainingMenu(c: TrCtx): TrGen<void> {
  const { s, m, a4 } = c;
  const keys = text(c, TR_MSG.keys);
  for (let k = 0; k <= keys.length; k++) m.w8(a4 + TR.keys + k, keys[k] ?? 0);
  const wins: Wins = {
    top: s.create(0, 0, 40, 20, 0x14, -1, 0, 0),
    low: s.create(0, 20, 40, 5, 0x13, -1, 0, 0),
    panel: s.create(0x15, 7, 0x13, 0x0d, 0x15, -1, 0, 0),
  };
  for (;;) {
    yield { kind: 'loop' };
    screenStart(c, wins);
    const flags = trainingFlags(c);
    const cursor = flags.slice(0, TR_ITEM.exit).filter(f => f === 1).length;
    const item = yield* menu(c, wins.low, TR_MSG.items, flags, 4, 1, 12, 2, 5, cursor);
    if (item === TR_ITEM.create) yield* create(c, wins);
    else if (item === TR_ITEM.exit) break;
    else {
      const slot = yield* pick(c, wins, [TR_MSG.pickView, TR_MSG.pickDelete, TR_MSG.pickRename, TR_MSG.pickPortrait][item - 1]!);
      if (slot === -1) continue;
      if (item === TR_ITEM.view) yield* view(c, wins, slot);
      else if (item === TR_ITEM.delete) yield* remove(c, wins, slot);
      else if (item === TR_ITEM.rename) yield* rename(c, wins, slot);
      else yield* portrait(c, wins, slot);
    }
  }
  s.destroy(wins.panel, 0);
  s.destroy(wins.low, 0);
  s.destroy(wins.top, 0);
}
