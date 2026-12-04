/**
 * Might and Magic II (Amiga) original mode: the play screen, composed the way the game's draw routines compose it (game-rules 18). Each function is a port of one
 * routine onto the `TextScreen` model; it reads the same A4 bytes the routine reads (from the engine's memory image, read only) and the routine's strings from the
 * user's executable (`Mm2Exe`). The composed grid is harness-verified: the `uiscreen` vectors (CODE+0x60F4, 0x560A, 0x6150, 0x5D54 / 0x5E28 run whole in Unicorn
 * with the graphics calls recorded) are reproduced cell for cell, pens and draw modes included (`screen.test.ts`).
 *
 * Layout (40 x 24 cells, cell (c, r) at pixel (8c, 8r + 8)): frame round the screen; the 3D view inside cells 1-26 x 1-15 (pixels 8..215 x 16..135, 208 x 120);
 * the right panel cells 28-38 x 1-15 (the options list, or the protection panel); the status line on row 17 between rules on rows 16 and 18; the party lines on
 * rows 19-22 (eight slots, two per row, columns 1 and 20).
 */
import { TextScreen } from './textscreen';
import type { Mm2Exe } from './exe';

export interface MemR { r8(a: number): number; r16(a: number): number; r32(a: number): number }
const A4V = 0x167ffe;
const A = (d: number) => A4V + d;
const s16 = (v: number) => (v << 16) >> 16;

/** the A4 globals the routines read */
export const UI = {
  framePen: -31313, textPen: -31314, mode: -31154, facing: -31153, junctionsCut: -31205,
  calIdx: -31158, day: -31198, year: -31178, slots: -31082, roster: -10814, optionPtrs: -29722, outdoor: -31202,
  light: -31147, magic: -31146, forces: -31145, levitate: -31144, guardDog: -31143, walkWater: -31142,
} as const;

/** call sites of the PC-relative strings (CODE offsets of each `PEA d16(PC)`) */
const S = {
  hpOver: 0x625a, modeO: 0x62e2, modeP: 0x62f4, day: 0x630c, year: 0x634c, face: 0x6382,
  backToP: 0x5e0a, light: 0x5e7e, magic: 0x5e96, forces: 0x5eae, levitate: 0x5f9c, guardDog: 0x5fba, walkWater: 0x5fd8, backToO: 0x605a,
} as const;

export interface Ctx {
  scr: TextScreen; m: MemR; exe: Mm2Exe;
  /** the mode byte as the routines see and change it (A4-31154) */
  mode: number;
  /** A4-31205 as the routines see and change it (the status redraw clears it; absent = read from memory) */
  cut?: number;
}

/** a byte at an absolute address the game holds a pointer to: the CODE hunk (strings in the executable, at the oracle's CODE base 0x100000) or the A4 window */
const byteAt = (c: Ctx, a: number) => (a >= 0x100000 && a < 0x100000 + c.exe.code.length ? c.exe.code[a - 0x100000] : c.m.r8(a));
const pen = (c: Ctx, d: number) => c.scr.pen(c.m.r8(A(d)));
const str = (c: Ctx, site: number) => c.scr.puts(c.exe.peaString(site));

/** CODE+0x60F4: the frame round the screen and the rules round the view, status and party areas */
export function frame(c: Ctx) {
  const s = c.scr;
  pen(c, UI.framePen);
  s.box(1, 2, 3, 4, 5, 5, 0x0b, 0x0b);   // CODE+0x0422A
  s.hline(0, 0x27, 0x10); s.hline(0, 0x27, 0x12);
  s.vline(0, 0x10, 0x1b);
  statusJunctions(c);
  pen(c, UI.textPen);
}
/** CODE+0x060B6: the three separators of the status line */
function statusJunctions(c: Ctx) { for (const col of [0x0c, 0x15, 0x1f]) c.scr.vline(0x10, 0x12, col); }

/** CODE+0x560A: the status line (its separators, then CODE+0x62C8: the panel key, day, year, facing) */
export function statusLine(c: Ctx) {
  const s = c.scr, m = c.m;
  pen(c, UI.framePen); statusJunctions(c); pen(c, UI.textPen);
  s.gotoxy(1, 0x11);
  if (c.mode === 1) str(c, S.modeO); else if (c.mode === 0) str(c, S.modeP);
  const idx = s16(m.r16(A(UI.calIdx)));
  s.gotoxy(0x0d, 0x11); str(c, S.day); s.number(m.r16(A(UI.day) + 2 * idx), 3, 0x20); s.putc(0x20);
  s.gotoxy(0x16, 0x11); str(c, S.year); s.number(m.r16(A(UI.year) + 2 * idx), 4, 0x20);
  s.gotoxy(0x20, 0x11); str(c, S.face); s.putc(((m.r8(A(UI.facing)) << 24) >> 24) & 0xffff);   // MOVE.B / EXT.W: a byte >= 0x80 is drawn as itself
  c.cut = 0;
}

/** CODE+0x6150: the party lines, eight slots in two columns on rows 19-22 */
export function partyLines(c: Ctx) {
  const s = c.scr, m = c.m;
  let col = 1;
  for (let i = 0; i < 8; i++) {
    const row = 0x13 + (i >> 1);
    const slot = m.r16(A(UI.slots) + 2 * i);
    if (slot === 0xffff) s.clear(col, row, col + 0x12, row);
    else {
      const ch = A(UI.roster) + s16(slot) * 0x82;
      s.gotoxy(col, row); s.putc(0x20); s.putc(0x31 + i); s.putc(0x29);
      s.inverse(m.r8(ch + 38) !== 0);
      s.putc(0x20);
      const name: number[] = []; for (let k = 0; ; k++) { const b = m.r8(ch + k); if (b === 0) break; name.push(b); }
      s.puts(name); s.putc(0x20);
      s.inverse(false); s.putc(0x2f);
      const hp = m.r16(ch + 94);
      if (hp > 999) str(c, S.hpOver);
      else { s.number(hp, 1, 0x20); if (hp < 100) s.putc(0x20); if (hp < 10) s.putc(0x20); }
    }
    col = col === 1 ? 0x14 : 1;
  }
}

/** CODE+0x5D54: the options list in the right panel (15 labels from the pointer table A4-29722); from another panel mode it puts the status key back */
export function optionsPanel(c: Ctx) {
  const s = c.scr, m = c.m;
  s.clear(0x1c, 1, 0x26, 0x0f);
  pen(c, UI.framePen); s.gotoxy(0x1b, 9); s.putc(0x0b); s.gotoxy(0x27, 9); s.putc(0x0b);
  pen(c, UI.textPen);
  for (let k = 0; k < 15; k++) {
    s.gotoxy(0x1c, k + 1);
    const p = m.r32(A(UI.optionPtrs) + 4 * k); const b: number[] = [];
    for (let q = p; ; q++) { const v = byteAt(c, q); if (v === 0) break; b.push(v); }
    s.puts(b);
  }
  if (c.mode !== 0) { statusLine(c); s.gotoxy(1, 0x11); str(c, S.backToP); c.mode = 0; }
}

/** CODE+0x5E28: the protection panel (light, magic and force protection, levitate, guard dog, walk on water). Its picture in cells 28-38 x 1-8 is drawn off screen
 * (CODE+0x1E74) and blitted in (CODE+0x21ED8): open (`mm-ui-protect-picture`), the cells stay cleared here. */
export function protectPanel(c: Ctx) {
  const s = c.scr, m = c.m;
  s.clear(0x1c, 1, 0x26, 0x0f);
  pen(c, UI.framePen); s.hline(0x1b, 0x27, 9); pen(c, UI.textPen);
  s.gotoxy(0x1c, 0x0a); str(c, S.light); s.gotoxy(0x1c, 0x0b); str(c, S.magic); s.gotoxy(0x1c, 0x0c); str(c, S.forces);
  const at = (v: number, base: number) => base - (v >= 10 ? 1 : 0) - (v >= 100 ? 1 : 0);
  const light = m.r8(A(UI.light)), magic = m.r8(A(UI.magic)), forces = m.r8(A(UI.forces));
  s.gotoxy(at(light, 0x24), 0x0a); s.putc(0x28); s.number(light, 1, 0x20);
  s.gotoxy(at(magic, 0x25), 0x0b); s.number(magic, 1, 0x20);
  s.gotoxy(at(forces, 0x25), 0x0c); s.number(forces, 1, 0x20);
  if (m.r8(A(UI.levitate))) { s.gotoxy(0x1c, 0x0d); str(c, S.levitate); }
  if (m.r8(A(UI.guardDog))) { s.gotoxy(0x1c, 0x0e); str(c, S.guardDog); }
  if (m.r8(A(UI.walkWater))) { s.gotoxy(0x1c, 0x0f); str(c, S.walkWater); }
  if (c.mode !== 1) { statusLine(c); c.mode = 1; s.gotoxy(1, 0x11); str(c, S.backToO); }
}

/** CODE+0x54F2: a one-line message centred on the status row (the status separators give way to the rule); the next status redraw restores them */
export function messageLine(c: Ctx, msg: ArrayLike<number>) {
  const s = c.scr, m = c.m;
  pen(c, UI.framePen); s.hline(0, 0x27, 0x12);
  if (!(c.cut ?? m.r8(A(UI.junctionsCut)))) {
    pen(c, UI.framePen);
    for (const [col, row] of [[0x0c, 0x10], [0x15, 0x10], [0x1f, 0x10], [0x0c, 0x12], [0x15, 0x12], [0x1f, 0x12]]) { s.gotoxy(col, row); s.putc(5); }
  }
  pen(c, UI.textPen); s.clear(1, 0x11, 0x26, 0x11);
  const f = s.win.flags; s.win.flags = (f & 0xfc) | 2;
  s.gotoxy(0, 0x11); s.puts(msg);
  s.win.flags = s.win.flags & 0xfc;
}

/** The explore screen as the game redraws it (CODE+0x1B2A's redraw: 0x60F4, 0x560A, 0x6150, then the right panel by the mode byte). `mode` = A4-31154. */
export function mainScreen(m: MemR, exe: Mm2Exe, o: { mode?: number; message?: ArrayLike<number> } = {}): { scr: TextScreen; mode: number } {
  const c: Ctx = { scr: new TextScreen(), m, exe, mode: o.mode ?? m.r8(A(UI.mode)) };
  frame(c); statusLine(c); partyLines(c);
  if (c.mode === 1) protectPanel(c); else optionsPanel(c);
  if (o.message) messageLine(c, o.message);
  return { scr: c.scr, mode: c.mode };
}
