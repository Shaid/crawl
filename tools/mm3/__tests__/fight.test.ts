/** Whole fights with scripted commands against the program (made-up state; rules_oracle/rules12.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fightCommand, startFight, type FightHost } from '../fight';
import { handOut } from '../loot';
import { monstersSeen } from '../monsters-view';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

interface V { keys: number[]; used: number; returned: boolean; own: Record<string, number>; ri: number[]; n: number; fin: string; full?: Record<string, number> }

describe.skipIf(!existsSync(EXE))('mm3 fights against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('fight') as V[];
  // the same on an outdoor map (`rules12.py --outdoor`)
  const outdoors = load('fightout') as V[];
  // set as a run goes, so that it is known even when what follows cannot be read
  let astray = false;
  const run = (v: V, keys = v.keys) => {
    const init: Record<string, number> = {};
    // the port takes an item power's spell from this table, the program from its jump table
    for (let d = -0x3ce0; d < -0x3ce0 + 75; d++) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    const m = new StrictMem(init, {});
    astray = false;
    let used = 0;
    const host: FightHost = { redraw: () => monstersSeen(m), time: () => {}, nextKey: () => { if (used >= v.used) throw new Error('out of keys'); return keys[used++]!; }, discard: () => true, noVolley: true, note: e => { if (e.e === 'astray' || e.e === 'absent') astray = true; } };
    let over = !startFight(m, host);
    // a sub-screen still waiting when the script ends stops both at the same key
    try {
      while (!over && used < v.used) over = fightCommand(m, keys[used++]!, host) === 'over';
    } catch (e) { if ((e as Error).message !== 'out of keys') throw e; }
    const c = m.changes() as Record<string, number>;
    return { m, over, used, changes: c };
  };
  const compare = (vectors: V[], min: number) => () => {
    expect(vectors.length).toBeGreaterThanOrEqual(Number(process.env.MINV ?? min));
    const bad: string[] = [];
    let over = 0, unknown = 0;
    for (const [i, v] of vectors.entries()) {
      try {
        const r = run(v);
        // past the data segment the program's memory is not known: no verdict
        if (astray) { unknown++; continue; }
        if (r.over) over++;
        const fin = Object.entries(r.changes).map(([a, x]) => [Number(a) - A4V, x] as const).filter(([d]) => part(d)).sort((a, b) => a[0] - b[0]);
        const sha = createHash('sha1').update(fin.map(([d, x]) => `${d}:${x}`).join(';')).digest('hex').slice(0, 16);
        if (sha !== v.fin || r.used !== v.used || r.over !== v.returned) {
          const diff = v.full ? [...new Set([...Object.keys(v.full), ...fin.map(f => String(f[0]))])].filter(d => v.full![d] !== Object.fromEntries(fin)[d]).slice(0, 8).map(d => `${Number(d).toString(16)}:${Object.fromEntries(fin)[d]}/${v.full![d]}`).join(' ') : '';
          bad.push(`${i}: used ${r.used}/${v.used} over ${r.over}/${v.returned} n ${fin.length}/${v.n} ${diff}`);
        }
      } catch (e) {
        if (astray) { unknown++; continue; } bad.push(`${i}: ${String(e).slice(0, 90)} ${process.env.MINV ? (e as Error).stack?.split("\n").slice(2, 7).map(l => l.trim().replace(/\(.*mm3\//, "(")).join(" / ") : ""}`); }
    }
    expect(bad.slice(0, 12)).toEqual([]);
    expect(unknown).toBeLessThan(vectors.length / 10);
    if (process.env.MINV) console.log('compared', vectors.length - unknown, 'no verdict', unknown, 'over', over);
    if (!process.env.MINV) expect(over).toBeGreaterThan(min / 5);
  };
  it('leaves the game as the program leaves it', compare(vectors, 150), 300000);
  it('does the same out of doors', compare(outdoors, 80), 300000);
  it('notices other commands', () => {
    const differs = vectors.slice(0, 80).filter(v => {
      try {
        const r = run(v, v.keys.map(k => (k === 2 || k === 65 ? 5 : 2)));
        return Object.keys(r.changes).length !== v.n || r.over !== v.returned;
      } catch { return true; }
    }).length;
    expect(differs).toBeGreaterThan(30);
  }, 300000);
});

describe.skipIf(!existsSync(EXE))('mm3 hand-out of finds against the program (OV4+0x13E14)', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('handout') as Pick<V, 'own' | 'ri' | 'n' | 'fin'>[];
  const run = (v: (typeof vectors)[number], discard: boolean) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    const m = new StrictMem(init, {});
    handOut(m, { redraw: () => {}, discard: () => discard });
    const fin = Object.entries(m.changes() as Record<string, number>).map(([a, x]) => [Number(a) - A4V, x] as const).filter(([d]) => part(d)).sort((a, b) => a[0] - b[0]);
    return createHash('sha1').update(fin.map(([d, x]) => `${d}:${x}`).join(';')).digest('hex').slice(0, 16);
  };
  it('fills the packs and the purse as the program does', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(200);
    // the item screen is stubbed in the harness, so the program goes on to place the item
    expect(vectors.filter(v => run(v, true) !== v.fin).length).toBe(0);
  }, 120000);
  it('notices a hand-out that leaves the item screen unanswered', () => {
    expect(vectors.filter(v => run(v, false) !== v.fin).length).toBeGreaterThan(0);
  }, 120000);
});

const within = (d: number, a: number, n: number) => d >= a && d < a + n;
/** the bytes compared, as `rules12.py` `part` */
function part(d: number) {
  return within(d, -0xc78, 8 * 0x130) || within(d, -0xc81, 9) || [0xf42, 0xdee, 0x11ea, 0x1096, 0x188e, 0x133e, 0x1492, 0x173a].some(a => within(d, a, 32))
    || [-0x104a, -0x3307, -0x3308, -0x3309, -0x33a9, -0x32e0, -0x3f2b, 0x715c, 0x1f73, -0x1ba, -0x1b9, 0x1f74, 0x709b].includes(d)
    || within(d, 0x331e, 12) || within(d, 0x3312, 12) || within(d, 0x1f76, 12) || within(d, -0x1668, 3) || within(d, -0x1308, 8) || within(d, 0x709c, 8) || within(d, -0x32c2, 4)
    || within(d, 0x70a4, 60) || within(d, 0x1f4e, 36) || within(d, 0x21e8, 16) || within(d, 0x1e8c, 12) || within(d, 0x713c, 6) || within(d, 0x1e98, 6);
}
