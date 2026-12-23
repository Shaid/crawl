/**
 * The W6 remake's treasure module (mode 'chest', game-rules sections 40 and 41): LAB_1B3A (victory.ts, harness-checked) with the chest screen
 * LAB_1D5C (chest-screen.ts) driven by the player's keys and clicks. `flow` says where it is entered: a won fight ('won', state 0xf), a treasure
 * spot ('spot', state 0x15), the treasure step alone ('chest', a debug command) or the hand-out alone ('handout', saves from before the
 * hand-out screen).
 *
 * As the NPC meeting and SPELL / USE (camp-run.ts) the run sits on a copy-on-write layer over the engine's memory and on its own copy of
 * the generator, from the state it began in (`ChestScreenInfo`) with the inputs given so far; nothing reaches the engine state until the
 * screen returns. A save holds only the info; a restore replays it.
 *
 * Engine choices (not the game's): mouse mode (or the options menu's last input mode); a pause LAB_1B62 runs all its passes (the player
 * does not cut it short) and stores no input; an input wait runs no idle pass (a player who answers at once), so the chest picture's frame
 * and the ambient sound's draws at a wait do not depend on the player's time. The shell shows both as previews that are not committed.
 */
import { W6Rng } from '../rules';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import { W6PicBank, SLOT_OFFSETS, D as SCENE, SEC8_SIZE } from '../combat-screen';
import { chestSetup, CHEST_SLOTS, type ChestGen, type ChestInput, type ChestWait } from '../chest-screen';
import { VD, foundNames, handOut, treasureStep, victoryScreen, type VictoryCtx } from '../victory';
import type { MenuInput } from '../combat-menu';
import { MenuBytes, inputMode } from './menu';
import { headlessNpcTarget, type NpcTarget } from './npc-run';
import { A4 } from './image';

/** where the chest's record is put (the game's local of LAB_1D76) */
export const CHEST_ADDR = 0x4a0000;

export type TreasureFlow = 'won' | 'spot' | 'chest' | 'handout';
/** `rec`: the treasure record (section 7), empty without a treasure */
export interface ChestScreenInfo { rng0: [number, number, number]; inputs: MenuInput[]; mouse: number; rec: number[]; flow: TreasureFlow }
export interface ChestRun {
  mem: MenuBytes; rng: W6Rng; wait: ChestWait | null; done: boolean; fx: Effect[]; target: NpcTarget;
  /** the pauses reached, in order: their passes and the number of effects made before each */
  pauses: { n: number; at: number }[];
}
export interface ChestDeps {
  msg: (id: number) => string | undefined;
  item: (id: number) => Uint8Array;
  section8: (pic: number) => Uint8Array | undefined;
  picFile: (pic: number) => Uint8Array | undefined;
}
/** where a preview stops: the pause number `pause` after `passes` passes, or the pending input wait after `passes` idle passes */
export interface ChestPreview { pause?: number; passes: number; view?: () => void }

/** the .PIC slots the chest screen draws from, as the start-up leaves them */
function chestBank(m: W6Bytes, deps: ChestDeps): W6PicBank {
  const bank = new W6PicBank();
  for (const [slot, pic] of CHEST_SLOTS) {
    const f = deps.picFile(pic), r = deps.section8(pic);
    if (r) for (let k = 0; k < SEC8_SIZE; k++) m.w8(A4 + SCENE.slotRec + slot * SEC8_SIZE + k, r[k] ?? 0);
    if (f) bank.buf.set(f.subarray(0, slot === 0 ? 0x1c00 : 0x1400), SLOT_OFFSETS[slot]!);
  }
  return bank;
}

function* flowOf(c: VictoryCtx, flow: TreasureFlow): ChestGen<void> {
  const w = (d: number, v: number) => c.m.w16(A4 + d, v);
  if (flow === 'won' || flow === 'spot') { w(VD.state, flow === 'won' ? 0xf : 0x15); yield* victoryScreen(c); return; }
  chestSetup(c);
  if (flow === 'chest') { w(VD.after, 0xf); yield* treasureStep(c); } else { foundNames(c); yield* handOut(c); }
}

/** run the module over `base` from `info` to its next input wait (or its end) */
export function runChest(base: W6Bytes, info: ChestScreenInfo, deps: ChestDeps, target?: NpcTarget, preview?: ChestPreview, redraw?: () => void): ChestRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const fx: Effect[] = [];
  m.w16(A4 - 18598, info.mouse);
  for (const d of [-3120, -3118, -3130, -3132, -3134]) m.w16(A4 + d, 0);
  const c: VictoryCtx = { recAt: CHEST_ADDR, treasure: () => Uint8Array.from(info.rec), s: t.screen, ws: t.windows, m, a4: A4, msg: deps.msg, random: (n) => rng.random(n), item: deps.item, fx, bank: chestBank(m, deps), redraw: redraw ?? (() => {}) };
  const g = flowOf(c, info.flow);
  const pauses: { n: number; at: number }[] = [];
  let k = 0;
  const at = (wait: ChestWait | null): ChestRun => ({ mem: m, rng, wait, done: wait === null, fx, target: t, pauses });
  for (let r = g.next(); ;) {
    if (r.done) return at(null);
    const w = r.value;
    if (w.kind === 'delay') {
      const n = pauses.push({ n: w.n!, at: fx.length }) - 1;
      if (preview?.pause === n) { g.next({ hold: preview.passes }); return at(w); }
      r = g.next({ tick: w.n! } as ChestInput);
      continue;
    }
    if (k >= info.inputs.length) {
      if (preview && preview.pause === undefined && preview.passes > 0) r = g.next({ tick: preview.passes } as ChestInput);
      return at(r.done ? null : r.value);
    }
    const inp = info.inputs[k++]!;
    inputMode(m, inp);
    r = g.next(inp);
  }
}
