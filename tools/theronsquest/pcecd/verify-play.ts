/**
 * Compares play.ts with the program's own party commands on the harness.
 *
 *   npx tsx tools/theronsquest/pcecd/verify-play.ts <kind> [dungeon...] [--from N] [--count N] [--control NAME] [--show N]
 *
 * kind: walk (every command from open squares, a spread sample), plate (step on
 * squares with sensors, teleporters, pits, stairs, doors), switch (click walls
 * with sensors), button (door buttons). Each case starts from the new game, puts
 * the party at the start square, runs the action and some loop passes, and
 * compares position, every square byte, and every thing of every square.
 */
import { pathToFileURL } from 'node:url';
import { openDisc, type Disc } from './disc.ts';
import type { Quest, QuestMap } from './dungeon.ts';
import { PlayOracle } from './play-oracle.ts';
import { Play, sensor, type Pose } from './play.ts';

export type Kind = 'walk' | 'plate' | 'switch' | 'button';
export interface Case {
  pose: Pose;
  action: 'click' | 'button' | number;
}

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const thingsAt = (m: QuestMap, x: number, y: number) => m.squares.find((s) => s.x === x && s.y === y)?.things ?? [];

export function cases(quest: Quest, kind: Kind): Case[] {
  const out: Case[] = [];
  quest.maps.forEach((map, n) => {
    for (let x = 0; x < map.width; x++) {
      for (let y = 0; y < map.height; y++) {
        const type = map.columns[x]![y]! >> 5;
        const things = thingsAt(map, x, y);
        // Neighbours the party can stand on, facing this square.
        const from = [0, 1, 2, 3]
          .map((d) => ({ map: n, x: x - DX[d]!, y: y - DY[d]!, direction: d }))
          .filter((p) => (map.columns[p.x]?.[p.y] ?? 0) >> 5 === 1);
        if (kind === 'walk') {
          if (type === 0) continue;
          for (let d = 0; d < 4; d++) for (const a of [1, 2, 3, 4, 5, 6]) out.push({ pose: { map: n, x, y, direction: d }, action: a });
        } else if (kind === 'plate') {
          const special = type === 2 || type === 3 || type === 5 || type === 6 || (type !== 0 && things.some((t) => t.type === 3 && sensor(t).type));
          if (special) for (const p of from) out.push({ pose: p, action: 3 });
        } else if (kind === 'switch') {
          if (type !== 0) continue;
          for (const p of from) if (things.some((t) => t.type === 3 && sensor(t).type && t.cell === ((p.direction + 2) & 3))) out.push({ pose: p, action: 'click' });
        } else if (type === 4 && things.some((t) => t.type === 0 && (t.words[0]! >> 6) & 1)) {
          for (const p of from) out.push({ pose: p, action: 'button' });
        }
      }
    }
  });
  return out;
}

/** Position, squares and things, as one line per item, for comparison. */
function state(maps: readonly QuestMap[], pose: Pose): string[] {
  const out = [`pose ${pose.map} ${pose.x} ${pose.y} ${pose.direction}`];
  maps.forEach((map, m) => {
    map.columns.forEach((c, x) => out.push(`map ${m} column ${x} ${c.join(',')}`));
    for (const s of map.squares) {
      // Creature groups are unlinked in the harness copy.
      const list = s.things.filter((t) => t.type !== 4).map((t) => `${t.type}.${t.index}.${t.cell}.${t.type === 3 || t.type === 0 ? t.words.join('/') : t.type === 2 ? t.words[0]! & 1 : ''}`);
      out.push(`things ${m} ${s.x} ${s.y} ${list.join(' ')}`);
    }
  });
  return out;
}

export interface Result {
  total: number;
  equal: number;
  /** Cases in which the game itself changed something besides the pose. */
  changed: number;
  moved: number;
  errors: number;
  /** Unequal cases in which the game launched a projectile (not ported). */
  projectiles: number;
  /** Unequal cases in which the game generated a creature group (not ported). */
  creatures: number;
  differences: { case: Case; game: string[]; port: string[] }[];
}

export type Control = 'still' | 'nosensors' | 'noevents' | 'norotate';

export function compare(disc: Disc, q: number, kind: Kind, from = 0, count = Infinity, control?: Control): Result {
  const oracle = new PlayOracle(disc, q);
  const quest = oracle.quest();
  const all = cases(quest, kind);
  // A spread sample: every k-th case.
  const stride = Number.isFinite(count) ? Math.max(1, Math.floor(all.length / count)) : 1;
  const chosen = all.filter((_, i) => i >= from && (i - from) % stride === 0).slice(0, count);
  const ticks = kind === 'walk' ? 3 : 24;
  const result: Result = { total: 0, equal: 0, changed: 0, moved: 0, errors: 0, projectiles: 0, creatures: 0, differences: [] };
  for (const c of chosen) {
    oracle.reset();
    let game: string[];
    try {
      oracle.place(c.pose);
      const before = oracle.quest();
      const port = new Play(before.maps, oracle.machine.pose);
      const start = state(before.maps, port.pose);
      if (c.action === 'click') oracle.clickWall();
      else if (c.action === 'button') oracle.pressDoorButton();
      else oracle.command(c.action);
      oracle.tick(ticks);
      const after = oracle.quest().maps;
      // The harness starts without creature groups, so any group is a new one.
      const generated = after.some((m) => m.squares.some((s) => s.things.some((t) => t.type === 4)));
      game = state(after, oracle.machine.pose);
      if (control === 'nosensors') Object.assign(port, { floorSensors: () => {}, wallSensors: () => {} });
      if (control === 'noevents') Object.assign(port, { process: () => {} });
      if (control === 'norotate') Object.assign(port, { rotate: () => {} });
      if (control !== 'still') {
        if (c.action === 'click') port.clickWall();
        else if (c.action === 'button') port.pressDoorButton();
        else port.command(c.action);
        for (let i = 0; i < ticks; i++) port.tick();
      }
      const ours = state(port.maps, port.pose);
      result.total++;
      if (game[0] !== start[0]) result.moved++;
      if (game.some((l, i) => i > 0 && l !== start[i])) result.changed++;
      const bad = game.map((l, i) => (l === ours[i] ? -1 : i)).filter((i) => i >= 0);
      if (!bad.length) result.equal++;
      else if (generated) result.creatures++;
      else if (bad.some((i) => / 1[45]\.\d/.test(game[i]!))) result.projectiles++;
      else result.differences.push({ case: c, game: bad.slice(0, 4).map((i) => game[i]!), port: bad.slice(0, 4).map((i) => ours[i]!) });
    } catch (e) {
      result.total++;
      result.errors++;
      result.differences.push({ case: c, game: [(e as Error).message], port: [] });
    }
  }
  return result;
}

function main(): void {
  const args = process.argv.slice(2);
  const option = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const from = Number(option('--from') ?? 0);
  const count = Number(option('--count') ?? Infinity);
  const control = option('--control') as Control | undefined;
  const show = Number(option('--show') ?? 0);
  const kind = args.shift() as Kind;
  const disc = openDisc();
  let shown = 0;
  for (const q of args.length ? args.map((a) => Number(a) - 1) : [0, 1, 2, 3, 4, 5, 6]) {
    const r = compare(disc, q, kind, from, count, control);
    console.log(`dungeon ${q + 1}: ${r.equal}/${r.total} equal; game moved ${r.moved}, changed ${r.changed}; launched a projectile ${r.projectiles}, made a creature ${r.creatures}; errors ${r.errors}`);
    for (const d of r.differences) {
      if (shown++ >= show) break;
      console.log(JSON.stringify(d.case), '\n  game', d.game, '\n  port', d.port);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
