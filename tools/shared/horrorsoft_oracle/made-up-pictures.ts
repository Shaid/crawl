/**
 * Made-up picture scripts over the pieces of the user's second files, and what
 * horrorsoft-picture-script.ts draws, for picture.py.
 * npx tsx tools/shared/horrorsoft_oracle/made-up-pictures.ts GAME FOLDER [COUNT] [SEED]
 * FOLDER is the one pictures.ts has filled; writes made-up.json there.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { composePicture, readPictureFile, readPictureScript } from '../horrorsoft-picture-script.ts';
import type { HorrorsoftGame, SlotItem } from '../horrorsoft-world.ts';

const [name, folder, countText = '400', seedText = '1'] = process.argv.slice(2) as [string, string, string?, string?];
const game = name as HorrorsoftGame;
const old = game === 'elvira';
let seed = Number(seedText);
const below = (n: number): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 12) % n;
};
const pick = <T>(list: readonly T[]): T => list[below(list.length)] as T;

const u16 = (b: Uint8Array, at: number): number => ((b[at] as number) << 8) | (b[at + 1] as number);
const plainOnly = new Set<string>();
const seconds = readdirSync(folder).filter((f) => f.endsWith('.2')).map((f) => {
  const bytes = new Uint8Array(readFileSync(`${folder}/${f}`));
  // Only pieces the zone's own scripts draw: some tables hold numbers that are no pieces.
  const first = f.replace('.2', '.1');
  if (!readdirSync(folder).includes(first)) return { zone: 0, bytes, pieces: [] };
  const own = readPictureFile(game, new Uint8Array(readFileSync(`${folder}/${first}`)));
  const pieces = [...new Set(own.pictures.flatMap((p) => readPictureScript(own, p.offset))
    .filter((c) => c.command === 10 && (c.args[0] as number) > 0 && (c.args[3] as number) < 4).map((c) => c.args[0] as number))].filter((n) => u16(bytes, 8 * n) < 4);
  for (const n of pieces) {
    // The program mirrors an unpacked piece in a buffer that large ones run over; no script does that.
    const height = u16(bytes, 8 * n + 4);
    if (height < 0x8000 && height * u16(bytes, 8 * n + 6) > 10000) plainOnly.add(`${f} ${n}`);
  }
  return { zone: Number(f.slice(0, -2)), bytes, pieces };
}).filter((s) => s.pieces.length > 2);

/** The later games' number -> Elvira's. */
const OLD = new Map([[34, 35], [35, 38], [36, 40], [37, 41], [38, 51], [39, 52], [40, 53], [41, 54]]);
const COMMANDS = [2, 5, 6, 7, 8, 9, 10, 10, 10, 10, 18, 20, 22, 26, 31, 35, 36, 37, 38, 39, 40, 41];
if (!old) COMMANDS.push(43, 44, 45, 46, 49, 50, 59);
const used = new Set<number>();

function command(op: number, args: number[]): number[] {
  used.add(op);
  return [old && op > 11 ? (OLD.get(op) ?? op + 1) : op, ...args];
}

function script(zone: number, pieces: number[], length: number, top: boolean): number[] {
  // Windows 10 and 11 have no size until a script gives them one, and the program then fills on and on.
  const out: number[] = top ? [...command(26, [10, 4, 9, 7, 60]), ...command(26, [11, 9, 40, 8, 90])] : [];
  const draw = (): number[] => {
    const through = !old && below(4) === 0;
    const piece = pick(pieces);
    const flags = through || plainOnly.has(`${zone}.2 ${piece}`) ? 2 * below(2) : below(4);
    return command(10, [through ? -(1 + below(5)) : piece, below(34) - 4, below(150) - 20, flags]);
  };
  const one = (op: number): number[] => {
    switch (op) {
      case 2: return top ? command(2, [100 * zone + pick([1, 2])]) : draw();
      case 36: return top ? command(36, [100 * zone + pick([1, 2]), pick([4, 10, 11])]) : draw();
      case 5: return command(5, [6 + below(6), below(3)]);
      case 6: case 7: return command(op, [below(4)]);
      case 8: return command(8, [below(4), below(4)]);
      case 9: return command(9, [below(4), below(3)]);
      case 18: {
        const over = [...draw(), ...(below(2) ? draw() : [])];
        return [...command(18, [2 * over.length]), ...over];
      }
      case 20: {
        // Three commands, repeated; a variable that counts picks the piece.
        const times = below(3) + 1;
        const body = [...draw(), ...command(40, [12, 1]), ...command(5, [12, 2]), ...draw()];
        return [...command(20, [times, times]), ...body, ...command(21, [-2 * (body.length + 5)])];
      }
      case 22: {
        const upper = game !== 'waxworks' && below(4) === 0 ? 0x80 : 0;
        return command(22, [below(4) + upper + (old && below(2) ? 1000 : 0)]);
      }
      case 26: {
        const x = below(18);
        const y = below(150);
        return command(26, [pick([10, 11]), x, y, 1 + below(20 - x), 1 + below(199 - y)]);
      }
      case 31: return command(31, [pick([4, 4, 3, 0, 10, 11])]);
      case 35: return command(35, [pick([4, 10, 11, 3]), below(16)]);
      case 37: return command(37, [below(16), below(0x800)]);
      case 38: return command(38, [6 + below(6)]);
      case 39: return command(39, [6 + below(6), below(3)]);
      case 40: case 41: return command(op, [6 + below(6), below(3)]);
      case 43: case 44: case 49: case 50: return command(op, [below(20)]);
      case 45: return command(45, [pick([4, 10, 3]), below(2)]);
      case 46: return command(46, [below(4)]);
      case 59: return command(59, []);
      default: return draw();
    }
  };
  // After 36 the program puts a fill (35) off until the next frame; no script of the games has a 36.
  let inWindow = false;
  for (let i = 0; i < length; i++) {
    const op = pick(COMMANDS);
    inWindow ||= op === 36;
    out.push(...one(inWindow && (op === 35 || op === 2) ? 10 : op));
  }
  return [...out, ...draw(), 0];
}

const jobs: unknown[] = [];
for (let n = 0; n < Number(countText); n++) {
  const { zone, bytes: second, pieces } = pick(seconds);
  // Header at 16, its second entry at 36; colours at 64; tables, then scripts.
  const scripts = [script(zone, pieces, 10, true), script(zone, pieces, 4, false), script(zone, pieces, 4, false)];
  const words: number[] = [0, 4, 0, 64, 0, 16, 0, 0];
  while (words.length < 18) words.push(0);
  words.push(0, 3, 0, 0, 0, 192, 0, 192 + 24);
  while (words.length < 32) words.push(0);
  for (let i = 0; i < 64; i++) words.push(below(0x800));
  let at = 192 + 24;
  scripts.forEach((s, i) => {
    words.push(100 * zone + i, below(16), 0, at);
    at += 2 * s.length;
  });
  scripts.forEach((s) => words.push(...s));
  const first = new Uint8Array(2 * words.length);
  words.forEach((w, i) => {
    first[2 * i] = (w >> 8) & 255;
    first[2 * i + 1] = w & 255;
  });
  const file = readPictureFile(game, first);
  const vars = new Map<number, number>([...[1, 2, 3, 4, 5].map((v): [number, number] => [v, pick(pieces)]),
    ...[6, 7, 8, 9, 10, 11].map((v): [number, number] => [v, below(3)])]);
  const bits = new Set(Array.from({ length: 8 }, () => below(20)));
  const room = 20;
  const slots = new Map<number, SlotItem>(
    [0, 1, 2, 3].map((s) => [s, { item: 30 + s, parent: pick([20, 21, 30, 31, 32]), state: below(3) }]),
  );
  const c = composePicture(100 * zone, { zone: (z) => (z === zone ? { first: file, second } : undefined), vars, bits, room, slots });
  jobs.push({
    picture: 100 * zone, from: 'made-up', first: Buffer.from(first).toString('hex'),
    vars: [...vars], bits: old ? [] : [...bits], room,
    slots: [...slots].map(([s, i]) => [s, i.item, i.parent, i.state]),
    sha: createHash('sha256').update(c.indices).digest('hex'),
    palette: c.palette.map((p) => ((p.r / 17) << 8) | ((p.g / 17) << 4) | (p.b / 17)),
    unmodelled: c.unmodelled,
  });
}

writeFileSync(`${folder}/made-up.json`, JSON.stringify({
  zones: seconds.map((s) => [s.zone, s.zone]), jobs,
}));
console.log(game, 'jobs', jobs.length, 'commands used', used.size);
