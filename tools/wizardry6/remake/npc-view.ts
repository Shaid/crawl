/**
 * The NPC meeting's moving part for the shell view (game-rules section 26, pass 21): the NPC's picture in the 3D view window with its animation, the
 * slide-in (LAB_194A -> LAB_1776(0)), the slide-out (LAB_1776(1)), picture changes from the greeting box and the scripts (LAB_1764 / LAB_1709 /
 * LAB_1774), and the timed pauses (LAB_1796: n x 10 scene steps). Drawn by the ported routines (npc-scene.ts) from the user's MON<NN>.PIC. Pure (no DOM).
 *
 * The engine runs them headless on the meeting's memory and generator (npc-run.ts `liveScene`, game-rules 28.4); the meeting's replay reports them in
 * order through `NpcSceneHooks`; `npcTimeline` records that list with the meeting's generator and written bytes before each call, and the scene
 * plays it on its own copy-on-write layer over the engine's memory, restored to those at each call, so its draws are the engine's; its idle steps
 * between calls (the game's waits) are display only, so a save and a replay are unaffected by how long the player watched. Each replay of a meeting reports the same calls in the same order, so the list only grows while the meeting lasts; `played` marks where
 * the view is. A view made in the middle of a meeting (a load) plays what came before at once.
 *
 * Timing: each scene step costs `stepMs` (npc-scene.ts: an empty entry two 10 ms timer requests, code; drawing time hyp). A pause ends early on a
 * click or Return (the game polls in LAB_1796); a slide takes no input. While the meeting idles at a wait the scene steps on (the game's wait loops
 * call LAB_1769). The meeting's last command (leave, fight) is replayed from the memory before its commit (`npc-left` / `npc-fight` carry it), so the
 * slide-out and the closing pauses play before the exploration or combat screen.
 */
import { W6Rng } from '../rules';
import { D, W6PicBank, type W6Bytes, type W6SceneCtx } from '../combat-screen';
import { SD, frame, frameStep, initAnim, loadPicture, pauseSteps, slideSteps, stepMs } from '../npc-scene';
import type { NpcSceneHooks } from '../npc';
import { PLANE, type W6Screen, type W6PlayWindows } from '../screen';
import { centred } from '../msgwin';
import { Mem } from '../combat';
import { A4 } from './image';
import { npcDeps, seedToRng, SCENE_BASE, type ViewShot, type W6State } from './engine';
import { runNpc, type NpcDeps, type NpcInfo } from './npc-run';
import type { MenuBytes } from './menu';
import { OverlayBytes, VIEW_RECT } from './combat-view';

export type NpcOpKind = 'open' | 'load' | 'init' | 'frame' | 'slide' | 'pause';
export interface NpcOp {
  k: NpcOpKind; a: number; b: number;
  /** the meeting's words at the call: the grid A4-15160 (10 words), A4-8960, A4-9060 (50 words), record +135 / +140, A4-8814 */
  grid: number[]; flag: number; force: number[]; pic: number; snd: number; sound: number;
  /** the meeting's generator and the bytes it has written, before the call (the engine runs the scene on them: the view plays the call from there) */
  rng: [number, number, number]; over: [number, number][];
}
const TIMED = new Set<NpcOpKind>(['open', 'slide', 'pause']);

/** the meeting's picture calls in order, from a replay of the meeting over `base` (an error ends the list where it stood) */
export function npcTimeline(base: W6Bytes, info: NpcInfo, deps: NpcDeps): NpcOp[] {
  const ops: NpcOp[] = [];
  const hooks = (m: MenuBytes, rng: W6Rng): NpcSceneHooks => {
    const words = (k: NpcOpKind, a = 0, b = 0): NpcOp => {
      const u = (d: number) => m.u16(A4 + d);
      return {
        k, a, b, grid: Array.from({ length: 10 }, (_, i) => u(D.grid + 2 * i)), flag: u(SD.flag), force: Array.from({ length: 50 }, (_, i) => u(SD.force + 2 * i)),
        pic: m.u8(A4 + SD.pic), snd: m.u8(A4 + SD.snd), sound: u(SD.sound), rng: [...rng.s] as [number, number, number], over: [...m.over],
      };
    };
    return {
      open: () => ops.push(words('open')),
      load: (pic, slot) => ops.push(words('load', pic, slot)),
      init: (slot, col) => ops.push(words('init', slot, col)),
      frame: () => ops.push(words('frame')),
      slide: flag => ops.push(words('slide', flag)),
      pause: n => ops.push(words('pause', n)),
    };
  };
  try { runNpc(base, info, deps, undefined, hooks); } catch { /* the engine refused that input: the list as it stood */ }
  return ops;
}

/** the engine's memory with the meeting's commit taken back (`undo`: the old bytes), for the replay of the meeting's last command */
export class UndoMem extends OverlayBytes {
  s16(a: number): number { return (this.u16(a) << 16) >> 16; }
  w32(a: number, v: number): void { this.w16(a, v >>> 16); this.w16(a + 2, v); }
}
/** `at` / `bytes`: the engine's memory before the commit; `shot`: the view the meeting is held in */
export interface NpcReplay { info: NpcInfo; at: Uint32Array; bytes: Uint8Array; shot?: ViewShot }
/** the state as it stood before the meeting's last command was committed: in the meeting, with its inputs (display only) */
export function stateBefore(st: W6State, r: NpcReplay): W6State {
  const m = new Mem({}, true);
  r.at.forEach((a, k) => m.b.set(a, r.bytes[k]!));
  return { ...st, m, mode: 'npc', npc: r.info };
}

type Ev = { what: string; replay?: unknown };
/** a meeting's end with its replay */
export const meetingEnd = (e: Ev): boolean => (e.what === 'npc-left' || e.what === 'npc-fight') && !!e.replay;

/** what a command brought, one meeting at a time: the events up to a meeting's end first, the rest (the place a script put the party, a scan there, the next meeting) once its scene has played */
export class MeetingQueue<E extends Ev> {
  private later: E[] = [];
  /** `playing`: the scene of an ended meeting still runs; `scan`: a cell scan or a message box does. `released`: what waited behind a meeting comes now */
  take(evs: readonly E[], playing: boolean, scan: boolean): { evs: readonly E[]; released: boolean } {
    if (playing || (scan && this.later.length)) { this.later.push(...evs); return { evs: [], released: false }; }
    const released = this.later.length > 0, all = released ? [...this.later.splice(0), ...evs] : evs, k = all.findIndex(meetingEnd);
    if (k < 0 || k + 1 === all.length) return { evs: all, released };
    this.later = all.slice(k + 1);
    return { evs: all.slice(0, k + 1), released };
  }
  get waiting(): boolean { return this.later.length > 0; }
}

type Cur = { kind: 'slide'; gen: Generator<number, void, void> } | { kind: 'pause'; left: number };

export class W6NpcScene {
  readonly mem: UndoMem;
  private readonly rng: W6Rng;
  private readonly bank = new W6PicBank();
  private ops: NpcOp[] = [];
  private played = 0;
  private timedDone = 0;
  private cur: Cur | null = null;
  private opened = false;
  private acc = 0;
  /** the screen the frames draw into and present to, and the 3D view's indices (176 x 112) for the redraw */
  target: { screen: W6Screen; windows: W6PlayWindows } | null = null;
  viewPixels: (() => Uint8Array | null) | null = null;
  /** sounds the scene asked for (in order; the shell plays them through `onSound`) */
  readonly sounds: number[] = [];
  onSound: ((n: number) => void) | null = null;
  /** the state the screen is built from while the meeting's last command plays (after it ended in the engine) */
  ending: W6State | null = null;
  private st: W6State;
  private deps: ReturnType<typeof npcDeps>;

  constructor(st: W6State) {
    this.st = st; this.deps = npcDeps(st);
    this.mem = new UndoMem(st.m);
    this.rng = new W6Rng(seedToRng((st.seed ^ 0x2545f491) >>> 0));
    // the scene's own entries (LAB_1A13 allocates them; the meeting's are in its replay memory), an empty grid, slots 4..6 free, phase -2
    const m = this.mem;
    for (let k = 0; k < 12; k++) { m.w32(A4 + D.scene + 4 * k, SCENE_BASE + 32 * k); m.w8(SCENE_BASE + 32 * k + 20, 0xff); }
    for (let i = 0; i < 10; i++) m.w16(A4 + D.grid + 2 * i, 0);
    for (let s = 4; s < 7; s++) { m.w8(A4 + D.slotUsed + s, 0); m.w8(A4 + D.slotPic + s, 0xff); }
    m.w16(A4 + D.phase, 0xfffe);
  }

  private ctx(): W6SceneCtx {
    const self = this;
    return {
      m: this.mem, a4: A4, bank: this.bank, get draw() { return self.target?.screen.draw ?? new Uint8Array(4 * PLANE); }, plane: PLANE,
      io: {
        random: n => this.rng.random(n),
        redraw: () => {
          const t = this.target, px = this.viewPixels?.();
          if (!t || !px) return;
          const d = t.screen.draw, R = VIEW_RECT;
          for (let p = 0; p < 4; p++) for (let y = 0; y < R.h; y++) for (let xb = 0; xb < R.w / 8; xb++) {
            let v = 0;
            for (let b = 0; b < 8; b++) if ((px[y * R.w + xb * 8 + b]! >> p) & 1) v |= 0x80 >> b;
            d[p * PLANE + (R.y + y) * 40 + (R.x >> 3) + xb] = v;
          }
          t.screen.uncover(R.x, R.y, R.w, R.h);
        },
        present: () => { const t = this.target; if (t && !this.covered()) t.screen.present(t.windows.view); },
        sound: n => { this.sounds.push(n); this.onSound?.(n); },
        wait: () => {},
        section8: p => this.deps.section8(p),
        picFile: p => this.deps.picFile(p),
        entryLine: id => {
          const t = this.target;
          if (!t) return;
          t.screen.fillDivider(t.windows.row18, t.windows.row18, 1);
          centred(t.screen, t.windows.row18, this.st.world.msg?.(id) ?? '', 0, 0x12);
        },
      },
    };
  }

  /** the meeting's calls as the engine state stands; `fast`: what is new plays at once (a view made mid-meeting) */
  update(st: W6State, ops: NpcOp[], fast = false): void {
    this.st = st; this.mem.base = this.ending ? this.ending.m : st.m; this.deps = npcDeps(st);
    this.ops = ops;
    if (this.played > ops.length) this.played = ops.length;
    if (fast) this.flush();
  }

  /** the meeting ended in the engine: play its last command from the state before the commit */
  finish(st: W6State, r: NpcReplay): void {
    this.ending = stateBefore(st, r);
    this.update(st, npcTimeline(this.ending.m, r.info, npcDeps(st)));
  }

  /** the timed call being played (its index among the timed calls), for the screen's replay stop; undefined when the scene is idle */
  stage(): number | undefined {
    if (this.cur) return this.timedDone;
    for (let i = this.played; i < this.ops.length; i++) if (TIMED.has(this.ops[i]!.k)) return this.timedDone;
    return undefined;
  }
  busy(): boolean { return this.stage() !== undefined; }
  /** in a pause (a click or Return ends it) */
  pausing(): boolean { return this.cur?.kind === 'pause'; }
  /** a click or Return during a pause (LAB_1796's mouse and key tests) */
  skip(): void { if (this.cur?.kind === 'pause') this.cur.left = 0; }

  /** apply the calls up to the next timed one (they take no time), then start it */
  private next(): boolean {
    const c = this.ctx(), m = this.mem;
    const op = this.ops[this.played++]!;
    // the meeting's state before the call, as the engine ran it: the view's idle steps since the last call are display only
    m.over.clear();
    for (const [a, v] of op.over) m.over.set(a, v);
    this.rng.s.splice(0, 3, ...op.rng);
    m.w16(A4 + SD.flag, op.flag);
    op.force.forEach((x, i) => m.w16(A4 + SD.force + 2 * i, x));
    switch (op.k) {
      case 'open':
        // LAB_194A from the picture on (its sound choice was made: `op.sound`)
        m.w8(A4 + SD.rec + 135, op.pic); m.w8(A4 + SD.rec + 140, op.snd); m.w16(A4 + SD.sound, op.sound);
        this.opened = true;
        loadPicture(c, op.pic, 4); m.w16(A4 + D.grid, 4); initAnim(c, 4, 0);
        this.cur = { kind: 'slide', gen: slideSteps(c, 0) };
        break;
      case 'load': loadPicture(c, op.a, op.b); break;
      case 'init': initAnim(c, op.a, op.b); break;
      case 'frame': op.grid.forEach((x, i) => m.w16(A4 + D.grid + 2 * i, x)); frame(c); this.opened = true; break;
      case 'slide': this.cur = { kind: 'slide', gen: slideSteps(c, op.a) }; break;
      case 'pause': this.cur = { kind: 'pause', left: pauseSteps(op.a) }; break;
    }
    return true;
  }

  /** what a whole frame cost (from the entries it drew: an empty one two timer requests) */
  private frameMs(): number {
    let empty = 0;
    for (let k = 0; k < 12; k++) if (this.mem.u8(this.mem.u32(A4 + D.scene + 4 * k) + 20) === 0xff) empty++;
    return 40 + 2 + 4 + empty * 20 + (12 - empty) * 12;
  }

  /** play everything now (no timing) */
  private flush(): void {
    for (let guard = 0; guard < 100000; guard++) {
      if (this.cur?.kind === 'slide') { if (this.cur.gen.next().done) { this.cur = null; this.timedDone++; } continue; }
      if (this.cur?.kind === 'pause') { this.cur = null; this.timedDone++; continue; }
      if (this.played >= this.ops.length) break;
      this.next();
    }
  }

  /** a window lies over the view (the closing text LAB_1835 fills the screen, and its wait loop runs no scene step): the picture stands still behind it */
  covered(): boolean { const t = this.target; return !!t && !t.screen.owns(t.windows.view, t.windows.view.x, t.windows.view.y); }

  /** a whole frame now (after the screen was rebuilt) */
  draw(): void { if (this.target && this.opened) frame(this.ctx()); }

  /** advance by `dtMs`: the slides and pauses in order, then idle scene steps; true when the picture changed */
  tick(dtMs: number): boolean {
    if (!this.target) return false;
    if (this.covered() && !this.busy()) { this.acc = 0; return false; }
    this.acc = Math.min(this.acc + dtMs, 1000);
    let changed = false;
    for (let guard = 0; guard < 2000 && this.acc > 0; guard++) {
      const c = this.ctx();
      if (this.cur?.kind === 'slide') {
        const r = this.cur.gen.next();
        if (r.done) { this.cur = null; this.timedDone++; continue; }
        this.acc -= this.frameMs(); changed = true; continue;
      }
      if (this.cur?.kind === 'pause') {
        if (this.cur.left <= 0) { this.cur = null; this.timedDone++; changed = true; continue; }
        this.acc -= stepMs(c); frameStep(c); this.cur.left--; changed = true; continue;
      }
      if (this.played < this.ops.length) { this.next(); changed = true; continue; }
      if (!this.opened) { this.acc = 0; break; }
      this.acc -= stepMs(c); frameStep(c); changed = true;
    }
    return changed;
  }
}
