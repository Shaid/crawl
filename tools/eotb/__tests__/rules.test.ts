/** The TypeScript rules against vectors recorded from the retail EOB.EXE (rules_oracle/). Skips without data/. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { A, Game, clickWall, forceDoor } from '../rules.ts';
import { OPCODES, EVAL_OPS, run } from '../script.ts';
import { readDataSegment } from '../remake/exe.ts';
import { loadLevel } from '../level.ts';
import * as items from '../items.ts';

const root = resolve(__dirname, '../../..');
const EXE = resolve(root, 'data/eotb/dosvga/EOB.EXE');
const have = existsSync(EXE);
const ds0 = have ? readDataSegment(readFileSync(EXE)) : new Uint8Array(0x10000);

interface Vector {
  port: [string, ...(string | number)[]]; pokes: [number, string][]; script?: string; rets?: number[];
  ax: number; writes: [number, string][]; calls: [string, number[]][];
}
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/${u}.json.gz`))).toString());

/** null controls may spoil the port's memory after a vector's values are set up */
let tamper: ((d: Uint8Array) => void) | undefined;
/** run one vector through the port; returns what differs from the original, or '' */
function check(v: Vector): string {
  const calls: [string, number[]][] = [];
  const rets = [...(v.rets ?? [])];
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const g = new Game({ call: (name, args) => { calls.push([name, args]); return rets.shift() ?? 0; } }, d);
  g.script = new Uint8Array(0x10000);
  if (v.script) g.script.set(Buffer.from(v.script, 'hex'));
  const before = d.slice();
  tamper?.(d);
  const [fn, ...a] = v.port;
  const n = a as number[];
  const runner = (b: number, f: number) => run(g, b, f);
  let ax: number | undefined;
  try {
    switch (fn) {
      case 'rand': ax = g.rand(); break;
      case 'roll': ax = g.roll(n[0]!, n[1]!, n[2]!); break;
      case 'passable': ax = g.passable(n[0]!, n[1]!); break;
      case 'move': g.move(a[0] as 'forward', runner); break;
      case 'turn': g.turn(a[0] as 'left'); break;
      case 'openDoor': g.openDoor(n[0]!); break;
      case 'closeDoor': g.closeDoor(n[0]!); break;
      case 'toggleDoor': g.toggleDoor(n[0]!, n[1]!); break;
      case 'doorStep': g.doorStep(n[0]!); break;
      case 'click': clickWall(g, runner); break;
      case 'force': ax = forceDoor(g, n[0]!, n[1]!); break;
      case 'run': run(g, n[0]!, n[1]!, 200); break;
      default: return `unknown ${fn}`;
    }
  } catch (e) { return String(e); }
  // every byte the original wrote has its value, and the port changes nothing else
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  tamper?.(want);
  for (let i = 0; i < 0x10000; i++) if (want[i] !== d[i] && !(fn === 'force' && i >= 0xfe6e && i < 0xfeee)) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  if (ax !== undefined && ax !== v.ax) return `result ${ax} != ${v.ax}`;
  const got = JSON.stringify(calls), exp = JSON.stringify(v.calls);
  return got === exp ? '' : `calls ${got} != ${exp}`;
}
const failures = (unit: string) => load(unit).map((v, i) => [i, check(v), v.port.join(' ')] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 rules equal the original code', () => {
  for (const unit of ['rand', 'roll', 'pass_', 'move', 'turn', 'door', 'click', 'vm', 'force']) {
    it(unit, () => {
      expect(load(unit).length).toBeGreaterThan(30);
      if (process.env.RDBG && failures(unit).length) console.log(failures(unit).slice(0, 3));
      expect(failures(unit).slice(0, 5)).toEqual([]);
    });
  }

  describe('null controls: a wrong rule must be caught', () => {
    const reverse = (off: number, len: number) => () => {
      tamper = d => { d.set(d.slice(off, off + len).reverse(), off); };
      return () => { tamper = undefined; };
    };
    const swapOp = (a: number, b: number) => () => {
      const i = 0xff - a, j = 0xff - b, x = OPCODES[i]!, y = OPCODES[j]!;
      OPCODES[i] = y; OPCODES[j] = x;
      return () => { OPCODES[i] = x; OPCODES[j] = y; };
    };
    const cases: [string, string, () => () => void][] = [
      ['force door: the number one lower', 'force', () => { tamper = d => { for (let k = 0; k < 32; k++) d[0x59b0 + 2 * k] = Math.max(0, d[0x59b0 + 2 * k]! - 4); }; return () => { tamper = undefined; }; }],
      ['passability: wrong side of the target block', 'pass_', reverse(A.dirSide, 4)],
      ['movement: wrong direction steps', 'move', reverse(A.dirStep, 4)],
      ['VM: two opcodes swapped', 'vm', swapOp(0xfd, 0xfc)],
      ['VM: set and clear flag swapped', 'vm', swapOp(0xf7, 0xf5)],
      ['VM: < evaluated as <=', 'vm', () => { const x = EVAL_OPS[-3]!; EVAL_OPS[-3] = (p, q) => p <= q; return () => { EVAL_OPS[-3] = x; }; }],
      ['RNG: one step ahead', 'roll', () => { const x = Game.prototype.rand; Game.prototype.rand = function (this: Game) { x.call(this); return x.call(this); }; return () => { Game.prototype.rand = x; }; }],
      ['doors: the other face is not stepped', 'door', () => { const x = Game.prototype.doorStep; Game.prototype.doorStep = function (this: Game, b: number) { const s = this.block(b), keep = [this.u8(s + 2), this.u8(s + 3)]; x.call(this, b); this.w8(s + 2, keep[0]!); this.w8(s + 3, keep[1]!); }; return () => { Game.prototype.doorStep = x; }; }],
    ];
    for (const [name, unit, mutate] of cases) {
      it(name, () => {
        const undo = mutate();
        try { expect(failures(unit).length).toBeGreaterThan(0); } finally { undo(); }
      });
    }
  });
});

const LEVELS = resolve(root, 'public/assets/eotb/dosvga/engine/levels.json');
describe.skipIf(!have || !existsSync(LEVELS))('level load equals the original on the retail levels (hashes)', () => {
  interface Row { level: number; seed: number; blocks: string; walls: string; monsters: string; vars: string }
  const levels = () => (JSON.parse(readFileSync(LEVELS, 'utf8')) as { levels: { inf: string; maz: string }[] }).levels;
  const hashes = (level: number, seed: number) => {
    const g = new Game({ call: () => 0 }, ds0.slice());
    g.w32(A.seed, seed);
    const l = levels()[level - 1]!;
    loadLevel(g, level, Buffer.from(l.inf, 'base64'), Buffer.from(l.maz, 'base64'));
    const d = g.d, h = (...b: Uint8Array[]) => { const x = createHash('sha256'); b.forEach(p => x.update(p)); return x.digest('hex'); };
    const part = (a: number, n: number) => d.subarray(a, a + n);
    return {
      blocks: h(part(0xb894, 0x2400)), walls: h(part(0x1879, 70), part(0x1905, 70), part(0x194b, 70), part(0x18bf, 70).map(v => (v ? 1 : 0))),
      monsters: h(part(0x8a82, 0x348)), vars: h(part(0xf51b, 1), part(0xf510, 6), part(0xfb32, 2), part(0xf540, 2), part(0x8784, 4)),
    };
  };
  const rows = () => load('level') as unknown as Row[];
  it('walls, wall tables, triggers, monsters on all 12 levels', () => {
    expect(rows()).toHaveLength(12);
    for (const { level, seed, ...want } of rows()) expect({ level, ...hashes(level, seed) }).toEqual({ level, ...want });
  });
  it('null control: another seed gives other monsters', () => {
    const r = rows()[0]!;
    expect(hashes(1, r.seed + 1).monsters).not.toBe(r.monsters);
  });
});

/** item vectors: the port's writes and the calls that matter (graphics calls of the original are not compared) */
const itemOps = { ...items } as unknown as Record<string, (g: Game, ...a: unknown[]) => unknown>;
const KEPT = new Set(['script', 'hit', 'msg', 'char.redraw', 'slot.redraw', 'char.recalc']);
const callKey = (c: [string, number[]]) => (c[0] === 'msg' ? 'msg' : c[0] === 'slot.redraw' ? `slot ${c[1][0]}` : c[0] === 'hit' ? 'hit' : `${c[0]} ${c[1].join()}`);
function checkItem(v: Vector): string {
  const calls: [string, number[]][] = [];
  const rets = [...(v.rets ?? [])];
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const g = new Game({
    call: (name, args) => {
      if (name === 'item.picked') return 0;
      calls.push([name.startsWith('msg.') ? 'msg' : name, args]);
      return name === 'hit' ? rets.shift() ?? 0 : 0;
    },
  }, d);
  const before = d.slice();
  tamper?.(d);
  const [fn, ...a] = v.port as [string, ...number[]];
  const run = (b: number, f: number) => { calls.push(['script', [b & 0xffff, f]]); };
  const op = itemOps[fn]!;
  const out = fn === 'floorClick' || fn === 'nicheClick' ? op(g, ...a, run) : op(g, ...a);
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  tamper?.(want);
  for (let i = 0; i < 0x10000; i++) if (want[i] !== d[i] && !(i >= 0xfe00 && i < 0xff00)) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  if (typeof out === 'number' && ['remove', 'count', 'make', 'deleteHand', 'nicheClick'].includes(fn) && (out & 0xffff) !== v.ax) return `result ${out} != ${v.ax}`;
  const got = calls.map(callKey).join(';'), exp = (v.calls as [string, number[]][]).filter(c => KEPT.has(c[0])).map(callKey).join(';');
  return got === exp ? '' : `calls ${got} != ${exp}`;
}
const UNITS = ['place', 'remove', 'count', 'identify', 'placeEnd', 'delete', 'make', 'deleteHand', 'link', 'inv', 'handSlot', 'floor', 'niche'];
const itemFailures = (u: string) => load(`item-${u}`).map((v, i) => [i, checkItem(v), v.port.join(' ')] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 item routines equal the original code', () => {
  for (const u of UNITS) {
    it(u, () => {
      expect(load(`item-${u}`).length).toBeGreaterThan(40);
      expect(itemFailures(u).slice(0, 4)).toEqual([]);
    });
  }
  describe('null controls', () => {
    const spoil = (f: (d: Uint8Array) => void) => () => { tamper = f; return () => { tamper = undefined; }; };
    const cases: [string, string, () => () => void][] = [
      ['floor positions reversed', 'floor', spoil(d => d.set(d.slice(0x36c0, 0x36d0).reverse(), 0x36c0))],
      ['slot masks reversed', 'inv', spoil(d => d.set(d.slice(0x1c8d, 0x1c8d + 54).reverse(), 0x1c8d))],
      ['every class may use everything', 'inv', spoil(d => d.fill(0xff, 0x1231, 0x1241))],
      ['every item small', 'niche', spoil(d => d.fill(0, 0x181f, 0x181f + 40))],
      ['every list member a level further', 'link', spoil(d => { d[0xfbc8] = d[0xfbc8]! + 1; })],
    ];
    for (const [name, unit, mutate] of cases) {
      it(name, () => {
        const undo = mutate();
        try { expect(itemFailures(unit).length).toBeGreaterThan(0); } finally { undo(); }
      });
    }
  });
});
