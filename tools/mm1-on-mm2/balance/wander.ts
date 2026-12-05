/**
 * MM1 on the MM2 engine, round R5 (docs/mm1-on-mm2/design.md 4.5 "Wandering timing", 8 R5): wandering fights per explored square, by a scripted walk.
 *
 * MM1 rolls 1 in getod(0x1D) on every step taken (`Step` CODE+0x4DE9 / 0x4EA5, harness; turns do not roll). MM2 rolls 1 in attrib +0x09 after every
 * command that did **not** move the party, off an event square (rules10 main loop, harness, game-rules 20.2), and on a set-10 overland screen only on
 * water. The walk (a seeded random walk over MM1's own refusals: forward when the face is open with probability 3/4, else a turn; a screen edge counts
 * as a wall) counts steps S, turns T, turns off event squares T_off and steps onto land S_land until 95% of the squares it can reach are seen (or 600
 * actions find nothing new: the counts stop at the last new square; a shut-in entry square gives way to the square of largest reach). Then:
 * - wander knob: MM1's fights per square S / n1 = MM2's T_off / n2, so n2 = n1 * T_off / S (clamped 1..255);
 * - a set-10 sector gets `extra` = S_land / n1 squares flagged as no-triplet event cells (each one MM2 random fight, once): the land fights MM2's water
 *   rule cannot give.
 * The walk policy is the model's (hyp: a player's turn / step ratio differs); it is the same walk on both sides.
 */
import { mm1Blocked, isOverland, DX, DY, type Mm1Data } from '../world.ts';
import { CLASS_WATER, WATER_SET } from '../tables/overland.ts';

export interface Walk { squares: number; steps: number; turns: number; turnsOff: number; stepsLand: number }
export function walkScreen(d: Mm1Data, s: number, map: Uint8Array, classOf: Uint8Array, start: [number, number], seed = 1, budget = 6000): Walk {
  const sc = d.screens[s];
  let r = seed >>> 0 || 1;
  const rnd = () => { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r / 0x100000000; };
  // the squares reachable by MM1's forward steps inside the screen; an entry square shut in (a small pocket: a water or walled entry) gives way to the
  // square with the largest reach
  const reachOf = (st: number) => {
    const reach = new Set<number>([st]), q = [st];
    while (q.length) {
      const c = q.pop()!;
      for (let f = 0; f < 4; f++) {
        if (mm1Blocked(sc, c, f)) continue;
        const x = (c & 15) + DX[f], y = (c >> 4) + DY[f];
        if (x < 0 || x > 15 || y < 0 || y > 15) continue;
        const n = (y << 4) | x;
        if (!reach.has(n)) { reach.add(n); q.push(n); }
      }
    }
    return reach;
  };
  let st0 = (start[1] << 4) | start[0], reach = reachOf(st0);
  if (reach.size < 16) for (let c = 0; c < 256; c++) { const r2 = reachOf(c); if (r2.size > reach.size) { reach = r2; st0 = c; } }
  const seen = new Set<number>();
  let c = st0, f = 0, steps = 0, turns = 0, turnsOff = 0, stepsLand = 0;
  seen.add(c);
  const event = (cell: number) => (map[s * 512 + 256 + cell] & 0x80) !== 0;
  const water = (cell: number) => isOverland(s) && classOf[s * 256 + cell] === CLASS_WATER;
  // counts up to the last new square (a walk caught behind a one-way face stops adding squares; its turns there would count no exploring)
  let last = { steps: 0, turns: 0, turnsOff: 0, stepsLand: 0 }, idle = 0;
  for (let n = 0; n < budget && seen.size < 0.95 * reach.size && idle < 600; n++) {
    idle++;
    const x = (c & 15) + DX[f], y = (c >> 4) + DY[f];
    const open = !mm1Blocked(sc, c, f) && x >= 0 && x <= 15 && y >= 0 && y <= 15;
    if (open && rnd() < 0.75) {
      c = (y << 4) | x; steps++;
      if (!water(c)) stepsLand++;
      if (!seen.has(c)) { seen.add(c); idle = 0; last = { steps, turns, turnsOff, stepsLand }; }
    } else {
      f = (f + (rnd() < 0.5 ? 1 : 3)) & 3; turns++;
      if (!event(c)) turnsOff++;
    }
  }
  return { squares: seen.size, ...last };
}
/** the knobs a walk gives: MM2's wander byte and the extra squares (set-10 sectors only) */
export function wanderKnobs(n1: number, w: Walk, set: number): { wander: number; extra: number } {
  if (w.steps < 20) return { wander: n1, extra: 0 };   // no walk to speak of: MM1's byte kept
  const wander = Math.max(1, Math.min(255, Math.round((n1 * w.turnsOff) / Math.max(1, w.steps))));
  const extra = set === WATER_SET ? Math.round(w.stepsLand / Math.max(1, n1)) : 0;
  return { wander, extra };
}
