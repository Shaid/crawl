/**
 * Might & Magic II (Amiga): the endgame and the map loader, ported from the retail `mm2` (game-rules section 22, harness units `ctlroom` and `mlgoto` in
 * `rules_oracle/rules15.py`). Each routine was run WHOLE in the oracle; the port must read only what the game read, write the same bytes, consume the same keys,
 * log the same host calls and (the control room) show the same picture at every key it takes (`__tests__/rules13.test.ts`).
 *
 * - CODE+0x14EA4 `controlRoom`: the room the guardians of service 253 lead to (rules12 `controlService` logs it as `control`). The endgame picture
 *   (endgame.32, host call `load`), a typed word that must equal a constant word of the executable while some member carries a party bit (+0x81 bit 5);
 *   otherwise the party is put at (0, 0) of the screen. Then a random letter substitution of the alphabet (CODE+0x14D42), lines printed through it and a timed
 *   prompt (CODE+0x14C96 / 0x14C12 / 0x14B00: a countdown A4-31050 of 900,000 units, 75 per poll of the input port, shown as minutes : seconds : tenths) that
 *   wants a fixed 8-letter word of the executable passed through the same substitution (CODE+0x14E66). Time out: A4-31210 = 3 (the interpreter then runs the
 *   game-over routine). The word: every member's experience + 50,000,000 once (+0x81 bit 3), the closing screen with the sum, the picture's twelve frames
 *   until a key, the roster save (host call `save`), A4-31210 = 2 (the interpreter sends the party to the inn, CODE+0x1A1F8).
 *   The two constant words are inputs (`CtlSecret`): the tests give synthetic ones, the engine reads them from the user's executable at run time. They are
 *   never written into this repository.
 *
 * - CODE+0x1B2A `mapLoader(screen, x, y)`: the map loader every screen change goes through (borders, stairs and exits of the event scripts, the era door,
 *   the inn). The area type CODE+0x18AE and with it the overland flag A4-31202 (types 3, 4, 6), the images of the area (CODE+0x158A releases, CODE+0x173C
 *   loads four or five files by type: host calls `free` / `load`), the attrib record CODE+0x923E, the overland graphics set CODE+0x163C (A4-30304: the attrib
 *   byte +4's low nibble, for screens 41..44 the executable's table A4-30303; sets 9..12 load one more file), the event record (host call `evrec`, rules7
 *   `loadRecord`), the page cache CODE+0x2546, the position (x = 0xFF: the attrib entry square), then the explore screen (host calls `frame`, `status`,
 *   `lines`, `draw3d`, `panel0` / `panel1`, as rules12 has them), the view cells, the dark view CODE+0x53A0, events re-armed (A4-31058 = 1). A load of the
 *   same screen only moves the party and redraws.
 *
 * Retail text and tables are never in this file.
 */
import { type Mem, g } from './rules-mem.ts';
import { charPtr } from './rules.ts';
import { type Fe, type FeText, clearArea, copyPage, lineInput, selectPage } from './rules9.ts';
import { type Bc, type BcTty, winClose, winOpen, winSelect } from './rules11.ts';
import { type MlIo, areaType, darkView, loadPages, mapCross, viewCells } from './rules10.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const ESC = 0x1b;
const CODE_BASE = 0x100000;
const PSIZE = -31066, ABORT = -31210, TIMER = -31050, PERM = -23914, WANT = -23888;

/** the two constant words of the executable the control room compares with (CODE+0x15512, 10 bytes; CODE+0x14932, 8 bytes through A4-27852) */
export interface CtlSecret { word: ArrayLike<number>; answer: ArrayLike<number> }
export interface CtlIo {
  /** a key the routine waits for (the line editor CODE+0x3E32 through CODE+0x3D8C / 0x22586) */
  key(): number;
  /** a poll of the input port where 0 means no key (CODE+0x22586 from the timed prompt CODE+0x14C20 and the closing animation CODE+0x15460) */
  poll(): number;
  /** host calls: `load` [file name's CODE offset] (returns a handle), `blit` [clip, x, y], `free` [handle], `cleanup` (CODE+0x171AC, rules10 `cleanup`),
   * `panel1e74` (CODE+0x1E74), `save` (CODE+0x339C) */
  call(name: string, args: number[]): number;
}
export interface Ctl { m: Mem; t: BcTty; s: FeText; io: CtlIo; secret: CtlSecret }
export interface CtlOpts {
  /** null controls */
  noPartyBit?: boolean; noUpcase?: boolean; timerStep?: number; xpAlways?: boolean;
}
export type CtlEnd = 'wrong' | 'timeout' | 'won';

const fe = (C: Ctl): Fe => ({ m: C.m, t: C.t, s: C.s, io: { key: () => C.io.key(), call: (n, a) => C.io.call(n, a) } });
const bc = (C: Ctl): Bc => ({ m: C.m, t: C.t, s: C.s, io: { key: () => C.io.key(), poll: () => C.io.poll(), call: (n, a) => C.io.call(n, a) } });
/** a string in memory (the str.dat block's tables point into A4-3794) or in the code hunk */
function strAt(C: Ctl, p: number): number[] {
  if (p >= CODE_BASE && p < CODE_BASE + 0x2593c) return Array.from(C.s.code(p) ?? []);
  const out: number[] = [];
  for (let q = p; ; q++) { const b = C.m.r8(q); if (b === 0) break; out.push(b); }
  return out;
}
const tbl = (C: Ctl, d: number, i: number) => strAt(C, C.m.r32(A(d) + 4 * i));
const putsPea = (C: Ctl, site: number) => C.t.puts(C.s.pea(site));
/** CODE+0x2203C: a clip of a loaded picture at (x, y), clamped to the pixel window (driver command 0x13) */
function blit(C: Ctl, clip: number, x: number, y: number) {
  C.io.call('blit', [clip & 0xffff, Math.max(0, Math.min(319, s16(x))), Math.max(0, Math.min(191, s16(y)))]);
}
/** CODE+0x43A8: the frame's joints on rows 16 and 18 */
function joints(C: Ctl) {
  const { m, t } = C;
  t.pen(m.r8(A(-31313)));
  t.gotoxy(0, 0x12); t.putc(0x0b); t.gotoxy(0x27, 0x12); t.putc(0x0b);
  t.gotoxy(0x0c, 0x10); t.putc(5); t.gotoxy(0x15, 0x10); t.putc(5); t.gotoxy(0x1f, 0x10); t.putc(5);
  t.pen(m.r8(A(-31314)));
}
/** CODE+0x422A: the screen box */
const screenBox = (C: Ctl) => C.t.box(1, 2, 3, 4, 5, 5, 0x0b, 0x0b);

// ---- the substitution ------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x14D42: a random permutation of the 26 letters into A4-23914 (each pick rand(1, 26) - 1 drawn again while taken). rand's overshoot (27) gives 26, one
 * past the 26 flags: the game reads the next local there, the pick itself (26, not zero), so it draws again */
export function shuffle(m: Mem) {
  const used = new Array<number>(27).fill(0); used[26] = 26;
  for (let i = 0; i < 26; i++) {
    let k: number;
    do k = (randRange(m, 1, 26) - 1) & 0xff; while (used[k]);
    used[k] = 1;
    m.w8(A(PERM) + i, k);
  }
}
/** CODE+0x14DB8: a character through the substitution (the C library's class table A4-24744: bit 0 upper case, bit 1 lower case) */
export function cipher(m: Mem, ch: number): number {
  ch &= 0xff;
  const cls = m.r8(A(-24744) + ch + 1);
  if (cls & 1) return (m.r8(A(PERM) + ((ch - 0x41) & 0xffff)) + 0x41) & 0xff;
  if (cls & 2) return (m.r8(A(PERM) + ((ch - 0x61) & 0xffff)) + 0x61) & 0xff;
  return ch;
}
/** CODE+0x14E34: a string through the substitution */
function cipherPuts(C: Ctl, s: number[]) { for (const c of s) { if (!c) break; C.t.putc(cipher(C.m, c)); } }

// ---- the timed prompt --------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x14B00: the time left at (15, 0) as minutes : seconds : tenths, the cursor put back */
function showTime(C: Ctl) {
  const { m, t } = C;
  let v = m.r32(A(TIMER)) >>> 0;
  const cx = t.win.cx & 0xff, cy = t.win.cy & 0xff;
  t.advance = 1;
  t.gotoxy(0x0f, 0); t.putc(0x20);
  const min = Math.trunc(v / 60000) & 0xffff;
  t.number(min, 2, 0x30);
  v = (v - Math.imul(min, 60000)) >>> 0;
  t.putc(0x3a);
  const sec = Math.trunc(v / 1000) & 0xffff;
  t.number(sec, 2, 0x30);
  v = (v - ((sec * 1000) & 0xffff)) >>> 0;
  t.putc(0x3a);
  t.number(Math.trunc((v & 0xffff) / 10) & 0xffff, 2, 0x30);
  t.putc(0x20);
  t.gotoxy(cx, cy);
  t.advance = 0;
}
/** CODE+0x14C12: a key from the input port, the clock shown and counted down at every poll (0 left: Enter); while none, the cursor blinks (A4-30652, 8 glyphs) */
function timedKey(C: Ctl, o: CtlOpts): number {
  const { m, t } = C;
  const saved = t.advance; t.advance = 0;
  let k: number;
  do {
    k = C.io.poll() & 0xffff;
    showTime(C);
    if ((m.r32(A(TIMER)) >>> 0) === 0) k = 0x0d;
    else m.w32(A(TIMER), (m.r32(A(TIMER)) - (o.timerStep ?? 0x4b)) >>> 0);
    if (k === 0) {
      const i = s16(m.r16(A(-30644))); m.w16(A(-30644), i + 1);
      t.putc(m.r8(A(-30652) + i));
      if (s16(m.r16(A(-30644))) === 8) m.w16(A(-30644), 0);
    }
  } while (k === 0);
  t.putc(0x20);
  t.advance = saved;
  return k;
}
/** CODE+0x14C96: a line of at most 8 characters through the timed key (Backspace / 0xF0 rub out, Esc clears, Enter ends); its length */
function timedLine(C: Ctl, buf: number[], o: CtlOpts): number {
  let n = 0, c = 0;
  do {
    c = timedKey(C, o) & 0xff;
    if ((c === 8 || c === 0xf0) && n) { C.t.backspace(1); n--; }
    else if (c >= 0x20 && c <= 0x7f && n < 8) { buf[n++] = c; C.t.putc(c); }
  } while (c !== ESC && c !== 0x0d);
  if (c === ESC) { C.t.backspace(n); n = 0; }
  buf[n] = 0;
  return n;
}
/** CODE+0x14E66: 2 when the time is out, 0 for a word not 8 long or not the wanted one (A4-23888, compared byte by byte as the C library does), 1 for the word */
function check(C: Ctl, buf: number[]): number {
  if ((C.m.r32(A(TIMER)) >>> 0) === 0) return 2;
  let n = 0; while (buf[n]) n++;
  if (n !== 8) return 0;
  for (let i = 0; ; i++) {
    const b = C.m.r8(A(WANT) + i), a = buf[i] & 0xff;
    if (a !== b) return 0;
    if (a === 0) return 1;
  }
}

// ---- the routine ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x14EA4: the control room */
export function controlRoom(C: Ctl, o: CtlOpts = {}): CtlEnd {
  const { m, t } = C;
  const F = fe(C), B = bc(C);
  selectPage(F, 0);
  m.w32(A(-16130), m.r32(A(-31044)));
  const pic = C.io.call('load', [(m.r32(A(-30674)) - CODE_BASE) >>> 0]);
  m.w32(A(-16130), m.r32(A(-31040)));
  blit(C, 0, 0x40, 0x20);
  for (let i = 0x12; i < 0x20; i++) {
    const src = m.r32(m.r32(m.r32(A(-1268)) + 48) + 4);
    m.w16(A(-1264) + 2 * i, m.r16(src + 2 * i));
  }
  clearArea(F, 0);
  t.gotoxy(3, 0x14); putsPea(C, 0x14f3e);
  t.gotoxy(3, 0x15); putsPea(C, 0x14f56);
  joints(C);
  clearArea(F, 2);
  for (let i = 0; i < 4; i++) { t.gotoxy(1, 0x11 + i); t.puts(tbl(C, -24086, i)); }
  t.gotoxy(1, 0x15);
  const buf: number[] = new Array<number>(21).fill(0);
  let n: number;
  do n = lineInput(F, buf, 10); while (n === 0);
  if (!o.noUpcase) for (let i = 0; i < n; i++) { const c = buf[i]; buf[i] = c >= 0x61 && c <= 0x7a ? c - 32 : c; }
  while (n !== 10) buf[n++] = 0x20;
  buf[10] = 0;
  let have = 0;
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) {
    if (m.r8(charPtr(m, i) + 129) & 0x20) have++;
    if (have) break;
  }
  if (o.noPartyBit) have = 1;
  const w = C.secret.word;
  let same = true;
  for (let i = 0; i <= 10; i++) { const b = i < w.length ? w[i] & 0xff : 0; if ((buf[i] & 0xff) !== b) { same = false; break; } if (b === 0) break; }
  let end: CtlEnd;
  if (!same || !have) {
    t.gotoxy(0x0f, 0x16); putsPea(C, 0x15482);
    m.w8(A(-31216), 0); m.w8(A(-31217), 0);
    mapCross(m, { calls: [], key: () => C.io.key(), onCall: (nm, a) => { C.io.call(nm, a); } } as MlIo);
    m.w8(A(-31056), 7);
    C.io.call('cleanup', []);
    selectPage(F, 0);
    if (m.r8(A(-31154)) === 1) C.io.call('panel1e74', []);
    end = 'wrong';
  } else {
    clearArea(F, 2);
    t.gotoxy(5, 0x12); putsPea(C, 0x15094);
    t.gotoxy(5, 0x13); putsPea(C, 0x150ac);
    t.gotoxy(2, 0x15); putsPea(C, 0x150ce);
    t.gotoxy(2, 0x16); putsPea(C, 0x150e6);
    clearArea(F, 4);
    t.pen(m.r8(A(-31312))); screenBox(C); t.pen(m.r8(A(-31314)));
    for (let i = 0; i < 14; i++) { t.gotoxy(1, i + 2); t.puts(tbl(C, -24070, i)); }
    shuffle(m);
    for (let i = 0; i < 4; i++) { t.gotoxy(1, 0x11 + i); cipherPuts(C, tbl(C, -24014, i)); }
    t.gotoxy(1, 0x16); putsPea(C, 0x151a8);
    m.r32(A(-27852));
    for (let i = 0; i < 8; i++) m.w8(A(WANT) + i, cipher(m, C.secret.answer[i] ?? 0));
    m.w8(A(WANT) + 8, 0);
    m.w32(A(TIMER), 0xdbba0);
    const tb: number[] = new Array<number>(21).fill(0);
    let r: number;
    for (;;) {
      t.clear(0x1c, 0x16, 0x26, 0x16); t.gotoxy(0x1c, 0x16);
      r = timedLine(C, tb, o);
      if (r === 0 && (m.r32(A(TIMER)) >>> 0) !== 0) continue;
      r = check(C, tb);
      if (r !== 0) break;
    }
    if (r === 2) { m.w8(A(ABORT), 3); end = 'timeout'; }
    else {
      selectPage(F, 1);
      let sum = 0;
      for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) {
        const ch = charPtr(m, i);
        if (!(m.r8(ch + 129) & 8) || o.xpAlways) { m.w8(ch + 129, m.r8(ch + 129) | 8); m.w32(ch + 98, (m.r32(ch + 98) + 0x2faf080) >>> 0); }
        sum = (sum + m.r32(ch + 98)) >>> 0;
      }
      t.pen(m.r8(A(-31312))); screenBox(C); t.pen(m.r8(A(-31314)));
      clearArea(F, 3);
      for (let i = 0; i < 11; i++) { t.gotoxy(0x0f, i + 1); t.puts(tbl(C, -23998, i)); }
      for (let i = 0; i < 10; i++) { t.gotoxy(1, i + 0x0d); t.puts(tbl(C, -23954, i)); }
      t.gotoxy(0x0d, 0x0d); t.number(m.r16(A(-31088)), 1, 0x20);
      t.gotoxy(0x19, 0x0d); t.number(m.r16(A(-31086)), 1, 0x20);
      t.gotoxy(0x15, 0x0e); t.number(sum, 1, 0x20);
      const win = winOpen(B, 1, 1, 0x0d, 0x0c);
      winSelect(B, win);
      t.pen(m.r8(A(-31313)));
      t.box(0x10, 0x11, 0x12, 0x13, 0x0e, 0x0f, 0x14, 0x15);
      winClose(B, win);
      copyPage(F, 1, 0);
      selectPage(F, 0);
      let i = 0;
      do {
        const x = 0x11, y = i ? 0x2c : 0x0c;
        blit(C, i++, x, y);
        if (i === 12) i = 0;
      } while ((C.io.poll() & 0xffff) === 0);
      C.io.call('save', []);
      m.w8(A(ABORT), 2);
      end = 'won';
    }
  }
  C.io.call('free', [pic]);
  m.w32(A(TIMER), 0);
  return end;
}

// ---- the map loader -------------------------------------------------------------------------------------------------------------------------------------------------------------
export interface GotoIo {
  /** host calls: `anim` [a, b, c] (CODE+0x3266, driver command 0x17), `view` [n] (CODE+0x5080), `msg` [CODE offset] (CODE+0x54F2), `free` [handle] / `load` [file
   * name's CODE offset] (CODE+0x21FDE / 0x21F9E; `load` returns the handle), `evrec` (CODE+0x92F2), `frame` / `status` / `lines` / `panel0` / `panel1` (the explore
   * screen CODE+0x60F4 / 0x560A / 0x6150 / 0x5D54 / 0x5E28), `draw3d` [outdoor] (CODE+0x2ECE indoor, 0x18870 overland) */
  call(name: string, args: number[]): number;
}
export interface GotoOpts { /** null controls */ overlandTypes?: number[]; noScreenSets?: boolean }
const IMAGES = [-31246, -31250, -31254, -31238, -31262, -31266, -31258];
/** CODE+0x158A: release the area's images (the seven handles) */
function releaseImages(m: Mem, io: GotoIo) {
  for (const d of IMAGES) { const h = m.r32(A(d)); if (h) io.call('free', [h]); }
  for (const d of [-31246, -31250, -31254, -31266, -31238, -31262, -31258]) m.w32(A(d), 0);
  m.w8(A(-31207), 0);
}
const load = (m: Mem, io: GotoIo, d: number) => io.call('load', [(m.r32(A(d)) - CODE_BASE) >>> 0]) >>> 0;
/** the files of each area type (CODE+0x1786 / 0x17C2 / 0x17FE / 0x1838: [file name pointer, handle]); types 1 and 5 share, 3, 4 and 6 share */
const AREA_FILES: [number, number][][] = [
  [[-30746, -31238], [-30758, -31266], [-30750, -31258], [-30754, -31262]],
  [[-30730, -31238], [-30742, -31266], [-30734, -31258], [-30738, -31262]],
  [[-30714, -31238], [-30726, -31266], [-30718, -31258], [-30722, -31262]],
  [[-30710, -31254], [-30706, -31250], [-30702, -31246], [-30698, -31258], [-30694, -31266]],
];
const AREA_CASE = [0, 1, 2, 3, 3, 2, 3];
/** CODE+0x173C: the area's images by type */
function loadAreaImages(m: Mem, io: GotoIo, t: number) {
  if (!m.r8(A(-31202)) && m.r32(A(-31242))) { io.call('free', [m.r32(A(-31242))]); m.w32(A(-31242), 0); m.w8(A(-30304), 0xff); }
  m.w16(A(-31046), !m.r8(A(-31202)) && m.r8(A(-31314)) === 0x0f ? 1 : 2);
  if (t < 7) for (const [name, h] of AREA_FILES[AREA_CASE[t]]) m.w32(A(h), load(m, io, name));
  m.w16(A(-31046), 2);
  m.w8(A(-31207), 0);
}
/** CODE+0x163C: the overland image of the screen's graphics set (A4-30304: the attrib byte +4's low nibble, screens 41..44 the table A4-30303); sets 9 / 11 / 12 / 10
 * have one more file (A4-30690 / -30678 / -30682 / -30686); kept when the set did not change */
function overlandImage(m: Mem, io: GotoIo, o: GotoOpts): number {
  let set = m.r8(A(-22038)) & 0x0f;
  if (m.r8(A(-30304)) === set && m.r32(A(-31242))) return m.r32(A(-31242));
  if (m.r32(A(-31242))) { io.call('free', [m.r32(A(-31242))]); m.w32(A(-31242), 0); }
  const sc = m.r8(A(-31218));
  if (sc >= 0x29 && sc <= 0x2c && !o.noScreenSets) set = m.r8(A(-30303) + sc - 0x29);
  const name = set === 9 ? -30690 : set === 11 ? -30678 : set === 12 ? -30682 : set === 10 ? -30686 : 0;
  const nameP = name ? m.r32(A(name)) : 0;
  m.w8(A(-30304), set);
  return nameP ? io.call('load', [(nameP - CODE_BASE) >>> 0]) >>> 0 : 0;
}
/** CODE+0x923E: the screen's 64-byte attrib record into A4-22042 from the resident attrib.dat (A4-31222; the game reads the file when it is not resident: not ported) */
export function attribCopy(m: Mem) {
  const src = m.r32(A(-31222));
  if (!src) throw new Error('attrib.dat not resident (the game reads it from disk: not ported)');
  const p = (src + s16(m.r8(A(-31218)) << 6)) >>> 0;
  for (let i = 0; i < 64; i++) m.w8(A(-22042) + i, m.r8(p + i));
}
/** CODE+0x1B2A: the map loader */
export function mapLoader(m: Mem, io: GotoIo, screen: number, x: number, y: number, o: GotoOpts = {}) {
  screen &= 0xff; x &= 0xff; y &= 0xff;
  let over = 0, wasOver = 0, msg = 0, change = 0;
  const old = m.r8(A(-31203));
  const t = areaType(m, screen);
  io.call('anim', [0xffff, 0, 0]); m.w32(A(-31230), 0);   // CODE+0x3266(-1, 0, 0): driver command 0x17, then the animation pointer cleared
  if ((o.overlandTypes ?? [3, 4, 6]).includes(t)) { over = 1; if (m.r8(A(-31202)) === 1) wasOver++; else change++; }
  if (!over && t !== old) change++;
  if (change) msg++;
  else if (m.r8(A(-31207))) io.call('view', [1]);
  if (m.r8(A(-31218)) !== screen) {
    msg++;
    m.w8(A(-31202), over); m.w8(A(-31218), screen);
    if (msg) io.call('msg', [0x1cfa]);
    if (change) {
      releaseImages(m, io);
      if (m.r8(A(-31314)) === 0x0f && !m.r8(A(-31202))) m.w16(A(-31046), 1);
      loadAreaImages(m, io, t);
    }
    attribCopy(m);
    if (over === 1) { m.w16(A(-31046), 2); m.w32(A(-31242), overlandImage(m, io, o)); m.w16(A(-31200), 0xffff); }
    m.w8(A(-31203), t);
    io.call('evrec', []);
    m.w16(A(-31060), 0xffff); m.w16(A(-31046), 2);
    loadPages(m);
  }
  void wasOver;
  if (x === 0xff) { const e = m.r8(A(-22028)); m.w8(A(-31217), e & 0x0f); m.w8(A(-31216), e >> 4); }
  else { m.w8(A(-31217), x); m.w8(A(-31216), y); }
  io.call('frame', []);
  io.call('status', []); m.w8(A(-31205), 0);
  io.call('lines', []);
  viewCells(m);
  darkView(m);
  if (!m.r8(A(-31201))) io.call('draw3d', [m.r8(A(-31202)) ? 1 : 0]);
  const panel = m.r8(A(-31154)) === 1 ? 1 : 0;
  io.call(panel ? 'panel1' : 'panel0', []);
  if (m.r8(A(-31154)) !== panel) { m.w8(A(-31205), 0); m.w8(A(-31154), panel); }
  m.w8(A(-31056), 0); m.w8(A(-31058), 1); m.w16(A(-31046), 2);
}

/** rand(lo, hi) as rules.ts has it (CODE+0x22BC6) */
import { randRange } from './rules.ts';
