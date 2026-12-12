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
 * Leaves return at once (logged); `wait_` reads the key script and throws `NeedKey` when it is exhausted (round 4: the run's CPU state is
 * returned with it and the engine continues the run there with the next key, `RtOpts.resume`); terminals stop the run where the engine takes over
 * with its own verified ports (movement, a screen change) or where the run leaves code the engine models (the inn exit).
 * Round 4: with video the encounter, the greeting and the battle run here too (`TERMINALS_V` has no `encounter`; `PHASES` / `MARKS` tell the engine
 * where the run is); `units_battle.py` records whole runs with this stub set (`rtbattle`, `rtview`).
 */
import { X86, X86Unsupported, type StubDef, type CpuState } from '../x86.ts';
import { PLANE, type Mm1Video } from './video.ts';
import { imageFetch, parseOvr, OVR_CODE, OVR_DATA } from '../ovr.ts';
import type { Mm1Mem } from './image.ts';
import { ROSTER, ROSTER_SIZE } from './image.ts';
import type { Call } from '../rules.ts';
import { framePolls, REF } from './delay-clock.ts';
import { SOUND, POLL_CLOCKS, clocksToPolls, type SoundHost, type ClipSink } from './sound.ts';
import { installScreenPorts } from '../screen-ports.ts';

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
  /** `gostart` 0x511C itself (`jmp 0x5202`): where Esc at the inn or creation, and the death screen's tail, go */
  GOSTART0: 0x511c,
  /** the chest flow `search` 0x3740 (after `searchit`), the bare trap 0x3749 (a door trap) */
  SEARCH: 0x3740, TRAP: 0x3749,
  /** round 4 (video runs): the battle won's timed pause 0xA1D5 (after the experience message: up to 0x700 `machdelay`s, then `resorlp2`). The
   *  engine stops there so the message stays on the screen until the player presses a key (a turn-based remake has no clock: **hyp**) */
  PAUSE: 0xa1d5,
  /** pass 6: the deliberate hang of `okrest`'s ageing (0x7100 `jmp $`: an aged stat reached 0); the game never leaves it */
  HANG: 0x7100,
} as const;
const TERMINALS = [RT.IDLE, RT.INWAIT, RT.DRAW, RT.LOADNEXT, RT.ENCOUNTER, RT.ALLDEAD, RT.INNEXIT, RT.CREATE, RT.VIEWALL];
/** round 3: with video memory the main menu's create and view-all screens run from the image too (they are screens, not engine terminals);
 *  round 4: so do the encounter, the greeting and the battle (`encounter` 0x2F87 -> `loadcom` -> `combat` 0x9736 -> the round driver -> `victory` /
 *  `runcomb` -> `resorlp2` -> `draw`), whose display routines draw the game's own encounter and battle screens.
 *  Round 5: `alldead` 0x6555 runs too (`mm1-remake-alldead`: its screen, the Enter wait through `mykbhit` / `mygetch`, then `gostart` -> the main menu),
 *  and the battle won's pause 0xA1D5 is no longer a stop: its 0x700 `machdelay`s are one timed frame of the shell's playback (`mm1-remake-delays`) */
export const TERMINALS_V = TERMINALS.filter(t => t !== RT.CREATE && t !== RT.VIEWALL && t !== RT.ENCOUNTER && t !== RT.ALLDEAD);
/** pass 6 (`mm1-remake-image-explore`, game-rules 13): with the screen files (`RtOpts.files`) the main loop's command dispatch `inwait`, the screen
 *  loads (`loadnext` 0x509D, the inn exit 0x64A0, through `loadmaze` 0xD35 with only its file layer `readmaze_` / `ovloader_` stubbed) run from the
 *  image too; what is left is the main loop's key wait, `draw` (the engine's arrival: it names the square) and the ageing hang */
export const TERMINALS_V6 = [RT.IDLE, RT.DRAW, RT.HANG];
/** P4 eleventh piece: the town services' entries (training, food, temple, blacksmith, tavern, a statue); with `menuStop` the run stops there and the
 *  engine continues with services.ts */
export const SERVICES = [0x1b08, 0x1df3, 0x1f2d, 0x2196, 0x2544, 0x276c];
/** round 4's video terminals (the victory pause held until a key): kept for saves made at that pause */
export const TERMINALS_V4 = [...TERMINALS.filter(t => t !== RT.CREATE && t !== RT.VIEWALL && t !== RT.ENCOUNTER), RT.PAUSE];

/** round 4: where a run is, from the last of these addresses it executed (the engine's modes while a key wait is open) */
export const PHASES: Record<number, RtPhase> = {
  0x2f87: 'greeting',      // `encounter`: the group, the greeting menu
  0x9736: 'battle',        // `combat`: set-up, the round driver
  0xa255: 'cell',          // `resorlp2`: the battle is over, `draw` follows
  0x6555: 'dead',          // round 5: `alldead`, the party's death screen (waits for Enter)
  0x5202: 'menu',          // round 5: `gostart`'s body, the main menu (after the death screen, or Esc at the inn)
  0x6036: 'inn',           // round 5: `town`, the inn (from the main menu's town digit)
  0x3740: 'chest',         // pass 6: the chest flow (`searchit` found a chest; S now runs from the image)
};
export type RtPhase = 'greeting' | 'battle' | 'cell' | 'dead' | 'menu' | 'inn' | 'chest';
/** round 4: how a battle ended (addresses the run passed): `victory` 0x9FC1, `runcomb` 0xA242; round 5: `alldead` 0x6555 (in or out of a battle) */
export const MARKS: Record<number, string> = { 0x9fc1: 'won', 0xa242: 'ran', 0x6555: 'dead',
  // pass 6: `pblanks` 0x4FBF, reached only from a refused step (a wall `stopf1` 0x4734, a closed door, the map-edge refusal 0x4FB1): the game prints its
  // message lines there and runs `stclr` again
  0x4fbf: 'blocked' };

export class NeedKey extends Error { constructor() { super('needs a key'); } }

/** round 5 (`mm1-remake-delays`): the screen as it stood at one of the game's timed delays, and how long the game holds it there */
export interface RtFrame {
  /** `machdelay` units (CODE+0x661's AX: the loop polls the keyboard AX * machine * 3/16 + 1 times; a key ends it early) */
  units: number;
  /** what called it: `delay` 0x2461 (BX * DS:0xDA4), `dl1` 0x837A / `delayt` 0x8377 (BX * DS:0x2A8A), a bare `machdelay` (the battle's 0xC219,
   *  0x3FEA, the victory pause 0xA1D5); 'slide' = a chained arrival (the engine's, see engine.ts) */
  via: string;
  /** the four EGA planes (8000 bytes each, plane-major) as they were */
  planes: Uint8Array;
  /** pass 6: the keyboard polls of the frame's `machdelay` calls on the reference machine, each call rounded on its own (delay-clock.ts `framePolls`); the
   *  playback's length is polls / polls-per-unit when present */
  polls?: number;
  /** `mm1-remake-sound-edges`: a 'sound' frame (`dosound`'s wait) that ended because the sound playing ended: the clock at which `dosound` then started its
   *  new sound (`Sound_` 0x187A entered from 0x1AFF). In the game a key during the wait ends it and the new sound is not started (0x1B06): the shell drops that sound */
  soundAt?: number;
  /** the same in ms of the step's sound stream (the engine fills it when the step's stream is made) */
  soundMs?: number;
}
/** the four planes of A000 as one copy (what the shell shows for a frame) */
export function grabPlanes(v: Mm1Video): Uint8Array {
  const out = new Uint8Array(4 * PLANE);
  for (let p = 0; p < 4; p++) out.set(v.planes[p].subarray(0, PLANE), p * PLANE);
  return out;
}

export interface RtOut {
  /** terminal reached, 'return' (the entry routine returned: back to the main loop), 'key' (the key script ran out), 'unmodelled' */
  stop: number | 'return' | 'key' | 'unmodelled';
  why?: string;
  ax: number; bx: number; bp: number;
  /** P4: every register at the stop (a stop the engine continues as TypeScript: `menuStop`) */
  regs?: { ax: number; bx: number; cx: number; dx: number; si: number; di: number; bp: number; sp: number };
  texts: RtText[];
  calls: Call[];
  /** ROSTER.DTA as the run left it (`writrost_`) */
  roster: Uint8Array;
  keysUsed: number;
  /** the return address of the last `wait_` call (where the game is waiting when stop = 'key') */
  waitAt: number;
  /** round 4 (video runs): the phase the run was in when it stopped (`PHASES`), the battle-end marks it passed in order (`MARKS`) */
  phase?: RtPhase;
  marks: string[];
  /** stop = 'key': the CPU state at the key wait and the `mykbhit` poll count, to continue the run with the next key (`RtOpts.resume`) */
  cpu?: CpuState;
  kn: number;
  /** pass 6 (`files`): the MAZEDATA screens the run loaded, in order */
  loads: number[];
  /** pass 6: what the run executed (instructions, instruction bytes, string-op iterations): the input of the arrival cost (delay-clock.ts `busClocks`) */
  cost: { steps: number; ibytes: number; repIters: number };
}

// `putsModel` and `RtText` live in ../screen.ts (the screen layer's ports log their text the same way)
export { putsModel, type RtText } from '../screen.ts';
import { putsModel, type RtText } from '../screen.ts';

/** UI / sound / timing leaves (CODE offsets): drawn screens, the party line, pictures, delays. They return at once; the ones with a data-side
 *  effect the following code reads are modelled (home, outline). Union of the overlay and town harness leaves plus the inn's screen helpers. */
export const LEAVES: Record<number, string> = {
  0x1ab3: 'noises', 0x1ad6: 'dosound', 0xdc19: 'treaspix', 0xdc16: 'loadcas', 0xdc1c: 'monstpix', 0x43a8: 'clrbtm2', 0x4361: 'clrall7',
  0x43fd: 'setgraph', 0x4118: 'pnames', 0x43ba: 'clrtext4', 0x439b: 'clr13to19', 0x8377: 'delayt', 0x4384: 'clr40', 0x661: 'machdelay',
  0x6cfd: 'btmview', 0x83f0: 'namestxt', 0x835f: 'pall', 0x43c7: 'clr2024', 0x2461: 'delay', 0x837a: 'dl1', 0xc5ad: 'puttoscr',
  0x246b: 'clear7', 0x128c: 'getshape', 0x42ca: 'clrp2', 0x4200: 'pcomand', 0x418f: 'pnames2', 0x380: 'clearkey', 0x5c98: 'escbtm',
  0x6a6c: 'notparty', 0xdbe8: 'settext', 0x74b6: 'backview', 0x120d: 'scrn',
};
// Pass 7 note (game-rules 15.5): 0x835F is not an instruction start (inside `mov word [0x3BD4], 0x2B1E` at 0x835B); `pall`'s entry is 0x833F, so
// this leaf never fires and `pall` runs from the image (its three `ptext` lines). Kept as recorded: every harness and vector used the same set.

/** round 3 (`mm1-runtime-puts`): the screen routines the engine runs for real when it has video memory (`RtOpts.video`); `puts`, `home` and
 *  `outline` too. Each is harness-verified against Unicorn with video memory mapped (`rtscreen`, units_screen.py `DRAWN`). */
export const DRAWN = new Set(['clrbtm2', 'clrall7', 'setgraph', 'pnames', 'clrtext4', 'clr13to19', 'clr40', 'namestxt', 'clr2024', 'clrp2', 'pcomand', 'pnames2',
  'escbtm', 'settext', 'scrn', 'notparty', 'btmview',
  // round 4: `puttoscr` CODE+0xC5AD (one character at a cursor through `puts`: the battle screen's rules), harness `rtbattle`
  'puttoscr']);
/** round 5 (play audit): `clear7` CODE+0x246B (clears the bottom text rows; called from the tavern 0x2560, a statue 0x27AA and 0x29F4: without it the tavern menu was printed over
 *  the party lines) and `backview` CODE+0x74B6 (the character sheet's return after a command: `viewmo`, the sheet again) run for real too; harness
 *  `rtview5` / `rtdead`. The recorded round-4 vectors replay with `set: 4`. */
export const DRAWN5 = new Set([...DRAWN, 'clear7', 'backview']);

export interface RtOpts {
  keys: number[];
  regs?: Partial<Record<'ax' | 'bx' | 'cx' | 'dx' | 'si' | 'di' | 'bp', number>>;
  roster: Uint8Array;
  /** `mykbhit` polls answered "no key" before it reports one (the harness default: 1) */
  kbk?: number;
  maxSteps?: number;
  /** round 3: run the screen routines for real on this video memory (else the round-2 stub set, which `rtcell` / `rtinn` recorded) */
  video?: Mm1Video;
  /** start at `entry` even when it is a terminal (the engine enters `inwait` with a key) */
  enter?: boolean;
  /** WALLPIX.DTA / MONPIX.DTA for `readpix_` (round 3) */
  pix?: { wallpix?: Uint8Array; monpix?: Uint8Array };
  /** round 4: continue a run that stopped at a key wait (its memory and video are the caller's `m` / `video`): the CPU state, the `mykbhit` poll
   *  count and the phase it had; `keys` are the keys from there on. Exactly the run that a replay from the start with the whole script would make. */
  resume?: { cpu: CpuState; kn: number; phase?: RtPhase; at?: 'stop' };
  /** round 5: collect a frame at each timed delay (video runs; the delay leaves still return at once, their calls are logged as before) */
  frames?: RtFrame[];
  /** round 5: stop at the victory pause as round 4 did (a save made there) */
  holdPause?: boolean;
  /** P4: stop at `alldead` 0x6555 (the engine runs the death screen as TypeScript, remake/dead.ts) */
  deadStop?: boolean;
  /** P4 eighth piece: stop at the inn `town` 0x6036 and `gostart` 0x511C (an overlay's inn cell through `retfmaze`, Esc at an inn run from the image): the
   *  engine runs the inn and the main menu as TypeScript (inn.ts, menu.ts) with the registers at the stop */
  menuStop?: boolean;
  /** the stub set with video: 5 (default, the engine's: `DRAWN5`) or 4 (rounds 3-4: `DRAWN`, what `rtscreen` / `rtbattle` / `rtview` recorded); 6 = 5's
   *  drawn set (the pass-6 runs pass `files` as well) */
  set?: 4 | 5 | 6;
  /** pass 6 (set 6): the keyboard polls the game's `wait_` makes before each key of `keys` arrives (`mykbhit` answers "no key" that many times, then
   *  "key"); missing = 0. `wait_` runs from the image in set 6, and every poll moves its counters DS:0x3C06 / 0x3C07, which reseed the RNG at the key */
  polls?: number[];
  /** pass 6: the screen files for `loadmaze`'s file layer (`readmaze_` CODE+0x142, `ovloader_` CODE+0x1C): with them the run loads screens itself
   *  and stops only at `TERMINALS_V6` */
  files?: ScreenFiles;
  /** `mm1-remake-sound` (set 6 with video): the game's sound player runs from the image (`noises`, `dosound`, `Noteoff_` are no longer leaves) with the
   *  timer interrupt delivered from this sink's clock; the speaker's port writes go to it. Time spent outside instructions (keyboard polls, delays, a
   *  disk load) advances the clock; the sound-flag waits are frames ('sound' in `dosound`, 'soundwait' before the victory tune). */
  sound?: SoundHost;
  /** `rt-port-mm1-ega-draw` / `rt-port-mm1-battle` (video runs): the screen layer's TypeScript ports stand in for their routines inside the run (screen-ports.ts:
   *  memory, video, registers and flags as the routines leave them, their instruction counts on the run's clock), so the image runs only what is not ported */
  ports?: boolean;
  /** `rt-port-mm1-battle`: also stop where `encounter` 0x2F87 begins (the engine's battle driver takes over; the image runs it when this is off) */
  encounterStop?: boolean;
  /** stop at these addresses instead of the run's usual terminals (a sub-run the engine hands back to its own driver) */
  stops?: number[];
  /** the phase the run is in at its start (a sub-run inside a battle) */
  phase0?: RtPhase;
  /** test / tooling: every stub call as [name, steps at entry, steps at exit, return address] (battle-costs-tool.ts measures the instructions between calls with it) */
  trace?: [string, number, number, number][];
}
/** MAZEDATA.DTA and the overlays by name (`SORPIGAL.OVR` ...) */
export interface ScreenFiles { maze: Uint8Array; ovr(name: string): Uint8Array | undefined }

/** `readmaze_` CODE+0x142 (code-read; the C file layer): open MAZEDATA.DTA, `lseek` to the long at DS:0x138 (`loadmaze` writes 512 x screen into its low
 *  word), read 0x200 bytes into DS:0x3CFA. Returns the screen index. */
export function readMaze(x: { mem: { r16(a: number): number; w8(a: number, v: number): void } }, maze: Uint8Array): number {
  const off = ((x.mem.r16(0x13a) << 16) | x.mem.r16(0x138)) >>> 0;
  for (let i = 0; i < 0x200; i++) x.mem.w8(0x3cfa + i, maze[off + i] ?? 0);
  return off >>> 9;
}
/** `ovloader_` CODE+0x1C (code-read; the C file layer): the name at the word above the return address (`loadmaze` pushed DS:[0x1E9 + 2 screen]),
 *  `<name>.OVR` opened and checked (magic 0xF2), code to CS:0xF48F, data to DS:0xC940, the bss zeroed, then `jmp` to the header's entry with the
 *  return address still on the stack: the overlay's own start-up code (`call` its code start, which installs DS:0x132 / 0x134) runs from the image
 *  and returns to `loadmaze`. Here the stub pushes the entry, so the interpreter's return from the stub lands there. */
export function ovLoad(x: X86, files: ScreenFiles): string {
  let p = x.r16(x.sp + 2), name = '';
  for (let i = 0; i < 16; i++) { const c = x.mem.r8(p++); if (!c) break; name += String.fromCharCode(c); }
  const fn = name.toUpperCase() + '.OVR', raw = files.ovr(fn);
  if (!raw) throw new X86Unsupported(`missing overlay ${fn}`);
  const o = parseOvr(fn, raw);
  const cs = (x.mem as unknown as { cs?: Uint8Array }).cs;
  if (!cs) throw new X86Unsupported('overlay load needs the code segment');
  cs.set(o.code, OVR_CODE);
  for (let i = 0; i < o.data.length; i++) x.mem.w8(OVR_DATA + i, o.data[i]);
  for (let i = 0; i < o.bss; i++) x.mem.w8(OVR_DATA + o.data.length + i, 0);
  x.push(o.entry);
  return fn;
}

/** code ranges whose printing is screen furniture, not a message: pnames / pnames2 / pcomand 0x4118..0x42C3, namestxt 0x83F0..0x8470, the character
 *  sheet notparty / btmview 0x67EF..0x6DEB */
const FURNITURE: [number, number][] = [[0x4118, 0x42c3], [0x83f0, 0x8470], [0x67ef, 0x6deb]];

/** a call made from inside the screen furniture (a return address on the stack in one of the ranges) */
const furniture = (x: X86): boolean => {
  for (let a = x.sp; a < 0xfe00; a += 2) { const r = x.r16(a); if (FURNITURE.some(([lo, hi]) => r >= lo && r < hi)) return true; }
  return false;
};

/** the picture leaves the engine runs for real when it has video memory and the picture files: `getshape` (a wall set -> the shape buffers),
 *  `monstpix` / `treaspix` / `loadcas` (a picture -> the back buffer). Their only file access is `readpix_`, replaced by `readPix`. */
export const PICTURES = new Set(['getshape', 'monstpix', 'treaspix', 'loadcas']);

/** `readpix_` CODE+0x231 (code-read; the C file layer): open the container (argument 0x49 -> WALLPIX.DTA via `readwall_`, 0x55 -> MONPIX.DTA via
 *  `readmon_`), read the u16 index size and the index, `lseek(fd, index[pix_], SEEK_CUR)` from the end of the index, read the entry's u16 length
 *  into DS:0xD06 (`lengthh_`) and that many bytes into DS:0x5238 (`compbuf_`); the game's `uncomp` CODE+0x14FB then runs from the image. */
export function readPix(x: X86, file: Uint8Array): void {
  const pix = x.mem.r16(0x90b8);
  const isz = file[0] | (file[1] << 8);
  const at = 2 + isz + ((file[2 + 4 * pix] | (file[3 + 4 * pix] << 8) | (file[4 + 4 * pix] << 16) | (file[5 + 4 * pix] << 24)) >>> 0);
  const len = file[at] | (file[at + 1] << 8);
  x.mem.w16(0xd06, len);
  for (let i = 0; i < len; i++) x.mem.w8(0x5238 + i, file[at + 2 + i] ?? 0);
}

/** an interpreter over the engine image with the video segments, the sequencer ports and `int` (logged, no effect: the EGA path's only `int` is
 *  the mode set at start-up) */
export function x86Video(m: X86['mem'], fetch: (ip: number) => number[], stubs: Map<number, StubDef>, stops: number[], video: Mm1Video,
  log?: { ports: [number, number][]; ints: [number, number][] }, watch?: Map<number, (x: X86) => void>, wrong?: 'noCarryIn', sound?: SoundHost): X86 {
  return new X86({ mem: m, fetch, stubs, stops, wrong, watch, segs: video.seg, timer: sound?.t,
    port: (p, v) => { log?.ports.push([p, v]); video.out(p, v); sound?.out(p, v); }, int: (x, n) => { log?.ints.push([n, (x.ax >> 8) & 255]); },
    portIn: sound ? p => sound.in(p) : undefined });
}

/** the engine's stub set over `m` (exported for the replay test, which runs the same set on strict memory) */
export function rtStubs(o: RtOpts, texts: RtText[], roster: Uint8Array, used: { n: number; at?: number; kn?: number; loads?: number[] }): Map<number, StubDef> {
  const s = new Map<number, StubDef>();
  // round 3: the speaker-off routine `Noteoff_` 0x197B (`in al, 61h` / `out 61h, al`; reached from V, the volume toggle) is a sound leaf with video
  // (`mm1-remake-sound`: with a sound sink the player runs from the image, `Noteoff_` included)
  const snd = o.video ? o.sound : undefined;
  // `rt-port-mm1-sound` (2026-12-08): with a clip sink the player's four routines are not run: the sink models what they do (sound.ts `ClipSink`); their stubs
  // are named 'snd:*' and left out of the run's call log (the image path has no such calls either)
  const clip = snd?.kind === 'clips' ? snd as ClipSink : undefined;
  if (o.video && !snd) s.set(0x197b, { name: 'noteoff' });
  const pics = !!(o.video && o.pix?.wallpix && o.pix?.monpix);
  if (pics) s.set(0x231, { name: 'readpix', args: x => [x.r16(x.sp + 2), x.mem.r16(0x90b8)], fn: x => readPix(x, x.r16(x.sp + 2) === 0x55 ? o.pix!.monpix! : o.pix!.wallpix!) });
  const drawn = o.set === 4 ? DRAWN : DRAWN5;
  for (const [a, n] of Object.entries(LEAVES)) if (!(o.video && drawn.has(n)) && !(pics && PICTURES.has(n)) && !(snd && (n === 'noises' || n === 'dosound'))) s.set(Number(a), { name: n, args: n === 'noises' || n === 'treaspix' || n === 'monstpix' || n === 'delay' || n === 'dl1'
    ? (x: X86) => [n === 'noises' ? x.ax & 255 : x.bx] : undefined });
  if (!o.video) {
    s.set(0x43e6, { name: 'home', fn: x => { x.mem.w8(0x3bdc, 0); x.mem.w8(0x3bdd, 0); } });
    // outline 0x445E: home, the frame, and `push [3BB9] ... pop [3BDD]` (the word at 3BB9 ends in 3BDD/3BDE)
    s.set(0x445e, { name: 'outline', fn: x => { x.mem.w8(0x3bdc, 0); x.mem.w8(0x3bdd, 0); x.mem.w16(0x3bdd, x.mem.r16(0x3bb9)); } });
    s.set(0xbcc, { name: 'puts', args: x => [x.mem.r16(0x3bd4), x.mem.r16(0x10f), x.mem.r16(0x111)], fn: x => putsModel(x.mem, texts) });
  }
  if (clip) {
    s.set(SOUND.NOISES, { name: 'snd:noises', fn: x => clip.noises(x.mem, x.ax) });
    s.set(SOUND.DOSOUND, { name: 'snd:dosound', fn: x => clip.dosound(x.mem, x.ax) });
    s.set(SOUND.NOTEOFF, { name: 'snd:noteoff', fn: () => clip.noteoff() });
  }
  if (o.video) {
    // round 5: `mygetch` CODE+0x349, the keyboard read behind `mykbhit` that `alldead`'s Enter wait (0x6619..0x6627) calls directly (every other
    // caller is `wait_`, a stub, or a stubbed leaf): the next key of the script, as `wait_`; the run stops for a key when the script is out
    s.set(0x349, {
      name: 'mygetch',
      args: x => { used.at = x.r16(x.sp); if (used.n >= o.keys.length) throw new NeedKey(); return [o.keys[used.n++]]; },
      fn: x => { x.ax = x.calls[x.calls.length - 1][1][0] & 0xff; },
    });
  }
  if (o.video && o.frames) {
    // round 5: the timing leaves record the screen and their length; what they return is unchanged (the call log equals the recorded vectors')
    const fr = o.frames, v = o.video;
    let lastWrites = -1;
    const grab = (units: number, via: string) => {
      if (units <= 0) return;
      const last = fr[fr.length - 1];
      // nothing drawn since the last frame (the victory pause calls `machdelay` 0x700 times): one longer frame
      if (last && lastWrites === v.vramWrites && last.via === via) { last.units += units; last.polls = (last.polls ?? 0) + framePolls(units); return; }
      lastWrites = v.vramWrites;
      fr.push({ units, via, planes: grabPlanes(v), polls: framePolls(units) });
    };
    const leaf = (a: number, name: string, units: (x: X86) => number) => {
      const old = s.get(a);
      if (old) s.set(a, { ...old, fn: x => { old.fn?.(x); grab(units(x), name); } });
    };
    leaf(0x661, 'machdelay', x => x.ax & 0xffff);
    leaf(0x2461, 'delay', x => (x.bx * x.r16(0xda4)) & 0xffff);
    leaf(0x837a, 'dl1', x => ((x.bx & 0xff) * x.r16(0x2a8a)) & 0xffff);
    leaf(0x8377, 'delayt', x => (3 * x.r16(0x2a8a)) & 0xffff);
  }
  if (snd) {
    // the delays take their time on the sound clock (their polls on the reference machine, as the frames count them)
    const tleaf = (a: number, units: (x: X86) => number) => {
      const old = s.get(a);
      if (old) s.set(a, { ...old, fn: x => { const u = units(x); old.fn?.(x); snd.units(u); } });
    };
    tleaf(0x661, x => x.ax & 0xffff);
    tleaf(0x2461, x => (x.bx * x.r16(0xda4)) & 0xffff);
    tleaf(0x837a, x => ((x.bx & 0xff) * x.r16(0x2a8a)) & 0xffff);
    tleaf(0x8377, x => (3 * x.r16(0x2a8a)) & 0xffff);
  }
  used.kn = o.resume?.kn ?? 0;
  if (o.set === 6) {
    // pass 6 (`mm1-remake-image-explore`, game-rules 13.2): `wait_` CODE+0x4582 runs from the image. It counts its polls of `mykbhit` in DS:0x3C06 (+1 a poll)
    // and DS:0x3C07 (+3 a poll without a key, +1 at the key), reads the key with `mygetch`, upper-cases a..z, and at the key reseeds the RNG state from them
    // (0x45B9: DS:0x3BCF..0x3BD1 from 0x3BD0 / 0x3BCF / 0x3C07). Only the keyboard is stubbed: `mykbhit` called from `wait_` (return address 0x4589) answers
    // "no key" `polls[i]` times, then "key" (a wait with no key queued stops the run there, before any poll of it is answered: the player has not pressed
    // yet); `mygetch` CODE+0x349 returns the next key of the script; other callers of `mykbhit` keep the `kbk` policy.
    const pk = { left: -1 };
    s.set(0x306, {
      name: 'mykbhit',
      args: x => {
        // `dosound`'s wait for a playing sound polls the keyboard until the flag clears: no key there (a key would drop the new sound; the remake's runs
        // have no key between two waits: hyp). Every poll is one poll's time on the sound clock (after a stop for a key: the resumed call counts it once)
        if (snd && x.r16(x.sp) === SOUND.DOS_POLL_RET) { snd.polls(1); return [0]; }
        if (x.r16(x.sp) === 0x4589) {
          if (pk.left < 0) {
            if (used.n >= o.keys.length) { used.at = x.r16(x.sp + 2); throw new NeedKey(); }
            pk.left = o.polls?.[used.n] ?? 0;
          }
          snd?.polls(1);
          if (pk.left > 0) { pk.left--; return [0]; }
          return [0xff];
        }
        snd?.polls(1);
        return [(used.kn = (used.kn ?? 0) + 1) <= (o.kbk ?? 1) ? 0 : 0xff];
      },
      fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; },
    });
    s.set(0x349, {
      name: 'mygetch',
      args: x => {
        const ret = x.r16(x.sp);
        if (ret === 0x45a3) { pk.left = -1; used.at = x.r16(x.sp + 2); if (snd && snd.origin === undefined) snd.origin = snd.t.clock; }
        else { used.at = ret; if (used.n >= o.keys.length) throw new NeedKey(); }
        return [o.keys[used.n++]];
      },
      fn: x => { x.ax = x.calls[x.calls.length - 1][1][0] & 0xff; },
    });
    if (!snd) s.set(0x197b, { name: 'noteoff' });
  } else {
  s.set(0x4582, {
    name: 'wait_',
    args: x => { used.at = x.r16(x.sp); if (used.n >= o.keys.length) throw new NeedKey(); return [o.keys[used.n++]]; },
    fn: x => { x.ax = (x.ax & 0xff00) | (x.calls[x.calls.length - 1][1][0] & 0xff); },
  });
  const kbk = o.kbk ?? 1;
  s.set(0x306, { name: 'mykbhit', args: () => [(used.kn = (used.kn ?? 0) + 1) <= kbk ? 0 : 0xff], fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; } });
  }
  if (o.files) {
    const f = o.files;
    // any other open of the C file layer (`chkopen_` CODE+0x1ED: a file the engine does not serve) would reach `dskerror_`'s "insert disk" prompt: report it
    s.set(0x1ed, { name: 'chkopen', args: () => { throw new X86Unsupported('file layer: chkopen_ (a file the engine does not serve)'); } });
    s.set(0x142, { name: 'readmaze', args: x => [x.mem.r16(0x138), x.mem.r16(0x13a)], fn: x => { used.loads?.push(readMaze(x, f.maze)); } });
    s.set(0x1c, { name: 'ovloader', args: x => [x.r16(x.sp + 2)], fn: x => {
      ovLoad(x, f);
      snd?.units(LOAD_UNITS);
      // the disk load takes time the game does not count (the loading message stays up): one held frame, as rounds 2-5 did after `loadnext`'s message
      if (o.frames && o.video) o.frames.push({ units: LOAD_UNITS, via: 'load', planes: grabPlanes(o.video) });
    } });
  }
  // file layer: ROSTER.DTA in and out of the roster buffer DS:0x3CFA (the same bytes the maze record overlays)
  s.set(0x188, { name: 'readrost', fn: x => { for (let i = 0; i < ROSTER_SIZE; i++) x.mem.w8(ROSTER + i, roster[i]); } });
  s.set(0x1ba, { name: 'writrost', fn: x => { for (let i = 0; i < ROSTER_SIZE; i++) roster[i] = x.mem.r8(ROSTER + i); } });
  return s;
}

/** the hold given to a screen load's message (the disk time; `machdelay` units, **hyp**) */
export const LOAD_UNITS = 60;

/** the inn's roster key wait (return address of `call wait_` at 0x6273): the game takes Ctrl+letter (1..n) there to add / drop a member */
export const INN_WAIT = 0x6276;

/** run the game's code from `entry` on the engine image `m` (mutated in place) until a terminal, a return, or the key script runs out */
/** the image sink's fields the oracle path's wait frames read (sound-image.ts `SoundSink`; no import: the oracle stays out of the run-time graph) */
interface SoundSinkLike extends SoundHost { t: SoundHost['t'] & { next: number }; origin?: number }

export function rtRun(m: Mm1Mem, entry: number, o: RtOpts): RtOut {
  const texts: RtText[] = [];
  const roster = o.roster.slice();
  const used: { n: number; at?: number; kn?: number; loads: number[] } = { n: 0, loads: [] };
  // the image's code bytes as a view (no copy per instruction; an instruction that would run past CS:FFFF falls back to the wrapping fetch)
  const wrapFetch = imageFetch(a => m.cs[a]);
  const fetch = (ip: number) => (ip <= 0xfff8 ? m.cs.subarray(ip, ip + 8) as unknown as number[] : wrapFetch(ip));
  const stubs = rtStubs(o, texts, roster, used);
  // with video, `puts` runs for real; its text is logged (putsModel on a scratch cursor) for the message lines and the text HUD
  // (not the screen furniture: text printed from inside the party lines, the command list or the character sheet stays out of the message log)
  let phase: RtPhase | undefined = o.resume?.phase ?? o.phase0;
  const marks: string[] = [];
  const watch = o.video ? new Map<number, (x: X86) => void>([[0xbcc, (x: X86) => {
    if (furniture(x)) return;
    const c = { w: new Map<number, number>() }; putsModel({ r8: a => x.mem.r8(a), r16: a => c.w.get(a) ?? x.mem.r16(a), w16: (a, v) => c.w.set(a, v) }, texts);
  }]]) : undefined;
  if (watch && o.sound?.kind === 'clips') {
    // `rt-port-mm1-sound`: the sound-flag waits as frames, from the clip sink (it knows how long the sound playing lasts): `dosound`'s wait ('sound'; in the game
    // its polls end it on a key, which then drops the new sound: the frame carries the start's clock in `soundAt`) and the battle won's wait before the victory
    // tune ('soundwait': no poll, a key is flushed after it by `clearkey`). The code that clears the playing flag (a key read, the death screen's Enter, Ctrl+A)
    // stops the sink's sound there.
    const sk = o.sound as ClipSink, v = o.video!;
    sk.onWait = (via, d) => {
      if (d < POLL_CLOCKS || !o.frames) return undefined;
      const polls = clocksToPolls(d), f: RtFrame = { units: polls / REF.pollsPerUnit, via, planes: grabPlanes(v), polls };
      o.frames.push(f);
      return f;
    };
    const chain = (a: number, f: (x: X86) => void) => { const old = watch.get(a); watch.set(a, x => { old?.(x); f(x); }); };
    for (const a of SOUND.FLAG_CLEARS) chain(a, () => sk.stop());
    chain(SOUND.FLAG_RESTORE, x => { if (!(x.cx & 255)) sk.stop(); });
    chain(SOUND.VIC_WAIT, x => { sk.vicWait(x.mem); });
  } else if (watch && o.sound) {
    // the sound-flag waits as frames (the screen does not change during them): `dosound` waiting for the playing sound to end ('sound'; its polls end it on a
    // key in the game, which then drops the new sound), the battle won's wait before the victory tune ('soundwait': no poll, a key is flushed after it by
    // `clearkey`). At 0xA1C1 the clock goes straight to the next tick: the loop's iterations change nothing (the stream is the same, tick for tick)
    const sk = o.sound as unknown as SoundSinkLike, v = o.video!;
    let w0: number | undefined;
    // a 'sound' frame that ended with the old sound: the `Sound_` call that follows (0x1AFF) is the start a key would have kept from happening
    let starting: RtFrame | null = null;
    const end = (via: string, starts = false) => {
      if (w0 === undefined) return;
      const d = sk.t.clock - w0; w0 = undefined;
      if (d >= POLL_CLOCKS && o.frames) {
        const polls = clocksToPolls(d), f: RtFrame = { units: polls / REF.pollsPerUnit, via, planes: grabPlanes(v), polls };
        o.frames.push(f);
        if (starts) starting = f;
      }
    };
    const chain = (a: number, f: (x: X86) => void) => { const old = watch.get(a); watch.set(a, x => { old?.(x); f(x); }); };
    chain(SOUND.DOS_WAIT, () => { w0 = sk.t.clock; });
    chain(SOUND.DOS_DONE, () => end('sound', true));
    chain(SOUND.SOUND_, () => { sk.starts.push(sk.t.clock); if (starting) { starting.soundAt = sk.t.clock; starting = null; } });
    chain(SOUND.DOS_DROP, () => end('sound'));
    chain(SOUND.VIC_WAIT, x => {
      if (!x.mem.r8(0x10000 + SOUND.FLAG)) return;
      if (w0 === undefined) w0 = sk.t.clock;
      if (sk.t.clock < sk.t.next) sk.t.clock = sk.t.next;
    });
    chain(SOUND.VIC_DONE, () => end('soundwait'));
  }
  // the ports log their text as the watch on `puts` does (furniture by the stack test; the party lines and the command list inside the ports themselves)
  if (o.video && o.ports) installScreenPorts(stubs, o.video, { pix: o.pix, texts, quiet: furniture, count: true });
  if (watch) {
    for (const [a, p] of Object.entries(PHASES)) watch.set(Number(a), () => { phase = p; });
    for (const [a, k] of Object.entries(MARKS)) { const ph = watch.get(Number(a)); watch.set(Number(a), x => { ph?.(x); marks.push(k); }); }
  }
  if (o.trace) { const tr = o.trace; for (const [a, d] of [...stubs]) stubs.set(a, { ...d, fn: x => { const s0 = x.steps, ret = x.r16(x.sp); d.fn?.(x); tr.push([d.name, s0, x.steps, ret]); } }); }
  const stops00 = o.stops ?? (o.holdPause ? TERMINALS_V4 : o.files ? TERMINALS_V6 : TERMINALS_V);
  /** P4: the engine plays `alldead` itself (remake/dead.ts): the run stops where it would begin */
  const stops0a = o.deadStop && !stops00.includes(RT.ALLDEAD) ? [...stops00, RT.ALLDEAD] : stops00;
  const stops0 = o.menuStop ? [...stops0a, RT.TOWN, RT.GOSTART0, ...SERVICES] : stops0a;
  const stops = o.encounterStop && !stops0.includes(RT.ENCOUNTER) ? [...stops0, RT.ENCOUNTER] : stops0;
  const x = o.video ? x86Video(m, fetch, stubs, stops, o.video, undefined, watch, undefined, o.sound) : new X86({ mem: m, fetch, stubs, stops: TERMINALS });
  if (o.regs) for (const [k, v] of Object.entries(o.regs)) (x as unknown as Record<string, number>)[k] = (v ?? 0) & 0xffff;
  const res = (stop: RtOut['stop'], why?: string): RtOut => ({ stop, why, ax: x.ax, bx: x.bx, bp: x.bp, regs: { ax: x.ax, bx: x.bx, cx: x.cx, dx: x.dx, si: x.si, di: x.di, bp: x.bp, sp: x.sp }, texts, calls: o.sound?.kind === 'clips' ? x.calls.filter(c => !c[0].startsWith('snd:')) : x.calls, roster, keysUsed: used.n, waitAt: used.at ?? -1, phase, marks, kn: used.kn ?? 0, loads: used.loads, cost: { steps: x.steps, ibytes: x.ibytes, repIters: x.repIters } });
  try {
    if (o.resume) x.resume(o.resume.cpu, o.maxSteps ?? 5_000_000, o.resume.at === 'stop');
    else x.run(entry, o.maxSteps ?? 5_000_000, o.enter);
  } catch (e) {
    if (e instanceof NeedKey) return { ...res('key'), cpu: x.cpuSave() };
    if (e instanceof X86Unsupported) return res('unmodelled', e.message);
    if (e instanceof Error && /step limit|divide/.test(e.message)) return res('unmodelled', e.message);
    throw e;
  }
  // a pause is continued like a key wait (the CPU state at the stop; the next run skips the stop at its first instruction)
  if (x.stop === RT.PAUSE) return { ...res(x.stop), cpu: x.cpuSave() };
  return res(x.stop >= 0 ? x.stop : 'return');
}
