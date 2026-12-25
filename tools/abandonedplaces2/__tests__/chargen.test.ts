/** AP2 party generator against the program's routines (vectors: amiga/oracle/chargen.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { adjust, cycle, generator, genSections, ready, remaining, startingParty, TEMPLATES } from '../amiga/chargen.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/chargen.json.gz');
const have = existsSync(VECTORS) && ['chargen', 'Gen_00.txt'].every((n) => existsSync(resolve(CACHE, n)));
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));
const madeUpNames = new TextEncoder().encode(Array.from({ length: TEMPLATES }, (_, i) => `N${String(i).padStart(2, '0')}-made\n`).join(''));

describe.skipIf(!have)('AP2 party generator', () => {
  const run = (tamper: (code: Uint8Array) => void = () => undefined): { steps: number; bad: number } => {
    const code = read('chargen');
    tamper(code);
    const g = generator(code, madeUpNames);
    let steps = 0, bad = 0;
    const cases: [[string, ...number[]], string][][] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    for (const c of cases) {
      let party = startingParty(g);
      for (const [[kind, who = 0, a = 0, b = 0], hash] of c) {
        if (kind === 'start') party = startingParty(g);
        else if (kind === 'cycle') cycle(g, party, who, a as 1);
        else adjust(g, party[who]!, a, b as 1);
        const h = createHash('sha1');
        for (const r of party) h.update(r);
        for (const r of party) { const n = remaining(g, r); h.update(Uint8Array.of((n >> 8) & 0xff, n & 0xff)); }
        steps++;
        if (h.digest('hex').slice(0, 12) !== hash) { bad++; break; }
      }
    }
    return { steps, bad };
  };
  it('party and points equal the program\'s after every selection', () => {
    expect(run()).toEqual({ steps: 4840, bad: 0 });
  });
  it('null control: with the cost table shifted a word they differ', () => {
    expect(run((c) => c.copyWithin(0x20 + 0x5bc, 0x20 + 0x5be, 0x20 + 0x5dc)).bad).toBe(40);
  });
  it('the user\'s names file has a name for every template and the starting party may set out', () => {
    const sections = genSections(read('Gen_00.txt'));
    expect(sections.length).toBeGreaterThanOrEqual(6);
    expect(sections[5]!.length).toBeGreaterThanOrEqual(9 * TEMPLATES - 1);
    const g = generator(read('chargen'), sections[5]!);
    const party = startingParty(g);
    expect(ready(party)).toBe(true);
    for (const c of party) expect(remaining(g, c)).toBeGreaterThanOrEqual(0);
  });
});
