/**
 * The W6 remake's in-game puzzles (entity kinds 12 and 13, game-rules section 44): LAB_0674 / LAB_068C (puzzles.ts, harness-checked) driven by the
 * player's keys and clicks. The dungeon scan stops at the puzzle's slot (engine.ts `scanCell`) and goes on behind it when the puzzle ends.
 *
 * As the other screens (camp-run.ts) the run sits on a copy-on-write layer over the engine's memory and on its own copy of the generator, from the
 * state it began in (`PuzzleInfo.rng0`) with the inputs given so far; nothing reaches the engine state until the routine returns. A save holds only
 * `PuzzleInfo` (the player's own input); a restore replays it.
 *
 * What is right stays in the user's message data and in puzzles.ts: the run, its waits and its effects do not carry it.
 *
 * Engine choices (not the game's): mouse mode (or the options menu's last input mode); an answered wait runs no idle step.
 */
import { W6Rng } from '../rules';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import type { MenuInput } from '../combat-menu';
import { entityKind12, entityKind13, type PuzzleWait } from '../puzzles';
import { MenuBytes, inputMode } from './menu';
import { headlessNpcTarget, type NpcTarget } from './npc-run';
import { A4 } from './image';

export interface PuzzleInfo {
  rng0: [number, number, number]; inputs: MenuInput[]; mouse: number;
  /** the entity kind */
  kind: 12 | 13;
  /** what the scan it stands in belongs to: a step (the rest of the step follows) or a turn to a side an entity asked for */
  then: 'step' | 'turn';
}
export interface PuzzleRun { mem: MenuBytes; rng: W6Rng; wait: PuzzleWait | null; done: boolean; fx: Effect[]; target: NpcTarget }

/** run the puzzle at the scan's cursor (A4-18148) over `base` from `info` to its next wait (or its end) */
export function runPuzzle(base: W6Bytes, info: PuzzleInfo, msg: (id: number) => string | undefined, target?: NpcTarget): PuzzleRun {
  const m = new MenuBytes(base), t = target ?? headlessNpcTarget(msg), rng = new W6Rng(info.rng0), fx: Effect[] = [];
  m.w16(A4 - 18598, info.mouse);
  // the key string A4-10874 = message 0x7d1 (LAB_0764 writes it when the play screen is set up), as options-run.ts
  const keys = Array.from(msg(0x7d1) ?? '', (ch) => ch.charCodeAt(0) & 0xff);
  if (m.u8(A4 - 10874) === 0) { keys.forEach((b, k) => m.w8(A4 - 10874 + k, b)); m.w8(A4 - 10874 + keys.length, 0); }
  const g = (info.kind === 12 ? entityKind12 : entityKind13)({ s: t.screen, ws: t.windows, m, a4: A4, msg, random: (n) => rng.random(n), fx });
  let k = 0;
  for (let r = g.next(); ;) {
    if (r.done) return { mem: m, rng, wait: null, done: true, fx, target: t };
    if (k >= info.inputs.length) return { mem: m, rng, wait: r.value, done: false, fx, target: t };
    const inp = info.inputs[k++]!;
    inputMode(m, inp);
    r = g.next(inp);
  }
}
