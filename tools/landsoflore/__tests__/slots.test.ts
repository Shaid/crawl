/** The animation slots' frame runs against the program (`rules_oracle/slots.py`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import { slotUpkeep, startSlot, stopSlot } from '../slots';

const FILE = join(__dirname, '../rules_oracle/vectors/slots.json.gz');
interface Vec { op: 'upkeep' | 36 | 42; a: number[]; i: [string, number, string][]; w: [string, number, string][]; s: number[] }

describe.skipIf(!existsSync(FILE))('Lands of Lore: animation slots', () => {
  const all = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString()) as Vec[];
  /** the data segment after the port's run, against the program's */
  function same(v: Vec, spoil = false): boolean {
    const g = new LolRules({ call: () => 0 });
    for (const [, at, hex] of v.i) Buffer.from(hex, 'hex').forEach((b, k) => g.w8(at + k, b));
    // the control: every slot one further on in its count of runs
    if (spoil) for (let n = 0; n < 6; n++) g.w8(0x4ee0 + 0xb5 * n + 0x10, g.u8(0x4ee0 + 0xb5 * n + 0x10) + 1);
    const before = g.ds.slice();
    const heard: number[] = [];
    if (v.op === 'upkeep') slotUpkeep(g, id => heard.push(id));
    else if (v.op === 36) startSlot(g, v.a[0]!, v.a[1]!);
    else stopSlot(g, v.a[0]!);
    const want = before.slice();
    for (const [, at, hex] of v.w) Buffer.from(hex, 'hex').forEach((b, k) => { want[at + k] = b; });
    return JSON.stringify(heard) === JSON.stringify(v.s) && Buffer.from(g.ds).equals(Buffer.from(want));
  }

  it('writes and sounds as the program does', () => {
    const vectors = all();
    expect(vectors.length).toBeGreaterThan(800);
    expect(vectors.filter(v => !same(v)).length).toBe(0);
  });

  it('can fail: with the frames moved on by one, many runs differ', () => {
    const upkeep = all().filter(v => v.op === 'upkeep' && v.w.length);
    expect(upkeep.length).toBeGreaterThan(200);
    expect(upkeep.filter(v => !same(v, true)).length).toBeGreaterThan(upkeep.length / 2);
  });
});
