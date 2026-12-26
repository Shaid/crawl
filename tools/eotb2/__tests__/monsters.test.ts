import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { addMonster, monsterTurn, noticeAll } from '../monsters.ts';
import { Game2 } from '../remake/rules.ts';

interface Vector { mem: [number, number[]][]; kind: 'turn' | 'noticeAll' | 'add'; args: number[]; written: [number, number][]; calls: (string | number)[][] }

const vectors = JSON.parse(gunzipSync(readFileSync(new URL('../rules_oracle/vectors/monsters.json.gz', import.meta.url))).toString()) as Vector[];
/** how many words of each call the program's vector keeps */
const words: Record<string, number> = { 'monsters.attack': 0, 'script': 2, 'sound.at': 2, 'sound.door': 1, 'timer.on': 2 };

function run(v: Vector, spoil = false): { writes: [number, number][]; calls: (string | number)[][] } {
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name, args) => {
    if (name in words) calls.push([name, ...args.slice(0, words[name])]);
    return 0;
  } });
  for (const [o, bytes] of v.mem) g.d.set(bytes, o);
  if (spoil) g.w16(0x6dd2, g.u16(0x6dd2) + 2);
  const script = (block: number, flags: number) => { calls.push(['script', block & 0xffff, flags]); };
  if (v.kind === 'turn') monsterTurn(g, v.args[0]!, script);
  else if (v.kind === 'noticeAll') noticeAll(g);
  else {
    const [slot, group, block, place, dir, type, picture, mode, pause, a, b] = v.args as number[];
    addMonster(g, { slot: slot!, group: group!, block: block!, place: place!, dir: dir!, type: type!, picture: picture!, mode: mode!, pause: pause!, items: [a!, b!] }, script);
  }
  return { writes: v.written.map(([o]) => [o, g.u8(o)]), calls };
}

/** bytes the port changed that the program did not */
function extra(v: Vector): number[] {
  const g = new Game2({ call: () => 0 });
  for (const [o, bytes] of v.mem) g.d.set(bytes, o);
  const before = g.d.slice(), after = new Game2({ call: () => 0 }, g.d.slice());
  const script = () => {};
  if (v.kind === 'turn') monsterTurn(after, v.args[0]!, script);
  else if (v.kind === 'noticeAll') noticeAll(after);
  else return [];
  const known = new Set(v.written.map(([o]) => o));
  return [...after.d.keys()].filter(o => after.d[o] !== before[o] && !known.has(o));
}

describe('EOB2 monsters against START.EXE', () => {
  it('writes and calls what the program does, on made-up monsters', () => {
    const bad = vectors.flatMap((v, i) => {
      const r = run(v);
      return JSON.stringify(r.writes) === JSON.stringify(v.written) && JSON.stringify(r.calls) === JSON.stringify(v.calls) && !extra(v).length ? [] : [i];
    });
    expect(bad).toEqual([]);
    expect(vectors.length).toBeGreaterThan(600);
  }, 30000);
  it('null control: with the party two squares off, many turns differ', () => {
    const turns = vectors.filter(v => v.kind === 'turn');
    const differ = turns.filter(v => JSON.stringify(run(v, true).writes) !== JSON.stringify(v.written)).length;
    expect(differ).toBeGreaterThan(turns.length / 4);
  });
});
