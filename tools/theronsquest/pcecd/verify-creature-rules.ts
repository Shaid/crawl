/**
 * `npx tsx tools/theronsquest/pcecd/verify-creature-rules.ts [dungeon...] [--control NAME]`
 *
 * `creatures.ts` against the program's routines. The generator: runs from many
 * states. The movement test: every kind of each map from every square that is
 * not a wall, four ways, with and without imaginary walls, with doors, pits,
 * teleporters and false walls put into states drawn by lot, and the party now
 * and then on the square moved to.
 *
 * Null controls: `--control still` leaves the squares' states out of the port,
 * `tall` gives every kind the neighbouring height, `seed` starts the port's
 * generator one step on.
 */
import { pathToFileURL } from 'node:url';
import { openDisc, type Disc } from './disc.ts';
import { liveQuest, BANK_SECTORS, bankLba, QUEST_COUNT } from './dungeon.ts';
import { canMove, creatureKind, Random, type Kind } from './creatures.ts';
import { blockLba, BLOCK_SECTORS } from './oracle.ts';
import { openMachine } from './views.ts';

export type Control = 'still' | 'tall' | 'seed';

const RANDOM = 0x4667;
const RANDOM_BELOW = 0x4630;
const RANDOM_STATE = 0x28b9;
const SET_MAP = 0x4f73;
/** The group record's pointer, and the kind's information record. */
const GROUP_RECORD = 0x513b;
const KIND_RECORD = 0x5461;
const SQUARE = 0x50f6;
/** Bank 7: can the group move from $27C9 in direction A? */
const CAN_MOVE = 0xd8b5;
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

export function compareRandom(disc: Disc, q = 0): { total: number; equal: number } {
  const { machine } = openMachine(disc, q);
  const cpu = machine.cpu;
  let total = 0;
  let equal = 0;
  for (let seed = 0; seed < 400; seed++) {
    const [a, b] = [(seed * 37) & 0xff, (seed * 101 + 7) & 0xff];
    cpu.write(RANDOM_STATE, a);
    cpu.write(RANDOM_STATE + 1, b);
    const port = new Random(a, b);
    for (let i = 0; i < 20; i++) {
      const bounded = i & 1 ? 2 + ((seed + i) % 40) : 0;
      if (bounded) cpu.a = bounded;
      cpu.call(bounded ? RANDOM_BELOW : RANDOM);
      total++;
      if (cpu.a === (bounded ? port.below(bounded) : port.next())) equal++;
    }
  }
  return { total, equal };
}

export function compareMoves(disc: Disc, q: number, control?: Control): { total: number; equal: number; possible: number; door: number; wall: number; first?: unknown } {
  const { machine } = openMachine(disc, q, true);
  const cpu = machine.cpu;
  const banks = disc.read(bankLba(q), BANK_SECTORS);
  const block = disc.read(blockLba(q), BLOCK_SECTORS);
  const read = () => {
    const now = new Uint8Array(0x4000);
    machine.dataBanks().forEach((bank, i) => now.set(bank, i * 0x2000));
    return liveQuest(banks, now);
  };
  const quest = read();
  const maps = quest.maps;
  const result = { total: 0, equal: 0, possible: 0, door: 0, wall: 0 } as ReturnType<typeof compareMoves>;
  const random = new Random(q + 1, 99);
  const bank7 = 0x68 + 7;
  maps.forEach((map, m) => {
    const groups = map.squares.flatMap((s) => s.things.filter((t) => t.type === 4));
    const kinds = new Map(groups.map((g) => [g.words[1]! & 0xff, g]));
    if (!kinds.size) return;
    cpu.x = m;
    cpu.call(SET_MAP);
    // Squares with states of their own, written into the program's copy.
    for (let x = 0; x < map.width; x++) {
      for (let y = 0; y < map.height; y++) {
        const v = map.columns[x]![y]!;
        const type = v >> 5;
        if (type !== 2 && type < 4) continue;
        const next = (v & 0xf0) | (type === 4 ? (v & 8) | random.below(6) : random.below(16));
        cpu.x = x;
        cpu.y = y;
        cpu.call(SQUARE);
        cpu.write(cpu.read(0x2014) | (cpu.read(0x2015) << 8), next);
        map.columns[x]![y] = next;
      }
    }
    for (const [number, group] of kinds) {
      const ref = group.index | (4 << 10);
      cpu.write(0x2036, ref & 0xff);
      cpu.write(0x2037, ref >> 8);
      cpu.call(GROUP_RECORD);
      cpu.call(KIND_RECORD);
      const kind: Kind = creatureKind(block, number);
      if (control === 'tall') kind.attributes ^= 0x80;
      for (let x = 0; x < map.width; x++) {
        for (let y = 0; y < map.height; y++) {
          if (map.columns[x]![y]! >> 5 === 0) continue;
          for (let d = 0; d < 4; d++) {
            const imaginary = random.below(2) === 1;
            const near = random.below(8) === 0;
            const party = { map: near ? m : 255, x: near ? x + DX[d]! : 0, y: near ? y + DY[d]! : 0 };
            cpu.write(0x203e, party.map);
            cpu.write(0x2040, party.x & 0xff);
            cpu.write(0x2041, party.y & 0xff);
            cpu.write(0x2029, m);
            cpu.write(0x27cd, ref & 0xff);
            cpu.write(0x27ce, ref >> 8);
            cpu.write(0x27c9, x);
            cpu.write(0x27ca, y);
            for (const a of [0x27cf + d, 0x27e1, 0x27e2, 0x27de]) cpu.write(a, 0);
            const slot = cpu.mpr[6]!;
            cpu.mpr[6] = bank7;
            cpu.a = d;
            cpu.x = imaginary ? 1 : 0;
            cpu.call(CAN_MOVE);
            cpu.mpr[6] = slot;
            const theirs = [cpu.a, cpu.read(0x27e2), cpu.read(0x27e1), cpu.read(0x27de)].map((v) => (v ? 1 : 0)).join('');
            const ported = control === 'still' ? maps.map((mm) => ({ ...mm, columns: mm.columns.map((c) => c.map((v) => (v >> 5 === 4 ? (v & 0xf8) | 4 : v))) })) : maps;
            const made = canMove(ported, party, kind, m, x, y, d, imaginary);
            const ours = [made.possible, made.wall, made.door, made.party].map(Number).join('');
            result.total++;
            if (made.possible) result.possible++;
            if (made.door) result.door++;
            if (made.wall) result.wall++;
            if (theirs === ours) result.equal++;
            else result.first ??= { q: q + 1, m, x, y, d, imaginary, kind: number, square: map.columns[x + DX[d]!]?.[y + DY[d]!], theirs, ours };
          }
        }
      }
    }
  });
  return result;
}

function main(): void {
  const args = process.argv.slice(2);
  const i = args.indexOf('--control');
  const control = i < 0 ? undefined : (args.splice(i, 2)[1] as Control);
  const disc = openDisc();
  const r = compareRandom(disc);
  if (!control) console.log(`generator: ${r.equal}/${r.total} draws equal`);
  if (control === 'seed') {
    const { machine } = openMachine(disc, 0);
    let equal = 0;
    machine.cpu.write(RANDOM_STATE, 1);
    machine.cpu.write(RANDOM_STATE + 1, 2);
    const port = new Random(1, 2);
    port.next();
    for (let n = 0; n < 1000; n++) {
      machine.cpu.call(RANDOM);
      if (machine.cpu.a === port.next()) equal++;
    }
    console.log(`control seed: ${equal}/1000 draws equal`);
    return;
  }
  for (const q of args.length ? args.map((a) => Number(a) - 1) : Array.from({ length: QUEST_COUNT }, (_, n) => n)) {
    const m = compareMoves(disc, q, control);
    console.log(`dungeon ${q + 1}: ${m.equal}/${m.total} moves equal; possible ${m.possible}, door ${m.door}, wall ${m.wall}`, m.equal === m.total ? '' : JSON.stringify(m.first));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
