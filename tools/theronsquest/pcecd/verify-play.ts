/**
 * Compares play.ts with the program's own party commands on the harness.
 *
 *   npx tsx tools/theronsquest/pcecd/verify-play.ts <kind> [dungeon...] [--from N] [--count N] [--control NAME] [--show N]
 *
 * kind: sequence (runs of 40 mixed actions; --count runs, --from seed), walk (every command from open squares, a spread sample), plate (step on
 * squares with sensors, teleporters, pits, stairs, doors), switch (click walls
 * with sensors), button (door buttons). Each case starts from the new game, puts
 * the party at the start square, runs the action and some loop passes, and
 * compares position, every square byte (but the occupied bit), and every thing
 * of every square but projectiles. --live lets creatures behave.
 */
import { pathToFileURL } from 'node:url';
import { objectTypes } from './objects.ts';
import { blockLba, BLOCK_SECTORS } from './oracle.ts';
import { openDisc, type Disc } from './disc.ts';
import type { Quest, QuestMap } from './dungeon.ts';
import { PlayOracle } from './play-oracle.ts';
import { ownChain, Play, sensor, type Pose } from './play.ts';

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
export function state(maps: readonly QuestMap[], pose: Pose): string[] {
  const out = [`pose ${pose.map} ${pose.x} ${pose.y} ${pose.direction}`];
  maps.forEach((map, m) => {
    // Bit 4 says that a square holds something, a projectile included.
    map.columns.forEach((c, x) => out.push(`map ${m} column ${x} ${c.map((v) => v & ~0x10).join(',')}`));
    const lines: string[] = [];
    for (const s of map.squares) {
      // Projectiles and explosions are not ported. Groups are unlinked in the
      // harness copy, so any there is a generated one: its kind is compared.
      // Things that can be carried are compared by what they are, not by their
      // record number: one a wall hands out takes whatever record is free.
      const list = ownChain(s.things).filter((t) => t.type < 14).map((t) => (t.type === 4
        ? `group.${t.words[1]! & 0xff}`
        : t.type > 4
          ? `${t.type}.${t.cell}.${t.words.join('/')}`
          : `${t.type}.${t.index}.${t.cell}.${t.type === 3 || t.type === 0 ? t.words.join('/') : t.type === 2 ? t.words[0]! & 1 : ''}`));
      if (list.length) lines.push(`things ${m} ${s.x} ${s.y} ${list.join(' ')}`);
    }
    // The port may hold a square the game's list reaches in another order.
    out.push(lines.sort().join(' | '));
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
  /** Cases that ended with a projectile or explosion in the game (left out of the comparison). */
  projectiles: number;
  /** Cases in which the game generated a creature group, and how many of those were equal. */
  generated: number;
  generatedEqual: number;
  differences: { case: Case; game: string[]; port: string[] }[];
}

export type Control = 'still' | 'nosensors' | 'noevents' | 'norotate';

/** With `live`, creatures behave in the game (they are not ported); otherwise they stay where made. */
export function compare(disc: Disc, q: number, kind: Kind, from = 0, count = Infinity, control?: Control, live = false): Result {
  const oracle = new PlayOracle(disc, q);
  if (!live) oracle.holdCreatures();
  const quest = oracle.quest();
  const typeOf = objectTypes(disc.read(blockLba(q), BLOCK_SECTORS));
  const all = cases(quest, kind);
  // A spread sample: every k-th case.
  const stride = Number.isFinite(count) ? Math.max(1, Math.floor(all.length / count)) : 1;
  const chosen = all.filter((_, i) => i >= from && (i - from) % stride === 0).slice(0, count);
  const ticks = kind === 'walk' ? 3 : 24;
  const result: Result = { total: 0, equal: 0, changed: 0, moved: 0, errors: 0, projectiles: 0, generated: 0, generatedEqual: 0, differences: [] };
  for (const c of chosen) {
    oracle.reset();
    let game: string[];
    try {
      oracle.place(c.pose);
      const before = oracle.quest();
      const port = new Play(before.maps, oracle.machine.pose, typeOf);
      const start = state(before.maps, port.pose);
      if (c.action === 'click') oracle.clickWall();
      else if (c.action === 'button') oracle.pressDoorButton();
      else oracle.command(c.action);
      oracle.tick(ticks);
      // A click on a champion's mirror takes him in: champions are not ported.
      if (oracle.champions !== 1) continue;
      const after = oracle.quest().maps;
      // The harness starts without creature groups, so any group is a new one.
      const missile = after.some((m) => m.squares.some((s) => s.things.some((t) => t.type >= 14)));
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
      if (missile) result.projectiles++;
      if (generated) result.generated++;
      if (generated && !bad.length) result.generatedEqual++;
      if (!bad.length) result.equal++;
      else result.differences.push({ case: c, game: bad.slice(0, 4).map((i) => game[i]!), port: bad.slice(0, 4).map((i) => ours[i]!) });
    } catch (e) {
      result.total++;
      result.errors++;
      result.differences.push({ case: c, game: [(e as Error).message], port: [] });
    }
  }
  return result;
}

export interface SequenceResult {
  runs: number;
  equalRuns: number;
  actions: number;
  equalActions: number;
  first: { run: number; action: number; done: (number | string)[]; start: Pose; game: string[]; port: string[] }[];
}

/**
 * Runs of many actions from one start, compared after every action: turns,
 * steps, wall clicks and door buttons chosen by a seeded generator, three loop
 * passes after each. Starts are the squares next to something that reacts. A
 * run ends at its first difference, when a projectile is in the air, or when
 * the party has gained a champion.
 */
export function sequences(disc: Disc, q: number, runs: number, length: number, seed = 1): SequenceResult {
  const oracle = new PlayOracle(disc, q);
  oracle.holdCreatures();
  const quest = oracle.quest();
  const typeOf = objectTypes(disc.read(blockLba(q), BLOCK_SECTORS));
  const starts = [...cases(quest, 'plate'), ...cases(quest, 'switch'), ...cases(quest, 'button')];
  let s = seed + q;
  const random = (n: number): number => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 16) % n;
  };
  const result: SequenceResult = { runs: 0, equalRuns: 0, actions: 0, equalActions: 0, first: [] };
  for (let run = 0; run < runs; run++) {
    oracle.reset();
    const start = starts[random(starts.length)]!.pose;
    const done: (number | string)[] = [];
    oracle.place(start);
    const port = new Play(oracle.quest().maps, oracle.machine.pose, typeOf);
    result.runs++;
    let ok = true;
    for (let i = 0; ok && i < length; i++) {
      // Forward most often, so that the party gets somewhere.
      const pick = random(12);
      const action: Case['action'] = pick < 4 ? 3 : pick < 8 ? [1, 2, 4, 5][pick - 4]! : pick < 9 ? 6 : pick < 11 ? 'click' : 'button';
      if (action === 'click') {
        oracle.clickWall();
        port.clickWall();
      } else if (action === 'button') {
        oracle.pressDoorButton();
        port.pressDoorButton();
      } else {
        oracle.command(action);
        port.command(action);
      }
      done.push(action);
      oracle.tick(3);
      for (let n = 0; n < 3; n++) port.tick();
      // A click on a champion's mirror takes him in: champions are not ported.
      if (oracle.champions !== 1) break;
      const after = oracle.quest().maps;
      if (after.some((m) => m.squares.some((sq) => sq.things.some((t) => t.type >= 14)))) break;
      const game = state(after, oracle.machine.pose);
      const ours = state(port.maps, port.pose);
      const bad = game.map((l, n) => (l === ours[n] ? -1 : n)).filter((n) => n >= 0);
      result.actions++;
      if (bad.length) {
        ok = false;
        result.first.push({ run, action: i, done, start, game: bad.slice(0, 3).map((n) => game[n]!.slice(0, 200)), port: bad.slice(0, 3).map((n) => ours[n]!.slice(0, 200)) });
      } else result.equalActions++;
    }
    if (ok) result.equalRuns++;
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
  const live = args.includes('--live') && !!args.splice(args.indexOf('--live'), 1);
  const kind = args.shift() as Kind;
  const disc = openDisc();
  if ((kind as string) === 'sequence') {
    for (const q of args.length ? args.map((a) => Number(a) - 1) : [0, 1, 2, 3, 4, 5, 6]) {
      const r = sequences(disc, q, Number.isFinite(count) ? count : 40, 40, from + 1);
      console.log(`dungeon ${q + 1}: ${r.equalRuns}/${r.runs} runs equal; ${r.equalActions}/${r.actions} actions`);
      for (const d of r.first.slice(0, show)) console.log('  ', JSON.stringify(d));
    }
    return;
  }
  let shown = 0;
  for (const q of args.length ? args.map((a) => Number(a) - 1) : [0, 1, 2, 3, 4, 5, 6]) {
    const r = compare(disc, q, kind, from, count, control, live);
    console.log(`dungeon ${q + 1}: ${r.equal}/${r.total} equal; game moved ${r.moved}, changed ${r.changed}; with a projectile ${r.projectiles}; with a generated group ${r.generatedEqual}/${r.generated}; errors ${r.errors}`);
    for (const d of r.differences) {
      if (shown++ >= show) break;
      console.log(JSON.stringify(d.case), '\n  game', d.game, '\n  port', d.port);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
