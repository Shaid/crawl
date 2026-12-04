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
import { PIC_ENTRY, picAgrees, have, unruns, type PicOpts } from './picvec.ts';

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
    }, 120_000);
  }
  it.skipIf(!avail('pictemple'))('null controls: a changed first key, pen changes ignored, the zero flag flipped every 1,000 instructions each break agreement', () => {
    const V = load('pictemple').slice(0, 12);
    for (const o of [{ keyDelta: true }, { noPen: true }, { flipZero: true }] as PicOpts[]) {
      const broken = V.filter((v: any) => picAgrees(v, 'pictemple', o) !== null).length;
      expect(broken, JSON.stringify(o)).toBeGreaterThan(V.length / 2);
    }
  });
  it.skipIf(!avail('view3d'))('view3d null control (game-rules 25.4): another facing letter in the read footprint changes the clip blits or the picture', () => {
    const V = load('view3d').filter((v: any) => v.blits.length > 2).slice(0, 12);
    const FACE = 0x167ffe - 31153, L = [0x4e, 0x45, 0x53, 0x57];
    const broken = V.filter((v: any) => {
      const init = unruns(v.init), k = String(FACE);
      if (!(k in init)) return true;
      return picAgrees({ ...v, init: { ...init, [k]: L[(L.indexOf(init[k]) + 1) & 3] } }, 'view3d') !== null;
    }).length;
    expect(V.length).toBeGreaterThan(5);
    expect(broken).toBeGreaterThan(V.length / 2);
  });
});
