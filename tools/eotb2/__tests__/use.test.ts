/** Scrolls, wands, potions and the like against START.EXE (`rules_oracle/use.py`). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { chooseTarget } from '../spells.ts';
import { useHand } from '../strike.ts';
import { eat, useThing } from '../use.ts';
import { clearMember } from '../member.ts';
import { charTimer, special } from '../timers.ts';
import { farReader } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';

const EXE = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
type Vector = { mem: [number, number[]][]; kind: 'use' | 'choose' | 'eat'; args: number[]; written: [number, number][]; calls: (string | number)[][] };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/use.json.gz'))).toString()) as Vector[];
const WORDS: Record<string, number> = { say: 1, print: 1, sound: 1, 'sound.door': 2, 'spell.end': 3, 'page.close': 0, 'burst.show': 1, script: 2, 'item.picked': 1 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  const far = farReader(new Uint8Array(readFileSync(EXE)));
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.redraw' || name === 'monsters.update') return 0;
    if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff); return 0; }
    if (name === 'member.die') { clearMember(g, args[0]!); return 0; }
    if (name === 'member.special') { special(g, args[0]!, args[1]!); return 0; }
    if (name === 'item.other') { useThing(g, far, args[0]!, args[1]!, args[2]!); return 0; }
    if (name === 'armor.end') calls.push(['spell.end', args[0]!, args[1]!, 1]);
    else if (name === 'potion.say') calls.push(['say', args[0]!]);
    else if (name === 'spell.say' && args[0] === 0x5825) calls.push(['print', args[1]!], ['print', args[0]!]);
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
  if (v.kind === 'eat') eat(g, v.args[0]!);
  else if (v.kind === 'choose') chooseTarget(g, far, (v.args[0]! << 24) >> 24);
  else useHand(g, v.args[0]!, v.args[1]!, (block, flags) => { calls.push(['script', block, flags]); });
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    if (o >= 0x58d2 && o < 0x58e2 && ((o - 0x58d2) & 2)) continue;
    if ((o >= 0xdf10 && o < 0xdf14) || (o >= 0xe5a8 && o < 0xe5ac)) continue;
    if ((o >= 0xdf2e && o < 0xdf32) || (o >= 0xcc5c && o < 0xcc5c + 180 && (o - 0xcc5c) % 18 >= 14)) continue;   // far pointers to routines
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  const same = JSON.stringify(calls) === JSON.stringify(v.calls);
  return same ? null : `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
}

function reach(v: Vector): string[] {
  const mem = new Uint8Array(0x10000);
  for (const [o, b] of v.mem) mem.set(b, o);
  const after = mem.slice();
  for (const [o, x] of v.written) after[o] = x;
  const word = (o: number, d = mem) => d[o]! | (d[o + 1]! << 8);
  if (v.kind === 'choose') return ['choose'];
  if (v.kind === 'eat') {
    const f = 0xe608 + 0x159 * v.args[0]! + 0x25;
    return ['eat', ...(after[f] !== mem[f] ? [after[f] === 100 ? 'filled up' : 'fed'] : []), ...(v.calls.some(c => c[0] === 'say' || c[0] === 'print') ? ['not eaten'] : [])];
  }
  const [c, h] = v.args as [number, number], slot = 0xe608 + 0x159 * c + 0xdd + 2 * h;
  const item = word(slot), at = 0x71ca + 14 * item, use = word(0x946e + 16 * mem[at + 4]! + 14);
  const out = [`use ${use}`];
  if (word(slot, after) === 0) out.push('used up');
  if (after[at + 2]! === mem[at + 2]! - 1) out.push('charge spent');
  if (use === 14 && word(slot, after) === 0) out.push(`potion ${mem[at + 0xd]}`);
  if (v.calls.some(x => x[0] === 'say' && x[1] === 0x5817)) out.push('cast');
  return out;
}

describe.skipIf(!existsSync(EXE))('EOB2 things used equal START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, v.kind, play(v)] as const).filter(r => r[2] !== null);
    
    expect([wrong.length, wrong.slice(0, 4)]).toEqual([0, []]);
  });
  it('the vectors get there', () => {
    const count: Record<string, number> = {};
    for (const v of vectors) for (const k of reach(v)) count[k] = (count[k] ?? 0) + 1;
    console.log(vectors.length, JSON.stringify(count));
    for (const k of ['use 9', 'use 10', 'use 14', 'use 18', 'use 19', 'use 20', 'used up', 'charge spent', 'cast', 'choose', 'eat', 'fed', 'filled up', 'not eaten', ...Array.from({ length: 8 }, (_, i) => `potion ${i}`)]) expect(count[k] ?? 0, k).toBeGreaterThan(3);
  });
  it('null control: another wands table or other charges are caught', () => {
    const caught = (spoil: (g: Game2) => void) => vectors.filter(v => play(v, spoil) !== null).length;
    expect(caught(g => { for (let i = 1; i < 6; i++) g.w8(0x377e + i, g.u8(0x377e + i) === 4 ? 15 : 4); })).toBeGreaterThan(10);
    expect(caught(g => { for (let n = 1; n < 9; n++) g.w8(0x71ca + 14 * n + 2, g.u8(0x71ca + 14 * n + 2) + 1); })).toBeGreaterThan(5);
    expect(caught(g => { for (let c = 0; c < 6; c++) g.w16(0xe608 + 0x159 * c + 0x1d, 12); })).toBeGreaterThan(5);
  }, 30000);                                                      // three passes over every vector
});
