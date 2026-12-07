/**
 * The game's own screen routines run at run time on the remake's 68000 interpreter (`../cpu.ts`, game-rules 24): a routine of the user's executable runs on a copy
 * of the engine's memory with the answers the engine has (keys, typed numbers) and its drawing is recorded as an operation list (`GfxOp[]`) the view replays over
 * its own text screen. The state the engine keeps is the ported rules' (harness-equal to these routines); the copy is only for the picture.
 */
import { Machine, GfxPages, setupScreen, loadImage, CODE_BASE, STACK_TOP, type GfxOp, type Image } from '../cpu';
import { g } from '../rules-mem';
import { NUM_KEY_RET, typedNumber } from '../numline';
import { DATA_BASE, WIN, MON_BASE, MON_LEN, EVF_BASE, GLOBE_BASE, RES_BASE, RES_LEN, ATT_BASE, OS_BASE, OS_LEN, XIT_BASE, type FlatMem } from './image';

/** the addresses the engine's memory holds (FlatMem's regions); the interpreter keeps anything else as zero scratch */
export function engineInMem(m: FlatMem): (a: number) => boolean {
  return a => (a >= DATA_BASE && a < DATA_BASE + WIN) || (a >= MON_BASE && a < MON_BASE + MON_LEN) || (a >= EVF_BASE && a < EVF_BASE + m.evf.length)
    || (a >= GLOBE_BASE && a < GLOBE_BASE + m.glb.length) || (a >= RES_BASE && a < RES_BASE + Math.min(RES_LEN, m.res.length)) || (a >= ATT_BASE && a < ATT_BASE + m.att.length)
    || (a >= OS_BASE && a < OS_BASE + Math.min(OS_LEN, m.os.length)) || (a >= XIT_BASE && a < XIT_BASE + m.xit.length);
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
  /** the typed-number reader CODE+0x3EE0 runs as the game's code (game-rules 27): its key reader takes the answers (digits, Backspace, Esc, Enter) */
  numReal?: boolean;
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
  /** at a key stop: the CODE offset the key reader returns to (CODE+0x3F02 = inside the typed-number reader) */
  waitAt?: number;
  /** at a key stop: the return addresses (CODE offsets) of the calls above the key reader's, innermost first (the stack's longwords just after a JSR / BSR) */
  waitUp?: number[];
  /** at a key stop inside the typed-number reader: the keys it took so far and its maxlen (the routine's own, at 8(A5)) */
  line?: { keys: number[]; max: number };
  /** at 'done': the routine's return value (D0) */
  ret?: number;
}

/** a JSR / BSR ends just before `ret` (JSR abs.l 0x4EB9 + 4, JSR d16(PC) 0x4EBA / d16(An) 0x4EA8-F + 2, JSR (An) 0x4E90-7, BSR.W 0x6100 + 2, BSR.S 0x61xx) */
function isCallReturn(b: { r16(a: number): number }, ret: number): boolean {
  const w6 = b.r16(ret - 6), w4 = b.r16(ret - 4), w2 = b.r16(ret - 2);
  return w6 === 0x4eb9 || w4 === 0x4eba || (w4 & 0xfff8) === 0x4ea8 || w4 === 0x6100 || (w2 & 0xfff8) === 0x4e90 || ((w2 & 0xff00) === 0x6100 && (w2 & 0xff) !== 0);
}
/** the calls above the key reader's at a key wait (the sheet's waits are told apart by them; moved here from sheet-wait.ts's replay, inventory R9) */
function callsAbove(b: { r16(a: number): number; r32(a: number): number }, sp: number, codeLen: number): number[] {
  const up: number[] = [], CB = 0x100000;
  for (let a = sp + 4; a < STACK_TOP - 4 && up.length < 6; a += 2) {
    const r = b.r32(a) - CB;
    if (r > 2 && r < codeLen && isCallReturn(b, CB + r)) { up.push(r); a += 2; }
  }
  return up;
}

/** a typed line as the engine's ported routines read it (a decimal number) */
const lineNumber = (l: number[]) => { const v = parseInt(String.fromCharCode(...l).trim(), 10); return Number.isFinite(v) ? v & 0xffff : 0; };

/**
 * Run CODE+`entry` (16-bit arguments `args`) on `mem` (a copy: it is changed) with `answers`, recording the drawing. The text layer starts from the start-up's two
 * windows (rules17's set-up, `setupScreen`) when the memory has none. `strdat`: the user's str.dat (the services' text blocks).
 */
export function runPicture(exe: Uint8Array, mem: FlatMem, entry: number, args: (number | [number, number])[], answers: (number | number[])[], strdat?: Uint8Array, max = 40_000_000, o: PicOpts = {}): PicRun {
  const pages = new GfxPages(); pages.log = [];
  let i = 0, lineFrom = -1, waitAt: number | undefined, waitUp: number[] | undefined, line: PicRun['line'];
  const calls: [string, number[]][] = [], blits: Blit[] = [];
  const mc: Machine = new Machine(imageOf(exe), mem, {
    key: () => {
      // where the key reader returns to: inside CODE+0x3EE0 the keys since the reader's first read are its line so far (an Enter or Esc it took ends the line)
      const c = mc.cpu, at = c.bus.r32(c.a[7]) - CODE_BASE;
      if (at !== NUM_KEY_RET) lineFrom = -1; else if (lineFrom < 0) lineFrom = i;
      const a = answers[i];
      if (typeof a !== 'number') {
        waitAt = at; waitUp = callsAbove(c.bus, c.a[7], imageOf(exe).code.length);
        if (lineFrom >= 0) line = { keys: answers.slice(lineFrom, i) as number[], max: c.bus.r16(c.a[5] + 8) };
        throw new StopRun('key');
      }
      i++;
      if (at === NUM_KEY_RET && ((a & 0xffff) === 0x0d || (a & 0xffff) === 0x1b)) lineFrom = -1;
      return a & 0xffff;
    },
    num: () => { const a = answers[i]; if (!Array.isArray(a)) throw new StopRun('line'); i++; return lineNumber(a); },
    battle: () => { throw new StopRun('battle'); },
    file: n => (/str\.dat$/i.test(n) ? strdat ?? null : null),
    calls, pages: null,
    ...(o.numReal ? { numReal: true } : {}),
    ...(o.onCall ? { onCall: o.onCall } : {}),
    ...(o.blits ? { onBlit: (h: number, c: number, x: number, y: number) => { blits.push([h, c, x, y]); } } : {}),
  }, engineInMem(mem));
  if (mem.r32(g(-31302)) === 0) setupScreen(mc);
  mc.h.pages = pages;
  let stop: PicRun['stop'] = 'done', error: string | undefined, ret: number | undefined;
  try { ret = mc.call(entry, args, max); }
  catch (e) {
    if (e instanceof StopRun) stop = e.why as PicRun['stop'];
    else { stop = 'error'; error = String(e); }
  }
  return { ops: pages.log!, stop, calls, used: i, ...(error ? { error } : {}), ...(o.blits ? { blits } : {}), ...(stop === 'key' && waitAt !== undefined ? { waitAt, waitUp } : {}), ...(line ? { line } : {}), ...(stop === 'done' && ret !== undefined ? { ret } : {}) };
}

/**
 * The typed-number reader CODE+0x3EE0(maxlen) run alone as the game's code (game-rules 27, harness `numline`) on a copy of `mem` with the raw keys typed so far
 * (digits, Backspace 0x08, Esc, Enter): done = Enter or Esc ended it (`value` its return value, `used` the keys it took); otherwise it waits for a key with
 * `text` held. Test oracle only since 2026-12-08: the engine reads typed numbers with the port `numline.ts` `typedRead` (inventory R2).
 */
export function typedRead(exe: Uint8Array, mem: FlatMem, maxlen: number, keys: number[]): { done: boolean; value: number; used: number; text: string; max: number } {
  const r = runPicture(exe, mem.clone(), 0x3ee0, [maxlen], keys, undefined, 4_000_000, { numReal: true });
  if (r.stop === 'done') return { done: true, value: (r.ret ?? 0) & 0xffff, used: r.used, text: '', max: maxlen > 5 ? 5 : maxlen };
  if (r.stop === 'key') { const l = r.line?.keys ?? []; return { done: false, value: 0, used: r.used, text: typedNumber(l, maxlen).text, max: maxlen > 5 ? 5 : maxlen }; }
  throw new Error(`typed number: the reader stopped (${r.stop}${r.error ? `: ${r.error}` : ''})`);
}

/**
 * A rules routine of the user's executable run at run time on the interpreter over the engine's own memory (not a copy: its writes are the engine's), with no
 * picture: the text layer has nothing to draw on, and any key, typed number, battle or host call it would need is an error (only routines without them are run
 * this way). Test oracle only since 2026-12-08 (`retreat` runs as the port rules16, inventory R3). Returns D0.
 */
export function runRoutine(exe: Uint8Array, mem: FlatMem, entry: number, args: (number | [number, number])[] = [], max = 2_000_000): number {
  const calls: [string, number[]][] = [];
  const no = (what: string) => () => { throw new Error(`mm2 routine CODE+0x${entry.toString(16)}: ${what}`); };
  const mc = new Machine(imageOf(exe), mem, { key: no('a key'), num: no('a typed number'), battle: no('a battle'), calls, pages: null }, engineInMem(mem));
  const r = mc.call(entry, args, max);
  if (calls.length) throw new Error(`mm2 routine CODE+0x${entry.toString(16)}: host call ${calls[0][0]}`);
  return r;
}

/** what a port hands to a routine it does not port (`runSub`): its memory, drawing, logged calls and blits, the key reader with the wait's name, and the save-under counter */
export interface SubHost {
  mem: FlatMem;
  pages: GfxPages;
  calls: [string, number[]][];
  blits: Blit[];
  /** a key (throws to stop the whole run at a wait); `ctx` names the wait */
  key(ctx: string): number;
  onCall?(name: string, args: number[]): void;
  /** the text layer's save-under handle counter, continued and handed back */
  handles: number;
  strdat?: Uint8Array;
}
/** the sheet's cast confirm (CODE+0xCCE8: Enter casts), by its key reader's return address above the shared reader (code) */
const CAST_CONFIRM = 0xcd32;
/**
 * One routine of the game a TypeScript port calls but does not port, run on the 68000 interpreter inside the port's run (inventory R1, narrowed 2026-12-08 to the
 * non-combat spell dispatcher CODE+0xCD90 called by the sheet `sheet.ts` and the M screen): on the port's memory (its writes are the port's), drawing into the port's
 * pages, its host calls logged with the port's, its key waits named 'castConfirm' (the confirm CODE+0xCCE8) or 'cast.handler' (a spell's own question). The
 * typed-number reader runs as the game's code. Returns D0.
 */
export function runSub(exe: Uint8Array, entry: number, args: number[], h: SubHost, max = 40_000_000): number {
  const mc: Machine = new Machine(imageOf(exe), h.mem, {
    key: () => {
      const c = mc.cpu, up = callsAbove(c.bus, c.a[7], imageOf(exe).code.length);
      return h.key(up.includes(CAST_CONFIRM) ? 'castConfirm' : 'cast.handler') & 0xffff;
    },
    battle: () => { throw new Error('mm2 sheet: a battle inside a spell (no explore routine reaches CODE+0x51C2, game-rules 25.1)'); },
    file: n => (/str\.dat$/i.test(n) ? h.strdat ?? null : null),
    calls: h.calls, pages: h.pages, numReal: true,
    ...(h.onCall ? { onCall: h.onCall } : {}),
    onBlit: (hd: number, c: number, x: number, y: number) => { h.blits.push([hd, c, x, y]); },
  }, engineInMem(h.mem));
  mc.handles = h.handles;
  try { return mc.call(entry, args, max) & 0xffff; }
  finally { h.handles = mc.handles; }
}
