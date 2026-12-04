/**
 * Helpers for the 68000-interpreter vectors (rules17.py `pic*` and later units). The town services' screens (game-rules 24): every service of event opcode 0x0E run WHOLE in the oracle with nothing quiet but the operating system
 * (`rules_oracle/rules17.py`, units `pic*`), the text layer drawing into a two-page cell picture, over a synthetic screen and a synthetic str.dat (both LCGs over
 * the vector's seed). Here the same routines run on the remake's 68000 interpreter (`m68k.ts`) over the user's executable with the same host stubs (`cpu.ts`):
 * it must read only what the game read (strict memory), write the same bytes, consume the same keys and typed numbers, log the same host calls and show the same
 * picture at every key wait and at the end on both pages. Null controls: a changed key, a flipped flag in the interpreter, a picture without its pen changes.
 * Needs the user's `mm2` (the code is never in the repository); without it the file skips.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { Machine, GfxPages, loadImage, type Image } from '../cpu.ts';
import type { Cell } from '../../mm-classic/mm2/textscreen.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
export const have = existsSync(EXE);
export const img: Image | null = have ? loadImage(new Uint8Array(readFileSync(EXE))) : null;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const PIC_ENTRY: Record<string, number> = {
  picinn: 0x1a132, pictrain: 0x20988, pictemple: 0x1e2a6, picguild: 0x1e3e6, picshop: 0x1c54a,
  pictavern: 0x1d208, pictele: 0xd576, picfight: 0xd634, picportal: 0xd6a4, picitem: 0xd89c, picxp1: 0x1445a, picxp2: 0x1456e, picgems: 0x145e2,
  pichp: 0x146e4, picera: 0x1480a, picskill: 0xa62c, picarena: 0x9d76, picjoke: 0x18204, picctl: 0x1493c, picwell: 0xdf04, picquest: 0x1980a,
  // the explore commands of the main loop's dispatch (game-rules 24.3): C, D, E, M, Q / a member digit
  expopts: 0x13cce, expdismiss: 0x141f4, expexchange: 0x20f58, expmkey: 0x0223a, expsheet: 0x0907a,
  // the view redraw (game-rules 25.4, rules18.py): its clip blits with their handles (`blits`)
  view3d: 0x053a0,
  // the typed-number reader CODE+0x3EE0 run as the game's code (game-rules 27, rules19.py): alone, and inside the sheet's trade of gold / gems / food
  numline: 0x03ee0, exptrade: 0x0907a,
  // the party-dead call CODE+0x5376 -> the game-over routine CODE+0x14106 (game-rules 29.3, rules20.py)
  gameover: 0x05376,
};
/** the units whose run keeps CODE+0x3EE0 as the game's code (its key reader answers from the key script) */
export const NUM_REAL = new Set(['numline', 'exptrade']);
function* lcg(seed: number) { let x = seed >>> 0; for (;;) { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; yield x >>> 8; } }
const nx = (it: Generator<number>) => it.next().value as number;
/** rules17.py `synth_strdat` */
export function synthStrdat(seed: number, n = 0x6000): Uint8Array {
  const it = lcg((seed ^ 0x5a5a5a5a) >>> 0), out: number[] = [];
  while (out.length < n) {
    const k = (nx(it) % 30) + 1;
    for (let i = 0; i < k; i++) {
      const r = nx(it) % 16;
      const ch = r === 0 ? 0x20 : r === 1 ? 0x0a : LETTERS.charCodeAt(nx(it) % 52);
      out.push((ch - 0x1c) & 0xff);
    }
    out.push(1);
  }
  return Uint8Array.from(out.slice(0, n));
}
/** rules17.py / rules16.py `start_cells` */
export function startPages(seed: number): (Cell | null)[][][] {
  const it = lcg(seed);
  const pages = [0, 1].map(() => Array.from({ length: 24 }, () => new Array<Cell | null>(40).fill(null)));
  for (let pg = 0; pg < 2; pg++) for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) {
    if (nx(it) % 10 < 3) { const ch = LETTERS.charCodeAt(nx(it) % 52); const fg = nx(it) % 32; pages[pg][r][c] = { ch, fg, bg: 0, mode: 1 }; }
  }
  return pages;
}
/** the committed vectors keep the footprint as runs [address, hex bytes] (rules17.py `pack`) */
export function unruns(x: Record<string, number> | [number, string][]): Record<string, number> {
  if (!Array.isArray(x)) return x;
  const o: Record<string, number> = {};
  for (const [a, hex] of x) for (let i = 0; i < hex.length / 2; i++) o[String(a + i)] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return o;
}

export interface PicOpts { /** null controls */ keyDelta?: boolean; noPen?: boolean; flipZero?: boolean }
export function playPic(v: any, unit: string, o: PicOpts = {}) {
  const m = new StrictMem(unruns(v.init), unruns(v.wpre));
  const keys = [...v.keys], nums = [...v.nums], vict = [...v.vict];
  if (o.keyDelta && keys.length) keys[0] = keys[0] === 0x1b ? 0x20 : 0x1b;
  const pages = new GfxPages(startPages(v.seed));
  const pics: number[] = [], calls: [string, number[]][] = [], blits: number[][] = [];
  const str = synthStrdat(v.seed);
  const mc = new Machine(img!, m, {
    key: () => { if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
    num: () => (nums.length ? nums.shift()! : 0),
    battle: () => (vict.length ? vict.shift()! : 0),
    file: n => (/str\.dat$/i.test(n) ? str : null),
    calls, pages, numReal: NUM_REAL.has(unit),
    onKeyWait: () => pics.push(pages.digest()),
    onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); },
  });
  if (o.noPen) { const orig = pages.call.bind(pages); pages.call = (mm, name, a, t) => orig(mm, name === 'APen' ? 'none' : name, a, t); }
  if (o.flipZero) { const c = mc.cpu, s = c.step.bind(c); let n = 0; c.step = () => { s(); if (++n % 1000 === 0) c.z ^= 1; }; }
  let err: unknown = null, ret = 0;
  try { ret = mc.call(PIC_ENTRY[unit], v.arg === undefined ? [] : [v.arg]); } catch (e) { err = e; }
  return { m, calls, pics, pages, err, ret, left: keys.length, blits };
}
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function picAgrees(v: any, unit: string, o: PicOpts = {}): string | null {
  const r = playPic(v, unit, o);
  if (r.err) return String(r.err);
  if (r.left) return `${r.left} keys left`;
  if (!same(r.m.changes(), unruns(v.fin))) return 'writes';
  if (!same(r.calls, v.calls)) return 'calls';
  if (v.blits && !same(r.blits, v.blits)) return 'blits';
  if (!same(r.pics, v.pics)) return 'pictures at the key waits';
  if (!same(r.pages.rows(0), v.rows) || !same(r.pages.rows(1), v.rows1)) return 'final pictures';
  if ((r.ret & 0xffff) !== (v.ret & 0xffff)) return 'return value';
  return null;
}

