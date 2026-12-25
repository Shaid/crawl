/**
 * Compares play.ts's handling of things with the program's on the harness.
 *
 *   npx tsx tools/theronsquest/pcecd/verify-items.ts <kind> [dungeon...] [--from N] [--count N] [--control NAME] [--show N]
 *
 * kind: take (an empty hand takes what lies at each place, then puts it at a
 * place), lock (take a thing of the kind a wall wants, or of another kind, and
 * click that wall with it, twice), plate (take a thing of the kind a floor
 * sensor wants, or another, put it on that square and take it again), hand
 * (click walls that hand things out or store them, with an empty hand, twice),
 * fall (put a thing on each place of a teleporter, pit or stairs).
 * Each step is compared: position, squares, things and the hand.
 *
 * The party is put next to each thing without moving, so the two sides need no
 * path between them. The click handler's "which thing was drawn here" is
 * written into the program's record; the drawing itself is verify-zone's.
 *
 * Null controls: `--control untyped` (the port knows no object types),
 * `still` (the port does nothing), `nosensors`.
 */
import { pathToFileURL } from 'node:url';
import { openDisc, type Disc } from './disc.ts';
import type { Quest, Thing } from './dungeon.ts';
import { objectTypes } from './objects.ts';
import { blockLba, BLOCK_SECTORS } from './oracle.ts';
import { PlayOracle } from './play-oracle.ts';
import { ownChain, Play, sensor, type Place, type Pose } from './play.ts';
import { state } from './verify-play.ts';

export type ItemKind = 'take' | 'lock' | 'plate' | 'hand' | 'fall';
export type ItemControl = 'still' | 'untyped' | 'nosensors';
type Step = { pose: Pose } & ({ take: Place } | { put: Place } | { click: true });

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const PLACES: Place[] = [0, 1, 2, 3, 'alcove'];
const carried = (t: Thing): boolean => t.type >= 5 && t.type <= 10;

/** Where to stand, and which way, for a place on a square to be `place`. */
function stand(quest: Quest, map: number, x: number, y: number, cell: number, place: Place): Pose[] {
  const m = quest.maps[map]!;
  const wall = m.columns[x]![y]! >> 5 === 0;
  if ((place === 'alcove') !== wall) return [];
  const direction = (cell - (place === 'alcove' ? 2 : place) + 4) & 3;
  const own = place !== 'alcove' && place < 2;
  const at = { map, x: own ? x : x - DX[direction]!, y: own ? y : y - DY[direction]!, direction };
  const type = (m.columns[at.x]?.[at.y] ?? 0) >> 5;
  // A corridor square, so that placing the party there is nothing special.
  return type === 1 || (own && type !== 0) ? [at] : [];
}

/** One way to take each thing that lies on top of a corner. */
function takes(quest: Quest): { kind: (typeOf: (t: Thing) => number) => number; step: Step }[] {
  const out: { kind: (typeOf: (t: Thing) => number) => number; step: Step }[] = [];
  quest.maps.forEach((map, n) => {
    for (const s of map.squares) {
      for (let cell = 0; cell < 4; cell++) {
        const thing = s.things.findLast((t) => carried(t) && t.cell === cell);
        if (!thing || s.things.some((t) => t.type === 4)) continue;
        for (const place of PLACES) {
          const pose = stand(quest, n, s.x, s.y, cell, place)[0];
          if (pose) out.push({ kind: (typeOf) => typeOf(thing), step: { pose, take: place } });
        }
      }
    }
  });
  return out;
}

export function itemCases(quest: Quest, kind: ItemKind, typeOf: (t: Thing) => number): Step[][] {
  const from = takes(quest);
  const out: Step[][] = [];
  // A thing of the wanted kind if one lies about, and one of another kind.
  const pick = (want: number, n: number): Step[] => {
    const same = from.filter((f) => f.kind(typeOf) === want);
    const other = from.filter((f) => f.kind(typeOf) !== want);
    return [same[n % same.length]?.step, other[(n * 7) % other.length]?.step].filter((s) => !!s);
  };
  quest.maps.forEach((map, m) => {
    for (const s of map.squares) {
      const type = map.columns[s.x]![s.y]! >> 5;
      const sensors = s.things.filter((t) => t.type === 3 && sensor(t).type);
      for (const t of sensors) {
        const d = sensor(t);
        const facing: Pose = { map: m, x: s.x - DX[(t.cell + 2) & 3]!, y: s.y - DY[(t.cell + 2) & 3]!, direction: (t.cell + 2) & 3 };
        const open = (map.columns[facing.x]?.[facing.y] ?? 0) >> 5 === 1;
        if (kind === 'lock' && type === 0 && open && [2, 3, 4, 11, 13, 16, 17].includes(d.type)) {
          for (const take of pick(d.data, out.length)) {
            const click: Step = { pose: facing, click: true };
            out.push([take, click, click]);
          }
        } else if (kind === 'hand' && type === 0 && open && [1, 12, 13].includes(d.type)) {
          const click: Step = { pose: facing, click: true };
          out.push([click, click]);
          if (d.type === 13) out.push([click, click, click]);
        } else if (kind === 'plate' && type !== 0 && [1, 2, 3, 4, 8].includes(d.type)) {
          for (const place of [0, 1, 2, 3] as const) {
            const pose = stand(quest, m, s.x, s.y, (place + t.index) & 3, place)[0];
            // The place's cell depends on the facing; any cell will do.
            const at = pose ?? stand(quest, m, s.x, s.y, (place + 2) & 3, place)[0];
            if (!at) continue;
            for (const take of pick(d.type < 4 ? -2 : d.data, out.length)) {
              out.push([take, { pose: at, put: place }, { pose: at, take: place }]);
            }
          }
        }
      }
    }
  });
  if (kind === 'fall') {
    quest.maps.forEach((map, m) => {
      map.columns.forEach((cells, x) => cells.forEach((v, y) => {
        if (v >> 5 !== 2 && v >> 5 !== 3 && v >> 5 !== 5) return;
        for (const place of [0, 1, 2, 3] as const) {
          // Facings in turn, so that rotations are seen from several sides.
          for (let k = 0; k < 4; k++) {
            const pose = stand(quest, m, x, y, (place + k + out.length) & 3, place)[0];
            if (!pose) continue;
            out.push([from[(out.length * 11) % from.length]!.step, { pose, put: place }]);
            break;
          }
        }
      }));
    });
  }
  if (kind === 'take') {
    from.forEach((f, i) => {
      const put = from[(i * 13 + 5) % from.length]!.step;
      const place = 'take' in put ? put.take : 0;
      out.push([f.step, { pose: put.pose, put: place }]);
      // And back where it came from.
      if ('take' in f.step) out.push([f.step, { pose: f.step.pose, put: f.step.take }]);
    });
  }
  return out;
}

export interface ItemResult {
  cases: number;
  equalCases: number;
  steps: number;
  equalSteps: number;
  /** Steps in which the game changed something. */
  acted: number;
  /** Cases ended because a thing came to a square the harness cannot link into. */
  artefacts: number;
  differences: { case: Step[]; at: number; game: string[]; port: string[] }[];
}

export function compareItems(disc: Disc, q: number, kind: ItemKind, from = 0, count = Infinity, control?: ItemControl): ItemResult {
  const oracle = new PlayOracle(disc, q);
  oracle.holdCreatures();
  const types = objectTypes(disc.read(blockLba(q), BLOCK_SECTORS));
  // The harness unlinks creature groups but leaves their squares' occupied bit,
  // so a thing put there would be linked into nothing: those squares are left out.
  const grouped = new Set<string>();
  oracle.discQuest().maps.forEach((map, m) => {
    for (const s of map.squares) if (s.things.length && ownChain(s.things).every((t) => t.type === 4)) grouped.add(`${m},${s.x},${s.y}`);
  });
  const target = (step: Step): string => {
    const { map, x, y, direction } = step.pose;
    const place = 'take' in step ? step.take : 'put' in step ? step.put : 'alcove';
    const far = place === 'alcove' || place >= 2;
    return `${map},${x + (far ? DX[direction]! : 0)},${y + (far ? DY[direction]! : 0)}`;
  };
  const all = itemCases(oracle.quest(), kind, types).filter((c) => !c.some((step) => grouped.has(target(step))));
  const stride = Number.isFinite(count) ? Math.max(1, Math.floor(all.length / count)) : 1;
  const chosen = all.filter((_, i) => i >= from && (i - from) % stride === 0).slice(0, count);
  const result: ItemResult = { cases: 0, equalCases: 0, steps: 0, equalSteps: 0, acted: 0, artefacts: 0, differences: [] };
  const hand = (t: Pick<Thing, 'type' | 'words'> | null | undefined): string => `hand ${t ? `${t.type}.${t.words.join('/')}` : '-'}`;
  for (const steps of chosen) {
    oracle.reset();
    result.cases++;
    let ok = true;
    let port: Play | undefined;
    for (const [n, step] of steps.entries()) {
      oracle.place(step.pose);
      // One port carries through the case; only the party is moved for it. Moving
      // it costs the game two loop passes, which the port must have too.
      if (port) for (let i = 0; i < 2; i++) port.tick();
      port ??= new Play(oracle.quest().maps, oracle.machine.pose, control === 'untyped' ? undefined : types);
      port.pose = { ...oracle.machine.pose };
      if (control === 'nosensors') Object.assign(port, { floorSensors: () => {}, wallSensors: () => {} });
      const before = [...state(oracle.quest().maps, oracle.machine.pose), hand(oracle.hand)];
      if ('take' in step) {
        const thing = port.top(step.take);
        if (thing && !oracle.hand) oracle.take(step.take === 'alcove' ? 4 : step.take, thing);
        if (control !== 'still') port.pickUp(step.take);
      } else if ('put' in step) {
        if (oracle.hand) oracle.put(step.put === 'alcove' ? 4 : step.put);
        if (control !== 'still') port.putDown(step.put);
      } else {
        oracle.clickWall();
        if (control !== 'still') port.clickWall();
      }
      oracle.tick(12);
      for (let i = 0; i < 12; i++) port.tick();
      const after = oracle.quest().maps;
      if (after.some((m) => m.squares.some((s) => s.things.some((t) => t.type >= 14)))) break;
      if (oracle.champions !== 1) break;
      // Fallen onto such a square: nothing to compare.
      if (port.maps.some((map, m) => map.squares.some((s) => grouped.has(`${m},${s.x},${s.y}`) && s.things.some(carried)))) {
        result.artefacts++;
        break;
      }
      const game = [...state(after, oracle.machine.pose), hand(oracle.hand)];
      const ours = [...state(port.maps, port.pose), hand(port.hand)];
      result.steps++;
      if (game.some((l, i) => l !== before[i])) result.acted++;
      const bad = game.map((l, i) => (l === ours[i] ? -1 : i)).filter((i) => i >= 0);
      if (!bad.length) result.equalSteps++;
      else {
        ok = false;
        const short = (lines: string[]) => bad.slice(0, 3).map((i) => {
          const parts = lines[i]!.split(' | ');
          const other = (lines === game ? ours : game)[i]!.split(' | ');
          return parts.filter((p) => !other.includes(p)).join(' | ').slice(0, 300);
        });
        result.differences.push({ case: steps, at: n, game: short(game), port: short(ours) });
        break;
      }
    }
    if (ok) result.equalCases++;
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
  const control = option('--control') as ItemControl | undefined;
  let show = Number(option('--show') ?? 0);
  const kind = args.shift() as ItemKind;
  const disc = openDisc();
  for (const q of args.length ? args.map((a) => Number(a) - 1) : [0, 1, 2, 3, 4, 5, 6]) {
    const r = compareItems(disc, q, kind, from, count, control);
    console.log(`dungeon ${q + 1}: ${r.equalCases}/${r.cases} cases, ${r.equalSteps}/${r.steps} steps equal; game acted in ${r.acted}; harness squares ${r.artefacts}`);
    for (const d of r.differences) if (show-- > 0) console.log('  ', JSON.stringify(d));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
