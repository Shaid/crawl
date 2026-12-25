import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { GameJson } from '../remake/data.ts';
import { loadMonsters } from '../remake/fight.ts';

type Packed = [string, string[], string[]];
interface Case { files: GameJson['monsters']; commands: [number, number, number][]; difficulty: number; out: Packed[] }

const cases: Case[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/addmonsters.json.gz', import.meta.url))).toString());
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** what the script's addMonsters puts on the other side, the slot byte included */
function build(c: Case, difficulty: number): Packed[] {
  const list = c.commands.map(([id, count, picture]) => ({ id, count: Math.max(1, count), picture }));
  return loadMonsters({ monsters: c.files } as GameJson, list, difficulty).map((s) => [hex(s.record), s.items.map(hex), s.effects.map(hex)]);
}

describe('addMonsters (0x2CCCA with the loader 0x334E6)', () => {
  it('makes the same records, items and effects', () => {
    for (const c of cases) expect(build(c, c.difficulty)).toEqual(c.out);
  });

  it('control: another difficulty gives other hit points', () => {
    const changed = cases.filter((c) => c.difficulty < 2);
    expect(changed.length).toBeGreaterThan(5);
    expect(changed.filter((c) => JSON.stringify(build(c, 2)) !== JSON.stringify(c.out)).length).toBeGreaterThan(changed.length * 0.8);
  });
});
