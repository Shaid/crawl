import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { placeOf } from '../floor';
import { lockParty } from '../level-natives';
import { LolRules } from '../rules';

const path = join(__dirname, '../rules_oracle/vectors/walltakes.json.gz');
interface V { b: number; side: number; dir: number; wall: number; shape: number; hand: number; hit: number; r: number; calls: (string | number)[][] }

/** what the port does, written as the program's calls; `dir` may be turned for the null control */
function run(v: V, dir = v.dir) {
  const calls: (string | number)[][] = [];
  const g = new LolRules({
    call: (name, args) => {
      if (name === 'hitTest') { calls.push(['hit', args[0]!]); return v.hit; }
      const [x, y] = placeOf(args[0]!, args[1]!, args[2]!);
      calls.push(['drop', v.hand, x, y, 8, 1], ['hand', 0]);
      return 0;
    },
  });
  g.w8(0x8203 + 10 * v.b + v.side, v.wall); g.w8(0x536e + v.wall, v.shape); g.w16(0x8048, v.hand); g.w16(0x7fdf, dir);
  return { r: g.wallTakes(v.b, v.side), calls };
}

describe.skipIf(!existsSync(path))('Lands of Lore: a wall that takes the thing in the hand', () => {
  it('makes the program\'s calls', () => {
    const v = JSON.parse(gunzipSync(readFileSync(path)).toString()) as V[];
    expect(v.length).toBeGreaterThan(100);
    for (const c of v) expect(run(c)).toEqual({ r: c.r, calls: c.calls });
    // a null control: with the party turned, every thing that is taken comes to lie elsewhere
    const taken = v.filter(c => c.r === 1);
    expect(taken.length).toBeGreaterThan(20);
    expect(taken.filter(c => JSON.stringify(run(c, (c.dir + 1) & 3).calls) === JSON.stringify(c.calls)).length).toBe(0);
  });
});

const locks = join(__dirname, '../rules_oracle/vectors/locks.json.gz');
interface Lock { held: number; was: string; members: number[]; arg: number | null; r: number; lock: number; flags: number[] }

describe.skipIf(!existsSync(locks))('Lands of Lore: the controls locked and freed (script functions 179, 180)', () => {
  const run = (v: Lock, held = v.held) => {
    const g = new LolRules({ call: () => 0 });
    g.fw8(0x45, held); g.fw8(0x48, parseInt(v.was, 16));
    v.members.forEach((f, m) => { g.fw8(0x362d + 0x82 * m, f); g.fw8(0x362e + 0x82 * m, f >> 8); });
    const r = lockParty(g, v.arg);
    return { r, lock: g.f8(0x48), flags: [0, 1, 2, 3].map(m => g.f16(0x362d + 0x82 * m)) };
  };
  it('writes what the program writes', () => {
    const v = JSON.parse(gunzipSync(readFileSync(locks)).toString()) as Lock[];
    expect(v.length).toBeGreaterThan(70);
    for (const c of v) expect(run(c)).toEqual({ r: c.r, lock: c.lock, flags: c.flags });
    // a null control: with the byte at 45 the other way, locking must answer differently
    const locking = v.filter(c => c.arg !== null);
    expect(locking.filter(c => run(c, c.held ? 0 : 1).r === c.r).length).toBe(0);
  });
});
