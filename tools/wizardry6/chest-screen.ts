/**
 * Wizardry 6 (Amiga): the chest screen (game-rules section 40, pass 34). Original TypeScript derived from the disassembly only, diffed
 * against the game under Unicorn (oracle/chest.py -> oracle/chest-screen-vectors.json, __tests__/chest-screen.test.ts): the picture and
 * the click regions at every wait, the party records, the party effects, the chest globals, the generator, the logged sounds.
 *
 * The main loop's LAB_1DA4 (a treasure spot) / LAB_1DA1 (after a fight) -> LAB_1D76 -> LAB_1D5C(chest record) (CODE+0x4f83c):
 *  - the trap is drawn from the record (LAB_1C31), two windows open over the bottom of the play screen, and the menu LAB_1BAF offers
 *    five commands; each asks a member (LAB_1BCD);
 *  - inspect LAB_1C4B (once per member): the letter game on the trap's name (thief.ts), drawn in the right window;
 *  - disarm LAB_1C5B: pick the trap from the chest's possible traps (LAB_1C55); right: disarmed, loot; wrong or a bad roll: the trap;
 *  - open: the trap (LAB_1C0D, traps.ts; trap 0 = none);
 *  - spell LAB_1D0D: the spell pick LAB_1CCB (the combat pick's copy), the effect LAB_1C80, KNOCK-KNOCK LAB_1C74;
 *  - leave.
 * Returns 0 when the chest was opened (the caller rolls the loot), -1 when it was left.
 *
 * Every wait animates: the input wait LAB_1B89 and the pause LAB_1B62 run the same idle pass, one in ten passes the torch frame flips and
 * the chest picture steps (LAB_1B5B: the 3D view, the chest's cel, the trap's and the hit's animations from MON*.PIC slots 3, 0 and 7..9),
 * the others play the ambient sound now and then (LAB_1B3E). An input is {key}, {click} or {tick: n} (n idle passes); a pause takes one
 * {tick: n}: fewer passes than the pause has = a key or click ended it after n.
 */
import type { Effect } from './combat.ts';
import type { W6Win } from './screen.ts';
import { memberBoxAt, printMessage, statusTablesFrom } from './screen.ts';
import { drawCels, W6PicBank, D as SCENE } from './combat-screen.ts';
import { centred } from './msgwin.ts';
import { Run, MD, regionsOf, hitRegion, type PickNote, type MenuCtx, type MenuWait, type MenuInput } from './combat-menu.ts';
import { spellPick, PD } from './combat-picks.ts';
import { campEffect, memberPickCamp, CD, type CampCtx, type CampInput, type CampWait, type MemberPickCopy } from './camp-magic.ts';
import { chestTrapSteps, pickTrap, type TrapShow, type TrapUi } from './traps.ts';
import { canAct, inspectChest, revealLetters } from './thief.ts';
import { disarmChest } from './itemuse.ts';
import { testBit, type Ctx } from './planner.ts';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements the chest screen uses */
export const CH = {
  member: -3122, hitWho: -3120, hitKind: -3118, row: -3116, trapAnim: -3124, open: -3126, kind: -3128, frame: -3130, spell: -3132,
  letters: -3134, flags: -3174, guessed: -3194, name: -3214, fixed: -3234, trap: -3236, keys: -3246, blink: -10596,
  tick: -11722, torch: -11736, target: -9760, delay: -18604, view: -18502,
  /** the hit animation's cel positions (kind x 24 + 12 + side x 6 + step x 2: x, y) */
  hitPos: -31010,
  /** slot 3's section-8 record: the chest cels' x (by cel, 2 bytes) and y */
  chestX: -14126, chestY: -14076, trapX: -15068, trapY: -15018,
} as const;
/** message ids */
export const CHEST_MSG = {
  keys: 0x13ec, row: 0x1450, menu: 0x1451, inspect: 0x1467, disarm: 0x1464, spell: 0x1468, open: 0x1469, title: 0x146a,
  disarmed: 0x146d, nothing: 0x146e, knocked: 0x1472, held: 0x1473, trapName: 0x14b4, castOn: 0x7ee,
} as const;
/** the MON*.PIC slots the chest screen draws from and the pictures the start-up (LAB_032B) puts there */
export const CHEST_SLOTS: readonly (readonly [slot: number, pic: number])[] = [[3, 7], [0, 3], [7, 4], [8, 5], [9, 6]];

export type ChestInput = MenuInput | { tick: number } | { hold: number };
export interface ChestWait extends Omit<CampWait, 'kind' | 'prompt'> {
  kind: 'input' | 'delay';
  prompt: CampWait['prompt'];
  /** 'delay': n = the pause's passes */
  n?: number;
}
export type ChestGen<T> = Generator<ChestWait, T, ChestInput>;

export interface ChestCtx extends CampCtx {
  /** the 3D view into the drawing BitMap (LAB_0554) */
  redraw(): void;
  /** the .PIC slot buffer with the CHEST_SLOTS pictures */
  bank: W6PicBank;
}

export const G = (c: ChestCtx, d: number) => c.a4 + d;
export const W = (c: ChestCtx, d: number) => s16(c.m.u16(G(c, d)));
export const Wr = (c: ChestCtx, d: number, v: number) => c.m.w16(G(c, d), v & 0xffff);
export const P = (c: ChestCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
export const tctx = (c: ChestCtx): Ctx => ({ m: c.m, a4: c.a4, rng: { random: (n: number) => c.random(n) } }) as unknown as Ctx;
export const sound = (c: ChestCtx, n: number) => c.fx.push(['jt-32634', hex16(n)]);

export function cstr(c: ChestCtx, a: number, max = 256): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = c.m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
const bytes = (s: string | undefined) => { const b = Uint8Array.from(s ?? '', (ch) => ch.charCodeAt(0) & 0xff); const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };
export function load(c: ChestCtx, id: number): Uint8Array {
  const t = c.msg(id & 0xffff);
  Wr(c, CD.missing, t === undefined ? 1 : 0);
  return bytes(t).subarray(0, 79);
}
export function poke(c: ChestCtx, d: number, b: Uint8Array): void { for (let k = 0; k < b.length; k++) c.m.w8(G(c, d) + k, b[k]!); c.m.w8(G(c, d) + b.length, 0); }
export const region = (c: ChestCtx, k: number, x0: number, y0: number, x1: number, y1: number) => {
  const a = G(c, MD.regions) + 4 * k;
  c.m.w8(a, x0); c.m.w8(a + 1, y0); c.m.w8(a + 2, x1); c.m.w8(a + 3, y1);
};
export const gotoTile = (c: ChestCtx, win: W6Win, x: number, y: number, ch: number, font: number) => { c.s.gotoxy(win, x, y); c.s.putTile(win, ch & 0xff, font); };

// ---- the idle pass ---------------------------------------------------------------------------------------------------------------------
/** LAB_1B41(step) (CODE+0x49...): one cel of the trap's flash (slot 0); the next step, or -1 */
const TRAP_STEPS: readonly (readonly [cel: number, flags: number])[] = [[5, 0], [3, 0], [3, 1], [2, 0], [2, 1], [1, 0], [1, 1]];
function trapStep(c: ChestCtx, step: number): number {
  const s = TRAP_STEPS[step];
  if (!s) return -1;
  const [cel, flags] = s;
  const x = c.m.u8(G(c, CH.trapX) + (cel - 1) * 2), y = c.m.u8(G(c, CH.trapY) + cel - 1) - 8;
  drawCels(c.bank, 0, x, y, 0x48, 0xf8, flags, [cel], c.s.draw);
  return step + 1;
}
/** LAB_1B47(member, kind, step) (CODE+0x49...): the hit drawn over member's box (slots 7..9), three steps */
function hitStep(c: ChestCtx, who: number, kind: number, step: number): number {
  if (step === 3) return -1;
  const slot = kind < 5 ? 7 : kind < 13 ? 8 : 9, seq = kind < 5 ? kind : kind < 13 ? kind - 5 : kind - 13;
  const side = who === -1 || who % 2 === 0 ? 0 : 1;
  const plain = kind === 6 || kind === 8 || (kind >= 10 && kind <= 13) || kind === 15;
  const flags = side === 0 ? (plain ? 0 : 1) : (plain ? 1 : 0);
  const rec = G(c, SCENE.slotRec) + slot * 314;
  const frame = c.m.u8(rec + 104 + seq), cel = (c.m.u8(rec + 124 + frame * 4) + step) & 0xff;
  const at = G(c, CH.hitPos) + kind * 24 + 12 + side * 6 + step * 2;
  drawCels(c.bank, slot, c.m.u8(at), c.m.u8(at + 1), 0x48, 0xf8, flags, [cel], c.s.draw);
  return step + 1;
}
/** LAB_1B5B (CODE+0x49eb8): the chest picture's next frame into the view window */
export function chestFrame(c: ChestCtx): void {
  const kind = W(c, CH.kind);
  if (kind === 0) Wr(c, CH.frame, (W(c, CH.frame) + 1) % 3);
  else if (kind === 1) Wr(c, CH.frame, (W(c, CH.frame) + 1) % 2);
  c.redraw();
  if (W(c, CH.open) === 1) {
    const n = s16(kind * 3 + W(c, CH.frame) + 1);
    const x = c.m.u8(G(c, CH.chestX) + (n - 1) * 2), y = c.m.u8(G(c, CH.chestY) + n - 1);
    drawCels(c.bank, 3, x, y, 0x48, 0xf8, 0, [n & 0xff], c.s.draw);
  }
  if (W(c, CH.trapAnim) >= 0) Wr(c, CH.trapAnim, trapStep(c, W(c, CH.trapAnim)));
  if (W(c, CH.member) >= 0) Wr(c, CH.member, hitStep(c, W(c, CH.hitWho), W(c, CH.hitKind), W(c, CH.member)));
  c.s.present(c.ws.view);
  if (W(c, CH.trapAnim) === 1) sound(c, 5);
}
/** one idle pass of LAB_1B89 / LAB_1B62; `saved` with `run` = the input wait's blink */
export function pass(c: ChestCtx, run: Run | null, saved: number): void {
  if (W(c, CH.tick) === 0) {
    Wr(c, CH.torch, (W(c, CH.torch) + 1) % 2);
    chestFrame(c);
    if (run && W(c, PD.blink) !== -1 && W(c, CH.torch) === saved) run.blinkStep();
  } else if (s16(c.random(40)) <= 0) sound(c, s16(c.random(3)) + 10);   // LAB_1B3E
  Wr(c, CH.tick, (W(c, CH.tick) + 1) % 10);
}
/** LAB_1B62(n) (CODE+0x49fe0): n x 5 passes; a click (mouse) or Return ends it */
export function* chestPause(c: ChestCtx, n: number): ChestGen<void> {
  c.fx.push(['LAB_1B62', hex16(n)]);
  const passes = Math.max(0, s16(s16(n) * 5));
  if (!passes) return;
  let inp = yield { kind: 'delay', prompt: 'delay', member: -1, regions: regionsOf(c.m, c.a4), n: passes };
  // a shell's preview of the pause (display only): n passes, then wait again
  if ('hold' in inp) {
    for (let i = 0; i < inp.hold; i++) pass(c, null, 0);
    inp = yield { kind: 'delay', prompt: 'delay', member: -1, regions: regionsOf(c.m, c.a4), n: passes };
  }
  const k = 'tick' in inp && typeof inp.tick === 'number' ? Math.max(0, Math.min(passes, inp.tick)) : passes;
  // the click test JT -32604 (CODE+0xeb4) of every pass leaves its own regions in the table (mouse mode)
  if (W(c, MD.mouse) === 1) { region(c, 0, 0, 0, 0x27, 0x18); region(c, 1, 0xff, 0, 0, 0); }
  for (let i = 0; i < k; i++) pass(c, null, 0);
}
/** LAB_1B89(keys, regions) (CODE+0x4a...): a mapped key (its index in A4-3246) or, in mouse mode, a click in a region */
export function* chestInput(c: ChestCtx, run: Run | null, prompt: CampWait['prompt'], member: number, pick?: PickNote): ChestGen<{ v: number; click: boolean }> {
  const saved = W(c, CH.torch);
  if (W(c, PD.blink) !== -1) run?.blinkStep();
  Wr(c, MD.clicked, 0);
  for (;;) {
    const inp = yield { kind: 'input', prompt, member, regions: regionsOf(c.m, c.a4), ...(pick ? { pick } : {}) };
    if ('key' in inp) {
      let k = inp.key & 0xff;
      if (k >= 0x61 && k < 0x80) k &= 0xdf;   // getkey: a..z upper-cased (the byte test runs to 0x7f)
      for (let j = 0; j < 256; j++) {
        const b = c.m.u8(G(c, CH.keys) + j);
        if (!b) break;
        if (b === k) return { v: j, click: false };
      }
      continue;
    }
    if ('click' in inp) {
      Wr(c, MD.click, 0);
      if (W(c, MD.mouse) === 1) {
        const k = hitRegion(c.m, c.a4, inp.click[0], inp.click[1]);
        if (k >= 0) { Wr(c, MD.click, 1); Wr(c, MD.clicked, 1); return { v: k, click: true }; }
      }
      pass(c, run, saved);
      continue;
    }
    if ('tick' in inp) for (let i = 0; i < (typeof inp.tick === 'number' ? inp.tick : 1); i++) pass(c, run, saved);
  }
}

// ---- row 18, the message window, the member boxes -------------------------------------------------------------------------------------
/** LAB_1BAD(id, col) (CODE+0x4a...): row 18 refilled, message `id` in tiles at `col` over twenty blanks */
export function row18Line(c: ChestCtx, id: number, col: number): void {
  const { s, ws } = c, r18 = ws.row18;
  s.fillDivider(r18, r18, 0); s.dividerMark(r18, r18, 0);
  s.begin(r18);
  poke(c, -10836, new Uint8Array(20).fill(0x20));
  s.gotoxy(r18, 0x14, 0); s.putsTile(r18, cstr(c, G(c, -10836)), 3);
  s.gotoxy(r18, col, 0); printMessage(s, id, r18, 0x12, c.msg);
  r18.cx = (r18.cx + 1) & 0xff;
  s.end(r18);
}
/** LAB_0020 (CODE+0x3f4): blanks over the cells x0..x1, y0..y1 */
export function blanks(c: ChestCtx, win: W6Win, x0: number, y0: number, x1: number, y1: number): void {
  const t = new Uint8Array(Math.max(0, x1 - x0 + 1)).fill(0x20);
  for (let y = y0; y <= y1; y++) { c.s.gotoxy(win, x0, y); c.s.putsText(win, t, 0); }
}
export const msgWin = (c: ChestCtx) => c.ws.msg;
/** LAB_1BE6(window, row, text, sound, pen) (CODE+0x4b...): the row blanked, a short pause, the text centred, the pause A4-18604 */
export function* banner(c: ChestCtx, text: Uint8Array, snd: number, pen: number, y = W(c, CH.row)): ChestGen<void> {
  const win = msgWin(c);
  blanks(c, win, 0, y, 0x27, y);
  yield* chestPause(c, 1);
  c.s.gotoxy(win, 20 - trunc((text.length + 1) / 2), y);
  if (pen >= 16) c.s.putsTile(win, text, pen - 15); else c.s.putsText(win, text, pen);
  if (snd) sound(c, 0);
  yield* chestPause(c, W(c, CH.delay));
}
/** LAB_1B9A(member) (CODE+0x4a...): the member's box again */
function memberRedraw(c: ChestCtx, i: number): void {
  const rec = new Uint8Array(0x1b0), at = P(c, i);
  for (let k = 0; k < 0x1b0; k++) rec[k] = c.m.u8(at + k);
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => c.m.u16(G(c, -30602) + 2 * k)));
  memberBoxAt(c.s, i % 2 === 0 ? c.ws.left : c.ws.right, 0, trunc(i / 2) * 4, rec, c.m.u16(G(c, -15318) + 2 * i), tables);
}
/** LAB_1BEE(member, a, b, c, pens) (CODE+0x4b...): the member's name and up to three strings, centred on row 1 of the message window */
function memberLine(c: ChestCtx, who: number, line: NonNullable<TrapShow['line']>): void {
  const { s } = c, win = msgWin(c);
  s.clear(win, 1);
  const name = cstr(c, P(c, who), 432);
  const parts = line.map((p) => ({ t: typeof p.part === 'number' ? load(c, p.part) : bytes(String(s16(p.part.n))), colour: p.colour })).filter((p) => p.t.length);
  const total = name.length + parts.reduce((n, p) => n + p.t.length, 0) + parts.length + 1;
  s.gotoxy(win, 20 - trunc(total / 2), 1);
  s.putsText(win, name, 1); win.cx = (win.cx + 1) & 0xff;
  for (const p of parts) { s.putsText(win, p.t, p.colour); win.cx = (win.cx + 1) & 0xff; }
}

/** the trap routines' presentation (traps.ts) on the chest screen */
function trapUi(c: ChestCtx): TrapUi<ChestWait, ChestInput> {
  const text = (show: TrapShow) => (show.text!.msg === 'name' ? cstr(c, G(c, CH.fixed)) : load(c, show.text!.msg));
  return function* ([name, arg], show) {
    const n = parseInt(arg.slice(0, 4) || '0', 16);
    switch (name) {
      case 'jt-32634': sound(c, n); break;
      case 'jt-32736': c.s.clear(msgWin(c), parseInt(arg.slice(-4), 16)); break;
      case 'jt-32466': c.s.flush(); break;
      case 'jt-32628': centred(c.s, msgWin(c), text(show!), W(c, CH.row), show!.text!.pen); break;
      case 'LAB_1BE6': yield* banner(c, text(show!), show!.text!.sound ?? 0, show!.text!.pen); break;
      case 'LAB_1BEE': memberLine(c, n, show!.line!); break;
      case 'LAB_1B9A': memberRedraw(c, n); break;
      case 'LAB_1B62': yield* chestPause(c, n); break;
      default: break;   // jt-32676: the message load, made where the text is drawn
    }
  };
}
/** LAB_1C0D(trap, member) (CODE+0x4ba56) with its drawing and waits */
export function* runTrap(c: ChestCtx, trap: number, who: number): ChestGen<void> {
  c.fx.push(['LAB_1C0D', hex16(trap) + hex16(who)]);
  yield* chestTrapSteps(tctx(c), trap, who, trapUi(c));
}

// ---- the picks -------------------------------------------------------------------------------------------------------------------------
/** the chest's copy of the member pick, LAB_1BCD(id, flush) (CODE+0x4af64): row 18 by LAB_1BAD, then both windows redrawn (or, for the
 *  spell's target, the whole screen flushed) and the wait LAB_1B89 */
const chestPick = (flush: boolean, ask: number): MemberPickCopy<ChestCtx> => ({
  prompt(c, msgId, win) {
    const len = load(c, msgId).length;
    row18Line(c, msgId, 10 - trunc((len + 6) / 2));
    const { cx, cy } = c.ws.row18;
    if (flush) c.s.flush(); else { c.s.redraw(c.ws.row18); c.s.redraw(win); }
    c.s.gotoxy(c.ws.row18, cx, cy);
  },
  input: (c) => chestInput(c, null, 'pick', -1, { ask, items: [...Array.from({ length: W(c, MD.party) }, (_, i) => i), -1] }) as unknown as Generator<CampWait, { v: number; click: boolean }, CampInput>,
});
export function* memberPickChest(c: ChestCtx, msgId: number, flush = false): ChestGen<number> {
  return yield* (memberPickCamp(c, msgId, chestPick(flush, msgId)) as unknown as ChestGen<number>);
}

/** LAB_1BAF (CODE+0x4a...): the command menu: the items of `list` (1 = offered, -1 ends) as messages base + index in columns of `rows`;
 *  no cancel cell (the chest's call passes 0) */
function* menu(c: ChestCtx, win: W6Win, base: number, list: number[], x0: number, y0: number, xstep: number, rows: number, hi: number): ChestGen<number> {
  const { s } = c;
  const text: Uint8Array[] = [], map: number[] = [];
  const pos = (k: number) => ({ x: trunc(k / rows) * xstep + x0, y: (k % rows) + y0 });
  for (let j = 0; list[j] !== -1; j++) {
    if (list[j] !== 1) continue;
    const k = map.length, { x, y } = pos(k);
    s.gotoxy(win, x, y);
    const t = load(c, base + j).subarray(0, 14);
    text.push(t); map.push(j);
    if (W(c, MD.mouse) === 0 && k === 0) s.putsText(win, t, -hi); else s.putsTile(win, t, 3);
    region(c, k, win.x + x, win.y + y, win.x + x + t.length - 1, win.y + y);
  }
  const count = map.length;
  region(c, count, 0xff, 0, 0, 0);
  const restore = (k: number) => { const { x, y } = pos(k); s.gotoxy(win, x, y); s.putsTile(win, text[k]!, 3); };
  let sel = 0, k = 0;
  do {
    if (W(c, MD.mouse) === 0 && sel !== -1) { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, text[sel]!, -hi); }
    const r = yield* chestInput(c, null, 'menu', -1, { ask: base, items: map, at: W(c, MD.mouse) === 0 ? map[sel] : undefined });
    k = r.v;
    if (W(c, MD.clicked) === 1) { sel = k < count ? k : -1; k = 5; continue; }
    if (k === 1) { if (sel !== -1 && sel - rows >= 0) { restore(sel); sel -= rows; } }
    else if (k === 2) { if (sel !== -1 && sel % rows > 0) { restore(sel); sel--; } }
    else if (k === 3) { if (sel !== -1 && sel + rows < count) { restore(sel); sel += rows; } }
    else if (k === 4) { if (sel !== -1 && sel % rows < rows - 1 && sel + 1 < count) { restore(sel); sel++; } }
  } while (k !== 5);
  return sel === -1 ? -1 : map[sel]!;
}

/** LAB_1CAF (CODE+0x4d...): the right window blank with its scroll column of font 2 */
function listFrame(c: ChestCtx, win: W6Win): void {
  c.s.fill(win, 0x20, 3, 0); c.s.begin(win);
  gotoTile(c, win, 1, 0, 0x45, 2);
  for (let y = 1; y < 4; y++) gotoTile(c, win, 1, y, 0x47, 2);
  gotoTile(c, win, 1, 4, 0x46, 2);
  c.s.end(win);
}
/** LAB_1C55(win, sel, 1, count, list): five trap names around `sel` */
function trapList(c: ChestCtx, win: W6Win, sel: number, list: number[]): void {
  const { s } = c;
  listFrame(c, win); s.begin(win);
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= list.length) continue;
    s.gotoxy(win, 2, d + 2);
    printMessage(s, list[i]! + CHEST_MSG.trapName, win, d === 0 ? 6 : 18, c.msg);
    if (d === 0) while (win.cx < 0x11) s.putText(win, 0x20, 6);
  }
  s.end(win); s.redraw(win);
}
/** LAB_1C5B(member, chest) (CODE+0x4ca...): the player names the trap among the chest's; the roll (itemuse.ts). -1 = the trap goes off */
function* disarm(c: ChestCtx, who: number, chest: number): ChestGen<number> {
  if (W(c, CH.trap) === 0) return -1;
  const { s } = c;
  const win = s.create(0x14, 0x13, 0x14, 5, 0x19, -5, 0, 0);
  const list: number[] = [];
  for (let k = 0; k < 16; k++) if (testBit(tctx(c).m, chest + 36, k) === 1) list.push(k);
  region(c, 0, win.x + 2, win.y + 2, win.x + 0x13, win.y + 2);
  region(c, 1, win.x + 1, win.y, win.x + 1, win.y);
  region(c, 2, win.x + 1, win.y + 4, win.x + 1, win.y + 4);
  region(c, 3, 0xff, 0, 0, 0);
  let sel = 0, k = 0;
  do {
    trapList(c, win, sel, list);
    const r = yield* chestInput(c, null, 'disarm', who, { list, sel });
    k = r.v;
    if (W(c, MD.clicked) === 1) { if (k === 0) k = 5; else if (k === 1) k = 2; else if (k === 2) k = 4; }
    if (k === 2) { if (sel > 0) sel--; }
    else if (k === 4) { if (sel + 1 < list.length) sel++; }
  } while (k !== 5);
  s.destroy(win, 0);
  return disarmChest(tctx(c), who, list[sel] ?? 0);
}

// ---- spells ----------------------------------------------------------------------------------------------------------------------------
/** LAB_1C36's drawing: the letters guessed so far (or, with no trap, the name), in the right window */
function drawLetters(c: ChestCtx, win: W6Win): void {
  const { s } = c;
  s.begin(win);
  blanks(c, win, 1, 2, 0x12, 2);
  s.gotoxy(win, 1, 2);
  if (W(c, CH.trap) === 0) s.putsText(win, cstr(c, G(c, CH.fixed)), 6);
  else for (let k = 0; k < W(c, CH.letters); k++) s.putText(win, c.m.u8(G(c, CH.guessed) + k), c.m.u16(G(c, CH.flags) + 2 * k) === 1 ? 6 : 12);
  s.end(win); s.redraw(win);
}
/** LAB_1C74 (CODE+0x4cc...): KNOCK-KNOCK on the chest */
function* knockChest(c: ChestCtx, a: W6Win, b: W6Win, power: number): ChestGen<void> {
  const { s, ws } = c;
  const wins = [a, b, ws.row18, ws.row24];
  for (const w of wins) s.begin(w);
  s.clear(msgWin(c), 0); s.flush();
  let chance = s16(power * 10 + 50 - W(c, -18340) * 5);
  if (chance > 0x5f) chance = 0x5f;
  if (chance < 5) chance = 5;
  const roll = s16(c.random(100));
  if (roll < chance) {
    Wr(c, CH.trap, 0); Wr(c, CH.spell, 1); Wr(c, CH.open, 1);
    poke(c, -10836, load(c, CHEST_MSG.knocked));
    yield* banner(c, cstr(c, G(c, -10836)), 1, 7);
  } else if (roll > 100 - trunc((100 - chance) / 3)) Wr(c, CH.spell, -1);
  else {
    Wr(c, CH.spell, 0);
    poke(c, -10836, load(c, CHEST_MSG.held));
    yield* banner(c, cstr(c, G(c, -10836)), 1, 7);
  }
  for (const w of wins) s.end(w);
}

/** LAB_1C80(caster, spell, power, target, A, B) (CODE+0x4cd...): the spells that act at a chest: the camp's effects (camp-magic.ts; the
 *  members' boxes drawn again), KNOCK on the chest, and spell 52, which guesses the trap's name */
export function* chestEffect(c: ChestCtx, caster: number, spell: number, power: number, target: number, a: W6Win, b: W6Win): ChestGen<void> {
  const camp = function* () { yield* (campEffect(c, caster, spell, power, target) as unknown as ChestGen<void>); };
  const t = P(c, target);
  switch (s16(spell)) {
    case 10: case 15: case 26: case 51: case 57: case 64: yield* camp(); memberRedraw(c, target); break;
    case 46: case 77: {
      const cond = s16(spell) === 46 ? 2 : 3, base = s16(spell) === 46 ? 21 : 18;
      const acts = c.m.u8(t + 417) === cond && ((3 * power) & 0xffff) > ((base - c.m.u8(t + 303)) & 0xffff);
      yield* camp();
      if (acts) memberRedraw(c, target);
      break;
    }
    case 80: case 81: yield* camp(); memberRedraw(c, caster); break;
    case 30: case 38: case 41: case 53: case 68: case 70: yield* camp(); break;
    case 39: yield* knockChest(c, a, b, power); break;
    case 52: {
      let n = s16(c.m.u16(P(c, caster) + 36));
      if (n > 12) n = 12;
      let chance = s16(power * 5 + 0x41 - W(c, -18340) * 2 + n);
      if (chance > 0x5f) chance = 0x5f;
      revealLetters(tctx(c), 0, power + 4, chance, []);
      drawLetters(c, b);
      break;
    }
    default: break;
  }
}

/** the combat pick's Run with LAB_1B89 as its input wait */
class ChestRun extends Run {
  cc: ChestCtx;
  constructor(cc: ChestCtx) {
    super({ s: cc.s, ws: cc.ws, cw: {} as MenuCtx['cw'], m: cc.m, a4: cc.a4, msg: cc.msg, random: cc.random } as MenuCtx);
    this.cc = cc;
  }
  override *input(prompt: MenuWait['prompt'], pick?: PickNote): Generator<MenuWait, { v: number; click: boolean }, MenuInput> {
    return yield* (chestInput(this.cc, this, prompt as CampWait['prompt'], this.member, pick) as unknown as Generator<MenuWait, { v: number; click: boolean }, MenuInput>);
  }
}

/** LAB_1D0D(A, B, member) (CODE+0x4f1...): the chest's SPELL: the pick LAB_1CCB, the points, the effect, the caster's stamina */
export function* chestSpell(c: ChestCtx, a: W6Win, b: W6Win, who: number): ChestGen<void> {
  const r = new ChestRun(c);
  r.member = who;
  const after = function* (spell: number): Generator<MenuWait, number, MenuInput> {
    if (c.m.u8(G(c, PD.spells) + 6 * spell + 4) !== 1) return 0;
    const v = yield* (memberPickChest(c, CHEST_MSG.castOn, true) as unknown as Generator<MenuWait, number, MenuInput>);
    Wr(c, CH.target, v);
    return v;
  };
  const got = yield* (spellPick(r, b, who, after) as unknown as ChestGen<number>);
  Wr(c, CH.blink, -1);
  if (got === -1) return;
  const power = trunc(got / 256), spell = got % 256;
  const row = G(c, PD.spells) + 6 * spell, rec = P(c, who);
  const points = rec + 40 + 4 * c.m.u8(row);
  c.m.w16(points, c.m.u16(points) - c.m.u8(row + 2) * power);
  c.fx.push(['LAB_1C80', hex16(who) + hex16(spell) + hex16(power)]);
  yield* chestEffect(c, who, spell, power, W(c, CH.target), a, b);
  const cost = s16(s16(c.random(power)) + c.m.u8(row + 1) + power);
  c.m.w16(rec + 28, c.m.u16(rec + 28) - cost);
  if (s16(c.m.u16(rec + 28)) < 0) { c.m.w16(rec + 28, 0); c.m.w8(rec + 292, s16(c.random(6)) + 6); }
  memberRedraw(c, who);
}
// ---- the screen ------------------------------------------------------------------------------------------------------------------------
/** LAB_1B3A and LAB_1DA4 (CODE+0x5...): the state and windows before the chest, on the exploration screen */
export function chestSetup(c: ChestCtx): void {
  const { s, ws } = c;
  Wr(c, CH.blink, -1); Wr(c, CH.open, 0); Wr(c, CH.trapAnim, -1); Wr(c, CH.member, -1); Wr(c, CH.kind, -1);
  Wr(c, -7872, 2); Wr(c, CH.row, 1);
  poke(c, CH.keys, load(c, CHEST_MSG.keys));
  Wr(c, CH.tick, 0);
  if (ws.cmd) s.begin(ws.cmd);
  s.begin(ws.row18); s.begin(ws.row24);
  s.clear(msgWin(c), 0);
  // LAB_1D76: a chest there is
  Wr(c, CH.row, 1);
}

/** LAB_1D5C(chest) (CODE+0x4f83c): 0 = opened (the loot follows), -1 = left. `chest` = the address of the section-7 record */
export function* chestScreen(c: ChestCtx, chest: number): ChestGen<number> {
  const { m, s, ws } = c;
  Wr(c, CH.frame, 0);
  const b39 = m.u8(chest + 39);
  if (b39 === 0) Wr(c, CH.kind, -1); else if (b39 === 1) Wr(c, CH.kind, 0); else if (b39 === 2) Wr(c, CH.kind, 1);
  const fx: Effect[] = [];
  pickTrap(tctx(c), chest, fx);
  const name = load(c, CHEST_MSG.trapName + m.u16(G(c, CH.trap)));
  poke(c, CH.fixed, name); poke(c, CH.name, name);
  s.end(ws.row18); s.end(ws.row24);
  s.dividerMark(ws.row24, ws.row18, 0);
  const a = s.create(0, 0x13, 0x13, 5, 0x14, -4, 0, 0);
  s.fill(a, 0x20, 3, 0);
  const b = s.create(0x14, 0x13, 0x14, 5, 0x15, -5, 0, 0);
  s.fill(b, 0x20, 3, 0);
  s.begin(b);
  s.gotoxy(b, 4, 0); printMessage(s, CHEST_MSG.title, b, 0x12, c.msg);
  gotoTile(c, b, 0, 1, 0x11, 1); gotoTile(c, b, 0x13, 1, 0x13, 1); gotoTile(c, b, 0, 3, 6, 1); gotoTile(c, b, 0x13, 3, 8, 1);
  for (let x = 1; x < 0x13; x++) { gotoTile(c, b, x, 1, 0x12, 1); gotoTile(c, b, x, 3, 7, 1); }
  gotoTile(c, b, 0, 2, 4, 1); gotoTile(c, b, 0x13, 2, 5, 1);
  blanks(c, b, 1, 2, 0x12, 2);
  s.end(b);
  Wr(c, CH.letters, 0);
  for (let i = 0; i < 20; i++) { m.w8(G(c, CH.guessed) + i, 0); Wr(c, CH.flags + 2 * i, 0); }
  const inspected = new Set<number>();
  const close = () => { s.destroy(b, 0); s.destroy(a, 0); s.begin(ws.row18); s.begin(ws.row24); };
  const four = [a, b, ws.row18, ws.row24];
  const spring = function* (who: number) { Wr(c, CH.open, 1); close(); yield* runTrap(c, W(c, CH.trap), who); };
  for (;;) {
    row18Line(c, CHEST_MSG.row, 2);
    s.fill(a, 0x20, 3, 0);
    s.flush();
    const choice = yield* menu(c, a, CHEST_MSG.menu, [1, 1, 1, 1, 1, -1], 2, 1, 10, 3, 5);
    if (choice === 0) {
      const who = yield* memberPickChest(c, CHEST_MSG.inspect);
      if (who === -1) continue;
      if (inspected.has(who)) { sound(c, 0); continue; }
      if (!canAct(tctx(c), who, c.fx)) continue;
      inspectChest(tctx(c), 0, who, []);
      drawLetters(c, b);
      inspected.add(who);
    } else if (choice === 1) {
      const who = yield* memberPickChest(c, CHEST_MSG.disarm);
      if (who === -1 || !canAct(tctx(c), who, c.fx)) continue;
      const r = yield* disarm(c, who, chest);
      for (const w of four) s.begin(w);
      s.clear(msgWin(c), 0); s.flush();
      if (r === 1) {
        Wr(c, CH.open, 1);
        yield* banner(c, load(c, CHEST_MSG.disarmed), 1, 7);
        close();
        return 0;
      }
      if (r === -1) { yield* spring(who); return 0; }
      yield* banner(c, load(c, CHEST_MSG.nothing), 1, 7);
      for (const w of four) s.end(w);
    } else if (choice === 2) {
      const who = yield* memberPickChest(c, CHEST_MSG.open);
      if (who === -1 || !canAct(tctx(c), who, c.fx)) continue;
      yield* spring(who);
      return 0;
    } else if (choice === 3) {
      const who = yield* memberPickChest(c, CHEST_MSG.spell);
      if (who === -1 || !canAct(tctx(c), who, c.fx)) continue;
      Wr(c, CH.spell, 0);
      yield* chestSpell(c, a, b, who);
      if (W(c, CH.spell) === 1) { Wr(c, CH.open, 1); close(); return 0; }
      if (W(c, CH.spell) === -1) { yield* spring(who); return 0; }
    } else if (choice === 4) {
      close();
      return -1;
    }
  }
}

/** the chest screen whole, as the engine runs it: LAB_1DA4's preparation, then LAB_1D5C */
export function* chestRoutine(c: ChestCtx, chest: number): ChestGen<number> {
  chestSetup(c);
  return yield* chestScreen(c, chest);
}

