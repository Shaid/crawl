/**
 * MM1 on the MM2 engine, R7 play audit (docs/mm1-on-mm2/play-audit-2026-12.md): the classic fuzzer (tools/mm-classic/fuzz.ts) driving this mode. The driver is
 * MM2's (`Mm2Driver`: the original-mode adapter's listed actions, the debug openings) on the built world, with every engine call going through `M1m2Engine`
 * (its HP command, the save fingerprint). Starts: MM2's front end (a new game as the shell starts it), and Sorpigal / a cave / the overland with MM2's own
 * roster as the party (a world built with `roster: 'mm2'`, debug). The control room opening is dropped (MM2's endgame, not reachable in this world). No
 * remaster: the mode's shell view is the MM1 walker (no clickable regions), so `--mouse` does not apply. Never types words (the parent's rules: no letters or
 * digits at an event's typed line; gates by reference get only the adapter's keys, never a word).
 *
 * Run by hand (one process; both titles' files in data/):  npx tsx tools/mm1-on-mm2/fuzzer.ts [--seed N] [--steps N] [--episode N] [--minimize]
 */
import { Mm2Driver, fuzz, type Ctx, type FuzzOpts } from '../mm-classic/fuzz';
import type { MmAction } from '../mm-classic/model';
import type { Mm2State, Mm2Cmd } from '../mm2/remake/engine';
import { M1m2Engine } from './shell-entry';
import { builtWorld, haveBoth } from './node-files';
import type { M1m2World } from './world';

export { haveBoth };
/** start label -> MM1 screen (0 Sorpigal, 5 a cave, 17 the overland) */
const START_SCREEN: Record<string, number> = { sorpigal: 0, cave: 5, overland: 17 };

export class M1m2Driver extends Mm2Driver {
  override starts = ['front', 'sorpigal', 'sorpigal', 'cave', 'overland'];
  readonly m1m2: M1m2World;
  constructor(m1m2: M1m2World) { super(m1m2); this.m1m2 = m1m2; }
  override start(seed: number, label: string): Ctx<Mm2State> {
    const o = label === 'front' ? { front: true } : { front: false, screen: START_SCREEN[label] ?? 0, party: [0, 1, 2, 3, 4, 5] };
    return { st: M1m2Engine.newGame(this.m1m2, seed, o) as Mm2State, ui: super.start(seed, 'front', true).ui, seed, label };
  }
  override actions(c: Ctx<Mm2State>): MmAction[] { return super.actions(c).filter(a => a.id !== 'dbg.control'); }
  override step(c: Ctx<Mm2State>, cmd: unknown) { M1m2Engine.step(c.st, [cmd as Mm2Cmd]); }
  override save(c: Ctx<Mm2State>) { return M1m2Engine.save(c.st); }
  override restore(c: Ctx<Mm2State>, b: Uint8Array): Ctx<Mm2State> { return { st: M1m2Engine.restore(this.m1m2, b) as Mm2State, ui: structuredClone(c.ui), seed: c.seed, label: c.label }; }
  override copy(c: Ctx<Mm2State>): Ctx<Mm2State> { return this.restore(c, this.save(c)); }
}

/** the driver over a world with MM2's roster (the debug starts need a party; the front end start makes its own) */
export function m1m2Driver(): M1m2Driver { return new M1m2Driver(builtWorld({ roster: 'mm2' })); }

function main() {
  const a = process.argv.slice(2);
  const arg = (k: string, d: number) => { const i = a.indexOf(k); return i >= 0 ? Number(a[i + 1]) : d; };
  if (!haveBoth()) { console.log('mm1-on-mm2 fuzz: needs both titles\' files in data/'); return; }
  const o: FuzzOpts = { seed: arg('--seed', 1), steps: arg('--steps', 1500), episode: arg('--episode', 300), minimize: a.includes('--minimize'), log: s => console.log(s), slowMs: 2000, regionEvery: 0 };
  const t = Date.now(), r = fuzz(m1m2Driver(), o);
  console.log(`mm1-on-mm2: ${r.steps} steps, ${r.episodes} episodes, ${r.findings.length} findings, ${((Date.now() - t) / 1000).toFixed(1)} s`, r.modes);
  for (const f of r.findings) console.log(JSON.stringify(f));
}
if (process.argv[1] && /mm1-on-mm2[/\\]fuzzer\.ts$/.test(process.argv[1])) main();
