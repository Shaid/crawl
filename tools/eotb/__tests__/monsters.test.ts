/** Scheduler, monsters and damage equal the original on synthetic worlds (rules_oracle/monsters.py): data segment and calls. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as mon from '../monsters.ts';
import { useHand } from '../combat.ts';
import { breakItem } from '../items.ts';
import { createMonster, leaveLevel } from '../level.ts';
import { dropTimer } from '../chars.ts';
import { ambientSound, loopStart, turnUndead } from '../loop.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
interface Vector { pokes: [number, string][]; writes: [number, string][]; calls: [string, number[]][]; rets: number[]; port: [string, ...number[]] }
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/mon-${u}.json.gz`))).toString());

const M = (i: number) => 0x8a82 + 28 * i;
const ops: Record<string, (g: Game, call: (n: string, ...a: number[]) => void, ...a: number[]) => void> = {
  monsterTurn: (g, _, group) => mon.monsterTurn(g, group!),
  melee: (g, _, m) => mon.meleeAttack(g, M(m!)),
  damage: (g, _, m, n) => mon.damageMonster(g, M(m!), n!),
  useHand: (g, _, c, h) => useHand(g, c!, h!),
  breakItem: (g, _, c) => breakItem(g, c!),
  damageChar: (g, _, c, n) => mon.damageChar(g, c!, n!),
  turnUndead: g => { turnUndead(g); },
  ambient: g => ambientSound(g),
  leaveLevel: g => leaveLevel(g),
  dropTimer: (g, _, ch, what) => dropTimer(g, ch!, what!),
  loopStart: g => loopStart(g),
  createMonster: (g, _, ...a) => createMonster(g, ...(a as [number, number, number, number, number, number, number, number, number, number])),
  timers: (g, call) => mon.runTimers(g, (_fn, arg) => { call('timer', arg); }, () => { call('script.timer'); }),
  scriptTimer: (g, call) => mon.scriptTimer(g, (b, f) => call('run', b, f)),
};
let spoil: ((d: Uint8Array) => void) | undefined;
/** arguments of which only the low byte is set by the original */
const trim = (n: string, a: number[]) => (n === 'monster.spell' ? [a[0]! & 0xff, ...a.slice(1)] : n === 'char.timer' ? [a[0]! & 0xff, a[1]!, a[2]!, a[3]! & 0xff, a[4]! & 0xff] : a);
const key = ([n, a]: [string, number[]]) => `${n}(${trim(n, a).join()})`;

function check(v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const before = d.slice(), rets = [...v.rets], calls: [string, number[]][] = [];
  const call = (n: string, args: number[]) => { calls.push([n, args.map(a => a & 0xffff)]); return rets.shift() ?? 0; };
  const g = new Game({ call }, d);
  spoil?.(d);
  const [fn, ...a] = v.port;
  ops[fn]!(g, (n, ...x) => { call(n, x); }, ...a);
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  spoil?.(want);
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  // the remake's own two calls stand for the original's message texts and for the uses that are not ported
  const texts = v.port[0] === 'useHand' ? ['text.show', 'item.other', 'msg.classCannot', 'game.end2'] : ['game.end2'];
  const a1 = calls.filter(c => !texts.includes(c[0])).map(key).join(';'), a2 = (v.port[0] === 'turnUndead' ? v.calls : broke(v.calls)).filter(c => !texts.includes(c[0])).map(key).join(';');
  return a1 === a2 ? '' : `calls ${a1} != ${a2}`;
}
/**
 * The original says what broke with a formatted line, the item's name and a tail; the port makes one call with the
 * string's address, the member and the item. Both are brought to that one call.
 */
function broke(calls: [string, number[]][]): [string, number[]][] {
  const at = calls.findIndex(c => c[0] === 'text.build');
  if (at < 0) return calls;
  const [build, , item] = calls.slice(at, at + 3) as [string, number[]][];
  const msg: [string, number[]] = ['msg.broke', [build![1][2]!, (build![1][4]! - 0xf582) / 0xf3, item![1][0]!]];
  return [...calls.slice(0, at), msg, ...calls.slice(at + 4)];
}
const UNITS = ['breaking', 'turn', 'melee', 'damage', 'char', 'sched', 'stimer', 'attack', 'create', 'undead', 'ambient', 'leave', 'drop'];
const failures = (u: string) => load(u).map((v, i) => [i, check(v)] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 scheduler, monsters and damage equal the original code', () => {
  for (const u of UNITS) {
    it(u, () => {
      expect(load(u).length).toBeGreaterThan(30);
      const f = failures(u);
      expect([f.length, ...f.slice(0, 3)]).toEqual([0]);
    });
  }
  it('the attack set is mostly blows, many of them deadly', () => {
    const calls = load('attack').map(v => v.calls.map(c => c[0]));
    expect(calls.filter(c => !c.includes('char.timer')).length * 3).toBeLessThanOrEqual(calls.length);
    expect(calls.filter(c => c.includes('party.xp')).length).toBeGreaterThanOrEqual(50);
  });
  const cases: [string, string, (d: Uint8Array) => void][] = [
    ['the sidestep pattern reversed', 'turn', d => d.set(d.slice(0x31fe, 0x320e).reverse(), 0x31fe)],
    ['no monster can reach the front', 'turn', d => d.fill(0, 0x323b, 0x324b)],
    ['one attack fewer per type', 'melee', d => { for (let t = 0; t < 22; t++) d[0x1a3e + 27 * t] = Math.max(0, d[0x1a3e + 27 * t]! - 1); }],
    ['nothing is dropped', 'damage', d => { for (let i = 0; i < 30; i++) d.fill(0, M(i) + 0x12, M(i) + 0x16); }],
    ['characters one armour class worse', 'melee', d => { for (let c = 0; c < 6; c++) d[0xf580 + 0xf3 * c + 0x1d] = d[0xf580 + 0xf3 * c + 0x1d]! + 6; }],
    ['every timer a tick later', 'sched', d => { for (let i = 0; i < 16; i++) d[0x5ba8 + 16 * i + 8] = d[0x5ba8 + 16 * i + 8]! + 1; }],
    ['the front quarters mirrored', 'attack', d => d.set(d.slice(0x329b, 0x32bb).reverse(), 0x329b)],
    ['no strength bonus to damage', 'attack', d => d.fill(0, 0x345c, 0x345c + 26)],
    ['every weapon one damage stronger', 'attack', d => { for (let i = 0; i < 9; i++) d[0x8dd0 + 14 * i + 0xd] = d[0x8dd0 + 14 * i + 0xd]! + 1; }],
    ['the level trigger is never of the third kind', 'stimer', d => { if (d[0xf51b] === 3) d[0xf51b] = 0; }],
    ['things in flight are spells', 'leave', d => { for (let i = 0; i < 10; i++) if (d[0xdd2c + 18 * i] === 1) d[0xdd2c + 18 * i] = 2; }],
    ['a clock of another kind', 'drop', d => { for (let c = 0; c < 6; c++) for (let i = 0; i < 10; i++) if (d[0xf580 + 0xf3 * c + 0xd5 + i] === 8) d[0xf580 + 0xf3 * c + 0xd5 + i] = 0xde; }],
    ['nothing is undead', 'undead', d => { for (let t = 0; t < 22; t++) d[0x1a4a + 27 * t] = d[0x1a4a + 27 * t]! & ~4; }],
    ['the turning table one level on', 'undead', d => d.set(d.slice(0x3619, 0x3619 + 14 * 16), 0x3618)],
    ['a level more has the background sound', 'ambient', d => { d[0xfbc8] = d[0xfbc8]! + 1; }],
    ['no block holds a monster', 'create', d => { for (let b = 0; b < 1024; b++) d[0xb894 + 9 * b + 4] = d[0xb894 + 9 * b + 4]! & 0xf8; }],
  ];
  for (const [name, unit, f] of cases) {
    it(`null control: ${name}`, () => {
      spoil = f;
      try { expect(failures(unit).length).toBeGreaterThan(0); } finally { spoil = undefined; }
    });
  }
});
