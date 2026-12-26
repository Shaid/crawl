/**
 * How often the user's scripts call each native function: counts only, nothing of the scripts is printed.
 * `npx tsx tools/landsoflore/census.ts` (needs the `.PAK` files under `build/cache/landsoflore/iso/DATA`).
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readPak } from './pak.ts';
import { loadEmc } from './emc.ts';
import { disassembleEmc } from './decode-emc.ts';

const ROOT = 'build/cache/landsoflore/iso/DATA';
const calls = new Map<string, number[]>();      // per kind of file: count per native
const files = new Map<string, number>();
const failed: string[] = [];
const paks = [...readdirSync(ROOT).filter(f => f.endsWith('.PAK')), 'ENG/STARTUP.PAK', 'ENG/GENERAL.PAK'];
for (const pak of paks) {
  if (!existsSync(join(ROOT, pak))) continue;
  for (const [name, data] of readPak(readFileSync(join(ROOT, pak)))) {
    if (!/\.(EMC|INF|INI)$/.test(name) || String.fromCharCode(...data.subarray(0, 4)) !== 'FORM') continue;
    const kind = /^LEVEL\d+\.INF$/.test(name) ? 'level.inf' : /^LEVEL\d+\.INI$/.test(name) ? 'level.ini' : name.toLowerCase();
    files.set(kind, (files.get(kind) ?? 0) + 1);
    const count = calls.get(kind) ?? new Array<number>(256).fill(0);
    calls.set(kind, count);
    try {
      loadEmc(data);
      for (const i of disassembleEmc(data)) if (i.opcode === 14) count[i.param & 0xff]!++;
    } catch (e) { failed.push(`${pak}:${name}: ${(e as Error).message}`); }
  }
}
console.log('files', Object.fromEntries(files), 'failed', failed);
for (const [kind, count] of calls) {
  const used = count.map((n, i) => [i, n] as const).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  console.log(kind, `${used.length} natives, ${used.reduce((s, x) => s + x[1], 0)} calls:`, used.map(x => `${x[0]}:${x[1]}`).join(' '));
}
