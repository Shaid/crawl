/** Throwing, shooting, things in flight and the knocked-out thing against START.EXE (`rules_oracle/flight.py`). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { disarm } from '../blow.ts';
import { flyingStep, flyingUpdate, scriptThrow, shoot, throwHand, throwItem } from '../flight.ts';
import { useHand } from '../strike.ts';
import { clearMember } from '../member.ts';
import { charTimer } from '../timers.ts';
import { Game2 } from '../remake/rules.ts';

type Kind = 'hand' | 'throw' | 'shoot' | 'step' | 'update' | 'upper' | 'script' | 'disarm';
type Vector = { mem: [number, number[]][]; kind: Kind; args: number[]; written: [number, number][]; calls: (string | number)[][] };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/flight.json.gz'))).toString()) as Vector[];
/** how many of a call's words say something */
const WORDS: Record<string, number> = { say: 1, print: 1, sound: 1, 'sound.door': 1, 'spell.end': 3, 'page.close': 0, 'burst.show': 1, script: 2, 'item.other': 2, 'item.picked': 1, 'wall.hit': 2, 'member.disarm': 1 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.redraw') return 0;
    if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff); return 0; }
    if (name === 'member.die') { clearMember(g, args[0]!); return 0; }
    if (name === 'armor.end') { calls.push(['spell.end', args[0]!, args[1]!, 1]); return 0; }
    if (name === 'member.disarm') calls.push([name, args[1]!]);
    else if (name === 'skip:the end of a shield') calls.push(['spell.end', ...args]);
    else calls.push([name, ...args.slice(0, WORDS[name] ?? args.length).map(a => a & 0xffff)]);
    return 0;
  } });
  g.hitWall = (block, dir) => { calls.push(['wall.hit', block, dir & 0xffff]); return 0; };
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  const start = g.d.slice();
  const run = (block: number, flags: number) => { calls.push(['script', block, flags]); };
  const [a, b, c] = v.args as [number, number, number];
  if (v.kind === 'hand') useHand(g, a, b, run);
  else if (v.kind === 'throw') throwItem(g, a, b, c);
  else if (v.kind === 'shoot') shoot(g, a, b);
  else if (v.kind === 'step') flyingStep(g, run);
  else if (v.kind === 'update') flyingUpdate(g, run);
  else if (v.kind === 'upper') throwHand(g, g.u16(a + 0x38));
  else if (v.kind === 'script') scriptThrow(g, g.s8(a + 1), g.u16(a + 3), g.s8(a + 5), g.s8(a + 6));
  else disarm(g, a);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  // the disarm's two lines of words around the name are the engine's to say
  const want = v.kind === 'disarm' ? v.calls.filter(c => c[0] !== 'say' && c[0] !== 'print') : v.calls;
  const same = JSON.stringify(calls) === JSON.stringify(want);
  return same ? null : `calls ${JSON.stringify(calls)} for ${JSON.stringify(want)}`;
}

/** what a vector reaches, read off what the program wrote and called */
function reach(v: Vector) {
  const mem = new Uint8Array(0x10000);
  for (const [o, b] of v.mem) mem.set(b, o);
  const after = mem.slice();
  for (const [o, x] of v.written) after[o] = x;
  const word = (d: Uint8Array, o: number) => d[o]! | (d[o + 1]! << 8);
  const flying = (d: Uint8Array) => Array.from({ length: 10 }, (_, i) => !!d[0xcc5c + 18 * i]);
  const was = flying(mem), is = flying(after);
  return {
    launched: is.some((x, i) => x && !was[i]),
    ended: was.some((x, i) => x && !is[i]),
    'monster hurt': Array.from({ length: 30 }, (_, i) => 0x6e2a + 30 * i + 0xe).some(o => word(mem, o) !== word(after, o)),
    'member hurt': Array.from({ length: 6 }, (_, c) => 0xe608 + 0x159 * c + 0x1b).some(o => word(mem, o) !== word(after, o)),
    wall: v.calls.some(c => c[0] === 'wall.hit'),
  };
}

describe('EOB2 things in flight equal START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, v.kind, play(v)] as const).filter(r => r[2] !== null);
    expect([wrong.length, wrong.slice(0, 4)]).toEqual([0, []]);
  });
  it('the vectors get there', () => {
    const count: Record<string, number> = {};
    for (const v of vectors) for (const [k, x] of Object.entries(reach(v))) if (x) count[`${v.kind} ${k}`] = (count[`${v.kind} ${k}`] ?? 0) + 1;
    console.log(vectors.length, JSON.stringify(count));
    for (const [key, least] of [['step ended', 100], ['step monster hurt', 30], ['step member hurt', 20], ['step wall', 40], ['update monster hurt', 10], ['shoot launched', 30], ['throw launched', 40], ['upper launched', 30], ['script launched', 30]] as const) {
      expect(count[key] ?? 0, key).toBeGreaterThan(least);
    }
  });
  it('null control: other flight paths, other ammunition or other places thrown from are caught', () => {
    const caught = (kinds: Kind[], spoil: (g: Game2) => void) => vectors.filter(v => kinds.includes(v.kind) && play(v, spoil) !== null).length;
    expect(caught(['step'], g => { for (let i = 0; i < 16; i++) g.w8(0x5cff + i, g.u8(0x5cff + i) ^ 1); })).toBeGreaterThan(60);
    expect(caught(['step', 'update'], g => { for (let i = 0; i < 24; i++) g.w8(0x32d4 + i + 3, 20); })).toBeGreaterThan(3);
    expect(caught(['shoot'], g => { for (let i = 9; i < 14; i++) g.w8(0x5531 + i, 7); })).toBeGreaterThan(30);
    expect(caught(['throw', 'upper'], g => { for (let i = 0; i < 16; i++) g.w8(0x2342 + i, g.u8(0x2342 + i) ^ 1); })).toBeGreaterThan(40);
  });
});
