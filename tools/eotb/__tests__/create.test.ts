/** The roll of a new member, the starting gear and the first spells equal the original (rules_oracle/chargen.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as create from '../create.ts';
import { handFree } from '../combat.ts';
import { armorClass } from '../spells.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
interface Vector { ch: number; pokes: [number, string][]; writes: [number, string][] }
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/chargen-${u}.json.gz`))).toString());
let spoil: ((d: Uint8Array) => void) | undefined;

function check(unit: string, v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const want = d.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  spoil?.(d);
  const g = new Game({ call: () => 0 }, d);
  if (unit === 'roll') create.rollCharacter(g, v.ch);
  else { create.startingGear(g, c => armorClass(g, c, handFree)); create.firstSpells(g); }
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  return '';
}
const failures = (u: string) => load(u).map((v, i) => [i, check(u, v)] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 character creation equals the original code', () => {
  for (const u of ['roll', 'gear']) {
    it(u, () => {
      expect(load(u).length).toBeGreaterThan(50);
      const f = failures(u);
      if (process.env.SDBG && f.length) console.log(u, f.length, f.slice(0, Number(process.env.SDBG)).map(x => x.join(' | ')).join('\n'));
      expect(f.length).toBe(0);
    }, 60000);
  }
  it('null control: another die for the roll', () => {
    spoil = d => { d[0x8784] = (d[0x8784]! + 1) & 255; d[0x8786] = d[0x8786]! ^ 7; };
    try { expect(failures('roll').length).toBeGreaterThan(200); } finally { spoil = undefined; }
  });
  it('null control: every class another first item', () => {
    spoil = d => { for (let c = 0; c < 15; c++) d[0x6101 + 4 * c] = (d[0x6101 + 4 * c]! + 1) % 11; };
    try { expect(failures('gear').length).toBeGreaterThan(20); } finally { spoil = undefined; }
  });
});
