/**
 * Wizardry 6 (Amiga): the routines that put text and status pieces on the play screen outside the member boxes (game-rules section 16, pass 11).
 * Harness-checked against Bane's own code under Unicorn (`oracle/screen2.py`, `__tests__/screen2.test.ts`): the whole 320 x 200 display at every page,
 * blink, delay and at the end.
 *
 *  - `messageBox`: the event message box LAB_05B1 (CODE+0xb85a) with its line printer LAB_05A1 (CODE+0xb6ce) and page end LAB_059E (CODE+0xb69c).
 *    A message is a run of consecutive message ids (one line each) up to the first id with no record. The box is a window over the bottom five rows
 *    (0, 19, 40, 5; priority 20), lines are centred in WFONT0 colour 5, five lines to a page. Control characters at the start of a line:
 *    `!` skip a line, `%` timed pause, `]` clear the box, `@` wait for a key and clear, `~` + byte play a sound (bytes from 14 up are loaded into slot 14
 *    first), `#` + byte and `&` are skipped; then `$` puts the line at column 0 and `^` at the previous line's column.
 *  - `PageWait`: the key wait LAB_0595 (CODE+0xb5c0): every tenth tick it redraws the 3D view and blinks a mark in the box's bottom-right cell
 *    (WFONT1 tile 0x7e, or a blank in colour 1), phase pattern mark, blank, blank, mark, ...; Return or a click ends it.
 *  - `stripMessage` / `stripClear`: the one-line message on the row-18 divider, LAB_078C (CODE+0x11042) and the centring printer LAB_007E
 *    (CODE+0xd9e) in WFONT3 tiles; LAB_07A9 (CODE+0x113a2) shows it, plays a sound, waits `delay` x 5 ticks and refills the divider.
 *  - `topStrip`: LAB_054D (CODE+0xa72c), the six party-effect pieces above the view: compose-list cels 0x169 / 0x15d / 0x163 / 0x15a / 0x160 / 0x166
 *    (off) or that base plus a frame (on: word A4-18138 + 4k > 0; piece 0 = base + facing + 1) drawn by LAB_026F (CODE+0x3d72) into the drawing BitMap, then the top window presented.
 *
 * A tick of the wait loops is LAB_072B: two 10,000 us timer.device requests (CODE+0x257e), i.e. 20 ms, or an ambient sound with chance 1 in 40, and
 * every tenth tick the view redraw instead (code; the redraw's time is not measured: hyp for the wall-clock rate).
 */
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { PLANE } from './screen';

/** what the message routines hand back to their driver: a key wait, a timed pause (in units of 5 ticks), a sound to play (and one to load first) */
export type W6BoxStep = { kind: 'wait'; box: W6Win } | { kind: 'delay'; n: number } | { kind: 'sound'; n: number } | { kind: 'load'; n: number };

const CONTROLS = [0x21, 0x25, 0x23, 0x26, 0x5d, 0x40, 0x7e];   // LAB_05B0: ! % # & ] @ ~

function strlen(b: Uint8Array, p: number): number { let n = 0; while (b[p + n]) n++; return n; }
function latin1(s: string): Uint8Array {
  const b = new Uint8Array(80);                     // the caller's 80-byte line buffer (LINK A5,#-80)
  for (let i = 0; i < Math.min(s.length, 79); i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
}

export interface W6BoxOptions {
  /** A4-31918: the box text colour (5 in the game's data; no writer) */
  colour?: number;
  /** A4-18604: the player's delay setting (the `%` pause and mode 1's end pause) */
  delaySetting: number;
  /** A4-15098: the sound loaded in slot 14 (-1 = none); updated by `~` */
  sound: { slot: number };
  /** the chest module's copy LAB_1B83 / LAB_1B76 (CODE+0x4a256): no `~` control, and the rows 18 / 24 are left as the caller has them */
  chest?: boolean;
}

/**
 * LAB_05B1(id, mode): the message box. A generator: it yields at each key wait (the driver runs `PageWait` until Return or a click, then resumes),
 * timed pause and sound. Mode 0 ends with a key wait and a clear, mode 1 with a timed pause (the text stays). The box is removed without a flush:
 * its last picture stays on the display until the next flush (the windows below have their cells back, marked).
 */
export function* messageBox(s: W6Screen, ws: W6PlayWindows, id: number, mode: number, msg: (id: number) => string | undefined, o: W6BoxOptions): Generator<W6BoxStep, void, void> {
  const colour = o.colour ?? 5;
  let row = 0, lastCol = 0;
  if (!o.chest) { s.begin(ws.row18); s.begin(ws.row24); }
  const box = s.create(0, 0x13, 0x28, 5, 0x14, -1, 0, 1);
  function* pageEnd(m: number): Generator<W6BoxStep, void, void> {   // LAB_059E
    if (m === 1) { yield { kind: 'delay', n: o.delaySetting }; return; }
    yield { kind: 'wait', box };
    s.clear(box, 1);
    row = 0;
  }
  for (let line = id; ; line = (line + 1) & 0xffff) {
    const t = msg(line);
    if (t === undefined) break;                       // LAB_004B: no record = the end flag A4-22718
    const b = latin1(t);
    let p = 0;
    for (;;) {                                        // LAB_05A2: the control characters
      const k = b[p] ? CONTROLS.indexOf(b[p]!) : -1;
      if (k < 0 || (k === 6 && o.chest)) break;
      p++;
      if (k === 0) row++;
      else if (k === 1) yield { kind: 'delay', n: o.delaySetting };
      else if (k === 2) p++;
      else if (k === 4) { s.clear(box, 1); row = 0; }
      else if (k === 5) yield* pageEnd(0);
      else if (k === 6) {
        const x = b[p] ?? 0;
        if (x >= 0x0e) {
          if (x !== o.sound.slot) { o.sound.slot = x; yield { kind: 'load', n: x }; }
          yield { kind: 'sound', n: 0x0e };
        } else yield { kind: 'sound', n: x };
        p++;
      }
    }
    if (row > 4) yield* pageEnd(0);                   // LAB_05AA
    let col = 20 - Math.trunc((strlen(b, p) + 1) / 2);
    if (b[p] === 0x24) { p++; col = 0; }              // '$'
    else if (b[p] === 0x5e) { p++; col = lastCol; }   // '^'
    s.gotoxy(box, col, row);
    lastCol = col;
    row++;
    s.putsText(box, b.subarray(p), colour);
  }
  yield* pageEnd(mode);
  s.destroy(box, 0);
  if (!o.chest) { s.end(ws.row18); s.end(ws.row24); }
}

/** the global tick counter A4-11722 (0..9) the wait loops share */
export interface W6Ticker { tick: number }

/** LAB_0595 (CODE+0xb5c0): the key wait of a box page. Make one per wait; call `tick` once per loop pass in which no key or click arrived. */
export class PageWait {
  private phase = 3;
  private readonly s: W6Screen;
  private readonly box: W6Win;
  private readonly t: W6Ticker;
  constructor(s: W6Screen, box: W6Win, t: W6Ticker) { this.s = s; this.box = box; this.t = t; }
  /** one pass: on the tenth tick the view is redrawn (`onView`, before the mark) and the corner mark blinks; returns true when it drew */
  tick(onView?: () => void): boolean {
    let drew = false;
    if (this.t.tick === 0) {
      onView?.();
      this.s.gotoxy(this.box, 0x27, 4);
      if (this.phase < 2) this.s.putText(this.box, 0x20, 1); else this.s.putTile(this.box, 0x7e, 1);
      this.phase = (this.phase + 1) % 4;
      drew = true;
    }
    this.t.tick = (this.t.tick + 1) % 10;
    return drew;
  }
}

/** LAB_007E (CODE+0xd9e): `text` centred on row `y` of `win` (column 20 - (len + 1) / 2); colour >= 16 = tiles of font colour - 15, else WFONT0 text */
export function centred(s: W6Screen, win: W6Win, text: Uint8Array | string, y: number, colour: number): void {
  const b = typeof text === 'string' ? latin1(text) : text;
  s.gotoxy(win, 20 - Math.trunc((strlen(b, 0) + 1) / 2), y);
  if (colour >= 16) s.putsTile(win, b, colour - 15); else s.putsText(win, b, colour);
}

/** LAB_078D / LAB_078C (CODE+0x11072 / 0x11042): message `id` on the row-18 divider (refilled first), centred, WFONT3 tiles */
export function stripMessage(s: W6Screen, ws: W6PlayWindows, id: number, msg: (id: number) => string | undefined): void {
  s.fillDivider(ws.row18, ws.row18, 1);
  centred(s, ws.row18, latin1(msg(id) ?? ''), 0, 0x12);
}

/** the end of LAB_07A9 (and of the zone indicator's leaving branch, CODE+0x13fc4): the divider refilled */
export function stripClear(s: W6Screen, ws: W6PlayWindows): void { s.fillDivider(ws.row18, ws.row18, 1); }

/** LAB_07A9(id, sound, delay) as steps: the line, a sound, a pause of `delay` x 5 ticks, the divider refilled */
export function* stripTimed(s: W6Screen, ws: W6PlayWindows, id: number, sound: number, delay: number, msg: (id: number) => string | undefined): Generator<W6BoxStep, void, void> {
  stripMessage(s, ws, id, msg);
  yield { kind: 'sound', n: sound };
  yield { kind: 'delay', n: delay };
  stripClear(s, ws);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// mazedata cels (the compose list) and the top strip

/** a maze graphic: `w` bytes x `h` rows x 4 planes, plane-major (plane p row r at p*w*h + r*w) */
export interface W6CelGraphic { w: number; h: number; data: Uint8Array }
/** compose-list record: graphic, destination byte column (signed), row, bytes skipped at the left (added to the column), bytes drawn */
export interface W6Compose { dir: number; x: number; y: number; clip: number; width: number }
export interface W6Cels { dirs: W6CelGraphic[]; compose: (W6Compose | undefined)[] }

/** mazedata.ega as LAB_0268 holds it: 4-byte header (directory count, compose count), 6-byte directory records (offset, width bytes, rows), 5-byte compose records */
export function celsFromMazedata(d: Uint8Array): W6Cels {
  const nd = (d[0]! << 8) | d[1]!, nc = (d[2]! << 8) | d[3]!;
  const dirs: W6CelGraphic[] = [];
  for (let i = 0; i < nd; i++) {
    const o = 4 + 6 * i, off = ((d[o]! << 24) | (d[o + 1]! << 16) | (d[o + 2]! << 8) | d[o + 3]!) >>> 0, w = d[o + 4]!, h = d[o + 5]!;
    dirs.push({ w, h, data: d.subarray(off, off + w * h * 4) });
  }
  const compose: W6Compose[] = [];
  for (let i = 0; i < nc; i++) {
    const o = 4 + 6 * nd + 5 * i;
    compose.push({ dir: d[o]!, x: (d[o + 1]! << 24) >> 24, y: d[o + 2]!, clip: d[o + 3]!, width: d[o + 4]! });
  }
  return { dirs, compose };
}

/** LAB_026F(idx, mode, -1) (CODE+0x3d72), the direct path: the cel's rows copied (mode 0) or ORed (mode != 0) into the drawing BitMap */
export function drawCel(draw: Uint8Array, cels: W6Cels, idx: number, mode: number): void {
  const c = cels.compose[idx];
  if (!c || !c.width) return;
  const g = cels.dirs[c.dir];
  if (!g) return;
  const dst = ((c.x + c.clip) & 0xffff) + c.y * 40, size = g.w * g.h;   // EXT.W then ADD.W into a cleared long: a column of -1 with no clip is 65535
  for (let r = 0; r < g.h; r++) for (let p = 0; p < 4; p++) for (let i = 0; i < c.width; i++) {
    const o = dst + r * 40 + i;
    if (o < 0 || o >= PLANE) continue;            // the game's planes are 0x2000 apart: past row 199 it writes unused bytes
    const v = g.data[p * size + r * g.w + c.clip + i] ?? 0;
    draw[p * PLANE + o] = mode ? draw[p * PLANE + o]! | v : v;
  }
}

/** the party effects the strip shows, in its order: words A4-18138 + 4k (k = 0..5) */
export const TOP_EFFECT_BASE = [0x169, 0x15d, 0x163, 0x15a, 0x160, 0x166] as const;

/** LAB_054D (CODE+0xa72c): `eff` = the six words, `toggle` = A4-11736 (0 / 1), `facing` = A4-18328 (piece 0 shows base + facing + 1), `k18308` = A4-18308 (piece 2's frame step) */
export function topStrip(s: W6Screen, top: W6Win, cels: W6Cels, eff: readonly number[], toggle: number, facing: number, k18308: number): void {
  for (let k = 0; k < 6; k++) {
    let cel: number = TOP_EFFECT_BASE[k]!;
    const step = k === 0 ? facing + 1 : k === 2 ? ((Math.imul(toggle, k18308) + 1) << 16) >> 16 : toggle + 1;
    if ((((eff[k] ?? 0) << 16) >> 16) > 0) cel = (cel + step) & 0xffff;
    drawCel(s.draw, cels, cel, 0);
  }
  s.present(top);
}
