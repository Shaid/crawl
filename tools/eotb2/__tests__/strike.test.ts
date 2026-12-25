/** The party's blow, the members' clocks and the monsters' touches against START.EXE (`rules_oracle/strike.py`). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { useHand } from '../strike.ts';
import { clearMember } from '../member.ts';
import { charTimer, runCharTimers, special } from '../timers.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { mem: [number, number[]][]; kind: 'hand' | 'timers' | 'special'; args: number[]; written: [number, number][]; calls: (string | number)[][] };
const all = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/strike.json.gz'))).toString()) as Vector[];
const vectors = all;
/** how many of a call's words say something */
const WORDS: Record<string, number> = { say: 1, print: 1, sound: 1, 'spell.end': 3, 'page.close': 0, 'burst.show': 1, script: 2, 'item.other': 2 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.redraw') return 0;
    if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff); return 0; }
    if (name === 'member.die') { clearMember(g, args[0]!); return 0; }
    if (name === 'armor.end') { calls.push(['spell.end', args[0]!, args[1]!, 1]); return 0; }
    if (name === 'skip:the end of a shield') calls.push(['spell.end', ...args]);
    else if (name.startsWith('skip:')) calls.push([name]);
    else calls.push([name, ...args.slice(0, WORDS[name] ?? args.length).map(a => a & 0xffff)]);
    return 0;
  } });
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  const start = g.d.slice();
  if (v.kind === 'hand') useHand(g, v.args[0]!, v.args[1]!, (block, flags) => { calls.push(['script', block, flags]); });
  else if (v.kind === 'timers') runCharTimers(g, v.args[0]!);
  else special(g, v.args[0]!, v.args[1]!);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  const same = JSON.stringify(calls) === JSON.stringify(v.calls);
  return same ? null : `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
}

describe('EOB2 party blow, member clocks and touches equal START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, v.kind, play(v)] as const).filter(r => r[2] !== null);
    expect([wrong.length, wrong.slice(0, 4)]).toEqual([0, []]);
  });
  it('null control: no strength, no saving throws or a slower clock are caught', () => {
    const caught = (kind: string, spoil: (g: Game2) => void) => vectors.filter(v => v.kind === kind && play(v, spoil) !== null).length;
    expect(caught('hand', g => { for (let i = 0; i < 24; i++) { g.w8(0x3298 + i, 0); g.w8(0x32bb + i, 0); } })).toBeGreaterThan(8);
    expect(caught('special', g => { for (let i = 0; i < 0x200; i++) g.w8(0x4000 + i, 1); })).toBeGreaterThan(3);
    expect(caught('timers', g => { g.w16(0x6686, 0); g.w16(0x6684, 0); })).toBeGreaterThan(100);
  });
});
