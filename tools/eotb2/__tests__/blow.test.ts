/** A monster's attack against START.EXE's: made-up members and types (`rules_oracle/blow.py`). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { monsterAttack } from '../blow.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { mem: [number, number[]][]; monster: number; written: [number, number][]; calls: (string | number)[][] };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/blow.json.gz'))).toString()) as Vector[];
const WORDS: Record<string, number> = { 'member.disarm': 1, 'member.special': 2, 'member.die': 1, sound: 1, 'armor.end': 2, 'page.close': 0, 'char.timer': 5 };

function play(v: Vector, spoil?: (g: Game2) => void): boolean {
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => { if (name !== 'char.redraw') calls.push([name, ...(name === 'member.disarm' ? [args[1]!] : args.slice(0, WORDS[name] ?? args.length))]); return 0; } });
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  monsterAttack(g, v.monster);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) if (g.d[o] !== (written.get(o) ?? before[o])) return false;
  return JSON.stringify(calls) === JSON.stringify(v.calls);
}

describe('EOB2 monster attack equals START.EXE', () => {
  it('on made-up members and types', () => {
    expect(vectors.length).toBe(600);
    expect(vectors.map((v, i) => (play(v) ? -1 : i)).filter(i => i >= 0)).toEqual([]);
  });
  it('null control: the other order of members, or no armour, is caught', () => {
    const other = (g: Game2) => { for (let i = 0; i < 16; i++) g.w8(0x30d6 + i, g.u8(0x30d6 + i) ^ 1); };
    const bare = (g: Game2) => { for (let c = 0; c < 6; c++) g.w8(0xe608 + 0x159 * c + 0x1f, 10); };
    expect(vectors.filter(v => !play(v, other)).length).toBeGreaterThan(100);
    expect(vectors.filter(v => !play(v, bare)).length).toBeGreaterThan(60);
    const held = (g: Game2) => { for (let k = 1; k < 5; k++) g.w16(0x946e + 16 * k + 14, 0); };
    const knocked = vectors.filter(v => v.calls.some(c => c[0] === 'member.disarm')).length;
    console.log(`blows that knock a thing away: ${knocked}`);
    expect(vectors.filter(v => !play(v, held)).length).toBeGreaterThanOrEqual(knocked);
    expect(knocked).toBeGreaterThan(20);
  });
});
