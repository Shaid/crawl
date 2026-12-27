/**
 * Play must not stop: a stretch of a game, from a new game, by a player's commands, with saves and loads on the way.
 * The recorded commands are the user's game, so the route stays in the gitignored `build/` and that part skips
 * without it; a part that needs no route plays random commands with a save and load after each.
 *
 * The route is `{ seed, route }`. An entry is a command; a number (that many ticks without one, 0 counting as
 * one); `['purse', n]`; `['goal', n, level, square, members]`; `['load']` (a save and a load here, as the recording
 * did); or `['reap']`. The view is drawn before each click at a place, as the shell has drawn it: a thing on the floor
 * is taken by the picture last drawn (drawing before every step costs three times as long). It was recorded with three aids, applied here as then: health and magic are
 * refilled before every step, the purse is written where an entry says so, and at a `reap` the level's monsters
 * die by their own death state (those that only stand are left). So it shows that the way exists and that the engine
 * carries a game along it, not that a party survives it. It is recorded with the goal follower
 * (`build/lol-remake/r35/follow.ts`, then `replay.ts RUN build/lol-remake/guard-route.json`; gitignored like the
 * route). A change of the engine that changes what a command does makes this fail: find out which is right before
 * recording again.
 */
import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeLolEngine, type LolCmd, type LolState } from '../remake/engine.ts';
import { assets } from '../remake/questgraph.ts';
import { partySize } from '../party.ts';

const EXE = 'data/landsoflore/dosvga/MAIN.EXE';
const ROUTE = 'build/lol-remake/guard-route.json';
const HAVE = existsSync(EXE) && existsSync('public/assets/landsoflore/dosvga/engine/levels.json');

type Entry = LolCmd | number | ['purse', number] | ['goal', number, number, number, number] | ['load'] | ['reap'];
type Engine = ReturnType<typeof makeLolEngine>;

let engine: Engine;
let world: Parameters<Engine['newGame']>[0];
const errors: string[] = [];

function step(s: LolState, c?: LolCmd): void {
  for (const e of engine.step(s, c ? [c] : []) as { type: string; text?: string }[]) if (e.type === 'error') errors.push(e.text ?? '');
}
/**
 * The places of the program's two segments that a load does not put back today (measured over the route: the view's
 * buffers, counters and the like; not each one traced). A save that leaves out anything else fails here.
 */
const NOT_KEPT: Record<'ds' | 'fs', [number, number][]> = {
  ds: [[0x0cf4, 0x0cf5], [0x200b, 0x2010], [0x384c, 0x3859], [0x3ff8, 0x4573], [0x4a9c, 0x4ae8], [0x4d84, 0x4dcb], [0x4eac, 0x4ecf], [0x7c72, 0x7c8e], [0x7fb6, 0x7fb6]],
  fs: [[0x3625, 0x3627]],
};

/** a save and a load: the same save again, and the same memory but for the places named above */
function reload(s: LolState): LolState {
  const bytes = engine.save(s), back = engine.restore(world, bytes) as LolState;
  expect(Buffer.from(engine.save(back)).equals(Buffer.from(bytes)), 'a save read back is the same save').toBe(true);
  for (const name of ['ds', 'fs'] as const) {
    const was = s.g[name], now = back.g[name], lost: string[] = [];
    for (let i = 0; i < was.length && lost.length < 8; i++) if (was[i] !== now[i] && !NOT_KEPT[name].some(([a, b]) => i >= a && i <= b)) lost.push(i.toString(16));
    expect(lost, `bytes of ${name} a load did not put back`).toEqual([]);
  }
  return back;
}
const place = (s: LolState) => `${s.level}:${s.g.u16(0x7fd0)}:${s.g.u16(0x7fdf)}`;
/** the recorded aid: the level's monsters die by their own death state; those that only stand are left */
function reap(s: LolState): void {
  for (let i = 0; i < 30; i++) {
    const m = 0x15fa + 0x2e * i, mode = s.g.f8(m + 0x14);
    if (!s.g.f16(m + 0x1d) || mode >= 13 || mode === 1) continue;
    s.g.fw8(m + 0x14, s.g.f16(m + 0x19) & 0x20 ? 12 : 13);
    s.g.fw8(m + 0x15, 0);
  }
}
/** what waits is read; a person's or a shop's screen that holds the movement pad is left by its own button */
function free(s: LolState): void {
  for (let n = 0; n < 200; n++) {
    if (s.talk.pages.length) step(s, { kind: 'more' });
    else if (s.held && s.talk.buttons) step(s, { kind: 'answer', button: s.talk.buttons.labels.length });
    else if (s.held) step(s, { kind: 'more' });
    else if (s.g.u16(0x7fd6) & 2) {
      const way = engine.view!(s) as { label: { x: number; y: number } | null };
      expect(way.label, 'a screen that holds the pad shows the way out').toBeTruthy();
      step(s, { kind: 'click', at: { x: way.label!.x + 5, y: way.label!.y + 3 } });
    } else return;
    for (let i = 0; i < 5; i++) step(s);
  }
  expect.fail('something waits that nothing clears');
}
/** the party can be moved: some step or turn changes where it stands or looks */
function movable(s: LolState): boolean {
  free(s);
  const was = place(s);
  for (const c of [{ kind: 'turn', dir: 'left' }, { kind: 'move', dir: 'back' }, { kind: 'move', dir: 'forward' }] as LolCmd[]) {
    step(s, c);
    if (place(s) !== was) return true;
    free(s);
  }
  return false;
}

describe.skipIf(!HAVE)('play goes on', () => {
  beforeAll(async () => {
    const a = await assets();
    engine = makeLolEngine(a.levels, a);
    world = { exe: readFileSync(EXE), ...a } as typeof world;
  });

  it('random commands from a new game, with a save and a load after each', () => {
    errors.length = 0;
    for (const seed of [1, 2]) {
      let s = engine.newGame(world, seed) as LolState, dice = seed * 2654435761 >>> 0;
      const roll = (n: number) => { dice = (Math.imul(dice, 1103515245) + 12345) >>> 0; return (dice >>> 16) % n; };
      step(s, { kind: 'champion', n: seed });
      for (let i = 0; i < 200; i++) {
        const dirs = ['forward', 'forward', 'forward', 'back', 'left', 'right'] as const;
        const k = roll(10);
        step(s, s.talk.pages.length ? { kind: 'more' } : s.held && s.talk.buttons ? { kind: 'answer', button: 1 + roll(s.talk.buttons.labels.length) }
          : k < 4 ? { kind: 'move', dir: dirs[roll(dirs.length)]! } : k < 6 ? { kind: 'turn', dir: roll(2) ? 'left' : 'right' }
          : k < 8 ? { kind: 'click', at: { x: 8 + roll(304), y: 8 + roll(130) } } : { kind: 'more' });
        step(s);
        s = reload(s);
      }
      expect(movable(s), `seed ${seed}: the party can still move`).toBe(true);
    }
    expect(errors).toEqual([]);
  }, 60_000);

  it.skipIf(!existsSync(ROUTE))('the recorded stretch, with saves and loads on the way', () => {
    errors.length = 0;
    const { seed, route } = JSON.parse(readFileSync(ROUTE, 'utf8')) as { seed: number; route: Entry[] };
    let s = engine.newGame(world, seed) as LolState, steps = 0, goals = 0;
    for (const entry of route) {
      if (Array.isArray(entry)) {
        if (entry[0] === 'purse') s.g.w16(0x81e0, entry[1]);
        else if (entry[0] === 'load') s = reload(s);
        else if (entry[0] === 'reap') reap(s);
        else { goals++; expect([entry[1], s.level, s.g.u16(0x7fd0), partySize(s.g)], `goal ${entry[1]} after ${steps} steps`).toEqual(entry.slice(1)); }
        continue;
      }
      for (let n = typeof entry === 'number' ? Math.max(entry, 1) : 1; n > 0; n--) {
        // the aid: health and magic full, nobody down
        for (let m = 0; m < partySize(s.g); m++) {
          const at = 0x362d + 0x82 * m;
          s.g.fw8(at, s.g.f8(at) & ~8);
          for (const [to, from] of [[0x39, 0x3b], [0x3d, 0x3f]] as const) { s.g.fw8(at + to, s.g.f8(at + from)); s.g.fw8(at + to + 1, s.g.f8(at + from + 1)); }
        }
        if (typeof entry !== 'number' && entry.kind === 'click' && entry.at) engine.view!(s);
        step(s, typeof entry === 'number' ? undefined : entry);
        // a load every so often on top of the recorded ones: seldom, as most entries are waits
        if (++steps % 2000 === 0) s = reload(s);
      }
    }
    expect(goals).toBeGreaterThanOrEqual(16);
    expect(movable(s), 'the party can still move at the end').toBe(true);
    expect(errors).toEqual([]);
  }, 60_000);
});
