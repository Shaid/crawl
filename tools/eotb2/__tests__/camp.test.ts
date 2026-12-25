/** Resting in camp against START.EXE (`rules_oracle/camp.py`); monsters' turns and flight are only counted. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { restSteps } from '../camp.ts';
import { Game2 } from '../remake/rules.ts';

const turns: (string | number)[][] = [];
vi.mock('../monsters.ts', async original => ({ ...(await original<typeof import('../monsters.ts')>()), monsterTurn: (_: unknown, group: number) => { turns.push(['monsters', group]); } }));
vi.mock('../flight.ts', () => ({ flyingStep: () => { turns.push(['flying']); }, flyingUpdate: () => {} }));

type Vector = { mem: [number, number[]][]; answers: number[]; keys: number; written: [number, number][]; calls: (string | number)[][]; broke: number };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/camp.json.gz'))).toString()) as Vector[];
const WORDS: Record<string, number> = { sound: 1, 'spell.end': 3, 'page.close': 0, 'member.die': 1, 'char.redraw': 1, 'camp.message': 1, dream: 0 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  turns.length = 0;
  const calls = turns;
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.timer') calls.push([name, ...args]);          // the clock and a death's clearing are stubbed there
    else if (name === 'member.die') calls.push([name, args[0]!]);
    else if (name === 'armor.end') calls.push(['spell.end', args[0]!, args[1]!, 1]);
    else if (name === 'camp.dream') calls.push(['dream']);
    else if (name === 'camp.after') calls.push([name]);
    else calls.push([name, ...args.slice(0, WORDS[name] ?? args.length).map(a => a & 0xffff)]);
    return 0;
  } });
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  const start = g.d.slice(), answers = [...v.answers];
  let keys = v.keys;
  const steps = restSteps(g, () => {}, () => --keys < 0);
  let r = steps.next(false);
  while (!r.done) {
    if ('ask' in r.value) { calls.push(['ask', r.value.ask]); r = steps.next(!!answers.shift()); }
    else { calls.push(['hours', r.value.hours]); r = steps.next(false); }
  }
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    const want = written.get(o) ?? before[o]!;
    // (scratch the program keeps while it draws)
    if (o === 0x62a5 || o === 0x1db6 || o === 0x65fa || o === 0x65fb) continue;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  if (!!v.broke !== r.value) return `broke ${r.value}`;
  // redraws are left out: the program's damage routine asks for one of its own
  const got = calls.filter(c => c[0] !== 'char.redraw'), want = v.calls.filter(c => c[0] !== 'char.redraw');
  const n = got.findIndex((c, i) => JSON.stringify(c) !== JSON.stringify(want[i]));
  return n === -1 && got.length === want.length ? null : `call ${n}: ${JSON.stringify(got.slice(n, n + 3))} for ${JSON.stringify(want.slice(n, n + 3))} (${got.length}/${want.length})`;
}

describe('EOB2 resting equals START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, play(v)] as const).filter(r => r[1] !== null);
    expect([wrong.length, wrong.slice(0, 4)]).toEqual([0, []]);
  });
  it('the vectors get there, and another count or no healers are caught', () => {
    const have = (name: string) => vectors.filter(v => v.calls.some(c => c[0] === name)).length;
    const eighth = vectors.filter(v => v.calls.some(c => c[0] === 'hours' && (c[1] as number) >= 8)).length;
    console.log(vectors.length, { learnt: have('camp.learnt'), healed: have('camp.healed'), eighth, after: have('camp.after'), died: have('member.die') });
    expect([have('camp.learnt') > 30, have('camp.healed') > 10, eighth > 15]).toEqual([true, true, true]);
    const caught = (spoil: (g: Game2) => void) => vectors.filter(v => play(v, spoil) !== null).length;
    expect(caught(g => { for (let i = 0; i < 6; i++) g.w8(0x0ee8 + i, 0x20); })).toBeGreaterThan(30);
    expect(caught(g => { for (let k = 0; k < 16; k++) g.w8(0x71ca + 14 * (20 + k) + 4, 0); })).toBeGreaterThan(30);
  });
});
