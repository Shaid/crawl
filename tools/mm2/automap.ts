/**
 * Might & Magic II (Amiga): M, the auto-map CODE+0x223A, as a TypeScript port over the game's memory and the memory-faithful text layer
 * (docs/remake-runtime-interpreter-inventory.md phases M3 / M5, R1; game-rules 25.5), with the full redraw LAB_034B CODE+0x5436 it ends with and the options
 * panel CODE+0x5D54. The Location spell's handler (CODE+0xA8FA, `ncspells.ts`) calls the same routine. The view redraw inside the full redraw is the port
 * `viewdraw.ts`.
 *
 * Checked against the whole-routine vectors (`rules17.py` `expmkey`, `rules23.py` `expmap`: marked squares, walls, special screens, the in-sheet flag
 * A4-31209): strict reads, writes incl. the text layer's own bytes, keys, host calls, blits, both pages at every key wait and at the end, D0
 * (`__tests__/viewdraw.test.ts`).
 *
 * Retail text and tables are never in this file: strings come from the user's executable (`FeText`), tables from the game's memory.
 */
import { g, type Mem } from './rules-mem.ts';
import { clearArea, back6DA6, frame60F4 } from './rules9.ts';
import { type Xp, ESC, feOf, statusLine, protectionPanel, partyLines, putsPea, tblStr } from './explore.ts';
import { viewRedraw } from './viewdraw.ts';

const A = g;

/** LAB_01A2 CODE+0x217E(x, y): the tile of a square: 0xFF unmarked (A4-20300[screen * 16 + y] & A4-30190[x]); outdoors the map byte's low five bits,
 * indoors the tile table A4-30254[map byte / 4] (screens 0x29 .. 0x2C: tiles 8, 4, 4, 5) */
function tileOf(m: Mem, x: number, y: number): number {
  const scr = m.r8(A(-31218));
  if (!(m.r16(A(-20300) + scr * 32 + y * 2) & m.r16(A(-30190) + x * 2))) return 0xff;
  let r = m.r8(A(-21946) + y * 16 + x);
  if (m.r8(A(-31202))) return r & 0x1f;
  r = m.r8(A(-30254) + (r >> 2));
  const s = m.r8(A(-31218));
  if (s === 0x29) r = 8; else if (s === 0x2a) r = 4; else if (s === 0x2b) r = 4; else if (s === 0x2c) r = 5;
  return r;
}
const FACE_CLIP: Record<number, number> = { 0x4e: 0x20, 0x53: 0x21, 0x45: 0x22, 0x57: 0x23 };

/** LAB_01AC CODE+0x223A: M. Unless inside the sheet (A4-31209) page 1; the message area 4 cleared, the screen box, '(x,y)' at (17, 0), the bottom row's Esc
 * line; a 16 x 16 grid of tiles of the picture A4-31258 (x from 0x108 down by 14, y from 0xAC down by 11; indoors a wall tile A4-30158[wall - 1] beside each
 * marked square with map bits 0-1); copied to page 0; then until Esc the party's square blinks between its tile (or a pen-0 box) and the facing's clip
 * 0x20 .. 0x23. A4-31056 bit 0; outside the sheet the full redraw. D0 */
export function automapCmd(X: Xp): number {
  const { m, t } = X;
  let blink = 0;
  if (!m.r8(A(-31209))) t.page(1);
  clearArea(feOf(X, 'map'), 4);
  t.pen(m.r8(A(-31313))); t.box422A(); t.pen(m.r8(A(-31314)));
  t.gotoxy(0x11, 0);
  t.putc(0x28); t.number(m.r8(A(-31217)), 1, 0x20); t.putc(0x2c); t.number(m.r8(A(-31216)), 1, 0x20); t.putc(0x29);
  back6DA6(feOf(X, 'map'));
  t.fillPen(m.r8(A(-31314)));
  const buf = new Uint8Array(256);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) buf[y * 16 + x] = tileOf(m, x, y);
  let py = 0xac;
  for (let r = 0; r < 16; r++) {
    let px = 0x108;
    for (let c = 15; c >= 0; c--) {
      const v = buf[r * 16 + c];
      if (v !== 0xff) {
        t.blit(m.r32(A(-31258)), v, px, py);
        const wall = m.r8(A(-21946) + r * 16 + c) & 3;
        if (wall && !m.r8(A(-31202))) t.blit(m.r32(A(-31258)), m.r8(A(-30158) + wall - 1), (px - 14) & 0xffff, py);
      }
      px -= 14;
    }
    py -= 11;
  }
  const x = m.r8(A(-31217)), y = m.r8(A(-31216)), cur = buf[y * 16 + x];
  const face = FACE_CLIP[m.r8(A(-31153))];
  if (face === undefined) throw new Error('mm2 M: a facing other than N E S W blinks an uninitialised clip (a stack word of CODE+0x223A)');
  if (!m.r8(A(-31209))) { t.copyPage(1, 0); t.page(0); }
  const px = (x * 14 + 0x36) & 0xffff, py2 = (0xac - y * 11) & 0xffff;
  let k: number;
  do {
    if (blink) t.blit(m.r32(A(-31258)), face, px, py2);
    else if (cur === 0xff) { t.fillPen(0); t.fill(px, py2, px + 0x0d, py2 + 0x0a); }
    else t.blit(m.r32(A(-31258)), cur, px, py2);
    blink ^= 1;
    // CODE+0x22B4A(250): an OS-level wait (a quiet stub in the oracle, rules17 OS_QUIET)
    k = X.io.key('map') & 0xffff;
  } while (k !== ESC);
  m.w8(A(-31056), m.r8(A(-31056)) | 1);
  if (!m.r8(A(-31209))) return fullRedraw(X);
  return k;
}

/** CODE+0x05D54: the options panel in the right panel (cells 28-38 x 1-15: the frame pen's tees at (27, 9) / (39, 9), the 15 lines A4-29722[i]); from another
 * mode the status line, the panel key and A4-31154 = 0 */
export function optionsPanel(X: Xp): number {
  const { m, t } = X;
  t.clear(0x1c, 1, 0x26, 0x0f);
  t.pen(m.r8(A(-31313)));
  t.gotoxy(0x1b, 9); t.putc(0x0b); t.gotoxy(0x27, 9); t.putc(0x0b);
  t.pen(m.r8(A(-31314)));
  let d0 = 0;
  for (let i = 0; i < 15; i++) { t.gotoxy(0x1c, i + 1); d0 = t.puts(tblStr(X, -29722, i)); }
  if (m.r8(A(-31154))) { statusLine(X); t.gotoxy(1, 0x11); d0 = putsPea(X, 0x5e0a); m.w8(A(-31154), 0); }
  return d0;
}

/** LAB_034B CODE+0x5436: the full redraw on page 1: the frame (A4-29752 set: message area 4 cleared, CODE+0x60F4) or page 0 copied up and area 8 cleared; the
 * party lines; the status line (A4-31056 bit 0 or A4-29752); the view (CODE+0x53A0); the protection (mode 1) or options panel; page 1 onto page 0. D0 */
export function fullRedraw(X: Xp): number {
  const { m, t } = X;
  t.page(1);
  if (m.r16(A(-29752))) { clearArea(feOf(X, 'map'), 4); frame60F4(feOf(X, 'map')); }
  else { t.copyPage(0, 1); clearArea(feOf(X, 'map'), 8); }
  partyLines(X);
  if ((m.r8(A(-31056)) & 1) || m.r16(A(-29752))) statusLine(X);
  viewRedraw(X);
  if (m.r8(A(-31154)) === 1) protectionPanel(X); else optionsPanel(X);
  t.copyPage(1, 0);
  t.page(1);
  return 1;
}
