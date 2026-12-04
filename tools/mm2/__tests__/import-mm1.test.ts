import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { StrictMem } from '../../mm1/rules-mem.ts';
import { convertMm1, importMm1Roster, MM1_RECORDS, type ImportVariant } from '../import-mm1.ts';

const DIR = resolve('tools/mm2/dos_oracle');
function load(name: string): any[] {
  const full = resolve(DIR, 'generated', `${name}.json`);
  if (existsSync(full)) return JSON.parse(readFileSync(full, 'utf8'));
  return JSON.parse(gunzipSync(readFileSync(resolve(DIR, 'vectors', `${name}.json.gz`))).toString('utf8'));
}

function run(v: any, variant?: ImportVariant): { ok: boolean; why?: string } {
  const m = new StrictMem(v.init, v.wpre);
  try {
    const t = convertMm1(m, v.src, variant);
    if (t !== v.tgt) return { ok: false, why: `target ${t} != ${v.tgt}` };
  } catch (e) {
    return { ok: false, why: String(e) };
  }
  const ch = m.changes();
  if (JSON.stringify(ch) !== JSON.stringify(v.fin)) return { ok: false, why: `writes ${JSON.stringify(ch)} != ${JSON.stringify(v.fin)}` };
  const ws = m.writeSet(), want = [...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b);
  if (JSON.stringify(ws) !== JSON.stringify(want)) return { ok: false, why: 'write set' };
  return { ok: true };
}

describe('MM2 DOS: import of MM1 characters (1MENU2.OVL CODE 0x913A)', () => {
  const V = load('importmm1');
  it('matches the game on every vector (strict read/write footprint)', () => {
    expect(V.length).toBeGreaterThanOrEqual(80);
    for (const v of V) {
      const r = run(v);
      if (!r.ok) expect(r.why, `vector ${JSON.stringify(v.args)}`).toBe('ok');
    }
  });
  it('vectors reach the level cap with and without the finished bit, and casters with a negative stat bonus', () => {
    const lv = (v: any) => v.init[String(v.src + 0x23)];
    const fin = (v: any) => v.init[String(v.src + 0x7d)];
    expect(V.some((v) => lv(v) >= 7 && fin(v) >= 0x80)).toBe(true);
    expect(V.some((v) => lv(v) >= 7 && fin(v) !== undefined && fin(v) < 0x80)).toBe(true);
    expect(V.some((v) => Number(v.fin[String(v.tgt + 0x59)] ?? 0) >= 1)).toBe(true); // SP >= 256: the unsigned bonus
  });
  for (const [name, variant] of [
    ['level cap ignores +0x7D bit 7', { ignoreFinishedBit: true }],
    ['current stat byte instead of base', { currentStats: true }],
    ['signed SP bonus', { signedSpBonus: true }],
  ] as [string, ImportVariant][]) {
    it(`null control: ${name}`, () => {
      expect(V.filter((v) => !run(v, variant).ok).length).toBeGreaterThan(0);
    });
  }
});

const EXE = resolve('data/mm2/dosega/MM2.EXE');
const DTA = resolve('data/mm1/dosega/ROSTER.DTA');
describe.skipIf(!existsSync(EXE) || !existsSync(DTA))('MM2 DOS import on the user files', () => {
  it('converts every MM1 record with a town byte into slot 6 + record[0x7E]', () => {
    const exe = new Uint8Array(readFileSync(EXE));
    const dta = new Uint8Array(readFileSync(DTA));
    const out = importMm1Roster(exe, dta);
    const active = [...dta.subarray(18 * 127, 18 * 127 + 18)].filter((b) => b !== 0).length;
    expect(out.length).toBe(active);
    for (const c of out) {
      const r = c.record;
      expect(c.slot).toBe(6 + c.from);
      expect(r[0x0b]).toBe(1);
      expect(r[0x20]).toBeGreaterThanOrEqual(1);
      expect(r[0x20]).toBeLessThanOrEqual(7);
      expect(r[0x25]).toBe(40);
      expect(r[0x5c] | (r[0x5d] << 8)).toBe(100);
      expect(r[0x66] | (r[0x67] << 8)).toBe(1000);
      expect(r[0x28]).toBe(0); // no items carried
    }
    expect(MM1_RECORDS).toBe(0x6052);
  });
});
