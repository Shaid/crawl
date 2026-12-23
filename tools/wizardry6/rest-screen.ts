/**
 * Wizardry 6 (Amiga): the rest screen, LAB_0808 (CODE+0x12456) as the player sees it (game-rules section 39, pass 33): the row-18 line, the member boxes
 * each minute, the wait LAB_0784 (CODE+0x10fb4) with its idle step (torch and view, ambient sounds) and the two ways to end the rest early. The rules of
 * the rest itself are `restMinutes` (itemuse.ts, harnessed in section 10); this module is checked against the game with the screen running
 * (`oracle/rest.py`, `__tests__/rest.test.ts`).
 *
 * LAB_0784(10) is 50 passes. Each pass: a mouse button ends the rest; else a waiting key is read and Return ends the rest (other keys are lost); else
 * every tenth pass the torch frame flips and the view is redrawn, and the passes between call LAB_072B (Random(40) <= 0: sound Random(3) + 10). After
 * each minute one more key test (keyboard only). The passes draw from the game's generator, so a rest on screen uses more of it than the rules alone.
 */
import type { Effect } from './combat';
import { restMinutes } from './itemuse';
import { stripMessage } from './msgwin';
import { memberBox, type W6Screen, type W6PlayWindows, type W6StatusTables } from './screen';
import type { Ctx } from './planner';

export const REST_MSG = 0x7f4;
/** the effect name of an ambient sound of the wait loop (LAB_072B); its argument is the sound */
export const AMBIENT = 'LAB_072B';
/** passes of one LAB_0784(10) */
export const REST_PASSES = 50;
const TICK = -11722, TORCH = -11736, STOPPED = -10886, REC = -17922, POS = -15318, RS = 0x1b0;
const s16 = (v: number) => (v << 16) >> 16;

export interface RestCtx {
  ctx: Ctx; s: W6Screen; ws: W6PlayWindows; tables: W6StatusTables; msg(id: number): string | undefined; fx: Effect[];
}
/** `pass`: a wait-loop pass is about to read the mouse and the keys; `poll`: the key test after a minute. The driver answers true when the player ended
 * the rest there (Return, or for a pass a mouse button) */
export type RestStep = { kind: 'pass' } | { kind: 'poll' };

export function* restScreen(c: RestCtx): Generator<RestStep, number, boolean | undefined> {
  const { ctx, s, ws, tables, msg, fx } = c, { m, a4, rng } = ctx;
  const W = (d: number) => s16(m.u16(a4 + d));
  // the member boxes are drawn where the game calls LAB_0751, from the record as it is then (the loop writes the same bytes again later)
  const sink: Effect[] = [];
  sink.push = (...effects: Effect[]): number => {
    for (const e of effects) {
      fx.push(e);
      if (e[0] !== 'LAB_0751') continue;
      const i = parseInt(e[1].slice(0, 4), 16);
      const rec = new Uint8Array(RS);
      for (let k = 0; k < RS; k++) rec[k] = m.u8(a4 + REC + i * RS + k);
      memberBox(s, ws, i, rec, W(POS + 2 * i), tables);
    }
    return fx.length;
  };
  stripMessage(s, ws, REST_MSG, msg);
  const g = restMinutes(ctx, sink);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
    if (r.value === 'poll') {
      if (yield { kind: 'poll' }) m.w16(a4 + STOPPED, 1);
      continue;
    }
    for (let n = 0; n < REST_PASSES; n++) {
      if (yield { kind: 'pass' }) { m.w16(a4 + STOPPED, 1); break; }
      if (W(TICK) === 0) { m.w16(a4 + TORCH, (W(TORCH) + 1) % 2); fx.push(['jt-32358', '']); }
      else if (s16(rng.random(40)) <= 0) fx.push([AMBIENT, ((s16(rng.random(3)) + 10) & 0xffff).toString(16).padStart(4, '0')]);
      m.w16(a4 + TICK, (W(TICK) + 1) % 10);
    }
  }
}

/** the rest screen run through, the player ending it at pass or poll number `at` (counted together from 0; absent = never) */
export function runRest(c: RestCtx, at?: number): number {
  const g = restScreen(c);
  let n = 0;
  for (let r = g.next(); ;) {
    if (r.done) return r.value;
    r = g.next(n++ === at);
  }
}
