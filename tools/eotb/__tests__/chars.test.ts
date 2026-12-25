/** Character timers, food and experience equal the original on synthetic worlds (rules_oracle/chars.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as chars from '../chars.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
interface Vector { pokes: [number, string][]; writes: [number, string][]; calls: [string, number[]][]; port: [string, ...number[]] }
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/chr-${u}.json.gz`))).toString());

const ops: Record<string, (g: Game, ...a: number[]) => void> = {
  charTimer: (g, c, d, w, r) => chars.charTimer(g, c!, d!, w!, r!),
  charFire: (g, c) => chars.charFire(g, c!),
  hunger: g => chars.hunger(g),
  shuffle: g => chars.shuffle(g),
  experience: (g, n) => chars.partyExperience(g, n!),
};
let spoil: ((d: Uint8Array) => void) | undefined;
/** the remake's own calls, and the original's message texts they stand for */
const OWN = new Set(['char.level', 'text.build', 'text.show']);
/** arguments of which only the low byte is set by the original */
const trim = (n: string, a: number[]) => (n === 'spell.expire' ? [a[0]! & 0xff, a[1]!] : a);
const key = ([n, a]: [string, number[]]) => `${n}(${trim(n, a).join()})`;

function check(v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const before = d.slice(), calls: [string, number[]][] = [];
  const g: Game = new Game({
    call: (n: string, args: number[]) => {
      // damage sets a timer of its own through the host: the original runs its setter there
      if (n === 'char.timer') chars.charTimer(g, args[0]!, args[1]!, args[3]!, args[4]!);
      else calls.push([n, args.map(a => a & 0xffff)]);
      return 0;
    },
  }, d);
  spoil?.(d);
  const [fn, ...a] = v.port;
  ops[fn]!(g, ...a);
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  spoil?.(want);
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  const got = calls.filter(c => !OWN.has(c[0])).map(key).join(';'), exp = v.calls.filter(c => !OWN.has(c[0])).map(key).join(';');
  return got === exp ? '' : `calls ${got} != ${exp}`;
}
const UNITS = ['set', 'fire', 'food', 'shuffle', 'xp'];
const failures = (u: string) => load(u).map((v, i) => [i, check(v)] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 character timers and experience equal the original code', () => {
  for (const u of UNITS) {
    it(u, () => {
      expect(load(u).length).toBeGreaterThan(30);
      const f = failures(u);
      expect([f.length, ...f.slice(0, 3)]).toEqual([0]);
    });
  }
  const cases: [string, string, (d: Uint8Array) => void][] = [
    ['every delay already on the books a tick later', 'set', d => { for (let i = 6; i < 12; i++) d[0x5ba8 + 16 * i + 8] = d[0x5ba8 + 16 * i + 8]! - 1; }],
    ['nobody is hastened', 'fire', d => { for (let c = 0; c < 6; c++) d[0xf580 + 0xf3 * c + 0xe3] &= ~8; }],
    ['nobody has anything left to eat', 'food', d => { for (let c = 0; c < 6; c++) d[0xf580 + 0xf3 * c + 0x23] = 0; }],
    ['one class place fewer', 'xp', d => { for (let k = 0; k < 16; k++) d[0x35d4 + 4 * k + 1] = 0xff; }],
    ['no constitution bonus', 'xp', d => d.fill(0, 0x1778, 0x1778 + 25)],
  ];
  for (const [name, unit, f] of cases) {
    it(`null control: ${name}`, () => {
      spoil = f;
      try { expect(failures(unit).length).toBeGreaterThan(0); } finally { spoil = undefined; }
    });
  }
});
