/**
 * MM1 remake round 4 (`mm1-remake-battle-screen`, docs/mm1/remake-plan.md): the encounter and the battle run from the image (runtime.ts, the
 * phases `PHASES`), so the game's own display routines draw them. This file names where the running battle waits for a key, from the return
 * address of its `wait_` call (code-read: every `call wait_` between `combat` 0x9736 and the end of `comcast`, plus the spell handlers).
 */
import type { Site } from '../round.ts';

/** return address of `call wait_` -> what the battle asks for */
const WAITS: Record<number, Site> = {
  0x980c: 'command',      // getcharg: the member's option line
  0x9974: 'exchange',     // gostca's E: the member to swap with
  0xa2e2: 'fightTarget',  // figatt: which monster (F)
  0xa35a: 'shootTarget',  // shootatt: which monster (S)
  0xb6b7: 'delay',        // delay1: the delay digit (D)
  0xc19e: 'view',         // doqr: quick reference
  0xc1f1: 'view',         // doview: a member's sheet
  0xc651: 'use',          // useitem: which item (U)
};

/** the battle's key wait at return address `at` (the spell code - `comcast` 0xC7C7..0xCC00 and the handlers 0x8794..0x9736 - is 'cast') */
export function siteOf(at: number): Site {
  if (WAITS[at]) return WAITS[at];
  if ((at >= 0xc7c7 && at < 0xcc00) || (at >= 0x8794 && at < 0x9736)) return 'cast';
  return 'command';
}
