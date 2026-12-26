/** Spells that fly and monsters' casting against START.EXE (`rules_oracle/burst.py`). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { launchSpell } from '../burst.ts';
import { flyingStep, flyingUpdate } from '../flight.ts';
import { casts } from '../monsters.ts';
import { clearMember } from '../member.ts';
import { charTimer, special } from '../timers.ts';
import { monsterCast } from '../burst.ts';
import { farReader } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';

const EXE = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
type Kind = 'launch' | 'cast' | 'step' | 'update';
type Vector = { mem: [number, number[]][]; kind: Kind; args: number[]; written: [number, number][]; calls: (string | number)[][] };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/burst.json.gz'))).toString()) as Vector[];
const WORDS: Record<string, number> = { say: 1, print: 1, sound: 1, 'sound.door': 2, 'spell.end': 3, 'page.close': 0, 'burst.show': 1, script: 2, 'wall.hit': 2, 'party.redraw': 0 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  const far = farReader(new Uint8Array(readFileSync(EXE)));
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.redraw') return 0;
    if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff); return 0; }
    if (name === 'member.die') { clearMember(g, args[0]!); return 0; }
    if (name === 'member.special') { special(g, args[0]!, args[1]!); return 0; }
    if (name === 'armor.end') calls.push(['spell.end', args[0]!, args[1]!, 1]);
    else if (name === 'burst') calls.push(['burst.show', args[0]!]);
    else if (name === 'party.redraw') return 0;
    else if (name === 'monsters.cast') monsterCast(g, far, 0x6e2a + 30 * args[0]!, (args[1]! << 24) >> 24);
    else calls.push([name, ...args.slice(0, WORDS[name] ?? args.length).map(a => a & 0xffff)]);
    return 0;
  } });
  g.far = far;
  g.hitWall = (block, dir) => { calls.push(['wall.hit', block, dir & 0xffff]); return 0; };
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  spoil?.(g);
  const start = g.d.slice();
  const run = (block: number, flags: number) => { calls.push(['script', block, flags]); };
  const [a, b, c, d, e] = v.args as [number, number, number, number, number];
  if (v.kind === 'launch') launchSpell(g, (a << 24) >> 24, b, c, d, e);
  else if (v.kind === 'step') flyingStep(g, run);
  else if (v.kind === 'update') flyingUpdate(g, run);
  else casts(g, a);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    if (o >= 0xcc5c && o < 0xcc5c + 180 && (o - 0xcc5c) % 18 >= 14) continue;   // the record's pointer to its routine
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  const same = JSON.stringify(calls) === JSON.stringify(v.calls);
  return same ? null : `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
}

/** what a vector reaches, read off what the program wrote and called */
function reach(v: Vector) {
  const mem = new Uint8Array(0x10000);
  for (const [o, b] of v.mem) mem.set(b, o);
  const after = mem.slice();
  for (const [o, x] of v.written) after[o] = x;
  const word = (d: Uint8Array, o: number) => d[o]! | (d[o + 1]! << 8);
  const flying = (d: Uint8Array) => Array.from({ length: 10 }, (_, i) => !!d[0xcc5c + 18 * i]);
  const was = flying(mem), is = flying(after), out: string[] = [];
  const mon = (o: number) => Array.from({ length: 30 }, (_, i) => 0x6e2a + 30 * i + o);
  const mem6 = (o: number) => Array.from({ length: 6 }, (_, c) => 0xe608 + 0x159 * c + o);
  const got = {
    launched: is.some((x, i) => x && !was[i]),
    ended: was.some((x, i) => x && !is[i]),
    'monster hurt': mon(0xe).some(o => word(mem, o) !== word(after, o)),
    'monster held': mon(8).some(o => after[o] === 10 && mem[o] !== 10),
    'member hurt': mem6(0x1b).some(o => word(mem, o) !== word(after, o)),
    'member held': mem6(1).some(o => after[o]! & 4 && !(mem[o]! & 4)),
    'defence spent': !!(mem[0x6dde]! & 2) && !(after[0x6dde]! & 2),
    burst: v.calls.some(c => c[0] === 'burst.show'),
    thrown: v.kind === 'cast' && v.calls.length === 0 && is.some((x, i) => x && !was[i]),
    gaze: v.calls.some(c => c[0] === 'print'),
  };
  for (const [k, x] of Object.entries(got)) if (x) out.push(k);
  if (v.kind !== 'launch' && v.kind !== 'cast') for (let i = 0; i < 10; i++) if (was[i] && mem[0xcc5c + 18 * i] === 2) out.push(`spell ${mem[0xcc5c + 18 * i + 8]}`);
  return out;
}

describe.skipIf(!existsSync(EXE))('EOB2 flying spells equal START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, v.kind, play(v)] as const).filter(r => r[2] !== null);
    expect([wrong.length, wrong.slice(0, 4)]).toEqual([0, []]);
  });
  it('the vectors get there', () => {
    const count: Record<string, number> = {};
    for (const v of vectors) for (const k of reach(v)) count[k] = (count[k] ?? 0) + 1;
    console.log(vectors.length, JSON.stringify(count));
    for (const k of ['launched', 'ended', 'monster hurt', 'monster held', 'member hurt', 'member held', 'defence spent', 'burst', ...Array.from({ length: 9 }, (_, i) => `spell ${i}`)]) expect(count[k] ?? 0, k).toBeGreaterThan(5);
    expect(count.gaze ?? 0).toBeGreaterThan(3);
  });
  it('null control: other quarters, another launch table or other places struck are caught', () => {
    const caught = (kinds: Kind[], spoil: (g: Game2) => void) => vectors.filter(v => kinds.includes(v.kind) && play(v, spoil) !== null).length;
    expect(caught(['step', 'update'], g => { for (let i = 0; i < 16; i++) g.w8(0x2352 + i, g.u8(0x2352 + i) ^ 1); })).toBeGreaterThan(10);
    expect(caught(['launch'], g => { for (let i = 0; i < 9; i++) g.w8(0x255b + 4 * i, g.u8(0x255b + 4 * i) ^ 1); })).toBeGreaterThan(20);
    expect(caught(['step', 'update'], g => { for (let i = 0; i < 30; i++) g.w8(0x6e2a + 30 * i + 4, (g.u8(0x6e2a + 30 * i + 4) + 1) % 5); })).toBeGreaterThan(30);
  });
});
