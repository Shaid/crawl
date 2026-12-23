/**
 * The W6 remake's SPELL and USE outside combat (states 0x13 / 0x14, game-rules section 29, pass 24): the game's LAB_1DA6 -> LAB_1F67 / LAB_1F42
 * (camp-magic.ts, harness-checked) driven by the player's keys and clicks.
 *
 * As the NPC meeting (npc-run.ts) the run sits on a copy-on-write layer over the engine's memory and on its own copy of the generator, from the
 * state it began in (`CampInfo.rng0`) with the inputs given so far; nothing reaches the engine state until LAB_1DA6 returns, then its writes and
 * the generator are committed. A save holds only `CampInfo`; a restore replays it. The engine runs it on a screen without fonts; the shell
 * replays the same inputs on its live screen (screen-view.ts).
 *
 * The options menu LAB_0898 sets the state (its SPELL / USE items with the member pick LAB_0768 and the gate LAB_081A: options-run.ts, pass 25);
 * the engine's debug `cast` / `use` commands name the member and apply LAB_081A's gate (`campGate`) and USE's carried-rows test themselves.
 *
 * Engine choices (not the game's): mouse mode (A4-18598 = 1, or the options menu's last input mode); the pause LAB_1DBE stores no input (its wait
 * is answered at once, the shell plays it); an answered wait runs no idle step (a player who answers at once: the torch frame and the
 * ambient sound's draws at a wait depend on the player's time in the game).
 *
 * WIZARD EYE's map LAB_1E58 (wizard-eye.ts, game-rules 43) is an input wait: Return or, in mouse mode, a click ends it. The engine runs one pass of its
 * loop per input (without the picture file); the shell gives the picture and the 3D view and draws a pass again when the view's frame changes.
 */
import { W6Rng } from '../rules';
import type { Effect } from '../combat';
import { W6PicBank, D as SCENE, type W6Bytes } from '../combat-screen';
import { EYE_SLOT } from '../wizard-eye';
import { campState, type CampInput, type CampWait } from '../camp-magic';
import { MenuBytes, inputMode } from './menu';
import { headlessNpcTarget, type NpcTarget } from './npc-run';
import { A4 } from './image';

export interface CampInfo { rng0: [number, number, number]; inputs: CampInput[]; kind: 'cast' | 'use'; who: number; mouse: number }
export interface CampRun { mem: MenuBytes; rng: W6Rng; wait: CampWait | null; done: boolean; fx: Effect[]; target: NpcTarget }
export interface CampDeps {
  msg: (id: number) => string | undefined; item: (id: number) => Uint8Array;
  /** LoadRecord(8, pic); MON<NN>.PIC (only where the map is drawn) */
  section8?: (pic: number) => Uint8Array | undefined; picFile?: (pic: number) => Uint8Array | undefined;
}

const s16 = (v: number) => (v << 16) >> 16;
/** LAB_081A(member) (CODE+0x12676): the member may act (condition 0, not asleep / paralysed: +292 and +293 clear); else sound 0 */
export function campGate(m: W6Bytes, who: number): boolean {
  const p = A4 - 17922 + who * 0x1b0;
  return m.u8(p + 417) === 0 && m.u8(p + 292) === 0 && m.u8(p + 293) === 0;
}
/** LAB_0898 case 3 (USE): the member carries something worn (record +428 > 0) */
export const canUse = (m: W6Bytes, who: number) => m.u8(A4 - 17922 + who * 0x1b0 + 428) > 0;

/** run SPELL / USE over `base` from `info` to its next input wait (or its end); `view` puts the 3D view into the screen's drawing BitMap (the map's background) */
export function runCamp(base: W6Bytes, info: CampInfo, deps: CampDeps, target?: NpcTarget, view?: () => void): CampRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const fx: Effect[] = [];
  m.w16(A4 - 18598, info.mouse);
  m.w16(A4 - 18610, info.kind === 'cast' ? 0x13 : 0x14);
  m.w16(A4 - 15304, info.who);
  m.w8(A4 + SCENE.slotPic + EYE_SLOT, 0xff);   // the bank below is new: whatever picture the slot cache names is not in it (a new game's memory says 0, the map's own)
  const g = campState({ s: t.screen, ws: t.windows, m, a4: A4, msg: deps.msg, random: (n) => rng.random(n), item: deps.item, fx,
    eye: { bank: new W6PicBank(), section8: deps.section8, picFile: deps.picFile, view } });
  let k = 0;
  for (let r = g.next(); ;) {
    if (r.done) return { mem: m, rng, wait: null, done: true, fx, target: t };
    const w = r.value;
    if (w.kind !== 'input') { r = g.next({ tick: true }); continue; }
    if (k >= info.inputs.length) return { mem: m, rng, wait: w, done: false, fx, target: t };
    const inp = info.inputs[k++]!;
    inputMode(m, inp);
    r = g.next(inp);
  }
}
/** the messages and calls a run reported, for the engine's events: the result line (LAB_1E02), WIZARD EYE (LAB_1E58) */
export function campText(fx: readonly Effect[]): { line: number | null; eye: number | null } {
  let line: number | null = null, eye: number | null = null;
  for (const [n, a] of fx) {
    if (n === 'LAB_1E02') line = parseInt(a.slice(0, 4), 16);
    if (n === 'LAB_1E58') eye = s16(parseInt(a.slice(0, 4), 16));
  }
  return { line, eye };
}
