/**
 * The two in-game puzzle entity kinds of the dungeon scan LAB_06B6 (game-rules section 44), harness-checked on synthetic worlds with made-up text
 * (oracle/puzzle.py, __tests__/puzzles.test.ts):
 *  - `entityKind12`: LAB_0674 (CODE+0xdae2): picks from a list (LAB_07D2, options-menu.ts `listMenu`) checked against a digit string.
 *  - `entityKind13`: LAB_068C (CODE+0xe06c): a typed line (LAB_058B) compared with a run of messages.
 *
 * What is right is the user's own message data, compared in memory here. It must never leave this file: no effect, wait, view field, save, log or
 * error message carries it. The effects name the message box, the sounds and the trigger flags only; the waits name the routine and its regions.
 */
import type { MenuInput } from './combat-menu';
import { flipTriggers, markFired } from './entities';
import { listMenu, load, type OptCtx, type OptGen } from './options-menu';
import type { Ctx } from './planner';
import { setBit } from './scripted';
import { printMessage, type W6Win } from './screen';

/** what a puzzle waits for: a pick from its list (keys through A4-10874, or a click in a region), or the next key of its typed line */
export interface PuzzleWait { kind: 'input' | 'line'; prompt: 'puzzle'; regions: [number, number, number, number][] }
export type PuzzleGen<T> = Generator<PuzzleWait, T, MenuInput>;
/** the message box LAB_05B1 is reported (`fx`), not drawn: the caller shows it before the puzzle's own window */
export type PuzzleCtx = Pick<OptCtx, 's' | 'ws' | 'm' | 'a4' | 'msg' | 'random' | 'fx'>;

const PD = { block: -18458, cursor: -18148, facing: -18328, facingAsked: -18312, level: -18340, trans: -18290, missing: -22718, redraw: -10920, tick: -11722, torch: -11736 } as const;
/** the list puzzle's title when its picks clear flags (word bit 13); the typed puzzle's prompt */
export const PUZZLE_MSG = { listTitle: 0x7f6, line: 0x7f7 } as const;
/** the typed line's length */
export const LINE_MAX = 20;

const s16 = (v: number) => (v << 16) >> 16;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');
const G = (c: PuzzleCtx, d: number) => c.a4 + d;
const W = (c: PuzzleCtx, d: number) => s16(c.m.u16(G(c, d)));
const field = (v: number, pos: number, width: number) => ((v & 0xffff) >> pos) & ((1 << width) - 1);
const sound = (c: PuzzleCtx, n: number) => c.fx.push(['jt-32634', hex16(n)]);
const rules = (c: PuzzleCtx): Ctx => ({ m: c.m, a4: c.a4, rng: { random: (n: number) => c.random(n) } }) as unknown as Ctx;
/** the current entity's words +0, +288, +576 and byte +1584 */
function slot(c: PuzzleCtx): { w0: number; w1: number; e: number; op: number } {
  const B = c.m.u32(G(c, PD.block)), i = W(c, PD.cursor);
  return { w0: c.m.u16(B + 2 * i), w1: c.m.u16(B + 288 + 2 * i), e: c.m.u16(B + 576 + 2 * i), op: c.m.u8(B + 1584 + i) };
}
const boxAt = (c: PuzzleCtx, id: number) => c.fx.push(['LAB_05B1', hex16(id) + hex16(0)]);
const window5 = (c: PuzzleCtx): W6Win => c.s.create(0, 0x13, 0x28, 5, 0x14, -1, 0, 0);
/** LoadMessage into a buffer of the routine: a missing id leaves the buffer as it was */
function into(c: PuzzleCtx, buf: Uint8Array, id: number): void {
  const t = load(c, id);
  if (W(c, PD.missing) === 0) { buf.set(t); buf[t.length] = 0; }
}
const text = (b: Uint8Array) => { const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };

/** LAB_0674: entity kind 12 */
export function* entityKind12(c: PuzzleCtx): PuzzleGen<void> {
  const { s, ws, m } = c, { w0, w1, e, op } = slot(c);
  if (op > 0) boxAt(c, w0 + op);
  const n = field(e, 0, 4), len = field(e, 4, 4), snd = field(e, 8, 4);
  const anyOrder = field(e, 12, 1), clears = field(e, 13, 1), once = field(e, 14, 1), strict = field(e, 15, 1);
  m.w16(G(c, PD.redraw), 1);
  const key = new Uint8Array(80), label = new Uint8Array(80);
  let mid = w0;
  s.fillDivider(ws.row18, ws.row18, 0);
  s.begin(ws.row18);
  into(c, key, clears ? PUZZLE_MSG.listTitle : mid++);
  s.gotoxy(ws.row18, 20 - Math.trunc((text(key).length + 1) / 2), 0);
  s.putsTile(ws.row18, text(key), 3);
  s.end(ws.row18);
  const win = window5(c);
  s.fill(win, 0x20, 3, 0);
  s.fillDivider(ws.row24, ws.row18, 0);
  s.flush();
  into(c, key, mid++);
  const flags = [...Array<number>(n).fill(1), -1];
  const pick = (x0: number, step: number, rows: number) => listMenu(c, win, mid, flags, x0, 1, step, rows, 5, 0, 'puzzle') as unknown as OptGen<number> as unknown as PuzzleGen<number>;
  if (clears) {
    into(c, label, mid);
    const sel = yield* pick(20 - Math.trunc((text(label).length + 1) / 2), 0x14, 4);
    const flag = s16(((key[2 * sel] ?? 0) - 0x30) * 10 + (key[2 * sel + 1] ?? 0) - 0x30);
    if (flag > 0 && flag < 0x50) setBit(rules(c), G(c, PD.trans) + 10 * W(c, PD.level), flag, 0);
  } else {
    let wrong = 0, left = false;
    for (let i = 0; i < len; i++) {
      s.fill(win, 0x20, 3, 0); s.redraw(win);
      into(c, label, mid);
      const l = text(label).length;
      const sel = yield* pick(20 - Math.trunc((2 * l + 4) / 2), l + 3, Math.trunc((n - 1) / 2) + 1);
      if (once) flags[sel] = 0;
      if (sel === n - 1) { i = len; if (!wrong) left = true; continue; }      // the last item ends the picks; with nothing wrong so far it changes nothing
      if (snd > 0) sound(c, snd);
      if (!text(key).includes(sel + 0x30) || (!anyOrder && key[i]! - 0x30 !== sel)) { wrong = 1; if (strict) i = len; }
    }
    if (!left) flipTriggers(rules(c), field(w1, 0, 8), field(w1, 8, 8), wrong);
  }
  s.fillDivider(ws.row18, ws.row18, 0);
  s.destroy(win, 0);
  s.dividerMark(ws.row24, ws.row18, 0);
}

/** LAB_068C: entity kind 13. With word bit 11 the party must face the asked side (A4-18312 keeps it for the turn that follows) */
export function* entityKind13(c: PuzzleCtx): PuzzleGen<void> {
  const { s, ws } = c, { w0, w1, e, op } = slot(c);
  if (field(e, 11, 1)) {
    const dir = field(e, 9, 2);
    c.m.w16(G(c, PD.facingAsked), dir);
    if (dir !== W(c, PD.facing)) return;
  }
  boxAt(c, w0);
  s.begin(ws.row18); s.begin(ws.row24);
  const win = window5(c);
  s.flush();
  s.gotoxy(win, 2, 0);
  printMessage(s, PUZZLE_MSG.line, win, 1, c.msg);
  const typed = yield* typedLine(c, win, LINE_MAX, 6);
  let wrong = 1;
  for (let id = (w0 + field(e, 0, 8)) & 0xffff; ; id = (id + 1) & 0xffff) {
    const t = load(c, id);
    if (W(c, PD.missing) !== 0) break;
    if (matches(typed, t)) wrong = 0;
  }
  flipTriggers(rules(c), w1, op, wrong);
  if (!wrong) markFired(rules(c), field(e, 8, 1) + 1);
  s.destroy(win, 0);
  s.end(ws.row18); s.end(ws.row24);
}
/** a text that begins with 0x24 is looked for inside the line (LAB_0293; an empty one is never found), any other must be the whole line */
function matches(line: string, t: Uint8Array): boolean {
  const w = String.fromCharCode(...(t[0] === 0x24 ? t.subarray(1) : t));
  return t[0] === 0x24 ? w !== '' && line.includes(w) : line === w;
}

/** LAB_058B(win, buf, max, colour, 0) (CODE+0xb41c) with its key reader LAB_0586: Return ends, 8 takes a character back (sound 0 when empty or full); clicks are not read */
function* typedLine(c: PuzzleCtx, win: W6Win, max: number, colour: number): PuzzleGen<string> {
  const { s, m } = c;
  let x = win.cx, line = '';
  const y = win.cy, at = () => s.gotoxy(win, x, y), blank = () => { at(); s.putText(win, 0x20, 1); };
  s.putText(win, 0x61, 1);
  for (;;) {
    const inp = yield { kind: 'line', prompt: 'puzzle', regions: [] };
    if ('tick' in inp) {
      if (W(c, PD.tick) === 0) { m.w16(G(c, PD.torch), (W(c, PD.torch) + 1) % 2); c.fx.push(['jt-32358', '']); }
      else if (s16(c.random(40)) <= 0) sound(c, s16(c.random(3)) + 10);
      m.w16(G(c, PD.tick), (W(c, PD.tick) + 1) % 10);
    }
    if (!('key' in inp)) continue;
    let k = inp.key & 0xff;
    if (k >= 0x61 && k < 0x80) k &= 0xdf;
    blank();
    if (k === 0x0d) return line;
    at();
    if (k === 8) {
      if (line) { line = line.slice(0, -1); x--; blank(); at(); } else sound(c, 0);
    } else if (line.length >= max) sound(c, 0);
    else if (k >= 0x20 && k <= 0x7f) { line += String.fromCharCode(k); s.putText(win, k, colour); x++; }
    s.putText(win, 0x61, 1);
  }
}
