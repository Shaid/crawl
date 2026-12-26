/** A monster's death, with the last level's two stages, against START.EXE on made-up records (`rules_oracle/death.py`). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { removeMonster } from '../monsters.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { level: number; sub: number; index: number; record: number[]; flags: number; after: number[]; calls: string[] };
const vectors = JSON.parse(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/death.json'), 'utf8')) as Vector[];
const MONSTERS = 0x6e2a, FLAGS = 0xcd2c;

function play(v: Vector): { calls: string[]; record: number[] } {
  const calls: string[] = [];
  const g = new Game2({ call: name => { if (name === 'game.won' || name === 'monster.reborn') calls.push(name); return 0; } });
  const m = MONSTERS + 30 * v.index;
  g.w16(0x6dce, v.level);
  g.w16(0x6dd0, v.sub);
  g.d.set(v.record, m);
  g.w16(FLAGS + 46 * v.record[0]!, v.flags);
  removeMonster(g, m, () => {});
  return { calls, record: Array.from(g.d.subarray(m, m + 30)) };
}
const KIND: Record<string, string> = { relocate: '', reborn: 'monster.reborn', 'ending,ending,ending,exit': 'game.won' };

describe('EOB2 monster death equals START.EXE', () => {
  it('leaves, rises again or ends the game', () => {
    for (const [i, v] of vectors.entries()) {
      const got = play(v), kind = KIND[v.calls.join(',')]!;
      expect([i, got.calls.join(',')]).toEqual([i, kind]);
      if (kind) expect([i, got.record]).toEqual([i, v.after]);
    }
  });
  it('null control: the second stage does not rise, the first does not end it', () => {
    const rose = vectors.filter(v => v.calls[0] === 'reborn');
    expect(rose.length).toBeGreaterThan(20);
    for (const v of rose) expect(play({ ...v, record: [1, ...v.record.slice(1)] }).calls).toEqual(['game.won']);
  });
});
