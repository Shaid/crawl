/** Smaller routines a player meets, against the program (made-up state; rules_oracle/rules22.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectList, endingItems, endingScore, hallWave, identify, payHirelings, saveParty, awardKinds, statBox, type BoxOpts } from '../rules7';
import { arena, type ArenaOpts } from '../arena';
import { codeHunks } from '../sound/tables';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem, g } from '../rules-mem';
import { CHAR0, CHAR_SIZE } from '../rules';
import { EXE } from './retail';
import { load } from './vectors';

type Event = [string, string | number, ...(string | number)[]];
interface V { unit: string; k: number; who: number; second: number; group: number; seconds: number; door: number; events: Event[]; ret: number | null; words?: number[]; own: Record<string, number>; ri: number[]; n: number; fin: string; roster?: string }
const ROSTER = 0x601000;
const part = (d: number) => (d >= -0xc78 && d < -0xc78 + 8 * 0x130) || (d >= -0x1672 && d < -0x1668) || (d >= -0x1308 && d < -0x1304)
  || (d >= 0x173a && d < 0x1b3a) || (d >= 0x1096 && d < 0x11ea) || (d >= 0x188e && d < 0x1c8e) || (d >= 0x133e && d < 0x1492) || (d >= 0x1492 && d < 0x173a)
  || (d >= 0xf42 && d < 0x1096) || (d >= 0xdee && d < 0xf42) || (d >= 0x11ea && d < 0x133e) || d === 0x1f72 || (d >= -0x1668 && d < -0x1664) || d === -0x104a || (d >= -0x2104 && d < -0x2100);
const sha = (s: string | Uint8Array) => createHash('sha1').update(s).digest('hex').slice(0, 16);
/** the pay window's words by their place in the overlay */
const HOW: Record<string, string> = { o51555: 'dead', o51562: 'paid', o51567: 'left' };

interface Wrong { atLeast?: number; keepRest?: boolean; freeDead?: boolean; noLeavers?: boolean; otherWave?: boolean; uncapped?: boolean; box?: BoxOpts; wrongType?: boolean; arena?: ArenaOpts }

describe.skipIf(!existsSync(EXE))('mm3 smaller routines against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const kinds = existsSync(EXE) ? awardKinds(codeHunks(new Uint8Array(readFileSync(EXE))).overlays[7]!) : [];
  const vectors = load('pass20') as V[];

  function same(v: V, o: Wrong = {}): boolean {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[A4V + Number(d)] = x;
    if (v.unit === 'save') for (let i = 0; i < 0x23a0; i++) init[ROSTER + i] = (i * 7 + v.seconds) & 0xff;
    const m = new StrictMem(init, {});
    const c = g(CHAR0) + v.who * CHAR_SIZE;
    const rows: unknown[] = [], want: unknown[] = [];
    let ret: number | null = null;
    if (v.unit === 'gate') ret = endingItems(m, o) ? 1 : 0;
    else if (v.unit === 'score') ret = endingScore(m, v.seconds, o);
    else if (v.unit === 'pay') {
      for (const p of payHirelings(m, o)) rows.push([p.how, p.level, p.price]);
      for (const e of v.events) if (typeof e[5] === 'string' && HOW[e[5]]) want.push([HOW[e[5]], e[3], e[4]]);
    } else if (v.unit === 'save') saveParty(m, ROSTER, o);
    else if (v.unit === 'hall') hallWave(m, o.otherWave ? !v.second : !!v.second, v.group);
    else if (v.unit === 'identify') {
      const found = identify(m);
      for (const f of found ?? []) if (f) rows.push([m.r32(g(-0x4bea + 4 * f.type)), f.hp, o.wrongType ? f.attacks : f.ac, o.wrongType ? f.ac : f.attacks, m.r32(g(-0x45a2 + 4 * f.special))]);
      // one call a group into a line of the frame, then the window's own
      for (const e of v.events) if (e[0] !== 'out') want.push(e.slice(2));
    } else if (v.unit === 'detect') {
      rows.push(...detectList(m, o));
      want.push(...v.words!);
    } else if (v.unit === 'arena') {
      arena(m, { enter: () => v.door !== 0, loadMap: () => { rows.push('loadMap'); }, entrance: () => { rows.push('entrance'); } }, o.arena);
      for (const e of v.events) if (e[0] === 'loadMap' || e[0] === 'entrance') want.push(e[0]);
    } else {
      rows.push(...statBox(m, c, v.k, { awards: kinds }, o.box));
      want.push(...v.events);
    }
    const fin = v.unit === 'score' || v.unit === 'identify' || v.unit === 'detect' || v.unit === 'statbox' ? []
      : Object.entries(m.changes() as Record<string, number>).map(([a, x]) => [Number(a) - A4V, x] as const).filter(([d]) => part(d)).sort((a, b) => a[0] - b[0]);
    if (ret !== v.ret || JSON.stringify(rows) !== JSON.stringify(want)) return false;
    if (v.unit === 'save' && sha(Uint8Array.from({ length: 0x23a0 }, (_, i) => m.r8(ROSTER + i))) !== v.roster) return false;
    return sha(fin.map(([d, x]) => `${d}:${x}`).join(';')) === v.fin;
  }
  const bad = (o: Wrong, unit?: string) => vectors.map((v, i) => [v, i] as const).filter(([v]) => !unit || v.unit === unit).filter(([v]) => { try { return !same(v, o); } catch { return true; } });

  it('does what the program does', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(Number(process.env.MINV ?? 300));
    const out: string[] = [];
    for (const [i, v] of vectors.entries()) {
      try { if (!same(v)) out.push(`${i} ${v.unit} ${v.k}`); } catch (e) { out.push(`${i} ${v.unit} ${v.k}: ${String(e).slice(0, 120)}`); }
    }
    expect({ n: out.length, first: out.slice(0, 10) }).toEqual({ n: 0, first: [] });
  }, 200000);

  it('can tell a wrong version apart', () => {
    expect(bad({ atLeast: 4 }, 'gate').length).toBeGreaterThan(1);
    expect(bad({ keepRest: true }, 'score').length).toBeGreaterThan(5);
    expect(bad({ freeDead: false }, 'pay').length).toBeGreaterThan(1);
    expect(bad({ noLeavers: true }, 'save').length).toBeGreaterThan(5);
    expect(bad({ otherWave: true }, 'hall').length).toBeGreaterThan(20);
    expect(bad({ wrongType: true }, 'identify').length).toBeGreaterThan(20);
    expect(bad({ uncapped: true }, 'detect').length).toBeGreaterThan(3);
    expect(bad({ box: { swapCurrent: true } }, 'statbox').length).toBeGreaterThan(3);
    expect(bad({ box: { noCondition: true } }, 'statbox').length).toBeGreaterThan(1);
    expect(bad({ arena: { plus: 1 } }, 'arena').length).toBeGreaterThan(3);
    expect(bad({ arena: { noHalve: true } }, 'arena').length).toBeGreaterThan(5);
  }, 200000);
});
