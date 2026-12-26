/** The monsters' own spells, turning the dead and the wall of force against START.EXE (`rules_oracle/turn.py`). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { impact } from '../burst.ts';
import { expireForces } from '../near.ts';
import { run } from '../remake/script.ts';
import { HANDLERS, PRIEST } from '../spells.ts';
import { clearMember } from '../member.ts';
import { charTimer, special } from '../timers.ts';
import { farReader } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';

const EXE = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
type Vector = { mem: [number, number[]][]; job: string; spell: number | null; written: [number, number][]; calls: (string | number)[][] };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/turn.json.gz'))).toString()) as Vector[];
const WORDS: Record<string, number> = { say: 1, print: 1, sound: 1, 'sound.door': 2, 'spell.end': 3, 'page.close': 0, 'burst.show': 1, script: 2 };

function play(v: Vector, spoil?: (g: Game2) => void): string | null {
  const far = farReader(new Uint8Array(readFileSync(EXE)));
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => {
    if (name === 'char.redraw' || name === 'monsters.update' || name === 'party.redraw') return 0;
    if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff); return 0; }
    if (name === 'member.die') { clearMember(g, args[0]!); return 0; }
    if (name === 'member.special') { special(g, args[0]!, args[1]!); return 0; }
    if (name === 'armor.end') calls.push(['spell.end', args[0]!, args[1]!, 1]);
    else if (name === 'burst') calls.push(['burst.show', args[0]!]);
    else if (name === 'spell.say') calls.push(args.length > 1 ? ['say', args[0]!] : ['print', args[0]!]);
    else calls.push([name, ...args.slice(0, WORDS[name] ?? args.length).map(a => a & 0xffff)]);
    return 0;
  } });
  g.far = far;
  g.hitWall = (block, dir) => { calls.push(['wall.hit', block, dir & 0xffff]); return 0; };
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  if (v.job === 'shake') {                                        // the script's own bookkeeping is not the scene's
    run(g, shakeBlock(g), 0xff);
    const written = new Map(v.written);
    const wrong = [0xd0aa, 0x62a5].filter(o => g.d[o] !== (written.get(o) ?? before[o]));
    return wrong.length || !calls.some(c => String(c[0]).startsWith('skip:')) ? `shake ${wrong}` : null;
  }
  spoil?.(g);
  const start = g.d.slice();
  if (v.job === 'monster') impact(g, far, 0xcc5c, (block, flags) => { calls.push(['script', block, flags]); });
  else if (v.job === 'expire') expireForces(g);
  else HANDLERS[v.job === 'turn' ? PRIEST + 29 : 25]!(g, g.u8(0xcbc2), g.u8(0xd0b0), far);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    if ((o >= 0x58d2 && o < 0x58e2 && ((o - 0x58d2) & 2)) || (o >= 0xdf10 && o < 0xdf14) || (o >= 0xf16e && o < 0xf26e)) continue;   // far pointers and the line buffer
    const want = written.get(o) ?? before[o]!;
    if (g.d[o] !== want && !(spoil && g.d[o] === start[o] && want === before[o])) return `byte ${o.toString(16)}: ${g.d[o]} for ${want}`;
  }
  const plain = (l: (string | number)[][]) => JSON.stringify(l).replace(/"say"/g, '"print"');
  const same = plain(calls) === plain(v.calls);
  return same ? null : `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
}

/** a made-up square whose script is the one instruction 0xE2 of kind 0 */
function shakeBlock(g: Game2): number {
  g.script = Uint8Array.from([0, 0, 0, 0, 0xe2, 0, 0, 0xf1]);
  g.w16(g.block(5) + 8, 4);
  g.w16(g.block(5) + 4, 0);
  return 5;
}

function reach(v: Vector): string[] {
  const mem = new Uint8Array(0x10000);
  for (const [o, b] of v.mem) mem.set(b, o);
  const after = mem.slice();
  for (const [o, x] of v.written) after[o] = x;
  const changed = (from: number, size: number, n: number, k: number) => Array.from({ length: n }, (_, i) => from + size * i + k).some(o => mem[o] !== after[o]);
  const name = v.job === 'monster' ? `spell ${v.spell}` : v.job, out = [name];
  if (changed(0xe608, 0x159, 6, 0x1b)) out.push(`${name} member hurt`);
  if (changed(0x6e2a, 30, 30, 0x16)) out.push(`${name} monster touched`);
  if (changed(0x6e2a, 30, 30, 0xe)) out.push(`${name} monster hurt`);
  if (changed(0x6e2a, 30, 30, 0xb)) out.push(`${name} turned away`);
  if (changed(0x9346, 6, 5, 0)) out.push(`${name} slot changed`);
  if (v.job === 'expire' && v.written.some(([o, x]) => o >= 0xa360 && x === 0 && mem[o] === 0x4a)) out.push(`${name} wall gone`);
  return out;
}

describe.skipIf(!existsSync(EXE))('EOB2 monsters\' spells, turning and walls of force equal START.EXE', () => {
  it('on made-up state', () => {
    const wrong = vectors.map((v, i) => [i, v.job, v.spell, play(v)] as const).filter(r => r[3] !== null);
    expect([wrong.length, [...new Map(wrong.map(w => [`${w[1]} ${w[2]}`, w])).values()].map(w => String(w).slice(0, 300))]).toEqual([0, []]);
  });
  it('the vectors get there', () => {
    const count: Record<string, number> = {};
    for (const v of vectors) for (const k of reach(v)) count[k] = (count[k] ?? 0) + 1;
    console.log(vectors.length, JSON.stringify(count));
    for (const k of ['spell 66 member hurt', 'spell 67 member hurt', 'spell 68 member hurt', 'spell 65 member hurt', 'spell 63 member hurt', 'turn monster touched', 'turn turned away', 'wall slot changed', 'expire wall gone', 'shake']) expect(count[k] ?? 0, k).toBeGreaterThan(3);
  });
  it('null control: another turning table, clock or member level is caught', () => {
    const caught = (spoil: (g: Game2) => void) => vectors.filter(v => play(v, spoil) !== null).length;
    expect(caught(g => { for (let k = 0; k < 196; k++) g.w8(0x346a + k, g.u8(0x346a + k) === 0xff ? 1 : 0xff); })).toBeGreaterThan(20);
    expect(caught(g => g.w32(0x6684, g.u32(0x6684) + 100000))).toBeGreaterThan(15);
    expect(caught(g => { for (let c = 0; c < 6; c++) g.w8(0xe608 + 0x159 * c + 0x26, 1); })).toBeGreaterThan(10);
  });
});
