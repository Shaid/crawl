/**
 * The main loop's message lines and the game-over window as TypeScript ports (docs/remake-runtime-interpreter-inventory.md R6-R8, phase M2): the routines draw
 * through the game's window / text layer, ported as `tools/mm-classic/mm2/textscreen.ts` (harness-verified through the `uiscreen`, front-end, battle-menu and
 * sheet units), and the result is handed to the views as the same `GfxOp` list the 68000 interpreter recorded before (the views replay it over their screen).
 *
 * - CODE+0x54F2(msg): the message line (`messageLine` in screen.ts); the water hazard calls it with the string at CODE+0x121C (game-rules 20.2).
 * - LAB_0380 CODE+0x5918(r): page 0, CODE+0x54F2(A4-29750[r]), A4-31205 = 1, sound 1, page 1 (20.3).
 * - CODE+0x4800 search, nothing found: page 0, CODE+0x54F2 with an empty string, its two strings at (4, 17) and (16, 17) (25.2).
 * - CODE+0x19E20 rest answered Y: page 0, the question through CODE+0x54F2, then the outcome's line (refused on a no-rest square, hirelings unpaid, or the rest's
 *   end CODE+0x19D3C); every line of the routine is a CODE+0x54F2 call, so the last one is what stays (25.2).
 * - CODE+0x14106 game over, up to its wait for Enter: page 0, a window (7, 6)-(33, 17) opened and cleared, a box of glyphs 0x0E-0x15 in pen A4-31308, the ten
 *   lines of the pointer table A4-28000 at (2, 1 + i) in the text pen, the window closed (29.3).
 *
 * The routines start from the text layer's state in the engine's memory: with no text window (A4-31302 = 0, the usual case: the engine's memory never ran the
 * start-up's window code) the start-up's windows are made first (rules17's `setupScreen`: the text window cleared to pen 0); else the current window record
 * A4-24984 and the pixel window's fill pen. Strings are read from the user's executable at run time. Pinned by `__tests__/lines.test.ts`: the same cells as the
 * routines on the interpreter (the oracle) over engine states, and the `gameover` vectors' picture at the key wait.
 */
import { TextScreen, type Cell, type TextWindow } from '../../mm-classic/mm2/textscreen';
import { Mm2Exe } from '../../mm-classic/mm2/exe';
import type { MemR } from '../../mm-classic/mm2/screen';
import { messageLine } from '../../mm-classic/mm2/screen';

import { RP0, RP1, type GfxOp } from '../gfx-pages';

export type LineOp = GfxOp;
const A4V = 0x167ffe, CODE = 0x100000;
const A = (d: number) => A4V + d;

const exes = new WeakMap<Uint8Array, Mm2Exe>();
const exeOf = (exe: Uint8Array) => { let e = exes.get(exe); if (!e) { e = new Mm2Exe(exe); exes.set(exe, e); } return e; };

/** the NUL-terminated bytes a game pointer points at: the executable's CODE hunk, or the memory */
function bytesAt(m: MemR, exe: Mm2Exe, p: number): number[] {
  if (p >= CODE && p < CODE + exe.code.length) return Array.from(exe.cstr(p - CODE));
  const out: number[] = [];
  for (let q = p, n = 0; n < 256; q++, n++) { const b = m.r8(q); if (!b) break; out.push(b); }
  return out;
}

const UNTOUCHED: Cell = Object.freeze({ ch: -1, fg: -1, bg: -1, mode: -1 }) as Cell;

/** the text layer as the routine finds it in `m` (see the header); the pages start untouched (or as `base` for a picture test) */
export function screenFromMem(m: MemR, base?: (Cell | null)[][][], afterSetup = false): TextScreen {
  const scr = new TextScreen();
  for (let p = 0; p < 2; p++) for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) scr.pages[p][r][c] = base ? base[p][r][c] : UNTOUCHED;
  if (afterSetup) return scr;   // the harness's start: the start-up's windows made, then the start pages drawn (rules17 / rules20)
  if (m.r32(A(-31302)) === 0) {
    // rules17 `setupScreen`: CODE+0x21624 / 0x2145E make the two windows (pen 1, fill pen 0), 0x21B1E selects the pixel window (both APens = its fill pen 0),
    // 0x21B9A the text window (its clear is the start-up's, not part of the routine's drawing: the oracle records from the routine's entry)
    scr.setPage(0);
    return scr;
  }
  const w = m.r32(A(-24984)), pw = m.r32(A(-24988));
  const fill = pw ? m.r8(pw + 18) : 0, b = m.r8(A(-854));
  // a rastport starts from the pixel window's fill pen and A4-854 (the interpreter's `GfxPages` start, rules11.py / rules17.py)
  scr.setPens({ bcache: b, rpB: b, apen: [fill, fill], fillField: fill });
  if (w) {
    const win: TextWindow = { x0: m.r8(w), y0: m.r8(w + 1), x1: m.r8(w + 2), y1: m.r8(w + 3), cx: m.r8(w + 4), cy: m.r8(w + 5), pen: m.r8(w + 6), bpen: m.r8(w + 7), flags: m.r8(w + 10) };
    scr.select(win);
  }
  scr.setPage(m.r32(A(-1148)) === RP1 ? 1 : 0);
  return scr;
}

/** the cells a routine drew, as drawing operations the views replay (one Text() per cell with its pens; page 1 on its own rastport) */
export function opsOf(scr: TextScreen): LineOp[] {
  const ops: LineOp[] = [['i', RP0, 0, 0], ['i', RP1, 0, 0]];
  for (let p = 0; p < 2; p++) {
    const rp = p ? RP1 : RP0;
    for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) {
      const x = scr.pages[p][r][c];
      if (x === UNTOUCHED || !x) continue;
      ops.push(['c', 'APen', [rp, x.fg], null], ['c', 'BPen', [rp, x.bg], null], ['c', 'DrMd', [rp, x.mode], null], ['c', 'Move', [rp, 8 * c, 8 * r + 14], null], ['c', 'Text', [rp, 0, 1], [x.ch]]);
    }
  }
  return ops;
}

const ctx = (scr: TextScreen, m: MemR, exe: Mm2Exe) => ({ scr, m, exe, mode: m.r8(A(-31154)) });

/** CODE+0x54F2 with the string at CODE + `off` (the water hazard: 0x121C) */
export function hazardLine(m: MemR, exe: Uint8Array, off = 0x121c): LineOp[] {
  const e = exeOf(exe), scr = screenFromMem(m);
  messageLine(ctx(scr, m, e), e.cstr(off));
  return opsOf(scr);
}
/** LAB_0380 CODE+0x5918(r): the blocked step's line */
export function blockedLine(m: MemR, exe: Uint8Array, r: number): LineOp[] {
  const e = exeOf(exe), scr = screenFromMem(m);
  scr.setPage(0);
  messageLine(ctx(scr, m, e), bytesAt(m, e, m.r32(A(-29750) + 4 * ((r << 16) >> 16))));
  return opsOf(scr);
}
/** CODE+0x4800 when the found buffer is empty */
export function searchLine(m: MemR, exe: Uint8Array): LineOp[] {
  const e = exeOf(exe), scr = screenFromMem(m);
  scr.setPage(0);
  messageLine(ctx(scr, m, e), e.peaString(0x480c));
  scr.gotoxy(4, 0x11); scr.puts(e.peaString(0x4824));
  scr.gotoxy(0x10, 0x11); scr.puts(e.peaString(0x4886));
  return opsOf(scr);
}
/** CODE+0x19E20 answered Y, by its outcome (rules10 `restCommand`); an ambush and N are not drawn here */
export function restLine(m: MemR, exe: Uint8Array, result: 'refused' | 'unpaid' | 'rested'): LineOp[] {
  const e = exeOf(exe), scr = screenFromMem(m), c = ctx(scr, m, e);
  scr.setPage(0);
  if (result === 'refused') messageLine(c, e.peaString(0x19e3a));
  else {
    messageLine(c, e.peaString(0x19e46));
    messageLine(c, e.peaString(result === 'unpaid' ? 0x19ea0 : 0x19d38));
  }
  return opsOf(scr);
}
/** CODE+0x14106 up to its wait for Enter (`base`: start pages for a picture test) */
export function gameOverScreen(m: MemR, exe: Uint8Array, base?: (Cell | null)[][][], afterSetup = false): TextScreen {
  const e = exeOf(exe), scr = screenFromMem(m, base, afterSetup);
  scr.setPage(0);
  scr.select({ x0: 7, y0: 6, x1: 0x21, y1: 0x11, cx: 0, cy: 0, pen: 1, bpen: 0, flags: 0 });
  scr.putc(0x100);
  scr.pen(m.r8(A(-31308)));
  if (m.r8(A(-31314)) === 3) scr.pen(3);
  scr.box(0x10, 0x11, 0x12, 0x13, 0x0e, 0x0f, 0x14, 0x15);
  scr.pen(m.r8(A(-31314)));
  for (let i = 0; i < 10; i++) { scr.gotoxy(2, i + 1); scr.puts(bytesAt(m, e, m.r32(A(-28000) + 4 * i))); }
  return scr;
}
export function gameOverLine(m: MemR, exe: Uint8Array): LineOp[] { return opsOf(gameOverScreen(m, exe)); }
