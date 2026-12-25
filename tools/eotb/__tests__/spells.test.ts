/** Casting, spell routines, spell missiles, effect ends and armour class equal the original (rules_oracle/spells.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as spells from '../spells.ts';
import { flyingStep } from '../missiles.ts';
import { handFree } from '../combat.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
// the routine pointers of the spell records as the loader leaves them (the oracle loads at segment 0x1000)
for (let n = 0; have && n < 53; n++) {
  for (const at of [5, 9, 13]) {
    const o = spells.SPELLS + 19 * n + at + 2, seg = ds0[o]! | (ds0[o + 1]! << 8);
    if (seg === 0x0ef3) ds0[o + 1] = ds0[o + 1]! + 0x10;
  }
}
interface Vector { ax: number; pokes: [number, string][]; writes: [number, string][]; calls: [string, number[]][]; port: [string, ...number[]] }
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/spl-${u}.json.gz`))).toString());

const ops: Record<string, (g: Game, ...a: number[]) => void> = {
  cast: (g, n, hand) => { spells.cast(g, n!, hand!); },
  castOn: (g, to) => spells.castOn(g, to!),
  useScroll: (g, c, h, use) => { spells.useScroll(g, c!, h!, use!); },
  launch: (g, by, kind, block, pos, dir) => spells.launch(g, by!, kind!, block!, pos!, dir!),
  flyingStep: g => flyingStep(g),
  expire: (g, n, ch) => spells.expire(g, n!, ch!),
  armorClass: (g, ch) => spells.armorClass(g, ch!, handFree),
};
let twist: ((port: Vector['port']) => Vector['port']) | undefined;
/** calls both sides make; the rest are messages and drawing under different names */
const SHARED = new Set(['sound', 'sound.at', 'sound.door', 'char.redraw', 'monster.flash', 'party.xp', 'script', 'wall.hit', 'spell.impact', 'char.flash', 'game.end']);
const key = ([n, a]: [string, number[]]) => `${n}(${(n === 'char.redraw' || n === 'char.flash' || n === 'sound' ? [a[0]! & 0xff] : n === 'spell.impact' || n === 'monster.flash' ? [a[0]] : a).join()})`;
let spoil: ((d: Uint8Array) => void) | undefined;

function check(v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const before = d.slice(), calls: [string, number[]][] = [], timers: number[][] = [];
  const g = new Game({
    call: (n: string, args: number[]) => {
      if (n === 'char.timer') timers.push(args);
      else if (n === 'spell.end') spells.endArmor(g, args[0]!);
      else calls.push([n, args.map(a => a & 0xffff)]);
      return 0;
    },
  }, d);
  spoil?.(d);
  const [fn, ...a] = twist?.(v.port) ?? v.port;
  if (fn === 'absorb') { const took = spells.absorb(g, a[0]!); if (took !== !!v.ax) return `absorbed ${took} != ${v.ax}`; } else ops[fn]!(g, ...a);
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  // the pointer routine (17a9:010c) is stubbed
  for (const [n, a2] of v.calls) if (n === 'cursor') { want[0xfbce] = a2[0]! & 0xff; want[0xfbcf] = a2[0]! >> 8; }
  spoil?.(want);
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  const got = calls.filter(c => SHARED.has(c[0])).map(key).join(';'), exp = v.calls.filter(c => SHARED.has(c[0])).map(key).join(';');
  if (got !== exp) return `calls ${got} != ${exp}`;
  const t = (x: number[]) => [x[0]! & 0xff, x[1]! & 0xffff, x[2]! & 0xffff, x[3]! & 0xff, x[4]! & 0xff].join();
  const gt = timers.map(t).join(';'), et = v.calls.filter(c => c[0] === 'char.timer').map(c => t(c[1])).join(';');
  return gt === et ? '' : `timers ${gt} != ${et}`;
}

const UNITS = ['cast', 'target', 'scroll', 'monster', 'impact', 'expire', 'armor', 'absorb'];
const failures = (u: string) => load(u).map((v, i) => [i, v.port.join(), check(v)] as const).filter(f => f[2]);

describe.skipIf(!have)('EOB1 spells equal the original code', () => {
  for (const u of UNITS) {
    it(u, () => {
      expect(load(u).length).toBeGreaterThan(25);
      const f = failures(u);
      if (process.env.SDBG && f.length) console.log(u, f.length, f.slice(0, Number(process.env.SDBG)).map(x => x.join(' | ')).join('\n'));
      expect(f.length).toBe(0);
    });
  }
  it('null control: another target', () => {
    twist = ([f, to]) => [f, (to! + 1) % 6];
    try { expect(failures('target').length).toBeGreaterThan(0); } finally { twist = undefined; }
  });
  const cases: [string, string, (d: Uint8Array) => void][] = [
    ['every caster one level higher', 'cast', d => { for (let c = 0; c < 6; c++) for (let k = 0; k < 3; k++) d[0xf580 + 0xf3 * c + 0x24 + k] = d[0xf580 + 0xf3 * c + 0x24 + k]! + 1; }],
    ['another scroll value', 'scroll', d => { for (let i = 1; i < 11; i++) d[0x8dd0 + 14 * i + 0xd] = d[0x8dd0 + 14 * i + 0xd]! ^ 1; }],
    ['missiles of another pattern', 'monster', d => { for (let k = 0; k < 16; k++) d[0x56e7 + 4 * k + 1] = d[0x56e7 + 4 * k + 1]! + 1; }],
    ['nothing resists magic less', 'impact', d => { for (let t = 0; t < 30; t++) d[0x1a3b + 27 * t + 0x1a] = 100; }],
    ['nobody is under an effect', 'expire', d => { for (let c = 0; c < 6; c++) { d[0xf580 + 0xf3 * c + 0xe3] = 0; d[0xf580 + 0xf3 * c + 0xe4] = 0; d[0xf580 + 0xf3 * c + 0xe2] = 0; } d[0xfbd2] = 0; }],
    ['dexterity gives no armour', 'armor', d => d.fill(0, 0x349e, 0x349e + 64)],
    ['no stoneskin', 'absorb', d => { for (let c = 0; c < 6; c++) d[0xf580 + 0xf3 * c + 0xe0] = 0; }],
  ];
  for (const [name, unit, f] of cases) {
    it(`null control: ${name}`, () => {
      spoil = f;
      try { expect(failures(unit).length).toBeGreaterThan(0); } finally { spoil = undefined; }
    });
  }
});
