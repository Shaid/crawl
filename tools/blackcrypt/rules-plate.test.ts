import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { BcRng } from './rules';
import { plateOpen, plateKey, plateClick, plateClose, plateMatcher, PLATE_MAX, type Plate, type PlateHooks } from './rules-plate';

// Harness: rules_oracle/vectors_plate.json.gz (make_vectors_plate.py: the real +0x15F4C in musashi with a scripted event queue). Questions, answers and typed lines are made up; the game's own are never used here.
const here = dirname(fileURLToPath(import.meta.url));
interface Case { pokes: [string, number, number][]; words: [string[], string[]]; manual: boolean; seed: string; ev: [number, number][]; out: { seed: string; diff: Record<string, number>; log: number[][] } }
const TIMEOUT = 60_000;   // the machine is shared
const V: { boxy: number; cases: Case[] } = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_plate.json.gz'))).toString());
const rows: [number, string][] = [[1, '1234567890'], [0x10, 'QWERTYUIOP'], [0x20, 'ASDFGHJKL'], [0x31, 'ZXCVBNM'], [0x40, ' \b'], [0x44, '\r\x1b']];
const RAW = new Map(rows.flatMap(([r, s]) => [...s].map((c, i) => [r + i, c] as const)));

interface Swap { open?: typeof plateOpen; close?: typeof plateClose; match?: PlateHooks['match'] }
function run(c: Case, sw: Swap = {}): string[] {
  const a = new A4Mem(), rng = new BcRng(c.seed), log: number[][] = [], d: string[] = [];
  for (const [k, o, v] of c.pokes) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  const before = new Map(a.m);
  const h: PlateHooks = {
    trigger: (x, y, t) => log.push([0xcf34, x, y, t]), damage: (b, n, k) => log.push([0x4600, b, n, k]), match: sw.match ?? ((n, s) => c.words.some(t => t[n] === s)),
    ui: (off, args) => log.push(off === 0x1f3a8 ? [off] : [off, ...args]),
  };
  const box = (p: Plate) => { log.push([0x214b4, 0xe1, V.boxy, 0x50, 7, 0], [0x20110], [0x214b4, 0xe3 + 4 * p.typed.length, V.boxy + 1, 4, 5, 0xf]); };
  const p = (sw.open ?? plateOpen)(a, rng, h);
  if (p) {
    let end: 'answer' | 'leave' | null = null;
    for (const [code, id] of c.ev) {
      if ((code & 0xffff) === 1) log.push([0x8b2]);
      else if (code === 2) { if (plateClick(a, p)) end = 'leave'; }
      else if (code === 0x20 || code === 0x80) { if (p.leave) end = 'leave'; }
      else if (code === 0x800) { if (id === 1) log.push([0xd9e0]); }
      else if (code === 8) { end = plateKey(p, RAW.get(id) ?? ''); if (!end) box(p); }
      if (code & 0x10000) { a.setB(0x1e9e, 0); end = 'leave'; }
      if (end) break;
    }
    (sw.close ?? plateClose)(a, p, end === 'answer', h);
  }
  if (JSON.stringify(log) !== JSON.stringify(c.out.log)) d.push(`log ${JSON.stringify(c.out.log).slice(0, 400)} vs ${JSON.stringify(log).slice(0, 400)}`);
  const seed = (rng as unknown as { s: number[] }).s.map(b => b.toString(16).padStart(2, '0')).join('');
  if (seed !== c.out.seed) d.push(`seed ${c.out.seed} vs ${seed}`);
  const th = new Map(Object.entries(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of th) if ((a.m.get(o) ?? 0) !== v) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${a.m.get(o)}`);
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v && !th.has(o)) d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
const has = (c: Case, off: number) => c.out.log.some(e => e[0] === off);

describe('the typed-answer plate +0x15F4C vs the real routine', () => {
  it(`${V.cases.length} dialogs: calls in order, memory and generator`, () => { expect(V.cases.map((c, i) => ({ i, d: run(c) })).filter(x => x.d.length).slice(0, 3)).toEqual([]); }, TIMEOUT);
  it('the vectors hold right and wrong answers of both kinds, dialogs left and plates already solved', () => {
    for (const manual of [false, true]) for (const off of [0xcf34, 0x4600]) expect(V.cases.filter(c => c.manual === manual && has(c, off)).length).toBeGreaterThan(20);
    expect(V.cases.filter(c => has(c, 0x15c36) && !has(c, 0xcf34) && !has(c, 0x4600)).length).toBeGreaterThan(20);
    expect(V.cases.filter(c => !c.out.log.length).length).toBeGreaterThan(10);
  });
  it('null controls: no plate, every line right, the manual kind left like the other', () => {
    const bad = (sw: Swap) => V.cases.filter(c => run(c, sw).length).length;
    expect(bad({ open: () => null })).toBeGreaterThan(250);
    expect(bad({ match: () => true })).toBeGreaterThan(60);
    expect(bad({ open: (a, r, h) => { const p = plateOpen(a, r, h); if (p) p.leave = true; return p; } })).toBeGreaterThan(8);
  }, TIMEOUT);
  it('the line stops at 18 characters', () => {
    const p: Plate = { obj: 1, index: 0, count: 1, off: 0, leave: true, typed: '' };
    for (let i = 0; i < 30; i++) plateKey(p, 'A');
    expect(p.typed.length).toBe(PLATE_MAX);
  });
  it('the matcher finds an answer that is the tail of another string, and only whole lines (made-up strings)', () => {
    const m = plateMatcher({ answers: [[100, 102, 200], [300, 999, 200]] }, { 100: 'QUUX', 200: 'ZORP', 300: 'BLIM' });
    expect([m(0, 'QUUX'), m(0, 'BLIM'), m(1, 'UX'), m(2, 'ZORP')]).toEqual([true, true, true, true]);
    expect([m(0, 'QUU'), m(0, 'quux'), m(0, 'UX'), m(1, ''), m(2, 'QUUX'), m(9, 'QUUX')]).toEqual([false, false, false, false, false, false]);
  });
  // the user's own tables, if there: every plate has an answer to compare with. Counts only, nothing of the text is printed
  const dir = resolve(here, '../../public/assets/blackcrypt/amiga/data'), files = ['rules-tables.json', 'messages.json'].map(f => resolve(dir, f));
  const own = files.every(f => existsSync(f)) ? files.map(f => JSON.parse(readFileSync(f, 'utf8'))) : null;
  it.skipIf(!own?.[0].plate)('the user\'s tables hold 21 answers and the 17 texts of the manual kind', () => {
    const m = plateMatcher(own![0].plate, own![1].strings), t = own![0].plate.answers as number[][], keys = Object.keys(own![1].strings).map(Number);
    const covered = t[0].filter(off => keys.some(k => k <= off && off < k + own![1].strings[String(k)].length)).length;
    expect(covered).toBe(21);
    expect(Array.from({ length: 21 }, (_, n) => m(n, 'NO SUCH ANSWER')).some(Boolean)).toBe(false);
    expect((own![0].plaqueText as { count: number }[]).slice(0x31, 0x42).filter(e => e.count > 0).length).toBe(17);
  });
});
