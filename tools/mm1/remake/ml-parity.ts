/**
 * Test helpers (no run-time use): the main loop's ported code (mainloop.ts, explore-keys.ts, sheet.ts, sheet-items.ts) against the same engine running the
 * image (`mm1Oracle.image`), command by command from a new game: events, memory, video, frames, the view, the key wait, the sound clock relative to the start.
 * Needs the user's files (`have`); the callers skip without them.
 */
import { deepStrictEqual, strictEqual, ok } from 'node:assert';
import { createHash } from 'node:crypto';
import { Mm1Engine, mm1Oracle, type Mm1Cmd, type Mm1State, type Mm1World, type Mm1NewGame } from './engine';
import { haveRetail, retailFiles } from './node-files';

export const have = haveRetail();
let world: Mm1World;
export const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
export const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
export const withImage = <T>(f: () => T): T => { mm1Oracle.image = true; try { return f(); } finally { mm1Oracle.image = false; } };
export function digest(st: Mm1State) {
  const v = st.video;
  return { mode: st.mode, ds: sha1(st.mem.ds.slice(0, 0xf000)), cs: sha1(st.mem.cs), planes: v.planes.map(p => sha1(p)), back: sha1(v.back), shp: v.shp.map(b => sha1(b)),
    frames: (st.frames ?? []).map(f => [f.units, f.via, sha1(f.planes)]), view: JSON.stringify(Mm1Engine.view(st)), kind: st.event?.kind, waitAt: st.event?.waitAt, roster: st.roster };
}
export const clock = (st: Mm1State) => st.clip!.clock;
export const K = (key: number, polls?: number): Mm1Cmd => ({ kind: 'key', key, polls });

/** both paths from the same town start; each command on both, compared after every one */
export function play(seed: number, town: number | Mm1NewGame, cmds: Mm1Cmd[], prep?: (st: Mm1State) => void) {
  const o = typeof town === 'number' ? { town } : town;
  const a = Mm1Engine.newGame(W(), seed, o);
  const b = withImage(() => Mm1Engine.newGame(W(), seed, o));
  if (prep) { prep(a); prep(b); }
  deepStrictEqual(digest(a), digest(b));
  const d0 = clock(a) - clock(b);
  const events: string[] = [];
  for (const [i, c] of cmds.entries()) {
    const ea = Mm1Engine.step(a, [c]);
    for (const e of ea) events.push(e.what);
    const eb = withImage(() => Mm1Engine.step(b, [c]));
    strictEqual(JSON.stringify(ea), JSON.stringify(eb), `seed ${seed} events at ${i}`);
    // an encounter (rest's ambush): the battle driver (P3) has its own bounds (battle-driver.test, port-parity.test); compared up to here
    if (a.mode === 'greeting' || a.mode === 'battle') { strictEqual(b.mode, a.mode); break; }
    deepStrictEqual(digest(a), digest(b), `seed ${seed} state at ${i}`);
    // the clocks' offset stays what it was at the start (floating-point drift only: one instruction is 25 clocks)
    ok(Math.abs(clock(a) - clock(b) - d0) < 1, `seed ${seed} clock offset at ${i}`);
    strictEqual(JSON.stringify(a.clips?.plays ?? []), JSON.stringify(b.clips?.plays ?? []), `seed ${seed} sounds at ${i}`);
  }
  return { a, b, events };
}

