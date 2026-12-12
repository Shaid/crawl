/**
 * MM1 battle control flow as one resumable TypeScript driver (`rt-port-mm1-battle`, inventory phase P3; docs/mm1/remake-plan.md "Run-time ports, P3 control flow").
 *
 * What the interpreter ran from the image until now (X1): `encounter` 0x2F87 -> the greeting menu -> `combat` 0x9736 -> the round driver (option lines, target and spell
 * prompts, the monsters' turns) -> `victory` / `runcomb` -> `resorlp2` -> `draw`. Their rules were ported and harness-verified long ago (after.ts `encGen` / `victory` /
 * `flee` / `roundEnd`, world.ts `Surprise`, round.ts `combatInit` / `CombatLoop`, spells.ts) against the game's own code with every screen / sound / timing routine stubbed
 * and logged. This driver runs those ports **live** (live.ts): each logged call goes at once to the game's screen layer (screen.ts: ptext, cout, pdec, pmonst, puttoscr,
 * delay ...), to the clip sound model (sound.ts `ClipSink`: noises, dosound) or to the timing model (machdelay frames), over the engine's memory and video, so the
 * picture, the texts, the frames, the sound requests and the memory are the interpreter run's.
 *
 * Resumable by replay: a driver state is a snapshot (memory diff, video, sound state) at the start of a *unit* (the encounter, or one party member's command) plus the keys
 * since. A key reruns the unit from its snapshot with all its keys; everything the run produced after the last key's wait began (frames, texts, sounds, marks) is the
 * step's output. The RNG state is in the memory and the poll counts that reseed it at every key (`wait_`, game-rules 13.2) are recorded with the keys, so a rerun is exact.
 *
 * What it does not run: a key whose screen the game owns end to end (character sheets 1-6, protect P, quick reference Q, use item U) is `handover`: the engine runs those
 * screens from `getcharg`'s dispatch 0x980C as TypeScript (battle-sub.ts, P4 fifth piece; until then the image's code) and takes the battle back at `retfvqr` 0xC5E1, the
 * cast's tail 0xC95F or its success tail 0xCA6E (the labels 'retfvqr', 'useTail', 'useDone'); Ctrl+A is the round driver's (round.ts); the party's death is dead.ts.
 *
 * Timing: the interpreter counted every instruction on the sound clock; the rule ports carry no counts. The screen ports report theirs (`Scr.n`, exact); the rule code between
 * two calls is charged `gapCost(prev, next)` instructions from the committed table battle-costs.ts (medians measured on the image runs, `tools/mm1/remake/battle-costs-tool`
 * notes in the file), and `wait_` is charged by its own arithmetic (mainloop.ts: the key poll's count from the listing, the case test by the key). So the clock follows the image's to within a few ticks; sounds start on the same tick unless a
 * call lands within the table's error of a tick boundary (`battle-driver.test.ts`, `port-parity.test.ts` bound it).
 */
import { Mm1Mem, applyRuns, type Runs } from './image.ts';
import { Mm1Video, type VideoSave } from './video.ts';
import type { RtFrame, RtText, ScreenFiles } from './runtime.ts';
import { grabPlanes } from './runtime.ts';
import { ClipSink, mm1Clips, POLL_CLOCKS, clocksToPolls, SOUND, type ClipState } from './sound.ts';
import { REF, framePolls } from './delay-clock.ts';
import { Scr } from '../screen.ts';
import { setLive, type LiveSink } from '../live.ts';
import { encGen, victory, resOut } from '../after.ts';
import { CombatLoop, combatInit, NeedKey, Handover, WON, RAN, ALLDEAD, NEEDKEY, type Site } from '../round.ts';
import { Surprise } from '../world.ts';
import { CS } from '../rules-mem.ts';
import { gapCost, WAIT_POLL_INSNS } from './battle-costs.ts';
import { reseed, waitKeyInsns } from './mainloop.ts';

/** a driver state (saved with the game): where the current unit began and the keys since */
export interface DrvState {
  /** 'greet': the unit is the encounter (group, greeting menu, and the battle's first prompt); 'battle': one member's command (resumed at `label`) */
  phase: 'greet' | 'battle';
  snap: Runs; vsnap: VideoSave; clip: ClipState;
  keys: number[]; polls: number[];
  label: 'topround' | 'getcharg' | 'retfvqr' | 'useTail' | 'useDone';
}
export interface DrvEnv { base: Mm1Mem; pix?: { wallpix?: Uint8Array; monpix?: Uint8Array } }

export type DrvStop =
  /** waiting for a key: `site` where (the engine's prompt), `unit` = a new unit begins here (the engine takes a snapshot of the memory and video now) */
  | { t: 'key'; site: Site; phase: 'greeting' | 'battle'; unit: boolean; /** the game's own wait address when the ports track it (cast prompts) */ at?: number }
  /** the battle is over and the game is back at `draw` (the engine's arrival) */
  | { t: 'draw' }
  /** the party is dead: the image's `alldead` 0x6555 */
  | { t: 'dead' }
  /** a command key the game's own code takes: run it from 0x980C with AL = key */
  | { t: 'handover'; key: number }
  | { t: 'unmodelled'; why: string };

export interface DrvOut {
  stop: DrvStop;
  mem: Mm1Mem; video: Mm1Video; sink: ClipSink;
  /** what the last key's segment produced */
  texts: RtText[]; frames: RtFrame[]; marks: string[];
  /** the clip sink's plays since the segment began, and the clock of the segment's key read (the step's sound origin) */
  playsFrom: number; origin?: number;
}

const up = (k: number) => (k >= 0x61 && k <= 0x7a ? k - 0x20 : k);

/** the live sink: each call the ports log runs the game's routine's port over the engine's memory and video */
export class Host implements LiveSink {
  texts: RtText[] = []; frames: RtFrame[] = []; marks: string[] = [];
  /** `writrost_` (ported `saveros`): ROSTER.DTA as the ported code wrote it; the engine takes it as its roster */
  rosterOut?: Uint8Array;
  /** ROSTER.DTA as the engine keeps it when the run starts (`readrost_` in a generated handler's `loadgo`) */
  rosterIn?: Uint8Array;
  /** P4 (load.ts): MAZEDATA.DTA and the overlays for a ported `loadmaze` (the engine's file layer, as the runtime's `readmaze_` / `ovloader_` leaves) */
  files?: ScreenFiles;
  /** P4 (load.ts): the screens a ported `loadmaze` loaded (the engine's 'screen' events), in order */
  loads: number[] = [];
  seg = { texts: 0, frames: 0, plays: 0, marks: 0 };
  origin?: number;
  private waits = 0;
  private lastWrites = -1;
  prev = 'start';
  readonly m: Mm1Mem; readonly video: Mm1Video; readonly sink: ClipSink; readonly pix: DrvEnv['pix']; readonly polls: number[];
  /** the keys as the player gave them (before upper-casing): `wait_`'s case test costs 2, 4 or 5 instructions by the key */
  readonly keys?: number[];
  constructor(m: Mm1Mem, video: Mm1Video, sink: ClipSink, pix: DrvEnv['pix'], polls: number[], keys?: number[]) {
    this.m = m; this.video = video; this.sink = sink; this.pix = pix; this.polls = polls; this.keys = keys;
    sink.onWait = (via, d) => {
      if (d < POLL_CLOCKS) return undefined;
      const p = clocksToPolls(d), f: RtFrame = { units: p / REF.pollsPerUnit, via, planes: grabPlanes(video), polls: p };
      this.frames.push(f);
      return f;
    };
  }
  /** the keyboard policy of the run (runtime.ts `kbk`): calls of `mykbhit` 0x306 outside `wait_` answered "no key" while the count of such calls in the run
   *  (`kn`, carried across an event's waits) is at most `kbk` (absent = the runtime's default 1) */
  kbk?: number;
  kn = 0;
  /** one `mykbhit` call outside `wait_` (its poll on the sound clock; the call and the code around it are the caller's): true = a key */
  kbhit(): boolean { this.sink.polls(1); this.kn++; return this.kn > (this.kbk ?? 1); }
  /** instructions executed on the game's CPU since the last accounted point */
  charge(n: number) { if (n > 0) { this.sink.t.steps += n; this.sink.t.clock += n * this.sink.t.insn; } }
  /** a screen port's context; `quiet` = its text is screen furniture (the runtime's FURNITURE ranges), not logged */
  scr(quiet = false): Scr {
    return new Scr({ m: this.m, seg: this.video.seg, out: this.video.out, pix: this.pix, calls: [], texts: quiet ? undefined : this.texts,
      leaf: (addr, _name, regs) => { if (addr === 0x661) this.machdelay(regs.ax ?? 0); } });
  }
  /** a screen port run now, its instruction count charged (callers that count the gaps themselves: dead.ts) */
  port(f: (x: Scr) => void) { const x = this.scr(); f(x); this.charge(x.n); }
  /** `machdelay` CODE+0x661 with AX units: a frame of the screen as it stands (consecutive calls with nothing drawn between are one longer frame), then the polls on the sound clock */
  machdelay(units: number) { this.delayLeaf(units, 'machdelay'); }
  /** a timing leaf the engine's runs stub (`machdelay`, `delayt` 0x8377, `dl1` 0x837A) with its units: the frame (named by the leaf, as the runtime's `grab`), then the time */
  delayLeaf(units: number, via: string) {
    units &= 0xffff;
    if (units > 0) {
      const last = this.frames[this.frames.length - 1];
      if (last && this.lastWrites === this.video.vramWrites && last.via === via) { last.units += units; last.polls = (last.polls ?? 0) + framePolls(units); }
      else { this.lastWrites = this.video.vramWrites; this.frames.push({ units, via, planes: grabPlanes(this.video), polls: framePolls(units) }); }
    }
    this.sink.units(units);
  }
  /** `wait_` CODE+0x4582 for the key the script gives (game-rules 13.2): the polls counted in DS:0x3C06 / 0x3C07, the RNG reseeded from them at the key (0x45B9) */
  private wait(): void {
    const m = this.m, n = this.waits++, p = this.polls[n] ?? 0;
    this.seg = { texts: this.texts.length, frames: this.frames.length, plays: this.sink.plays.length, marks: this.marks.length };
    this.lastWrites = -1;
    const s = this.sink;
    for (let i = 0; i < p; i++) { m.w8(0x3c06, m.r8(0x3c06) + 1); m.w8(0x3c07, m.r8(0x3c07) + 3); s.polls(1); }
    this.charge(WAIT_POLL_INSNS * p);
    m.w8(0x3c06, m.r8(0x3c06) + 1); s.polls(1);
    m.w8(0x3c07, m.r8(0x3c07) + 1);
    // 0x45B9: the seed bytes from the poll counters and the old seed; the key poll's instructions counted off the listing (mainloop.ts `waitKeyInsns`)
    const z = reseed(m);
    this.charge(waitKeyInsns(this.keys?.[n] ?? 0x41, z));
    this.origin = s.t.clock;                       // the last key wait of a replayed unit is the step's own key
    s.noteoff(); m.w8(CS + SOUND.FLAG, 0); s.stop();
  }
  call(name: string, args: number[], hint?: number[]): void {
    if (name === 'ctrlA') {
      // Ctrl+A 0x988B (round.ts): cmp al, 1; je; cmp [2E7E], 0; jne; mov [2E7E], 1; push ax; call Noteoff_ (listing), then `mov cs:[1878], 0` (the runtime's FLAG_CLEARS
      // watch); what follows up to the attack's first call is charged as the A key's gap from `wait_` (a few instructions more: the gap model's bound)
      this.charge(7); this.sink.noteoff(); this.charge(1); this.m.w8(CS + SOUND.FLAG, 0); this.sink.stop();
      this.prev = 'wait_';
      return;
    }
    this.charge(gapCost(this.prev, name));
    this.prev = name;
    const m = this.m, s = this.sink;
    const run = (f: (x: Scr) => void) => { const x = this.scr(); f(x); this.charge(x.n); };
    switch (name) {
      case 'wait_': this.wait(); return;
      case 'noises': s.noises(m, hint?.[0] ?? args[0] ?? 0); return;
      case 'dosound': s.dosound(m, args[0]); return;
      case 'clearkey': return;
      case 'musicflag': if (!(args[0] & 255)) s.stop(); return;
      case 'ptext': run(x => x.ptext()); return;
      case 'cout': run(x => x.cout(args[0])); return;
      case 'ph2one': run(x => x.ph2one(args[0])); return;
      case 'ph2': run(x => x.ph2()); return;
      case 'pmonname': run(x => x.pmonname(args[0])); return;
      case 'puttoscr': run(x => x.puttoscr(hint?.[0] ?? 0x20, (hint?.[1] ?? 0) & 0xff, (hint?.[2] ?? 0) & 0xff)); return;
      case 'monstpix': run(x => x.monstpix(args[0])); return;
      case 'delay': run(x => x.delay(0, 0, 0)); return;
      case 'pdec': case 'clropt': case 'clragone': case 'escl': case 'escleft': case 'pdatal': case 'pround': case 'pnums': case 'pinit': case 'pmonst': case 'pcharn':
      case 'pcharco': case 'settext': case 'home': case 'clrtext4': case 'clr13to19': case 'clrbtm2': case 'clr2024': case 'pnames': case 'pnames2':
        run(x => (x as unknown as Record<string, () => void>)[name]()); return;
      default: throw new Error(`battle driver: no port for the call ${name}`);
    }
  }
  /** after the run: the burst of instructions since the last call */
  finish(waiting: boolean) { this.charge(gapCost(this.prev, waiting ? 'wait_' : 'end')); }
}

/** run (or rerun) a unit from its state; the memory, video and sound sink are fresh copies the engine adopts */
export function runDrv(env: DrvEnv, d: DrvState): DrvOut {
  const m = applyRuns(env.base, d.snap);
  const video = Mm1Video.restore(d.vsnap);
  const sink = new ClipSink(d.clip, mm1Clips.index);
  const host = new Host(m, video, sink, env.pix, d.polls, d.keys);
  // a unit that begins at a command wait: its pending gap was charged when the engine stopped there (the snapshot's clock has it)
  if (d.phase === 'battle' && d.label === 'getcharg') host.prev = 'pending';
  setLive(m, host);
  const keys = d.keys.map(up);
  let stop: DrvStop;
  try {
    stop = exec(m, host, sink, d, keys);
  } catch (e) {
    if (e instanceof NeedKey) stop = { t: 'key', site: 'command', phase: 'greeting', unit: false };
    else if (e instanceof Handover) stop = { t: 'handover', key: e.key };
    else { setLive(m, undefined); throw e; }
  }
  host.finish(stop.t === 'key');
  setLive(m, undefined);
  sink.finish(m);
  return { stop, mem: m, video, sink, texts: host.texts.slice(host.seg.texts), frames: host.frames.slice(host.seg.frames), marks: host.marks.slice(host.seg.marks), playsFrom: host.seg.plays, origin: host.origin };
}

function exec(m: Mm1Mem, host: Host, sink: ClipSink, d: DrvState, keys: number[]): DrvStop {
  let rest = keys, label: DrvState['label'] = d.label;
  if (d.phase === 'greet') {
    encGen(m);
    const s = new Surprise(m, keys); s.strict = () => new NeedKey();
    const r = s.run();
    rest = keys.slice(s.qi);
    if (r.stop !== 0x4fef) { host.call('pnames', []); return { t: 'draw' }; }       // the party left or the monsters were bought off: `resgrph` 0x45F7 (`pnames`, then `draw`)
    host.machdelay(0x190);                                                          // loadcom 0x4FEF
    combatInit(m);
    label = 'topround';
  }
  const loop = new CombatLoop(m, rest); loop.handUse = true;
  const r = loop.run(label);
  if (r.stop === NEEDKEY) return { t: 'key', site: r.site!, phase: 'battle', unit: !!r.fresh, at: r.waitAt };
  if (r.stop === ALLDEAD) return { t: 'dead' };
  if (r.stop === WON) {
    host.marks.push('won');
    victory(m);                                                                    // 0x9FC1..0xA1BE, `resout` included
    sink.vicWait(m);                                                               // 0xA1C1: the wait for the sound playing
    if (m.r8(0x2e7e) !== 0) return { t: 'unmodelled', why: 'music flag DS:2E7E at the battle won' };
    host.call('dosound', [3]);                                                     // 0xA1CC
    host.call('clearkey', []);
    for (let i = 0; i < 0x700; i++) { host.machdelay(1); host.charge(5); }       // 0xA1D5: the pause, 0x700 calls of one unit
  } else if (r.stop === RAN) {
    host.marks.push('ran');
    for (let i = 0; i < 8; i++) m.w8(0x3c78 + i, 0);                              // runcomb 0xA242
    resOut(m);
  } else return { t: 'unmodelled', why: `round driver stop ${r.stop.toString(16)}` };
  resorlp2(m);
  host.call('pnames2', []);
  return { t: 'draw' };
}

/** `resorlp2` CODE+0xA255: party effects 3CA2..3CA5 end, the party order before the battle comes back */
export function resorlp2(m: Mm1Mem) {
  for (const a of [0x3ca2, 0x3ca3, 0x3ca4, 0x3ca5]) m.w8(a, 0);
  for (let bl = 0; bl < 0xc; bl++) m.w8(0x3ca8 + bl, m.r8(0x3848 + bl));
}
