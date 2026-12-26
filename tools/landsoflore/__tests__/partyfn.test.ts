/** Script functions 4, 76, 90, 103, 104, 110 and 133 against the program (`rules_oracle/partyfn.py`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { lookNative, padAction } from '../level-natives';
import { LolRules } from '../rules';

const FILE = join(__dirname, '../rules_oracle/vectors/partyfn.json.gz');
interface Vec { fn: number; args: number[]; pokes: [string, number, number[]][]; calls: unknown[]; r: number; size?: number; die?: number }

describe.skipIf(!existsSync(FILE))('Lands of Lore: script functions about the party and the pack', () => {
  const all = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString()) as Vec[];
  const state = (v: Vec) => {
    const g = new LolRules({ call: () => 0 });
    for (const [seg, at, data] of v.pokes) data.forEach((b, i) => (seg === 'fs' ? g.fw8(at + i, b) : g.w8(at + i, b)));
    return g;
  };
  const look = (v: Vec, size: number, die: number, args = v.args) =>
    lookNative(state(v), v.fn, i => args[i]! & 0xffff, { size: () => size, roll: () => die });

  it('answers what the program answers', () => {
    const vectors = all().filter(v => [90, 104, 110, 133].includes(v.fn));
    expect(vectors.length).toBeGreaterThan(150);
    for (const v of vectors) expect(look(v, 0, 0), `function ${v.fn}`).toBe(v.r);
    // null control: another kind asked for must not give the same answers
    const asked = vectors.filter(v => v.fn === 133 && v.r === 1);
    expect(asked.some(v => look(v, 0, 0, [v.args[0]!, 200, v.args[2]!]) !== v.r)).toBe(true);
  });

  it('picks the member for a skill as the program does', () => {
    const vectors = all().filter(v => v.fn === 103);
    let control = 0;
    for (const v of vectors) {
      expect((v.calls[0] as number[]).slice(1)).toEqual([1, 100]);
      expect(look(v, v.size!, v.die!)).toBe(v.r);
      if (look(v, v.size!, 1) !== v.r) control++;        // null control: another die
    }
    expect(control).toBeGreaterThan(0);
  });

  it('presses the movement button of the number, and gives the pack the thing asked for', () => {
    const names = ['forward', 'back', 'left', 'right', 'turnLeft', 'turnRight'];    // the order of the routines stood in
    for (const v of all().filter(x => x.fn === 4)) {
      const facing = v.pokes.find(p => p[1] === 0x7fdf)![2][0]!;
      expect(padAction(v.args[0]!, facing)).toBe(names[v.calls[0] as number]);
      if (v.args[0]! >= 6) expect([0, 1, 2, 3].map(d => padAction(v.args[0]!, d)).filter(a => a === padAction(v.args[0]!, facing))).toHaveLength(1);
    }
    for (const v of all().filter(x => x.fn === 76)) {
      const [make, pack, drop] = v.calls as [string, ...number[]][];
      expect(make).toEqual(['make', ...v.args]);
      expect(pack![0]).toBe('pack');
      expect(drop === undefined).toBe(v.r === 1);
    }
  });
});
