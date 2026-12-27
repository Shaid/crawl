/** The item screen with scripted keys against the program (made-up state; rules_oracle/rules13.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { itemScreen } from '../items';
import { memberPage } from '../member';
import { ImageMem } from '../image-mem';
import { CHAR0, CHAR_SIZE } from '../rules';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem, g } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

interface V { keys: number[]; member: number; mode: 0 | 7; used: number; returned: boolean; uses: [number, number][]; ret: number | null; own: Record<string, number>; ri: number[]; n: number; fin: string; full?: Record<string, number> }
const part = (d: number) => (d >= -0xc78 && d < -0xc78 + 8 * 0x130) || (d >= -0xc81 && d < -0xc81 + 9) || [-0x104a, -0x3309, 0x1f74, -0x1672].includes(d);

describe.skipIf(!existsSync(EXE))('mm3 item screen against the program (OV7+0x0F1C)', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('items') as V[];
  const run = (v: V, keys = v.keys) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    const m = new StrictMem(init, {});
    let used = 0;
    const uses: [number, number][] = [];
    let ret: number | null = null;
    try {
      const r = itemScreen(m, g(CHAR0) + v.member * CHAR_SIZE, v.mode, {
        key: () => { if (used >= v.used) throw new Error('out of keys'); return keys[used++]!; },
        note: msg => { if (process.env.ONE) console.log(used, JSON.stringify(msg)); },
        use: power => uses.push([power, (m.r32(g(0x3270)) - g(CHAR0)) / CHAR_SIZE]),
      });
      ret = r.used ? -1 : r.member;
    } catch (e) { if ((e as Error).message !== 'out of keys') throw e; }
    const fin = Object.entries(m.changes() as Record<string, number>).map(([a, x]) => [Number(a) - A4V, x] as const).filter(([d]) => part(d)).sort((a, b) => a[0] - b[0]);
    return { used, uses, ret, fin, sha: createHash('sha1').update(fin.map(([d, x]) => `${d}:${x}`).join(';')).digest('hex').slice(0, 16) };
  };
  it('leaves the packs as the program leaves them', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(Number(process.env.MINV ?? 200));
    const bad: string[] = [];
    for (const [i, v] of vectors.entries()) {
      if (process.env.ONE && i !== Number(process.env.ONE)) continue;
      try {
        const r = run(v);
        if (r.sha !== v.fin || r.used !== v.used || r.ret !== v.ret || JSON.stringify(r.uses) !== JSON.stringify(v.uses)) {
          const got = Object.fromEntries(r.fin);
          const diff = v.full ? [...new Set([...Object.keys(v.full), ...Object.keys(got)])].filter(d => v.full![d] !== got[d]).slice(0, 6).map(d => `${Number(d).toString(16)}:${got[d]}/${v.full![d]}`).join(' ') : '';
          bad.push(`${i}: used ${r.used}/${v.used} ret ${r.ret}/${v.ret} uses ${JSON.stringify(r.uses)}/${JSON.stringify(v.uses)} n ${r.fin.length}/${v.n} ${diff}`);
        }
      } catch (e) { bad.push(`${i}: ${String(e).slice(0, 100)} ${process.env.DBG ? (e as Error).stack?.split("\n").slice(2, 6).map(l => l.trim().replace(/\(.*mm3\//, "(")).join(" / ") : ""}`); }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  }, 120000);
  it('notices other keys', () => {
    const differs = vectors.slice(0, 120).filter(v => {
      try {
        const r = run(v, v.keys.map(k => (k === 69 ? 68 : k === 68 ? 69 : k)));
        return r.sha !== v.fin || r.used !== v.used;
      } catch { return true; }
    }).length;
    expect(differs).toBeGreaterThan(10);
  }, 120000);
});

interface P { moved: number[]; keys: number[]; back: number[]; who: number; used: number; returned: boolean; calls: [number, number, number, number][]; own: Record<string, number>; fin: [number, number][] }
describe.skipIf(!existsSync(EXE))('mm3 member page keys against the program (OV7+0x0A96)', () => {
  const vectors = load('member') as P[];
  it('opens the item screen for the same member in the same state', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(150);
    for (const v of vectors) {
      const init: Record<string, number> = {};
      for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
      // the boxes' cursor: written by the page and by the program's key reader, which these vectors stand in for and filter out
      init[g(-0x1049)] = 0;
      const m = new StrictMem(init, {}), calls: P['calls'] = [], back = [...v.back];
      let used = 0;
      const none = () => { throw new Error('the item screen is stood in for'); };
      memberPage(m, v.who, {
        page: () => v.keys[used++]!, key: none, note: none, use: none,
        items: ch => {
          const member = (ch - g(CHAR0)) / CHAR_SIZE;
          calls.push([member, 0, m.r8(g(-0x33a5)), m.r8(g(-0x104a))]);
          const x = back.shift() ?? 0;
          return { used: x < 0, member: x };
        },
      });
      const fin = Object.entries(m.changes() as Record<string, number>).map(([a, x]) => [Number(a) - A4V, x] as [number, number]).filter(([d]) => d !== -0x1049).sort((a, b) => a[0] - b[0]);
      expect({ used, calls, fin }).toEqual({ used: v.used, calls: v.calls, fin: v.fin });
    }
  });
});

describe.skipIf(!existsSync(EXE))('mm3 exchange of places against the program (OV7+0x24F6 inside the member page)', () => {
  const vectors = load('exchange') as P[];
  // the marks the oracle puts in every record (first and last byte), roster place and portrait address
  const spots = Array.from({ length: 8 }, (_, i) => [-0xc78 + i * 0x130, -0xc78 + i * 0x130 + 0x12f, -0x1670 + i, 0xc29 + 4 * i]).flat();
  const run = (v: P, keys: number[]) => {
    const m = new ImageMem();
    for (let i = 0; i < 8; i++) [0x40 + i, 0x60 + i, 0x10 + i, 0x20 + i].forEach((x, k) => m.w8(g(spots[4 * i + k]!), x));
    for (const [d, x] of Object.entries(v.own)) m.w8(g(Number(d)), x);
    const calls: number[] = [], back = [...v.back];
    let used = 0;
    const none = () => { throw new Error('the item screen is stood in for'); };
    const next = () => { if (used >= keys.length) throw new Error('out of keys'); return keys[used++]!; };
    memberPage(m, v.who, {
      page: next, key: none, note: none, use: none,
      items: ch => { calls.push((ch - g(CHAR0)) / CHAR_SIZE); const x = back.shift() ?? 0; return { used: x < 0, member: x }; },
    });
    return { used, calls, moved: spots.map(d => m.r8(g(d))) };
  };
  const want = (v: P) => ({ used: v.used, calls: v.calls.map(c => c[0]), moved: v.moved });
  it('leaves records, roster places and portraits where the program does', () => {
    const ran = vectors.filter(v => v.returned);
    expect(ran.length).toBeGreaterThanOrEqual(150);
    for (const v of ran) expect(run(v, v.keys), JSON.stringify([v.keys, v.back, v.who, v.own, v.calls, v.used])).toEqual(want(v));
    expect(ran.filter(v => v.moved.some((x, i) => x !== [0x40, 0x60, 0x10, 0x20][i % 4]! + (i >> 2))).length).toBeGreaterThan(50);
  });
  it('without the exchange key the places differ (null control)', () => {
    const same = (v: P) => { try { return JSON.stringify(run(v, v.keys.map(k => (k === 69 || k === 22 ? 70 : k)))) === JSON.stringify(want(v)); } catch { return false; } };
    const moved = vectors.filter(v => v.returned && v.moved.some((x, i) => x !== [0x40, 0x60, 0x10, 0x20][i % 4]! + (i >> 2)));
    expect(moved.filter(same).length).toBe(0);
  });
});
