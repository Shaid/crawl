/** The town services with scripted keys against the program (made-up state; rules_oracle/rules14.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { restock, runService, type ServiceName, type ServiceOpts } from '../services';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

interface V { service: ServiceName | 'restock'; keys: number[]; nums: number[]; yes: number[]; back: number[]; used: number; returned: boolean; ret: number | null; events: string[]; own: Record<string, number>; ri: number[]; n: number; fin: string; full?: Record<string, number> }
const part = (d: number) => (d >= -0xc78 && d < -0xc78 + 8 * 0x130) || (d >= -0x1318 && d < -0x1316) || (d >= -0x1310 && d < -0x1300)
  || (d >= -0x1668 && d < -0x1664) || [-0x1661, -0x32d8, -0x104a].includes(d) || (d >= -0xde && d < -0xde + 4 * 0x340) || (d >= -0x2104 && d < -0x2100) || (d >= -0x165b && d < -0x165b + 0x32a);

describe.skipIf(!existsSync(EXE))('mm3 town services against the program (overlay 5)', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('services') as V[];
  const run = (v: V, o: ServiceOpts = {}) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    const m = new StrictMem(init, {});
    let used = 0;
    const events: string[] = [], nums = [...v.nums], yes = [...v.yes], back = [...v.back];
    const out = new Error('out of input');
    let ret: number | null = null;
    try {
      if (v.service === 'restock') restock(m);
      else {
      const r = runService(m, v.service, {
        key: () => { if (used >= v.used) throw out; return v.keys[used++]!; },
        amount: () => { events.push('amount'); if (!nums.length) throw out; return nums.shift()!; },
        confirm: () => { events.push('confirm'); if (!yes.length) throw out; return yes.shift()! !== 0; },
        say: what => events.push(what === 'short' || what === 'empty' ? 'short' : 'box'),
        time: n => events.push(`time:${n}`),
        endEffects: n => events.push(`effects:${n}`),
        items: (member, mode) => { events.push(`items:${member}:${mode}`); return back.shift() ?? 0; },
        signedIn: () => events.push('signedin'),
      }, o);
      if (v.service === 'inn') ret = r ? 1 : 0;
      }
    } catch (e) { if (e !== out) throw e; }
    const fin = Object.entries(m.changes() as Record<string, number>).map(([a, x]) => [Number(a) - A4V, x] as const).filter(([d]) => part(d)).sort((a, b) => a[0] - b[0]);
    return { used, events, ret, fin, sha: createHash('sha1').update(fin.map(([d, x]) => `${d}:${x}`).join(';')).digest('hex').slice(0, 16) };
  };
  const same = (v: V, o: ServiceOpts = {}) => {
    const r = run(v, o);
    return r.sha === v.fin && r.used === v.used && r.ret === v.ret && JSON.stringify(r.events) === JSON.stringify(v.events);
  };

  it('leaves the party, the pools and the clock as the program does', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(Number(process.env.MINV ?? 200));
    const bad: string[] = [];
    for (const [i, v] of vectors.entries()) {
      try {
        if (same(v)) continue;
        const r = run(v), got = Object.fromEntries(r.fin);
        const diff = v.full ? [...new Set([...Object.keys(v.full), ...Object.keys(got)])].filter(d => v.full![d] !== got[d]).slice(0, 6).map(d => `${Number(d).toString(16)}:${got[d]}/${v.full![d]}`).join(' ') : '';
        bad.push(`${i} ${v.service}: used ${r.used}/${v.used} ret ${r.ret}/${v.ret} ev ${r.events.slice(0, 8)}/${v.events.slice(0, 8)} n ${r.fin.length}/${v.n} ${diff}`);
      } catch (e) { bad.push(`${i} ${v.service}: ${String(e).slice(0, 120)}`); }
    }
    expect({ n: bad.length, first: bad.slice(0, 8) }).toEqual({ n: 0, first: [] });
  }, 200000);

  it('can tell a wrong version apart', () => {
    const count = (s: ServiceName, o: ServiceOpts) => vectors.filter(v => v.service === s).filter(v => { try { return !same(v, o); } catch { return true; } }).length;
    expect(count('temple', { noExitTime: true })).toBeGreaterThan(5);
    expect(count('bank', { swapBank: true })).toBeGreaterThan(3);
    expect(count('training', { noLevelCost: true })).toBeGreaterThan(3);
    expect(count('temple', { noTurn: true })).toBeGreaterThan(40);
    expect(count('guild', { noTurn: true })).toBeGreaterThan(20);
  }, 200000);
});
