/**
 * The town services' screens (game-rules 24): every service of event opcode 0x0E run WHOLE in the oracle with nothing quiet but the operating system
 * (`rules_oracle/rules17.py`, units `pic*`), on the remake's 68000 interpreter (`m68k.ts`, `cpu.ts`; helpers in `picvec.ts`). Strict memory, keys, host calls, the
 * picture at every key wait and at the end on both pages. Null controls: a changed key, a picture without its pen changes, the zero flag flipped every 1,000 instructions. Needs the
 * user's `mm2`; without it the file skips.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { load } from './vectors.ts';
import { PIC_ENTRY, picAgrees, have, type PicOpts } from './picvec.ts';

const UNITS = Object.keys(PIC_ENTRY);
const avail = (u: string) => existsSync(resolve('tools/mm2/rules_oracle/generated', `${u}.json`)) || existsSync(resolve('tools/mm2/rules_oracle/vectors', `${u}.json.gz`));

describe.skipIf(!have)('town service screens and explore commands on the 68000 interpreter (rules17 pic* / exp*)', () => {
  for (const u of UNITS) {
    it.skipIf(!avail(u))(`${u}: footprint, keys, host calls and the picture at every key wait agree`, () => {
      const V = load(u);
      const bad: string[] = [];
      V.forEach((v: any, i: number) => { const e = picAgrees(v, u); if (e) bad.push(`#${i}: ${e}`); });
      expect(bad.slice(0, 5)).toEqual([]);
      expect(V.length).toBeGreaterThan(0);
    });
  }
  it.skipIf(!avail('pictemple'))('null controls: a changed first key, pen changes ignored, the zero flag flipped every 1,000 instructions each break agreement', () => {
    const V = load('pictemple').slice(0, 12);
    for (const o of [{ keyDelta: true }, { noPen: true }, { flipZero: true }] as PicOpts[]) {
      const broken = V.filter((v: any) => picAgrees(v, 'pictemple', o) !== null).length;
      expect(broken, JSON.stringify(o)).toBeGreaterThan(V.length / 2);
    }
  });
});
