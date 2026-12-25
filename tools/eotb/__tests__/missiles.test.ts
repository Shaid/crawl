/** Throwing, launching, flying things, potions, food and saving throws equal the original (rules_oracle/missiles.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as mis from '../missiles.ts';
import * as use from '../use.ts';
import { useHand } from '../combat.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
interface Vector { pokes: [number, string][]; writes: [number, string][]; calls: [string, number[]][]; port: [string, ...number[]] }
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/mis-${u}.json.gz`))).toString());

const ops: Record<string, (g: Game, ...a: number[]) => void> = {
  useHand: (g, c, h) => useHand(g, c!, h!),
  flyingStep: g => mis.flyingStep(g),
  flyingUpdate: g => mis.flyingUpdate(g),
  drink: (g, c, h) => use.drink(g, c!, h!),
  eat: (g, c) => use.eat(g, c!),
  status: (g, c, mask, kind, rounds, what, keep) => use.status(g, c!, mask!, 0x39b0, kind!, rounds!, what!, keep!),
};
/** calls that stand for the original's message texts, cursor and redraw details */
const OWN = new Set(['text.build', 'text.show', 'msg.name', 'status.shown', 'potion.text', 'msg.notFood', 'msg.cannotEat', 'msg.classCannot', 'item.other',
  'item.picked', 'cursor', 'slot.redraw', 'char.redraw.b', 'game.end2', 'char.timer']);
const trim = (n: string, a: number[]) => (n === 'char.flash' ? [a[0]! & 0xff] : a);
const key = ([n, a]: [string, number[]]) => `${n}(${trim(n, a).join()})`;
let spoil: ((d: Uint8Array) => void) | undefined;

function check(v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const before = d.slice(), calls: [string, number[]][] = [], timers: number[][] = [];
  const g = new Game({
    call: (n: string, args: number[]) => {
      if (n === 'char.timer') timers.push(args.map(a => a & 0xffff));
      else calls.push([n, args.map(a => a & 0xffff)]);
      return 0;
    },
  }, d);
  spoil?.(d);
  const [fn, ...a] = v.port;
  ops[fn]!(g, ...a);
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  // the pointer routine (17a9:010c) is stubbed: what it would store
  for (const [n, a] of v.calls) if (n === 'cursor') { want[0xfbce] = a[0]! & 0xff; want[0xfbcf] = a[0]! >> 8; }
  spoil?.(want);
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  const got = calls.filter(c => !OWN.has(c[0])).map(key).join(';'), exp = v.calls.filter(c => !OWN.has(c[0])).map(key).join(';');
  if (got !== exp) return `calls ${got} != ${exp}`;
  const t = (x: number[]) => [x[0]! & 0xff, x[1], x[2], x[3]! & 0xff, x[4]! & 0xff].join();
  const gt = timers.map(t).join(';'), et = v.calls.filter(c => c[0] === 'char.timer').map(c => t(c[1])).join(';');
  return gt === et ? '' : `timers ${gt} != ${et}`;
}
const UNITS = ['fire', 'fly', 'update', 'drink', 'eat', 'status'];
const failures = (u: string) => load(u).map((v, i) => [i, check(v)] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 flying things, potions and food equal the original code', () => {
  for (const u of UNITS) {
    it(u, () => {
      expect(load(u).length).toBeGreaterThan(40);
      const f = failures(u);
      expect([f.length, ...f.slice(0, 3)]).toEqual([0]);
    });
  }
  const cases: [string, string, (d: Uint8Array) => void][] = [
    ['launchers take other ammunition', 'fire', d => { d[0x552f + 4] = 9; d[0x552f + 5] = 0x10; }],
    ['everything thrown goes the other way', 'fly', d => { for (let i = 0; i < 10; i++) d[0xdd2c + 18 * i + 7] = d[0xdd2c + 18 * i + 7]! ^ 2; }],
    ['nothing can be hit', 'update', d => { for (let i = 0; i < 10; i++) d[0xdd2c + 18 * i + 2] = 1; }],
    ['potions one along', 'drink', d => { d[0x8dd0 + 14 + 0xd] = 1 + (d[0x8dd0 + 14 + 0xd]! % 8); }],
    ['food of no value', 'eat', d => { for (let i = 1; i < 13; i++) d[0x8dd0 + 14 * i + 0xd] = 0; }],
    ['every save succeeds', 'status', d => d.fill(0, 0xd400, 0xd700)],
  ];
  for (const [name, unit, f] of cases) {
    it(`null control: ${name}`, () => {
      spoil = f;
      try { expect(failures(unit).length).toBeGreaterThan(0); } finally { spoil = undefined; }
    });
  }
});
