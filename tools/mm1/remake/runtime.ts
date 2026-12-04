/**
 * MM1 run-time code execution (`mm1-x86-runtime`, docs/mm1/remake-plan.md round 2): the engine runs the game's own bytes - the loaded `.OVR`
 * special-cell handlers and the MM.EXE screens they lead to (shops, temple, tavern, training, food, statues, the inn, the chest) - with the
 * 8086 interpreter `x86.ts` in image-fetch mode over the engine image (`Mm1Mem`: MM.EXE + the overlay the engine loaded). Nothing is committed:
 * every instruction comes from the user's files at run time.
 *
 * Evidence: the interpreter is the one every overlay / town / chest vector replays through, and its image-fetch mode is checked on all of them
 * (`__tests__/runtime.test.ts`); the `rtcell` / `rtinn` units record whole runs under Unicorn **with this file's stub set** (text at the `puts`
 * level, so `ptext` / `ph2` / `cout` / `pdec` and the cursor bookkeeping run for real) and the same test replays them strictly.
 * What stays outside: screen drawing, sound, timing, the keyboard and the file layer, which the leaves below replace.
 *
 * Leaves return at once (logged); `wait_` reads the key script and throws `NeedKey` when it is exhausted (the engine keeps a snapshot and
 * replays the run with the longer script, as round 1 does for the greeting and the battle); terminals stop the run where the engine takes over
 * with its own verified ports (movement, the encounter, a screen change) or where the run leaves code the engine models (the inn exit).
 */
import { X86, X86Unsupported, type StubDef } from '../x86.ts';
import { imageFetch } from '../ovr.ts';
import type { Mm1Mem } from './image.ts';
import { ROSTER, ROSTER_SIZE } from './image.ts';
import type { Call } from '../rules.ts';

/** run-time entry points and terminals (CODE offsets) */
export const RT = {
  /** `stclr` 0x11D3, the tail of `draw`: special cell (bit 7 of DS:3C10) -> `special` -> `call [DS:0x134]` (the overlay dispatcher); else the
   *  wandering-encounter flag DS:3C18 -> `encountr`; else `wait1` */
  STCLR: 0x11d3,
  /** the dark-view branch of `draw` (0x11F8: "too dark" text, then `stclr`) */
  DARK: 0x11f8,
  /** `wait1` 0x4CD6 after its `chkall`: the main loop's key wait (the run is over; the engine is exploring again) */
  IDLE: 0x4cd9,
  /** `inwait` 0x4CDC: the main loop's command dispatch with AL = a key a handler read (movement keys are applied by the engine) */
  INWAIT: 0x4cdc,
  /** `draw` 0xF45: the view is redrawn and `stclr` runs again (the engine's `arrive`) */
  DRAW: 0xf45,
  /** `loadnext` 0x509D: AL / BL / BP screen key, the arrival square already in DS:3C38/3C39 */
  LOADNEXT: 0x509d,
  /** `encounter` 0x2F87 (after `encountr`'s texts): the engine runs the verified group builder + greeting */
  ENCOUNTER: 0x2f87,
  /** `alldead` 0x6555 */
  ALLDEAD: 0x6555,
  /** inn exit 0x64A0 (after the party copies, facing and square are set): AL / BX screen key, area class 1 -> `loadmaze` */
  INNEXIT: 0x64a0,
  /** main-menu choices the engine does not model: character creation 0x530C, view all 0x5CC6 */
  CREATE: 0x530c, VIEWALL: 0x5cc6,
  /** the inn `town` 0x6036 (AL = town digit '1'..'5'), the main menu `gostart` body 0x5202 */
  TOWN: 0x6036, GOSTART: 0x5202,
  /** the chest flow `search` 0x3740 (after `searchit`), the bare trap 0x3749 (a door trap) */
  SEARCH: 0x3740, TRAP: 0x3749,
} as const;
const TERMINALS = [RT.IDLE, RT.INWAIT, RT.DRAW, RT.LOADNEXT, RT.ENCOUNTER, RT.ALLDEAD, RT.INNEXIT, RT.CREATE, RT.VIEWALL];

export class NeedKey extends Error { constructor() { super('needs a key'); } }

export interface RtText { text: string; row: number; col: number; inverse: boolean }
export interface RtOut {
  /** terminal reached, 'return' (the entry routine returned: back to the main loop), 'key' (the key script ran out), 'unmodelled' */
  stop: number | 'return' | 'key' | 'unmodelled';
  why?: string;
  ax: number; bx: number; bp: number;
  texts: RtText[];
  calls: Call[];
  /** ROSTER.DTA as the run left it (`writrost_`) */
  roster: Uint8Array;
  keysUsed: number;
  /** the return address of the last `wait_` call (where the game is waiting when stop = 'key') */
  waitAt: number;
}

/** the text-cursor rule of `puts` CODE+0xBCC (code-read): column DS:0x10F / row DS:0x111 (words); a column past 39 is pulled back to 39 on
 *  the row above; each character advances the column, wrapping at 40; 0x0D starts a new row; bit 7 of a character is inverse video */
export function putsModel(m: { r8(a: number): number; r16(a: number): number; w16(a: number, v: number): void }, out?: RtText[]): void {
  let x = m.r16(0x10f), y = m.r16(0x111);
  if (x >= 0x28) { x = 0x27; y = (y - 1) & 0xffff; }
  let p = m.r16(0x3bd4), s = '', inv = false;
  const row = y, col = x;
  for (let n = 0; n < 4096; n++) {
    const c = m.r8(p & 0xffff); p++;
    if (c === 0) break;
    if (c === 0x0d) { s += '\n'; x = 0; y = (y + 1) & 0xffff; continue; }
    if (c & 0x80) inv = true;
    const ch = c & 0x7f;
    s += ch >= 0x20 && ch < 0x7f ? String.fromCharCode(ch) : '?';
    x++;
    if (x >= 0x28) { x = 0; y = (y + 1) & 0xffff; }
  }
  m.w16(0x10f, x); m.w16(0x111, y);
  out?.push({ text: s, row, col, inverse: inv });
}

/** UI / sound / timing leaves (CODE offsets): drawn screens, the party line, pictures, delays. They return at once; the ones with a data-side
 *  effect the following code reads are modelled (home, outline). Union of the overlay and town harness leaves plus the inn's screen helpers. */
export const LEAVES: Record<number, string> = {
  0x1ab3: 'noises', 0x1ad6: 'dosound', 0xdc19: 'treaspix', 0xdc16: 'loadcas', 0xdc1c: 'monstpix', 0x43a8: 'clrbtm2', 0x4361: 'clrall7',
  0x43fd: 'setgraph', 0x4118: 'pnames', 0x43ba: 'clrtext4', 0x439b: 'clr13to19', 0x8377: 'delayt', 0x4384: 'clr40', 0x661: 'machdelay',
  0x6cfd: 'btmview', 0x83f0: 'namestxt', 0x835f: 'pall', 0x43c7: 'clr2024', 0x2461: 'delay', 0x837a: 'dl1', 0xc5ad: 'puttoscr',
  0x246b: 'clear7', 0x128c: 'getshape', 0x42ca: 'clrp2', 0x4200: 'pcomand', 0x418f: 'pnames2', 0x380: 'clearkey', 0x5c98: 'escbtm',
  0x6a6c: 'notparty', 0xdbe8: 'settext', 0x74b6: 'backview', 0x120d: 'scrn',
};

export interface RtOpts {
  keys: number[];
  regs?: Partial<Record<'ax' | 'bx' | 'cx' | 'dx' | 'si' | 'di' | 'bp', number>>;
  roster: Uint8Array;
  /** `mykbhit` polls answered "no key" before it reports one (the harness default: 1) */
  kbk?: number;
  maxSteps?: number;
}

/** the engine's stub set over `m` (exported for the replay test, which runs the same set on strict memory) */
export function rtStubs(o: RtOpts, texts: RtText[], roster: Uint8Array, used: { n: number; at?: number }): Map<number, StubDef> {
  const s = new Map<number, StubDef>();
  for (const [a, n] of Object.entries(LEAVES)) s.set(Number(a), { name: n, args: n === 'noises' || n === 'treaspix' || n === 'monstpix' || n === 'delay' || n === 'dl1'
    ? (x: X86) => [n === 'noises' ? x.ax & 255 : x.bx] : undefined });
  s.set(0x43e6, { name: 'home', fn: x => { x.mem.w8(0x3bdc, 0); x.mem.w8(0x3bdd, 0); } });
  // outline 0x445E: home, the frame, and `push [3BB9] ... pop [3BDD]` (the word at 3BB9 ends in 3BDD/3BDE)
  s.set(0x445e, { name: 'outline', fn: x => { x.mem.w8(0x3bdc, 0); x.mem.w8(0x3bdd, 0); x.mem.w16(0x3bdd, x.mem.r16(0x3bb9)); } });
  s.set(0xbcc, { name: 'puts', args: x => [x.mem.r16(0x3bd4), x.mem.r16(0x10f), x.mem.r16(0x111)], fn: x => putsModel(x.mem, texts) });
  s.set(0x4582, {
    name: 'wait_',
    args: x => { used.at = x.r16(x.sp); if (used.n >= o.keys.length) throw new NeedKey(); return [o.keys[used.n++]]; },
    fn: x => { x.ax = (x.ax & 0xff00) | (x.calls[x.calls.length - 1][1][0] & 0xff); },
  });
  let kn = 0;
  const kbk = o.kbk ?? 1;
  s.set(0x306, { name: 'mykbhit', args: () => [++kn <= kbk ? 0 : 0xff], fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; } });
  // file layer: ROSTER.DTA in and out of the roster buffer DS:0x3CFA (the same bytes the maze record overlays)
  s.set(0x188, { name: 'readrost', fn: x => { for (let i = 0; i < ROSTER_SIZE; i++) x.mem.w8(ROSTER + i, roster[i]); } });
  s.set(0x1ba, { name: 'writrost', fn: x => { for (let i = 0; i < ROSTER_SIZE; i++) roster[i] = x.mem.r8(ROSTER + i); } });
  return s;
}

/** the inn's roster key wait (return address of `call wait_` at 0x6273): the game takes Ctrl+letter (1..n) there to add / drop a member */
export const INN_WAIT = 0x6276;

/** run the game's code from `entry` on the engine image `m` (mutated in place) until a terminal, a return, or the key script runs out */
export function rtRun(m: Mm1Mem, entry: number, o: RtOpts): RtOut {
  const texts: RtText[] = [];
  const roster = o.roster.slice();
  const used: { n: number; at?: number } = { n: 0 };
  const x = new X86({ mem: m, fetch: imageFetch(a => m.cs[a]), stubs: rtStubs(o, texts, roster, used), stops: TERMINALS });
  if (o.regs) for (const [k, v] of Object.entries(o.regs)) (x as unknown as Record<string, number>)[k] = (v ?? 0) & 0xffff;
  const res = (stop: RtOut['stop'], why?: string): RtOut => ({ stop, why, ax: x.ax, bx: x.bx, bp: x.bp, texts, calls: x.calls, roster, keysUsed: used.n, waitAt: used.at ?? -1 });
  try {
    x.run(entry, o.maxSteps ?? 5_000_000);
  } catch (e) {
    if (e instanceof NeedKey) return res('key');
    if (e instanceof X86Unsupported) return res('unmodelled', e.message);
    if (e instanceof Error && /step limit|divide/.test(e.message)) return res('unmodelled', e.message);
    throw e;
  }
  return res(x.stop >= 0 ? x.stop : 'return');
}
