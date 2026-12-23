/**
 * A random player for the Wizardry 6 remake at the engine level (no browser): it presses the keys and clicks the regions the player is offered, from a seed, and looks for
 * exceptions, inputs the engine refuses with an error, waits nothing gets out of, and saves that do not play on the same.
 *
 *   npx tsx tools/wizardry6/remake/fuzz.ts --seed 1 --seeds 4 --steps 3000 [--create]
 *
 * It walks on every level by the engine's `warp` (a debug command: said in the output), most template parties are given 300 hit points; all else is what the view sends for a player's keys and clicks. Typed
 * lines get made-up letters only. A finding prints its seed and step, which replay it.
 */
import { makeEngine, type W6Cmd, type W6State, type W6View, type W6World } from './engine';
import { A4 } from './image';
import { W6Keys } from './keys';
import { playScreenOf, screenKey } from './screen-view';

export interface FuzzOptions { seed: number; steps: number; /** begin at the party menu (default: the template party in the dungeon) */ create?: boolean; /** compare a restored save every this many steps */ saveEvery?: number; /** draw the screen every this many steps */ drawEvery?: number; /** warp to another level every this many steps */ warpEvery?: number }
export interface FuzzResult { seed: number; findings: string[]; modes: Record<string, number>; events: Record<string, number>; levels: number[] }

const prng = (seed: number) => { let a = (seed * 0x9e3779b9) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
/** what the player's wait is, whatever the mode */
export const waitOf = (v: W6View): { kind?: string; prompt?: string; regions?: readonly (readonly number[])[] } | null =>
  ((v.create ?? v.options ?? v.camp ?? v.chest ?? v.levelup ?? v.puzzle ?? v.npc) as { wait?: unknown } | null | undefined)?.wait as never ?? (v.fight?.menu as never) ?? null;
const MENU = ['Enter', 'Enter', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape'];
const WALK = ['KeyW', 'KeyW', 'KeyW', 'KeyW', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'KeyE', 'Enter', 'KeyC', 'KeyT', 'Digit2', 'Digit5'];

export function fuzz(E: ReturnType<typeof makeEngine>, world: W6World, o: FuzzOptions): FuzzResult {
  const r = prng(o.seed), pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const begin = (n: number): W6State => {
    const g = E.newGame(world, o.seed + 1000 * n, o.create ? { start: 'create' } : { start: 'stub' });
    // most template parties get more hit points (said in the header): the game's own level-1 party does not live long at a random player's hands
    if (!o.create && n % 4 !== 3) for (let i = 0; i < 6; i++) for (const k of [24, 26]) g.m.w16(A4 - 17922 + i * 432 + k, 300);
    return g;
  };
  let st = begin(0), games = 1;
  const res: FuzzResult = { seed: o.seed, findings: [], modes: {}, events: {}, levels: [] }, keys = new W6Keys(), levels = new Set<number>();
  const found = (i: number, what: string) => { if (res.findings.length < 20) res.findings.push(`seed ${o.seed} step ${i} (${st.mode}): ${what}`); };
  const next = (v: W6View): W6Cmd | null => {
    const w = waitOf(v);
    if (v.gameOver) return { kind: 'menuKey', key: 13 };
    if (v.mode === 'explore') return keys.key(pick(WALK), v);
    if (v.mode === 'fountain') return r() < 0.15 ? { kind: 'fountainLeave' } : r() < 0.5 ? keys.key(pick(MENU), v) : { kind: 'menuClick', x: Math.floor(r() * 160), y: 150 + Math.floor(r() * 45) };
    if (w?.kind === 'rest' as never) return { kind: 'restEnd', at: Math.floor(r() * 40) } as W6Cmd;
    if (w?.kind === 'line') { const c = pick(['Q', 'Z', 'X', '7', 'enter', 'enter', 'back', 'esc']); return keys.key(c === 'enter' ? 'Enter' : c === 'esc' ? 'Escape' : c === 'back' ? 'Backspace' : c === '7' ? 'Digit7' : `Key${c}`, v, c.length === 1 ? c : undefined); }
    const g = w?.regions;
    if (g?.length && r() < 0.5) { const q = pick(g); if (q[0]! < 40) return { kind: 'menuClick', x: q[0]! * 8 + 4, y: q[1]! * 8 + 4 }; }
    return keys.key(pick(MENU), v);
  };
  const sig = () => { const v = E.view(st); return JSON.stringify([v.mode, v.pose, v.party.map(p => [p.hp, p.stamina, p.cond]), v.fight?.round, waitOf(v)?.kind, waitOf(v)?.prompt]); };
  let same = 0, last = '', drawn = '';
  for (let i = 0; i < o.steps; i++) {
    try {
      if (!o.create && st.mode === 'create' && r() < 0.05) { st = begin(games++); same = 0; }   // back at the party menu: a new game
      if (o.warpEvery && i % o.warpEvery === o.warpEvery - 1 && st.mode === 'explore') {
        const L = world.levels[Math.floor(r() * world.levels.length)]!, cells: number[] = [];
        L.planes.region?.forEach((q, k) => { if (q >= 0) cells.push(k); });
        const c = pick(cells);
        E.step(st, [{ kind: 'warp', level: L.id, x: c % L.width, y: Math.floor(c / L.width), facing: Math.floor(r() * 4) as 0 }]);
        continue;
      }
      const v = E.view(st), c = next(v);
      // a question asked until it is answered, met by a warp (no square to go back to): made-up letters never get out, so that game is given up
      if (v.mode === 'npc' && waitOf(v)?.kind === 'line' && same > 150) { st = begin(games++); same = 0; continue; }
      res.modes[v.mode] = (res.modes[v.mode] ?? 0) + 1; if (v.mode !== 'create') levels.add(v.levelId);
      if (!c) continue;
      const twin = o.saveEvery && i % o.saveEvery === 0 ? E.restore(world, E.save(st)) as W6State : null;
      const ev = E.step(st, [c]);
      for (const e of ev) {
        res.events[e.what] = (res.events[e.what] ?? 0) + 1;
        if (e.what === 'refused' && /: .|does not take|not at|not while/.test(String(e.why))) found(i, `refused ${JSON.stringify(c)}: ${e.why}`);
        if (e.what === 'entity-unmodelled' || (e.what === 'not-ported' && e.todo !== 'w6-options-line-editor') || e.what === 'npc-unported') found(i, `${e.what} ${JSON.stringify({ ...e, tick: undefined })}`);
      }
      if (twin) {
        E.step(twin, [c]);
        const a = new TextDecoder().decode(E.save(st)), b = new TextDecoder().decode(E.save(twin));
        if (a !== b) { let k = 0; while (a[k] === b[k]) k++; found(i, `a restored save plays on differently after ${JSON.stringify(c)}: ...${a.slice(Math.max(0, k - 40), k + 40)}... / ...${b.slice(Math.max(0, k - 40), k + 40)}...`); }
      }
      if (o.drawEvery && i % o.drawEvery === 0) { const k = screenKey(st, false); if (k !== drawn) { drawn = k; playScreenOf(st); } }
      const now = sig();
      if (now === last) { if (++same === 400) found(i, `nothing gets out of this wait: ${now}`); } else { same = 0; last = now; }
    } catch (e) { found(i, `exception ${(e as Error).stack?.split('\n').slice(0, 5).join(' | ')}`); break; }
  }
  res.levels = [...levels].sort((a, b) => a - b);
  return res;
}

if (process.argv[1]?.endsWith('fuzz.ts')) {
  const arg = (n: string, d: number) => { const k = process.argv.indexOf(`--${n}`); return k < 0 ? d : Number(process.argv[k + 1]); };
  const { loadAssets, retailFiles } = await import('./node-files');
  const E = makeEngine(loadAssets()), world = E.load(retailFiles(undefined, true), 'amiga') as W6World;
  let bad = 0;
  for (let s = 0; s < arg('seeds', 1); s++) {
    const t = Date.now(), q = fuzz(E, world, { seed: arg('seed', 1) + s, steps: arg('steps', 2000), create: process.argv.includes('--create'), saveEvery: arg('save', 25), drawEvery: arg('draw', 10), warpEvery: arg('warp', 150) });
    bad += q.findings.length;
    console.log(`seed ${q.seed}: ${q.findings.length} findings, ${((Date.now() - t) / 1000).toFixed(0)} s, levels ${q.levels.join(',')} (reached by warp), modes ${JSON.stringify(q.modes)}`);
    for (const f of q.findings) console.log('  ' + f);
    if (process.argv.includes('--events')) console.log('  ' + JSON.stringify(q.events));
  }
  process.exitCode = bad ? 1 : 0;
}
