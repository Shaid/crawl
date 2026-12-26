/** The inn's roster screen and character creation against the program, whole screens with scripted keys (made-up state; rules_oracle/rules21.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createScreen, rosterScreen, type CreateOpts, type RosterOpts } from '../roster';
import { dataHunkOf } from '../remake/data-hunk';
import { A4V, StrictMem } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

interface V { unit: 'roster' | 'create'; keys: number[]; yes: number[]; name: number[]; used: number; returned: boolean; events: string[]; own: Record<string, number>; ri: number[]; n: number; fin: string; full?: Record<string, number> }
const ROSTER = 0x602000, SIZE = 30 * 0x130;
const keep = (unit: string, d: number) => unit === 'roster'
  ? (d >= -0xc78 && d < -0xc78 + 8 * 0x130) || (d >= -0x1672 && d < -0x1668) || [-0x1665, -0x33a7, -0x104a].includes(d) || (d >= -0x1308 && d < -0x1304)
  : d === -0x104a || (d >= -0x35b2 && d < -0x35ae);

/** the screen's own stack frame is not part of the comparison */
class Mem extends StrictMem {
  private frame = new Map<number, number>();
  override r8(a: number) { return a >= 0x3000000 ? this.frame.get(a) ?? 0 : super.r8(a); }
  override w8(a: number, v: number) { if (a >= 0x3000000) this.frame.set(a, v & 0xff); else super.w8(a, v); }
}

/** the program's trace in the words of the port's */
function events(v: V): string[] {
  const out: string[] = [];
  for (const e of v.events) {
    const [kind, arg] = [e.split(':')[0]!, e.slice(e.indexOf(':') + 1)];
    if (kind === 'text') {
      if (v.unit === 'roster' && arg === '1b92') out.push('pick');
      else if (v.unit === 'roster' && ['1270', '12af', '1391'].includes(arg)) out.push(`ask:${arg}`);
    } else if (kind === 'window') { if (v.unit === 'create' && arg === '434') out.push('unchosen'); }
    else if (kind !== 'word') out.push(e);
  }
  return out;
}

describe.skipIf(!existsSync(EXE))('mm3 roster and creation screens against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('roster') as V[];
  const run = (v: V, o: RosterOpts & CreateOpts = {}) => {
    const init: Record<string, number> = {};
    for (let i = 0; i < SIZE; i++) init[ROSTER + i] = 0;
    for (const d of v.ri) init[A4V + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[d.startsWith('r') ? ROSTER + Number(d.slice(1)) : A4V + Number(d)] = x;
    const m = new Mem(init, {});
    let used = 0;
    const got: string[] = [], yes = [...v.yes], out = new Error('out of input');
    const key = () => { if (used >= v.used) throw out; return v.keys[used++]!; };
    const answer = () => { got.push('confirm'); if (!yes.length) throw out; return yes.shift()! !== 0; };
    let returned = false;
    const hex = (a: number[]) => a.map(x => x.toString(16).padStart(2, '0')).join('');
    try {
      if (v.unit === 'roster') {
        let stage = 'list';
        rosterScreen(m, ROSTER, {
          key: w => { if (w.stage !== 'list' && stage === 'list') got.push('pick'); stage = w.stage; return key(); },
          drawn: w => got.push(`list:${w.top}:${hex([...w.listed, ...Array<number>(30 - w.listed.length).fill(0xff)])}`),
          confirm: (what, _who, price) => { got.push(what === 'delete' ? 'ask:12af' : 'ask:1391'); void price; return answer(); },
          say: s => { if (s.what === 'short') got.push('short'); else { if (s.what === 'carries') got.push('ask:1270'); got.push('box'); } },
          sound: n => got.push(`sound:${n}`),
          member: i => got.push(`member:${i}`),
          create: () => got.push('create'),
          store: () => got.push('store'),
        }, o);
      } else {
        createScreen(m, ROSTER, {
          key: () => key(),
          name: () => { got.push('window:?'); got.push('name'); return v.name; },
          sound: n => got.push(`sound:${n}`),
          pick: c => got.push(`pick:${c.column}.${c.cursor}:${hex(c.stats)}:${hex(c.offered)}:${c.cls}.${c.align}.${c.place}`),
          unchosen: () => got.push('unchosen'),
          mouse: () => ({ get x() { return m.r16(A4V - 0x1c6); }, get y() { return m.r16(A4V - 0x1c8); } }),
        }, o);
      }
      returned = true;
    } catch (e) { if (e !== out) throw e; }
    const fin = Object.entries(m.changes()).map(([a, x]) => {
      const at = Number(a);
      return at >= ROSTER && at < ROSTER + SIZE ? [`r${at - ROSTER}`, x] as const : keep(v.unit, at - A4V) ? [String(at - A4V), x] as const : null;
    }).filter(e => e !== null).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return { used, returned, events: got.filter(e => e !== 'window:?'), fin, sha: createHash('sha1').update(fin.map(([d, x]) => `${d}:${x}`).join(';')).digest('hex').slice(0, 16) };
  };
  const wanted = (v: V) => events(v).filter(e => e !== 'window:?' && (v.unit !== 'create' || !e.startsWith('box')));
  const same = (v: V, o: RosterOpts & CreateOpts = {}) => {
    const r = run(v, o);
    return r.sha === v.fin && r.used === v.used && r.returned === v.returned && JSON.stringify(r.events) === JSON.stringify(wanted(v));
  };

  /** the program's cursor ran past its ten classes (none offered, then "up"): what it then draws comes from its text buffer. No verdict */
  const astray = (v: V) => v.unit === 'create' && v.events.some(e => e.startsWith('pick:0.') && Number(e.split(':')[1]!.slice(2)) > 9);
  for (const unit of ['roster', 'create'] as const) {
    it(`does with every key what the program does: ${unit}`, () => {
      const set = vectors.filter(v => v.unit === unit && !astray(v));
      expect(set.length).toBeGreaterThanOrEqual(100);
      const bad: string[] = [];
      for (const [i, v] of set.entries()) {
        try {
          if (same(v)) continue;
          const r = run(v), want = wanted(v), at = want.findIndex((e, k) => e !== r.events[k]);
          const got = new Map(r.fin as (readonly [string, number])[]);
          const diff = v.full ? Object.keys(v.full).filter(d => v.full![d] !== got.get(d)).slice(0, 5).map(d => `${d}:${got.get(d)}/${v.full![d]}`).join(' ') : '';
          bad.push(`${i}: used ${r.used}/${v.used} returned ${r.returned}/${v.returned} event ${at}: ${r.events[at]} / ${want[at]} (${r.events.length}/${want.length}) n ${r.fin.length}/${v.n} ${diff}`);
        } catch (e) { bad.push(`${i} (${vectors.indexOf(v) - 400}): ${String((e as Error).stack).slice(0, 900)}`); }
      }
      expect({ n: bad.length, first: bad.slice(0, 5) }).toEqual({ n: 0, first: [] });
      console.log(`${unit}: ${set.length} whole screens, ${set.reduce((n, v) => n + v.used, 0)} keys, ${vectors.filter(v => v.unit === unit && astray(v)).length} without verdict`);
    }, 200000);
  }

  it('can tell a wrong version apart', () => {
    const count = (unit: string, o: RosterOpts & CreateOpts) => vectors.filter(v => v.unit === unit && !astray(v)).filter(v => { try { return !same(v, o); } catch { return true; } }).length;
    expect(count('roster', { noStore: true })).toBeGreaterThan(20);
    expect(count('roster', { anyTown: true })).toBeGreaterThan(20);
    expect(count('create', { keepRoll: true })).toBeGreaterThan(10);
    expect(count('create', { noExchange: true })).toBeGreaterThan(5);
  }, 200000);
});
