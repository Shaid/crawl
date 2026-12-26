/** The step against the game's routine (vectors/move.json.gz, synthetic maps only). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { forward as gatewayForward } from '../../gatewaytothesavagefrontier/rules.ts';
import type { Facing, ViewMap } from '../../gatewaytothesavagefrontier/view.ts';
import { forward, type MoveState } from '../rules.ts';

interface Case {
  map: number; density: number; level: number; x: number; y: number; facing: Facing; blocked: number; search: number; clock: number[];
  out: { x: number; y: number; blocked: number; clockAfter: number[] };
}
const vectors: { moves: Case[] } = JSON.parse(gunzipSync(readFileSync(resolve(import.meta.dirname, '../vectors/move.json.gz'))).toString());

function mapOf(c: Case): ViewMap {
  let s = c.map;
  const next = () => {
    s = Number((BigInt(s) * 1103515245n + 12345n) & 0x7fffffffn);
    return s >>> 16;
  };
  const nibble = () => (next() % 8 < c.density ? 1 + (next() % 15) : 0);
  const planes = new Uint8Array(1024);
  for (let i = 0; i < 512; i++) { const high = nibble(); planes[i] = (high << 4) | nibble(); }
  for (let i = 512; i < 1024; i++) planes[i] = next() % 256;
  return { planes, level: c.level };
}
const state = (c: Case): MoveState => ({ map: mapOf(c), x: c.x, y: c.y, facing: c.facing, blocked: c.blocked, search: c.search, clock: [...c.clock] });

describe('treasures forward step', () => {
  it('moves, stays and counts the time as the game does', () => {
    for (const [n, c] of vectors.moves.entries()) {
      const s = state(c);
      forward(s);
      expect({ x: s.x, y: s.y, blocked: s.blocked, clockAfter: s.clock }, `case ${n}`).toEqual(c.out);
    }
  });

  it('control: Gateway’s step does not pass', () => {
    const wrong = vectors.moves.filter((c) => {
      const s = state(c);
      gatewayForward({ ...s, offers: { bash: true, pick: true, knock: true } }, [], { roll: () => 1, choose: () => 'bash' });
      return s.x !== c.out.x || s.y !== c.out.y;
    });
    expect(wrong.length).toBeGreaterThan(0);
  });
});
