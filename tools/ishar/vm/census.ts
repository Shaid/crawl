/**
 * Opcode census over every script of the four titles, from the user's files (unpacked in memory, nothing written):
 * what each title's scripts can reach, and which of those opcodes the VM has and has verified. Prints counts and
 * opcode numbers only.
 *
 *   npx tsx tools/ishar/vm/census.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unpackSilmarilsScript } from '../../shared/silmarils-unpack.ts';
import { entryPoints, walk } from './decode.ts';
import { Vm } from './index.ts';

const TITLES: [string, string][] = [
  ['Ishar 1', 'data/ishar/amigaaga'], ['Ishar 2', 'data/ishar2/amigaaga'],
  ['Ishar 3', 'data/ishar3/amigaaga'], ['Crystals', 'data/crystalsofarborea/amiga'],
];
/** handlers that differ from Ishar 1's in each title's interpreter (normalised disassembly comparison) */
const DIFFER: Record<string, string> = {
  'Ishar 2': '54 55 56 58 5a 5f 60 68 8f 94 be d8',
  'Ishar 3': '01 29 30 31 35 36 38 39 3c 3e 40 46 4c 4d 4e 4f 53 54 55 56 58 59 5a 5b 5f 60 61 68 69 77 78 81 8c 8e 8f 90 94 95 a0 a2 a3 a4 a5 ac b2 b3 b4 b5 be c1 c2 c8 ca cb d8 df e2 e3 e4 e5',
  'Crystals': '04 06 1e 20 27 28 2a 38 39 3c 40 45 4c 4d 51 53 54 55 56 58 59 5a 5b 5f 60 61 68 77 78 79 7a 7b 7c 7d 80 81 84 85 86 87 88 89 8c 8d 8e 8f 90 93 94 95 96 97 98 9c 9d a2 a3 a4 a5 ac ad ae af bb bc be c3 c4 c5 ca cb cd ce d1 d6 d8',
};

const vectorOps = () => {
  const vectors = JSON.parse(gunzipSync(readFileSync(resolve('tools/ishar/vm/__tests__/vectors.json.gz'))).toString()) as { op: number | string }[];
  // opcodes with vectors from the Ishar 1 interpreter (the 'frame' vectors are not an opcode)
  return new Set(vectors.flatMap(v => (typeof v.op === 'number' ? [v.op] : [])));
};
const hex = (ops: Iterable<number>) => [...ops].sort((a, b) => a - b).map(o => o.toString(16).padStart(2, '0')).join(' ') || '-';

export function census(dir: string) {
  const used = new Map<number, number>(), failures = new Map<string, number>(), shifted = new Map<string, number>();
  let scripts = 0, clean = 0, instructions = 0, controlClean = 0;
  for (const name of readdirSync(dir).sort()) {
    const buf = readFileSync(resolve(dir, name));
    let data: Uint8Array;
    try {
      const r = unpackSilmarilsScript(buf);
      if (!r) continue;
      data = r.data;
    } catch { continue; }
    if (data.length < 16) continue;
    scripts++;
    const w = walk(data);
    if (!w.failures.size) clean++;
    instructions += w.instructions;
    for (const [op, n] of w.used) used.set(op, (used.get(op) ?? 0) + n);
    for (const [why, n] of w.failures) failures.set(why, (failures.get(why) ?? 0) + n);
    // null control: the same walk started one byte late must mostly fail
    const late = walk(data, entryPoints(data).map(e => e + 1));
    if (!late.failures.size) controlClean++;
    for (const [why, n] of late.failures) shifted.set(why, (shifted.get(why) ?? 0) + n);
  }
  return { scripts, clean, controlClean, instructions, used, failures, shifted };
}

const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
function main(): void {
  const verified = vectorOps();
  for (const [title, dir] of TITLES) {
    if (!existsSync(dir)) { console.log(`${title}: no data`); continue; }
    const c = census(dir);
    const ops = [...c.used.keys()];
    console.log(`\n${title}: ${c.scripts} scripts, ${c.clean} walked without a failure (started one byte late: ${c.controlClean}); ` +
      `${c.instructions} instructions, ${ops.length} opcodes; ${total(c.failures)} paths given up (late: ${total(c.shifted)})`);
    console.log(`  not implemented: ${hex(ops.filter(o => !Vm.ops[o]))}`);
    console.log(`  implemented, no vectors: ${hex(ops.filter(o => Vm.ops[o] && !verified.has(o)))}`);
    if (DIFFER[title]) {
      const d = new Set(DIFFER[title]!.split(' ').map(h => parseInt(h, 16)));
      const hit = ops.filter(o => d.has(o));
      console.log(`  handler differs from Ishar 1 (vectors do not apply): ${hit.length}: ${hex(hit)}`);
    }
    const top = [...c.failures].sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (top.length) console.log(`  failures: ${top.map(([w, n]) => `${w} x${n}`).join('; ')}`);
  }
}

if (process.argv[1]?.endsWith('census.ts')) main();
