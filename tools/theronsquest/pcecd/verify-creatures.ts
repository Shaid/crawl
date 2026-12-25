/**
 * Compares the renderer with the program's drawer where creatures are in view.
 * The harness keeps the groups and queues no timeline events, so they stand
 * where a new game puts them.
 *
 *   npx tsx tools/theronsquest/pcecd/verify-creatures.ts [dungeon...] [--every N] [--control none|facing|pose] [--posed] [--show N]
 */
import { pathToFileURL } from 'node:url';
import { openDisc, type Disc } from './disc.ts';
import { liveQuest, parseQuest, bankLba, BANK_SECTORS, type Quest, type Thing } from './dungeon.ts';
import { VIEW, type Pose } from './machine.ts';
import { BLOCK_SECTORS, blockLba } from './oracle.ts';
import { ViewRenderer, type CreatureState } from './view.ts';
import { openMachine } from './views.ts';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/** Open squares from which a group is up to three squares ahead, two to a side. */
export function poses(quest: Quest): Pose[] {
  const out: Pose[] = [];
  quest.maps.forEach((map, m) => {
    const groups = new Set(map.squares.filter((s) => s.things.some((t) => t.type === 4)).map((s) => `${s.x},${s.y}`));
    for (let x = 0; x < map.width; x++) {
      for (let y = 0; y < map.height; y++) {
        const v = map.columns[x]![y]!;
        if (v >> 5 !== 1 && v >> 5 !== 5) continue;
        for (let d = 0; d < 4; d++) {
          let seen = false;
          for (let ahead = 1; ahead <= 3 && !seen; ahead++) {
            for (let side = -2; side <= 2; side++) {
              if (groups.has(`${x + DX[d]! * ahead + DX[(d + 1) & 3]! * side},${y + DY[d]! * ahead + DY[(d + 1) & 3]! * side}`)) seen = true;
            }
          }
          if (seen) out.push({ map: m, x, y, direction: d });
        }
      }
    }
  });
  return out;
}

export type Control = 'none' | 'facing' | 'pose';

export interface Result {
  total: number;
  equal: number;
  /** Poses in which the renderer drew a creature, and how many of those were equal. */
  withCreatures: number;
  equalWithCreatures: number;
  creatures: number;
  differences: { pose: Pose; pixels: number; drawn: number }[];
}

/**
 * With `posed`, every active group's pose bytes are changed in the harness
 * before each capture (attack and mirror bits), so that those pictures are
 * asked for too.
 */
export function compare(disc: Disc, q: number, every = 1, control?: Control, posed = false): Result {
  const { machine } = openMachine(disc, q, true);
  const disc0 = disc.read(bankLba(q), BANK_SECTORS);
  const block = new Uint8Array(disc.read(blockLba(q), BLOCK_SECTORS));
  const [a, b] = machine.dataBanks();
  block.set(a!, 12 * 0x2000);
  block.set(b!, 13 * 0x2000);
  const now = (): Quest => liveQuest(disc0, Uint8Array.from([...machine.dataBanks()[0]!, ...machine.dataBanks()[1]!]));
  // The bank and address of the active group records (16 bytes each) are
  // immediates of the fixed bank.
  const activeBank = 0x68 + block[0x14ea]!;
  const active = (block[0x14e0]! | (block[0x14e6]! << 8)) - 0x8000;
  const state = (t: Thing): CreatureState => {
    const bank = machine.cpu.pages[activeBank]!;
    // On the party's map the record names the active group instead of the cells.
    const at = active + 16 * (t.words[1]! >> 8);
    const directions = bank[at + 2]!;
    return {
      cells: bank[at + 3]!,
      directions: control === 'facing' ? (directions + 0x55) & 0xff : directions,
      aspect: (i) => (control === 'pose' ? bank[at + 12 + i]! ^ 0xc0 : bank[at + 12 + i]!),
    };
  };
  const result: Result = { total: 0, equal: 0, withCreatures: 0, equalWithCreatures: 0, creatures: 0, differences: [] };
  const list = poses(parseQuest(disc0)).filter((_, i) => i % every === 0);
  for (const pose of list) {
    machine.setPose(pose);
    if (posed) {
      const records = machine.cpu.pages[activeBank]!;
      const bits = [0x80, 0x40, 0xc0][pose.x % 3]!;
      for (const s of now().maps[pose.map]!.squares) {
        for (const t of s.things) {
          if (t.type !== 4) continue;
          const at = active + 16 * (t.words[1]! >> 8) + 12;
          for (let i = 0; i < 4; i++) records[at + i] = (records[at + i]! & 0x3f) | bits;
        }
      }
      machine.run(2);
    }
    const game = machine.view();
    const renderer = new ViewRenderer(block, { maps: now().maps });
    renderer.creatures = state;
    if (control === 'none') Object.assign(renderer, { group: () => true });
    let best = Infinity;
    let drawn = 0;
    // The teleporter field's phase is not known: try each.
    for (const phase of [0, 2, 3, 1]) {
      renderer.phase = phase;
      for (let k = 0; k < 2 && best; k++) {
        const { pixels, fields } = renderer.render(pose);
        let diff = 0;
        for (let i = 0; i < VIEW.width * VIEW.height; i++) if ((game[i]! & 15) !== pixels[i]) diff++;
        if (diff < best) best = diff;
        drawn = renderer.drawnCreatures;
        if (!fields) break;
      }
      if (!best) break;
    }
    result.total++;
    if (!best) result.equal++;
    else result.differences.push({ pose, pixels: best, drawn });
    if (drawn) {
      result.withCreatures++;
      result.creatures += drawn;
      if (!best) result.equalWithCreatures++;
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
  const every = Number(option('--every') ?? 1);
  const control = option('--control') as Control | undefined;
  const show = Number(option('--show') ?? 0);
  const posed = args.includes('--posed') && !!args.splice(args.indexOf('--posed'), 1);
  const disc = openDisc();
  for (const q of args.length ? args.map((v) => Number(v) - 1) : [0, 1, 2, 3, 4, 5, 6]) {
    const r = compare(disc, q, every, control, posed);
    console.log(`dungeon ${q + 1}: ${r.equal}/${r.total} equal; with creatures ${r.equalWithCreatures}/${r.withCreatures} (${r.creatures} drawn)`);
    for (const d of r.differences.slice(0, show)) console.log('  ', JSON.stringify(d));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
