/**
 * The game's own screen routines run at run time on the remake's 68000 interpreter (`../cpu.ts`, game-rules 24): a routine of the user's executable runs on a copy
 * of the engine's memory with the answers the engine has (keys, typed numbers) and its drawing is recorded as an operation list (`GfxOp[]`) the view replays over
 * its own text screen. The state the engine keeps is the ported rules' (harness-equal to these routines); the copy is only for the picture.
 */
import { Machine, GfxPages, setupScreen, loadImage, type GfxOp, type Image } from '../cpu';
import { g } from '../rules-mem';
import { DATA_BASE, WIN, MON_BASE, MON_LEN, EVF_BASE, GLOBE_BASE, RES_BASE, RES_LEN, ATT_BASE, OS_BASE, OS_LEN, type FlatMem } from './image';

/** the addresses the engine's memory holds (FlatMem's regions); the interpreter keeps anything else as zero scratch */
export function engineInMem(m: FlatMem): (a: number) => boolean {
  return a => (a >= DATA_BASE && a < DATA_BASE + WIN) || (a >= MON_BASE && a < MON_BASE + MON_LEN) || (a >= EVF_BASE && a < EVF_BASE + m.evf.length)
    || (a >= GLOBE_BASE && a < GLOBE_BASE + m.glb.length) || (a >= RES_BASE && a < RES_BASE + Math.min(RES_LEN, m.res.length)) || (a >= ATT_BASE && a < ATT_BASE + m.att.length)
    || (a >= OS_BASE && a < OS_BASE + Math.min(OS_LEN, m.os.length));
}

class StopRun extends Error { why: string; constructor(why: string) { super(why); this.why = why; } }

const images = new WeakMap<Uint8Array, Image>();
/** the relocated executable (built once per file) */
export function imageOf(exe: Uint8Array): Image { let i = images.get(exe); if (!i) { i = loadImage(exe); images.set(exe, i); } return i; }

/** a clip blit of a loaded picture (CODE+0x2367C): the handle (the engine's handles name the file: `0x3C0000` + the file name's CODE offset), clip, x, y */
export type Blit = [number, number, number, number];
export interface PicOpts {
  /** act on a logged host call inside the routine (on the routine's memory) */
  onCall?(name: string, args: number[]): void;
  /** collect the clip blits (`PicRun.blits`) */
  blits?: boolean;
}
export interface PicRun {
  ops: GfxOp[];
  /** why the routine stopped: a key or a typed number the answers do not hold yet, its battle, the end of the routine, or an error of the interpreter */
  stop: 'key' | 'line' | 'battle' | 'done' | 'error';
  calls: [string, number[]][];
  /** keys and typed numbers consumed */
  used: number;
  error?: string;
  blits?: Blit[];
}

/** a typed line as the engine's ported routines read it (a decimal number) */
const lineNumber = (l: number[]) => { const v = parseInt(String.fromCharCode(...l).trim(), 10); return Number.isFinite(v) ? v & 0xffff : 0; };

/**
 * Run CODE+`entry` (16-bit arguments `args`) on `mem` (a copy: it is changed) with `answers`, recording the drawing. The text layer starts from the start-up's two
 * windows (rules17's set-up, `setupScreen`) when the memory has none. `strdat`: the user's str.dat (the services' text blocks).
 */
export function runPicture(exe: Uint8Array, mem: FlatMem, entry: number, args: (number | [number, number])[], answers: (number | number[])[], strdat?: Uint8Array, max = 40_000_000, o: PicOpts = {}): PicRun {
  const pages = new GfxPages(); pages.log = [];
  let i = 0;
  const calls: [string, number[]][] = [], blits: Blit[] = [];
  const mc = new Machine(imageOf(exe), mem, {
    key: () => { const a = answers[i]; if (typeof a !== 'number') throw new StopRun('key'); i++; return a & 0xffff; },
    num: () => { const a = answers[i]; if (!Array.isArray(a)) throw new StopRun('line'); i++; return lineNumber(a); },
    battle: () => { throw new StopRun('battle'); },
    file: n => (/str\.dat$/i.test(n) ? strdat ?? null : null),
    calls, pages: null,
    ...(o.onCall ? { onCall: o.onCall } : {}),
    ...(o.blits ? { onBlit: (h: number, c: number, x: number, y: number) => { blits.push([h, c, x, y]); } } : {}),
  }, engineInMem(mem));
  if (mem.r32(g(-31302)) === 0) setupScreen(mc);
  mc.h.pages = pages;
  let stop: PicRun['stop'] = 'done', error: string | undefined;
  try { mc.call(entry, args, max); }
  catch (e) {
    if (e instanceof StopRun) stop = e.why as PicRun['stop'];
    else { stop = 'error'; error = String(e); }
  }
  return { ops: pages.log!, stop, calls, used: i, ...(error ? { error } : {}), ...(o.blits ? { blits } : {}) };
}
