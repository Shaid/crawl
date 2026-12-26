/** The item screen's shop and spell modes against the program (made-up state; rules_oracle/rules13.py --venue). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { itemScreen, type ItemMode, type ItemOpts } from '../items';
import { CHAR0, CHAR_SIZE } from '../rules';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem, g } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

interface V { keys: number[]; member: number; mode: ItemMode; used: number; returned: boolean; uses: [number, number][]; ret: number | null; own: Record<string, number>; ri: number[]; n: number; fin: string; full?: Record<string, number> }
const within = (d: number, a: number, n: number) => d >= a && d < a + n;
const part = (d: number) => !within(d, -0x2f8 + 0x7d, 19) && (within(d, -0xc78, 8 * 0x130) || within(d, -0xc81, 9) || [-0x104a, -0x3309, 0x1f74, -0x1672].includes(d)
  || within(d, -0x1310, 16) || within(d, -0x165b, 0x32a) || within(d, -0x2f8, 0x130) || within(d, 0x3270, 4) || within(d, -0x2104, 4));

describe.skipIf(!existsSync(EXE))('mm3 item screen, shop and spell modes, against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('shopscreen') as V[];
  const run = (v: V, o: ItemOpts = {}) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    const m = new StrictMem(init, {});
    let used = 0;
    const uses: [number, number][] = [];
    let ret: number | null = null;
    try {
      const r = itemScreen(m, g(CHAR0) + v.member * CHAR_SIZE, v.mode, {
        key: () => { if (used >= v.used) throw new Error('out of keys'); return v.keys[used++]!; },
        note: msg => { if (process.env.ONE) console.log(used, JSON.stringify(msg)); },
        use: power => uses.push([power, (m.r32(g(0x3270)) - g(CHAR0)) / CHAR_SIZE]),
      }, o);
      ret = r.used ? -1 : r.member;
    } catch (e) { if ((e as Error).message !== 'out of keys') throw e; }
    const fin = Object.entries(m.changes() as Record<string, number>).map(([a, x]) => [Number(a) - A4V, x] as const).filter(([d]) => part(d)).sort((a, b) => a[0] - b[0]);
    return { used, uses, ret, fin, sha: createHash('sha1').update(fin.map(([d, x]) => `${d}:${x}`).join(';')).digest('hex').slice(0, 16) };
  };
  it('leaves the packs, the shelves and the purse as the program leaves them', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(Number(process.env.MINV ?? 200));
    const bad: string[] = [];
    for (const [i, v] of vectors.entries()) {
      if (process.env.ONE && i !== Number(process.env.ONE)) continue;
      try {
        const r = run(v);
        if (r.sha !== v.fin || r.used !== v.used || r.ret !== v.ret || JSON.stringify(r.uses) !== JSON.stringify(v.uses ?? [])) {
          const got = Object.fromEntries(r.fin);
          const diff = v.full ? [...new Set([...Object.keys(v.full), ...Object.keys(got)])].filter(d => v.full![d] !== got[d]).slice(0, 6).map(d => `${Number(d).toString(16)}:${got[d]}/${v.full![d]}`).join(' ') : '';
          bad.push(`${i}: used ${r.used}/${v.used} ret ${r.ret}/${v.ret} uses ${JSON.stringify(r.uses)}/${JSON.stringify(v.uses ?? [])} n ${r.fin.length}/${v.n} ${diff}`);
        }
      } catch (e) { bad.push(`${i}: ${String(e).slice(0, 100)} ${process.env.DBG ? (e as Error).stack?.split("\n").slice(2, 6).map(l => l.trim().replace(/\(.*mm3\//, "(")).join(" / ") : ""}`); }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  }, 120000);
  it('notices shelves that are not put back', () => {
    const differs = vectors.filter(v => v.mode === 1).filter(v => { try { const r = run(v, { noRestock: true }); return r.sha !== v.fin; } catch { return true; } }).length;
    expect(differs).toBeGreaterThan(3);
  }, 120000);
});
