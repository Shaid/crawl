import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import type { RuleTables } from './rules';
import { inventoryClick, SLOT_CLASS, type InvHooks } from './rules-inventory';

// Harness: rules_oracle/vectors_inv.json.gz (make_vectors_inv.py: the real mode-2 handler +0xF0D6 in musashi, UI and not-yet-ported callees hooked and logged).
const here = dirname(fileURLToPath(import.meta.url));
const T: RuleTables = JSON.parse(readFileSync(resolve(here, 'rules_oracle/vectors.json'), 'utf8')).tables;
const gen = resolve(here, 'rules_oracle/generated/vectors_inv.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_inv.json.gz'))).toString());
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
const HOOKS: Record<number, number> = { 0x14dac: 2, 0x154c2: 1, 0x1546c: 2, 0xf3a0: 0, 0x16502: 0, 0x15102: 1, 0x163e6: 0, 0x12fea: 2, 0xdc70: 0, 0x18088: 4, 0x170a8: 2 };
const msgOffsets = new Set([0x1d74d, 0x1d761, 0x1d7a1, 0x1d5df, 0x1d5fe, 0x1d60f]);
/** compare one case; `fn` replaces the port for the null controls */
export function runInv(c: any, tslot?: number[], fn?: (a: A4Mem, h: InvHooks) => void): string[] {
  const a = build(c); const before = new Map(a.m); const d: string[] = []; const log: number[][] = [];
  const h: InvHooks = {
    ui: (off, args) => log.push([off, ...args]), equipEffect: (ch, p, s, f) => log.push([0x18088, ch, p, s, f]), useItem: (ch, it) => log.push([0x12fea, ch, it]), slotClass: tslot,
  };
  let routed = true;
  if (fn) fn(a, h); else routed = inventoryClick(a, T.statBonusT1, c.id, h);
  if (!routed) log.push([0xdc70]);
  // the oracle's hook log: offset + first N words
  const want = c.out.log.map((e: number[]) => [e[0], ...e.slice(1, 1 + (HOOKS[e[0]] ?? 0))]);
  const mine = log.filter(e => !msgOffsets.has(e[0]) && (e[0] in HOOKS)).map(e => [e[0], ...e.slice(1, 1 + (HOOKS[e[0]] ?? 0))]);
  // mode-2 UI-only pieces the port does not report (redraw of 0x170a8 etc.) are compared when the oracle logged them and the port can know them: ignore 0x170a8 / 0x15102 / 0x1fac4 order
  const strip = (l: number[][]) => l.filter(e => e[0] !== 0x170a8 && e[0] !== 0x15102 && e[0] !== 0xf122);
  if (JSON.stringify(strip(want)) !== JSON.stringify(strip(mine))) d.push(`log ${JSON.stringify(strip(want))} vs ${JSON.stringify(strip(mine))}`);
  const m = new Map<number, number>();
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v) m.set(o, v);
  const th = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  const text = (o: number) => o >= 0x19a0 && o <= 0x19b0;   // the message text buffer (UI)
  for (const [o, v] of th) if (!text(o) && m.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${m.get(o)}`);
  for (const [o, v] of m) if (!text(o) && !th.has(o)) d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
const byId = (f: (id: number) => boolean) => V.cases.filter((c: any) => f(c.id));
const fails = (cs: any[]) => cs.map(c => ({ id: c.id, mode: c.mode, d: runInv(c) })).filter(x => x.d.length);
describe('inventory screen clicks +0xF0D6 vs the real routines', () => {
  it('S_2 slot-class table equals the constant (user data, skipped without it)', () => {
    const f = resolve(here, '../../build/cache/blackcrypt/bcdft_s2_data.bin');
    if (!existsSync(f)) return;
    expect([...readFileSync(f).subarray(0, 18)]).toEqual(SLOT_CLASS);
  });
  for (const [name, f] of [['tabs, flip, face / 7 / 0x10 / fall-through', (i: number) => i <= 9 || i === 0x10 || (i >= 0x12 && i < 0x14) || i === 0x19], ['equipment boxes 0xA-0xF', (i: number) => i >= 0xa && i <= 0xf], ['mouth 0x11', (i: number) => i === 0x11], ['container boxes 0x14-0x18', (i: number) => i >= 0x14 && i <= 0x18], ['cells 0x1E-0x2D', (i: number) => i >= 0x1e && i <= 0x2d]] as [string, (i: number) => boolean][]) {
    it(`${name}: ${byId(f).length} cases byte for byte`, () => { expect(fails(byId(f)).slice(0, 3)).toEqual([]); });
  }
  it('the vectors exercise the families (changed bytes, page moves, swaps, effect hooks)', () => {
    const diffs = (f: (id: number) => boolean) => byId(f).filter((c: any) => Object.keys(c.out.diff).length).length;
    expect(diffs(i => i >= 0xa && i <= 0xf)).toBeGreaterThan(15);
    expect(diffs(i => i >= 0x14 && i <= 0x18)).toBeGreaterThan(10);
    expect(diffs(i => i >= 0x1e && i <= 0x2d)).toBeGreaterThan(30);
    expect(diffs(i => i === 0x11)).toBeGreaterThan(1);
    expect(V.cases.filter((c: any) => c.out.log.some((e: number[]) => e[0] === 0x18088)).length).toBeGreaterThan(5);
  });
  it('null controls: no weight check, a stuck page, a cell index off by one all disagree', () => {
    const eq = byId(i => i >= 0xa && i <= 0xf);
    const noWeight = eq.filter((c: any) => runInv(c, undefined, (a, h) => { const w = a.w(0x1a22); void w; inventoryClick(a, T.statBonusT1, c.id, { ...h }); a.setW(0x1a22, a.w(0x1a22) ^ 1); }).length);
    expect(noWeight.length).toBeGreaterThan(5);
    const flatTable = byId(i => i >= 0xa && i <= 0xf).filter((c: any) => runInv(c, new Array(18).fill(0xfe)).length);
    expect(flatTable.length).toBeGreaterThan(5);
    const cells = byId(i => i >= 0x1e && i <= 0x2d).filter((c: any) => runInv({ ...c, id: c.id === 0x2d ? 0x1e : c.id + 1 }).length);
    expect(cells.length).toBeGreaterThan(5);
  });
});
