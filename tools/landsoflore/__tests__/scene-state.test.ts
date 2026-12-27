import { gunzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sceneSetUp, sceneTakeDown, type SceneMemory } from '../scene-state.ts';

const file = 'tools/landsoflore/rules_oracle/vectors/scenestate.json.gz';
interface V { u: string; a: number[]; s: { window: number; byte7fdc: number; byte81fe: number; scene: number[] }; window: number; byte7fdc: number; scene: number[] }

function run(v: V, shift = 0): boolean {
  const ds = new Uint8Array(0x10000), fs = new Uint8Array(0x100);
  const m: SceneMemory = { ds, fs, u16: a => ds[a]! | (ds[a + 1]! << 8), w16: (a, x) => { ds[a] = x; ds[a + 1] = x >> 8; } };
  m.w16(0x7fd6, v.s.window); ds[0x7fdc] = v.s.byte7fdc; ds[0x81fe] = v.s.byte81fe; fs.set(v.s.scene, 0x44);
  const args = v.a.map((_, i) => v.a[(i + shift) % v.a.length]!);
  if (v.u === 'native146') sceneSetUp(m, args); else sceneTakeDown(m, args);
  return m.u16(0x7fd6) === v.window && ds[0x7fdc] === v.byte7fdc && v.scene.every((x, i) => fs[0x44 + i] === x);
}

describe.skipIf(!existsSync(file))('a person\'s or a shop\'s screen set up and taken down', () => {
  const vectors = () => JSON.parse(gunzipSync(readFileSync(file)).toString()) as V[];
  it('leaves the state the program leaves', () => {
    const all = vectors();
    expect(all.length).toBeGreaterThan(1000);
    expect(all.filter(v => !run(v))).toHaveLength(0);
  });
  it('control: with the arguments turned by one, many cases differ', () => {
    const all = vectors();
    expect(all.filter(v => !run(v, 1)).length).toBeGreaterThan(all.length / 10);
  });
});
