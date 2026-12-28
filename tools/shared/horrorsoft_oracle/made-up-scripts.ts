/**
 * Made-up scripts for the commands horrorsoft-world.ts knows, and what it makes of them, for world.py.
 * npx tsx tools/shared/horrorsoft_oracle/made-up-scripts.ts GAME OUTFILE [COUNT] [SEED]
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { unpackPkd } from '../horrorsoft-vga.ts';
import { loadWorld, modelledCommands, VAR, type Command, type HorrorsoftGame, type Script, type ScriptLine } from '../horrorsoft-world.ts';

const [game, out, countText = '600', seedText = '1'] = process.argv.slice(2);
const kind = game as HorrorsoftGame;
const folder = `data/${game}/amiga/data/`;
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(folder + name));
const scriptFiles = new Map(
  readdirSync(folder).filter((n) => /^(x?tables?\d\d|x?tbllist)$/i.test(n)).map((n) => [n, read(n)]),
);
const packed = read('gameamiga');
const world = loadWorld(kind, {
  program: read('runit'), database: game === 'waxworks' ? unpackPkd(packed) : packed, scriptFiles,
});
const old = kind === 'elvira';

let seed = Number(seedText);
const below = (n: number): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 12) % n;
};
const pick = <T>(list: readonly T[]): T => list[below(list.length)] as T;

const rooms = world.rooms();
const items = [...world.items.values()];
const isRoom = new Set(rooms);
const mazes = world.gridMazes();
const things = items.filter((i) => !isRoom.has(i.number) && i.child === 0 && !mazes.some((m) => m.item === i.number)).map((i) => i.number);
const withWords = items.filter((i) => i.properties.some((p) => p.type === 9)).map((i) => i.number);
const withValues = items.filter((i) => i.properties.some((p) => p.type === 2)).map((i) => i.number);
const doors = items.filter((i) => i.properties.some((p) => p.type === 8)).map((i) => i.number);
const partners = [things, rooms, withWords, withValues, doors].filter((l) => l.length > 0);

/** Later numbers that move the first item into the second (or somewhere); Elvira's beside them. */
const MOVES = new Set(old ? [47, 48, 51, 84, 280] : [30, 31, 32, 33, 58, 139]);
const TO_ROOM = old ? 77 : 55;
const FOUND = old ? [128, 129] : [77, 78];
const NEGATE = old ? 203 : 0;
const SCRIPT = old ? 105 : 71;
const LOOP = old ? 106 : 72;
const STOPS = new Set(old ? [98, 99, 100] : kind === 'elvira2' ? [69, 70] : [69]);
const [SET, PICTURE] = old ? [64, 224] : [42, 96];
/**
 * Not tried here: figures, "again" (used once below), a room's own scripts, random numbers, and
 * three that Waxworks no longer has (it does not even read their operands).
 */
const LEFT_OUT = new Set(
  old ? [75, 164, 226, 227, 228] : [53, 83, 98, 99, 100, 143, ...(kind === 'waxworks' ? [171, 172, 173] : [])],
);
const MAZE = new Set([167, 168, 169, 170, 171, 172, 173, 176]);
const SIDES = new Set(old ? [180] : [85, 144, 145, 146, 147, 148, 149, 150]);
const WHICH_LAST = new Set(old ? [106, 180, 206, 207, 208, 219, 220] : [72, 85, 90, 91, 92, 94, 95, 152]);
const WHICH_FIRST = new Set(old ? [266] : [37, 38, 130, 141]);
const BITS = new Set(old ? [] : [153, 154, 155, 156, 180, 181, 182, 183]);
const ITEM_BIT = new Set(old ? [106, 243, 249, 250, 251, 252, 253] : [28, 72, 115, 116, 117, 157, 158]);
const SUB = 29999;

const shapes = world.commandShapes;
const known = modelledCommands(kind).filter((op) => !LEFT_OUT.has(op) && !STOPS.has(op) && op !== 0);

/** Variables 200 to 209 hold small numbers, 210 holds -1; they are only read, so that operands can go through them. */
const through = (n: number): number => (below(6) === 0 ? VAR + 200 + (n % 10) : n);

function make(op: number, guard: Command[]): Command {
  const shape = shapes[op] as string;
  const maze = MAZE.has(op) && mazes.length > 0 && below(8) > 0 ? pick(mazes) : undefined;
  const args = [...shape].map((letter, i): number => {
    const last = i === shape.length - 1;
    if (letter === 'I') {
      if (maze) return maze.item;
      if (op === TO_ROOM) return pick(rooms);
      if (MOVES.has(op)) return i === 0 || op === 32 && !old ? pick(things) : pick(rooms);
      if (SIDES.has(op)) return below(4) ? pick(rooms) : pick([-9, ...things.slice(0, 20)]);
      const r = below(10);
      if (r === 0) return -9;
      if (r === 1) return -5; // -7 is nobody, and the user's scripts only use it for click boxes
      if (r < 4) {
        const which = below(2);
        guard.push({ op: FOUND[which] as number, args: [] });
        return which ? -3 : -1;
      }
      return pick(pick(partners));
    }
    if (letter === 'a' || letter === 'n') {
      const it = pick(items);
      return letter === 'a' ? (below(3) ? it.adjective : 0xffff) : below(3) ? it.noun : 0xffff;
    }
    if (letter === 'T') return pick(items).name & 0xffff;
    if (WHICH_LAST.has(op) && last) return pick([1, 2]);
    if (WHICH_FIRST.has(op) && i === 0) return pick([1, 2]);
    if ((op === (old ? 219 : 94) && i === 0) || (op === (old ? 220 : 95) && i === 1)) return pick([1, 2]);
    if (old && op >= 176 && op <= 178 && i === 1) return 0; // the only place the user's scripts use
    if (maze) return i === 1 ? 1 + below(maze.cells.length) : i === 2 ? below(6) : below(4);
    if (SIDES.has(op)) return below(6);
    if (ITEM_BIT.has(op) && i === 1) return op === LOOP && below(3) === 0 ? (letter === 'B' && !old ? VAR + 210 : 0xffff) : below(16);
    if (BITS.has(op)) return below(250);
    if (op === SCRIPT) return SUB;
    if (op === PICTURE) return i === 1 ? pick([4, 4, 3]) : below(9000);
    if ((op === (old ? 54 : 34) && i === 1) || (op === (old ? 55 : 35) && i === 2)) return below(old ? 8 : 4);
    if (op === (old ? 257 : 121) && i === 0) return below(20);
    if ((op === 151 || op === 152) && !old && i === 0) return below(20);
    // The first operand of nearly all others is a variable; only the numbers may be negative.
    if (letter === 'N' && i > 0 && below(4) === 0) return 0xffff - below(300);
    return through(below(10));
  });
  return { op, args };
}

function line(at: number, open: boolean): ScriptLine {
  const commands: Command[] = [];
  const op = at < known.length ? (known[at] as number) : pick(known);
  for (let i = 0; i < 1 + below(3); i++) {
    const guard: Command[] = [];
    const command = make(i === 0 ? op : pick(known), guard);
    commands.push(...guard);
    if (below(3) === 0) commands.push({ op: NEGATE, args: [] });
    commands.push(command);
  }
  // Leaves a trace of having come this far.
  commands.push({ op: SET, args: [100 + below(90), 1 + below(20000)] });
  if (open && below(12) === 0) commands.push({ op: pick([...STOPS]), args: [] });
  return { match: null, commands };
}

const jobs: unknown[] = [];
const used = new Set<number>();
const words = old ? 266 : 130;
const small: ScriptLine = {
  match: null, commands: [
    ...[1, 2].map((which): Command => {
      const it = pick(items);
      return { op: words, args: [which, it.adjective, it.noun] };
    }),
    ...Array.from({ length: 11 }, (_, i) => ({ op: SET, args: [200 + i, i === 10 ? 0xffff : (i * 7) % 10] })),
  ],
};
for (let n = 0; n < Number(countText); n++) {
  const place = pick(rooms);
  const cell = 1 + below(900);
  const facing = below(4);
  const lines = [small, ...Array.from({ length: 12 }, (_, i) => line((n * 12 + i) % (2 * known.length), i > 6))];
  if (n % 10 === 0) {
    // "Again" from the first line, three times.
    lines.push({ match: null, commands: [
      { op: old ? 65 : 43, args: [199, 1] }, { op: old ? 17 : 16, args: [199, 3] }, { op: old ? 164 : 83, args: [] },
    ] });
  }
  const sub: ScriptLine[] = Array.from({ length: 5 }, () => line(1e9, true)).map((l) => ({
    ...l, commands: l.commands.map((c) => (c.op === SCRIPT ? { op: SET, args: [1, 7] } : c)),
  }));
  const scripts: Script[] = [{ number: SUB - 1, source: '', lines }, { number: SUB, source: '', lines: sub }];
  for (const s of scripts) for (const l of s.lines) for (const c of l.commands) used.add(c.op);
  const after = world.trial(scripts, place, cell, facing);
  jobs.push({
    place, cell, facing,
    scripts: scripts.map((s) => [s.number, s.lines.map((l) => l.commands.map((c) => [c.op, ...c.args]))]),
    after: {
      vars: [...after.vars], bits: [...after.bits].sort((a, b) => a - b), cell: after.cell, subject: after.subject,
      object: after.object, items: [...after.items], picture: after.picture,
    },
  });
}
mkdirSync(dirname(out as string), { recursive: true });
writeFileSync(out as string, JSON.stringify({ shapes, count: Math.max(...world.items.keys()) + 1, commands: used.size, known: known.length, jobs }));
console.log(game, 'jobs', jobs.length, 'commands used', used.size, 'of', known.length, 'known; not used', known.filter((op) => !used.has(op)).join());
