/** The spells that reach what is near against START.EXE (`rules_oracle/near.py`). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ENDS, HANDLERS } from '../spells.ts';
import { clearMember } from '../member.ts';
import { charTimer, special } from '../timers.ts';
import { farReader } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';

const EXE = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
type Vector = { mem: [number, number[]][]; n: number; end: boolean; written: [number, number][]; calls: (string | number)[][] };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/near.json.gz'))).toString()) as Vector[];
const WORDS: Record<string, number> = { say: 1, print: 1, sound: 1, 'sound.door': 2, 'spell.end': 3, 'page.close': 0, 'burst.show': 1, script: 2 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  const far = farReader(new Uint8Array(readFileSync(EXE)));
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.redraw' || name === 'monsters.update') return 0;
    if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff); return 0; }
    if (name === 'member.die') { clearMember(g, args[0]!); return 0; }
    if (name === 'member.special') { special(g, args[0]!, args[1]!); return 0; }
    if (name === 'armor.end') calls.push(['spell.end', args[0]!, args[1]!, 1]);
    else if (name === 'spell.say') calls.push(args.length > 1 ? ['say', args[0]!] : ['print', args[0]!]);
    else calls.push([name, ...args.slice(0, WORDS[name] ?? args.length).map(a => a & 0xffff)]);
    return 0;
  } });
  g.far = far;
  g.hitWall = (block, dir) => { calls.push(['wall.hit', block, dir & 0xffff]); return 0; };
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  const start = g.d.slice();
  if (v.end) ENDS[v.n]!(g, g.u8(0xcbc2));
  else HANDLERS[v.n]!(g, g.u8(0xcbc2), g.u8(0xd0b0), far);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    if (o >= 0x58d2 && o < 0x58e2 && ((o - 0x58d2) & 2)) continue;   // the cone's far pointers (the harness's segment)
    if ((o >= 0xdf10 && o < 0xdf14) || (o >= 0xe5a8 && o < 0xe5ac)) continue;
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  const same = JSON.stringify(calls) === JSON.stringify(v.calls);
  return same ? null : `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
}

/** what a vector reaches, read off what the program wrote and said */
function reach(v: Vector) {
  const mem = new Uint8Array(0x10000);
  for (const [o, b] of v.mem) mem.set(b, o);
  const after = mem.slice();
  for (const [o, x] of v.written) after[o] = x;
  const word = (d: Uint8Array, o: number) => d[o]! | (d[o + 1]! << 8);
  const mon = (o: number) => Array.from({ length: 30 }, (_, i) => 0x6e2a + 30 * i + o);
  const hands = Array.from({ length: 6 }, (_, c) => [0, 1].map(h => 0xe608 + 0x159 * c + 0xdd + 2 * h)).flat();
  return {
    'monster hurt': mon(0xe).some(o => word(mem, o) !== word(after, o)),
    'monster changed': [8, 0x16].some(k => mon(k).some(o => mem[o] !== after[o])),
    'weapon given': hands.some(o => word(after, o) >= 11 && word(after, o) < 18 && word(mem, o) === 0),
    'weapon taken': hands.some(o => word(mem, o) >= 11 && word(mem, o) < 18 && word(after, o) === 0),
    refused: v.calls.some(c => c[0] === 'spell.end'),
    said: v.calls.some(c => c[0] === 'say' || c[0] === 'print'),
  };
}

describe.skipIf(!existsSync(EXE))('EOB2 spells on what is near equal START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, v.n, play(v)] as const).filter(r => r[2] !== null);
    const by: Record<string, number> = {};
    for (const [, n] of wrong) by[n] = (by[n] ?? 0) + 1;
    expect([wrong.length, by, wrong.slice(0, 4)]).toEqual([0, {}, []]);
  });
  it('the vectors get there', () => {
    const count: Record<string, number> = {};
    for (const v of vectors) for (const [k, x] of Object.entries(reach(v))) if (x) count[`${v.n}${v.end ? ' end' : ''} ${k}`] = (count[`${v.n}${v.end ? ' end' : ''} ${k}`] ?? 0) + 1;
    console.log(vectors.length, JSON.stringify(count));
    for (const n of [2, 23, 26, 30, 35, 48, 52, 56, 58]) expect(count[`${n} monster hurt`] ?? 0, `${n}`).toBeGreaterThan(0);
    for (const n of [19, 27, 31]) expect(count[`${n} monster changed`] ?? 0, `${n}`).toBeGreaterThan(1);
    for (const n of [6, 18, 40]) { expect(count[`${n} weapon given`] ?? 0, `${n}`).toBeGreaterThan(8); expect(count[`${n} end weapon taken`] ?? 0, `${n} end`).toBeGreaterThan(4); expect(count[`${n} refused`] ?? 0, `${n}`).toBeGreaterThan(4); }
  });
  it('null control: another front rank, other levels or other monster places are caught', () => {
    const caught = (spoil: (g: Game2) => void) => vectors.filter(v => play(v, spoil) !== null).length;
    expect(caught(g => { for (let k = 0; k < 6; k++) g.w8(0x56a2 + k, g.u8(0x56a2 + k) ^ 1); })).toBeGreaterThan(40);
    expect(caught(g => { for (let k = 0; k < 6; k++) g.w8(0xe608 + 0x159 * k + 0x26, g.u8(0xe608 + 0x159 * k + 0x26) + 4); })).toBeGreaterThan(30);
    expect(caught(g => { for (let i = 0; i < 30; i++) g.w8(0x6e2a + 30 * i + 4, (g.u8(0x6e2a + 30 * i + 4) + 1) % 5); })).toBeGreaterThan(20);
  });
});
