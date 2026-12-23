/**
 * The W6 remake's chest screen (mode 'chest', game-rules section 40): LAB_1DA4's preparation and LAB_1D5C (chest-screen.ts, harness-checked)
 * driven by the player's keys and clicks.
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
import { chestSetup, chestScreen, CHEST_SLOTS, type ChestInput, type ChestWait, type ChestCtx } from '../chest-screen';
import type { MenuInput } from '../combat-menu';
import { MenuBytes } from './menu';
import { headlessNpcTarget, type NpcTarget } from './npc-run';
import { A4 } from './image';

/** the pause setting A4-18604 as the game's start-up leaves it (CODE+0x48c8; the engine's image holds 0: TODO w6-delay-word) */
const DELAY = 16;
/** where the chest's record is put (the game's local of LAB_1D76) */
export const CHEST_ADDR = 0x4a0000;

export interface ChestScreenInfo { rng0: [number, number, number]; inputs: MenuInput[]; mouse: number; rec: number[] }
export interface ChestRun {
  mem: MenuBytes; rng: W6Rng; wait: ChestWait | null; done: boolean; ret: number | null; fx: Effect[]; target: NpcTarget;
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

/** run the chest screen over `base` from `info` to its next input wait (or its end) */
export function runChest(base: W6Bytes, info: ChestScreenInfo, deps: ChestDeps, target?: NpcTarget, preview?: ChestPreview, redraw?: () => void): ChestRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const fx: Effect[] = [];
  m.w16(A4 - 18598, info.mouse);
  m.w16(A4 - 18604, DELAY);
  info.rec.forEach((b, k) => m.w8(CHEST_ADDR + k, b));
  for (const d of [-3120, -3118, -3130, -3132, -3134]) m.w16(A4 + d, 0);
  const c: ChestCtx = { s: t.screen, ws: t.windows, m, a4: A4, msg: deps.msg, random: (n) => rng.random(n), item: deps.item, fx, bank: chestBank(m, deps), redraw: redraw ?? (() => {}) };
  chestSetup(c);
  const g = chestScreen(c, CHEST_ADDR);
  const pauses: { n: number; at: number }[] = [];
  let k = 0;
  const at = (wait: ChestWait | null, ret: number | null): ChestRun => {
    if (ret !== null) { m.over.delete(A4 - 18604); m.over.delete(A4 - 18603); }   // the start-up's value is not this screen's to commit
    return { mem: m, rng, wait, done: ret !== null, ret, fx, target: t, pauses };
  };
  for (let r = g.next(); ;) {
    if (r.done) return at(null, r.value);
    const w = r.value;
    if (w.kind === 'delay') {
      const n = pauses.push({ n: w.n!, at: fx.length }) - 1;
      if (preview?.pause === n) { g.next({ hold: preview.passes }); return at(w, null); }
      r = g.next({ tick: w.n! } as ChestInput);
      continue;
    }
    if (k >= info.inputs.length) {
      if (preview && preview.pause === undefined && preview.passes > 0) r = g.next({ tick: preview.passes } as ChestInput);
      return at(r.done ? null : r.value, r.done ? r.value : null);
    }
    r = g.next(info.inputs[k++]!);
  }
}
