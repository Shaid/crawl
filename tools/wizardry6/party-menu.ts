/**
 * Wizardry 6 (Amiga): the party menu (game state 4, LAB_043B CODE+0x8b32) with its menu widget, input loop, pickers and picture (game-rules section 35, pass 30).
 * Harness-checked against Bane's own code under Unicorn (`oracle/partymenu.py`, `__tests__/partymenu.test.ts`): the 320 x 200 display and the pointer region table at
 * every input wait, the party memory and the final state.
 *
 *  - `partyMenu`: LAB_043B with LAB_0435 (cursor among the shown items), the list menu LAB_0351, the add picker LAB_0410 / LAB_03F8 (roster list, LAB_03F0 /
 *    LAB_03ED / LAB_03EB), the member pick LAB_041A / LAB_0419, remove LAB_0413 and remove-all LAB_0431. Party memory goes through `partyAdd` / `partyRemove`
 *    (chargen.ts, section 13).
 *  - the input loop LAB_0347: a generator that yields at each wait; the driver runs `idleTick` once per pass in which nothing arrived (every tenth pass the
 *    picture changes frame).
 *  - the picture: LAB_036E / LAB_036C (compose-list cels, LAB_026F direct and mirrored, over a cleared view window, then picture cels of MON02 (slot 2) and
 *    MON08 (slot 4) through LAB_036B / LAB_036A and the cel drawer LAB_0229), and the door opening LAB_036F.
 *
 * The picture cels' places are bytes of the two pictures' section-8 records; the door step is the user's DATA word A4-31886; all text is the user's messages.
 * Not here: the question LAB_0397 the game puts before entering the dungeon (a manual-lookup check; the remake asks nothing), the save-game read LAB_039E and
 * the roster maintenance screens (state 0x10).
 */
import type { W6Bytes } from './combat-screen';
import { drawCels, SLOT_OFFSETS, W6PicBank } from './combat-screen';
import { PLANE, memberBox, printMessage, type W6Screen, type W6Win, type W6PlayWindows, type W6StatusTables } from './screen';
import { drawCel, centred, type W6Cels } from './msgwin';
import { hitRegion, regionsOf, MD, type MenuInput } from './combat-menu';
import { load } from './options-menu';
import { partyAdd, partyRemove, freePosition } from './chargen';

/** message ids */
export const PM_MSG = {
  keys: 0x3e8, title: 0x3e9, items: 0x3ea, whichAdd: 0x4b1, review: 0x4b2, remove: 0x4b3, listLabel: 0x4b6, listExit: 0x4b7,
  doors1: 0x4bc, doors2: 0x4bd, escMouse: 0x7eb, escKeys: 0x7ec, race: 0x64, cls: 0x78, gender: 0x8c,
} as const;
/** the menu's items in the game's order (the jump table of LAB_043B) */
export const PM_ITEM = { add: 0, review: 1, remove: 2, start: 3, resume: 4, training: 5, quitTitle: 6, quitGame: 7 } as const;
/** A4 displacements */
export const PM = {
  state: -18610, state2: -18608, count: -15306, member: -15304, list: -15330, pos: -15318, flags: -29122, slots: -29128, header: -29130,
  keys: -11716, tick: -11722, toggle: -11736, doorX: -11720, doorY: -11718, doorStep: -31886, rosterSlots: -11472, names: -11696,
  genders: -11568, races: -11536, classes: -11504,
} as const;
const REC = -17922, RS = 0x1b0;

export interface PmWait { kind: 'input'; prompt: 'menu' | 'roster' | 'member'; regions: [number, number, number, number][] }
/** `loop`: the menu is back at its head with everything of the last action written (the driver may commit and drop the inputs); it is resumed at once */
export type PmStep = PmWait | { kind: 'loop'; cursor: number };
export type PmGen<T> = Generator<PmStep, T, MenuInput>;
export type PmResult = { item: 'review'; member: number } | { item: 'start' | 'resume' | 'training' | 'quitTitle' | 'quitGame' };

export interface PmCtx {
  s: W6Screen; ws: W6PlayWindows; m: W6Bytes; a4: number;
  msg(id: number): string | undefined;
  tables: W6StatusTables;
  cels: W6Cels;
  /** the picture slots 2 and 4 (`pictureBank`) */
  pics: PmPictures;
  /** the roster file's record of `slot` (LAB_033B) */
  record(slot: number): Uint8Array;
  /** LAB_0371: portrait `id` into the font tiles of party position `pos` */
  portrait(id: number, pos: number): void;
}

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const W = (c: PmCtx, d: number) => s16(c.m.u16(c.a4 + d));
const w = (c: PmCtx, d: number, v: number) => c.m.w16(c.a4 + d, v & 0xffff);
const P = (c: PmCtx, i: number) => c.a4 + REC + i * RS;

function record(c: PmCtx, i: number): Uint8Array {
  const out = new Uint8Array(RS), a = P(c, i);
  for (let k = 0; k < RS; k++) out[k] = c.m.u8(a + k);
  return out;
}
function cstr(c: PmCtx, a: number, max: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = c.m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
const text = (c: PmCtx, id: number) => load(c, id);
function region(c: PmCtx, k: number, x0: number, y0: number, x1: number, y1: number): void {
  const a = c.a4 + MD.regions + 4 * k;
  c.m.w8(a, x0 & 0xff); c.m.w8(a + 1, y0 & 0xff); c.m.w8(a + 2, x1 & 0xff); c.m.w8(a + 3, y1 & 0xff);
}

// ---- the picture ---------------------------------------------------------------------------------------------------------------------------------------------

/** the two pictures the menu draws from, with their section-8 records: MON02 in slot 2 (loaded at start-up, LAB_032B) and MON08 in slot 4 (LAB_0364) */
export interface PmPictures { bank: W6PicBank; rec2: Uint8Array; rec4: Uint8Array }

export function pictureBank(section8: (pic: number) => Uint8Array | undefined, picFile: (pic: number) => Uint8Array | undefined): PmPictures | null {
  const bank = new W6PicBank();
  const load = (pic: number, slot: number): Uint8Array | null => {
    const rec = section8(pic), file = picFile(pic);
    if (!rec || !file) return null;
    const len = ((rec[4]! << 24) | (rec[5]! << 16) | (rec[6]! << 8) | rec[7]!) >>> 0, off = SLOT_OFFSETS[slot]!;
    bank.buf.set(file.subarray(0, Math.min(len, file.length, bank.buf.length - off)), off);
    return rec;
  };
  const rec2 = load(2, 2), rec4 = load(8, 4);
  return rec2 && rec4 ? { bank, rec2, rec4 } : null;
}

const REV = Uint8Array.from({ length: 256 }, (_, v) => Array.from({ length: 8 }, (_, k) => ((v >> k) & 1) << (7 - k)).reduce((a, b) => a | b, 0));

/** LAB_026F(idx, mode, place) with `place` != -1 (LAB_027B, CODE+0x3f04): the graphic of compose record `idx`, mirrored, at the place of record `place` */
export function drawCelMirrored(draw: Uint8Array, cels: W6Cels, idx: number, mode: number, place: number): void {
  const e = cels.compose[idx], at = cels.compose[place];
  if (!e || !at || !at.width) return;
  const g = cels.dirs[e.dir];
  if (!g) return;
  const dst = ((at.x + at.clip) & 0xffff) + at.y * 40, size = g.w * g.h;
  for (let r = 0; r < g.h; r++) for (let p = 0; p < 4; p++) for (let i = 0; i < at.width; i++) {
    const o = dst + r * 40 + i;
    if (o < 0 || o >= PLANE) continue;
    const v = REV[g.data[p * size + r * g.w + g.w - 1 - at.clip - i] ?? 0]!;
    draw[p * PLANE + o] = mode ? draw[p * PLANE + o]! | v : v;
  }
}

/** LAB_026E (CODE+0x3d14): the window's rectangle of the drawing BitMap cleared */
function clearDraw(c: PmCtx, win: W6Win): void {
  for (let p = 0; p < 4; p++) for (let y = 8 * win.y; y < 8 * (win.y + win.h); y++) c.s.draw.fill(0, p * PLANE + y * 40 + win.x, p * PLANE + y * 40 + win.x + win.w);
}

/** compose records of LAB_036C: the mirrored ones as [graphic, place] */
const MIRRORED: readonly [number, number][] = [[0x7b, 0x7b], [0x7c, 0x7c], [0x7d, 0x7d], [0x14, 0x10], [0x15, 0x11], [0x16, 0x12], [0x10, 0x14], [0x11, 0x15], [0x12, 0x16], [0x97, 0x97], [0x98, 0x98], [0x99, 0x99]];
const PLAIN = [0x19, 0x1c, 0x1f, 0x22];
const BACK = [0x15a, 0x15d, 0x160, 0x169, 0x163, 0x166];

/** LAB_036A / LAB_036B: picture cel `n` at its place (record bytes +8 + 2(n-1) and +58 + n-1), clipped to pixel columns c0..c1 */
function picCel(c: PmCtx, slot: 2 | 4, n: number, dx: number, c0: number, c1: number): void {
  const rec = slot === 4 ? c.pics.rec4 : c.pics.rec2;
  drawCels(c.pics.bank, slot, s16((rec[8 + 2 * (n - 1)] ?? 0) + dx), rec[58 + n - 1] ?? 0, c0, c1, 0, [n], c.s.draw, PLANE);
}

/** LAB_036C (CODE+0x632c): one frame of the picture into the drawing BitMap (the caller presents the view window) */
export function pictureFrame(c: PmCtx, toggle: number, doorX: number, doorY: number): void {
  clearDraw(c, c.ws.view);
  for (const [g, at] of MIRRORED) drawCelMirrored(c.s.draw, c.cels, g, 1, at);
  for (const i of PLAIN) drawCel(c.s.draw, c.cels, i, 0);
  picCel(c, 2, 0x0f, 0, 0x48, 0xf8);
  picCel(c, 2, 0x0c, 0, 0x48, 0xf8);
  picCel(c, 4, 1, 0, 0x48, 0xf8);
  picCel(c, 4, 2, 0, 0x48, 0xf8);
  picCel(c, 4, 3, doorX, 0x80, 0xc0);
  picCel(c, 4, 4, doorY, 0x80, 0xc0);
  if (toggle) { picCel(c, 4, 5, 0, 0x48, 0xf8); picCel(c, 4, 6, 0, 0x48, 0xf8); }
}

/** LAB_036E (CODE+0x64ee): the top strip's pieces, the doors shut and the first frame */
export function pictureStart(c: PmCtx): void {
  for (const i of BACK) drawCel(c.s.draw, c.cels, i, 0);
  w(c, PM.toggle, 0); w(c, PM.doorX, 0); w(c, PM.doorY, 0);
  pictureFrame(c, 0, 0, 0);
}

/** one pass of a wait loop with nothing to read: on the tenth the frame flips and is presented. True when the display changed */
export function idleTick(c: PmCtx): boolean {
  let drew = false;
  if (W(c, PM.tick) === 0) {
    w(c, PM.toggle, (W(c, PM.toggle) + 1) % 2);
    pictureFrame(c, W(c, PM.toggle), W(c, PM.doorX), W(c, PM.doorY));
    c.s.present(c.ws.view);
    drew = true;
  }
  w(c, PM.tick, (W(c, PM.tick) + 1) % 10);
  return drew;
}

// ---- input and the list menu -------------------------------------------------------------------------------------------------------------------------------

/** LAB_0347 (CODE+0x5b7a): the index of a key of the key string, or of the region clicked (`click`) */
function* input(c: PmCtx, prompt: PmWait['prompt']): PmGen<{ k: number; click: boolean }> {
  w(c, MD.clicked, 0);
  for (;;) {
    const inp = yield { kind: 'input', prompt, regions: regionsOf(c.m, c.a4) };
    if ('key' in inp) {
      const k = cstr(c, c.a4 + PM.keys, 64).indexOf(inp.key & 0xff);
      if (k >= 0) return { k, click: false };
    } else if ('click' in inp) {
      if (W(c, MD.mouse) !== 1) continue;
      const k = hitRegion(c.m, c.a4, inp.click[0], inp.click[1]);
      w(c, MD.click, k >= 0 ? 1 : 0);
      if (k >= 0) { w(c, MD.clicked, 1); return { k, click: true }; }
      idleTick(c);
    }
  }
}

const mouse = (c: PmCtx) => W(c, MD.mouse) !== 0;

/** LAB_0351 (CODE+0x5cd2): the items of `flags` (1 = shown, ends at -1) from message `base`, `rows` to a column; returns the item's index */
export function* listMenu(c: PmCtx, win: W6Win, base: number, flags: readonly number[], x0: number, y0: number, colStep: number, rows: number, cursor: number): PmGen<number> {
  const { s, ws } = c;
  const items: { at: number; t: Uint8Array }[] = [];
  s.begin(win);
  for (let i = 0; flags[i] !== -1; i++) {
    if (flags[i] !== 1) continue;
    const n = items.length, x = x0 + trunc(n / rows) * colStep, y = y0 + (n % rows);
    s.gotoxy(win, x, y);
    const t = text(c, base + i);
    s.putsTile(win, t, 3);
    items.push({ at: i, t });
    region(c, n, win.x + x, win.y + y, win.x + x + t.length - 1, win.y + y);
  }
  const n = items.length;
  region(c, n, 0xff, 0, 0, 0);
  s.end(win);
  s.flush();
  s.present(ws.top);
  s.present(ws.view);
  const goto = (k: number) => s.gotoxy(win, trunc(k / rows) * colStep + x0, (k % rows) + y0);
  const plain = (k: number) => { goto(k); s.putsTile(win, items[k]?.t ?? '', 3); };
  for (;;) {
    if (!mouse(c)) { goto(cursor); s.putsText(win, items[cursor]?.t ?? '', 0xfffb); }
    const r = yield* input(c, 'menu');
    if (r.click) return items[r.k]?.at ?? 0;
    switch (r.k) {
      case 1: if (cursor - rows >= 0) { plain(cursor); cursor -= rows; } break;
      case 2: if (cursor % rows > 0) { plain(cursor); cursor--; } break;
      case 3: if (cursor + rows < n) { plain(cursor); cursor += rows; } break;
      case 4: if (cursor % rows < rows - 1 && cursor + 1 < n) { plain(cursor); cursor++; } break;
      default: break;
    }
    if (r.k === 5) return items[cursor]?.at ?? 0;
  }
}

/** LAB_0435: the position of item `item` among the shown ones */
export function shownIndex(flags: readonly number[], item: number): number {
  let n = 0;
  for (let i = 0; i !== item; i++) { if (flags[i] === -1) return 0; if (flags[i] === 1) n++; }
  return n;
}

// ---- the add picker ------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_03EB: `str` on the row-18 divider from column `x`, the cursor one past it */
function dividerText(c: PmCtx, str: Uint8Array, x: number): void {
  const { s, ws } = c;
  s.fillDivider(ws.row18, ws.row18);
  s.dividerMark(ws.row18, ws.row18);
  s.begin(ws.row18);
  s.gotoxy(ws.row18, x, 0);
  s.putsTile(ws.row18, str, 3);
  ws.row18.cx = (ws.row18.cx + 1) & 0xff;
  s.end(ws.row18);
}

/** LAB_03ED: the arrow column of the roster list */
function listFrame(c: PmCtx, win: W6Win, redraw: boolean): void {
  const { s } = c;
  s.fill(win, 0x20, 3, 0);
  s.begin(win);
  const tile = (y: number, t: number) => { s.gotoxy(win, 1, y); s.putTile(win, t, 2); };
  tile(0, 0x45);
  for (let y = 1; y < 4; y++) tile(y, 0x47);
  tile(4, 0x46);
  s.end(win);
  if (redraw) s.redraw(win);
}

interface Entry { slot: number }

/** LAB_03F0: the five rows of the roster around `sel`; the middle one highlighted unless the exit is chosen (`lit`) */
function listRows(c: PmCtx, win: W6Win, sel: number, lit: boolean, list: readonly Entry[]): void {
  const { s, a4 } = c;
  listFrame(c, win, false);
  s.begin(win);
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= list.length) continue;
    s.gotoxy(win, 2, d + 2);
    const name = cstr(c, a4 + PM.names + 8 * i, 8);
    const gender = text(c, PM_MSG.gender + W(c, PM.genders + 2 * i))[0] ?? 0;
    const race = text(c, PM_MSG.race + W(c, PM.races + 2 * i)).subarray(0, 3);
    const cls = text(c, PM_MSG.cls + W(c, PM.classes + 2 * i)).subarray(0, 3);
    if (lit && d === 0) {
      s.putsText(win, name, 5);
      while (win.cx < 10) s.putText(win, 0x20, 1);
      s.putText(win, gender, 7);
      s.putText(win, 0x2d, 9);
      s.putsText(win, race, 6);
      s.putText(win, 0x20, 1);
      s.putsText(win, cls, 3);
    } else {
      s.putsTile(win, name, 3);
      while (win.cx < 10) s.putTile(win, 0x20, 3);
      s.putTile(win, gender, 3);
      s.putTile(win, 0x2d, 3);
      s.putsTile(win, race, 3);
      win.cx = (win.cx + 1) & 0xff;
      s.putsTile(win, cls, 3);
    }
  }
  s.end(win);
  s.redraw(win);
}

/** LAB_03F8 (CODE+0x7f52): pick a free roster character; the index in the list (A4-11472), or -1 */
export function* rosterPick(c: PmCtx): PmGen<number> {
  const { s, ws, m, a4 } = c;
  const list: Entry[] = [];
  for (let slot = 0; slot < W(c, PM.slots); slot++) {
    if (m.u8(a4 + PM.flags + slot) !== 1) continue;
    const rec = c.record(slot), k = list.length;
    let z = 0;
    while (z < RS && rec[z]) z++;
    for (let j = 0; j <= z; j++) m.w8(a4 + PM.names + 8 * k + j, j < z ? rec[j]! : 0);
    w(c, PM.genders + 2 * k, rec[414]!); w(c, PM.races + 2 * k, rec[413]!); w(c, PM.classes + 2 * k, rec[415]!);
    w(c, PM.rosterSlots + 2 * k, slot);
    list.push({ slot });
  }
  if (!list.length) return -1;
  const n = list.length;
  const info = s.create(0, 0x13, 0x13, 5, 0x0a, -4, 0, 0);
  s.fill(info, 0x20, 3, 0);
  const rows = s.create(0x14, 0x13, 0x14, 5, 0x14, -5, 0, 0);
  s.fill(rows, 0x20, 3, 0);
  const title = text(c, PM_MSG.whichAdd);
  dividerText(c, title, 10 - trunc((title.length + 1) / 2));
  s.dividerMark(ws.row24, ws.row18);
  s.begin(info);
  s.gotoxy(info, 6, 1);
  printMessage(s, PM_MSG.listLabel, info, 0x12, c.msg);
  s.end(info);
  listFrame(c, rows, false);
  s.flush();
  const exit = text(c, PM_MSG.listExit);
  let sel = 0, onExit = false;
  region(c, 0, rows.x + 2, rows.y + 2, rows.x + 0x12, rows.y + 2);
  region(c, 1, rows.x + 1, rows.y, rows.x + 1, rows.y);
  region(c, 2, rows.x + 1, rows.y + 4, rows.x + 1, rows.y + 4);
  region(c, 3, info.x + 7, info.y + 3, info.x + exit.length + 6, info.y + 3);
  region(c, 4, 0xff, 0, 0, 0);
  for (;;) {
    s.gotoxy(info, 7, 3);
    if (!mouse(c) && onExit) {
      s.putsText(info, exit, 0xfffb);
      listRows(c, rows, sel, false, list);
    } else {
      s.putsTile(info, exit, 3);
      listRows(c, rows, sel, true, list);
    }
    const r = yield* input(c, 'roster');
    let k = r.k;
    if (r.click) {
      if (k === 0) k = 5;
      else if (k === 1) k = 2;
      else if (k === 2) k = 4;
      else { onExit = true; k = 5; }
    }
    if (k === 1) onExit = true;
    else if (k === 2) { if (onExit) onExit = false; else if (sel > 0) sel--; }
    else if (k === 3) onExit = false;
    else if (k === 4) { if (onExit) onExit = false; else if (sel + 1 < n) sel++; }
    if (k === 5) break;
  }
  s.destroy(info, 0);
  s.destroy(rows, 0);
  s.fillDivider(ws.row18, ws.row18);
  s.dividerMark(ws.row24, ws.row18);
  return onExit ? -1 : sel;
}

const box = (c: PmCtx, i: number) => memberBox(c.s, c.ws, i, record(c, i), W(c, PM.pos + 2 * i), c.tables);

/** LAB_0410 (CODE+0x8410): the picker, then the character into the next party place */
export function* addMember(c: PmCtx): PmGen<void> {
  const pick = yield* rosterPick(c);
  if (pick === -1) return;
  const slot = W(c, PM.rosterSlots + 2 * pick), rec = c.record(slot);
  const at = W(c, PM.count);
  // LAB_037C gives the place before the portrait is loaded into its tiles
  const pos = freePosition(c.m as never, c.a4, at);
  c.portrait(rec[412]!, pos);
  partyAdd(c.m as never, c.a4, pick, rec);
  box(c, at);
}

/** LAB_0413 (CODE+0x84cc): member `k` back to the roster, the boxes redrawn */
export function removeMember(c: PmCtx, k: number): void {
  const { s, ws } = c;
  partyRemove(c.m as never, c.a4, k);
  s.fill(ws.left, 0x20, 3, 0);
  s.fill(ws.right, 0x20, 3, 0);
  for (let i = 0; i < W(c, PM.count); i++) box(c, i);
}

/** LAB_0431 */
export function removeAll(c: PmCtx): void {
  while (W(c, PM.count) > 0) removeMember(c, W(c, PM.count) - 1);
}

// ---- the member pick ---------------------------------------------------------------------------------------------------------------------------------------

/** LAB_041A (CODE+0x8610): pick a party member (0 at once with fewer than two), -1 = none */
export function* memberPick(c: PmCtx, msgId: number): PmGen<number> {
  const { s, ws } = c;
  const n = W(c, PM.count);
  if (n < 2) return 0;
  const win = s.create(0, 0x13, 0x13, 5, 0x19, -4, 0, 0);
  s.fill(win, 0x20, 3, 0);
  const escMouse = text(c, PM_MSG.escMouse), escKeys = text(c, PM_MSG.escKeys), title = text(c, msgId);
  dividerText(c, title, 10 - trunc((title.length + 6) / 2));
  const cx = ws.row18.cx, cy = ws.row18.cy;
  s.dividerMark(ws.row24, ws.row18);
  s.flush();
  s.gotoxy(ws.row18, cx, cy);
  if (W(c, MD.mouse) === 1) s.putsTile(ws.row18, escMouse, 3); else s.putsText(ws.row18, escKeys, 0xfffb);
  const col = (i: number) => (i % 2) * 9 + 2, row = (i: number) => trunc(i / 2) + 1;
  const name = (i: number) => cstr(c, P(c, i), RS);
  for (let i = 0; i < n; i++) {
    s.gotoxy(win, col(i), row(i));
    s.putsTile(win, name(i), 3);
    region(c, i, win.x + col(i), win.y + row(i), win.x + col(i) + name(i).length - 1, win.y + row(i));
  }
  region(c, n, ws.row18.x + cx, ws.row18.y + cy, ws.row18.x + cx + escKeys.length - 1, ws.row18.y + cy);
  region(c, n + 1, 0xff, 0, 0, 0);
  const plain = (i: number) => { s.gotoxy(win, col(i), row(i)); s.putsTile(win, name(i), 3); };
  let sel = -1;
  for (;;) {
    if (!mouse(c)) {
      if (sel === -1) { s.gotoxy(ws.row18, cx, cy); s.putsText(ws.row18, escKeys, 0xfffb); }
      else { s.gotoxy(win, col(sel), row(sel)); s.putsText(win, name(sel), 0xfffb); }
    }
    const r = yield* input(c, 'member');
    if (r.click) { sel = r.k < n ? r.k : -1; break; }
    if (r.k === 1) { if (sel !== -1 && sel % 2 > 0) { plain(sel); sel--; } }
    else if (r.k === 2) { if (sel !== -1) { plain(sel); sel = sel - 2 >= 0 ? sel - 2 : -1; } }
    else if (r.k === 3) { if (sel !== -1 && sel % 2 < 1 && sel + 1 < n) { plain(sel); sel++; } }
    else if (r.k === 4) {
      if (sel === -1) { s.gotoxy(ws.row18, cx, cy); s.putsTile(ws.row18, escMouse, 3); sel = 0; }
      else if (sel + 2 < n) { plain(sel); sel += 2; }
    }
    if (r.k === 5) break;
  }
  s.destroy(win, 0);
  s.dividerMark(ws.row24, ws.row18);
  return sel;
}

// ---- the menu ------------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_043B (CODE+0x8b32): the party menu until an item leaves it */
export function* partyMenu(c: PmCtx, start?: number): PmGen<PmResult> {
  const { s, ws, m, a4 } = c;
  const keys = text(c, PM_MSG.keys);
  for (let k = 0; k <= keys.length; k++) m.w8(a4 + PM.keys + k, keys[k] ?? 0);
  w(c, PM.tick, 0); w(c, PM.toggle, 0);
  s.begin(ws.left); s.begin(ws.right);
  // the game counts the boxes it draws in A4-15304, the word the member pick later uses
  if (W(c, PM.count) > 0) { for (let i = 0; i < W(c, PM.count); i++) box(c, i); w(c, PM.member, W(c, PM.count)); }
  s.end(ws.left); s.end(ws.right);
  pictureStart(c);
  let cursor = start ?? (W(c, PM.count) >= 6 ? PM_ITEM.start : PM_ITEM.add);
  w(c, PM.state, 0xffff);
  for (;;) {
    yield { kind: 'loop', cursor };
    // LAB_034F: the menu's title on the row-18 divider
    const title = text(c, PM_MSG.title);
    s.fillDivider(ws.row18, ws.row18);
    s.begin(ws.row18);
    centred(s, ws.row18, title, 0, 0x12);
    s.end(ws.row18);
    s.fillDivider(ws.row24, ws.row18);
    const win = s.create(0, 0x13, 0x28, 5, 0x0f, -1, 0, 0);
    s.fill(win, 0x20, 3, 0);
    const flags = menuFlags(c);
    cursor = shownIndex(flags, cursor);
    const item = yield* listMenu(c, win, PM_MSG.items, flags, 2, 1, 0x13, 4, cursor);
    s.destroy(win, 0);
    cursor = W(c, PM.count) >= 6 ? PM_ITEM.start : PM_ITEM.add;
    switch (item) {
      case PM_ITEM.add:
        yield* addMember(c);
        if (W(c, PM.count) === 6) cursor = PM_ITEM.start;
        break;
      case PM_ITEM.review: {
        const k = yield* memberPick(c, PM_MSG.review);
        w(c, PM.member, k);
        cursor = PM_ITEM.review;
        if (k !== -1) { w(c, PM.state, 0x11); w(c, PM.state2, 4); return { item: 'review', member: k }; }
        break;
      }
      case PM_ITEM.remove: {
        const k = yield* memberPick(c, PM_MSG.remove);
        w(c, PM.member, k);
        if (k !== -1) removeMember(c, k);
        if (W(c, PM.count) > 0) cursor = PM_ITEM.remove;
        break;
      }
      case PM_ITEM.start:
        for (let i = 0; i < W(c, PM.count); i++) m.w8(a4 + PM.flags + W(c, PM.list + 2 * i), 1);
        return { item: 'start' };
      case PM_ITEM.resume: return { item: 'resume' };
      case PM_ITEM.training: removeAll(c); w(c, PM.state, 0x10); return { item: 'training' };
      case PM_ITEM.quitTitle: removeAll(c); w(c, PM.state, 1); return { item: 'quitTitle' };
      case PM_ITEM.quitGame: removeAll(c); w(c, PM.state, 3); return { item: 'quitGame' };
      default: break;
    }
  }
}

/** which items the menu shows (CODE+0x8c22..0x8ca2) */
export function menuFlags(c: PmCtx): number[] {
  const { m, a4 } = c, n = W(c, PM.count);
  const flags = [0, 1, 1, 1, 1, 1, 1, 1, -1];
  if (n < 1) { flags[1] = 0; flags[2] = 0; }
  if (n < 2) flags[3] = 0;
  for (let i = 0; i < W(c, PM.slots); i++) if (m.u8(a4 + PM.flags + i) === 1) flags[0] = 1;
  if (n > 5) flags[0] = 0;
  if (n > 0) flags[4] = 0;
  return flags;
}

// ---- the door opening -----------------------------------------------------------------------------------------------------------------------------------------

/** what `doorOpening` hands its driver: a presented frame (with its sound), the wait, the two lines */
export type DoorStep = { kind: 'frame'; k: number; sound: number } | { kind: 'wait'; ticks: number } | { kind: 'text' };

/** LAB_036F (CODE+0x6574): the doors open (eight frames, sound 3 each), a pause, two lines in a window over the bottom rows */
export function* doorOpening(c: PmCtx, line1 = PM_MSG.doors1 as number, line2 = PM_MSG.doors2 as number): Generator<DoorStep, void, void> {
  const { s, ws } = c;
  const a = text(c, line1), b = text(c, line2);
  for (let k = 1; k <= 8; k++) {
    w(c, PM.toggle, (W(c, PM.toggle) + 1) % 2);
    const step = W(c, PM.doorStep);
    w(c, PM.doorX, trunc(s16(-step * k) / 2));
    w(c, PM.doorY, trunc(s16(k * step) / 2));
    pictureFrame(c, W(c, PM.toggle), W(c, PM.doorX), W(c, PM.doorY));
    s.present(ws.view);
    yield { kind: 'frame', k, sound: 3 };
  }
  // LAB_033F(5): 25 passes of the wait loop
  yield { kind: 'wait', ticks: 25 };
  for (let i = 0; i < 25; i++) idleTick(c);
  s.fillDivider(ws.row18, ws.row18);
  const win = s.create(0, 0x13, 0x28, 5, 0x1e, -1, 0, 0);
  s.begin(win);
  s.fill(win, 0x20, 3, 0);
  centred(s, win, a, 1, 0x12);
  centred(s, win, b, 2, 0x12);
  s.end(win);
  s.flush();
  s.destroy(win, 0);
  yield { kind: 'text' };
}
