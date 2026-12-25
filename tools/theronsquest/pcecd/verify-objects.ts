/**
 * `npx tsx tools/theronsquest/pcecd/verify-objects.ts [dungeon...] [--control]`
 *
 * The object type of `objects.ts` against the program's routine, for every
 * carried thing of each dungeon. Null control: `--control` compares with the
 * next thing's type.
 */
import { openDisc } from './disc.ts';
import { QUEST_COUNT } from './dungeon.ts';
import { objectTypes } from './objects.ts';
import { blockLba, BLOCK_SECTORS } from './oracle.ts';
import { openMachine } from './views.ts';

/** The fixed bank's "object type of the thing at $36". */
const OBJECT_TYPE = 0x5bc8;

const args = process.argv.slice(2);
const control = args.includes('--control') && !!args.splice(args.indexOf('--control'), 1);
const disc = openDisc();
let total = 0;
let equal = 0;
for (const q of args.length ? args.map((a) => Number(a) - 1) : Array.from({ length: QUEST_COUNT }, (_, i) => i)) {
  const { machine, quest } = openMachine(disc, q);
  const typeOf = objectTypes(disc.read(blockLba(q), BLOCK_SECTORS));
  const things = quest.maps.flatMap((m) => m.squares.flatMap((s) => s.things)).filter((t) => t.type >= 5 && t.type <= 10);
  things.forEach((t, i) => {
    const cpu = machine.cpu;
    const ref = t.index | (t.type << 10);
    cpu.write(0x2036, ref & 0xff);
    cpu.write(0x2037, ref >> 8);
    cpu.call(OBJECT_TYPE);
    total++;
    if (cpu.a === typeOf(control ? things[(i + 1) % things.length]! : t)) equal++;
  });
}
console.log(`${equal}/${total} object types equal`);
