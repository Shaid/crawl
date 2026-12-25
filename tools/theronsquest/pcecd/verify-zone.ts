/**
 * `npx tsx tools/theronsquest/pcecd/verify-zone.ts [dungeon...] [--from N] [--count N] [--shift] [--show]`
 *
 * The click boxes of `view.ts` against the program's: every pose with a switch,
 * writing or door straight ahead, or a thing in reach, is drawn by the program
 * and its six boxes and the things it recorded for them are read back.
 *
 * Null control: `--shift` asks `view.ts` for the next facing.
 */
import { openDisc } from './disc.ts';
import { QUEST_COUNT } from './dungeon.ts';
import { ViewRenderer } from './view.ts';
import { openMachine, newGameDungeon } from './views.ts';
import type { Pose } from './machine.ts';

/** Six click boxes of x0 x1 y0 y1; box 5 is the wall or button straight ahead. */
const ZONES = 0x287f;
/** The thing reference recorded for each of boxes 0 to 4. */
const BOX_THINGS = 0x289b;

const args = process.argv.slice(2);
const flag = (name: string): boolean => {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const option = (name: string, or: number): number => {
  const i = args.indexOf(name);
  return i < 0 ? or : Number(args.splice(i, 2)[1]);
};
const shift = flag('--shift');
let show = flag('--show') ? 8 : 0;
const from = option('--from', 0);
const count = option('--count', 60);
const quests = args.length ? args.map((a) => Number(a) - 1) : Array.from({ length: QUEST_COUNT }, (_, q) => q);
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const disc = openDisc();
let total = 0;
let equal = 0;
let boxes = 0;
let named = 0;
for (const q of quests) {
  const { block, quest } = newGameDungeon(disc, q);
  const view = new ViewRenderer(block, quest);
  const { machine } = openMachine(disc, q);
  const poses: Pose[] = [];
  for (const [m, map] of quest.maps.entries()) {
    for (const s of map.squares) {
      const element = map.columns[s.x]![s.y]! >> 5;
      // Walls with a sensor or writing on a face, and doors.
      for (const t of s.things) {
        // A thing that can be carried: seen from its own square or the next one.
        if (t.type >= 5 && t.type <= 10) {
          for (let d = 0; d < 4; d++) {
            for (const back of element === 0 ? [1] : [0, 1]) {
              const x = s.x - back * DX[d]!;
              const y = s.y - back * DY[d]!;
              const here = map.columns[x]?.[y];
              if (here === undefined || here >> 5 === 0 || (element === 0 && ((t.cell - d) & 3) !== 2)) continue;
              const pose = { map: m, x, y, direction: d };
              if (!poses.some((p) => p.map === m && p.x === x && p.y === y && p.direction === d)) poses.push(pose);
            }
          }
          continue;
        }
        if (!(element === 4 ? t.type === 0 : element === 0 && (t.type === 2 || t.type === 3))) continue;
        for (let d = 0; d < 4; d++) {
          if (element === 0 && ((t.cell - d) & 3) !== 2) continue;
          const x = s.x - DX[d]!;
          const y = s.y - DY[d]!;
          const here = map.columns[x]?.[y];
          if (here === undefined || here >> 5 === 0) continue;
          const pose = { map: m, x, y, direction: d };
          if (!poses.some((p) => p.map === m && p.x === x && p.y === y && p.direction === d)) poses.push(pose);
        }
      }
    }
  }
  const stride = Math.max(1, Math.floor(poses.length / count));
  for (const pose of poses.filter((_, i) => i >= from && (i - from) % stride === 0).slice(0, count)) {
    machine.setPose(pose);
    const read = (at: number, n: number) => Array.from({ length: n }, (_, i) => machine.cpu.read(at + i));
    const made = view.render(shift ? { ...pose, direction: (pose.direction + 1) & 3 } : pose);
    total++;
    let ok = true;
    for (let z = 0; z < 6; z++) {
      const theirs = read(ZONES + 4 * z, 4);
      const box = z === 5 ? made.zone : made.things[z]?.box;
      const set = theirs[0] !== 255;
      if (set) boxes++;
      let same = set ? !!box && box.join() === theirs.join() : !box;
      if (same && set && z < 5) {
        const t = made.things[z]!.thing;
        const ref = read(BOX_THINGS + 2 * z, 2);
        same = (ref[0]! | (ref[1]! << 8)) === (t.index | (t.type << 10) | (t.cell << 14));
        if (same) named++;
      }
      if (!same) {
        ok = false;
        if (show-- > 0) console.log('differs', q + 1, JSON.stringify(pose), 'box', z, 'program', set ? theirs.join() : '-', 'ours', box?.join() ?? '-');
      }
    }
    if (ok) equal++;
  }
  console.log(`dungeon ${q + 1}: ${poses.length} poses`);
}
console.log(`${equal}/${total} poses equal; ${boxes} boxes in the program, ${named} thing records equal`);
